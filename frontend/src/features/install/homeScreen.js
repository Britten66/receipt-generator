/*
  Saving InvoicePrepper to a phone's home screen, so it opens like an app.

  The site already qualifies: site.webmanifest has a name, icons (one marked
  maskable for Android) and display "standalone". What browsers allow:
    - Chrome on Android may fire "beforeinstallprompt"; when it does we keep
      the event and our Add button opens Chrome's own install dialog.
    - Everywhere else (Safari and every iPhone browser, or Chrome without the
      event) there is no prompt to call, so we show the two steps instead.
  Sources: developer.chrome.com/blog/update-install-criteria and
  support.apple.com/guide/iphone/open-as-web-app-iphea86e5236/ios.
*/

export const HOME_TIP_KEY = "ip_homescreen_tip"; // "dismissed" | "added"
export const SHOW_TIP_EVENT = "ip:show-homescreen-tip";

export const HOW_TO = {
  ios: "Tap Share (the square with the arrow), then Add to Home Screen. No Share button? Tap ••• first.",
  android: "Open your browser's menu (⋮), then tap Add to home screen or Install app.",
  other: "Open your browser's menu, then choose Add to Home Screen or Install.",
};

export function platformOf(ua = "", maxTouchPoints = 0) {
  if (/iPhone|iPad|iPod/i.test(ua)) return "ios";
  if (/Macintosh/i.test(ua) && maxTouchPoints > 1) return "ios"; // iPadOS asks for the desktop site
  if (/Android/i.test(ua)) return "android";
  return "other";
}

// Already opened from the home screen.
export function isStandalone(win = typeof window !== "undefined" ? window : undefined) {
  if (!win) return false;
  try {
    if (win.matchMedia?.("(display-mode: standalone)")?.matches) return true;
  } catch { /* old browser */ }
  return win.navigator?.standalone === true;
}

export function isPhone(win = typeof window !== "undefined" ? window : undefined) {
  try {
    return !!win?.matchMedia?.("(max-width: 768px) and (pointer: coarse)")?.matches;
  } catch {
    return false;
  }
}

export function tipState() {
  try { return localStorage.getItem(HOME_TIP_KEY) || ""; } catch { return ""; }
}
export function setTipState(value) {
  try { localStorage.setItem(HOME_TIP_KEY, value); } catch { /* storage off: hides for this visit only */ }
}

// Shown once someone has something worth coming back to, on a phone, in the browser.
export function shouldShowTip({ phone, standalone, state, invoiceCount }) {
  return !!phone && !standalone && !state && invoiceCount > 0;
}

/* Chrome's install event comes early, often before React renders, so it is
   caught as soon as this file loads and kept for the Add button. */
let deferred = null;
const listeners = new Set();
const notify = () => listeners.forEach((fn) => fn(!!deferred));

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault(); // we show our own row at a better moment
    deferred = e;
    notify();
  });
  window.addEventListener("appinstalled", () => {
    deferred = null;
    setTipState("added");
    notify();
  });
}

export function canPromptInstall() { return !!deferred; }
export function onInstallAvailability(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// Opens Chrome's install dialog. Resolves "accepted", "dismissed" or "unavailable".
export async function promptInstall() {
  const e = deferred;
  if (!e) return "unavailable";
  deferred = null; // a prompt event can only be used once
  notify();
  try {
    await e.prompt();
    const choice = await e.userChoice;
    return choice?.outcome === "accepted" ? "accepted" : "dismissed";
  } catch {
    return "unavailable";
  }
}

// For tests.
export function _setDeferredForTest(e) { deferred = e; notify(); }
