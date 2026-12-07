/*
  ══════════════════════════════════════════════════════════════════════════════
  SECURITY TEST: Send Invoice. Pro-only on the server
  File: security/send-invoice-pro-gate.test.js
  ══════════════════════════════════════════════════════════════════════════════

  WHY THIS MATTERS (threat model):
  ─────────────────────────────────
  Emailing invoices is the main Pro feature. The app hides the Send button
  from free users, but send-invoice is a public edge function: any signed-in
  user can call it with their own token from the browser console. Before this
  check it read the tier only to pick the From name, so a free user could
  send up to the daily limit for free.

  Paid access is decided by supabase/functions/_shared/entitlements.ts so it
  matches what the profile function shows the frontend: pro or voice tier, or
  an active referral grant. Grandfathered free users (legacy_unlimited_invoices)
  are exempt from the invoice cap only, not from the Pro gate.

  WHAT WE VERIFY:
  ───────────────
  1. hasPaidFeatures: free, missing and expired-grant profiles are refused
  2. hasPaidFeatures: pro, voice and active-grant profiles are allowed
  3. legacy_unlimited_invoices alone does not grant Pro features
  4. send-invoice refuses non-Pro callers with 403
  5. The refusal happens before the rate-limit insert and before any email send
  6. send-invoice reads pro_grant_until so referral grants keep working
  ══════════════════════════════════════════════════════════════════════════════
*/

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { hasPaidFeatures } from "../../../../supabase/functions/_shared/entitlements.ts";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const SEND_INVOICE = readFileSync(resolve(REPO_ROOT, "supabase/functions/send-invoice/index.ts"), "utf8");

const NOW = Date.parse("2026-12-05T12:00:00Z");
const FUTURE = "2026-12-20T00:00:00Z";
const PAST = "2026-11-01T00:00:00Z";

describe("Security", () => {
  describe("Send invoice: Pro access rules", () => {
    it("refuses a free profile", () => {
      expect(hasPaidFeatures({ tier: "free" }, NOW)).toBe(false);
    });

    it("refuses a missing profile", () => {
      expect(hasPaidFeatures(null, NOW)).toBe(false);
      expect(hasPaidFeatures(undefined, NOW)).toBe(false);
    });

    it("treats a missing tier as free", () => {
      expect(hasPaidFeatures({}, NOW)).toBe(false);
    });

    it("allows pro and voice", () => {
      expect(hasPaidFeatures({ tier: "pro" }, NOW)).toBe(true);
      expect(hasPaidFeatures({ tier: "voice" }, NOW)).toBe(true);
    });

    it("allows a free profile with an active referral grant", () => {
      expect(hasPaidFeatures({ tier: "free", pro_grant_until: FUTURE }, NOW)).toBe(true);
    });

    it("refuses a free profile whose grant has expired", () => {
      expect(hasPaidFeatures({ tier: "free", pro_grant_until: PAST }, NOW)).toBe(false);
    });

    it("does not treat grandfathered unlimited invoices as Pro", () => {
      expect(hasPaidFeatures({ tier: "free", legacy_unlimited_invoices: true }, NOW)).toBe(false);
    });
  });

  describe("Send invoice: server-side Pro gate", () => {
    const gateAt = SEND_INVOICE.search(/if \(!isPro && !isAdmin\)/);
    const rateLimitInsertAt = SEND_INVOICE.indexOf('from("email_usage").insert');
    const sendAt = SEND_INVOICE.indexOf("sendTransactionalEmail(");

    it("decides Pro with the shared entitlement helper", () => {
      expect(SEND_INVOICE).toMatch(/import \{ hasPaidFeatures \} from "\.\.\/_shared\/entitlements\.ts"/);
      expect(SEND_INVOICE).toMatch(/const isPro = hasPaidFeatures\(profile\)/);
    });

    it("reads pro_grant_until so referral grants keep sending", () => {
      expect(SEND_INVOICE).toMatch(/select\("tier, pro_grant_until,/);
    });

    it("returns 403 for callers without Pro", () => {
      expect(gateAt).toBeGreaterThan(-1);
      const gate = SEND_INVOICE.slice(gateAt, gateAt + 300);
      expect(gate).toMatch(/status: 403/);
    });

    it("refuses before using a daily send slot", () => {
      expect(rateLimitInsertAt).toBeGreaterThan(-1);
      expect(gateAt).toBeLessThan(rateLimitInsertAt);
    });

    it("refuses before any email is sent", () => {
      expect(sendAt).toBeGreaterThan(-1);
      expect(gateAt).toBeLessThan(sendAt);
    });
  });
});
