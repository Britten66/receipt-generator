// The Pro choice from the landing page has to outlive a page load: "Continue
// with Google" leaves the site and comes back, and an email sign-up finishes
// from the link in the confirmation email. Kept for a day, then dropped.
// AuthContext holds it in state and saves it here.
export const PLAN_INTENT_KEY = "pending_plan_intent";
const PLAN_INTENT_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export function readPlanIntent(now = Date.now()) {
  try {
    const saved = JSON.parse(localStorage.getItem(PLAN_INTENT_KEY) || "null");
    if (saved?.plan === "pro" && now - saved.at >= 0 && now - saved.at < PLAN_INTENT_MAX_AGE_MS) return "pro";
    localStorage.removeItem(PLAN_INTENT_KEY);
  } catch {
    // Unreadable or storage blocked: no saved choice.
  }
  return "";
}

// "pro" saves the choice with the time; anything else clears it.
export function savePlanIntent(plan) {
  try {
    if (plan === "pro") localStorage.setItem(PLAN_INTENT_KEY, JSON.stringify({ plan, at: Date.now() }));
    else localStorage.removeItem(PLAN_INTENT_KEY);
  } catch {
    // Storage blocked: the choice still holds for this page.
  }
}
