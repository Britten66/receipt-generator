/*
  Signup consent screen, the re-prompt for existing accounts, and the
  consent record they save.

  CASL only accepts a box the person ticked themselves, so nothing may be
  pre-ticked. Terms and the age/business attestation are required; the
  marketing box is optional, hidden until the request can name a mailing
  address, and a re-prompt must never overwrite an earlier marketing choice.
*/

import React from "react";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { vi, describe, it, expect, beforeEach } from "vitest";

const api = vi.hoisted(() => ({
  saveLegalConsent: vi.fn(async () => ({})),
  LEGAL_CONSENT_SAVED_EVENT: "legal-consent-saved",
}));
vi.mock("../api/consent", () => api);
vi.mock("../api/consent.js", () => api);

const auth = vi.hoisted(() => ({ value: {} }));
vi.mock("../features/auth/AuthContext.jsx", () => ({ useAuth: () => auth.value }));
vi.mock("../features/profile/LegalModal.jsx", () => ({ default: () => null }));

import ConsentModal from "../features/auth/ConsentModal.jsx";
import ConsentReprompt from "../features/consent/ConsentReprompt.jsx";
import {
  buildConsentRecord,
  needsLegalConsent,
  isReprompt,
  marketingConsentWording,
  MARKETING_CONSENT_WORDING,
  BUSINESS_MAILING_ADDRESS,
  TERMS_VERSION,
  PRIVACY_VERSION,
  TERMS_REPROMPT_FROM,
  PRIVACY_REPROMPT_FROM,
} from "../features/consent/legalVersions.js";

const h = React.createElement;
const WORDING = marketingConsentWording("123 Example St, Halifax NS B3H 0A0");

function renderModal(props = {}) {
  const onAccept = props.onAccept ?? vi.fn(async () => {});
  render(h(ConsentModal, { onOpenLegal: vi.fn(), marketingWording: WORDING, ...props, onAccept }));
  return {
    onAccept,
    terms: screen.getByRole("checkbox", { name: /terms of service/i }),
    age: screen.getByRole("checkbox", { name: /18 or older/i }),
    marketing: screen.queryByRole("checkbox", { name: /occasional emails/i }),
    submit: screen.getByRole("button", { name: "Continue" }),
  };
}

function tickRequired({ terms, age }) {
  fireEvent.click(terms);
  fireEvent.click(age);
}

beforeEach(() => api.saveLegalConsent.mockClear());

describe("Privacy and consent", () => {
  describe("Signup consent screen", () => {
    it("is a labelled dialog", () => {
      renderModal();
      expect(screen.getByRole("dialog", { name: /before you continue/i })).toBeInTheDocument();
    });

    it("starts with every box unticked, including marketing", () => {
      const { terms, age, marketing } = renderModal();
      expect(terms).not.toBeChecked();
      expect(age).not.toBeChecked();
      expect(marketing).not.toBeChecked();
    });

    it("blocks signup with no boxes ticked", () => {
      const { submit, onAccept } = renderModal();
      fireEvent.click(submit);
      expect(screen.getByRole("alert")).toBeInTheDocument();
      expect(api.saveLegalConsent).not.toHaveBeenCalled();
      expect(onAccept).not.toHaveBeenCalled();
    });

    it("blocks signup without the age and business confirmation", () => {
      const { terms, submit, onAccept } = renderModal();
      fireEvent.click(terms);
      fireEvent.click(submit);
      expect(screen.getByRole("alert")).toHaveTextContent(/18 or older/i);
      expect(onAccept).not.toHaveBeenCalled();
    });

    it("blocks signup without agreeing to the Terms", () => {
      const { age, submit, onAccept } = renderModal();
      fireEvent.click(age);
      fireEvent.click(submit);
      expect(screen.getByRole("alert")).toHaveTextContent(/terms/i);
      expect(onAccept).not.toHaveBeenCalled();
    });

    it("lets the user continue without marketing email", async () => {
      const boxes = renderModal();
      tickRequired(boxes);
      fireEvent.click(boxes.submit);
      await waitFor(() => expect(boxes.onAccept).toHaveBeenCalledWith({ optIn: false }));
      expect(api.saveLegalConsent).toHaveBeenCalledWith({ marketingOptIn: false, reprompt: false, wording: WORDING });
    });

    it("records a marketing yes only when the box was ticked", async () => {
      const boxes = renderModal();
      tickRequired(boxes);
      fireEvent.click(boxes.marketing);
      fireEvent.click(boxes.submit);
      await waitFor(() => expect(boxes.onAccept).toHaveBeenCalledWith({ optIn: true }));
      expect(api.saveLegalConsent).toHaveBeenCalledWith({ marketingOptIn: true, reprompt: false, wording: WORDING });
    });

    it("hides the marketing box when no mailing address is set, and signup still works", async () => {
      const boxes = renderModal({ marketingWording: null });
      expect(boxes.marketing).toBeNull();
      tickRequired(boxes);
      fireEvent.click(boxes.submit);
      await waitFor(() => expect(boxes.onAccept).toHaveBeenCalledWith({ optIn: false }));
    });

    it("stays open and says so when the save fails", async () => {
      api.saveLegalConsent.mockRejectedValueOnce(new Error("offline"));
      const boxes = renderModal();
      tickRequired(boxes);
      fireEvent.click(boxes.submit);
      await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(/could not save/i));
      expect(boxes.onAccept).not.toHaveBeenCalled();
    });
  });

  describe("Re-prompt for existing accounts", () => {
    const legacy = { terms_agreed_at: "2026-05-01T00:00:00Z", terms_version: null, privacy_version: null };

    it("hides the marketing box for someone who already opted in, and keeps their choice", async () => {
      const boxes = renderModal({ profile: { ...legacy, marketing_consent: true, email_marketing_ok: true } });
      expect(boxes.marketing).toBeNull();
      tickRequired(boxes);
      fireEvent.click(boxes.submit);
      await waitFor(() => expect(boxes.onAccept).toHaveBeenCalledWith({ optIn: true }));
      expect(api.saveLegalConsent).toHaveBeenCalledWith({ marketingOptIn: false, reprompt: true, wording: WORDING });
    });

    it("shows the box unticked to someone who never gave valid consent", async () => {
      const boxes = renderModal({ profile: { ...legacy, marketing_consent: null, email_marketing_ok: true } });
      expect(boxes.marketing).not.toBeChecked();
      tickRequired(boxes);
      fireEvent.click(boxes.submit);
      // Left alone: App is handed the existing value so it does not flip it.
      await waitFor(() => expect(boxes.onAccept).toHaveBeenCalledWith({ optIn: true }));
      expect(api.saveLegalConsent).toHaveBeenCalledWith({ marketingOptIn: false, reprompt: true, wording: WORDING });
    });

    it("asks every existing account once, including pre-version acceptances", () => {
      auth.value = { session: { user: { id: "u1" } }, profileLoading: false, setProfile: vi.fn(), profile: legacy };
      render(h(ConsentReprompt));
      expect(screen.getByRole("dialog", { name: /before you continue/i })).toBeInTheDocument();
      expect(screen.getByRole("checkbox", { name: /18 or older/i })).not.toBeChecked();
    });

    it("does not ask accounts already on the current versions", () => {
      auth.value = {
        session: { user: { id: "u1" } }, profileLoading: false, setProfile: vi.fn(),
        profile: { terms_agreed_at: "2026-10-12T00:00:00Z", terms_version: TERMS_VERSION, privacy_version: PRIVACY_VERSION },
      };
      render(h(ConsentReprompt));
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    it("leaves first-time consent to App so the two screens never stack", () => {
      auth.value = { session: { user: { id: "u1" } }, profileLoading: false, setProfile: vi.fn(), profile: { terms_agreed_at: null, terms_version: null } };
      render(h(ConsentReprompt));
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    it("merges a saved record into the shared profile so it closes", () => {
      const setProfile = vi.fn();
      auth.value = { session: { user: { id: "u1" } }, profileLoading: false, setProfile, profile: legacy };
      render(h(ConsentReprompt));
      act(() => window.dispatchEvent(new CustomEvent("legal-consent-saved", { detail: { terms_version: TERMS_VERSION } })));
      const update = setProfile.mock.calls[0][0];
      expect(update(legacy).terms_version).toBe(TERMS_VERSION);
    });
  });

  describe("Consent record", () => {
    const now = new Date("2026-10-12T15:00:00.000Z");

    it("stores versions, timestamps, wording and source on first signup", () => {
      const rec = buildConsentRecord({ marketingOptIn: true, wording: WORDING, now });
      expect(rec).toMatchObject({
        terms_version: TERMS_VERSION,
        privacy_version: PRIVACY_VERSION,
        terms_accepted_at: now.toISOString(),
        age_attested_at: now.toISOString(),
        marketing_consent: true,
        marketing_consent_at: now.toISOString(),
        marketing_consent_wording: WORDING,
        marketing_consent_source: "signup",
        email_marketing_ok: true,
      });
    });

    it("records a first-signup no as false, never as missing", () => {
      const rec = buildConsentRecord({ marketingOptIn: false, wording: WORDING });
      expect(rec.marketing_consent).toBe(false);
      expect(rec.email_marketing_ok).toBe(false);
    });

    it("leaves marketing out of a re-prompt unless the box was ticked", () => {
      const untouched = buildConsentRecord({ marketingOptIn: false, reprompt: true, wording: WORDING });
      expect(untouched).not.toHaveProperty("marketing_consent");
      expect(untouched).not.toHaveProperty("email_marketing_ok");
      const ticked = buildConsentRecord({ marketingOptIn: true, reprompt: true, wording: WORDING });
      expect(ticked.marketing_consent).toBe(true);
      expect(ticked.marketing_consent_source).toBe("reprompt");
    });

    it("leaves marketing out entirely when there is no wording to show", () => {
      expect(buildConsentRecord({ marketingOptIn: true, wording: null })).not.toHaveProperty("marketing_consent");
    });

    it("names the sender, contact and mailing address in the wording (CASL s.10)", () => {
      // CASL identification: the person and the registered business name (RJSC).
      expect(WORDING).toMatch(/Christopher Britten, First Sip Solutions Web Development \(InvoicePrepper\)/);
      expect(WORDING).toMatch(/support@invoiceprepper\.com/);
      expect(WORDING).toMatch(/123 Example St/);
      expect(marketingConsentWording("")).toBeNull();
      expect(marketingConsentWording("   ")).toBeNull();
    });

    it("keeps the configured wording in step with the mailing address", () => {
      expect(MARKETING_CONSENT_WORDING).toBe(marketingConsentWording(BUSINESS_MAILING_ADDRESS));
    });

    it("splits first-time consent (App) from re-prompts (ConsentReprompt)", () => {
      // App shows its consent screen only while this is false. terms_agreed_at
      // exists without migration 022, so one acceptance always ends it.
      expect(isReprompt(null)).toBe(false);
      expect(isReprompt({ terms_agreed_at: null })).toBe(false);
      expect(isReprompt({ terms_agreed_at: "2026-05-01T00:00:00Z" })).toBe(true);
    });

    it("asks users with no acceptance on file", () => {
      expect(needsLegalConsent({})).toBe(true);
    });

    it("re-asks users who accepted before versions were recorded", () => {
      expect(needsLegalConsent({ terms_agreed_at: "2026-05-01T00:00:00Z" })).toBe(true);
    });

    it("re-asks once the accepted version is out of date, and not after", () => {
      expect(needsLegalConsent({
        terms_accepted_at: "2026-10-12T00:00:00Z", terms_version: "2020-01-01", privacy_version: PRIVACY_VERSION,
      })).toBe(true);
      expect(needsLegalConsent({
        terms_accepted_at: "2026-10-12T00:00:00Z", terms_version: TERMS_VERSION, privacy_version: PRIVACY_VERSION,
      })).toBe(false);
    });

    // A small policy update (new optional field, waitlist wording) must not
    // put every existing user back through the consent screen.
    it("does not re-ask after a small update, only after a material one", () => {
      const acceptedLastMaterial = {
        terms_accepted_at: "2026-12-08T00:00:00Z",
        terms_version: TERMS_REPROMPT_FROM, privacy_version: PRIVACY_REPROMPT_FROM,
      };
      expect(needsLegalConsent(acceptedLastMaterial)).toBe(false);
      expect(needsLegalConsent({ ...acceptedLastMaterial, privacy_version: "2026-11-30" })).toBe(true);
      expect(needsLegalConsent({ ...acceptedLastMaterial, terms_version: "2026-12-01" })).toBe(true);
    });

    it("treats a version that is not a date as not accepted", () => {
      expect(needsLegalConsent({ terms_version: "latest", privacy_version: PRIVACY_VERSION })).toBe(true);
      expect(needsLegalConsent({ terms_version: TERMS_VERSION, privacy_version: 20261211 })).toBe(true);
    });

    it("never lets the re-prompt line pass the version new users accept", () => {
      expect(TERMS_REPROMPT_FROM <= TERMS_VERSION).toBe(true);
      expect(PRIVACY_REPROMPT_FROM <= PRIVACY_VERSION).toBe(true);
    });
  });
});
