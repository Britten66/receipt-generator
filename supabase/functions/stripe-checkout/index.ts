import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import Stripe from "https://esm.sh/stripe@13.11.0?target=deno&no-check";
import { getCorsHeaders } from "../_shared/cors.ts";
import { captureWithConsent } from "../_shared/posthog.ts";
import { resolveCheckoutPrice } from "../_shared/stripePrices.ts";
import { parseCommunityDiscount, discountSessionParams } from "../_shared/communityDiscount.ts";
import { cardTrialOffered, trialConsentMismatch, withCardTrial } from "../_shared/proTrial.ts";

const stripe = new Stripe(Deno.env.get("STRIPE_SECRET_KEY")!, {
  apiVersion: "2023-10-16",
  httpClient: Stripe.createFetchHttpClient(),
});

const MAX_BODY_BYTES = 4 * 1024; // 4 KB

Deno.serve(async (req) => {
  const origin = req.headers.get("Origin");
  const corsHeaders = getCorsHeaders(origin);

  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return new Response(JSON.stringify({ error: "Method not allowed" }), { status: 405, headers: corsHeaders });

  const contentLength = parseInt(req.headers.get("content-length") ?? "0", 10);
  if (contentLength > MAX_BODY_BYTES) {
    return new Response(JSON.stringify({ error: "Payload too large" }), { status: 413, headers: corsHeaders });
  }

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_ANON_KEY")!,
    { global: { headers: { Authorization: req.headers.get("Authorization")! } } }
  );

  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: corsHeaders });

  // Block a second subscription for a user who already has an active one.
  // Without this, a double-click or a retried request re-hits Checkout and
  // Stripe happily creates (and bills) a second subscription.
  // select("*") so the trial check below can tell a missing column (an
  // older database) from an empty one.
  const { data: existingProfile } = await supabase
    .from("profiles").select("*").eq("user_id", user.id).single();
  if (existingProfile?.stripe_subscription_id && (existingProfile.tier === "pro" || existingProfile.tier === "voice")) {
    return new Response(
      JSON.stringify({ error: "You already have an active subscription.", code: "ALREADY_SUBSCRIBED" }),
      { status: 409, headers: corsHeaders }
    );
  }

  const { return_url, tier, currency, interval, community_discount, trial } = await req.json();
  const env = (name: string) => Deno.env.get(name);

  // Voice AI is no longer sold on its own: spoken AI fill is part of Pro.
  // Existing Voice AI subscriptions carry on (the webhook still knows the
  // Voice prices), but no new one can be started.
  if (tier === "voice") {
    return new Response(
      JSON.stringify({ error: "Voice AI is now part of Pro. Choose Pro to subscribe.", code: "PLAN_NOT_SOLD" }),
      { status: 400, headers: corsHeaders }
    );
  }

  // The card trial, Pro's first month free (migration 026, CARD_TRIAL_DAYS
  // in _shared/proTrial.ts). The same rule decides
  // trial_available in the profile function, so the consent screen showed
  // "CAD $0.00 today" exactly when this is true. If the app says the person
  // agreed to the other screen (the trial was used in another tab, say),
  // stop here instead of charging on terms they did not see.
  const trialEligible = cardTrialOffered(existingProfile);
  if (trialConsentMismatch(trial, trialEligible)) {
    return new Response(
      JSON.stringify({
        error: trialEligible
          ? "This account can start a free trial. Please check the plan again."
          : "The free trial isn't available on this account any more. Please check the plan again.",
        code: "TRIAL_CHANGED",
      }),
      { status: 409, headers: corsHeaders }
    );
  }

  // interval is "month" (the default) or "year". Price IDs live in env vars,
  // and they used to be read with non-null asserts (!): a missing one passed
  // undefined to Stripe and came back as a confusing 500. A bad interval or
  // an unset price is now a plain 400, before Stripe is called.
  const price = resolveCheckoutPrice({ tier, currency, interval }, env);
  if (!price.ok) {
    if (price.envName) console.error(`stripe-checkout: ${price.envName} is not set`);
    return new Response(JSON.stringify({ error: price.error, code: price.code }), { status: 400, headers: corsHeaders });
  }

  // Optional Community discount: { group, confirmed: true }. A malformed
  // claim or a missing coupon env var is a 400 too, rather than quietly
  // sending the person to a full-price checkout they didn't ask for.
  const community = parseCommunityDiscount(community_discount, env);
  if (!community.ok) {
    if (community.envName) console.error(`stripe-checkout: ${community.envName} is not set`);
    return new Response(JSON.stringify({ error: community.error, code: community.code }), { status: 400, headers: corsHeaders });
  }

  try {
    const sessionParams = {
      mode: "subscription",
      payment_method_types: ["card"],
      line_items: [{ price: price.priceId, quantity: 1 }],
      // Either the Community coupon (plus the claim in metadata) or
      // allow_promotion_codes: true, which shows the "Add promotion code" box
      // for the member codes trade associations hand out. Never both: Stripe
      // forbids it, and it keeps to one discount per subscription.
      ...discountSessionParams(community.discount),
      success_url: `${return_url}?upgraded=true`,
      cancel_url: return_url,
      client_reference_id: user.id,
      customer_email: user.email,
    };
    // Eligible accounts get 30 free days, card required, renewing
    // automatically unless cancelled. withCardTrial merges into the
    // discount's subscription_data rather than replacing it.
    const session = await stripe.checkout.sessions.create(withCardTrial(sessionParams, trialEligible));

    // Notify owner of checkout entry: no GA, this is our only conversion signal.
    const ownerNotifyRes = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${Deno.env.get("RESEND_API_KEY")}`,
      },
      body: JSON.stringify({
        from: "InvoicePrepper <invoices@invoiceprepper.com>",
        to: "support@invoiceprepper.com",
        subject: "Checkout started",
        html: `<p>A user just entered the Pro checkout flow.</p><p><strong>Email:</strong> ${user.email}</p><p><strong>Time:</strong> ${new Date().toUTCString()}</p>`,
      }),
    });
    if (!ownerNotifyRes.ok) console.error("Owner notify failed:", await ownerNotifyRes.text());

    await captureWithConsent(supabase, user.id, {
      event: "checkout started",
      properties: {
        tier,
        currency,
        interval: price.interval,
        trial: trialEligible,
        community_discount_group: community.discount?.group ?? null,
        stripe_session_id: session.id,
      },
    });

    return new Response(JSON.stringify({ url: session.url }), { headers: corsHeaders });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("Stripe error:", msg);
    return new Response(JSON.stringify({ error: msg }), { status: 500, headers: corsHeaders });
  }
});
