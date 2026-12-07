import { supabase } from "../lib/supabase";
import { saveProfile } from "./profile";
import { buildConsentRecord } from "../features/consent/legalVersions";

// Fired after a consent record is saved, with the record as detail, so the
// re-prompt gate can update the shared profile without App wiring.
export const LEGAL_CONSENT_SAVED_EVENT = "legal-consent-saved";

// Saves the consent record (policy versions, age attestation, and the
// marketing choice with its exact wording when there is one to record).
// Throws if the server rejects it so the consent screen can stay open and
// say so, rather than letting someone into the app with nothing on file.
export async function saveLegalConsent({ marketingOptIn, reprompt = false, wording }) {
  const record = buildConsentRecord({ marketingOptIn, reprompt, ...(wording !== undefined ? { wording } : {}) });
  const res = await saveProfile(record);
  if (!res || res.error) throw new Error(res?.error || "Could not save consent");
  try {
    window.dispatchEvent(new CustomEvent(LEGAL_CONSENT_SAVED_EVENT, { detail: record }));
  } catch {
    // Nothing essential listens; the saved record is what matters.
  }
  return record;
}

const SYNC_KEY = "ip_cookie_consent_synced";

// Copies the browser's analytics choice onto the signed-in user's profile,
// so server-side analytics can follow the same yes or no. Runs after a
// banner decision and on sign-in.
//
// It only updates an existing profile row. The profile PUT is an upsert,
// and creating the row here could race the first profile load, which is
// what attaches a pending referral code to a brand-new account.
export async function syncAnalyticsConsent(choice) {
  if (!choice || typeof choice.analytics !== "boolean") return;
  try {
    const { data: { session } } = await supabase.auth.getSession();
    const userId = session?.user?.id;
    if (!userId) return;
    const marker = `${userId}:${choice.decided_at}:${choice.analytics}`;
    let synced = null;
    try { synced = localStorage.getItem(SYNC_KEY); } catch { /* storage blocked */ }
    if (synced === marker) return;

    const { data: row, error } = await supabase
      .from("profiles").select("analytics_consent").eq("user_id", userId).maybeSingle();
    if (error || !row) return;
    if (row.analytics_consent !== choice.analytics) {
      const res = await saveProfile({ analytics_consent: choice.analytics });
      if (!res || res.error) return;
    }
    try { localStorage.setItem(SYNC_KEY, marker); } catch { /* storage blocked */ }
  } catch {
    // Offline or not signed in: try again on the next decision or sign-in.
  }
}
