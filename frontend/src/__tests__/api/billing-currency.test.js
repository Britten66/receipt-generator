import { describe, it, expect, vi, beforeEach } from "vitest";

/*
  Checkout always charges CAD.

  Every price a customer sees (landing cards, PlansModal, the "You will be
  charged CAD ..." consent screen, Billing) is a CAD price from
  lib/constants.js. stripe-checkout picks a USD price when the request says
  "USD", so if the client passed the person's invoice currency through, a
  USD user would be charged a price no screen showed them. These tests pin
  the request to CAD whatever invoice currency the person uses.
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
    it("sends CAD when the person's invoice currency is USD", async () => {
      await startCheckout("pro", "USD", "month");
      expect(sentBody().currency).toBe("CAD");
    });

    it("sends CAD for every other invoice currency too", async () => {
      for (const cur of ["CAD", "GBP", "EUR", "AUD", "INR", undefined]) {
        fetch.mockClear();
        await startCheckout("voice", cur, "year");
        expect(sentBody().currency).toBe("CAD");
      }
    });

    it("still passes the plan, billing period and Community claim through", async () => {
      await startCheckout("voice", "USD", "year", "trades");
      const body = sentBody();
      expect(body.tier).toBe("voice");
      expect(body.interval).toBe("year");
      expect(body.community_discount).toEqual({ group: "trades", confirmed: true });
    });
  });
});
