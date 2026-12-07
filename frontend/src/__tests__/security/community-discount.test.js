/*
  ══════════════════════════════════════════════════════════════════════════════
  SECURITY TEST: Community discount. Valid claims only, one discount, no stacking
  File: security/community-discount.test.js
  ══════════════════════════════════════════════════════════════════════════════

  WHY THIS MATTERS (threat model):
  ─────────────────────────────────
  The Community discount is 30% off Pro or Voice AI for as long as someone
  stays subscribed, for skilled trades, firefighters, first responders and
  healthcare workers. It is self-declared, so the server can't check the
  claim itself, but it can make sure every claim is well formed and on the
  record:
    - the group must be one of the four, and confirmed must be the boolean
      true (the "I confirm I qualify" box), or the request is a 400
    - the coupon ID comes from STRIPE_COMMUNITY_COUPON_ID; if it is missing
      the request is a clear 400, not a full-price checkout nobody asked for
    - Stripe forbids discounts together with allow_promotion_codes, so a
      discounted checkout never shows the promotion code box: one discount
      per subscription, no stacking with an association code
    - the group and the server's confirmation time go into the session and
      subscription metadata, so a claim can be checked later
  The prices shown are exact constants, checked against the regular price
  less 30% rounded to the nearest cent, the way Stripe rounds a percentage
  coupon, so nothing drifts. Only Pro is sold (Voice AI is part of Pro).

  WHAT WE VERIFY:
  ───────────────
  1. The group list matches between server and frontend, with the public wording
  2. Discounted prices are the regular ones less 30%, rounded to the cent
     as Stripe does ($3.49 and $34.99), formatted exactly
  3. Claim validation: groups, confirmation, shape
  4. Missing coupon env var is a 400 code
  5. No stacking: the coupon and the promotion code box never appear together
  6. The claim is recorded in session and subscription metadata
  7. stripe-checkout validates before Stripe and never sets promotion codes itself
  8. stripe-webhook captures "community discount used" with consent
  ══════════════════════════════════════════════════════════════════════════════
*/

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import {
  COMMUNITY_GROUP_IDS, COMMUNITY_COUPON_ENV, isCommunityGroup,
  parseCommunityDiscount, discountSessionParams, communityGroupFrom,
} from "../../../../supabase/functions/_shared/communityDiscount.ts";
import {
  COMMUNITY_GROUPS, COMMUNITY_DISCOUNT_PERCENT, COMMUNITY_PRICES_CENTS, PLAN_PRICES_CENTS, formatCad, yearlySavingCents,
} from "../../lib/constants";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const read = (p) => readFileSync(resolve(REPO_ROOT, p), "utf8");
const CHECKOUT = read("supabase/functions/stripe-checkout/index.ts");
const WEBHOOK = read("supabase/functions/stripe-webhook/index.ts");

const withCoupon = (name) => (name === "STRIPE_COMMUNITY_COUPON_ID" ? "coupon_community30" : undefined);
const noCoupon = () => undefined;
const NOW = new Date("2026-12-06T15:30:00Z");

describe("Security", () => {
  describe("Community discount: groups and prices", () => {
    it("uses the same four group ids on the server and in the app", () => {
      expect(COMMUNITY_GROUPS.map((g) => g.id)).toEqual([...COMMUNITY_GROUP_IDS]);
    });

    it("words the groups exactly as the public pages do", () => {
      expect(COMMUNITY_GROUPS.map((g) => g.label)).toEqual([
        "Skilled trades and apprentices",
        "Firefighters (volunteer or career)",
        "Paramedics and other first responders",
        "Healthcare workers",
      ]);
    });

    it("prices Pro at 70% of the regular price, rounded to the cent as Stripe does", () => {
      expect(COMMUNITY_DISCOUNT_PERCENT).toBe(30);
      // Only Pro is sold. Voice AI has no price: it is part of Pro now.
      expect(Object.keys(PLAN_PRICES_CENTS)).toEqual(["pro"]);
      expect(Object.keys(COMMUNITY_PRICES_CENTS)).toEqual(["pro"]);
      for (const period of ["month", "year"]) {
        const regular = PLAN_PRICES_CENTS.pro[period];
        const discounted = COMMUNITY_PRICES_CENTS.pro[period];
        expect(Number.isInteger(discounted)).toBe(true);
        // Stripe works out the discount amount and rounds it to the cent:
        // 30% of 499 is 149.7, so 150 comes off and the charge is 349.
        const stripeDiscount = Math.round((regular * COMMUNITY_DISCOUNT_PERCENT) / 100);
        expect(discounted).toBe(regular - stripeDiscount);
        // Within half a cent of exactly 70%.
        expect(Math.abs(discounted * 100 - regular * (100 - COMMUNITY_DISCOUNT_PERCENT))).toBeLessThanOrEqual(50);
      }
    });

    it("shows the prices promised on the public pages, with no float drift", () => {
      expect([PLAN_PRICES_CENTS.pro.month, COMMUNITY_PRICES_CENTS.pro.month].map((c) => formatCad(c))).toEqual(["$4.99", "$3.49"]);
      expect([PLAN_PRICES_CENTS.pro.year, COMMUNITY_PRICES_CENTS.pro.year].map((c) => formatCad(c))).toEqual(["$49.99", "$34.99"]);
      expect(formatCad(yearlySavingCents("pro"))).toBe("$9.89");
      expect(formatCad(840, { forceCents: true })).toBe("$8.40");
      expect(formatCad(900, { forceCents: true })).toBe("$9.00");
    });
  });

  describe("Community discount: claim validation", () => {
    it("treats no claim as a normal full-price checkout", () => {
      expect(parseCommunityDiscount(undefined, withCoupon)).toEqual({ ok: true, discount: null });
      expect(parseCommunityDiscount(null, withCoupon)).toEqual({ ok: true, discount: null });
    });

    it("accepts each of the four groups with an explicit confirmation", () => {
      for (const group of COMMUNITY_GROUP_IDS) {
        expect(parseCommunityDiscount({ group, confirmed: true }, withCoupon, NOW)).toEqual({
          ok: true,
          discount: { group, couponId: "coupon_community30", confirmedAt: "2026-12-06T15:30:00.000Z" },
        });
      }
    });

    it("refuses an unknown or missing group", () => {
      for (const group of ["students", "Healthcare workers", "", undefined, 3]) {
        expect(parseCommunityDiscount({ group, confirmed: true }, withCoupon)).toMatchObject({ ok: false, code: "INVALID_COMMUNITY_DISCOUNT" });
      }
      expect(isCommunityGroup("trades")).toBe(true);
      expect(isCommunityGroup("TRADES")).toBe(false);
    });

    it("refuses a claim that isn't explicitly confirmed", () => {
      for (const confirmed of [false, "true", 1, undefined, null]) {
        const result = parseCommunityDiscount({ group: "firefighters", confirmed }, withCoupon);
        expect(result).toMatchObject({ ok: false, code: "INVALID_COMMUNITY_DISCOUNT" });
        expect(result.error).toMatch(/confirm you qualify/);
      }
    });

    it("refuses a claim that isn't an object", () => {
      for (const bad of ["trades", true, ["trades"], 30]) {
        expect(parseCommunityDiscount(bad, withCoupon)).toMatchObject({ ok: false, code: "INVALID_COMMUNITY_DISCOUNT" });
      }
    });

    it("returns a clear error when the coupon env var is missing or blank", () => {
      for (const env of [noCoupon, (n) => (n === COMMUNITY_COUPON_ENV ? "  " : undefined)]) {
        const result = parseCommunityDiscount({ group: "healthcare", confirmed: true }, env);
        expect(result).toMatchObject({ ok: false, code: "COUPON_NOT_CONFIGURED", envName: "STRIPE_COMMUNITY_COUPON_ID" });
        expect(result.error).toMatch(/Community discount isn't available/);
      }
    });

    it("checks the claim before the coupon, so a bad claim is never blamed on config", () => {
      expect(parseCommunityDiscount({ group: "nope", confirmed: true }, noCoupon)).toMatchObject({ code: "INVALID_COMMUNITY_DISCOUNT" });
    });
  });

  describe("Community discount: no stacking with promotion codes", () => {
    const discount = { group: "first_responders", couponId: "coupon_community30", confirmedAt: "2026-12-06T15:30:00.000Z" };

    it("a normal checkout gets the promotion code box and no coupon", () => {
      const params = discountSessionParams(null);
      expect(params).toEqual({ allow_promotion_codes: true });
      expect(params).not.toHaveProperty("discounts");
    });

    it("a Community checkout gets the coupon and no promotion code box", () => {
      const params = discountSessionParams(discount);
      expect(params.discounts).toEqual([{ coupon: "coupon_community30" }]);
      expect(params).not.toHaveProperty("allow_promotion_codes");
    });

    it("records the group and confirmation time on the session and the subscription", () => {
      const params = discountSessionParams(discount);
      const expected = { community_discount_group: "first_responders", community_discount_confirmed_at: "2026-12-06T15:30:00.000Z" };
      expect(params.metadata).toEqual(expected);
      expect(params.subscription_data).toEqual({ metadata: expected });
    });

    it("reads the group back from session metadata, ignoring anything unknown", () => {
      expect(communityGroupFrom({ community_discount_group: "trades" })).toBe("trades");
      expect(communityGroupFrom({ community_discount_group: "<script>" })).toBeNull();
      expect(communityGroupFrom({})).toBeNull();
      expect(communityGroupFrom(null)).toBeNull();
    });
  });

  describe("Community discount: stripe-checkout", () => {
    const claimCheckAt = CHECKOUT.indexOf("if (!community.ok)");
    const createAt = CHECKOUT.indexOf("stripe.checkout.sessions.create(");

    it("validates the claim from the request body with the shared rules", () => {
      expect(CHECKOUT).toMatch(/const \{ return_url, tier, currency, interval, community_discount, trial \} = await req\.json\(\);/);
      expect(CHECKOUT).toMatch(/parseCommunityDiscount\(community_discount, env\)/);
    });

    it("answers a bad claim or missing coupon with 400 before calling Stripe", () => {
      expect(claimCheckAt).toBeGreaterThan(-1);
      expect(claimCheckAt).toBeLessThan(createAt);
      expect(CHECKOUT.slice(claimCheckAt, claimCheckAt + 300)).toMatch(/status: 400/);
    });

    it("never sets discounts or promotion codes itself, only through the shared params", () => {
      // Code only: the comments explain these keys by name.
      const code = CHECKOUT.split("\n").filter((line) => !line.trim().startsWith("//")).join("\n");
      expect(code).not.toMatch(/allow_promotion_codes\s*:/);
      expect(code).not.toMatch(/discounts\s*:/);
      expect(CHECKOUT).toMatch(/\.\.\.discountSessionParams\(community\.discount\),/);
    });
  });

  describe("Community discount: stripe-webhook", () => {
    const completed = WEBHOOK.slice(
      WEBHOOK.indexOf('if (event.type === "checkout.session.completed")'),
      WEBHOOK.indexOf('if (event.type === "customer.subscription.updated")'),
    );

    it("reads the group from the session metadata", () => {
      expect(completed).toMatch(/const communityGroup = communityGroupFrom\(session\.metadata\);/);
    });

    it("captures \"community discount used\" with the group, through the consent check", () => {
      const at = completed.indexOf('event: "community discount used"');
      expect(at).toBeGreaterThan(-1);
      expect(completed.slice(at - 120, at)).toMatch(/await captureWithConsent\(supabase, userId, \{/);
      expect(completed.slice(at, at + 200)).toMatch(/group: communityGroup/);
    });
  });
});
