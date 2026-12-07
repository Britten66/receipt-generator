/*
  ConsentReprompt.jsx

  Shows the consent screen again to users who accepted an older version of
  the Terms or Privacy Policy, including everyone who signed up before
  versions were recorded. They also confirm the 18+ business-use line,
  which older signups were never asked.

  First-time consent stays in App (it shows ConsentModal while
  terms_agreed_at is empty). This only handles accounts that already have
  an acceptance on file, so the two never show at once. Mounted from
  main.jsx inside AuthProvider so App.jsx did not need to change.

  Marketing choices are left alone here; see ConsentModal.
*/

import { useEffect, useState } from "react";
import { useAuth } from "../auth/AuthContext.jsx";
import ConsentModal from "../auth/ConsentModal.jsx";
import LegalModal from "../profile/LegalModal.jsx";
import { LEGAL_CONSENT_SAVED_EVENT } from "../../api/consent.js";
import { isReprompt, needsLegalConsent } from "./legalVersions.js";

export default function ConsentReprompt() {
  const { session, profile, setProfile, profileLoading } = useAuth();
  const [legal, setLegal] = useState(null);

  // Merge any saved consent (from this screen or App's first-consent one)
  // into the shared profile, so neither screen reappears after a save.
  useEffect(() => {
    function onSaved(e) {
      const record = e.detail || {};
      setProfile((p) => (p ? { ...p, ...record } : p));
    }
    window.addEventListener(LEGAL_CONSENT_SAVED_EVENT, onSaved);
    return () => window.removeEventListener(LEGAL_CONSENT_SAVED_EVENT, onSaved);
  }, [setProfile]);

  if (!session || profileLoading || !profile) return null;
  // Before migration 022 runs the version columns do not exist, a saved
  // version could not stick, and this would ask again on every load.
  if (!("terms_version" in profile)) return null;
  if (!isReprompt(profile) || !needsLegalConsent(profile)) return null;

  return (
    <>
      <ConsentModal profile={profile} onAccept={() => {}} onOpenLegal={setLegal} />
      {legal && <LegalModal type={legal} onClose={() => setLegal(null)} />}
    </>
  );
}
