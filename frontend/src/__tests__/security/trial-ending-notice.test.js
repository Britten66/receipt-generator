/*
  ══════════════════════════════════════════════════════════════════════════════
  SECURITY TEST: Trial-ending notice
  File: security/trial-ending-notice.test.js
  ══════════════════════════════════════════════════════════════════════════════

  WHY THIS MATTERS (threat model):
  ─────────────────────────────────
  The daily send-reminders run also tells accounts that their 14-day Pro
  trial (migration 024) is about to end. It is sent without marketing
  consent, which CASL only allows for a factual notice about the person's own
  account (s.6(6)(d)). So it must stay strictly factual, go out once per
  account, and never reach someone who is paying, whose Pro came from a
  referral rather than a trial, or whose trial already ended.

  WHAT WE VERIFY:
  ───────────────
  1. isTrialNoticeDue: only trial accounts on free tier with no subscription,
     whose Pro ends within the next 2 days, and only once
  2. The email states when the trial ends, what changes, that invoices are
     kept and where the plans are, with no promotional language
  3. It identifies the sender and how to reach them
  4. send-reminders runs notices before reminders, sends to the login email,
     and records the notice only after a successful send
  5. Migration 025: trial_notices is service-role only and removed with the
     account
  ══════════════════════════════════════════════════════════════════════════════
*/

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { isTrialNoticeDue, TRIAL_NOTICE_WINDOW_DAYS } from "../../../../supabase/functions/_shared/reminders.ts";
import { buildTrialEndingEmail } from "../../../../supabase/functions/send-reminders/templates.ts";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const read = (p) => readFileSync(resolve(REPO_ROOT, p), "utf8");

const SEND_REMINDERS = read("supabase/functions/send-reminders/index.ts");
const MIGRATION_025  = read("supabase/migrations/025_auto_reminders.sql");

const NOW = new Date("2026-12-05T14:00:05Z");
// 8:00 a.m. Eastern on December 7, just inside the 2-day window.
const ENDS_SOON = "2026-12-07T13:00:00Z";

function trialProfile(overrides = {}) {
  return {
    pro_trial_started_at: "2026-11-23T13:00:00Z",
    tier: "free",
    stripe_subscription_id: null,
    pro_grant_until: ENDS_SOON,
    ...overrides,
  };
}

describe("Security", () => {

describe("Trial notice: who gets it", () => {
  it("uses a 2-day window", () => {
    expect(TRIAL_NOTICE_WINDOW_DAYS).toBe(2);
  });

  it("goes to a free trial account whose Pro ends within 2 days", () => {
    expect(isTrialNoticeDue(trialProfile(), false, NOW)).toBe(true);
  });

  it("goes out once per account", () => {
    expect(isTrialNoticeDue(trialProfile(), true, NOW)).toBe(false);
  });

  it("not for Pro that came from a referral, not a trial", () => {
    expect(isTrialNoticeDue(trialProfile({ pro_trial_started_at: null }), false, NOW)).toBe(false);
  });

  it("not for anyone already paying", () => {
    expect(isTrialNoticeDue(trialProfile({ tier: "pro" }), false, NOW)).toBe(false);
    expect(isTrialNoticeDue(trialProfile({ tier: "voice" }), false, NOW)).toBe(false);
    expect(isTrialNoticeDue(trialProfile({ stripe_subscription_id: "sub_123" }), false, NOW)).toBe(false);
  });

  it("not when the trial already ended, and not too early", () => {
    expect(isTrialNoticeDue(trialProfile({ pro_grant_until: "2026-12-05T13:00:00Z" }), false, NOW)).toBe(false);
    expect(isTrialNoticeDue(trialProfile({ pro_grant_until: "2026-12-08T13:00:00Z" }), false, NOW)).toBe(false);
  });

  it("includes the exact 2-day edge", () => {
    expect(isTrialNoticeDue(trialProfile({ pro_grant_until: "2026-12-07T14:00:05Z" }), false, NOW)).toBe(true);
  });

  it("fails closed on missing or broken data", () => {
    expect(isTrialNoticeDue(null, false, NOW)).toBe(false);
    expect(isTrialNoticeDue(trialProfile({ pro_grant_until: null }), false, NOW)).toBe(false);
    expect(isTrialNoticeDue(trialProfile({ pro_grant_until: "not a date" }), false, NOW)).toBe(false);
  });
});

describe("Trial notice: what it says", () => {
  const { subject, html } = buildTrialEndingEmail({ endsAt: ENDS_SOON, hasInvoiceCap: true, mailingAddress: "123 Test St, Halifax NS" });
  const text = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

  it("says when the trial ends, with the time zone named", () => {
    expect(subject).toBe("Your InvoicePrepper Pro trial ends on December 7, 2026");
    expect(text).toContain("ends on December 7, 2026 at");
    expect(text).toContain("Eastern time");
  });

  it("says what changes and that invoices are kept", () => {
    expect(text).toContain("moves to the Free plan");
    expect(text).toContain("up to 3 invoices or quotes a month");
    expect(text).toContain("Pro features stop");
    expect(text).toContain("Nothing is deleted");
  });

  it("says where to upgrade and that nothing is charged", () => {
    expect(text).toContain("open Billing from the menu");
    expect(text).toContain("You will not be charged");
  });

  it("leaves out the monthly cap for grandfathered accounts that don't have one", () => {
    const uncapped = buildTrialEndingEmail({ endsAt: ENDS_SOON, hasInvoiceCap: false });
    expect(uncapped.html).not.toContain("3 invoices or quotes a month");
  });

  it("identifies the sender and how to reach them", () => {
    expect(text).toContain("Sent by First Sip Solutions Web Development (InvoicePrepper), 123 Test St, Halifax NS");
    expect(text).toContain("support@invoiceprepper.com");
    expect(text).toContain("notice about your InvoicePrepper account");
  });

  it("stays factual: no offers, urgency or selling", () => {
    const promo = /limited time|don't miss|hurry|act now|special offer|discount|% off|exclusive|last chance|deal|save \$|unlock|upgrade now|free month/i;
    expect(subject).not.toMatch(promo);
    expect(text).not.toMatch(promo);
  });

  it("uses no m-dashes", () => {
    expect(subject + html).not.toContain("\u2014");
  });
});

describe("Trial notice: send-reminders", () => {
  it("runs trial notices before reminders, so a long reminder run can't crowd them out", () => {
    const trialAt = SEND_REMINDERS.indexOf("await sendTrialNotices(db, now, deadline)");
    const remindersAt = SEND_REMINDERS.indexOf("await sendReminders(db, now, deadline)");
    expect(trialAt).toBeGreaterThan(-1);
    expect(remindersAt).toBeGreaterThan(trialAt);
  });

  it("pre-filters on the same rules in SQL", () => {
    for (const filter of [
      '.not("pro_trial_started_at", "is", null)',
      '.eq("tier", "free")',
      '.is("stripe_subscription_id", null)',
      '.gt("pro_grant_until", now.toISOString())',
      '.lte("pro_grant_until", windowEnd.toISOString())',
    ]) {
      expect(SEND_REMINDERS).toContain(filter);
    }
    expect(SEND_REMINDERS).toContain('from("trial_notices").select("user_id")');
    expect(SEND_REMINDERS).toContain("isTrialNoticeDue(profile, alreadyNotified.has(profile.user_id), now)");
  });

  it("sends to the login email, from InvoicePrepper, with replies to support", () => {
    const fn = SEND_REMINDERS.slice(SEND_REMINDERS.indexOf("async function sendTrialNotices("), SEND_REMINDERS.indexOf("async function sendReminders("));
    expect(fn).toContain("db.auth.admin.getUserById(profile.user_id)");
    expect(fn).toContain('from: "InvoicePrepper <noreply@invoiceprepper.com>"');
    expect(fn).toContain("replyTo: SUPPORT_EMAIL");
    expect(fn).not.toContain("sendCommercialEmail");
  });

  it("records the notice only after a successful send", () => {
    const fn = SEND_REMINDERS.slice(SEND_REMINDERS.indexOf("async function sendTrialNotices("), SEND_REMINDERS.indexOf("async function sendReminders("));
    const failAt = fn.indexOf("if (!result.ok)");
    const insertAt = fn.indexOf('from("trial_notices").insert');
    expect(failAt).toBeGreaterThan(-1);
    expect(insertAt).toBeGreaterThan(failAt);
    expect(fn.slice(failAt, insertAt)).toContain("} else {");
  });

  it("explains the CASL basis for sending without consent", () => {
    expect(SEND_REMINDERS).toContain("s.6(6)(d)");
    expect(read("supabase/functions/send-reminders/templates.ts")).toMatch(/Strictly factual/);
  });
});

describe("Trial notice: migration 025", () => {
  it("keys trial_notices on the profile's user_id (text) and timestamps it", () => {
    expect(MIGRATION_025).toMatch(/user_id\s+text PRIMARY KEY REFERENCES public\.profiles \(user_id\) ON DELETE CASCADE/);
    expect(MIGRATION_025).toMatch(/notified_at timestamptz NOT NULL DEFAULT now\(\)/);
  });

  it("is service-role only: RLS on, no policies, default grants revoked", () => {
    expect(MIGRATION_025).toContain("ALTER TABLE public.trial_notices ENABLE ROW LEVEL SECURITY;");
    expect(MIGRATION_025).not.toMatch(/CREATE POLICY/i);
    expect(MIGRATION_025).toContain("REVOKE ALL ON public.trial_notices FROM anon, authenticated;");
  });
});

}); // Security
