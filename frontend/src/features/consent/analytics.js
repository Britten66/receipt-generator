/*
  analytics.js

  PostHog is loaded on every page, but it stays opted out and keeps nothing
  on disk until the visitor says yes in the cookie banner. That is what
  Quebec Law 25 (tracking off by default) and PIPEDA expect, and it means
  the existing posthog.capture / identify calls scattered through the app
  are silent no-ops for anyone who has not opted in, without touching them.

  Before consent we also skip the flags / remote config request, so no
  request goes to PostHog's US servers at all for a visitor who has not
  chosen yet. After opting in, flags load on the next page view.
*/

import posthog from "posthog-js";
import { hasAnalyticsConsent } from "./consentStore.js";

const POSTHOG_KEY = "phc_ymHXC8Q7wirEnDPba3k68eoLuipzCGYn6Q8UizA4uLFz";
const POSTHOG_HOST = "https://us.i.posthog.com";

const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;

// Supabase OAuth redirects put access and refresh tokens in the URL hash,
// and PostHog records the full URL on every event. Drop the hash entirely
// (the app does not use hash routes) and blank out any email that ends up
// in a property value.
export function scrubAnalyticsEvent(event) {
  if (!event || !event.properties) return event;
  const props = event.properties;
  for (const key of Object.keys(props)) {
    const val = props[key];
    if (typeof val !== "string") continue;
    let clean = val;
    if (/url|referrer|href|pathname/i.test(key) && clean.includes("#")) {
      clean = clean.slice(0, clean.indexOf("#"));
    }
    clean = clean.replace(EMAIL_RE, "[email]");
    props[key] = clean;
  }
  return event;
}

export function initAnalytics() {
  const granted = hasAnalyticsConsent();

  posthog.init(POSTHOG_KEY, {
    api_host: POSTHOG_HOST,

    // Nothing captured and nothing stored until opt_in_capturing() runs.
    opt_out_capturing_by_default: true,
    opt_out_persistence_by_default: true,
    persistence: granted ? "localStorage+cookie" : "memory",
    advanced_disable_flags: !granted,

    capture_pageview: true,
    capture_pageleave: true,

    // Invoice forms hold client names, addresses and amounts. None of that
    // should reach an analytics vendor, so automatic capture stays off and
    // every masking option is on in case someone turns a feature back on.
    autocapture: false,
    capture_heatmaps: false,
    disable_surveys: true,
    disable_session_recording: true,
    session_recording: { maskAllInputs: true, maskTextSelector: "*" },
    mask_all_text: true,
    mask_all_element_attributes: true,
    mask_personal_data_properties: true,
    custom_personal_data_properties: ["email"],
    disable_capture_url_hashes: true,
    before_send: scrubAnalyticsEvent,
  });

  if (granted) {
    // Returning visitor who already said yes. Restore quietly, without a
    // second $opt_in event on every page load.
    if (!posthog.has_opted_in_capturing()) posthog.opt_in_capturing({ captureEventName: false });
  } else if (posthog.has_opted_in_capturing()) {
    // PostHog remembers its own opt-in separately from our banner record.
    // If our record is gone or outdated, our record wins.
    posthog.opt_out_capturing();
  }
}

export function applyAnalyticsConsent(granted) {
  if (granted) {
    posthog.set_config({ persistence: "localStorage+cookie" });
    posthog.opt_in_capturing();
  } else {
    // Opting out with opt_out_persistence_by_default also deletes the
    // PostHog cookie and localStorage entry if they were set earlier.
    posthog.opt_out_capturing();
    posthog.set_config({ persistence: "memory" });
  }
}
