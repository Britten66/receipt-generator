import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import Stripe from "https://esm.sh/stripe@14?target=deno";
import { headerSafe, sendTransactionalEmail, SUPPORT_EMAIL } from "../_shared/email.ts";
import { hasPaidFeatures } from "../_shared/entitlements.ts";
import { CRON_SECRET_HEADER, cronSecretMatches } from "../_shared/cronAuth.ts";
import {
  firstReminderCutoff,
  isTrialNoticeDue,
  MAX_AUTO_REMINDERS,
  reminderSkipReason,
  TRIAL_NOTICE_WINDOW_DAYS,
  utcDate,
} from "../_shared/reminders.ts";
import type { ReminderInvoice, ReminderOwner, TrialNoticeProfile } from "../_shared/reminders.ts";
import { CARD_TRIAL_DAYS, cardTrialReminderWindowEnd, isCardTrialReminderDue } from "../_shared/proTrial.ts";
import type { CardTrialReminderProfile } from "../_shared/proTrial.ts";
import { buildCardTrialReminderEmail, buildReminderEmail, buildScheduleReminderEmail, buildTrialEndingEmail } from "./templates.ts";
import type { BillingInterval } from "./templates.ts";
import { localDate, noticeDue, noticeMessage } from "../_shared/invoiceSchedule.ts";
import type { InvoiceSchedule } from "../_shared/invoiceSchedule.ts";
import { sendPush, vapidFromEnv } from "../_shared/webPush.ts";

/*
  send-reminders: the daily job behind automatic invoice reminders, the
  reminder before a card trial's first charge, and the old no-card trial's
  ending notice.

  Called once a day at 14:00 UTC by pg_cron through pg_net (migration 025),
  never by the app. There is no user session, so the gateway JWT check is off
  (supabase/config.toml) and the caller proves itself with the CRON_SECRET
  shared secret instead. Everything after that uses the service role, because
  the job reads and updates rows across all accounts.

  Order of work:
    1. Card trial reminders (migration 026): one email 7 days before the
       first charge of a card trial (first month free), with the date, the amount and
       how to cancel. These carry the most weight, so they go first.
    2. Trial-ending notices for the old no-card trial (024). There are few,
       and each one has a deadline.
    3. Overdue invoice reminders, owner by owner. The daily email limit and the
       sender details (name, reply-to, branding) belong to the owner, so each
       owner's settings are loaded once.
    4. "Remind me to invoice" schedules (migration 028): a phone notification
       to the person themselves, a few days before and on their chosen day of
       the month, or an email when no phone takes it. It only reminds: the
       person makes and sends the invoice. The schedule remembers the dates
       already sent, so each notice goes out once.
  If the run runs out of time, reminders are what waits for tomorrow.

  CASL:
    - A reminder about an invoice the vendor already sent the client is a
      transactional message: it only helps complete a transaction the client
      already entered into (s.6(6)(b)), so it needs no marketing consent. It
      still names the vendor (From name, FROM block, reply-to), which
      sendTransactionalEmail insists on.
    - The trial notice is factual information about the person's own account
      (s.6(6)(d)), so it needs no consent either, as long as it stays strictly
      factual. See buildTrialEndingEmail. The same goes for the card trial
      reminder: it tells the person about a charge on their own
      subscription. See buildCardTrialReminderEmail.

  Bounded on purpose: every query has a limit, sends are paced for Resend's
  rate limit, and the run stops starting new sends after a time budget.
  Anything left over is still eligible tomorrow, because "due" means "on or
  after a date", not "on exactly that date".
*/

// Same per-owner cap as send-invoice. Both write to email_usage, so manual
// sends and automatic reminders share one daily budget per owner.
const DAILY_EMAIL_LIMIT = 50;
const OWNER_PAGE_SIZE = 200;
// No owner can be sent more than the daily limit in one day anyway.
const INVOICES_PER_OWNER = DAILY_EMAIL_LIMIT;
const MAX_TRIAL_NOTICES_PER_RUN = 200;
const MAX_CARD_TRIAL_REMINDERS_PER_RUN = 200;
// Resend's default limit is a couple of requests per second, shared with
// anyone sending invoices from the app at the same moment. 600ms between
// sends stays under it, same as send-broadcast.
const SEND_GAP_MS = 600;
// Stop starting new sends after this long: inside the Edge Function wall
// clock limit and the pg_net timeout set in migration 025.
const TIME_BUDGET_MS = 100_000;

const DAY_MS = 24 * 60 * 60 * 1000;

const OWNER_COLUMNS =
  "user_id, tier, pro_grant_until, auto_reminders_enabled, business_name, email, phone, address, payment_url, copy_on_send";
const INVOICE_COLUMNS =
  "id, document_type, status, deleted_at, due_by, last_sent_to, auto_reminder_count, last_auto_reminder_at, receipt_number, vendor_name, customer_name, total, currency";

// The client is untyped (no generated Database types), like every other
// function here. Spelling the generics out as any keeps .from(...) usable;
// plain ReturnType<typeof createClient> resolves them to never.
// deno-lint-ignore no-explicit-any
type Db = ReturnType<typeof createClient<any, "public", any>>;

interface OwnerRow extends ReminderOwner {
  user_id: string;
  business_name?: string | null;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
  payment_url?: string | null;
  copy_on_send?: boolean | null;
}

interface InvoiceRow extends ReminderInvoice {
  id: string;
  receipt_number?: string | null;
  vendor_name?: string | null;
  customer_name?: string | null;
  total?: unknown;
  currency?: string | null;
}

interface TrialRow extends TrialNoticeProfile {
  user_id: string;
  legacy_unlimited_invoices?: boolean | null;
}

// Counts only. Logged once per run, and never holds an email address.
interface Summary {
  sent: number;
  failed: number;
  skipped: Record<string, number>;
  stopped_early?: string;
}

type SendOutcome = "sent" | "failed" | "over_daily_limit" | "record_failed";

const newSummary = (): Summary => ({ sent: 0, failed: 0, skipped: {} });
const countSkip = (s: Summary, reason: string) => { s.skipped[reason] = (s.skipped[reason] ?? 0) + 1; };
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  // Checked before any database work, so a stranger hitting the URL costs
  // two hashes and nothing else.
  const authorized = await cronSecretMatches(req.headers.get(CRON_SECRET_HEADER), Deno.env.get("CRON_SECRET"));
  if (!authorized) return json({ error: "Unauthorized" }, 401);

  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });

  const now = new Date();
  const deadline = Date.now() + TIME_BUDGET_MS;

  // Each phase catches its own errors, so a problem with one never stops the other.
  const card_trial = await sendCardTrialReminders(db, now, deadline).catch((err) => {
    console.error("[send-reminders] card trial reminders crashed:", errorText(err));
    return { ...newSummary(), stopped_early: "crashed" };
  });
  const trial = await sendTrialNotices(db, now, deadline).catch((err) => {
    console.error("[send-reminders] trial notices crashed:", errorText(err));
    return { ...newSummary(), stopped_early: "crashed" };
  });
  const reminders = await sendReminders(db, now, deadline).catch((err) => {
    console.error("[send-reminders] reminders crashed:", errorText(err));
    return { ...newSummary(), stopped_early: "crashed" };
  });

  const schedules = await sendScheduleNotices(db, now, deadline).catch((err) => {
    console.error("[send-reminders] invoice schedules crashed:", errorText(err));
    return { ...newSummary(), stopped_early: "crashed" };
  });

  console.log("[send-reminders] run summary", JSON.stringify({ card_trial, trial, reminders, schedules }));
  return json({ ok: true, card_trial, trial, reminders, schedules });
});

// ── Card trial reminders (migration 026) ────────────────────────────────────

interface CardTrialRow extends CardTrialReminderProfile {
  user_id: string;
}

// What the email says about the first charge.
interface FirstCharge {
  endsAt: string;              // ISO, when the trial ends and the charge happens
  amountCents: number | null;  // null when Stripe could not tell us
  currency: string | null;
  interval: BillingInterval | null;
}

// Only built when the job actually has trials to remind about.
function stripeClient(): Stripe | null {
  const key = Deno.env.get("STRIPE_SECRET_KEY");
  if (!key) return null;
  return new Stripe(key, { apiVersion: "2023-10-16", httpClient: Stripe.createFetchHttpClient() });
}

// Asks Stripe about the subscription right before the email goes out, so the
// email gives the real date, amount and period, and never reaches someone who
// cancelled since the webhook last wrote. The amount is the upcoming invoice's
// amount due, so a Community discount or a promotion code is already in it.
//
// If Stripe can't be reached, the email still goes out, without the amount
// and period, from what the webhook recorded (it clears the date when a trial
// is cancelled). Telling the person before the charge matters more than the
// figure in the email.
async function firstCharge(stripe: Stripe | null, row: CardTrialRow): Promise<{ skip: string } | FirstCharge> {
  const recorded: FirstCharge = { endsAt: row.stripe_trial_ends_at as string, amountCents: null, currency: null, interval: null };
  if (!stripe) return recorded;

  let sub: Stripe.Subscription;
  try {
    sub = await stripe.subscriptions.retrieve(row.stripe_subscription_id as string);
  } catch (err) {
    console.error("[send-reminders] Stripe subscription lookup failed for user", row.user_id, errorText(err));
    return recorded;
  }
  // Nothing will be charged: converted early, cancelled, or no trial.
  if (sub.status !== "trialing" || !sub.trial_end) return { skip: "not_trialing" };
  if (sub.cancel_at_period_end) return { skip: "trial_cancelled" };

  const recurring = sub.items.data[0]?.price?.recurring?.interval;
  const charge: FirstCharge = {
    endsAt: new Date(sub.trial_end * 1000).toISOString(),
    amountCents: null,
    currency: null,
    interval: recurring === "month" || recurring === "year" ? recurring : null,
  };
  try {
    const upcoming = await stripe.invoices.retrieveUpcoming({ subscription: sub.id });
    if (Number.isInteger(upcoming.amount_due)) {
      charge.amountCents = upcoming.amount_due;
      charge.currency = upcoming.currency;
    }
  } catch (err) {
    console.error("[send-reminders] Stripe upcoming invoice lookup failed for user", row.user_id, errorText(err));
  }
  return charge;
}

async function sendCardTrialReminders(db: Db, now: Date, deadline: number): Promise<Summary> {
  const summary = newSummary();

  // Rough cut in SQL; isCardTrialReminderDue has the final say.
  const { data: candidates, error } = await db.from("profiles")
    .select("user_id, tier, stripe_subscription_id, stripe_trial_ends_at")
    .not("stripe_subscription_id", "is", null)
    .gt("stripe_trial_ends_at", now.toISOString())
    .lte("stripe_trial_ends_at", cardTrialReminderWindowEnd(now).toISOString())
    .order("stripe_trial_ends_at", { ascending: true })
    .limit(MAX_CARD_TRIAL_REMINDERS_PER_RUN);
  if (error) {
    // Most likely migration 026 (stripe_trial_ends_at) has not run yet.
    console.error("[send-reminders] card trial candidate query failed:", error.message);
    summary.stopped_early = "query_failed";
    return summary;
  }
  if (!candidates?.length) return summary;

  const ids = (candidates as CardTrialRow[]).map((p) => p.user_id);
  const { data: notified, error: notifiedError } = await db.from("stripe_trial_notices").select("user_id").in("user_id", ids);
  if (notifiedError) {
    // Without this list we can't tell who was already told. Skipping a day
    // is better than sending it twice; the window still has days left.
    console.error("[send-reminders] stripe_trial_notices lookup failed:", notifiedError.message);
    summary.stopped_early = "lookup_failed";
    return summary;
  }
  const alreadyNotified = new Set((notified ?? []).map((n: { user_id: string }) => n.user_id));
  const mailingAddress = Deno.env.get("BUSINESS_MAILING_ADDRESS") ?? "";
  let stripe: Stripe | null | undefined;

  for (const profile of candidates as CardTrialRow[]) {
    if (!isCardTrialReminderDue(profile, alreadyNotified.has(profile.user_id), now)) {
      countSkip(summary, "not_due");
      continue;
    }
    if (Date.now() > deadline) {
      summary.stopped_early = "time_budget";
      break;
    }

    try {
      if (stripe === undefined) stripe = stripeClient();
      const charge = await firstCharge(stripe, profile);
      if ("skip" in charge) {
        countSkip(summary, charge.skip);
        continue;
      }

      // The login email: this is about the account, not the user's invoices.
      const { data: authUser } = await db.auth.admin.getUserById(profile.user_id);
      const to = authUser?.user?.email;
      if (!to) {
        countSkip(summary, "no_account_email");
        continue;
      }

      const { subject, html } = buildCardTrialReminderEmail({
        endsAt: charge.endsAt,
        amountCents: charge.amountCents,
        currency: charge.currency,
        interval: charge.interval,
        trialDays: CARD_TRIAL_DAYS,
        mailingAddress,
      });
      const result = await sendTransactionalEmail({
        from: "InvoicePrepper <noreply@invoiceprepper.com>",
        to,
        senderName: "InvoicePrepper",
        subject,
        html,
        replyTo: SUPPORT_EMAIL,
      });

      if (!result.ok) {
        // Not recorded, so tomorrow's run tries again while the trial is on.
        summary.failed++;
        console.error("[send-reminders] card trial reminder failed for user", profile.user_id, result.error);
      } else {
        summary.sent++;
        // Recorded only after a successful send. 23505 means another run
        // recorded it first, which is the outcome we wanted anyway.
        const { error: insertError } = await db.from("stripe_trial_notices")
          .insert({ user_id: profile.user_id, trial_ends_at: charge.endsAt });
        if (insertError && insertError.code !== "23505") {
          // If we can't record reminders we can't promise not to repeat them.
          console.error("[send-reminders] could not record card trial reminder for user", profile.user_id, insertError.message);
          summary.stopped_early = "record_failed";
          break;
        }
      }
    } catch (err) {
      summary.failed++;
      console.error("[send-reminders] card trial reminder threw for user", profile.user_id, errorText(err));
    }
    await sleep(SEND_GAP_MS);
  }
  return summary;
}

// ── Trial-ending notices (old no-card trial, migration 024) ────────────────

async function sendTrialNotices(db: Db, now: Date, deadline: number): Promise<Summary> {
  const summary = newSummary();
  const windowEnd = new Date(now.getTime() + TRIAL_NOTICE_WINDOW_DAYS * DAY_MS);

  // Rough cut in SQL; isTrialNoticeDue has the final say.
  const { data: candidates, error } = await db.from("profiles")
    .select("user_id, tier, stripe_subscription_id, pro_grant_until, pro_trial_started_at, legacy_unlimited_invoices")
    .not("pro_trial_started_at", "is", null)
    .eq("tier", "free")
    .is("stripe_subscription_id", null)
    .gt("pro_grant_until", now.toISOString())
    .lte("pro_grant_until", windowEnd.toISOString())
    .order("pro_grant_until", { ascending: true })
    .limit(MAX_TRIAL_NOTICES_PER_RUN);
  if (error) {
    // Most likely migration 024 (pro_trial_started_at) has not run yet.
    // Reminders don't depend on it, so log it and let them carry on.
    console.error("[send-reminders] trial candidate query failed:", error.message);
    summary.stopped_early = "query_failed";
    return summary;
  }
  if (!candidates?.length) return summary;

  const ids = (candidates as TrialRow[]).map((p) => p.user_id);
  const { data: notified, error: notifiedError } = await db.from("trial_notices").select("user_id").in("user_id", ids);
  if (notifiedError) {
    // Without this list we can't tell who was already told, and the notice
    // is one per account. Skipping a day is better than sending it twice.
    console.error("[send-reminders] trial_notices lookup failed:", notifiedError.message);
    summary.stopped_early = "lookup_failed";
    return summary;
  }
  const alreadyNotified = new Set((notified ?? []).map((n: { user_id: string }) => n.user_id));
  const mailingAddress = Deno.env.get("BUSINESS_MAILING_ADDRESS") ?? "";

  for (const profile of candidates as TrialRow[]) {
    if (!isTrialNoticeDue(profile, alreadyNotified.has(profile.user_id), now)) {
      countSkip(summary, "not_due");
      continue;
    }
    if (Date.now() > deadline) {
      summary.stopped_early = "time_budget";
      break;
    }

    try {
      // The login email, not profiles.email: that one is the reply-to address
      // on the user's invoices, and this notice is about the account itself.
      const { data: authUser } = await db.auth.admin.getUserById(profile.user_id);
      const to = authUser?.user?.email;
      if (!to) {
        countSkip(summary, "no_account_email");
        continue;
      }

      const { subject, html } = buildTrialEndingEmail({
        endsAt: profile.pro_grant_until as string,
        hasInvoiceCap: profile.legacy_unlimited_invoices !== true,
        mailingAddress,
      });
      const result = await sendTransactionalEmail({
        from: "InvoicePrepper <noreply@invoiceprepper.com>",
        to,
        senderName: "InvoicePrepper",
        subject,
        html,
        replyTo: SUPPORT_EMAIL,
      });

      if (!result.ok) {
        // Not recorded, so tomorrow's run tries again while the trial is still on.
        summary.failed++;
        console.error("[send-reminders] trial notice failed for user", profile.user_id, result.error);
      } else {
        summary.sent++;
        // Recorded only after a successful send. 23505 means another run
        // recorded it first, which is the outcome we wanted anyway.
        const { error: insertError } = await db.from("trial_notices").insert({ user_id: profile.user_id });
        if (insertError && insertError.code !== "23505") {
          // If we can't record notices we can't promise not to repeat them,
          // so stop rather than risk sending everyone a second copy tomorrow.
          console.error("[send-reminders] could not record trial notice for user", profile.user_id, insertError.message);
          summary.stopped_early = "record_failed";
          break;
        }
      }
    } catch (err) {
      summary.failed++;
      console.error("[send-reminders] trial notice threw for user", profile.user_id, errorText(err));
    }
    await sleep(SEND_GAP_MS);
  }
  return summary;
}

// ── Overdue invoice reminders ───────────────────────────────────────────────

async function sendReminders(db: Db, now: Date, deadline: number): Promise<Summary> {
  const summary = newSummary();
  const cutoff = firstReminderCutoff(now);
  // Keyset pagination on user_id: stable even while rows change under us.
  let afterUserId = "";

  while (!summary.stopped_early) {
    const { data: owners, error } = await db.from("profiles")
      .select(OWNER_COLUMNS)
      .eq("auto_reminders_enabled", true)
      .gt("user_id", afterUserId)
      .order("user_id", { ascending: true })
      .limit(OWNER_PAGE_SIZE);
    if (error) {
      console.error("[send-reminders] owner query failed:", error.message);
      summary.stopped_early = "query_failed";
      break;
    }
    if (!owners?.length) break;
    afterUserId = (owners[owners.length - 1] as OwnerRow).user_id;

    for (const owner of owners as OwnerRow[]) {
      // reminderSkipReason checks this too. Checking it here as well means an
      // owner whose Pro has lapsed costs no invoice query.
      if (!hasPaidFeatures(owner, now.getTime())) {
        countSkip(summary, "no_paid_features");
        continue;
      }
      await remindForOwner(db, owner, now, cutoff, deadline, summary);
      if (summary.stopped_early) break;
    }
    if (owners.length < OWNER_PAGE_SIZE) break;
  }
  return summary;
}

async function remindForOwner(db: Db, owner: OwnerRow, now: Date, cutoff: string, deadline: number, summary: Summary) {
  // Rough cut in SQL; reminderSkipReason has the final say on every row.
  const { data: invoices, error } = await db.from("receipts")
    .select(INVOICE_COLUMNS)
    .eq("user_id", owner.user_id)
    .eq("document_type", "invoice")
    .eq("status", "sent")
    .is("deleted_at", null)
    .not("last_sent_to", "is", null)
    .lt("auto_reminder_count", MAX_AUTO_REMINDERS)
    .lte("due_by", cutoff)
    .order("due_by", { ascending: true })
    .limit(INVOICES_PER_OWNER);
  if (error) {
    // Nothing was sent, so this is a skip, not a failed send. Next owner.
    countSkip(summary, "invoice_query_failed");
    console.error("[send-reminders] invoice query failed for user", owner.user_id, error.message);
    return;
  }

  // Looked up only once something is actually due for this owner.
  let vendorEmail: string | null = null;

  for (const invoice of (invoices ?? []) as InvoiceRow[]) {
    const reason = reminderSkipReason(invoice, owner, now);
    if (reason) {
      countSkip(summary, reason);
      continue;
    }
    if (Date.now() > deadline) {
      summary.stopped_early = "time_budget";
      return;
    }

    vendorEmail ??= await resolveVendorEmail(db, owner);
    if (!vendorEmail) {
      // The client must be able to reply to the vendor. Without an address,
      // send nothing for this owner.
      countSkip(summary, "no_vendor_email");
      return;
    }

    const outcome = await sendOneReminder(db, owner, invoice, vendorEmail, now);
    if (outcome === "sent") {
      summary.sent++;
    } else if (outcome === "over_daily_limit") {
      // The owner's other overdue invoices stay eligible for tomorrow.
      countSkip(summary, "over_daily_limit");
      return;
    } else if (outcome === "record_failed") {
      summary.sent++;
      summary.stopped_early = "record_failed";
      return;
    } else {
      summary.failed++;
    }
    await sleep(SEND_GAP_MS);
  }
}

// Same order as send-invoice: the email on the profile (the one shown on the
// vendor's invoices), then the login email.
async function resolveVendorEmail(db: Db, owner: OwnerRow): Promise<string | null> {
  const fromProfile = (owner.email ?? "").trim();
  if (fromProfile) return fromProfile;
  const { data } = await db.auth.admin.getUserById(owner.user_id);
  return data?.user?.email?.trim() || null;
}

async function sendOneReminder(db: Db, owner: OwnerRow, invoice: InvoiceRow, vendorEmail: string, now: Date): Promise<SendOutcome> {
  try {
    // Daily limit, with the same insert-then-count as send-invoice, so this
    // run and the owner sending invoices by hand at the same moment can't
    // both read the old count and slip past the limit.
    const today = utcDate(now);
    const { error: usageError } = await db.from("email_usage").insert({ user_id: owner.user_id, date: today });
    if (usageError) {
      console.error("[send-reminders] email_usage insert failed for invoice", invoice.id, usageError.message);
      return "failed";
    }
    const { count, error: countError } = await db.from("email_usage")
      .select("*", { count: "exact", head: true })
      .eq("user_id", owner.user_id).eq("date", today);
    if (countError) {
      console.error("[send-reminders] email_usage count failed for invoice", invoice.id, countError.message);
      return "failed";
    }
    if ((count ?? 0) > DAILY_EMAIL_LIMIT) return "over_daily_limit";

    const isPaid = hasPaidFeatures(owner, now.getTime());
    const vendorName = (invoice.vendor_name || owner.business_name || vendorEmail).trim();
    const { subject, html } = buildReminderEmail({
      receiptNumber: invoice.receipt_number ?? "",
      customerName: invoice.customer_name,
      vendorName,
      vendorEmail,
      vendorPhone: owner.phone,
      vendorAddress: owner.address,
      total: invoice.total,
      currency: invoice.currency,
      dueBy: invoice.due_by as string,
      paymentUrl: owner.payment_url,
      showBranding: !isPaid,
    });

    const result = await sendTransactionalEmail({
      // Same From rule as send-invoice: a paid sender's business name.
      from: isPaid && owner.business_name
        ? `${headerSafe(owner.business_name)} <invoices@invoiceprepper.com>`
        : "InvoicePrepper <invoices@invoiceprepper.com>",
      to: invoice.last_sent_to as string,
      senderName: vendorName,
      subject,
      html,
      // Replies go to the vendor, never to InvoicePrepper support.
      replyTo: vendorEmail,
      // "Email me a copy" covers reminders too, so the vendor sees exactly
      // what their client was sent and when.
      ...(owner.copy_on_send !== false ? { bcc: vendorEmail } : {}),
    });
    if (!result.ok) {
      // Nothing recorded, so the invoice is still due and tomorrow's run retries.
      console.error("[send-reminders] reminder failed for invoice", invoice.id, result.error);
      return "failed";
    }

    // Only now, after Resend accepted the email, does the reminder count.
    const { error: updateError } = await db.from("receipts")
      .update({
        auto_reminder_count: (invoice.auto_reminder_count ?? 0) + 1,
        last_auto_reminder_at: now.toISOString(),
      })
      .eq("id", invoice.id)
      .eq("user_id", owner.user_id);
    if (updateError) {
      // The email went out but isn't recorded, so tomorrow would send it
      // again. Stop the whole run rather than repeat that for every invoice.
      console.error("[send-reminders] could not record reminder for invoice", invoice.id, updateError.message);
      return "record_failed";
    }
    return "sent";
  } catch (err) {
    console.error("[send-reminders] reminder threw for invoice", invoice.id, errorText(err));
    return "failed";
  }
}

// ── "Remind me to invoice" schedules (migration 028) ────────────────────────

const MAX_SCHEDULES_PER_RUN = 2000;
const MAX_PHONES_PER_RUN = 5000;

interface ScheduleRow extends InvoiceSchedule {
  user_id: string;
}

interface PhoneRow {
  id: string;
  user_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

async function sendScheduleNotices(db: Db, now: Date, deadline: number): Promise<Summary> {
  const summary = newSummary();
  const { data: schedules, error } = await db
    .from("invoice_schedules")
    .select("id, user_id, client_name, day_of_month, lead_days, timezone, active, created_at, last_lead_sent_on, last_due_sent_on")
    .eq("active", true)
    .order("id")
    .limit(MAX_SCHEDULES_PER_RUN);
  if (error) throw error;

  // Work out every notice first; most schedules have nothing to say today.
  const due: { s: ScheduleRow; today: string; notice: NonNullable<ReturnType<typeof noticeDue>> }[] = [];
  for (const s of (schedules ?? []) as ScheduleRow[]) {
    const today = localDate(now, s.timezone);
    const notice = noticeDue(s, today);
    if (notice) due.push({ s, today, notice });
  }
  if (due.length === 0) return summary;

  // Each person's phones, looked up once. Without the VAPID secrets push is
  // not set up, and every notice goes by email.
  const vapid = vapidFromEnv((name) => Deno.env.get(name));
  const phonesByUser = new Map<string, PhoneRow[]>();
  if (vapid) {
    const userIds = [...new Set(due.map((d) => d.s.user_id))];
    const { data: phones, error: phoneError } = await db
      .from("push_subscriptions")
      .select("id, user_id, endpoint, p256dh, auth")
      .in("user_id", userIds)
      .limit(MAX_PHONES_PER_RUN);
    if (phoneError) throw phoneError;
    for (const p of (phones ?? []) as PhoneRow[]) {
      phonesByUser.set(p.user_id, [...(phonesByUser.get(p.user_id) ?? []), p]);
    }
  }

  for (const { s, today, notice } of due) {
    if (Date.now() > deadline) {
      summary.stopped_early = "time_budget";
      break;
    }
    const text = noticeMessage(s, notice, today);
    let delivered = false;

    for (const phone of phonesByUser.get(s.user_id) ?? []) {
      const status = await sendPush(
        { endpoint: phone.endpoint, keys: { p256dh: phone.p256dh, auth: phone.auth } },
        text,
        vapid!,
      ).catch((err) => {
        console.error("[send-reminders] push failed:", errorText(err));
        return 0;
      });
      if (status >= 200 && status < 300) {
        delivered = true;
      } else if (status === 404 || status === 410) {
        // The phone turned notifications off or the browser was reset.
        await db.from("push_subscriptions").delete().eq("id", phone.id);
        phonesByUser.set(s.user_id, (phonesByUser.get(s.user_id) ?? []).filter((p) => p.id !== phone.id));
      }
    }

    if (!delivered) {
      // No phone took it: email the account's sign-in address instead. This is
      // factual information the person asked for about their own account, so
      // it is a transactional message under CASL (s.6(6)(d)).
      const { data } = await db.auth.admin.getUserById(s.user_id);
      const to = data?.user?.email?.trim();
      if (!to) {
        countSkip(summary, "no_email");
        continue;
      }
      const email = buildScheduleReminderEmail({ title: text.title, body: text.body, scheduleId: s.id });
      const result = await sendTransactionalEmail({
        from: "InvoicePrepper <noreply@invoiceprepper.com>",
        to,
        subject: email.subject,
        html: email.html,
        senderName: "InvoicePrepper",
      });
      delivered = result.ok;
      if (!result.ok) console.error("[send-reminders] schedule email failed:", result.error ?? "unknown");
      await sleep(SEND_GAP_MS);
    }

    if (!delivered) {
      // Not recorded, so tomorrow's run tries again: the on-the-day notice
      // has a short catch-up window and the ahead-of-time one lasts until the day.
      summary.failed++;
      continue;
    }

    const column = notice.kind === "due" ? "last_due_sent_on" : "last_lead_sent_on";
    const { error: recordError } = await db.from("invoice_schedules").update({ [column]: today }).eq("id", s.id);
    if (recordError) {
      console.error("[send-reminders] could not record schedule notice:", recordError.message);
      summary.failed++;
    } else {
      summary.sent++;
    }
  }

  return summary;
}
