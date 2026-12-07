/*
  emailAccess.js: decides what the tutorial says about emailing invoices.

  Emailing is a Pro feature. A user can have it four ways:
    - "plan":  they pay for Pro or Voice AI
    - "trial": they are inside the free 14-day Pro trial
    - "grant": they earned free Pro time through a referral
    - none:    free plan, so the tutorial offers the trial instead

  The trial fields (pro_trial_started_at and a days-left count) are new and
  may be missing on older profiles or before the backend ships them, so every
  read here is optional. When a field is missing we fall back to the tier the
  profile endpoint already returns, which has grants folded in.
*/

export const TRIAL_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;

const PAID = new Set(["pro", "voice"]);

function toTime(value) {
  if (!value) return null;
  const t = new Date(value).getTime();
  return Number.isFinite(t) ? t : null;
}

// Days left in the trial, or null if the profile says nothing about a trial.
// An explicit count from the server wins over our own date math.
export function trialDaysLeft(profile, now = Date.now()) {
  const explicit = profile?.trial_days_left ?? profile?.pro_trial_days_left;
  if (typeof explicit === "number" && Number.isFinite(explicit)) {
    return Math.max(0, Math.ceil(explicit));
  }
  const started = toTime(profile?.pro_trial_started_at);
  if (started === null) return null;
  return Math.max(0, Math.ceil((started + TRIAL_DAYS * DAY_MS - now) / DAY_MS));
}

export function getEmailAccess(profile, now = Date.now()) {
  // stripe_tier is the real paid tier. tier can be lifted to "pro" by a
  // referral grant (and maybe a trial), so check the paid tier first.
  const paidTier = profile?.stripe_tier ?? null;
  if (PAID.has(paidTier)) return { included: true, reason: "plan" };

  const daysLeft = trialDaysLeft(profile, now);
  if (daysLeft !== null && daysLeft > 0) {
    return { included: true, reason: "trial", daysLeft };
  }

  const grantUntil = toTime(profile?.pro_grant_until);
  if (grantUntil !== null && grantUntil > now) return { included: true, reason: "grant" };

  // Older profiles have no stripe_tier, so tier is the only signal we have.
  if (PAID.has(profile?.tier)) return { included: true, reason: "plan" };

  // A trial that has already run out cannot be offered again. The server says
  // directly whether the trial can still start (trial_available), and that
  // wins: its trial_days_left is 0 both before a trial and after one, so the
  // count alone can't tell "never started" from "used up". Profiles without
  // the flag fall back to "some trial date or count exists".
  const trialUsed = typeof profile?.trial_available === "boolean"
    ? !profile.trial_available
    : daysLeft !== null;
  return { included: false, reason: null, trialUsed };
}
