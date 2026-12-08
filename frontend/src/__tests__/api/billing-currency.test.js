import { describe, it, expect, vi, beforeEach } from "vitest";

/*
  Checkout charges in the currency the screens showed.

  Pro costs the same numbers in US and Canadian dollars, each its own Stripe
  price. The plans screen and the consent screen show one currency ("You
  will be charged USD $4.99 ..."), and startCheckout must ask
  stripe-checkout for that same one, so the price shown is the price
  charged. Anything other than "USD" goes as CAD, the server's own rule, so
  an invoice currency such as EUR can never pick a price nobody showed.
*/

vi.stubEnv("VITE_SUPABASE_URL", "https://test.supabase.co");
vi.stubEnv("VITE_SUPABASE_ANON_KEY", "anon-key");

vi.mock("../../lib/supabase", () => ({
  supabase: {
    auth: {
      getSession: vi.fn().mockResolvedValue({ data: { session: { access_token: "test-token" } } }),
      refreshSession: vi.fn(),
    },
  },
}));

const { startCheckout } = await import("../../api/billing.js");

function sentBody() {
  const [, init] = fetch.mock.calls[0];
  return JSON.parse(init.body);
}

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ json: () => Promise.resolve({ url: "https://checkout.example/x" }) }));
  vi.stubGlobal("location", { origin: "https://invoiceprepper.com", href: "" });
});

describe("Billing", () => {
  describe("Checkout currency", () => {
    it("sends USD when the person chose USD", async () => {
      await startCheckout("pro", "USD", "month");
      expect(sentBody().currency).toBe("USD");
    });

    it("sends CAD when the person chose CAD", async () => {
      await startCheckout("pro", "CAD", "year");
      expect(sentBody().currency).toBe("CAD");
    });

    it("sends CAD for anything that isn't USD", async () => {
      for (const cur of ["GBP", "EUR", "AUD", "INR", "usd", "", null, undefined]) {
        fetch.mockClear();
        await startCheckout("pro", cur, "month");
        expect(sentBody().currency).toBe("CAD");
      }
    });

    it("still passes the plan, billing period, trial and Community claim through", async () => {
      await startCheckout("pro", "USD", "year", "trades", true);
      const body = sentBody();
      expect(body.tier).toBe("pro");
      expect(body.currency).toBe("USD");
      expect(body.interval).toBe("year");
      expect(body.trial).toBe(true);
      expect(body.community_discount).toEqual({ group: "trades", confirmed: true });
    });
  });
});
