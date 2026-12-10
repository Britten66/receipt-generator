/*
  push.js: phone notifications for "Remind me to invoice".

  What browsers allow (checked when the Settings section opens):
    - Android (Chrome, Samsung Internet, Firefox) and desktop browsers can
      show notifications from the website itself.
    - iPhone and iPad only from iOS 16.4, and only once InvoicePrepper is on
      the Home Screen and opened from there. In Safari itself the answer is
      "needs-install", and the section points to the home screen tip.
  The service worker (public/push-sw.js) is registered only when someone
  turns notifications on, so nobody else ever gets one.

  Adapted from the Pitch In app's src/data/push.ts.
*/

import { supabase } from "../lib/supabase";
import { isStandalone, platformOf } from "../features/install/homeScreen";

const BASE = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/push-subscriptions`;
const SW_URL = "/push-sw.js";

async function headers() {
  const { data: { session } } = await supabase.auth.getSession();
  return {
    "Content-Type": "application/json",
    "Authorization": `Bearer ${session?.access_token ?? ""}`,
    "apikey": import.meta.env.VITE_SUPABASE_ANON_KEY,
  };
}

async function call(method, body, query = "") {
  const res = await fetch(`${BASE}${query}`, { method, headers: await headers(), body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || "Could not update notifications.");
  return data;
}

const isIOS = () => platformOf(navigator.userAgent, navigator.maxTouchPoints) === "ios";

export function pushSupported() {
  return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

function keyBytes(b64url) {
  const b64 = b64url.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((b64url.length + 3) % 4);
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

// The server's push key, or configured: false when push isn't set up yet.
export const getPushConfig = () => call("GET");

// "on" | "off" | "unsupported" | "needs-install" | "blocked" | "not-set-up"
export async function pushState(config) {
  if (!pushSupported()) return isIOS() && !isStandalone() ? "needs-install" : "unsupported";
  if (config && !config.configured) return "not-set-up";
  if (Notification.permission === "denied") return "blocked";
  try {
    const reg = await navigator.serviceWorker.getRegistration(SW_URL);
    const sub = await reg?.pushManager.getSubscription();
    return sub ? "on" : "off";
  } catch {
    // Some private or locked-down browsers refuse to answer.
    return "unsupported";
  }
}

// Must run from a tap: browsers only ask for permission after one.
export async function turnPushOn(config) {
  if (!config?.configured || !config.publicKey) return "not-set-up";
  if ((await Notification.requestPermission()) !== "granted") return "blocked";
  const reg = await navigator.serviceWorker.register(SW_URL);
  await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription())
    ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(config.publicKey) }));
  await call("POST", { subscription: sub.toJSON() });
  return "on";
}

export async function turnPushOff() {
  const reg = await navigator.serviceWorker.getRegistration(SW_URL);
  const sub = await reg?.pushManager.getSubscription();
  if (sub) {
    await call("DELETE", { endpoint: sub.endpoint }).catch(() => {});
    await sub.unsubscribe();
  }
  return "off";
}

// Sends a test notification to every phone this account turned on.
export const sendTestPush = () => call("POST", undefined, "?test=1");
