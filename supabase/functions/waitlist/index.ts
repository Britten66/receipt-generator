import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { getCorsHeaders } from "../_shared/cors.ts";
import { notifyFounder } from "../_shared/ntfy.ts";

/*
  waitlist: saves an email for a feature that is not out yet, with the
  person's consent (migration 030). Called from the form on /voice-invoicing,
  by people who don't have an account, so there is no sign-in here.

  POST { email, topic: "voice", consent: true, source: "/voice-invoicing",
         website: "" }

  Guards, since anyone can call it:
    - consent must be exactly true, and the consent words saved are fixed
      here (CONSENT_TEXT), never taken from the request
    - a simple email check, 254 characters at most, stored lowercase
    - "website" is a field people never see; a bot that fills it in gets an
      ordinary "ok" and nothing is saved
    - at most MAX_PER_WINDOW new signups across everyone per WINDOW_MINUTES,
      so a flood can't fill the table
    - one row per email per feature (a repeat only updates consent_at)
  It sends no email, so it can't be used to send mail to someone else.
*/

const MAX_BODY_BYTES = 4 * 1024;
const TOPICS = new Set(["voice"]);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const WINDOW_MINUTES = 10;
const MAX_PER_WINDOW = 60;

// The words next to the checkbox on the page. Must match public/voice-invoicing.html
// (a test checks), because this is what the person agreed to.
export const CONSENT_TEXT = {
  voice: "Email me once when voice invoicing is ready. I can unsubscribe at any time.",
};

function json(body: unknown, status: number, headers: Record<string, string>) {
  return new Response(JSON.stringify(body), { status, headers: { ...headers, "Content-Type": "application/json" } });
}

Deno.serve(async (req) => {
  const cors = getCorsHeaders(req.headers.get("Origin"));
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405, cors);

  const raw = await req.text();
  if (raw.length > MAX_BODY_BYTES) return json({ error: "Too large" }, 413, cors);
  let body: Record<string, unknown>;
  try {
    body = JSON.parse(raw);
  } catch {
    return json({ error: "Invalid request" }, 400, cors);
  }

  // A filled-in hidden field means a bot: say ok, save nothing.
  if (typeof body.website === "string" && body.website.trim() !== "") return json({ ok: true }, 200, cors);

  const topic = typeof body.topic === "string" ? body.topic : "";
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  if (!TOPICS.has(topic)) return json({ error: "Unknown waitlist" }, 400, cors);
  if (!EMAIL_RE.test(email) || email.length > 254) return json({ error: "Enter a valid email address." }, 400, cors);
  if (body.consent !== true) return json({ error: "Tick the box to agree to the email." }, 400, cors);
  const source = typeof body.source === "string" ? body.source.slice(0, 200) : null;

  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  const since = new Date(Date.now() - WINDOW_MINUTES * 60 * 1000).toISOString();
  const { count, error: countError } = await supabase
    .from("waitlist_signups")
    .select("id", { count: "exact", head: true })
    .gte("created_at", since);
  if (countError) {
    console.error("waitlist: count failed", countError.message);
    return json({ error: "Could not save. Try again later." }, 500, cors);
  }
  if ((count ?? 0) >= MAX_PER_WINDOW) return json({ error: "Too many signups right now. Try again in a few minutes." }, 429, cors);

  const { error } = await supabase.from("waitlist_signups").upsert(
    {
      email,
      topic,
      consent_text: CONSENT_TEXT[topic as keyof typeof CONSENT_TEXT],
      consent_at: new Date().toISOString(),
      source_page: source,
    },
    { onConflict: "email,topic" },
  );
  if (error) {
    console.error("waitlist: save failed", error.message);
    return json({ error: "Could not save. Try again later." }, 500, cors);
  }

  // The topic only: ntfy topics are public, so the email never goes there.
  notifyFounder("waitlist", "\u{1F399} Voice waitlist signup", `Someone joined the ${topic} waitlist`, "microphone");
  return json({ ok: true }, 200, cors);
});
