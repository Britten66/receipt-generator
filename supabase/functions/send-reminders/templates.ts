// Email bodies for send-reminders. Kept apart from index.ts with no Deno
// calls, so the frontend test suite can render them and check the wording.

import { escapeHtml, headerSafe, SENDER_BUSINESS, SUPPORT_EMAIL } from "../_shared/email.ts";

export interface RenderedEmail {
  subject: string;
  html: string;
}

// ── Money and dates ─────────────────────────────────────────────────────────

// Same symbol rule as the invoice email and the PDF: "$" for CAD and USD, the
// ISO code otherwise, no decimals for JPY. A reminder has no separate
// "Currency:" line, so a dollar amount also gets its code after it.
export function formatAmount(total: unknown, currency: string | null | undefined): string {
  const code = /^[A-Z]{3}$/.test(currency ?? "") ? (currency as string) : "CAD";
  const digits = code === "JPY" ? 0 : 2;
  const parsed = parseFloat(String(total ?? 0));
  const value = Number.isFinite(parsed) ? parsed : 0;
  const n = value.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return code === "CAD" || code === "USD" ? `$${n} ${code}` : `${code} ${n}`;
}

// due_by is a plain date with no time zone. Reading it as UTC midnight and
// printing it in UTC gives back the same calendar date for every reader.
export function formatDueDate(ymd: string): string {
  return new Date(`${ymd}T00:00:00Z`).toLocaleDateString("en-CA", {
    timeZone: "UTC", year: "numeric", month: "long", day: "numeric",
  });
}

// A trial ends at an exact moment, so the notice gives a date and a time.
// We don't store each user's time zone; Eastern is the most common one in
// Canada, and the time zone is named so nobody has to guess.
const NOTICE_TIME_ZONE = "America/Toronto";

export function formatTrialEnd(iso: string): { date: string; time: string } {
  const at = new Date(iso);
  return {
    date: at.toLocaleDateString("en-CA", { timeZone: NOTICE_TIME_ZONE, year: "numeric", month: "long", day: "numeric" }),
    time: at.toLocaleTimeString("en-CA", { timeZone: NOTICE_TIME_ZONE, hour: "numeric", minute: "2-digit" }),
  };
}

// ── Overdue invoice reminder (vendor to their client) ───────────────────────

export interface ReminderEmailInput {
  receiptNumber: string;
  customerName?: string | null;
  vendorName: string;
  vendorEmail: string;
  vendorPhone?: string | null;
  vendorAddress?: string | null;
  total: unknown;
  currency?: string | null;
  dueBy: string; // YYYY-MM-DD
  paymentUrl?: string | null;
  // "Sent via InvoicePrepper" footer. Same rule as send-invoice: only for a
  // sender without paid features. Paid access is required for automatic
  // reminders, so in practice this is always false here.
  showBranding: boolean;
}

// No PDF attachment: the PDF is built with jsPDF in the browser, and this
// runs on a schedule with no browser. The client already got the PDF with the
// original invoice, and can reply to the vendor for another copy.
export function buildReminderEmail(input: ReminderEmailInput): RenderedEmail {
  const num = escapeHtml(input.receiptNumber);
  const vendor = escapeHtml(input.vendorName);
  const customer = escapeHtml(input.customerName);
  const due = escapeHtml(formatDueDate(input.dueBy));
  const amount = escapeHtml(formatAmount(input.total, input.currency));
  const payUrl = input.paymentUrl && /^https?:\/\//i.test(input.paymentUrl) ? escapeHtml(input.paymentUrl) : null;

  const row = (label: string, value: string, strong = false) => `
        <tr>
          <td style="padding:8px 0;color:#908e8a;border-bottom:1px solid #e8e6e1;${strong ? "font-weight:700;color:#1e1c18;" : ""}">${label}</td>
          <td style="padding:8px 0;text-align:right;border-bottom:1px solid #e8e6e1;${strong ? "font-weight:700;" : ""}">${value}</td>
        </tr>`;

  const html = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f5f4f0;font-family:helvetica,arial,sans-serif;">
  <div style="max-width:560px;margin:32px auto;background:#fff;border:1px solid #e0ddd6;">
    <div style="background:#1e1c18;padding:20px 28px;">
      <span style="color:#fff;font-size:13px;font-weight:700;letter-spacing:0.1em;">PAYMENT REMINDER</span>
      <span style="color:#b4afa5;font-size:11px;float:right;line-height:20px;">#${num}</span>
    </div>
    <div style="padding:24px 28px 8px;font-size:13px;line-height:1.6;color:#1e1c18;">
      ${customer ? `<p style="margin:0 0 12px;">Hi ${customer},</p>` : ""}
      <p style="margin:0 0 20px;">This is a friendly reminder that invoice #${num} from ${vendor} was due on ${due} and has not been marked as paid yet.</p>
      <table width="100%" style="border-collapse:collapse;margin-bottom:20px;font-size:13px;">${row("Invoice", `#${num}`)}${row("Original due date", due)}${row("Amount", amount, true)}
      </table>
      ${payUrl ? `<div style="text-align:center;margin:0 0 20px;"><a href="${payUrl}" style="display:inline-block;background:#1e1c18;color:#fff;text-decoration:none;padding:12px 28px;font-size:13px;font-weight:600;letter-spacing:0.04em;">Pay Now</a></div>` : ""}
      <p style="margin:0 0 12px;">If you have already paid, thank you, and you can ignore this email.</p>
      <p style="margin:0 0 16px;">Questions, or need another copy of the invoice? Reply to this email to reach ${vendor} directly.</p>
    </div>
    <div style="padding:0 28px 24px;">
      <div style="font-size:11px;color:#908e8a;margin-bottom:4px;">FROM</div>
      <div style="font-size:14px;font-weight:700;color:#1e1c18;">${vendor}</div>
      ${input.vendorAddress ? `<div style="font-size:11px;color:#908e8a;margin-top:2px;">${escapeHtml(input.vendorAddress)}</div>` : ""}
      <div style="font-size:11px;color:#908e8a;">${escapeHtml(input.vendorEmail)}</div>
      ${input.vendorPhone ? `<div style="font-size:11px;color:#908e8a;">${escapeHtml(input.vendorPhone)}</div>` : ""}
    </div>
    <div style="background:#f5f4f0;padding:10px 28px ${input.showBranding ? "6px" : "16px"};text-align:center;font-size:9px;color:#c4c0b8;">This is an automatic reminder sent on behalf of ${vendor}. Invoice ID: #${num}</div>
    ${input.showBranding ? `<div style="background:#f5f4f0;padding:0 28px 16px;text-align:center;font-size:10px;color:#b4afa5;">Sent via <a href="https://invoiceprepper.com" style="color:#908e8a;text-decoration:none;font-weight:600;">InvoicePrepper</a></div>` : ""}
  </div>
</body></html>`;

  return {
    // Same subject as a manual reminder from send-invoice, so the client sees
    // one consistent thread no matter how the reminder was sent.
    subject: `Friendly reminder: Invoice #${headerSafe(input.receiptNumber)} from ${headerSafe(input.vendorName) || "your vendor"}`,
    html,
  };
}

// ── Trial-ending notice (InvoicePrepper to the account holder) ──────────────

export interface TrialEndingEmailInput {
  endsAt: string; // ISO timestamp, profiles.pro_grant_until
  // False for grandfathered accounts that have no monthly invoice cap
  // (legacy_unlimited_invoices, migration 018), so we never state a limit
  // that does not apply to them.
  hasInvoiceCap: boolean;
  mailingAddress?: string | null;
}

// Strictly factual on purpose: when the trial ends, what changes, what is
// kept, and where the plans are. No offers, urgency or selling, so it stays
// an account notice and not a commercial message (see send-reminders).
export function buildTrialEndingEmail(input: TrialEndingEmailInput): RenderedEmail {
  const { date, time } = formatTrialEnd(input.endsAt);
  const safeDate = escapeHtml(date);
  const address = (input.mailingAddress ?? "").trim();

  const html = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f5f4f0;font-family:helvetica,arial,sans-serif;">
  <div style="max-width:560px;margin:32px auto;background:#fff;border:1px solid #e0ddd6;">
    <div style="padding:28px 32px 8px;font-size:13px;line-height:1.6;color:#1e1c18;">
      <div style="font-size:11px;font-weight:700;letter-spacing:0.12em;color:#908e8a;margin-bottom:12px;">ACCOUNT NOTICE</div>
      <p style="margin:0 0 16px;font-size:15px;font-weight:700;">Your Pro trial ends on ${safeDate}</p>
      <p style="margin:0 0 16px;">Your InvoicePrepper Pro trial ends on ${safeDate} at ${escapeHtml(time)} Eastern time.</p>
      <p style="margin:0 0 8px;">When it ends, your account moves to the Free plan:</p>
      <ul style="margin:0 0 16px;padding-left:20px;">
        ${input.hasInvoiceCap ? `<li style="margin-bottom:6px;">You can create up to 3 invoices or quotes a month.</li>` : ""}
        <li style="margin-bottom:6px;">Pro features stop, including emailing invoices to clients from the app and automatic reminders.</li>
        <li style="margin-bottom:6px;">Every invoice and quote you have made stays in your account. Nothing is deleted.</li>
      </ul>
      <p style="margin:0 0 16px;">You will not be charged. To keep Pro after the trial, sign in at invoiceprepper.com, open Billing from the menu, and choose a plan.</p>
    </div>
    <div style="padding:16px 32px 24px;border-top:1px solid #e0ddd6;font-size:11px;line-height:1.6;color:#908e8a;">
      <p style="margin:0 0 6px;">This is a notice about your InvoicePrepper account.</p>
      <p style="margin:0;">Sent by ${escapeHtml(SENDER_BUSINESS)}${address ? `, ${escapeHtml(address)}` : ""}. Questions? Reply to this email or write to <a href="mailto:${SUPPORT_EMAIL}" style="color:#908e8a;">${SUPPORT_EMAIL}</a>.</p>
    </div>
  </div>
</body></html>`;

  return {
    subject: `Your InvoicePrepper Pro trial ends on ${headerSafe(date)}`,
    html,
  };
}

// ── Card trial reminder (InvoicePrepper to the account holder) ──────────────

export type BillingInterval = "month" | "year";

export interface CardTrialReminderInput {
  endsAt: string; // ISO timestamp: the trial end, which is when the card is charged
  // From Stripe's upcoming invoice when the job could reach Stripe, so any
  // discount is already in it. null leaves the amount out rather than guess.
  amountCents: number | null;
  currency: string | null;
  interval: BillingInterval | null;
  // The free period's length (CARD_TRIAL_DAYS), stated exactly like the
  // consent screen and the Terms: "free for 30 days".
  trialDays: number;
  mailingAddress?: string | null;
}

// "CAD $4.99", "USD $49.99", "EUR 4.99". Integer maths, so no float drift.
export function formatChargeAmount(cents: number, currency: string | null | undefined): string {
  const code = /^[a-z]{3}$/i.test(currency ?? "") ? (currency as string).toUpperCase() : "CAD";
  const whole = Math.floor(cents / 100);
  const rest = String(cents % 100).padStart(2, "0");
  return code === "CAD" || code === "USD" ? `${code} $${whole}.${rest}` : `${code} ${whole}.${rest}`;
}

// The one reminder before a card trial's first charge (7 days before, see
// _shared/proTrial.ts): Pro's first month free, exactly trialDays (30) days.
// It says when the free period ends, what the card will be
// charged (when Stripe told us), that the subscription then renews, and how
// to cancel before the charge. Strictly factual, like the trial-ending
// notice: no offers or urgency, so it stays an account notice. Every
// sentence stays true with or without the amount and period.
export function buildCardTrialReminderEmail(input: CardTrialReminderInput): RenderedEmail {
  const { date, time } = formatTrialEnd(input.endsAt);
  const safeDate = escapeHtml(date);
  const address = (input.mailingAddress ?? "").trim();
  const amount = Number.isInteger(input.amountCents) && (input.amountCents as number) >= 0
    ? escapeHtml(formatChargeAmount(input.amountCents as number, input.currency))
    : null;
  const every = input.interval === "year" ? " every year" : input.interval === "month" ? " every month" : "";

  const days = Number.isInteger(input.trialDays) && input.trialDays > 0 ? input.trialDays : null;
  const chargeLine = amount
    ? `On that date the card on file will be charged ${amount}, and Pro then renews automatically${every} until you cancel.`
    : `On that date the card on file will be charged for Pro, which then renews automatically${every} until you cancel.`;

  const html = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f5f4f0;font-family:helvetica,arial,sans-serif;">
  <div style="max-width:560px;margin:32px auto;background:#fff;border:1px solid #e0ddd6;">
    <div style="padding:28px 32px 8px;font-size:13px;line-height:1.6;color:#1e1c18;">
      <div style="font-size:11px;font-weight:700;letter-spacing:0.12em;color:#908e8a;margin-bottom:12px;">ACCOUNT NOTICE</div>
      <p style="margin:0 0 16px;font-size:15px;font-weight:700;">Your free month of Pro ends on ${safeDate}</p>
      <p style="margin:0 0 16px;">Your InvoicePrepper Pro subscription is free${days ? ` for ${days} days` : ""}. The free period ends on ${safeDate} at ${escapeHtml(time)} Eastern time.</p>
      <p style="margin:0 0 16px;">${chargeLine}</p>
      <p style="margin:0 0 16px;">If you don't want to be charged, cancel before ${safeDate}. Sign in at invoiceprepper.com, open Billing from the menu, and choose Cancel trial. You keep Pro until the free period ends and you will not be charged.</p>
      <p style="margin:0 0 16px;">To keep Pro, you don't need to do anything.</p>
    </div>
    <div style="padding:16px 32px 24px;border-top:1px solid #e0ddd6;font-size:11px;line-height:1.6;color:#908e8a;">
      <p style="margin:0 0 6px;">This is a notice about your InvoicePrepper account and its subscription.</p>
      <p style="margin:0;">Sent by ${escapeHtml(SENDER_BUSINESS)}${address ? `, ${escapeHtml(address)}` : ""}. Questions? Reply to this email or write to <a href="mailto:${SUPPORT_EMAIL}" style="color:#908e8a;">${SUPPORT_EMAIL}</a>.</p>
    </div>
  </div>
</body></html>`;

  return {
    subject: `Your free month of InvoicePrepper Pro ends on ${headerSafe(date)}`,
    html,
  };
}

// ── "Remind me to invoice" (migration 028) ──────────────────────────────────

export interface ScheduleReminderEmailInput {
  title: string;       // from noticeMessage, e.g. "Invoice Hartley Plumbing in 5 days"
  body: string;
  scheduleId: string;
}

// The email a schedule's notice falls back to when no phone takes the push.
// A note to the person about their own reminder: no invoice, no client email.
export function buildScheduleReminderEmail(input: ScheduleReminderEmailInput): RenderedEmail {
  const link = `https://invoiceprepper.com/?invoiceFor=${encodeURIComponent(input.scheduleId)}`;
  const html = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f5f4f0;font-family:helvetica,arial,sans-serif;">
  <div style="max-width:560px;margin:32px auto;background:#fff;border:1px solid #e0ddd6;">
    <div style="padding:28px 32px 8px;font-size:13px;line-height:1.6;color:#1e1c18;">
      <div style="font-size:11px;font-weight:700;letter-spacing:0.12em;color:#908e8a;margin-bottom:12px;">YOUR REMINDER</div>
      <p style="margin:0 0 16px;font-size:15px;font-weight:700;">${escapeHtml(input.title)}</p>
      <p style="margin:0 0 20px;">${escapeHtml(input.body.replace("Tap to", "Open the app to"))}</p>
      <p style="margin:0 0 24px;"><a href="${escapeHtml(link)}" style="display:inline-block;padding:10px 18px;background:#e7ddc7;color:#1a1a1a;border:1px solid #c8b89a;text-decoration:none;font-size:12px;letter-spacing:0.12em;text-transform:uppercase;">Start the invoice</a></p>
      <p style="margin:0 0 16px;color:#555553;">Nothing has been sent to your client. You make and send the invoice yourself.</p>
    </div>
    <div style="padding:16px 32px 24px;border-top:1px solid #e0ddd6;font-size:11px;line-height:1.6;color:#908e8a;">
      <p style="margin:0 0 6px;">You set this reminder in InvoicePrepper. To change it or turn it off, open Profile, then Remind me to invoice. Turn on phone notifications there to get these on your phone instead.</p>
      <p style="margin:0;">Sent by ${escapeHtml(SENDER_BUSINESS)}. Questions? Write to ${escapeHtml(SUPPORT_EMAIL)}.</p>
    </div>
  </div>
</body></html>`;
  return { subject: headerSafe(input.title), html };
}
