import { supabase } from "../lib/supabase";

const BASE = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1`;

async function authHeaders() {
  let { data: { session } } = await supabase.auth.getSession();
  if (!session?.access_token) {
    const { data } = await supabase.auth.refreshSession();
    session = data.session;
  }
  if (!session?.access_token) throw new Error("Session expired. Please sign in again.");
  return {
    "Content-Type": "application/json",
    "Authorization": `Bearer ${session.access_token}`,
    "apikey": import.meta.env.VITE_SUPABASE_ANON_KEY,
  };
}

// interval: "month" or "year". stripe-checkout picks the matching Stripe price.
// communityGroup: a COMMUNITY_GROUPS id when the person claimed the Community
// discount and ticked "I confirm I qualify" in PlansModal, otherwise null.
//
// Subscriptions are always charged in CAD. Every price screen (landing cards,
// PlansModal, the "You will be charged CAD..." consent screen, Billing) shows
// the CAD prices from lib/constants.js, so checkout must charge those same
// prices. The second argument is the person's invoice currency preference; it
// is accepted for older callers and deliberately not sent, because sending
// "USD" made stripe-checkout pick a USD price the screens never showed.
//
// trial: true when the consent screen showed the free first month ("CAD
// $0.00 today"), false when it showed a charge today. stripe-checkout adds
// the trial by its own rule and answers 409 TRIAL_CHANGED if that rule
// disagrees, so nobody is charged on terms they did not see. The error
// thrown carries the server's code for the caller to act on.
// eslint-disable-next-line no-unused-vars
export async function startCheckout(tier = "pro", _invoiceCurrency = "CAD", interval = "month", communityGroup = null, trial = false) {
  const headers = await authHeaders();
  const res = await fetch(`${BASE}/stripe-checkout`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      return_url: window.location.origin, tier, currency: "CAD", interval, trial: !!trial,
      ...(communityGroup ? { community_discount: { group: communityGroup, confirmed: true } } : {}),
    }),
  });
  const body = await res.json();
  if (body.error) {
    const err = new Error(body.error);
    if (body.code) err.code = body.code;
    throw err;
  }
  if (!body.url) throw new Error(`No checkout URL. Response: ${JSON.stringify(body)}`);
  window.location.href = body.url;
}

export async function cancelSubscription() {
  const headers = await authHeaders();
  const res = await fetch(`${BASE}/cancel-subscription`, {
    method: "POST",
    headers,
    body: JSON.stringify({}),
  });
  const body = await res.json();
  if (body.error) throw new Error(body.error);
  return body; // { ok: true, cancel_at: "May 2, 2026" }
}

export async function fetchSubscriptionStatus() {
  const headers = await authHeaders();
  const res = await fetch(`${BASE}/subscription-status`, {
    method: "GET",
    headers,
  });
  const body = await res.json();
  if (body.error) throw new Error(body.error);
  return body; // { status, current_period_end, cancel_at_period_end, cancel_at, trial_end, ... } or { status: "free" }
}

// Fire-and-forget: pings an ntfy alert when a plan card is clicked (purchase
// intent, before checkout starts). Never throws - a failed ping should never
// block the upgrade flow the user is actually trying to complete.
export async function notifyInterest(plan = "pro") {
  try {
    const headers = await authHeaders();
    await fetch(`${BASE}/notify-interest`, {
      method: "POST",
      headers,
      body: JSON.stringify({ plan }),
    });
  } catch {
    // Silent: this is a side-channel notification, not user-facing functionality.
  }
}

export async function openBillingPortal() {
  const headers = await authHeaders();
  const res = await fetch(`${BASE}/billing-portal`, {
    method: "POST",
    headers,
    body: JSON.stringify({ return_url: window.location.origin }),
  });
  const body = await res.json();
  if (body.error) throw new Error(body.error);
  if (!body.url) throw new Error("No portal URL returned.");
  window.location.href = body.url;
}
