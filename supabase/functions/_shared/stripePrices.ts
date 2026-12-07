// Stripe prices: which price a checkout charges, and which tier a price
// unlocks. stripe-checkout and stripe-webhook both use this file, so a price
// a customer can be charged on is always a price the webhook recognises.
// (If they drifted apart, a yearly Voice subscriber could resolve to no tier
// and be left on the wrong plan.)
//
// Pure: env lookups are passed in instead of reading Deno.env directly, so
// the frontend tests can import and run this file.

export type PaidTier = "pro" | "voice";
export type BillingInterval = "month" | "year";
export type EnvLookup = (name: string) => string | undefined;

// Env var holding each Stripe price ID. CAD is the default currency; the
// _USD names follow the existing monthly USD pattern. Written out in full,
// not built from pieces, so searching the code for an env var name finds it.
const PRICE_ENV: Record<PaidTier, Record<BillingInterval, { CAD: string; USD: string }>> = {
  pro: {
    month: { CAD: "STRIPE_PRO_PRICE_ID",          USD: "STRIPE_PRO_PRICE_ID_USD" },
    year:  { CAD: "STRIPE_PRO_ANNUAL_PRICE_ID",   USD: "STRIPE_PRO_ANNUAL_PRICE_ID_USD" },
  },
  voice: {
    month: { CAD: "STRIPE_VOICE_PRICE_ID",        USD: "STRIPE_VOICE_PRICE_ID_USD" },
    year:  { CAD: "STRIPE_VOICE_ANNUAL_PRICE_ID", USD: "STRIPE_VOICE_ANNUAL_PRICE_ID_USD" },
  },
};

export function priceEnvName(tier: PaidTier, interval: BillingInterval, currency: "CAD" | "USD"): string {
  return PRICE_ENV[tier][interval][currency];
}

// Missing means monthly, so an older app version that never sends interval
// keeps working. Anything else that isn't "month" or "year" is rejected
// rather than quietly billed monthly.
export function parseInterval(value: unknown): BillingInterval | null {
  if (value === undefined || value === null) return "month";
  return value === "month" || value === "year" ? value : null;
}

export type CheckoutPrice =
  | { ok: true; priceId: string; tier: PaidTier; interval: BillingInterval }
  | { ok: false; error: string; code: "INVALID_INTERVAL" | "PRICE_NOT_CONFIGURED"; envName?: string };

// Picks the price for a checkout request. Never throws: a bad interval or a
// price env var that hasn't been set comes back as an error the function
// turns into a 400, instead of handing Stripe an undefined price.
export function resolveCheckoutPrice(
  body: { tier?: unknown; interval?: unknown; currency?: unknown },
  env: EnvLookup,
): CheckoutPrice {
  // Same rule checkout has always used: anything other than "voice" is Pro.
  const tier: PaidTier = body.tier === "voice" ? "voice" : "pro";
  const currency = body.currency === "USD" ? "USD" : "CAD";
  const interval = parseInterval(body.interval);
  if (!interval) {
    return { ok: false, code: "INVALID_INTERVAL", error: "Billing period must be monthly or yearly." };
  }

  const envName = priceEnvName(tier, interval, currency);
  const priceId = env(envName)?.trim();
  if (!priceId) {
    const plan = tier === "voice" ? "Voice AI" : "Pro";
    const period = interval === "year" ? "Yearly" : "Monthly";
    return {
      ok: false,
      code: "PRICE_NOT_CONFIGURED",
      envName,
      error: `${period} billing for ${plan} isn't available right now. Please try the other billing option or contact support.`,
    };
  }
  return { ok: true, priceId, tier, interval };
}

// Every configured price ID for a tier: both billing periods, both currencies.
export function priceIdsFor(tier: PaidTier, env: EnvLookup): string[] {
  const ids: string[] = [];
  for (const interval of ["month", "year"] as const) {
    for (const currency of ["CAD", "USD"] as const) {
      const id = env(PRICE_ENV[tier][interval][currency])?.trim();
      if (id) ids.push(id);
    }
  }
  return ids;
}

// Resolve a Stripe price ID to an app tier, or null if it isn't one of ours.
export function tierFromPriceId(priceId: string | null | undefined, env: EnvLookup): PaidTier | null {
  if (!priceId) return null;
  if (priceIdsFor("voice", env).includes(priceId)) return "voice";
  if (priceIdsFor("pro", env).includes(priceId)) return "pro";
  return null;
}

// The webhook only needs to look a price up when Voice exists in this
// environment: with Pro as the only plan, every subscription is Pro.
export function voicePriceConfigured(env: EnvLookup): boolean {
  return priceIdsFor("voice", env).length > 0;
}

// The promotion code a customer typed at checkout (a trade association's
// member code, say), read from the subscription's discount. Stripe sends
// discount.promotion_code as a bare ID unless it was expanded, in which case
// it is an object carrying the human-readable code. Prefer the code; fall
// back to the ID so the redemption is still recorded.
export function promotionCodeFrom(
  discount: { promotion_code?: string | { code?: string | null; id?: string | null } | null } | null | undefined,
): string | null {
  const promo = discount?.promotion_code;
  if (!promo) return null;
  if (typeof promo === "string") return promo;
  return promo.code || promo.id || null;
}
