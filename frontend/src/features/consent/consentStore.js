/*
  consentStore.js

  The visitor's cookie choice lives in localStorage so the banner does not
  reappear on every visit. Only one non-essential category exists today
  (analytics), but the record is shaped so more can be added later.

  Bump COOKIE_CONSENT_VERSION when the categories or what they cover change
  in a way the visitor should be asked about again. A stored choice with an
  older version is treated as no choice at all.

  Storage can throw (Safari private mode, blocked site data), so every read
  and write is wrapped. If storage fails the visitor simply sees the banner
  again next time, which is the safe direction to fail in.
*/

export const COOKIE_CONSENT_KEY = "ip_cookie_consent";
export const COOKIE_CONSENT_VERSION = 1;

// Other parts of the app (sidebar, settings) can reopen the banner without
// importing React state from here: dispatch this event on window.
export const OPEN_COOKIE_SETTINGS_EVENT = "open-cookie-settings";
export const COOKIE_CONSENT_CHANGED_EVENT = "cookie-consent-changed";

export function readCookieConsent() {
  try {
    const raw = window.localStorage.getItem(COOKIE_CONSENT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || parsed.version !== COOKIE_CONSENT_VERSION) return null;
    if (typeof parsed.analytics !== "boolean") return null;
    return parsed;
  } catch {
    return null;
  }
}

export function writeCookieConsent({ analytics }) {
  const record = {
    version: COOKIE_CONSENT_VERSION,
    necessary: true,
    analytics: analytics === true,
    decided_at: new Date().toISOString(),
  };
  try {
    window.localStorage.setItem(COOKIE_CONSENT_KEY, JSON.stringify(record));
  } catch {
    // Storage unavailable: the choice still applies for this page load.
  }
  try {
    window.dispatchEvent(new CustomEvent(COOKIE_CONSENT_CHANGED_EVENT, { detail: record }));
  } catch {
    // Very old browsers without CustomEvent: nothing listens for this yet anyway.
  }
  return record;
}

export function hasAnalyticsConsent() {
  return readCookieConsent()?.analytics === true;
}

export function openCookieSettings() {
  window.dispatchEvent(new Event(OPEN_COOKIE_SETTINGS_EVENT));
}
