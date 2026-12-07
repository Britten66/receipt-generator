import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import Stripe from "https://esm.sh/stripe@14?target=deno";
import { captureWithConsent } from "../_shared/posthog.ts";
import { buildNtfyBody, notifyFounder } from "../_shared/ntfy.ts";
import {
  tierFromPriceId as tierForPrice,
  promotionCodeFrom,
  type EnvLookup,
} from "../_shared/stripePrices.ts";
import { communityGroupFrom } from "../_shared/communityDiscount.ts";
import { trialColumnsFromSubscription, type SubscriptionTrialInfo } from "../_shared/proTrial.ts";

const env: EnvLookup = (name) => Deno.env.get(name);

const stripe = new Stripe(Deno.env.get("STRIPE_SECRET_KEY")!, {
  apiVersion: "2023-10-16",
  httpClient: Stripe.createFetchHttpClient(),
});

// Uses service role key: bypasses RLS to update any user's tier
const supabase = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
);

// Resolve a Stripe price ID to an app tier.
// Returns null if the price is unrecognised (caller decides how to handle).
function tierFromPriceId(priceId: string | null | undefined): "pro" | "voice" | null {
  // Checkout charges on currency- and period-specific price IDs (CAD default
  // plus _USD, monthly plus yearly). The webhook must recognise every price a
  // user can be charged on, or those subscribers resolve to null and get the
  // wrong tier (Voice -> Pro default). The list is shared with
  // stripe-checkout in _shared/stripePrices.ts so the two can't drift apart.
  return tierForPrice(priceId, env);
}

// Card trial bookkeeping (migration 026), written apart from the tier on
// purpose: if 026 has not been run yet the stripe_trial_ends_at column is
// missing, and that must only cost the trial record, never the tier update
// a paying customer is waiting for. The service role bypasses the
// protect_profile_columns trigger, which stops users writing these columns.
//   stripe_trial_ends_at  set while a first charge is coming, cleared
//                         otherwise (see trialColumnsFromSubscription)
//   pro_trial_started_at  written once, only where it is still null, so it
//                         keeps recording the account's first trial
async function recordTrial(
  match: { column: "user_id" | "stripe_subscription_id"; value: string },
  sub: SubscriptionTrialInfo | null,
  label: string,
) {
  const { pro_trial_started_at, stripe_trial_ends_at } = trialColumnsFromSubscription(sub);
  const { error: endsError } = await supabase.from("profiles")
    .update({ stripe_trial_ends_at })
    .eq(match.column, match.value);
  if (endsError) console.error(`stripe-webhook: could not record stripe_trial_ends_at (${label})`, endsError.message);

  if (pro_trial_started_at) {
    const { error: startError } = await supabase.from("profiles")
      .update({ pro_trial_started_at })
      .eq(match.column, match.value)
      .is("pro_trial_started_at", null);
    if (startError) console.error(`stripe-webhook: could not record pro_trial_started_at (${label})`, startError.message);
  }
}

Deno.serve(async (req) => {
  const signature = req.headers.get("stripe-signature");
  if (!signature) {
    console.error("stripe-webhook: missing stripe-signature header");
    return new Response("Missing signature", { status: 400 });
  }

  const body = await req.text();
  let event: Stripe.Event;

  try {
    event = await stripe.webhooks.constructEventAsync(
      body,
      signature,
      Deno.env.get("STRIPE_WEBHOOK_SECRET")!
    );
  } catch (err) {
    console.error("stripe-webhook: signature verification failed", err);
    return new Response("Invalid signature", { status: 400 });
  }

  console.log(`stripe-webhook: received ${event.type} (${event.id})`);

  // ─── checkout.session.completed ────────────────────────────────────────────
  // Fires immediately when a customer completes checkout. We retrieve the
  // subscription to read the price, then set the user's tier.
  if (event.type === "checkout.session.completed") {
    const session = event.data.object as Stripe.Checkout.Session;
    const userId  = session.client_reference_id;

    if (!userId) {
      console.error("stripe-webhook: checkout.session.completed: no client_reference_id");
      return new Response(JSON.stringify({ received: true }), { status: 200 });
    }

    let tier: "pro" | "voice" = "pro"; // safe default when there's no subscription to inspect
    let billingInterval: string | null = null;
    let promoCode: string | null = null;
    let subscription: SubscriptionTrialInfo | null = null;
    // Set by stripe-checkout in the session metadata when the Community
    // discount was claimed (a coupon, so it never shows up as a promo code).
    const communityGroup = communityGroupFrom(session.metadata);
    if (communityGroup) console.log(`stripe-webhook: checkout: userId=${userId} Community discount, group=${communityGroup}`);

    // Every subscription checkout is looked up now, not only when Voice
    // prices exist: the trial dates (trial_start, trial_end) are on the
    // subscription, not the session. Voice AI is no longer sold, but older
    // Voice subscribers' prices are still resolved here.
    if (session.subscription) {
      try {
        // discount.promotion_code is expanded so a promotion code comes back
        // as the code the customer typed, not just Stripe's internal ID.
        const sub    = await stripe.subscriptions.retrieve(session.subscription as string, {
          expand: ["discount.promotion_code"],
        });
        const priceId = sub.items.data[0]?.price?.id;
        const resolved = tierFromPriceId(priceId);
        if (resolved) tier = resolved;
        billingInterval = sub.items.data[0]?.price?.recurring?.interval ?? null;
        promoCode = promotionCodeFrom(sub.discount);
        subscription = sub;
        console.log(`stripe-webhook: checkout: userId=${userId} priceId=${priceId} tier=${tier} interval=${billingInterval} status=${sub.status}`);
        if (promoCode) console.log(`stripe-webhook: checkout: userId=${userId} used promotion code ${promoCode}`);
      } catch (err) {
        // Do NOT fall through to the "pro" default here: a Voice subscriber
        // would silently be mis-tiered to Pro with no record of the failure,
        // and a trial would go unrecorded. Returning a non-2xx makes Stripe
        // retry this webhook with backoff instead of permanently locking in
        // the wrong tier.
        console.error("stripe-webhook: could not retrieve subscription for checkout, will retry", err);
        return new Response(JSON.stringify({ error: "subscription lookup failed" }), { status: 500 });
      }
    }

    const { error } = await supabase.from("profiles").upsert({
      user_id: userId,
      tier,
      stripe_customer_id:    session.customer as string,
      stripe_subscription_id: session.subscription as string,
    }, { onConflict: "user_id" });

    if (error) {
      console.error("stripe-webhook: DB upsert failed (checkout)", error);
    } else {
      console.log(`stripe-webhook: tier set to '${tier}' for userId=${userId}`);

      // A trialing subscription counts as Pro above (the tier is the same as
      // for a paid one). Here the trial itself is recorded: when it started,
      // so it can't be used twice, and when the first charge is due, for
      // Billing and the 7-day reminder.
      if (subscription) await recordTrial({ column: "user_id", value: userId }, subscription, "checkout");

      // Push notification: paying customer alarm. Plan only, no customer details.
      notifyFounder("stripe-webhook", "\u{1F4B0} Paying customer!", buildNtfyBody(userId, tier, "activated a subscription"), "money_with_wings", "urgent");

      await captureWithConsent(supabase, userId, {
        event: "subscription activated",
        set: { tier },
        properties: {
          tier,
          trial: subscription?.status === "trialing",
          billing_interval: billingInterval,
          stripe_session_id: session.id,
          stripe_subscription_id: session.subscription as string,
        },
      });

      // Trade association codes: one event per redemption, so PostHog can
      // count sign-ups by association. Same consent rule as every other
      // server-side event. Stripe stays the record of the discount itself.
      if (promoCode) {
        await captureWithConsent(supabase, userId, {
          event: "promotion code redeemed",
          properties: {
            promo_code: promoCode,
            tier,
            billing_interval: billingInterval,
            stripe_session_id: session.id,
          },
        });
      }

      // Community discount: which group claimed it, so uptake per group can
      // be measured. Consent-gated like every other server-side event; the
      // group and confirmation time also stay in Stripe's metadata.
      if (communityGroup) {
        await captureWithConsent(supabase, userId, {
          event: "community discount used",
          properties: {
            group: communityGroup,
            tier,
            billing_interval: billingInterval,
            stripe_session_id: session.id,
          },
        });
      }
    }
  }

  // ─── customer.subscription.updated ─────────────────────────────────────────
  // Fires when a subscription changes: plan switch (pro <-> voice), renewal,
  // trial end, payment failure downgrade, etc.
  // We only act when the subscription is active/trialing: not on cancelled subs
  // (those are handled by .deleted below).
  //
  // Card trials: "trialing" is Pro, the same as "active". The trial columns
  // follow every update: a trial that converts (trialing to active) or is
  // set to cancel (cancel_at_period_end, "Cancel trial" in Billing) clears
  // stripe_trial_ends_at, because no charge is coming that needs a
  // reminder. Resuming a cancelled trial sets it again.
  if (event.type === "customer.subscription.updated") {
    const sub    = event.data.object as Stripe.Subscription;
    const status = sub.status; // active | trialing | past_due | canceled | unpaid | ...

    if (status === "active" || status === "trialing") {
      const priceId  = sub.items.data[0]?.price?.id;
      const tier     = tierFromPriceId(priceId);

      if (!tier) {
        console.warn(`stripe-webhook: subscription.updated: unrecognised priceId=${priceId}, skipping tier update`);
      } else {
        const { error } = await supabase.from("profiles")
          .update({ tier })
          .eq("stripe_subscription_id", sub.id);

        if (error) console.error("stripe-webhook: DB update failed (subscription.updated)", error);
        else console.log(`stripe-webhook: tier updated to '${tier}' for subscriptionId=${sub.id} (status=${status})`);
      }
      await recordTrial({ column: "stripe_subscription_id", value: sub.id }, sub, "subscription.updated");
    } else if (status === "past_due" || status === "unpaid") {
      // Payment failed: downgrade to free immediately so access is revoked.
      // Stripe will also fire .deleted once the retry period ends; this is an
      // early safety net so a failed payment doesn't grant indefinite access.
      const { error } = await supabase.from("profiles")
        .update({ tier: "free" })
        .eq("stripe_subscription_id", sub.id);

      if (error) console.error("stripe-webhook: DB update failed (past_due downgrade)", error);
      else console.log(`stripe-webhook: tier downgraded to 'free' for subscriptionId=${sub.id} (status=${status})`);
      // Not trialing, so this clears stripe_trial_ends_at.
      await recordTrial({ column: "stripe_subscription_id", value: sub.id }, sub, "past_due");
    }
  }

  // ─── customer.subscription.deleted ─────────────────────────────────────────
  // Fires when a subscription is fully cancelled (end of billing period or
  // immediate cancel). Clear the subscription ID so .updated stops matching.
  if (event.type === "customer.subscription.deleted") {
    const sub = event.data.object as Stripe.Subscription;

    // Fetch user_id before nulling stripe_subscription_id so the lookup still matches
    const { data: profile } = await supabase.from("profiles")
      .select("user_id")
      .eq("stripe_subscription_id", sub.id)
      .single();

    const { error } = await supabase.from("profiles")
      .update({ tier: "free", stripe_subscription_id: null })
      .eq("stripe_subscription_id", sub.id);

    if (error) {
      console.error("stripe-webhook: DB update failed (subscription.deleted)", error);
    } else {
      console.log(`stripe-webhook: tier reset to 'free' for subscriptionId=${sub.id}`);
      // The subscription is gone (a cancelled trial ends here at its trial
      // end), so no charge is coming: clear stripe_trial_ends_at. Matched by
      // user_id, because stripe_subscription_id was just cleared.
      // pro_trial_started_at is kept: the trial counts as used.
      if (profile?.user_id) {
        await recordTrial({ column: "user_id", value: profile.user_id }, sub, "subscription.deleted");
      }
      if (profile?.user_id) {
        await captureWithConsent(supabase, profile.user_id, {
          event: "subscription downgraded",
          set: { tier: "free" },
          properties: { stripe_subscription_id: sub.id },
        });
      }
    }
  }

  return new Response(JSON.stringify({ received: true }), { status: 200 });
});
