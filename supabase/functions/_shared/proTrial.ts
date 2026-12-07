// Pro trials, as the server works them out.
//
// Two kinds of trial exist:
//
//   1. The card trial (migration 026), the only one offered now: Pro's
//      first month free. A Free account that has never had a trial or a
//      Stripe subscription can start Pro through Stripe Checkout with a card,
//      free for CARD_TRIAL_DAYS (30) days. Stripe charges the card when the
//      trial ends unless the person cancels first.
//      While it runs the subscription is "trialing", which the webhook treats
//      as Pro, so tier reads "pro" like any other subscriber.
//
//   2. The old no-card trial (migration 024): 14 days of pro_grant_until,
//      started by public.start_pro_trial(). No longer offered (026 revokes
//      EXECUTE on that function from app users), but trials already running
//      keep going until their pro_grant_until passes, so the days-left and
//      "trial ended" fields below still report them.
//
// Every function here is pure, with no remote imports, so the frontend test
// suite can run them directly.

import { hasPaidFeatures } from "./entitlements.ts";

// The card trial's exact length, sent to Stripe as trial_period_days. Must
// match CARD_TRIAL_DAYS in frontend/src/lib/constants.js, which every screen
// reads (a test checks).
export const CARD_TRIAL_DAYS = 30;
// The old no-card trial's length, the interval in migration 024. Only used
// to report trials already running.
export const NO_CARD_TRIAL_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface TrialProfile {
  tier?: string | null;
  stripe_subscription_id?: string | null;
  stripe_customer_id?: string | null;
  pro_trial_started_at?: string | null;
  pro_grant_until?: string | null;
}

// ── Card trial (migration 026) ──────────────────────────────────────────────

// Who may start the card trial at checkout: a Free account (the real Stripe
// tier, before any grant overlay) that has never had a trial and has never
// had a Stripe subscription.
//
//   pro_trial_started_at  set by the old no-card trial (024) and by the
//                         webhook when a card trial starts, so it is the
//                         "one trial per account" record.
//   stripe_customer_id    set by the webhook when any checkout completes and
//                         never cleared, unlike stripe_subscription_id
//                         (cleared when a subscription ends). So it is how we
//                         know someone has had a subscription before.
//
// stripe-checkout and the profile function (trial_available) both call this,
// so the consent screen and the checkout always agree on whether a trial
// applies. Takes the row from select("*"): no pro_trial_started_at key at all
// means migration 024 has not run, and without that column the trial could
// not be recorded, so nobody is eligible.
export function isCardTrialEligible(profile: TrialProfile | null | undefined): boolean {
  if (!profile) return false;
  if (!("pro_trial_started_at" in profile)) return false;
  return profile.tier === "free"
    && !profile.stripe_subscription_id
    && !profile.stripe_customer_id
    && !profile.pro_trial_started_at;
}

// Whether to offer the card trial right now: eligible, and not already on a
// free grant (an old no-card trial or a referral month). Offering "your first
// month free" to someone who already has Pro free would read as a mistake.
// The profile function (trial_available) and stripe-checkout both use this,
// so the consent screen and the checkout always agree.
export function cardTrialOffered(profile: TrialProfile | null | undefined, now = Date.now()): boolean {
  return isCardTrialEligible(profile) && !hasPaidFeatures(profile, now);
}

// The trial part of a Stripe Checkout Session, merged into the other params.
// Eligible checkouts get CARD_TRIAL_DAYS free days; a card is always collected
// (payment_method_collection), and if the card is somehow missing when the
// trial ends, Stripe cancels instead of leaving an unpaid subscription.
// Ineligible checkouts are normal subscriptions, returned unchanged.
// subscription_data is merged, not replaced, because the Community discount
// puts its metadata there too.
export function withCardTrial<T extends Record<string, unknown>>(params: T, eligible: boolean): T {
  if (!eligible) return params;
  const existing = (params.subscription_data ?? {}) as Record<string, unknown>;
  return {
    ...params,
    payment_method_collection: "always",
    subscription_data: {
      ...existing,
      trial_period_days: CARD_TRIAL_DAYS,
      trial_settings: { end_behavior: { missing_payment_method: "cancel" } },
    },
  };
}

// The checkout request says which consent screen the person saw: trial true
// means "CAD $0.00 today, first charge in 30 days". If that no longer matches
// what checkout would do (the trial was used in another tab, say), checkout
// refuses rather than charge on terms the person did not agree to. Older app
// versions send nothing, which is accepted.
export function trialConsentMismatch(requested: unknown, eligible: boolean): boolean {
  return typeof requested === "boolean" && requested !== eligible;
}

// The parts of a Stripe subscription the trial bookkeeping reads.
export interface SubscriptionTrialInfo {
  status?: string | null;
  trial_start?: number | null; // unix seconds
  trial_end?: number | null;   // unix seconds
  cancel_at_period_end?: boolean | null;
}

const fromUnix = (s: number | null | undefined): string | null =>
  typeof s === "number" && Number.isFinite(s) && s > 0 ? new Date(s * 1000).toISOString() : null;

// What the webhook writes to the profile for a subscription it has just seen.
//
//   pro_trial_started_at: when the subscription had a trial, the moment it
//     began. The webhook only writes it where the column is still null, so
//     the first trial on record is kept. null here means "leave it alone".
//   stripe_trial_ends_at: when the first charge will happen, but only while
//     one is actually coming: the subscription is trialing and not set to
//     cancel. Converted, cancelled or unpaid subscriptions get null, which
//     also stops the 7-day reminder from going out.
export function trialColumnsFromSubscription(sub: SubscriptionTrialInfo | null | undefined): {
  pro_trial_started_at: string | null;
  stripe_trial_ends_at: string | null;
} {
  const trialing = sub?.status === "trialing" && !sub?.cancel_at_period_end;
  return {
    pro_trial_started_at: fromUnix(sub?.trial_start),
    stripe_trial_ends_at: trialing ? fromUnix(sub?.trial_end) : null,
  };
}

// ── Card trial reminder (send-reminders) ────────────────────────────────────

// The reminder before the first charge goes out on the first daily run that
// finds the charge 7 days away or less. The job runs once a day, so it lands
// 6 to 7 days before the charge. If a run fails, a later one still sends it
// while the trial is running.
export const CARD_TRIAL_REMINDER_DAYS = 7;

export interface CardTrialReminderProfile {
  tier?: string | null;
  stripe_subscription_id?: string | null;
  stripe_trial_ends_at?: string | null;
}

// The latest trial end the daily job needs to load, for its SQL filter.
export function cardTrialReminderWindowEnd(now: Date): Date {
  return new Date(now.getTime() + CARD_TRIAL_REMINDER_DAYS * DAY_MS);
}

// True when this account should get the one reminder before its first
// charge. alreadyNotified comes from stripe_trial_notices (migration 026),
// which makes it one per account. Fails closed on anything missing.
export function isCardTrialReminderDue(
  profile: CardTrialReminderProfile | null | undefined,
  alreadyNotified: boolean,
  now: Date,
): boolean {
  if (!profile || alreadyNotified) return false;
  // Only a subscriber can be charged, and the webhook keeps tier "pro" (or
  // "voice") while the subscription is trialing.
  if (!profile.stripe_subscription_id) return false;
  if ((profile.tier ?? "free") === "free") return false;
  if (!profile.stripe_trial_ends_at) return false;

  const endsAt = new Date(profile.stripe_trial_ends_at).getTime();
  if (isNaN(endsAt)) return false;
  const nowMs = now.getTime();
  return endsAt > nowMs && endsAt <= cardTrialReminderWindowEnd(now).getTime();
}

// ── Old no-card trial (migration 024) ───────────────────────────────────────

// Mirrors the eligibility check inside start_pro_trial(): free tier, no
// Stripe subscription on file, trial never used. That function is no longer
// called by the app (026 revokes it from app users); this stays as the
// record of what it accepted.
export function isTrialEligible(profile: TrialProfile | null | undefined): boolean {
  if (!profile) return false;
  if (!("pro_trial_started_at" in profile)) return false;
  return profile.tier === "free" && !profile.stripe_subscription_id && !profile.pro_trial_started_at;
}

// Whole days of Pro left on a running no-card trial, rounded up so the last
// afternoon still reads "1 day left". 0 when there is no running trial.
//
// Counts to pro_grant_until, because that is the moment Pro features
// actually lock. It only reports while the 14-day trial window is open: if
// a referral reward keeps Pro going after that, it isn't called a trial.
// A card trial has tier "pro", so it never shows here: Billing shows its end
// date from Stripe instead.
export function trialDaysLeft(profile: TrialProfile | null | undefined, now = Date.now()): number {
  if (!profile?.pro_trial_started_at || profile.tier !== "free") return 0;
  const startedAt = Date.parse(profile.pro_trial_started_at);
  const grantEnds = Date.parse(profile.pro_grant_until ?? "");
  if (Number.isNaN(startedAt) || Number.isNaN(grantEnds)) return 0;
  if (now >= startedAt + NO_CARD_TRIAL_DAYS * DAY_MS || now >= grantEnds) return 0;
  return Math.ceil((grantEnds - now) / DAY_MS);
}

// The trial fields every profile response carries. Takes the raw row (real
// Stripe tier, before the profile function's grant overlay).
//   trial_available    : this account can start the card trial at checkout.
//                        Exactly cardTrialOffered, the rule stripe-checkout
//                        applies, so "Get your first month free" and the
//                        "CAD $0.00 today" consent screen only show when
//                        checkout will really add the trial.
//   trial_days_left    : whole days left on an old no-card trial, always an
//                        integer (0 when none is running).
//   pro_trial_ended    : a trial ran out (or was cancelled) and they're back
//                        on Free, so the app can say so instead of features
//                        vanishing without explanation.
export function trialFields(profile: TrialProfile | null | undefined, now = Date.now()) {
  const onFreeWithoutPro = profile?.tier === "free" && !hasPaidFeatures(profile, now);
  return {
    trial_available: cardTrialOffered(profile, now),
    trial_days_left: trialDaysLeft(profile, now),
    pro_trial_ended: !!profile?.pro_trial_started_at && onFreeWithoutPro,
  };
}
