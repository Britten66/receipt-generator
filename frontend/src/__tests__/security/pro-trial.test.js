/*
  ══════════════════════════════════════════════════════════════════════════════
  SECURITY TEST: Pro trial. One per account, and only the database starts it
  File: security/pro-trial.test.js
  ══════════════════════════════════════════════════════════════════════════════

  WHY THIS MATTERS (threat model):
  ─────────────────────────────────
  The 14-day reverse trial hands out real Pro features (emailing invoices,
  logo, no monthly invoice cap) with no card on file. pro_grant_until is what
  grants them, and pro_trial_started_at is the only thing standing between a
  user and a second, third and fourth trial. The anon key and the user's own
  JWT are both in the browser, so if either column could be written through
  PostgREST, anyone could give themselves Pro forever.

  Migration 024 closes that the same way 021 closed tier and Stripe IDs:
    - both columns are pinned by protect_profile_columns() for user tokens
    - only start_pro_trial(), a SECURITY DEFINER function, can set them, and
      only on the caller's own row, only once, only for a free account with
      no subscription, and capped at now() + 90 days like referral grants
    - anon can't call it at all

  WHAT WE VERIFY:
  ───────────────
  1. 024 adds pro_trial_started_at and protects it on UPDATE and INSERT
  2. 024's trigger function is 021's, unchanged apart from the new column
  3. start_pro_trial(): SECURITY DEFINER, pinned search_path, caller's row
     only, row lock, eligibility checks, 14 days, 90-day cap
  4. Execute is revoked from PUBLIC and anon, granted to authenticated
  5. The grant arithmetic (replicated from the SQL) extends, never shortens
     an active grant, and never passes the cap
  6. proTrial.ts: eligibility mirrors the SQL; days left; trial_available is
     never offered to someone with Pro access; trial_days_left is an integer
  7. The send-invoice gate (hasPaidFeatures) honours a running trial and
     locks again when it ends
  8. The profile function starts the trial for new accounts, survives a
     failed start, and returns the trial fields on every response
  ══════════════════════════════════════════════════════════════════════════════
*/

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import {
  NO_CARD_TRIAL_DAYS, CARD_TRIAL_DAYS, isTrialEligible, trialDaysLeft, trialFields,
} from "../../../../supabase/functions/_shared/proTrial.ts";
import { hasPaidFeatures } from "../../../../supabase/functions/_shared/entitlements.ts";
import { CARD_TRIAL_DAYS as FRONTEND_TRIAL_DAYS } from "../../lib/constants";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const read = (p) => readFileSync(resolve(REPO_ROOT, p), "utf8");
const M021 = read("supabase/migrations/021_lock_down_direct_writes.sql");
const M024 = read("supabase/migrations/024_pro_trial.sql");
const PROFILE_FN = read("supabase/functions/profile/index.ts");

// The SQL of one function, from CREATE OR REPLACE to its closing $$;
function functionSql(sql, name) {
  const start = sql.indexOf(`CREATE OR REPLACE FUNCTION public.${name}()`);
  if (start === -1) return "";
  const end = sql.indexOf("\n$$;", start);
  return sql.slice(start, end + 4);
}
const squash = (s) => s.replace(/\s+/g, "");

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse("2026-12-06T12:00:00Z");
const iso = (ms) => new Date(ms).toISOString();

// ── Replicated from start_pro_trial() in supabase/migrations/024_pro_trial.sql ──
function trialGrantUntil(currentGrant, now) {
  const base = Math.max(currentGrant ?? now, now);
  const cap = now + 90 * DAY;
  const next = base + 14 * DAY;
  // Over the cap: stop at the cap, but never shorten a grant that is already longer.
  return next > cap ? Math.max(cap, currentGrant ?? cap) : next;
}
// ─────────────────────────────────────────────────────────────────────────────

describe("Security", () => {
  describe("Pro trial: migration 024 protects the trial columns", () => {
    const trigger024 = functionSql(M024, "protect_profile_columns");
    const trigger021 = functionSql(M021, "protect_profile_columns");

    it("adds pro_trial_started_at as a nullable timestamp", () => {
      expect(M024).toMatch(/ADD COLUMN IF NOT EXISTS pro_trial_started_at timestamptz;/);
    });

    it("pins pro_trial_started_at and pro_grant_until for user tokens on UPDATE", () => {
      const list = trigger024.match(/protected text\[\] := ARRAY\[([\s\S]*?)\];/)[1];
      expect(list).toContain("'pro_trial_started_at'");
      expect(list).toContain("'pro_grant_until'");
    });

    it("forces pro_trial_started_at to NULL when a user token inserts a profile", () => {
      expect(trigger024).toMatch(/'pro_trial_started_at', NULL/);
      expect(trigger024).toMatch(/'pro_grant_until', NULL/);
    });

    it("is exactly 021's trigger function (021 already protects the trial column)", () => {
      // 021 lists pro_trial_started_at too, so re-running 021 after 024 can
      // never drop the protection. The two definitions must stay identical.
      expect(trigger021).not.toBe("");
      expect(squash(trigger021)).toContain("'pro_trial_started_at'");
      expect(squash(trigger024)).toBe(squash(trigger021));
    });

    it("still lets only non-user roles (service role, SECURITY DEFINER owners) through", () => {
      expect(trigger024).toMatch(/IF current_user NOT IN \('authenticated', 'anon'\) THEN\s+RETURN NEW;/);
    });
  });

  describe("Pro trial: start_pro_trial() is the only way in", () => {
    const fn = functionSql(M024, "start_pro_trial");

    it("runs as its owner with a pinned search_path", () => {
      expect(fn).toMatch(/SECURITY DEFINER/);
      expect(fn).toMatch(/SET search_path = public/);
    });

    it("explains why the 021 trigger lets it through", () => {
      const header = M024.slice(M024.indexOf("-- 3. Start the trial"), M024.indexOf("CREATE OR REPLACE FUNCTION public.start_pro_trial()"));
      expect(header).toMatch(/current_user is the function's owner/);
    });

    it("acts only on the caller's own row, locked against double clicks", () => {
      expect(fn).toMatch(/caller_id text := auth\.uid\(\)::text;/);
      expect(fn).toMatch(/IF caller_id IS NULL THEN\s+RETURN NULL;/);
      expect(fn).toMatch(/WHERE user_id = caller_id FOR UPDATE;/);
      const updates = fn.match(/UPDATE public\.profiles[\s\S]*?;/g);
      expect(updates).toHaveLength(1);
      expect(updates[0]).toMatch(/WHERE user_id = caller_id;$/);
    });

    it("refuses anyone not on free, anyone with a subscription, and a second trial", () => {
      expect(fn).toMatch(/IF p\.tier IS DISTINCT FROM 'free'\s+OR p\.stripe_subscription_id IS NOT NULL\s+OR p\.pro_trial_started_at IS NOT NULL THEN\s+RETURN NULL;/);
    });

    it("does not exclude grandfathered (legacy_unlimited_invoices) accounts", () => {
      expect(fn).not.toMatch(/legacy_unlimited_invoices\s*(=|IS|<>)/);
    });

    it("adds 14 days to any running grant and caps at now() + 90 days", () => {
      expect(fn).toMatch(/cap\s+timestamptz := now\(\) \+ interval '90 days';/);
      expect(fn).toMatch(/new_grant := GREATEST\(COALESCE\(p\.pro_grant_until, now\(\)\), now\(\)\) \+ interval '14 days';/);
      expect(fn).toMatch(/IF new_grant > cap THEN[\s\S]*?new_grant := GREATEST\(cap, p\.pro_grant_until\);/);
      expect(fn).toMatch(/SET pro_trial_started_at = now\(\),\s+pro_grant_until\s+= new_grant/);
    });

    it("can be called by signed-in users only", () => {
      expect(M024).toMatch(/REVOKE EXECUTE ON FUNCTION public\.start_pro_trial\(\) FROM PUBLIC;/);
      expect(M024).toMatch(/REVOKE EXECUTE ON FUNCTION public\.start_pro_trial\(\) FROM anon;/);
      expect(M024).toMatch(/GRANT\s+EXECUTE ON FUNCTION public\.start_pro_trial\(\) TO authenticated;/);
      expect(M024).not.toMatch(/GRANT\s+EXECUTE ON FUNCTION public\.start_pro_trial\(\) TO (anon|PUBLIC)/);
    });

    // The old no-card trial (024) stays 14 days for accounts already on it;
    // the card trial that replaced it is the first month, 30 days.
    it("keeps the trial lengths in step across SQL, server and frontend", () => {
      expect(NO_CARD_TRIAL_DAYS).toBe(14);
      expect(CARD_TRIAL_DAYS).toBe(30);
      expect(FRONTEND_TRIAL_DAYS).toBe(CARD_TRIAL_DAYS);
    });
  });

  describe("Pro trial: grant arithmetic", () => {
    it("starts 14 days from now with no grant", () => {
      expect(trialGrantUntil(null, NOW)).toBe(NOW + 14 * DAY);
    });

    it("starts from now, not from an expired grant", () => {
      expect(trialGrantUntil(NOW - 5 * DAY, NOW)).toBe(NOW + 14 * DAY);
    });

    it("adds on top of an active referral grant instead of cutting it short", () => {
      expect(trialGrantUntil(NOW + 10 * DAY, NOW)).toBe(NOW + 24 * DAY);
    });

    it("never goes past now() + 90 days", () => {
      expect(trialGrantUntil(NOW + 85 * DAY, NOW)).toBe(NOW + 90 * DAY);
    });

    it("never shortens a grant that is already longer than the cap", () => {
      expect(trialGrantUntil(NOW + 120 * DAY, NOW)).toBe(NOW + 120 * DAY);
    });
  });

  describe("Pro trial: what the profile function reports (proTrial.ts)", () => {
    const freshFree = { tier: "free", stripe_subscription_id: null, pro_trial_started_at: null, pro_grant_until: null };

    it("offers the trial to a free account that never had one", () => {
      expect(isTrialEligible(freshFree)).toBe(true);
      expect(trialFields(freshFree, NOW).trial_available).toBe(true);
    });

    it("offers it to grandfathered free accounts too", () => {
      expect(isTrialEligible({ ...freshFree, legacy_unlimited_invoices: true })).toBe(true);
    });

    it("never offers a second trial", () => {
      const used = { ...freshFree, pro_trial_started_at: iso(NOW - 30 * DAY), pro_grant_until: iso(NOW - 16 * DAY) };
      expect(isTrialEligible(used)).toBe(false);
      expect(trialFields(used, NOW).trial_available).toBe(false);
    });

    it("does not offer it to paying or past-due accounts", () => {
      expect(isTrialEligible({ ...freshFree, tier: "pro", stripe_subscription_id: "sub_1" })).toBe(false);
      expect(isTrialEligible({ ...freshFree, stripe_subscription_id: "sub_past_due" })).toBe(false);
    });

    it("does not offer it before migration 024 has run (no column on the row)", () => {
      expect(isTrialEligible({ tier: "free", stripe_subscription_id: null })).toBe(false);
      expect(isTrialEligible(null)).toBe(false);
    });

    it("does not show the button to someone on an active referral grant", () => {
      const granted = { ...freshFree, pro_grant_until: iso(NOW + 20 * DAY) };
      expect(isTrialEligible(granted)).toBe(true); // the database would accept it
      expect(trialFields(granted, NOW).trial_available).toBe(false); // but it would read as a mistake
    });

    it("counts whole days left, rounding up", () => {
      const running = { ...freshFree, pro_trial_started_at: iso(NOW - 3.5 * DAY), pro_grant_until: iso(NOW + 10.5 * DAY) };
      expect(trialDaysLeft(running, NOW)).toBe(11);
      const lastAfternoon = { ...freshFree, pro_trial_started_at: iso(NOW - 13.8 * DAY), pro_grant_until: iso(NOW + 0.2 * DAY) };
      expect(trialDaysLeft(lastAfternoon, NOW)).toBe(1);
    });

    it("reports 0 days once the trial is over or the account pays", () => {
      const expired = { ...freshFree, pro_trial_started_at: iso(NOW - 20 * DAY), pro_grant_until: iso(NOW - 6 * DAY) };
      expect(trialDaysLeft(expired, NOW)).toBe(0);
      const paying = { ...freshFree, tier: "pro", pro_trial_started_at: iso(NOW - 2 * DAY), pro_grant_until: iso(NOW + 12 * DAY) };
      expect(trialDaysLeft(paying, NOW)).toBe(0);
    });

    it("does not call later referral time a trial", () => {
      const referralAfterTrial = { ...freshFree, pro_trial_started_at: iso(NOW - 40 * DAY), pro_grant_until: iso(NOW + 20 * DAY) };
      expect(trialDaysLeft(referralAfterTrial, NOW)).toBe(0);
      expect(trialFields(referralAfterTrial, NOW).pro_trial_ended).toBe(false);
    });

    it("flags a trial that ran out, so the app can say so", () => {
      const ended = { ...freshFree, pro_trial_started_at: iso(NOW - 20 * DAY), pro_grant_until: iso(NOW - 6 * DAY) };
      expect(trialFields(ended, NOW).pro_trial_ended).toBe(true);
      const running = { ...freshFree, pro_trial_started_at: iso(NOW - 2 * DAY), pro_grant_until: iso(NOW + 12 * DAY) };
      expect(trialFields(running, NOW).pro_trial_ended).toBe(false);
    });

    it("always sends trial_days_left as an integer", () => {
      for (const p of [null, freshFree, { ...freshFree, pro_trial_started_at: iso(NOW - 1.3 * DAY), pro_grant_until: iso(NOW + 12.7 * DAY) }]) {
        expect(Number.isInteger(trialFields(p, NOW).trial_days_left)).toBe(true);
      }
    });
  });

  describe("Pro trial: the server-side Pro gate follows the trial", () => {
    it("gives Pro features while the trial grant runs", () => {
      expect(hasPaidFeatures({ tier: "free", pro_grant_until: iso(NOW + 5 * DAY) }, NOW)).toBe(true);
    });

    it("locks them again when it ends", () => {
      expect(hasPaidFeatures({ tier: "free", pro_grant_until: iso(NOW - 1000) }, NOW)).toBe(false);
    });
  });

  // The no-card trial is no longer started at sign-up: the trial is now the
  // card trial (first month free) that Stripe Checkout starts (migration 026).
  describe("Pro trial: the profile function", () => {
    const createAt = PROFILE_FN.indexOf('from("profiles").insert(');
    const createBlock = PROFILE_FN.slice(createAt, PROFILE_FN.indexOf('if (req.method === "PUT")'));

    it("no longer starts a no-card trial when it creates a profile", () => {
      expect(createAt).toBeGreaterThan(-1);
      expect(PROFILE_FN).not.toMatch(/rpc\("start_pro_trial"\)/);
    });

    it("calls it with the user's own token, never the service role", () => {
      expect(PROFILE_FN).not.toMatch(/SUPABASE_SERVICE_ROLE_KEY/);
    });

    it("does not flag a trial at sign-up any more", () => {
      expect(createBlock).not.toMatch(/trial_started_now: true/);
    });

    it("adds the trial fields to every profile response", () => {
      expect(PROFILE_FN).toMatch(/import \{ trialFields \} from "\.\.\/_shared\/proTrial\.ts";/);
      expect(PROFILE_FN).toMatch(/\.\.\.trialFields\(profile\),/);
    });
  });
});
