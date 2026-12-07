/*
  ConsentModal.jsx

  Shown to any signed-in user without a recorded acceptance of the Terms
  and Privacy Policy (email signups and Google OAuth alike, since OAuth
  skips any signup form). It blocks the app until accepted.

  Three boxes, none of them ticked for the user:
    - Terms and Privacy: required.
    - Age and business use: required. The service is for businesses, and
      the Terms set a minimum age, so we ask rather than assume.
    - Marketing email: optional. CASL only counts a box the person ticked
      themselves as express consent, so it starts unticked and saying no
      never blocks anything. Account and invoice emails are not marketing
      and do not depend on it. Hidden entirely until a business mailing
      address is set in legalVersions.js, since CASL requires one in the
      request itself.

  The full record (versions, timestamps, exact marketing wording) is saved
  here via saveLegalConsent before onAccept runs, so App only has to close
  the modal and update its local copy.

  Re-prompts (the Terms or Privacy Policy changed since the user accepted)
  must not disturb an earlier marketing choice. Someone who already opted
  in does not see the marketing box at all; anyone else sees it unticked,
  and their marketing record only changes if they tick it.

  Props:
    onAccept: called with { optIn } after the record is saved. On a
      re-prompt where the box was left alone, optIn is the existing value,
      so App's own save does not flip it.
    onOpenLegal: called with "terms" or "privacy" to open the legal modal
    profile: the current profile, passed by ConsentReprompt. App's
      first-consent path does not pass it, and only shows this screen to
      users with no acceptance on file, so no profile means first signup.
    marketingWording: the opt-in text; defaults to the configured wording
      (null when no mailing address is set, which hides the box).
*/

import { useState } from "react";
import { saveLegalConsent } from "../../api/consent";
import { useDialog } from "../../lib/useDialog";
import { MARKETING_CONSENT_WORDING, AGE_ATTESTATION_WORDING, isReprompt, showMarketingBox } from "../consent/legalVersions";

const labelStyle = { display: "flex", gap: 10, alignItems: "flex-start", cursor: "pointer", fontSize: 12, color: "var(--text-dim)", lineHeight: 1.6 };
const linkStyle  = { background: "none", border: "none", padding: 0, color: "var(--accent)", cursor: "pointer", fontSize: 12, textDecoration: "underline" };
const boxStyle   = { marginTop: 2, flexShrink: 0 };

function missingMessage(agreed, adult) {
  if (!agreed && !adult) return "Please agree to the Terms and Privacy Policy and confirm you are 18 or older using InvoicePrepper for business.";
  if (!agreed) return "Please agree to the Terms and Privacy Policy to continue.";
  return "Please confirm you are 18 or older and using InvoicePrepper for business.";
}

export default function ConsentModal({ onAccept, onOpenLegal, profile, marketingWording = MARKETING_CONSENT_WORDING }) {
  const [agreed, setAgreed]   = useState(false);
  const [adult, setAdult]     = useState(false);
  const [optIn, setOptIn]     = useState(false);
  const [saving, setSaving]   = useState(false);
  const [error, setError]     = useState("");
  // No Escape handler: this screen has to be answered before the app opens.
  const { dialogProps, titleId } = useDialog(null);

  const reprompt = isReprompt(profile);
  const marketingVisible = showMarketingBox(profile, marketingWording);

  async function handleAccept() {
    if (!agreed || !adult) { setError(missingMessage(agreed, adult)); return; }
    setSaving(true);
    setError("");
    try {
      await saveLegalConsent({ marketingOptIn: marketingVisible && optIn, reprompt, wording: marketingWording });
      // When the box was hidden or left alone on a re-prompt, hand App the
      // existing value so its own save of email_marketing_ok does not flip it.
      const ticked = marketingVisible && optIn;
      const effectiveOptIn = reprompt && !ticked ? profile?.email_marketing_ok === true : ticked;
      await onAccept({ optIn: effectiveOptIn });
    } catch {
      setError("We could not save your choices. Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="modal-backdrop">
      <div className="modal" {...dialogProps} style={{ maxWidth: 420 }}>

        <div className="modal-header">
          <h2 id={titleId} className="modal-title" style={{ margin: 0 }}>Before you continue</h2>
        </div>

        <div className="modal-body" style={{ display: "flex", flexDirection: "column", gap: 14 }}>

          <p style={{ fontSize: 13, color: "var(--text)", lineHeight: 1.7, margin: 0 }}>
            {reprompt
              ? "Our Terms or Privacy Policy have changed. Please review and confirm to keep using InvoicePrepper."
              : marketingVisible
                ? "To use InvoicePrepper, please confirm the first two items. The email box is optional."
                : "To use InvoicePrepper, please confirm both items below."}
          </p>

          <label htmlFor="consent-terms" style={labelStyle}>
            <input
              id="consent-terms"
              type="checkbox"
              checked={agreed}
              aria-required="true"
              onChange={(e) => { setAgreed(e.target.checked); setError(""); }}
              style={boxStyle}
            />
            <span>
              I have read and agree to the{" "}
              <button type="button" onClick={() => onOpenLegal("terms")} style={linkStyle}>Terms of Service</button>
              {" "}and{" "}
              <button type="button" onClick={() => onOpenLegal("privacy")} style={linkStyle}>Privacy Policy</button>
              . (required)
            </span>
          </label>

          <label htmlFor="consent-age" style={labelStyle}>
            <input
              id="consent-age"
              type="checkbox"
              checked={adult}
              aria-required="true"
              onChange={(e) => { setAdult(e.target.checked); setError(""); }}
              style={boxStyle}
            />
            <span>{AGE_ATTESTATION_WORDING} (required)</span>
          </label>

          {marketingVisible && (
            <label htmlFor="consent-marketing" style={labelStyle}>
              <input
                id="consent-marketing"
                type="checkbox"
                checked={optIn}
                onChange={(e) => setOptIn(e.target.checked)}
                style={boxStyle}
              />
              <span>{marketingWording} (optional)</span>
            </label>
          )}

          {error && <div role="alert" style={{ fontSize: 12, color: "var(--voided)" }}>{error}</div>}

        </div>

        <div className="modal-footer">
          <button className="btn btn-primary" onClick={handleAccept} disabled={saving}>
            {saving ? "Saving..." : "Continue"}
          </button>
        </div>

      </div>
    </div>
  );
}
