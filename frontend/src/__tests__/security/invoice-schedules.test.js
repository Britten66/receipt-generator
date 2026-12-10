/*
  ══════════════════════════════════════════════════════════════════════════════
  SECURITY TEST: "Remind me to invoice" and phone notifications
  File: security/invoice-schedules.test.js
  ══════════════════════════════════════════════════════════════════════════════

  WHY THIS MATTERS (threat model):
  ─────────────────────────────────
  Reminders hold client names and run unattended every day. A gap here means
  one person reading or changing another's reminders, a stranger's phone
  receiving someone's client names, or the daily job sending something to a
  client. Like the other security tests, the migration, the edge functions
  and the service worker are read as text and the load-bearing lines asserted.

  WHAT WE VERIFY:
  ───────────────
  1.  Migration 028: RLS on, browser roles revoked, rows deleted with the
      account, one row per phone, HTTPS endpoints, same limits as the app
  2.  invoice-schedules: checks the caller first, pins every query to them,
      writes only cleaned fields, caps the count
  3.  push-subscriptions: checks the caller first, validates the
      subscription, deletes and test-sends only the caller's phones
  4.  send-reminders: the schedule step can't stop the other steps, records a
      notice only after delivery, removes gone phones, and never touches
      invoices or emails a client
  5.  The service worker never intercepts pages and only opens this app
  6.  No m-dashes in anything new
  ══════════════════════════════════════════════════════════════════════════════
*/

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const read = (p) => readFileSync(resolve(root, p), "utf8");

const migration = read("supabase/migrations/028_invoice_schedules_push.sql");
const schedulesFn = read("supabase/functions/invoice-schedules/index.ts");
const pushFn = read("supabase/functions/push-subscriptions/index.ts");
const job = read("supabase/functions/send-reminders/index.ts");
const jobStep = job.slice(job.indexOf("async function sendScheduleNotices"));
const sw = read("frontend/public/push-sw.js");
const config = read("supabase/config.toml");

// Index of the first database call after the auth check line.
const firstDbCall = (src) => src.indexOf('.from("');

describe("Security", () => {
  describe("Remind me to invoice: migration 028", () => {
    it("locks both tables to the service role", () => {
      for (const table of ["invoice_schedules", "push_subscriptions"]) {
        expect(migration).toContain(`ALTER TABLE public.${table}`);
        expect(migration).toMatch(new RegExp(`ALTER TABLE public\\.${table}\\s+ENABLE ROW LEVEL SECURITY`));
        expect(migration).toMatch(new RegExp(`REVOKE ALL ON public\\.${table}\\s+FROM PUBLIC, anon, authenticated`));
        expect(migration).toMatch(new RegExp(`GRANT\\s+ALL ON public\\.${table}\\s+TO service_role`));
      }
      expect(migration).not.toMatch(/CREATE POLICY/);
    });

    it("deletes reminders and phones with the account", () => {
      expect(migration.match(/REFERENCES auth\.users \(id\) ON DELETE CASCADE/g)).toHaveLength(2);
    });

    it("keeps one row per phone, HTTPS only, and the app's limits", () => {
      expect(migration).toContain("CREATE UNIQUE INDEX IF NOT EXISTS push_subscriptions_endpoint_key ON public.push_subscriptions (endpoint)");
      expect(migration).toContain("endpoint LIKE 'https://%'");
      expect(migration).toContain("day_of_month BETWEEN 1 AND 31");
      expect(migration).toContain("lead_days BETWEEN 0 AND 14");
      expect(migration).toContain("char_length(client_name) BETWEEN 1 AND 120");
    });
  });

  describe("Remind me to invoice: invoice-schedules function", () => {
    it("checks the caller before any database work", () => {
      const auth = schedulesFn.indexOf("auth.getUser()");
      expect(auth).toBeGreaterThan(-1);
      expect(schedulesFn.indexOf('return reply({ error: "Unauthorized" }, 401)')).toBeGreaterThan(auth);
      expect(firstDbCall(schedulesFn)).toBeGreaterThan(auth);
    });

    it("pins every read, change and delete to the caller", () => {
      expect(schedulesFn.match(/\.eq\("user_id", user\.id\)/g).length).toBeGreaterThanOrEqual(4);
      expect(schedulesFn).toContain("insert({ ...cleaned.value, user_id: user.id })");
      expect(schedulesFn).toMatch(/\.eq\("id", id\)\.eq\("user_id", user\.id\)/);
    });

    it("writes only cleaned fields and caps the count", () => {
      expect(schedulesFn).toContain("cleanScheduleInput(");
      expect(schedulesFn).toContain("MAX_SCHEDULES_PER_USER");
      expect(schedulesFn).toContain("UUID_RE.test(id)");
    });
  });

  describe("Remind me to invoice: push-subscriptions function", () => {
    it("checks the caller before any database work", () => {
      const auth = pushFn.indexOf("auth.getUser()");
      expect(auth).toBeGreaterThan(-1);
      expect(firstDbCall(pushFn)).toBeGreaterThan(auth);
    });

    it("validates the subscription and only touches the caller's phones", () => {
      expect(pushFn.indexOf("isSubscription(sub)")).toBeLessThan(pushFn.indexOf(".upsert("));
      expect(pushFn).toMatch(/\.delete\(\)\.eq\("endpoint", endpoint\)\.eq\("user_id", user\.id\)/);
      expect(pushFn).toMatch(/select\("id, endpoint, p256dh, auth"\)\.eq\("user_id", user\.id\)/);
    });
  });

  describe("Remind me to invoice: the daily job", () => {
    it("runs as its own step that can't stop the others", () => {
      expect(job).toMatch(/await sendScheduleNotices\(db, now, deadline\)\.catch\(/);
      expect(job.indexOf("sendScheduleNotices(db, now, deadline)")).toBeGreaterThan(job.indexOf("sendReminders(db, now, deadline)"));
    });

    it("records a notice only after a phone or the email took it", () => {
      const record = jobStep.indexOf('update({ [column]: today })');
      expect(record).toBeGreaterThan(-1);
      expect(jobStep.lastIndexOf("if (!delivered) {", record)).toBeGreaterThan(jobStep.indexOf("sendTransactionalEmail("));
    });

    it("removes phones the push service says are gone", () => {
      expect(jobStep).toMatch(/status === 404 \|\| status === 410/);
      expect(jobStep).toContain('db.from("push_subscriptions").delete().eq("id", phone.id)');
    });

    it("never touches invoices and only ever writes to the account's own address", () => {
      expect(jobStep).not.toContain('from("receipts")');
      expect(jobStep).not.toContain("send-invoice");
      expect(jobStep).toContain("db.auth.admin.getUserById(s.user_id)");
      expect(jobStep).not.toMatch(/customer|last_sent_to/);
    });
  });

  describe("Remind me to invoice: service worker", () => {
    it("never intercepts pages", () => {
      expect(sw).not.toMatch(/addEventListener\(\s*["']fetch["']/);
      expect(sw).not.toMatch(/caches\./);
    });

    it("only ever opens a page of this app", () => {
      expect(sw).toContain("if (url.origin !== self.location.origin)");
    });
  });

  it("registers both functions with the in-code auth check", () => {
    expect(config).toMatch(/\[functions\.invoice-schedules\]\n[^\n]*\nverify_jwt = false/);
    expect(config).toMatch(/\[functions\.push-subscriptions\]\n[^\n]*\nverify_jwt = false/);
  });

  it("uses no m-dashes in anything new", () => {
    const files = [
      migration, schedulesFn, pushFn, jobStep, sw,
      read("supabase/functions/_shared/invoiceSchedule.ts"),
      read("supabase/functions/_shared/webPush.ts"),
      read("frontend/src/features/reminders/InvoiceSchedules.jsx"),
      read("frontend/src/api/push.js"),
      read("frontend/src/api/invoiceSchedules.js"),
    ];
    for (const text of files) expect(text).not.toMatch(/—/);
  });
});
