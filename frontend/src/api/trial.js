import posthog from "posthog-js";

/*
  Pro's first month free (a card trial, CARD_TRIAL_DAYS in lib/constants.js).

  The trial now starts at Stripe Checkout with a card (migration 026): the
  server decides who is eligible (profile.trial_available, the same rule
  stripe-checkout uses) and Stripe runs the trial. So the app has nothing to
  start here. The old no-card trial (start_pro_trial(), migration 024) is
  no longer called; 026 takes EXECUTE on it away from app users.

  What is left is the "trial started" analytics event, recorded in the
  browser once the post-checkout check sees the trial on the profile.
*/

// "trial started", tagged with where it began (today: "checkout").
// posthog-js stays opted out until the visitor accepts analytics in the
// cookie banner (features/consent/analytics.js), so without consent this
// sends nothing.
export function trackTrialStarted(source) {
  try { posthog.capture("trial started", { source }); } catch { /* analytics must never block the trial */ }
}
