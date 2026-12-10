import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { getCorsHeaders } from "../_shared/cors.ts";
import { cleanScheduleInput, MAX_SCHEDULES_PER_USER } from "../_shared/invoiceSchedule.ts";

/*
  invoice-schedules: the signed-in person's "Remind me to invoice" list.

    GET            list my schedules
    POST           add one        { client_name, day_of_month, lead_days?, timezone? }
    PATCH  ?id=    change one     any of those fields, or { active }
    DELETE ?id=    remove one

  The browser has no access to the table (migration 028), so this function
  checks who is asking first, then uses the service role with every query
  pinned to that person's user_id. Only the fields cleanScheduleInput allows
  are ever written. The reminders themselves go out from send-reminders.
*/

const COLUMNS = "id, client_name, day_of_month, lead_days, timezone, active, created_at";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

Deno.serve(async (req) => {
  const corsHeaders = { ...getCorsHeaders(req.headers.get("Origin")), "Content-Type": "application/json" };
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: corsHeaders });
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (!["GET", "POST", "PATCH", "DELETE"].includes(req.method)) return reply({ error: "Method not allowed" }, 405);

  // Who is asking, before any database work.
  const userClient = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
  });
  const { data: { user }, error: authError } = await userClient.auth.getUser();
  if (authError || !user) return reply({ error: "Unauthorized" }, 401);

  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });
  const table = () => db.from("invoice_schedules");

  try {
    if (req.method === "GET") {
      const { data, error } = await table().select(COLUMNS).eq("user_id", user.id).order("created_at").limit(MAX_SCHEDULES_PER_USER);
      if (error) throw error;
      return reply({ schedules: data ?? [] });
    }

    if (req.method === "POST") {
      const cleaned = cleanScheduleInput(await req.json().catch(() => null));
      if (!cleaned.ok) return reply({ error: cleaned.error }, 400);
      const { count, error: countError } = await table().select("id", { count: "exact", head: true }).eq("user_id", user.id);
      if (countError) throw countError;
      if ((count ?? 0) >= MAX_SCHEDULES_PER_USER) {
        return reply({ error: `You can keep up to ${MAX_SCHEDULES_PER_USER} reminders. Remove one to add another.` }, 400);
      }
      const { data, error } = await table().insert({ ...cleaned.value, user_id: user.id }).select(COLUMNS).single();
      if (error) throw error;
      return reply({ schedule: data }, 201);
    }

    // PATCH and DELETE name one schedule, which must be the caller's.
    const id = new URL(req.url).searchParams.get("id") ?? "";
    if (!UUID_RE.test(id)) return reply({ error: "Missing or invalid id" }, 400);

    if (req.method === "PATCH") {
      const cleaned = cleanScheduleInput(await req.json().catch(() => null), true);
      if (!cleaned.ok) return reply({ error: cleaned.error }, 400);
      if (Object.keys(cleaned.value).length === 0) return reply({ error: "Nothing to change" }, 400);
      const { data, error } = await table()
        .update({ ...cleaned.value, updated_at: new Date().toISOString() })
        .eq("id", id).eq("user_id", user.id)
        .select(COLUMNS).maybeSingle();
      if (error) throw error;
      if (!data) return reply({ error: "Reminder not found" }, 404);
      return reply({ schedule: data });
    }

    const { data, error } = await table().delete().eq("id", id).eq("user_id", user.id).select("id").maybeSingle();
    if (error) throw error;
    if (!data) return reply({ error: "Reminder not found" }, 404);
    return reply({ deleted: true });
  } catch (err) {
    console.error("[invoice-schedules]", req.method, err instanceof Error ? err.message : String(err));
    return reply({ error: "Could not save the reminder. Please try again." }, 500);
  }
});
