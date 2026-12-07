/*
  CookieBanner.jsx

  First-visit choice about non-essential storage, plus the settings panel
  that the "Cookie settings" links reopen. Mounted once from main.jsx,
  outside App, so it works on the landing page, inside the app and on the
  admin route alike.

  It is a labelled region pinned to the bottom of the screen, not a modal:
  the page behind stays readable and clickable, including the privacy
  policy it links to. Reject sits next to Accept with the same size and
  weight, because making "no" harder to find than "yes" is not a real
  choice.

  Analytics is off until the visitor turns it on. Strictly necessary
  storage has no toggle: without it nobody can sign in or pay.
*/

import { useCallback, useEffect, useId, useRef, useState } from "react";
import {
  readCookieConsent,
  writeCookieConsent,
  OPEN_COOKIE_SETTINGS_EVENT,
} from "./consentStore.js";
import { applyAnalyticsConsent } from "./analytics.js";
import "./CookieBanner.css";

export default function CookieBanner() {
  const [stored, setStored]           = useState(() => readCookieConsent());
  const [open, setOpen]               = useState(() => !readCookieConsent());
  const [customizing, setCustomizing] = useState(false);
  const [analytics, setAnalytics]     = useState(() => readCookieConsent()?.analytics === true);
  const headingRef = useRef(null);
  const returnFocusRef = useRef(null);
  const titleId = useId();
  const descId = useId();

  // Reopen from any "Cookie settings" link. Straight to the detailed view,
  // since someone who went looking for the setting wants the toggles.
  useEffect(() => {
    function onOpen() {
      returnFocusRef.current = document.activeElement;
      const current = readCookieConsent();
      setStored(current);
      setAnalytics(current?.analytics === true);
      setCustomizing(true);
      setOpen(true);
    }
    window.addEventListener(OPEN_COOKIE_SETTINGS_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_COOKIE_SETTINGS_EVENT, onOpen);
  }, []);

  // Move focus in whenever the banner opens or switches views, so keyboard
  // and screen reader users land on it instead of hunting for it.
  useEffect(() => {
    if (open) headingRef.current?.focus({ preventScroll: true });
  }, [open, customizing]);

  const close = useCallback(() => {
    setOpen(false);
    setCustomizing(false);
    const back = returnFocusRef.current;
    returnFocusRef.current = null;
    if (back && back.isConnected && typeof back.focus === "function") back.focus({ preventScroll: true });
  }, []);

  function decide(analyticsChoice) {
    const wasGranted = stored?.analytics === true;
    const record = writeCookieConsent({ analytics: analyticsChoice });
    // First-visit Reject needs no call: PostHog already starts opted out.
    if (analyticsChoice !== wasGranted) applyAnalyticsConsent(analyticsChoice);
    setStored(record);
    setAnalytics(analyticsChoice);
    close();
  }

  // Escape only dismisses once a choice exists. On first visit there is
  // nothing sensible to fall back to, so the banner simply stays put
  // (the page around it still works).
  function onKeyDown(e) {
    if (e.key === "Escape" && stored) {
      e.stopPropagation();
      close();
    }
  }

  if (!open) return null;

  return (
    <section
      className="cb-banner"
      role="region"
      aria-labelledby={titleId}
      aria-describedby={descId}
      onKeyDown={onKeyDown}
    >
      <h2 id={titleId} className="cb-title" tabIndex={-1} ref={headingRef}>
        {customizing ? "Cookie settings" : "Your privacy choices"}
      </h2>

      <p id={descId} className="cb-text">
        We use strictly necessary storage to keep you signed in and to take payments.
        With your permission we would also use PostHog analytics (US servers) to see which
        features get used. Analytics stays off unless you turn it on.{" "}
        <a href="/privacy.html" className="cb-link">Privacy policy</a>
      </p>

      {customizing && (
        <fieldset className="cb-categories">
          <legend className="cb-legend">Categories</legend>

          <div className="cb-category">
            <input id="cb-necessary" type="checkbox" checked disabled aria-describedby="cb-necessary-desc" />
            <div>
              <label htmlFor="cb-necessary" className="cb-cat-name">Strictly necessary (always on)</label>
              <p id="cb-necessary-desc" className="cb-cat-desc">
                Your sign-in session (Supabase) and secure checkout (Stripe). The app cannot work without these.
              </p>
            </div>
          </div>

          <div className="cb-category">
            <input
              id="cb-analytics"
              type="checkbox"
              checked={analytics}
              onChange={(e) => setAnalytics(e.target.checked)}
              aria-describedby="cb-analytics-desc"
            />
            <div>
              <label htmlFor="cb-analytics" className="cb-cat-name">Analytics</label>
              <p id="cb-analytics-desc" className="cb-cat-desc">
                PostHog, hosted in the US. Counts page views and feature use. Never sees invoice contents.
              </p>
            </div>
          </div>
        </fieldset>
      )}

      <div className="cb-actions">
        <button type="button" className="cb-btn" onClick={() => decide(true)}>Accept all</button>
        <button type="button" className="cb-btn" onClick={() => decide(false)}>Reject all</button>
        {customizing ? (
          <button type="button" className="cb-btn" onClick={() => decide(analytics)}>Save choices</button>
        ) : (
          <button type="button" className="cb-btn cb-btn-link" onClick={() => setCustomizing(true)}>Customize</button>
        )}
        {stored && (
          <button type="button" className="cb-btn cb-btn-plain" onClick={close}>Close</button>
        )}
      </div>
    </section>
  );
}
