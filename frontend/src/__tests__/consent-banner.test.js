/*
  Cookie banner and PostHog consent.

  The rule being protected: PostHog must not capture or store anything
  until the visitor accepts analytics, Reject has to be as easy as Accept,
  and the choice has to stick between visits.
*/

import React from "react";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { vi, describe, it, expect, beforeEach } from "vitest";

const ph = vi.hoisted(() => ({
  init: vi.fn(),
  opt_in_capturing: vi.fn(),
  opt_out_capturing: vi.fn(),
  set_config: vi.fn(),
  has_opted_in_capturing: vi.fn(() => false),
  capture: vi.fn(),
}));
vi.mock("posthog-js", () => ({ default: ph }));

import CookieBanner from "../features/consent/CookieBanner.jsx";
import { initAnalytics, scrubAnalyticsEvent } from "../features/consent/analytics.js";
import {
  COOKIE_CONSENT_KEY,
  COOKIE_CONSENT_VERSION,
  readCookieConsent,
  openCookieSettings,
} from "../features/consent/consentStore.js";

const h = React.createElement;

function storeChoice(analytics) {
  localStorage.setItem(COOKIE_CONSENT_KEY, JSON.stringify({
    version: COOKIE_CONSENT_VERSION, necessary: true, analytics, decided_at: new Date().toISOString(),
  }));
}

beforeEach(() => {
  localStorage.clear();
  Object.values(ph).forEach((fn) => fn.mockClear());
  ph.has_opted_in_capturing.mockImplementation(() => false);
});

describe("Privacy and consent", () => {
  describe("Cookie banner", () => {
    it("shows on first visit with Accept, Reject and Customize", () => {
      render(h(CookieBanner));
      expect(screen.getByRole("region", { name: /privacy choices/i })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Accept all" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Reject all" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Customize" })).toBeInTheDocument();
    });

    it("gives Reject exactly the same styling as Accept", () => {
      render(h(CookieBanner));
      const accept = screen.getByRole("button", { name: "Accept all" });
      const reject = screen.getByRole("button", { name: "Reject all" });
      expect(reject.className).toBe(accept.className);
    });

    it("moves focus into the banner when it opens", () => {
      render(h(CookieBanner));
      expect(document.activeElement).toBe(screen.getByRole("heading", { name: /privacy choices/i }));
    });

    it("links to the privacy policy so the page stays readable", () => {
      render(h(CookieBanner));
      expect(screen.getByRole("link", { name: /privacy policy/i })).toHaveAttribute("href", "/privacy.html");
    });

    it("Reject keeps PostHog opted out and records the refusal", () => {
      render(h(CookieBanner));
      fireEvent.click(screen.getByRole("button", { name: "Reject all" }));
      expect(ph.opt_in_capturing).not.toHaveBeenCalled();
      expect(screen.queryByRole("region")).not.toBeInTheDocument();
      const saved = readCookieConsent();
      expect(saved.analytics).toBe(false);
      expect(saved.version).toBe(COOKIE_CONSENT_VERSION);
      expect(Number.isNaN(Date.parse(saved.decided_at))).toBe(false);
    });

    it("Accept opts PostHog in and switches to persistent storage", () => {
      render(h(CookieBanner));
      fireEvent.click(screen.getByRole("button", { name: "Accept all" }));
      expect(ph.set_config).toHaveBeenCalledWith({ persistence: "localStorage+cookie" });
      expect(ph.opt_in_capturing).toHaveBeenCalledTimes(1);
      expect(readCookieConsent().analytics).toBe(true);
    });

    it("Customize starts with analytics off and saves what was chosen", () => {
      render(h(CookieBanner));
      fireEvent.click(screen.getByRole("button", { name: "Customize" }));
      const analytics = screen.getByRole("checkbox", { name: "Analytics" });
      expect(analytics).not.toBeChecked();
      expect(screen.getByRole("checkbox", { name: /strictly necessary/i })).toBeDisabled();
      fireEvent.click(screen.getByRole("button", { name: "Save choices" }));
      expect(ph.opt_in_capturing).not.toHaveBeenCalled();
      expect(readCookieConsent().analytics).toBe(false);
    });

    it("does not show again once a choice is stored", () => {
      storeChoice(false);
      render(h(CookieBanner));
      expect(screen.queryByRole("region")).not.toBeInTheDocument();
    });

    it("asks again when the stored choice is from an older banner version", () => {
      localStorage.setItem(COOKIE_CONSENT_KEY, JSON.stringify({ version: 0, analytics: true }));
      render(h(CookieBanner));
      expect(screen.getByRole("region")).toBeInTheDocument();
    });

    it("reopens from Cookie settings and can withdraw analytics", () => {
      storeChoice(true);
      render(h(CookieBanner));
      act(() => openCookieSettings());
      const analytics = screen.getByRole("checkbox", { name: "Analytics" });
      expect(analytics).toBeChecked();
      fireEvent.click(analytics);
      fireEvent.click(screen.getByRole("button", { name: "Save choices" }));
      expect(ph.opt_out_capturing).toHaveBeenCalled();
      expect(ph.set_config).toHaveBeenCalledWith({ persistence: "memory" });
      expect(readCookieConsent().analytics).toBe(false);
    });

    it("closes on Escape when reopened from settings", () => {
      storeChoice(false);
      render(h(CookieBanner));
      act(() => openCookieSettings());
      fireEvent.keyDown(screen.getByRole("region"), { key: "Escape" });
      expect(screen.queryByRole("region")).not.toBeInTheDocument();
    });

    it("still works when localStorage throws", () => {
      const spy = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("blocked"); });
      const spySet = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
      render(h(CookieBanner));
      fireEvent.click(screen.getByRole("button", { name: "Reject all" }));
      expect(screen.queryByRole("region")).not.toBeInTheDocument();
      spy.mockRestore();
      spySet.mockRestore();
    });
  });

  describe("PostHog setup", () => {
    it("starts opted out, in memory only, with masking on and the US host", () => {
      initAnalytics();
      const [, config] = ph.init.mock.calls[0];
      expect(config.api_host).toBe("https://us.i.posthog.com");
      expect(config.opt_out_capturing_by_default).toBe(true);
      expect(config.opt_out_persistence_by_default).toBe(true);
      expect(config.persistence).toBe("memory");
      expect(config.advanced_disable_flags).toBe(true);
      expect(config.autocapture).toBe(false);
      expect(config.mask_all_text).toBe(true);
      expect(config.disable_session_recording).toBe(true);
      expect(config.session_recording.maskAllInputs).toBe(true);
      expect(ph.opt_in_capturing).not.toHaveBeenCalled();
    });

    it("restores the opt-in for a returning visitor who accepted", () => {
      storeChoice(true);
      initAnalytics();
      expect(ph.init.mock.calls[0][1].persistence).toBe("localStorage+cookie");
      expect(ph.opt_in_capturing).toHaveBeenCalledWith({ captureEventName: false });
    });

    it("overrides a leftover PostHog opt-in when our record says no", () => {
      ph.has_opted_in_capturing.mockImplementation(() => true);
      initAnalytics();
      expect(ph.opt_out_capturing).toHaveBeenCalled();
    });

    it("strips auth tokens in the URL hash and emails from event properties", () => {
      const event = scrubAnalyticsEvent({
        event: "$pageview",
        properties: {
          $current_url: "https://invoiceprepper.com/#access_token=abc&refresh_token=def",
          note: "sent to jane@example.com",
          count: 3,
        },
      });
      expect(event.properties.$current_url).toBe("https://invoiceprepper.com/");
      expect(event.properties.note).toBe("sent to [email]");
      expect(event.properties.count).toBe(3);
    });
  });
});
