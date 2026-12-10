/*
  invoiceSchedule.ts: "Remind me to invoice" rules, as pure functions.

  A schedule says "remind me to invoice Hartley Plumbing on the 17th of every
  month, 5 days ahead". The daily send-reminders run asks noticeDue() whether
  today needs a notice, and noticeMessage() words it. Nothing here sends an
  invoice: the person always makes and sends it themselves.

  Dates are calendar dates (YYYY-MM-DD) in the person's own time zone, so
  "the 17th" means their 17th wherever they live. No Deno calls, so the
  frontend test suite imports and runs these directly.
*/

export const MAX_SCHEDULES_PER_USER = 25;
export const MAX_LEAD_DAYS = 14;
export const DEFAULT_LEAD_DAYS = 5;
export const MAX_CLIENT_NAME = 120;
// The daily job runs once a day. If it misses a run (an outage), the
// on-the-day notice still goes out up to this many days late, never later.
export const DUE_CATCH_UP_DAYS = 2;

const DAY_MS = 24 * 60 * 60 * 1000;

export interface InvoiceSchedule {
  id: string;
  client_name: string;
  day_of_month: number;            // 1 to 31; past a month's end means its last day
  lead_days: number;               // 0 to 14; 0 means only on the day
  timezone: string;                // IANA name, e.g. "America/Halifax"
  active: boolean;
  created_at?: string | null;      // ISO timestamp
  last_lead_sent_on?: string | null; // local date the ahead-of-time notice went out
  last_due_sent_on?: string | null;  // local date the on-the-day notice went out
}

export type NoticeKind = "lead" | "due";
export interface Notice { kind: NoticeKind; dueDate: string }

// ── Dates ───────────────────────────────────────────────────────────────────

export function isValidTimeZone(tz: unknown): tz is string {
  if (typeof tz !== "string" || !tz || tz.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

// Today's date where the person lives, as YYYY-MM-DD.
export function localDate(now: Date, timeZone: string): string {
  const tz = isValidTimeZone(timeZone) ? timeZone : "UTC";
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

function ymdToUtc(ymd: string): number {
  const [y, m, d] = ymd.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
}

function utcToYmd(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function addDays(ymd: string, days: number): string {
  return utcToYmd(ymdToUtc(ymd) + days * DAY_MS);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((ymdToUtc(to) - ymdToUtc(from)) / DAY_MS);
}

// The schedule's date in a given month (month0: 0 = January; may run past
// either end of the year). Day 31 in a 30-day month is the 30th, and in
// February the 28th or 29th, so a "last day of the month" schedule works.
export function dueDateIn(year: number, month0: number, dayOfMonth: number): string {
  const lastDay = new Date(Date.UTC(year, month0 + 1, 0)).getUTCDate();
  return utcToYmd(Date.UTC(year, month0, Math.min(dayOfMonth, lastDay)));
}

// The schedule's next date, today included.
export function nextDueDate(today: string, dayOfMonth: number): string {
  const [y, m] = today.split("-").map(Number);
  const thisMonth = dueDateIn(y, m - 1, dayOfMonth);
  return thisMonth >= today ? thisMonth : dueDateIn(y, m, dayOfMonth);
}

// The schedule's most recent date, today included.
export function lastDueDate(today: string, dayOfMonth: number): string {
  const [y, m] = today.split("-").map(Number);
  const thisMonth = dueDateIn(y, m - 1, dayOfMonth);
  return thisMonth <= today ? thisMonth : dueDateIn(y, m - 2, dayOfMonth);
}

// ── When to remind ──────────────────────────────────────────────────────────

// What today's run should send for this schedule, if anything. Each notice
// goes out once per month: the dates already sent are remembered, so a second
// run on the same day (or a retry) never sends it twice.
export function noticeDue(s: InvoiceSchedule, today: string): Notice | null {
  if (!s.active) return null;
  const createdOn = s.created_at ? localDate(new Date(s.created_at), s.timezone) : null;

  // On the day, or a little late if the job missed a run. Never for a date
  // from before the schedule existed: someone setting up "the 17th" on the
  // 18th has most likely just sent that invoice.
  const last = lastDueDate(today, s.day_of_month);
  const late = daysBetween(last, today);
  const dueAlreadySent = !!s.last_due_sent_on && s.last_due_sent_on >= last;
  const predates = !!createdOn && last < createdOn;
  if (late <= DUE_CATCH_UP_DAYS && !dueAlreadySent && !predates) {
    return { kind: "due", dueDate: last };
  }

  // Ahead of time: once, from lead_days before the date until the day before.
  const lead = Math.min(Math.max(Math.trunc(s.lead_days || 0), 0), MAX_LEAD_DAYS);
  if (lead > 0) {
    const next = nextDueDate(today, s.day_of_month);
    const leadFrom = addDays(next, -lead);
    const leadAlreadySent = !!s.last_lead_sent_on && s.last_lead_sent_on >= leadFrom;
    if (today >= leadFrom && today < next && !leadAlreadySent) {
      return { kind: "lead", dueDate: next };
    }
  }
  return null;
}

// ── Wording ─────────────────────────────────────────────────────────────────

export function formatShortDate(ymd: string): string {
  return new Date(ymdToUtc(ymd)).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

// Ordinal for the settings screen and emails: 1st, 2nd, 3rd, 17th, 31st.
export function ordinal(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
}

export interface NoticeText {
  title: string;
  body: string;
  url: string;   // where a tap lands: the app opens a new invoice for this client
  tag: string;   // one notification per schedule; a newer one replaces the older
}

export function noticeMessage(s: InvoiceSchedule, notice: Notice, today: string): NoticeText {
  const client = s.client_name.trim();
  const url = `/?invoiceFor=${encodeURIComponent(s.id)}`;
  const tag = `schedule-${s.id}`;
  if (notice.kind === "due") {
    const late = daysBetween(notice.dueDate, today);
    return {
      title: `Time to invoice ${client}`,
      body: late > 0
        ? `It was due on ${formatShortDate(notice.dueDate)}. Tap to start the invoice.`
        : "Today is the day. Tap to start the invoice.",
      url,
      tag,
    };
  }
  const days = daysBetween(today, notice.dueDate);
  return {
    title: `Invoice ${client} in ${days} ${days === 1 ? "day" : "days"}`,
    body: `It's due on ${formatShortDate(notice.dueDate)}. Tap to start it now, or wait for the day.`,
    url,
    tag,
  };
}

// ── Input from the app ──────────────────────────────────────────────────────

export interface ScheduleFields {
  client_name?: string;
  day_of_month?: number;
  lead_days?: number;
  timezone?: string;
  active?: boolean;
}

export type CleanResult = { ok: true; value: ScheduleFields } | { ok: false; error: string };

// Only these fields are ever written, whatever the request carries.
// partial: an update may send just the fields that changed.
export function cleanScheduleInput(raw: unknown, partial = false): CleanResult {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: "Send the reminder as a JSON object." };
  const r = raw as Record<string, unknown>;
  const out: ScheduleFields = {};

  if (r.client_name !== undefined || !partial) {
    if (typeof r.client_name !== "string") return { ok: false, error: "Add the client's name." };
    // Control characters out, runs of spaces folded, so the name reads the same everywhere.
    const name = r.client_name.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
    if (!name) return { ok: false, error: "Add the client's name." };
    if (name.length > MAX_CLIENT_NAME) return { ok: false, error: `Keep the client's name under ${MAX_CLIENT_NAME} characters.` };
    out.client_name = name;
  }

  if (r.day_of_month !== undefined || !partial) {
    const day = r.day_of_month;
    if (typeof day !== "number" || !Number.isInteger(day) || day < 1 || day > 31) {
      return { ok: false, error: "Pick a day of the month from 1 to 31." };
    }
    out.day_of_month = day;
  }

  if (r.lead_days !== undefined) {
    const lead = r.lead_days;
    if (typeof lead !== "number" || !Number.isInteger(lead) || lead < 0 || lead > MAX_LEAD_DAYS) {
      return { ok: false, error: `Pick from 0 to ${MAX_LEAD_DAYS} days ahead.` };
    }
    out.lead_days = lead;
  } else if (!partial) {
    out.lead_days = DEFAULT_LEAD_DAYS;
  }

  if (r.timezone !== undefined || !partial) {
    out.timezone = isValidTimeZone(r.timezone) ? r.timezone : "UTC";
  }

  if (r.active !== undefined) {
    if (typeof r.active !== "boolean") return { ok: false, error: "active must be true or false." };
    out.active = r.active;
  }

  return { ok: true, value: out };
}
