// Community discount: 30% off Pro or Voice AI, monthly or yearly, for as long
// as the person stays subscribed, for skilled trades, firefighters, first
// responders and healthcare workers.
//
// It is self-declared: the person picks their group and confirms they
// qualify, and InvoicePrepper may ask for proof later. So the server's job
// is to make sure the claim is well formed (a known group, an explicit
// confirmation), apply the owner's Stripe coupon, and write the claim into
// Stripe metadata where it can be checked later. No new database columns:
// Stripe is the record.
//
// Pure (env lookups are passed in), so the frontend tests can run it.

import type { EnvLookup } from "./stripePrices.ts";

// Must match the ids in COMMUNITY_GROUPS, frontend/src/lib/constants.js
// (a test checks the two lists are identical).
export const COMMUNITY_GROUP_IDS = ["trades", "firefighters", "first_responders", "healthcare"] as const;
export type CommunityGroup = typeof COMMUNITY_GROUP_IDS[number];

export const COMMUNITY_COUPON_ENV = "STRIPE_COMMUNITY_COUPON_ID";

export function isCommunityGroup(value: unknown): value is CommunityGroup {
  return typeof value === "string" && (COMMUNITY_GROUP_IDS as readonly string[]).includes(value);
}

export type CommunityDiscount =
  | { ok: true; discount: null }
  | { ok: true; discount: { group: CommunityGroup; couponId: string; confirmedAt: string } }
  | { ok: false; error: string; code: "INVALID_COMMUNITY_DISCOUNT" | "COUPON_NOT_CONFIGURED"; envName?: string };

// Reads community_discount from the checkout request body.
//   missing or null          -> no discount, a normal checkout
//   { group, confirmed: true } with a known group -> the coupon
//   anything else            -> error (400), never a silent full-price
//                               checkout the person didn't ask for
// confirmed must be the boolean true, not "true" or 1: it stands for the
// person ticking "I confirm I qualify", so only an explicit yes counts.
// The confirmation time is the server's clock, never the browser's, the same
// rule the profile function uses for consent timestamps.
export function parseCommunityDiscount(value: unknown, env: EnvLookup, now = new Date()): CommunityDiscount {
  if (value === undefined || value === null) return { ok: true, discount: null };

  if (typeof value !== "object" || Array.isArray(value)) {
    return { ok: false, code: "INVALID_COMMUNITY_DISCOUNT", error: "The Community discount request wasn't valid. Please try again." };
  }
  const { group, confirmed } = value as { group?: unknown; confirmed?: unknown };
  if (!isCommunityGroup(group)) {
    return { ok: false, code: "INVALID_COMMUNITY_DISCOUNT", error: "Choose the group you belong to for the Community discount." };
  }
  if (confirmed !== true) {
    return { ok: false, code: "INVALID_COMMUNITY_DISCOUNT", error: "Please confirm you qualify for the Community discount." };
  }

  const couponId = env(COMMUNITY_COUPON_ENV)?.trim();
  if (!couponId) {
    return {
      ok: false,
      code: "COUPON_NOT_CONFIGURED",
      envName: COMMUNITY_COUPON_ENV,
      error: "The Community discount isn't available right now. Please try again later or contact support.",
    };
  }
  return { ok: true, discount: { group, couponId, confirmedAt: now.toISOString() } };
}

// The discount part of the Stripe Checkout Session params.
//
// Stripe rejects a session that sets both discounts and
// allow_promotion_codes, so a checkout gets one or the other, never both:
// the Community coupon, or the box for a trade association's promotion code.
// One discount per subscription, no stacking.
//
// The claim (group plus confirmation time) is written to the session's
// metadata, which the webhook reads, and to the subscription's metadata,
// which stays with the subscription for as long as the discount does.
export function discountSessionParams(
  discount: { group: CommunityGroup; couponId: string; confirmedAt: string } | null,
): Record<string, unknown> {
  if (!discount) return { allow_promotion_codes: true };
  const metadata = {
    community_discount_group: discount.group,
    community_discount_confirmed_at: discount.confirmedAt,
  };
  return {
    discounts: [{ coupon: discount.couponId }],
    metadata,
    subscription_data: { metadata },
  };
}

// The group recorded on a completed checkout, or null. Read back from the
// session metadata written above, and checked against the known ids so
// nothing unexpected ends up as an analytics property.
export function communityGroupFrom(metadata: Record<string, string> | null | undefined): CommunityGroup | null {
  const group = metadata?.community_discount_group;
  return isCommunityGroup(group) ? group : null;
}
