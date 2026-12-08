/*
  legalVersions.js

  What a user agreed to, in the exact words they saw. CASL puts the burden
  of proving express consent on the sender, so the marketing wording is
  stored verbatim alongside the yes/no, and the policy versions are stored
  so we can tell which Terms a given acceptance refers to.

  When terms.html or privacy.html change materially, update the matching
  version here (it mirrors the "Last updated" date on those pages). Changing
  any wording below also means the stored wording changes for new consents,
  which is the point: old records keep the text those users actually saw.
*/

export const TERMS_VERSION = "2026-12-08";
export const PRIVACY_VERSION = "2026-12-07";

// CASL s.10 requires a consent request to identify who is asking, with a
// mailing address and a way to get in touch. Until a mailing address is
// filled in here, the marketing opt-in is not shown at all: an incomplete
// request would not produce valid consent, and signup works without it.
export const BUSINESS_MAILING_ADDRESS = "";
export const BUSINESS_SENDER_NAME = "Christopher Britten, First Sip Solutions Web Development (InvoicePrepper)";
export const BUSINESS_CONTACT_EMAIL = "support@invoiceprepper.com";

export function marketingConsentWording(address = BUSINESS_MAILING_ADDRESS) {
  const addr = typeof address === "string" ? address.trim() : "";
  if (!addr) return null;
  return (
    `Send me occasional emails about new features and offers from ${BUSINESS_SENDER_NAME}, ` +
    `${addr}, ${BUSINESS_CONTACT_EMAIL}. I can unsubscribe at any time.`
  );
}

// null while no mailing address is set, which hides the opt-in.
export const MARKETING_CONSENT_WORDING = marketingConsentWording();

export const AGE_ATTESTATION_WORDING =
  "I am 18 or older and using InvoicePrepper for business.";

// Whether the signed-in user needs to see the consent screen: never
// accepted, or accepted something other than the current versions. That
// includes everyone who accepted before versions were recorded, so every
// existing account sees the current Terms, Privacy Policy and the age
// attestation once.
export function needsLegalConsent(profile) {
  if (!profile) return false;
  return profile.terms_version !== TERMS_VERSION || profile.privacy_version !== PRIVACY_VERSION;
}

// A repeat visit to the consent screen, as opposed to a first signup.
export function isReprompt(profile) {
  return !!(profile && (profile.terms_accepted_at || profile.terms_agreed_at));
}

// On a re-prompt the marketing box only appears for people who have not
// given valid consent before. Someone who already opted in is not asked
// again, and their earlier record is left exactly as it is.
export function showMarketingBox(profile, wording = MARKETING_CONSENT_WORDING) {
  if (!wording) return false;
  return !(isReprompt(profile) && profile.marketing_consent === true);
}

// The record saved to the profile when the consent screen is submitted.
//
// First signup: marketing fields are written whenever the box was shown,
// so a "no" is on file as clearly as a "yes".
//
// Re-prompt: marketing fields are written only when the user actually
// ticked the box. Leaving it alone must not overwrite an earlier opt-in
// (or an earlier refusal) with a record they never made.
//
// No wording (box hidden): no marketing fields at all.
//
// Timestamps here are only a hint; the profile function and the database
// trigger in migration 022 replace them with server time.
export function buildConsentRecord({ marketingOptIn, reprompt = false, wording = MARKETING_CONSENT_WORDING, now = new Date() }) {
  const at = now.toISOString();
  const record = {
    terms_version: TERMS_VERSION,
    privacy_version: PRIVACY_VERSION,
    terms_accepted_at: at,
    terms_agreed_at: at,
    age_attested_at: at,
  };
  if (wording && (!reprompt || marketingOptIn === true)) {
    Object.assign(record, {
      marketing_consent: marketingOptIn === true,
      marketing_consent_at: at,
      marketing_consent_wording: wording,
      marketing_consent_source: reprompt ? "reprompt" : "signup",
      email_marketing_ok: marketingOptIn === true,
    });
  }
  return record;
}
