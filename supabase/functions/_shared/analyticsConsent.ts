// Analytics consent check for server-side PostHog. Kept apart from
// posthog.ts (which imports posthog-node from esm.sh) so it has no remote
// imports and the frontend tests can run it directly.
//
// deno-lint-ignore-file no-explicit-any

// profiles.analytics_consent comes from migration 022 (default false). Only
// an explicit true counts. A missing column (022 not run yet), NULL, or a
// missing profile all mean no consent, and so no event.
export function hasAnalyticsConsentFlag(profile: Record<string, unknown> | null | undefined): boolean {
  return profile?.analytics_consent === true;
}

// One cheap lookup. select("*") rather than naming the column so it doesn't
// error on a database where 022 hasn't run; it just finds no consent.
// Any error also means no consent: we'd rather lose an event than send one
// we weren't allowed to.
export async function lookupAnalyticsConsent(db: any, userId: string): Promise<boolean> {
  if (!userId) return false;
  try {
    const { data, error } = await db.from("profiles").select("*").eq("user_id", userId).maybeSingle();
    if (error) return false;
    return hasAnalyticsConsentFlag(data);
  } catch {
    return false;
  }
}
