import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { getCorsHeaders } from "../_shared/cors.ts";
import { verifyUnsubscribeToken, unsubscribePageUrl, SUPPORT_EMAIL } from "../_shared/email.ts";

/*
  unsubscribe: withdraws marketing consent for the user named in a signed token.

  No login on purpose. CASL says unsubscribing must be quick and can't ask
  for anything beyond the click and one confirming action, so the signed
  token is the only proof we need. It's an HMAC over the user id with
  UNSUBSCRIBE_SECRET, so nobody can unsubscribe someone else by guessing ids.

  Only POST changes anything:
    - POST from frontend/public/unsubscribe.html (JSON body { token }), when
      the person presses the button. Comes from invoiceprepper.com, so CORS.
    - POST from Gmail/Yahoo/Apple Mail for RFC 8058 one-click, aimed at the
      List-Unsubscribe header URL. Token is in the query string, the body is
      "List-Unsubscribe=One-Click", and there's no Origin header.
  GET changes nothing. Link scanners and mail security tools GET every URL
  in a message, and a GET that unsubscribed would quietly opt people out.
  A GET just points to the page.

  Deploy with verify_jwt = false (see supabase/config.toml), because the
  request comes from a mail client or a static page, not the app.
*/

async function withdrawConsent(userId: string): Promise<boolean> {
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });

  // Leave marketing_consent_at, _wording and _source alone: they are the
  // record of the original opt-in, which CASL makes us able to prove later.
  const full = await admin.from("profiles").update({
    marketing_consent: false,
    marketing_consent_withdrawn_at: new Date().toISOString(),
    email_marketing_ok: false,
  }).eq("user_id", userId);

  if (!full.error) return true;

  // Migration 022 not run yet, so the new columns don't exist. Withdrawing
  // through the legacy flag is still a real unsubscribe.
  console.error("[unsubscribe] full update failed, falling back to legacy column", full.error.message);
  const legacy = await admin.from("profiles").update({ email_marketing_ok: false }).eq("user_id", userId);
  if (legacy.error) {
    console.error("[unsubscribe] legacy update failed", legacy.error.message);
    return false;
  }
  return true;
}

// The page sends JSON; one-click sends the token in the URL with a form body.
async function readToken(req: Request): Promise<string> {
  const fromQuery = new URL(req.url).searchParams.get("token");
  if (fromQuery) return fromQuery;
  if ((req.headers.get("content-type") ?? "").includes("application/json")) {
    const body = await req.json().catch(() => ({}));
    return typeof body?.token === "string" ? body.token : "";
  }
  return "";
}

Deno.serve(async (req) => {
  const origin = req.headers.get("Origin");
  const corsHeaders = getCorsHeaders(origin);
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  if (req.method === "GET") {
    const token = new URL(req.url).searchParams.get("token") ?? "";
    const page = token ? unsubscribePageUrl(token) : "https://invoiceprepper.com/unsubscribe";
    return new Response(
      `Nothing has changed yet. To unsubscribe from InvoicePrepper marketing email, open this page and press the button:\n\n${page}\n\nOr email ${SUPPORT_EMAIL}.\n`,
      { status: 200, headers: { "Content-Type": "text/plain; charset=utf-8" } },
    );
  }

  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const secret = Deno.env.get("UNSUBSCRIBE_SECRET");
  if (!secret) {
    console.error("[unsubscribe] UNSUBSCRIBE_SECRET not set");
    return json({ error: "not_configured" }, 500);
  }

  const userId = await verifyUnsubscribeToken(await readToken(req), secret);
  if (!userId) return json({ error: "invalid_token" }, 400);

  const ok = await withdrawConsent(userId);
  return ok ? json({ ok: true }) : json({ error: "save_failed" }, 500);
});
