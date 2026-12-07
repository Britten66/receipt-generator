import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { getCorsHeaders } from "../_shared/cors.ts";
import { hasMarketingConsent, sendCommercialEmail } from "../_shared/email.ts";
import { REFERRAL_SUBJECT, renderReferralEmail } from "./referral-template.ts";

/*
  send-broadcast: founder-only endpoint that sends the referral email.

  This replaces pasting the template into Resend Broadcasts. Resend's
  audience list knows nothing about who opted in inside InvoicePrepper, and
  an unsubscribe there never reached profiles. Going through
  sendCommercialEmail means every message is gated on marketing consent and
  carries the sender block, mailing address and unsubscribe link.

  POST { "dry_run": true }   -> counts who would get it, sends nothing (default)
  POST { "dry_run": false }  -> sends

  Same founder check as admin-stats: FOUNDER_EMAIL secret, fail closed.
*/

// Resend's default limit is a couple of requests per second. 600ms between
// sends keeps a broadcast to a few hundred people well under it.
const SEND_GAP_MS = 600;

Deno.serve(async (req) => {
  const origin = req.headers.get("Origin");
  const corsHeaders = getCorsHeaders(origin);
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), { status: 405, headers: corsHeaders });
  }

  const founderEmail = Deno.env.get("FOUNDER_EMAIL")?.toLowerCase();
  if (!founderEmail) {
    return new Response(JSON.stringify({ error: "Admin access not configured" }), { status: 503, headers: corsHeaders });
  }

  const userClient = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_ANON_KEY")!,
    { global: { headers: { Authorization: req.headers.get("Authorization")! } } },
  );
  const { data: { user }, error: authError } = await userClient.auth.getUser();
  if (authError || !user) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: corsHeaders });
  }
  if (user.email?.toLowerCase() !== founderEmail) {
    return new Response(JSON.stringify({ error: "Forbidden" }), { status: 403, headers: corsHeaders });
  }

  const body = await req.json().catch(() => ({}));
  const dryRun = body?.dry_run !== false; // sending for real has to be explicit

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });

  const { data: profiles, error } = await admin.from("profiles").select("*");
  if (error) {
    return new Response(JSON.stringify({ error: error.message }), { status: 500, headers: corsHeaders });
  }

  // First pass filter here so the dry run count is honest. sendCommercialEmail
  // checks consent again per user right before sending, in case someone
  // unsubscribes while the broadcast is running.
  const audience = (profiles ?? []).filter((p: Record<string, unknown>) => hasMarketingConsent(p) && p.referral_code);

  if (dryRun) {
    return new Response(JSON.stringify({ dry_run: true, would_send: audience.length, total_profiles: profiles?.length ?? 0 }), {
      headers: corsHeaders,
    });
  }

  let sent = 0, skipped = 0, failed = 0;
  for (const p of audience) {
    const userId = p.user_id as string;
    // Send to the login email, not the invoice email on the profile: consent
    // was given by the account holder.
    const { data: authUser } = await admin.auth.admin.getUserById(userId);
    const to = authUser?.user?.email;
    if (!to) { skipped++; continue; }

    const result = await sendCommercialEmail(admin, {
      userId,
      to,
      subject: REFERRAL_SUBJECT,
      html: renderReferralEmail(p.referral_code as string),
    });
    if (result.ok) sent++;
    else if (result.skipped === "no_consent") skipped++;
    else {
      failed++;
      console.error("[send-broadcast] send failed", userId, result.error);
      // Misconfiguration will fail every send the same way, so stop early.
      if (result.skipped === "misconfigured") break;
    }
    await new Promise((r) => setTimeout(r, SEND_GAP_MS));
  }

  return new Response(JSON.stringify({ dry_run: false, sent, skipped, failed }), { headers: corsHeaders });
});
