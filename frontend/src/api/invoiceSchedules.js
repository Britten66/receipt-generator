/*
  invoiceSchedules.js: the signed-in person's "Remind me to invoice" list,
  through the invoice-schedules edge function. The rules (day 1 to 31, up to
  14 days ahead, 25 reminders) are checked on the server; these helpers only
  carry the request and turn a failed one into an Error with its message.
*/

import { supabase } from "../lib/supabase";

const BASE = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/invoice-schedules`;

async function headers() {
  const { data: { session } } = await supabase.auth.getSession();
  return {
    "Content-Type": "application/json",
    "Authorization": `Bearer ${session?.access_token ?? ""}`,
    "apikey": import.meta.env.VITE_SUPABASE_ANON_KEY,
  };
}

async function call(method, { id, body } = {}) {
  const url = id ? `${BASE}?id=${encodeURIComponent(id)}` : BASE;
  const res = await fetch(url, { method, headers: await headers(), body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || "Could not save the reminder. Please try again.");
  return data;
}

// The person's own time zone, so "the 17th" means their 17th.
export function deviceTimeZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

export const listSchedules = async () => (await call("GET")).schedules ?? [];

export const createSchedule = async ({ client_name, day_of_month, lead_days }) =>
  (await call("POST", { body: { client_name, day_of_month, lead_days, timezone: deviceTimeZone() } })).schedule;

export const updateSchedule = async (id, changes) => (await call("PATCH", { id, body: changes })).schedule;

export const deleteSchedule = (id) => call("DELETE", { id });
