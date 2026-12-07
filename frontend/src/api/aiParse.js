/*
  aiParse.js: helpers for AI-powered invoice parsing.

  parseText(text): calls text-parse edge function with a typed description.
  parseAudio(blob, mimeType): calls voice-parse edge function with an audio blob.
  mapParsedToForm(parsed): converts AI output into { fields, items } ready to set in form state.
*/

import { supabase } from "../lib/supabase";

const BASE = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1`;

// The longest typed description text-parse accepts (the server checks it too).
export const AI_TEXT_MAX = 1000;
// How long to wait before giving up, so the button never spins forever.
const TEXT_TIMEOUT_MS = 30_000;
const VOICE_TIMEOUT_MS = 60_000;

// Plain messages for when the server sends no usable one (a gateway error
// page is HTML, not JSON, and would otherwise show "Unexpected token <").
function fallbackMessage(status) {
  if (status === 401) return "Your session ended. Please sign in again.";
  if (status === 413) return "That's too long. Describe the job in a few sentences.";
  if (status === 429) return "You've used today's fills. Try again tomorrow.";
  if (status >= 500) return "Filling in didn't work this time. Please try again in a minute.";
  return `Something went wrong (error ${status}). Please try again.`;
}

// POST JSON with a time limit, and turn every failure into a readable Error.
async function postJson(path, body, timeoutMs) {
  const headers = { ...await authHeaders(), "Content-Type": "application/json" }; // "Session expired" stays as is
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res;
  try {
    res = await fetch(`${BASE}/${path}`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (err) {
    if (err?.name === "AbortError") throw new Error("That took too long. Please try again.");
    throw new Error("Couldn't reach InvoicePrepper. Check your connection and try again.");
  } finally {
    clearTimeout(timer);
  }
  let json = null;
  try { json = await res.json(); } catch { json = null; }
  if (!res.ok) throw new Error((json && typeof json.error === "string" && json.error) || fallbackMessage(res.status));
  if (!json) throw new Error(fallbackMessage(500));
  return json;
}

async function authHeaders() {
  // getSession returns cached token (fast). If none, force a refresh.
  // Using both handles mobile iOS where sessions expire mid-recording.
  let { data: { session } } = await supabase.auth.getSession();
  if (!session?.access_token) {
    const { data } = await supabase.auth.refreshSession();
    session = data.session;
  }
  const token = session?.access_token ?? "";
  if (!token) throw new Error("Session expired. Please sign in again.");
  return {
    "Authorization": `Bearer ${token}`,
    "apikey": import.meta.env.VITE_SUPABASE_ANON_KEY,
  };
}

export async function parseText(text) {
  const trimmed = String(text ?? "").trim();
  if (trimmed.length > AI_TEXT_MAX) throw new Error(fallbackMessage(413));
  const json = await postJson("text-parse", { text: trimmed }, TEXT_TIMEOUT_MS);
  return json.parsed;
}

export async function parseAudio(blob, mimeType) {
  // Upload audio to temporary storage: Supabase edge functions have a 1 MB body limit
  // that the gateway enforces before Deno code runs. Sending the path as JSON instead
  // keeps the request tiny; the edge function fetches the audio server-side.
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Not signed in.");

  const ext = mimeType.includes("mp4") ? "mp4"
    : mimeType.includes("ogg") ? "ogg"
    : mimeType.includes("wav") ? "wav"
    : "webm";
  const storagePath = `${user.id}/audio-${Date.now()}.${ext}`;

  const { error: uploadError } = await supabase.storage
    .from("audio-temp")
    .upload(storagePath, blob, { contentType: mimeType });

  if (uploadError) throw new Error("Audio upload failed. Please try again.");

  return postJson("voice-parse", { storage_path: storagePath }, VOICE_TIMEOUT_MS); // { transcript, parsed }
}

/*
  Maps the AI-parsed object into two pieces of form state:
    fields: top-level form fields to set (vendor_name, customer_name, notes)
    items : array of line items in the shape ReceiptForm expects, or null if none
*/
// Strip em dashes, en dashes, and other junk characters AI models sometimes insert
export function clean(str) {
  if (!str) return str;
  return String(str)
    .replace(/[\u2014\u2013\u2012\u2015]/g, "-") // em dash, en dash → hyphen
    .replace(/[\u2018\u2019]/g, "'")              // curly single quotes → straight
    .replace(/[\u201C\u201D]/g, '"')              // curly double quotes → straight
    .trim();
}

export function mapParsedToForm(parsed) {
  const fields = {};
  if (parsed.vendor_name)      fields.vendor_name   = clean(parsed.vendor_name);
  if (parsed.customer_name)    fields.customer_name = clean(parsed.customer_name);
  if (parsed.currency)         fields.currency      = parsed.currency;
  if (parsed.notes)            fields.notes         = clean(parsed.notes);
  if (parsed.tax_rate != null) fields.taxRate       = String(parsed.tax_rate);

  const items = parsed.line_items?.length
    ? parsed.line_items.map((li) => {
        const qty   = parseFloat(li.quantity)   || 1;
        const price = parseFloat(li.unit_price) || 0;
        return {
          description: clean(li.description) || "",
          quantity:    String(qty),
          unit_price:  String(price),
          total:       String((qty * price).toFixed(2)),
        };
      })
    : null;

  return { fields, items };
}
