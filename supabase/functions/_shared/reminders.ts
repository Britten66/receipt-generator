// Automatic invoice reminders and the trial-ending notice: who gets an email,
// and when.
//
// Pure functions only (no Deno, no database, no clock of their own), so the
// rules can be unit tested from the frontend suite and send-reminders stays a
// thin loop around them. send-reminders narrows candidates with a database
// query first, but these functions make the final call. If the query and the
// rules ever drift apart, the stricter of the two wins and nobody gets an
// email the rules would refuse.

import { hasPaidFeatures } from "./entitlements.ts";
import type { EntitlementProfile } from "./entitlements.ts";

// The schedule promised in the profile settings: 3 days after the due date,
// then weekly, at most 3 reminders per invoice.
export const FIRST_REMINDER_AFTER_DAYS = 3;
export const REMINDER_INTERVAL_DAYS = 7;
export const MAX_AUTO_REMINDERS = 3;

// The trial notice goes out on the first daily run that finds the trial
// ending within this window. The job runs once a day, so 2 days means the
// notice lands 1 to 2 days before the end, with one spare run if a day fails.
export const TRIAL_NOTICE_WINDOW_DAYS = 2;

const DAY_MS = 24 * 60 * 60 * 1000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
// Same check send-invoice uses before an address ever reaches Resend.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface ReminderInvoice {
  document_type?: string | null;
  status?: string | null;
  deleted_at?: string | null;
  due_by?: string | null; // YYYY-MM-DD, no time zone
  last_sent_to?: string | null;
  auto_reminder_count?: number | null;
  last_auto_reminder_at?: string | null;
}

export interface ReminderOwner extends EntitlementProfile {
  auto_reminders_enabled?: boolean | null;
}

export type ReminderSkipReason =
  | "not_invoice"
  | "not_sent"
  | "trashed"
  | "no_due_date"
  | "never_emailed"
  | "reminders_off"
  | "no_paid_features"
  | "limit_reached"
  | "not_due_yet";

// The calendar date of a moment, in UTC.
//
// Why UTC is safe for a Canadian audience: the job runs at 14:00 UTC, which
// is between 6 a.m. (Pacific) and 11:30 a.m. (Newfoundland) everywhere in
// Canada, so at run time the UTC date is the same as the local date in every
// Canadian time zone.
export function utcDate(at: Date): string {
  return at.toISOString().slice(0, 10);
}

// Adds whole days to a YYYY-MM-DD date. Done in UTC so a daylight saving
// change can never turn "3 days" into 2 days and 23 hours.
export function addDays(ymd: string, days: number): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// The latest due date that can be overdue enough for a reminder today. The
// daily job filters on this in SQL so it never loads invoices that are not
// late yet.
export function firstReminderCutoff(now: Date): string {
  return addDays(utcDate(now), -FIRST_REMINDER_AFTER_DAYS);
}

// The first UTC date on which the next automatic reminder may go out, or null
// when no more are allowed.
//
// Dates, not timestamps, on purpose: the job runs once a day, and a run that
// starts a few seconds earlier than last week's would otherwise see "6 days,
// 23 hours, 59 minutes" and push the reminder back a whole day.
//
// Every reminder also waits for due date + 3 days, not just the first. If the
// vendor moves the due date out after a reminder went, the invoice is no
// longer overdue, so the next one waits for the new date.
export function nextReminderDate(invoice: ReminderInvoice): string | null {
  const count = invoice.auto_reminder_count ?? 0;
  if (count >= MAX_AUTO_REMINDERS) return null;
  if (!invoice.due_by || !DATE_RE.test(invoice.due_by)) return null;

  const overdueFrom = addDays(invoice.due_by, FIRST_REMINDER_AFTER_DAYS);
  if (count === 0) return overdueFrom;

  // A count with no timestamp should not happen (both are written together).
  // Fail closed: an email to someone's client is the wrong way to find out.
  const last = invoice.last_auto_reminder_at ? new Date(invoice.last_auto_reminder_at) : null;
  if (!last || isNaN(last.getTime())) return null;
  const weekAfterLast = addDays(utcDate(last), REMINDER_INTERVAL_DAYS);
  // YYYY-MM-DD strings sort the same way as the dates they represent.
  return weekAfterLast > overdueFrom ? weekAfterLast : overdueFrom;
}

// Why an invoice gets no reminder today, or null when one is due.
// The reasons feed the run summary in the function logs.
export function reminderSkipReason(
  invoice: ReminderInvoice,
  owner: ReminderOwner | null | undefined,
  now: Date,
): ReminderSkipReason | null {
  // Quotes are never chased: a quote is not a request for payment.
  if (invoice.document_type !== "invoice") return "not_invoice";
  // Only "sent". Draft was never sent, paid is done, voided is cancelled.
  if (invoice.status !== "sent") return "not_sent";
  // Trash is a soft delete (receipts.deleted_at), so trashed rows still exist.
  if (invoice.deleted_at) return "trashed";
  if (!invoice.due_by) return "no_due_date";
  // Only invoices emailed from InvoicePrepper. We never guess a recipient.
  if (!invoice.last_sent_to || !EMAIL_RE.test(invoice.last_sent_to)) return "never_emailed";
  if (owner?.auto_reminders_enabled !== true) return "reminders_off";
  // Checked at send time, not when the toggle was switched on, so a lapsed
  // subscription or an ended trial stops reminders on the next run.
  if (!hasPaidFeatures(owner, now.getTime())) return "no_paid_features";
  if ((invoice.auto_reminder_count ?? 0) >= MAX_AUTO_REMINDERS) return "limit_reached";

  const next = nextReminderDate(invoice);
  if (!next || utcDate(now) < next) return "not_due_yet";
  return null;
}

export function isReminderDue(invoice: ReminderInvoice, owner: ReminderOwner | null | undefined, now: Date): boolean {
  return reminderSkipReason(invoice, owner, now) === null;
}

// ── Trial-ending notice ─────────────────────────────────────────────────────

export interface TrialNoticeProfile {
  pro_trial_started_at?: string | null; // migration 024
  tier?: string | null;
  stripe_subscription_id?: string | null;
  pro_grant_until?: string | null;
}

// True when this account should get the one-time "your trial ends soon"
// notice. alreadyNotified comes from the trial_notices table (migration 025),
// which is what makes the notice one per account, ever.
export function isTrialNoticeDue(profile: TrialNoticeProfile | null | undefined, alreadyNotified: boolean, now: Date): boolean {
  if (!profile || alreadyNotified) return false;
  // A referral grant also sets pro_grant_until. Only accounts that started a
  // trial get a notice about a trial.
  if (!profile.pro_trial_started_at) return false;
  // Someone who already pays loses nothing when the trial ends.
  if ((profile.tier ?? "free") !== "free") return false;
  if (profile.stripe_subscription_id) return false;
  if (!profile.pro_grant_until) return false;

  const endsAt = new Date(profile.pro_grant_until).getTime();
  if (isNaN(endsAt)) return false;
  const nowMs = now.getTime();
  return endsAt > nowMs && endsAt <= nowMs + TRIAL_NOTICE_WINDOW_DAYS * DAY_MS;
}
