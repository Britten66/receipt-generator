/*
  ══════════════════════════════════════════════════════════════════════════════
  SECURITY TEST: Automatic invoice reminders
  File: security/auto-reminders.test.js
  ══════════════════════════════════════════════════════════════════════════════

  WHY THIS MATTERS (threat model):
  ─────────────────────────────────
  send-reminders emails people who are not our users (the vendor's clients),
  on a schedule, with nobody watching. A wrong rule here means chasing a
  client who already paid, emailing about a quote, writing to an address the
  vendor never used, or a stranger triggering the job by guessing the URL.

  The rules live in supabase/functions/_shared/reminders.ts as pure functions
  (imported and run here). The edge function, the migration and send-invoice
  are read as text, like the other security tests, and the load-bearing lines
  are asserted.

  WHAT WE VERIFY:
  ───────────────
  1.  Schedule: first reminder on due date + 3 days, then every 7 days, max 3
  2.  Dates, not timestamps: a run a few seconds earlier than last week's
      still sends on the 7th day
  3.  Only sent, untrashed invoices with a due date and an emailed recipient
  4.  Only owners who switched it on AND have paid access right now
  5.  The cron secret is compared in constant time and fails closed
  6.  send-reminders checks the secret before touching the database, uses
      the service role, counts each send against email_usage, and records a
      reminder only after Resend accepted it
  7.  Every query is bounded and logs never carry an email address
  8.  The reminder email: right content, no PDF, replies go to the vendor,
      user text escaped, Pay Now only for http(s) links
  9.  "Sent via InvoicePrepper" only for senders without paid features
  10. send-invoice records last_sent_to after a successful send, for invoices
      only, with the service role, after the Pro gate
  11. Users can't set the new receipt columns; the profile switch is
      user-editable with a strict boolean
  12. Migration 025: columns, index, cron job read from Vault, no secrets in
      SQL, idempotent schedule; config.toml turns the gateway JWT check off
  ══════════════════════════════════════════════════════════════════════════════
*/

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import {
  FIRST_REMINDER_AFTER_DAYS,
  REMINDER_INTERVAL_DAYS,
  MAX_AUTO_REMINDERS,
  addDays,
  firstReminderCutoff,
  nextReminderDate,
  reminderSkipReason,
  isReminderDue,
} from "../../../../supabase/functions/_shared/reminders.ts";
import { cronSecretMatches } from "../../../../supabase/functions/_shared/cronAuth.ts";
import { buildReminderEmail, formatAmount, formatDueDate } from "../../../../supabase/functions/send-reminders/templates.ts";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const read = (p) => readFileSync(resolve(REPO_ROOT, p), "utf8");

const SEND_REMINDERS = read("supabase/functions/send-reminders/index.ts");
const SEND_INVOICE   = read("supabase/functions/send-invoice/index.ts");
const RECEIPTS_FN    = read("supabase/functions/receipts/index.ts");
const PROFILE_FN     = read("supabase/functions/profile/index.ts");
const MIGRATION_025  = read("supabase/migrations/025_auto_reminders.sql");
const CONFIG_TOML    = read("supabase/config.toml");

// 14:00:05 UTC: the daily job, a few seconds after it was scheduled.
const NOW = new Date("2026-12-05T14:00:05Z");

const PRO_OWNER = { auto_reminders_enabled: true, tier: "pro" };

// An invoice that is due for its first reminder today (due 3 days ago).
function invoice(overrides = {}) {
  return {
    document_type: "invoice",
    status: "sent",
    deleted_at: null,
    due_by: "2026-12-02",
    last_sent_to: "client@example.com",
    auto_reminder_count: 0,
    last_auto_reminder_at: null,
    ...overrides,
  };
}

describe("Security", () => {

describe("Auto reminders: schedule", () => {
  it("uses the schedule promised in the settings: 3 days, weekly, 3 reminders", () => {
    expect(FIRST_REMINDER_AFTER_DAYS).toBe(3);
    expect(REMINDER_INTERVAL_DAYS).toBe(7);
    expect(MAX_AUTO_REMINDERS).toBe(3);
  });

  it("sends the first reminder on due date + 3 days, not before", () => {
    expect(isReminderDue(invoice({ due_by: "2026-12-02" }), PRO_OWNER, NOW)).toBe(true);
    expect(reminderSkipReason(invoice({ due_by: "2026-12-03" }), PRO_OWNER, NOW)).toBe("not_due_yet");
  });

  it("still sends a first reminder that a missed run left behind", () => {
    expect(isReminderDue(invoice({ due_by: "2026-11-01" }), PRO_OWNER, NOW)).toBe(true);
  });

  it("sends the next reminder 7 days after the last one", () => {
    const sixDays = invoice({ due_by: "2026-11-01", auto_reminder_count: 1, last_auto_reminder_at: "2026-11-29T14:00:01Z" });
    const sevenDays = invoice({ due_by: "2026-11-01", auto_reminder_count: 1, last_auto_reminder_at: "2026-11-28T14:00:01Z" });
    expect(reminderSkipReason(sixDays, PRO_OWNER, NOW)).toBe("not_due_yet");
    expect(isReminderDue(sevenDays, PRO_OWNER, NOW)).toBe(true);
  });

  it("counts whole days, so a run seconds earlier than last week's still sends", () => {
    // Last week's run sent at 14:00:09; today's run is at 14:00:05.
    const inv = invoice({ due_by: "2026-11-01", auto_reminder_count: 2, last_auto_reminder_at: "2026-11-28T14:00:09Z" });
    expect(isReminderDue(inv, PRO_OWNER, NOW)).toBe(true);
  });

  it("stops after 3 reminders", () => {
    const inv = invoice({ due_by: "2026-10-01", auto_reminder_count: 3, last_auto_reminder_at: "2026-11-01T14:00:00Z" });
    expect(reminderSkipReason(inv, PRO_OWNER, NOW)).toBe("limit_reached");
    expect(nextReminderDate(inv)).toBeNull();
  });

  it("waits for a new due date if the vendor moved it after a reminder went", () => {
    const inv = invoice({ due_by: "2026-12-10", auto_reminder_count: 1, last_auto_reminder_at: "2026-11-20T14:00:00Z" });
    expect(nextReminderDate(inv)).toBe("2026-12-13");
    expect(reminderSkipReason(inv, PRO_OWNER, NOW)).toBe("not_due_yet");
  });

  it("fails closed when a count has no timestamp", () => {
    const inv = invoice({ auto_reminder_count: 1, last_auto_reminder_at: null });
    expect(nextReminderDate(inv)).toBeNull();
    expect(isReminderDue(inv, PRO_OWNER, NOW)).toBe(false);
  });

  it("adds days in UTC across month, year and daylight saving changes", () => {
    expect(addDays("2026-12-30", 3)).toBe("2027-01-02");
    expect(addDays("2026-03-06", 3)).toBe("2026-03-09");
    expect(addDays("2026-11-01", 7)).toBe("2026-11-08");
  });

  it("the SQL pre-filter cutoff is today minus 3 days", () => {
    expect(firstReminderCutoff(NOW)).toBe("2026-12-02");
  });
});

describe("Auto reminders: which invoices qualify", () => {
  it("never chases a quote", () => {
    expect(reminderSkipReason(invoice({ document_type: "quote" }), PRO_OWNER, NOW)).toBe("not_invoice");
  });

  it("only chases invoices marked sent (not draft, paid or voided)", () => {
    for (const status of ["draft", "paid", "voided"]) {
      expect(reminderSkipReason(invoice({ status }), PRO_OWNER, NOW)).toBe("not_sent");
    }
  });

  it("skips trashed invoices (soft delete via deleted_at)", () => {
    expect(reminderSkipReason(invoice({ deleted_at: "2026-12-01T00:00:00Z" }), PRO_OWNER, NOW)).toBe("trashed");
  });

  it("skips invoices with no due date", () => {
    expect(reminderSkipReason(invoice({ due_by: null }), PRO_OWNER, NOW)).toBe("no_due_date");
  });

  it("only goes to an address the invoice was actually emailed to", () => {
    expect(reminderSkipReason(invoice({ last_sent_to: null }), PRO_OWNER, NOW)).toBe("never_emailed");
    expect(reminderSkipReason(invoice({ last_sent_to: "" }), PRO_OWNER, NOW)).toBe("never_emailed");
    expect(reminderSkipReason(invoice({ last_sent_to: "not an email" }), PRO_OWNER, NOW)).toBe("never_emailed");
  });
});

describe("Auto reminders: which owners qualify", () => {
  it("requires the owner to have switched reminders on", () => {
    expect(reminderSkipReason(invoice(), { tier: "pro", auto_reminders_enabled: false }, NOW)).toBe("reminders_off");
    expect(reminderSkipReason(invoice(), { tier: "pro" }, NOW)).toBe("reminders_off");
    expect(reminderSkipReason(invoice(), null, NOW)).toBe("reminders_off");
  });

  it("requires paid access at send time, even with the switch on", () => {
    expect(reminderSkipReason(invoice(), { tier: "free", auto_reminders_enabled: true }, NOW)).toBe("no_paid_features");
  });

  it("stops when a trial or referral grant has ended", () => {
    const lapsed = { tier: "free", auto_reminders_enabled: true, pro_grant_until: "2026-12-01T00:00:00Z" };
    expect(reminderSkipReason(invoice(), lapsed, NOW)).toBe("no_paid_features");
  });

  it("allows pro, voice and an active grant", () => {
    expect(isReminderDue(invoice(), { tier: "voice", auto_reminders_enabled: true }, NOW)).toBe(true);
    const granted = { tier: "free", auto_reminders_enabled: true, pro_grant_until: "2026-12-20T00:00:00Z" };
    expect(isReminderDue(invoice(), granted, NOW)).toBe(true);
  });
});

describe("Auto reminders: cron secret check", () => {
  it("accepts the exact secret", async () => {
    expect(await cronSecretMatches("s3cret-value", "s3cret-value")).toBe(true);
  });

  it("rejects a wrong secret of the same length, a prefix and a longer value", async () => {
    expect(await cronSecretMatches("s3cret-valuX", "s3cret-value")).toBe(false);
    expect(await cronSecretMatches("s3cret", "s3cret-value")).toBe(false);
    expect(await cronSecretMatches("s3cret-value-extra", "s3cret-value")).toBe(false);
  });

  it("fails closed when the header is missing or CRON_SECRET is not set", async () => {
    expect(await cronSecretMatches(null, "s3cret-value")).toBe(false);
    expect(await cronSecretMatches("", "s3cret-value")).toBe(false);
    expect(await cronSecretMatches("anything", undefined)).toBe(false);
    expect(await cronSecretMatches("", "")).toBe(false);
  });

  it("compares hashes byte by byte instead of using ===", () => {
    const src = read("supabase/functions/_shared/cronAuth.ts");
    expect(src).toContain('crypto.subtle.digest("SHA-256"');
    expect(src).toMatch(/diff \|= x\[i\] \^ y\[i\]/);
    expect(src).not.toMatch(/provided\s*===\s*expected/);
  });
});

describe("Auto reminders: send-reminders function", () => {
  const authAt   = SEND_REMINDERS.indexOf("cronSecretMatches(");
  const clientAt = SEND_REMINDERS.indexOf("createClient(");

  it("checks the cron secret from the header against CRON_SECRET and returns 401", () => {
    expect(SEND_REMINDERS).toContain('cronSecretMatches(req.headers.get(CRON_SECRET_HEADER), Deno.env.get("CRON_SECRET"))');
    expect(SEND_REMINDERS).toMatch(/if \(!authorized\) return json\(\{ error: "Unauthorized" \}, 401\)/);
  });

  it("checks the secret before creating any database client", () => {
    expect(authAt).toBeGreaterThan(-1);
    expect(clientAt).toBeGreaterThan(authAt);
  });

  it("uses the service role (it works across all accounts)", () => {
    expect(SEND_REMINDERS).toContain('Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")');
    expect(SEND_REMINDERS).not.toContain("SUPABASE_ANON_KEY");
  });

  it("decides each invoice with the shared pure helper", () => {
    expect(SEND_REMINDERS).toContain("reminderSkipReason(invoice, owner, now)");
    expect(SEND_REMINDERS).toContain("hasPaidFeatures(owner, now.getTime())");
  });

  it("pre-filters in SQL on the same rules", () => {
    for (const filter of [
      '.eq("document_type", "invoice")',
      '.eq("status", "sent")',
      '.is("deleted_at", null)',
      '.not("last_sent_to", "is", null)',
      '.lt("auto_reminder_count", MAX_AUTO_REMINDERS)',
      '.lte("due_by", cutoff)',
      '.eq("auto_reminders_enabled", true)',
    ]) {
      expect(SEND_REMINDERS).toContain(filter);
    }
  });

  it("counts each reminder against the owner's daily email limit (insert then count)", () => {
    const insertAt = SEND_REMINDERS.indexOf('from("email_usage").insert');
    const countAt  = SEND_REMINDERS.indexOf('from("email_usage")', insertAt + 1);
    const sendAt   = SEND_REMINDERS.indexOf("sendTransactionalEmail({\n      // Same From rule");
    expect(insertAt).toBeGreaterThan(-1);
    expect(countAt).toBeGreaterThan(insertAt);
    expect(sendAt).toBeGreaterThan(countAt);
    expect(SEND_REMINDERS).toContain('if ((count ?? 0) > DAILY_EMAIL_LIMIT) return "over_daily_limit";');
  });

  it("shares send-invoice's daily limit value", () => {
    const limit = (src) => src.match(/const DAILY_EMAIL_LIMIT = (\d+);/)?.[1];
    expect(limit(SEND_REMINDERS)).toBeDefined();
    expect(limit(SEND_REMINDERS)).toBe(limit(SEND_INVOICE));
  });

  it("records the reminder only after Resend accepted it", () => {
    const fn = SEND_REMINDERS.slice(SEND_REMINDERS.indexOf("async function sendOneReminder("));
    const failAt   = fn.indexOf("if (!result.ok)");
    const updateAt = fn.indexOf("auto_reminder_count: (invoice.auto_reminder_count ?? 0) + 1");
    expect(failAt).toBeGreaterThan(-1);
    expect(updateAt).toBeGreaterThan(failAt);
    expect(fn.slice(failAt, updateAt)).toContain('return "failed";');
    expect(fn).toContain("last_auto_reminder_at: now.toISOString()");
  });

  it("keeps the update scoped to the owner's own row", () => {
    expect(SEND_REMINDERS).toMatch(/\.eq\("id", invoice\.id\)\s*\.eq\("user_id", owner\.user_id\)/);
  });

  it("a failed or crashing send never aborts the run", () => {
    const fn = SEND_REMINDERS.slice(SEND_REMINDERS.indexOf("async function sendOneReminder("));
    expect(fn).toMatch(/try \{/);
    expect(fn).toMatch(/catch \(err\) \{[\s\S]*?return "failed";/);
    expect(SEND_REMINDERS).toMatch(/\} else \{\s*summary\.failed\+\+;/);
  });

  it("bounds every query and paces sends", () => {
    expect(SEND_REMINDERS).toContain(".limit(OWNER_PAGE_SIZE)");
    expect(SEND_REMINDERS).toContain(".limit(INVOICES_PER_OWNER)");
    expect(SEND_REMINDERS).toContain(".limit(MAX_TRIAL_NOTICES_PER_RUN)");
    expect(SEND_REMINDERS).toMatch(/const TIME_BUDGET_MS = /);
    expect(SEND_REMINDERS).toContain("await sleep(SEND_GAP_MS)");
  });

  it("logs a run summary and never logs an email address", () => {
    expect(SEND_REMINDERS).toContain('console.log("[send-reminders] run summary"');
    const logLines = SEND_REMINDERS.split("\n").filter((l) => /console\.(log|error|warn)\(/.test(l));
    expect(logLines.length).toBeGreaterThan(0);
    for (const line of logLines) {
      expect(line).not.toMatch(/last_sent_to|vendorEmail|[(,]\s*to\s*[,)]/);
    }
  });

  it("sends no PDF and replies go to the vendor", () => {
    expect(SEND_REMINDERS).not.toContain("attachments");
    expect(SEND_REMINDERS).toContain("replyTo: vendorEmail,");
    expect(SEND_REMINDERS).toContain("to: invoice.last_sent_to as string,");
  });

  it("explains why reminders are transactional under CASL", () => {
    expect(SEND_REMINDERS).toMatch(/CASL/);
    expect(SEND_REMINDERS).toMatch(/transactional/);
    expect(SEND_REMINDERS).toContain("s.6(6)(b)");
  });

  it("is deployed without the gateway JWT check (cron sends the secret instead)", () => {
    expect(CONFIG_TOML).toMatch(/\[functions\.send-reminders\]\s*\n(#.*\n)?verify_jwt = false/);
  });
});

describe("Auto reminders: reminder email", () => {
  const base = {
    receiptNumber: "001014",
    customerName: "Sample Client Co.",
    vendorName: "Acme Plumbing",
    vendorEmail: "acme@example.com",
    vendorPhone: "902-555-0100",
    vendorAddress: "12 Main St, Halifax NS",
    total: "1234.5",
    currency: "CAD",
    dueBy: "2026-11-20",
    paymentUrl: "https://buy.stripe.com/test",
    showBranding: false,
  };

  it("has the invoice number, amount, original due date and vendor contact", () => {
    const { html } = buildReminderEmail(base);
    expect(html).toContain("#001014");
    expect(html).toContain("$1,234.50 CAD");
    expect(html).toContain("November 20, 2026");
    expect(html).toContain("Acme Plumbing");
    expect(html).toContain("acme@example.com");
    expect(html).toContain("902-555-0100");
    expect(html).toContain("12 Main St, Halifax NS");
    expect(html).toContain("Hi Sample Client Co.,");
  });

  it("uses the same subject as a manual reminder", () => {
    expect(buildReminderEmail(base).subject).toBe("Friendly reminder: Invoice #001014 from Acme Plumbing");
  });

  it("keeps header-breaking characters out of the subject", () => {
    const { subject } = buildReminderEmail({ ...base, vendorName: "Evil\r\nBcc: x@y.z" });
    expect(subject).not.toMatch(/[\r\n]/);
  });

  it("escapes user-entered text", () => {
    const { html } = buildReminderEmail({ ...base, customerName: "<script>x</script>", vendorName: 'A "B" & C' });
    expect(html).not.toContain("<script>x</script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("A &quot;B&quot; &amp; C");
  });

  it("only shows Pay Now for an http(s) link, escaped", () => {
    expect(buildReminderEmail(base).html).toContain('href="https://buy.stripe.com/test"');
    expect(buildReminderEmail({ ...base, paymentUrl: "javascript:alert(1)" }).html).not.toContain("Pay Now");
    expect(buildReminderEmail({ ...base, paymentUrl: null }).html).not.toContain("Pay Now");
    const quoted = buildReminderEmail({ ...base, paymentUrl: 'https://x.test/"onmouseover="y' }).html;
    expect(quoted).not.toContain('"onmouseover="');
  });

  it("shows 'Sent via InvoicePrepper' only when the sender lacks paid features", () => {
    expect(buildReminderEmail({ ...base, showBranding: false }).html).not.toContain("Sent via");
    expect(buildReminderEmail({ ...base, showBranding: true }).html).toContain("Sent via");
    expect(SEND_REMINDERS).toContain("showBranding: !isPaid,");
  });

  it("tells the client what to do if they already paid, in plain words, with no m-dashes", () => {
    const { html, subject } = buildReminderEmail(base);
    expect(html).toContain("If you have already paid");
    expect(html + subject).not.toContain("\u2014");
  });

  it("formats amounts like the invoice email", () => {
    expect(formatAmount(1234.5, "USD")).toBe("$1,234.50 USD");
    expect(formatAmount(1234.5, "EUR")).toBe("EUR 1,234.50");
    expect(formatAmount(1234, "JPY")).toBe("JPY 1,234");
    expect(formatAmount(10, "bad")).toBe("$10.00 CAD");
    expect(formatAmount("not a number", "CAD")).toBe("$0.00 CAD");
  });

  it("prints the due date as the same calendar date it was saved as", () => {
    expect(formatDueDate("2026-01-01")).toBe("January 1, 2026");
  });
});

describe("Auto reminders: send-invoice records the recipient", () => {
  const recordAt = SEND_INVOICE.indexOf(".update({ last_sent_to: to })");
  const sendFailAt = SEND_INVOICE.indexOf("if (!sendResult.ok)");
  const gateAt = SEND_INVOICE.search(/if \(!isPro && !isAdmin\)/);

  it("writes last_sent_to after a successful send", () => {
    expect(recordAt).toBeGreaterThan(-1);
    expect(sendFailAt).toBeGreaterThan(-1);
    expect(recordAt).toBeGreaterThan(sendFailAt);
  });

  it("keeps the Pro gate first", () => {
    expect(gateAt).toBeGreaterThan(-1);
    expect(gateAt).toBeLessThan(recordAt);
  });

  it("uses the service role (users can't write receipts) scoped to the caller's row", () => {
    const block = SEND_INVOICE.slice(SEND_INVOICE.indexOf("if (!isQuote) {\n    const admin"), recordAt + 200);
    expect(block).toContain('Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")');
    expect(block).toContain('.eq("id", receipt_id).eq("user_id", user.id)');
  });

  it("only records invoices, so a converted quote never inherits a recipient", () => {
    expect(SEND_INVOICE).toMatch(/if \(!isQuote\) \{\s*\n\s*const admin = createClient/);
  });

  it("does not fail the request if recording fails (the email already went)", () => {
    expect(SEND_INVOICE).toMatch(/if \(recordError\) console\.error\(/);
  });

  it("shows the 'Sent via InvoicePrepper' footer only when the sender lacks paid features", () => {
    expect(SEND_INVOICE).toContain("const showBranding = !isPro;");
    const footerAt = SEND_INVOICE.indexOf("Sent via <a");
    expect(footerAt).toBeGreaterThan(-1);
    expect(SEND_INVOICE.slice(footerAt - 200, footerAt)).toContain("${showBranding ? `");
  });
});

describe("Auto reminders: who can write the new columns", () => {
  it("receipts ALLOWED_FIELDS does not let users set reminder columns", () => {
    const line = RECEIPTS_FN.match(/const ALLOWED_FIELDS\s*=\s*\[([^\]]*)\]/);
    expect(line).not.toBeNull();
    for (const col of ["last_sent_to", "auto_reminder_count", "last_auto_reminder_at"]) {
      expect(line[1]).not.toContain(col);
    }
  });

  it("the profile function saves the switch as a strict boolean", () => {
    expect(PROFILE_FN).toContain("payload.auto_reminders_enabled = body.auto_reminders_enabled === true;");
  });

  it("the switch is not a protected billing column", () => {
    expect(read("supabase/migrations/021_lock_down_direct_writes.sql")).not.toContain("auto_reminders_enabled");
    expect(MIGRATION_025).not.toMatch(/CREATE OR REPLACE FUNCTION public\.protect_profile_columns/);
  });
});

describe("Auto reminders: migration 025", () => {
  it("adds the receipt columns with a zero default count", () => {
    expect(MIGRATION_025).toMatch(/ADD COLUMN IF NOT EXISTS last_sent_to\s+text,/);
    expect(MIGRATION_025).toMatch(/ADD COLUMN IF NOT EXISTS auto_reminder_count\s+int NOT NULL DEFAULT 0,/);
    expect(MIGRATION_025).toMatch(/ADD COLUMN IF NOT EXISTS last_auto_reminder_at\s+timestamptz;/);
  });

  it("adds the profile switch, off by default", () => {
    expect(MIGRATION_025).toMatch(/ADD COLUMN IF NOT EXISTS auto_reminders_enabled boolean NOT NULL DEFAULT false;/);
  });

  it("enables pg_cron and pg_net only if missing", () => {
    expect(MIGRATION_025).toMatch(/CREATE EXTENSION IF NOT EXISTS pg_cron/);
    expect(MIGRATION_025).toMatch(/CREATE EXTENSION IF NOT EXISTS pg_net/);
  });

  it("removes an existing job of the same name before scheduling, so re-runs don't duplicate it", () => {
    const unscheduleAt = MIGRATION_025.indexOf("SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname = 'send-reminders-daily';");
    const scheduleAt = MIGRATION_025.indexOf("SELECT cron.schedule(");
    expect(unscheduleAt).toBeGreaterThan(-1);
    expect(scheduleAt).toBeGreaterThan(unscheduleAt);
  });

  it("runs daily at 14:00 UTC and POSTs to send-reminders", () => {
    expect(MIGRATION_025).toMatch(/'send-reminders-daily',\s*\n\s*'0 14 \* \* \*'/);
    expect(MIGRATION_025).toContain("net.http_post(");
    expect(MIGRATION_025).toContain("|| '/functions/v1/send-reminders'");
  });

  it("reads the project URL and the secret from Vault and sends the secret in a header", () => {
    expect(MIGRATION_025).toContain("(SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'project_url')");
    expect(MIGRATION_025).toContain("'x-cron-secret', (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'cron_secret')");
    expect(SEND_REMINDERS).toContain("CRON_SECRET_HEADER");
    expect(read("supabase/functions/_shared/cronAuth.ts")).toContain('CRON_SECRET_HEADER = "x-cron-secret"');
  });

  it("raises pg_net's 2 second default timeout", () => {
    expect(MIGRATION_025).toMatch(/timeout_milliseconds := \d{5,}/);
  });

  it("contains no secrets or real project URL (the repo is public)", () => {
    expect(MIGRATION_025).not.toMatch(/https:\/\/[a-z0-9]{20}\.supabase\.co/);
    expect(MIGRATION_025).not.toMatch(/eyJ[A-Za-z0-9_-]{10,}/);
    expect(MIGRATION_025).not.toMatch(/sb_secret_/);
    // vault.create_secret only ever appears in the setup instructions (comments).
    const createLines = MIGRATION_025.split("\n").filter((l) => l.includes("vault.create_secret"));
    expect(createLines.length).toBeGreaterThan(0);
    for (const line of createLines) expect(line.trim().startsWith("--")).toBe(true);
  });

  it("documents the one-time Vault and CRON_SECRET setup", () => {
    expect(MIGRATION_025).toMatch(/ONE-TIME SETUP/);
    expect(MIGRATION_025).toContain("CRON_SECRET");
  });

  it("uses no m-dashes", () => {
    expect(MIGRATION_025).not.toContain("\u2014");
    expect(SEND_REMINDERS).not.toContain("\u2014");
  });
});

}); // Security
