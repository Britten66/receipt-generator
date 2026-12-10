import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { getCorsHeaders } from "../_shared/cors.ts";
import { isSubscription, sendPush, vapidFromEnv } from "../_shared/webPush.ts";

/*
  push-subscriptions: turns phone notifications on and off for the signed-in
  person.

    GET               { configured, publicKey } for the browser's PushManager
    POST              save this phone            { subscription }
    POST  ?test=1     send a test notification to my phones
    DELETE            forget this phone          { endpoint }

  The browser has no access to the table (migration 028). This function
  checks who is asking first, then uses the service role with every query
  pinned to that person. A phone that someone else signed in on before is
  moved to whoever subscribes now (one row per endpoint), so notifications
  always go to the person currently using it.
*/

const MAX_PHONES_PER_USER = 10;

Deno.serve(async (req) => {
  const corsHeaders = { ...getCorsHeaders(req.headers.get("Origin")), "Content-Type": "application/json" };
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: corsHeaders });
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (!["GET", "POST", "DELETE"].includes(req.method)) return reply({ error: "Method not allowed" }, 405);

  // Who is asking, before any database work.
  const userClient = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
  });
  const { data: { user }, error: authError } = await userClient.auth.getUser();
  if (authError || !user) return reply({ error: "Unauthorized" }, 401);

  const vapid = vapidFromEnv((name) => Deno.env.get(name));
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });
  const table = () => db.from("push_subscriptions");

  try {
    if (req.method === "GET") {
      return reply({ configured: !!vapid, publicKey: vapid?.publicKey ?? null });
    }

    if (req.method === "DELETE") {
      const body = await req.json().catch(() => null);
      const endpoint = typeof body?.endpoint === "string" ? body.endpoint : "";
      if (!endpoint) return reply({ error: "Missing endpoint" }, 400);
      const { error } = await table().delete().eq("endpoint", endpoint).eq("user_id", user.id);
      if (error) throw error;
      return reply({ removed: true });
    }

    if (!vapid) return reply({ error: "Notifications are not set up yet." }, 503);

    // POST ?test=1: a test notification to each of my phones.
    if (new URL(req.url).searchParams.get("test") === "1") {
      const { data: phones, error } = await table().select("id, endpoint, p256dh, auth").eq("user_id", user.id).limit(MAX_PHONES_PER_USER);
      if (error) throw error;
      let sent = 0;
      for (const p of phones ?? []) {
        const status = await sendPush(
          { endpoint: p.endpoint, keys: { p256dh: p.p256dh, auth: p.auth } },
          { title: "Notifications are on", body: "This is how InvoicePrepper reminds you to send an invoice.", url: "/", tag: "test" },
          vapid,
        ).catch(() => 0);
        if (status >= 200 && status < 300) sent++;
        else if (status === 404 || status === 410) await table().delete().eq("id", p.id);
      }
      return reply({ sent, phones: phones?.length ?? 0 });
    }

    // POST: save this phone.
    const body = await req.json().catch(() => null);
    const sub = body?.subscription;
    if (!isSubscription(sub)) return reply({ error: "That doesn't look like a browser push subscription." }, 400);
    const { error: upsertError } = await table().upsert(
      { user_id: user.id, endpoint: sub.endpoint, p256dh: sub.keys.p256dh, auth: sub.keys.auth, last_used_at: new Date().toISOString() },
      { onConflict: "endpoint" },
    );
    if (upsertError) throw upsertError;

    // Keep the newest phones only, so the list can't grow without end.
    const { data: mine, error: listError } = await table().select("id").eq("user_id", user.id).order("created_at", { ascending: false });
    if (listError) throw listError;
    const extra = (mine ?? []).slice(MAX_PHONES_PER_USER).map((r) => r.id);
    if (extra.length) await table().delete().in("id", extra);

    return reply({ saved: true }, 201);
  } catch (err) {
    console.error("[push-subscriptions]", req.method, err instanceof Error ? err.message : String(err));
    return reply({ error: "Could not update notifications. Please try again." }, 500);
  }
});
