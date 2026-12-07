// Pro access as the app sees it. profile.tier is already grant-aware: the
// profile function reports "pro" during a trial or referral grant.
export function hasProAccess(profile) {
  return profile?.tier === "pro" || profile?.tier === "voice";
}
