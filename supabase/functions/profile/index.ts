import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { getCorsHeaders } from "../_shared/cors.ts";
import { isSubjectToFreeLimit, startOfCurrentMonthISO } from "../_shared/freeLimit.ts";
import { trialFields } from "../_shared/proTrial.ts";
import { isAiTester } from "../_shared/aiUsage.ts";

const MAX_BODY_BYTES   = 32 * 1024; // 32 KB
const VALID_CURRENCIES = new Set(["CAD", "USD", "EUR", "GBP", "AUD", "NZD", "CHF", "JPY", "MXN", "SGD", "HKD", "INR"]);

function str(val: unknown, maxLen: number): string | null {
  if (typeof val !== "string") return null;
  return val.trim().slice(0, maxLen) || null;
}

// Default payment terms in days (migration 029): a whole number from 0 (due
// on receipt) to 365, or null for no default. Anything else is null, so a
// bad value clears the default rather than saving nonsense.
function termsDays(val: unknown): number | null {
  // Only a real number or a string of digits: Number([]) is 0 and
  // Number(true) is 1, which must not count as a choice.
  const n = typeof val === "number" ? val
    : typeof val === "string" && /^\d{1,3}$/.test(val.trim()) ? Number(val.trim())
    : NaN;
  return Number.isInteger(n) && n >= 0 && n <= 365 ? n : null;
}

// Columns added by migration 029. If the function is deployed before that
// migration runs, a save that includes them is retried without them.
const PROFILE_029_FIELDS = ["tax_number", "payment_terms_days"];

// URL fields: must start with https:// or http:// to prevent javascript: injection
function safeUrl(val: unknown, maxLen = 500): string | null {
  const s = str(val, maxLen);
  if (!s) return null;
  return /^https?:\/\//i.test(s) ? s : null;
}

// Consent record fields (migration 022). These are evidence for CASL and
// PIPEDA, so they get stricter checks than ordinary profile fields: wrong
// types are rejected outright instead of being coerced into something the
// user never said.
const CONSENT_FIELDS = [
  "terms_version", "privacy_version", "terms_accepted_at", "age_attested_at",
  "marketing_consent", "marketing_consent_at", "marketing_consent_wording",
  "marketing_consent_source", "marketing_consent_withdrawn_at",
  "analytics_consent", "analytics_consent_at",
] as const;
const VERSION_RE      = /^[A-Za-z0-9._-]{1,32}$/;
const CONSENT_SOURCES = new Set(["signup", "reprompt", "settings", "unsubscribe"]);

// Consent timestamps are never taken from the browser. Sending the field
// only signals "record this now"; the time is ours. Migration 022's trigger
// does the same in the database for anyone writing through PostgREST.
function consentTimestamp(): string {
  return new Date().toISOString();
}

// Returns an error message, or null after copying valid fields onto payload.
// Null values are ignored rather than stored, so a client cannot erase an
// existing consent record.
function applyConsentFields(body: Record<string, unknown>, payload: Record<string, unknown>): string | null {
  for (const key of ["terms_version", "privacy_version"]) {
    const v = body[key];
    if (v === undefined || v === null) continue;
    if (typeof v !== "string" || !VERSION_RE.test(v)) return `Invalid ${key}`;
    payload[key] = v;
  }
  for (const key of ["terms_accepted_at", "age_attested_at", "marketing_consent_at", "marketing_consent_withdrawn_at"]) {
    const v = body[key];
    if (v === undefined || v === null) continue;
    payload[key] = consentTimestamp();
  }
  if (body.marketing_consent !== undefined && body.marketing_consent !== null) {
    if (typeof body.marketing_consent !== "boolean") return "Invalid marketing_consent";
    payload.marketing_consent = body.marketing_consent;
  }
  if (body.marketing_consent_wording !== undefined && body.marketing_consent_wording !== null) {
    if (typeof body.marketing_consent_wording !== "string") return "Invalid marketing_consent_wording";
    const wording = str(body.marketing_consent_wording, 500);
    if (wording) payload.marketing_consent_wording = wording;
  }
  if (body.marketing_consent_source !== undefined && body.marketing_consent_source !== null) {
    if (typeof body.marketing_consent_source !== "string" || !CONSENT_SOURCES.has(body.marketing_consent_source)) {
      return "Invalid marketing_consent_source";
    }
    payload.marketing_consent_source = body.marketing_consent_source;
  }
  // Mirrors the cookie banner's analytics choice so server-side analytics
  // can follow it. The time is always ours, never the client's.
  if (body.analytics_consent !== undefined && body.analytics_consent !== null) {
    if (typeof body.analytics_consent !== "boolean") return "Invalid analytics_consent";
    payload.analytics_consent = body.analytics_consent;
    payload.analytics_consent_at = consentTimestamp();
  }
  // A yes without the words it was given to is not provable consent.
  if (payload.marketing_consent === true && !payload.marketing_consent_wording) {
    return "marketing_consent_wording is required when marketing_consent is true";
  }
  return null;
}

// If the user has an active referral grant and is on free, surface them as pro to the
// frontend so feature gates work without a refactor. The real `tier` (Stripe-driven) is
// returned as `stripe_tier` so the billing UI can still distinguish granted vs paid Pro.
// The old no-card trial (migration 024) is a grant too, so it is covered by the same
// overlay. A card trial (026) needs no overlay: the webhook sets tier "pro" while the
// Stripe subscription is trialing.
// Trial fields (trial_available, trial_days_left, pro_trial_ended) are worked out from
// the raw row here, so GET, first-login create and PUT all return them, alongside the
// row's own pro_trial_started_at and stripe_trial_ends_at. trial_available means "this
// account can start the card trial (first month free) at checkout" (_shared/proTrial.ts).
function applyGrantToTier(profile: Record<string, unknown>): Record<string, unknown> {
  if (!profile || Object.keys(profile).length === 0) return profile;
  const grantUntil = profile.pro_grant_until as string | null;
  const grantActive = !!grantUntil && new Date(grantUntil).getTime() > Date.now();
  const realTier = (profile.tier as string) ?? "free";
  return {
    ...profile,
    ...trialFields(profile),
    stripe_tier: realTier,
    tier: realTier === "free" && grantActive ? "pro" : realTier,
    // AI fill-in is a closed test (_shared/aiUsage.ts): the app shows its
    // controls only when this is true.
    ai_tester: isAiTester(String(profile.user_id ?? ""), realTier),
  };
}

Deno.serve(async (req) => {
  const origin = req.headers.get("Origin");
  const corsHeaders = getCorsHeaders(origin);

  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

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
  if (authError || !user) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: corsHeaders });
  }

  if (req.method === "GET") {
    const { data } = await supabase.from("profiles").select("*").eq("user_id", user.id).single();
    if (data) {
      // Live count of invoices created this calendar month, for the free-plan
      // usage hint in the UI. Only computed for users the cap actually applies
      // to: skip the extra query for Pro/Voice/legacy-exempt/grant-active profiles,
      // using the same eligibility rule receipts/index.ts enforces with, so the
      // hint the user sees never disagrees with what actually gets blocked.
      let monthly_invoice_count = 0;
      if (isSubjectToFreeLimit(data)) {
        const { count } = await supabase.from("receipts").select("*", { count: "exact", head: true })
          .eq("user_id", user.id).gte("created_at", startOfCurrentMonthISO());
        monthly_invoice_count = count ?? 0;
      }
      return new Response(JSON.stringify({ ...applyGrantToTier(data), monthly_invoice_count }), { headers: corsHeaders });
    }

    // No profile yet: create one on first login. Look for a referral code in
    // two places, in priority order:
    //   1. ?ref= query param (same-device signup flow, set by fetchProfile)
    //   2. user.user_metadata.ref_code (set at signUp, survives device switches)
    const url = new URL(req.url);
    const queryRef = url.searchParams.get("ref")?.trim().toUpperCase().slice(0, 8) || null;
    const metaRefRaw = (user.user_metadata as Record<string, unknown> | undefined)?.ref_code;
    const metaRef = typeof metaRefRaw === "string" ? metaRefRaw.trim().toUpperCase().slice(0, 8) : null;
    const refCode = queryRef || metaRef;
    const validRef = refCode && /^[A-Z0-9]+$/.test(refCode) ? refCode : null;

    const { data: created } = await supabase.from("profiles").insert({
      user_id: user.id,
      tier: "free",
      ...(validRef ? { referred_by_code: validRef } : {}),
    }).select().single();

    // A new account starts on Free. It used to get 14 days of Pro with no
    // card (start_pro_trial, migration 024); that trial is no longer given.
    // Pro now starts with the card trial (first month free) at Stripe Checkout, and a
    // new account is eligible for it, so trial_available comes back true.
    return new Response(JSON.stringify(applyGrantToTier(created ?? {})), { headers: corsHeaders });
  }

  if (req.method === "PUT") {
    const body = await req.json();

    // Only include fields the client actually sent. Skipping a field leaves the existing
    // DB value untouched. Without this, a partial PUT (e.g. just terms_agreed_at) would
    // wipe business_name, address, etc., to null.
    const tax_rate_val = parseFloat(String(body.tax_rate ?? ""));
    const payload: Record<string, unknown> = { user_id: user.id };
    if (body.business_name !== undefined) payload.business_name = str(body.business_name, 200);
    if (body.address       !== undefined) payload.address       = str(body.address,       400);
    if (body.email         !== undefined) payload.email         = str(body.email,         254);
    if (body.phone         !== undefined) payload.phone         = str(body.phone,         30);
    if (body.bio           !== undefined) payload.bio           = str(body.bio,           500);
    if (body.website       !== undefined) payload.website       = safeUrl(body.website);
    if (body.payment_url   !== undefined) payload.payment_url   = safeUrl(body.payment_url);
    if (body.logo_url      !== undefined) payload.logo_url      = str(body.logo_url,      500);
    if (body.avatar_url    !== undefined) payload.avatar_url    = str(body.avatar_url,    500);
    if (body.theme         !== undefined) payload.theme         = str(body.theme, 50);
    if (body.tax_rate      !== undefined) payload.tax_rate      = isNaN(tax_rate_val) ? 0 : Math.min(Math.max(tax_rate_val, 0), 100);
    if (body.tax_label     !== undefined) payload.tax_label     = str(body.tax_label, 50);
    if (body.tax_number    !== undefined) payload.tax_number    = str(body.tax_number, 40);
    if (body.payment_terms_days !== undefined) payload.payment_terms_days = termsDays(body.payment_terms_days);
    if (body.currency      !== undefined) payload.currency      = VALID_CURRENCIES.has(body.currency) ? body.currency : "CAD";
    if (body.terms_agreed_at   !== undefined) payload.terms_agreed_at   = typeof body.terms_agreed_at === "string" ? body.terms_agreed_at : null;
    if (body.email_marketing_ok !== undefined) payload.email_marketing_ok = !!body.email_marketing_ok;
    if (body.copy_on_send       !== undefined) payload.copy_on_send       = !!body.copy_on_send;
    // Strict true so a string like "false" can't switch reminders on. Free
    // users may save it: send-reminders checks paid access when it runs.
    if (body.auto_reminders_enabled !== undefined) payload.auto_reminders_enabled = body.auto_reminders_enabled === true;

    const consentError = applyConsentFields(body, payload);
    if (consentError) {
      return new Response(JSON.stringify({ error: consentError }), { status: 400, headers: corsHeaders });
    }

    let { data, error } = await supabase.from("profiles").upsert(payload, { onConflict: "user_id" }).select().single();

    // If migration 029 (GST/HST number, payment terms) has not been run yet,
    // save the rest of the profile so nobody is stuck, and log loudly. Checked
    // first, and only when the error names one of those columns, so it can't
    // drop consent fields that would have saved.
    const errorText = error?.message ?? "";
    if (error?.code === "PGRST204" && PROFILE_029_FIELDS.some((k) => k in payload && errorText.includes(k))) {
      console.error("profile PUT: tax_number / payment_terms_days missing, run migration 029_profile_tax_number_terms.sql");
      const fallback = { ...payload };
      for (const k of PROFILE_029_FIELDS) delete fallback[k];
      ({ data, error } = await supabase.from("profiles").upsert(fallback, { onConflict: "user_id" }).select().single());
    }

    // If migration 022 has not been run yet, PostgREST rejects the unknown
    // columns and nobody could get past the consent screen. Save what the
    // old schema can hold (terms_agreed_at, email_marketing_ok) and log
    // loudly so the missing migration gets noticed.
    if (error && error.code === "PGRST204" && CONSENT_FIELDS.some((k) => k in payload)) {
      console.error("profile PUT: consent columns missing, run migration 022_consent_records.sql");
      const fallback = { ...payload };
      for (const k of CONSENT_FIELDS) delete fallback[k];
      ({ data, error } = await supabase.from("profiles").upsert(fallback, { onConflict: "user_id" }).select().single());
    }

    if (error) return new Response(JSON.stringify({ error: error.message }), { status: 500, headers: corsHeaders });
    return new Response(JSON.stringify(applyGrantToTier(data)), { headers: corsHeaders });
  }

  return new Response(JSON.stringify({ error: "Method not allowed" }), { status: 405, headers: corsHeaders });
});
