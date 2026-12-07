// Who gets paid features (email sending today). Shared so every edge function
// answers "is this user Pro?" the same way the profile function does when it
// overlays tier for the frontend.
//
// Paid access = a paying tier (pro or voice) OR an active temporary Pro grant
// (referral reward, migration 012, or the 14-day trial, migration 024, which
// extends the same pro_grant_until column). legacy_unlimited_invoices is NOT paid
// access: it only exempts grandfathered users from the free invoice cap (018).

export interface EntitlementProfile {
  tier?: string | null;
  pro_grant_until?: string | null;
}

export function hasPaidFeatures(profile: EntitlementProfile | null | undefined, now = Date.now()): boolean {
  if (!profile) return false;
  const tier = profile.tier ?? "free";
  if (tier === "pro" || tier === "voice") return true;
  return !!profile.pro_grant_until && new Date(profile.pro_grant_until).getTime() > now;
}
