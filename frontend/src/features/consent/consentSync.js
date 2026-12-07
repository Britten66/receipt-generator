/*
  consentSync.js

  Keeps profiles.analytics_consent in step with the cookie banner for
  signed-in users, so server-side analytics follows the same choice as the
  browser. Runs whenever the banner records a choice and whenever someone
  signs in or returns with a session.
*/

import { supabase } from "../../lib/supabase";
import { syncAnalyticsConsent } from "../../api/consent";
import { readCookieConsent, COOKIE_CONSENT_CHANGED_EVENT } from "./consentStore.js";

let started = false;

export function startConsentSync() {
  if (started) return;
  started = true;

  window.addEventListener(COOKIE_CONSENT_CHANGED_EVENT, (e) => {
    syncAnalyticsConsent(e.detail);
  });

  supabase.auth.onAuthStateChange((event) => {
    if (event !== "SIGNED_IN" && event !== "INITIAL_SESSION") return;
    // supabase-js can deadlock if its own client is called from inside this
    // callback, so step out of it first. A brand-new account has no profile
    // row for a moment, so try once more after the first profile load.
    setTimeout(() => syncAnalyticsConsent(readCookieConsent()), 0);
    setTimeout(() => syncAnalyticsConsent(readCookieConsent()), 5000);
  });
}
