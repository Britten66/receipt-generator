import { describe, it, expect } from "vitest";
import {
  BILLING_CURRENCIES, normalizeBillingCurrency, looksCanadian, defaultBillingCurrency,
} from "../../lib/billingCurrency";
import { resolveCheckoutPrice } from "../../../../supabase/functions/_shared/stripePrices.ts";

/*
  Which currency Pro starts on (lib/billingCurrency.js). The plans screen
  shows this guess and lets the person switch, so a wrong guess costs a tap,
  never a surprise charge. These pin the guess and the one rule the app and
  the server share: anything other than "USD" is CAD.
*/

const CANADA = { timeZone: "America/Halifax", languages: ["en-US"] };
const USA = { timeZone: "America/New_York", languages: ["en-US"] };
const UK = { timeZone: "Europe/London", languages: ["en-GB"] };

describe("Billing currency", () => {
  it("sells Pro in USD and CAD only", () => {
    expect(BILLING_CURRENCIES).toEqual(["USD", "CAD"]);
  });

  it("normalises like the server: only USD is USD", () => {
    expect(normalizeBillingCurrency("USD")).toBe("USD");
    for (const v of ["CAD", "usd", "EUR", "", null, undefined, 5]) {
      expect(normalizeBillingCurrency(v)).toBe("CAD");
    }
  });

  it("the server picks the price in the same currency the app sends", () => {
    const env = (name) => ({
      STRIPE_PRO_PRICE_ID: "price_cad_month",
      STRIPE_PRO_ANNUAL_PRICE_ID: "price_cad_year",
      STRIPE_PRO_PRICE_ID_USD: "price_usd_month",
      STRIPE_PRO_ANNUAL_PRICE_ID_USD: "price_usd_year",
    })[name];
    const pick = (currency, interval) =>
      resolveCheckoutPrice({ tier: "pro", interval, currency: normalizeBillingCurrency(currency) }, env);
    expect(pick("USD", "month")).toMatchObject({ ok: true, priceId: "price_usd_month" });
    expect(pick("USD", "year")).toMatchObject({ ok: true, priceId: "price_usd_year" });
    expect(pick("CAD", "month")).toMatchObject({ ok: true, priceId: "price_cad_month" });
    expect(pick("CAD", "year")).toMatchObject({ ok: true, priceId: "price_cad_year" });
    expect(pick("EUR", "month")).toMatchObject({ ok: true, priceId: "price_cad_month" });
  });

  it("refuses USD when its Stripe price is not set, instead of charging CAD", () => {
    const env = (name) => ({ STRIPE_PRO_PRICE_ID: "price_cad_month" })[name];
    const res = resolveCheckoutPrice({ tier: "pro", interval: "month", currency: "USD" }, env);
    expect(res).toMatchObject({ ok: false, code: "PRICE_NOT_CONFIGURED", envName: "STRIPE_PRO_PRICE_ID_USD" });
  });

  describe("looks Canadian", () => {
    it("from a Canadian time zone, current or legacy name", () => {
      for (const timeZone of ["America/Toronto", "America/Vancouver", "America/St_Johns", "America/Regina", "Canada/Atlantic"]) {
        expect(looksCanadian({ timeZone, languages: [] })).toBe(true);
      }
    });

    it("from a Canadian language setting", () => {
      expect(looksCanadian({ timeZone: "UTC", languages: ["fr-CA"] })).toBe(true);
      expect(looksCanadian({ timeZone: "UTC", languages: ["en-us", "en-ca"] })).toBe(true);
    });

    it("not from US or other zones and languages", () => {
      expect(looksCanadian(USA)).toBe(false);
      expect(looksCanadian(UK)).toBe(false);
      expect(looksCanadian({ timeZone: "America/Detroit", languages: ["en"] })).toBe(false);
      expect(looksCanadian({})).toBe(false);
    });
  });

  describe("the starting currency", () => {
    it("is CAD for someone in Canada who invoices in CAD or hasn't chosen", () => {
      expect(defaultBillingCurrency("CAD", CANADA)).toBe("CAD");
      expect(defaultBillingCurrency(undefined, CANADA)).toBe("CAD");
      expect(defaultBillingCurrency(null, CANADA)).toBe("CAD");
    });

    it("is USD for someone outside Canada, even on the CAD default", () => {
      expect(defaultBillingCurrency("CAD", USA)).toBe("USD");
      expect(defaultBillingCurrency(undefined, UK)).toBe("USD");
    });

    it("is USD for anyone who invoices in another currency", () => {
      for (const cur of ["USD", "EUR", "GBP", "AUD", "INR"]) {
        expect(defaultBillingCurrency(cur, CANADA)).toBe("USD");
        expect(defaultBillingCurrency(cur, USA)).toBe("USD");
      }
    });
  });
});
