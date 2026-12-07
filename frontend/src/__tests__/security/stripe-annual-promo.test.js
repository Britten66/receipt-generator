/*
  ══════════════════════════════════════════════════════════════════════════════
  SECURITY TEST: Stripe. Yearly prices and trade association promotion codes
  File: security/stripe-annual-promo.test.js
  ══════════════════════════════════════════════════════════════════════════════

  WHY THIS MATTERS (threat model):
  ─────────────────────────────────
  Yearly billing adds four more Stripe price IDs (Pro and Voice AI, CAD and
  USD). Two things can go wrong with real money:
    - checkout charges on a price the webhook doesn't recognise, so a yearly
      Voice subscriber resolves to no tier and ends up on the wrong plan.
      Both functions now read one shared list (_shared/stripePrices.ts).
    - a price env var isn't set. The old code read it with a non-null
      assert (!), handed Stripe undefined and returned a confusing 500. Now
      it is a clear 400 before Stripe is called.
  The interval comes from the browser, so anything other than "month" or
  "year" is refused instead of being quietly billed monthly.

  Promotion codes (trade association member codes) are switched on in
  checkout, and the webhook records which code was used, server side and
  only with the user's analytics consent.

  WHAT WE VERIFY:
  ───────────────
  1. Every tier, period and currency resolves to its own env var
  2. A missing or blank price env var is a 400 code, never a price of undefined
  3. A bad interval is refused; a missing one means monthly
  4. The webhook maps all eight price IDs to the right tier
  5. The promotion code is read from the expanded subscription discount
  6. stripe-checkout: no non-null asserts on price env vars, 400 before Stripe
  7. stripe-webhook: shared price list, expanded discount, consent-gated capture
  ══════════════════════════════════════════════════════════════════════════════
*/

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import {
  priceEnvName, parseInterval, resolveCheckoutPrice, tierFromPriceId,
  priceIdsFor, voicePriceConfigured, promotionCodeFrom,
} from "../../../../supabase/functions/_shared/stripePrices.ts";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const read = (p) => readFileSync(resolve(REPO_ROOT, p), "utf8");
const CHECKOUT = read("supabase/functions/stripe-checkout/index.ts");
const WEBHOOK = read("supabase/functions/stripe-webhook/index.ts");

const ALL_PRICES = {
  STRIPE_PRO_PRICE_ID: "price_pro_month_cad",
  STRIPE_PRO_PRICE_ID_USD: "price_pro_month_usd",
  STRIPE_PRO_ANNUAL_PRICE_ID: "price_pro_year_cad",
  STRIPE_PRO_ANNUAL_PRICE_ID_USD: "price_pro_year_usd",
  STRIPE_VOICE_PRICE_ID: "price_voice_month_cad",
  STRIPE_VOICE_PRICE_ID_USD: "price_voice_month_usd",
  STRIPE_VOICE_ANNUAL_PRICE_ID: "price_voice_year_cad",
  STRIPE_VOICE_ANNUAL_PRICE_ID_USD: "price_voice_year_usd",
};
const envFrom = (vars) => (name) => vars[name];
const fullEnv = envFrom(ALL_PRICES);

describe("Security", () => {
  describe("Stripe prices: checkout picks the right price", () => {
    it("names one env var per tier, period and currency, mirroring the USD pattern", () => {
      expect(priceEnvName("pro", "month", "CAD")).toBe("STRIPE_PRO_PRICE_ID");
      expect(priceEnvName("pro", "month", "USD")).toBe("STRIPE_PRO_PRICE_ID_USD");
      expect(priceEnvName("pro", "year", "CAD")).toBe("STRIPE_PRO_ANNUAL_PRICE_ID");
      expect(priceEnvName("pro", "year", "USD")).toBe("STRIPE_PRO_ANNUAL_PRICE_ID_USD");
      expect(priceEnvName("voice", "month", "CAD")).toBe("STRIPE_VOICE_PRICE_ID");
      expect(priceEnvName("voice", "month", "USD")).toBe("STRIPE_VOICE_PRICE_ID_USD");
      expect(priceEnvName("voice", "year", "CAD")).toBe("STRIPE_VOICE_ANNUAL_PRICE_ID");
      expect(priceEnvName("voice", "year", "USD")).toBe("STRIPE_VOICE_ANNUAL_PRICE_ID_USD");
    });

    it("resolves yearly Pro and Voice AI prices", () => {
      expect(resolveCheckoutPrice({ tier: "pro", interval: "year", currency: "CAD" }, fullEnv))
        .toEqual({ ok: true, priceId: "price_pro_year_cad", tier: "pro", interval: "year" });
      expect(resolveCheckoutPrice({ tier: "voice", interval: "year", currency: "USD" }, fullEnv))
        .toEqual({ ok: true, priceId: "price_voice_year_usd", tier: "voice", interval: "year" });
    });

    it("defaults to monthly when no interval is sent (older app versions)", () => {
      expect(parseInterval(undefined)).toBe("month");
      expect(parseInterval(null)).toBe("month");
      expect(resolveCheckoutPrice({ tier: "pro" }, fullEnv)).toMatchObject({ ok: true, priceId: "price_pro_month_cad" });
    });

    it("refuses any interval other than month or year", () => {
      for (const bad of ["week", "yearly", "", 12, { interval: "year" }]) {
        expect(parseInterval(bad)).toBeNull();
        expect(resolveCheckoutPrice({ tier: "pro", interval: bad }, fullEnv)).toMatchObject({ ok: false, code: "INVALID_INTERVAL" });
      }
    });

    it("returns a clear error, not an undefined price, when a price env var is missing", () => {
      const noAnnual = envFrom({ STRIPE_PRO_PRICE_ID: "price_pro_month_cad" });
      const result = resolveCheckoutPrice({ tier: "pro", interval: "year" }, noAnnual);
      expect(result).toMatchObject({ ok: false, code: "PRICE_NOT_CONFIGURED", envName: "STRIPE_PRO_ANNUAL_PRICE_ID" });
      expect(result.priceId).toBeUndefined();
      expect(result.error).toMatch(/Yearly billing for Pro isn't available/);
    });

    it("treats a blank env var as missing", () => {
      const blank = envFrom({ STRIPE_VOICE_PRICE_ID: "   " });
      expect(resolveCheckoutPrice({ tier: "voice" }, blank)).toMatchObject({ ok: false, code: "PRICE_NOT_CONFIGURED" });
    });
  });

  describe("Stripe prices: the webhook recognises every price", () => {
    it("maps all eight price IDs to their tier", () => {
      for (const [name, id] of Object.entries(ALL_PRICES)) {
        expect(tierFromPriceId(id, fullEnv)).toBe(name.includes("VOICE") ? "voice" : "pro");
      }
    });

    it("returns null for an unknown or missing price", () => {
      expect(tierFromPriceId("price_someone_else", fullEnv)).toBeNull();
      expect(tierFromPriceId(null, fullEnv)).toBeNull();
      expect(tierFromPriceId(undefined, fullEnv)).toBeNull();
    });

    it("ignores unset env vars instead of matching undefined", () => {
      const onlyPro = envFrom({ STRIPE_PRO_PRICE_ID: "price_pro_month_cad" });
      expect(priceIdsFor("voice", onlyPro)).toEqual([]);
      expect(voicePriceConfigured(onlyPro)).toBe(false);
      expect(voicePriceConfigured(envFrom({ STRIPE_VOICE_ANNUAL_PRICE_ID: "price_voice_year_cad" }))).toBe(true);
    });
  });

  describe("Stripe promotion codes: reading the code that was used", () => {
    it("returns the code the customer typed when the discount is expanded", () => {
      expect(promotionCodeFrom({ promotion_code: { id: "promo_123", code: "ELECTRICIANS27" } })).toBe("ELECTRICIANS27");
    });

    it("falls back to the promotion code ID when not expanded", () => {
      expect(promotionCodeFrom({ promotion_code: "promo_123" })).toBe("promo_123");
    });

    it("returns null with no discount, or a coupon with no promotion code", () => {
      expect(promotionCodeFrom(null)).toBeNull();
      expect(promotionCodeFrom({ promotion_code: null })).toBeNull();
    });
  });

  describe("Stripe checkout: price and promotion code handling", () => {
    const priceCheckAt = CHECKOUT.indexOf("if (!price.ok)");
    const createAt = CHECKOUT.indexOf("stripe.checkout.sessions.create(");

    it("no longer reads price env vars with non-null asserts", () => {
      expect(CHECKOUT).not.toMatch(/Deno\.env\.get\("STRIPE_[A-Z_]*PRICE_ID[A-Z_]*"\)!/);
    });

    it("resolves the price through the shared list, including the interval", () => {
      expect(CHECKOUT).toMatch(/import \{ resolveCheckoutPrice \} from "\.\.\/_shared\/stripePrices\.ts";/);
      expect(CHECKOUT).toMatch(/resolveCheckoutPrice\(\{ tier, currency, interval \}, env\)/);
      expect(CHECKOUT).toMatch(/line_items: \[\{ price: price\.priceId, quantity: 1 \}\]/);
    });

    it("answers a missing price with 400 before calling Stripe", () => {
      expect(priceCheckAt).toBeGreaterThan(-1);
      expect(priceCheckAt).toBeLessThan(createAt);
      expect(CHECKOUT.slice(priceCheckAt, priceCheckAt + 300)).toMatch(/status: 400/);
    });

    it("switches promotion codes on through the shared discount params", () => {
      // allow_promotion_codes: true lives in _shared/communityDiscount.ts so it
      // can never be set alongside the Community coupon (see community-discount.test.js).
      expect(CHECKOUT).toMatch(/\.\.\.discountSessionParams\(community\.discount\),/);
    });
  });

  describe("Stripe webhook: yearly prices and promotion codes", () => {
    const completed = WEBHOOK.slice(
      WEBHOOK.indexOf('if (event.type === "checkout.session.completed")'),
      WEBHOOK.indexOf('if (event.type === "customer.subscription.updated")'),
    );

    it("resolves tiers from the shared price list", () => {
      expect(WEBHOOK).toMatch(/return tierForPrice\(priceId, env\);/);
      expect(WEBHOOK).not.toMatch(/Deno\.env\.get\("STRIPE_VOICE_PRICE_ID"\)/);
    });

    it("expands the discount so the readable promotion code comes back", () => {
      expect(completed).toMatch(/expand: \["discount\.promotion_code"\]/);
      expect(completed).toMatch(/promoCode = promotionCodeFrom\(sub\.discount\);/);
    });

    it("logs the promotion code that was used", () => {
      expect(completed).toMatch(/console\.log\(`stripe-webhook: checkout: userId=\$\{userId\} used promotion code \$\{promoCode\}`\)/);
    });

    it("captures it server side with promo_code, through the consent check", () => {
      const at = completed.indexOf('event: "promotion code redeemed"');
      expect(at).toBeGreaterThan(-1);
      expect(completed.slice(at - 120, at)).toMatch(/await captureWithConsent\(supabase, userId, \{/);
      expect(completed.slice(at, at + 200)).toMatch(/promo_code: promoCode/);
    });

    it("only captures once the tier has been saved", () => {
      const upsertErrorAt = completed.indexOf("if (error) {");
      expect(completed.indexOf('event: "promotion code redeemed"')).toBeGreaterThan(upsertErrorAt);
    });

    it("never sends analytics without the consent check", () => {
      expect(WEBHOOK).not.toMatch(/new PostHog\(/);
      expect(WEBHOOK).not.toMatch(/\.capture\(\{/);
    });
  });
});
