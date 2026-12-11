/*
  PlansModal.jsx: "Choose your plan" modal shown before Stripe checkout.

  Two plans: Free and Pro. Voice AI is no longer sold on its own; speaking a
  job so AI fills in the invoice is part of Pro. Clicking the Pro button calls
  onSelectPro, which opens the consent modal (UpgradeConfirmModal) before
  anything goes to Stripe.

  When the account can still start the card trial, Pro's first month free
  (profile.trial_available, the same rule stripe-checkout uses), the Pro
  button reads "Get your first month free", and the consent screen that
  follows shows $0.00 today. Otherwise it reads "Get Pro". Every locked Pro
  control opens this modal, so that is where a free user meets the trial.

  Community discount: ticking "I qualify for the Community discount" shows a
  group picker and a required "I confirm I qualify" box, and the Pro card
  switches to regular and discounted prices. The Pro button waits until both
  are filled in, so a half-finished claim never reaches checkout.

  Currency: Pro costs the same numbers in US and Canadian dollars, each its
  own Stripe price. The USD / CAD switch starts on the best guess for this
  person (lib/billingCurrency.js), every price line names the currency, and
  the choice goes on to the consent screen and checkout.

  Props:
    profile      : user profile object; decides the Pro button and whether the
                   person already pays
    currency     : "USD" | "CAD": the billing currency to start on
    darkMode     : boolean; drives the BorderGlow accent colours
    onClose      : called when user dismisses without selecting
    onSelectPro  : called with ("month" | "year", communityGroup | null, "USD" | "CAD")
*/

import { useEffect, useId, useRef, useState } from "react";
import posthog from "posthog-js";
import BorderGlow from "../../layout/BorderGlow";
import { useDialog } from "../../lib/useDialog";
import {
  PLAN_PRICES_CENTS, COMMUNITY_PRICES_CENTS, COMMUNITY_DISCOUNT_PERCENT, COMMUNITY_GROUPS,
  CARD_TRIAL_DAYS, formatCad, yearlySavingCents,
} from "../../lib/constants";
import { BILLING_CURRENCIES, normalizeBillingCurrency } from "../../lib/billingCurrency";
import { FREE_FEATURES, PRO_FEATURES } from "../../lib/planFeatures";

// Price line under the Pro card. Every number comes from the price
// constants, and the yearly saving is the exact dollar difference, so the
// copy stays true.
function billingNote(billing, discounted, currency) {
  const billed = billing === "year" ? `Billed in ${currency} once a year.` : `Billed in ${currency}.`;
  if (discounted) return `${billed} Community discount: ${COMMUNITY_DISCOUNT_PERCENT}% off for as long as you stay subscribed.`;
  if (billing !== "year") return `Billed in ${currency}`;
  return `${billed} That's ${formatCad(yearlySavingCents("pro"))} less than 12 monthly payments.`;
}

// The Pro price. With the discount on, the regular price is struck through
// beside the discounted one; screen readers hear which is which.
function PlanPrice({ billing, discounted }) {
  const unit = billing === "year" ? "/yr" : "/mo";
  const regular = formatCad(PLAN_PRICES_CENTS.pro[billing]);
  if (!discounted) return <div className="plans-modal-price">{regular}<span>{unit}</span></div>;
  return (
    <div className="plans-modal-price">
      <s className="plans-modal-price-regular"><span className="sr-only">Regular price </span>{regular}</s>{" "}
      <span className="sr-only">Community discount price </span>{formatCad(COMMUNITY_PRICES_CENTS.pro[billing])}
      <span>{unit}</span>
    </div>
  );
}

// reason: optional { title, body } from upgradeReasons.js, when the plans
// opened because the person tried something Pro does. Shown above the cards.
export default function PlansModal({ profile, darkMode, currency, onClose, onSelectPro, reason = null }) {
  // profile.tier reads "pro" during a referral grant or an old no-card
  // trial (the profile function's overlay), but those accounts pay nothing,
  // so decide from what they actually pay for: stripe_tier.
  const paidTier = profile?.stripe_tier ?? profile?.tier ?? "free";
  const pays = paidTier === "pro" || paidTier === "voice";
  const trialAvailable = !!profile?.trial_available && !pays;
  const [billing, setBilling] = useState("month");
  const [payCurrency, setPayCurrency] = useState(() => normalizeBillingCurrency(currency));
  const [communityOn, setCommunityOn]               = useState(false);
  const [communityGroup, setCommunityGroup]         = useState("");
  const [communityConfirmed, setCommunityConfirmed] = useState(false);
  // A claim counts only with a group picked AND the confirmation ticked.
  // Until then the Pro button is disabled rather than quietly dropping the
  // discount the person asked for.
  const communityReady = communityOn && !!communityGroup && communityConfirmed;
  const communityIncomplete = communityOn && !communityReady;
  const selectedGroup = communityReady ? communityGroup : null;
  const groupSelectId = useId();
  const communityHintId = useId();
  const openedAt = useRef(Date.now());
  // Funnel step: the paywall is now on screen.
  useEffect(() => { posthog.capture("plans viewed", { tier: profile?.tier ?? "free", trial_available: trialAvailable }); }, []);

  function handleClose() {
    posthog.capture("plans modal closed", { time_open_ms: Date.now() - openedAt.current, tier: profile?.tier ?? "free" });
    onClose();
  }
  // Escape used to do nothing here. Route it through handleClose so the
  // "closed" analytics event still fires however the user leaves.
  const { dialogProps, titleId } = useDialog(handleClose);

  return (
    <div className="modal-backdrop" onClick={(e) => e.target === e.currentTarget && handleClose()}>
      <div className="modal plans-modal" {...dialogProps} style={{ maxWidth: 600 }}>

        <div className="modal-header">
          <span className="modal-title" id={titleId}>Choose your plan</span>
          <button className="btn btn-ghost" style={{ padding: "4px 10px" }} onClick={handleClose} aria-label="Close">✕</button>
        </div>

        <div
          className="modal-body plans-modal-body"
          style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16, padding: 20 }}
        >

          {/* Why the plans opened: names what the person just tried. */}
          {reason && (
            <div className="plans-modal-reason" style={{ gridColumn: "1 / -1" }}>
              <p className="plans-modal-reason-title">{reason.title}</p>
              {reason.body && <p className="plans-modal-reason-body">{reason.body}</p>}
            </div>
          )}

          {/* Monthly / yearly, and USD / CAD. Both choices are passed on to
              the consent screen and checkout. */}
          {!pays && (
            <div className="plans-toggles" style={{ gridColumn: "1 / -1" }}>
              <div className="plans-interval" role="group" aria-label="Billing period">
                {[["month", "Monthly"], ["year", "Yearly"]].map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    className={`plans-interval-btn${billing === value ? " plans-interval-btn-active" : ""}`}
                    aria-pressed={billing === value}
                    onClick={() => { setBilling(value); posthog.capture("billing period toggled", { interval: value }); }}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="plans-interval" role="group" aria-label="Currency">
                {BILLING_CURRENCIES.map((value) => (
                  <button
                    key={value}
                    type="button"
                    className={`plans-interval-btn${payCurrency === value ? " plans-interval-btn-active" : ""}`}
                    aria-pressed={payCurrency === value}
                    onClick={() => { setPayCurrency(value); posthog.capture("billing currency toggled", { currency: value }); }}
                  >
                    {value}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Community discount. Self-declared: the claim (group plus the
              server's confirmation time) goes into Stripe metadata, and the
              owner can ask for proof later. */}
          {!pays && (
            <div className="plans-community" style={{ gridColumn: "1 / -1" }}>
              <label className="plans-community-check">
                <input
                  type="checkbox"
                  checked={communityOn}
                  onChange={(e) => { setCommunityOn(e.target.checked); posthog.capture("community discount toggled", { on: e.target.checked }); }}
                />
                <span>I qualify for the Community discount</span>
              </label>
              <div className="plans-community-copy">
                {COMMUNITY_DISCOUNT_PERCENT}% off Pro, monthly or yearly, for as long as you stay subscribed.
              </div>
              {communityOn && (
                <div className="plans-community-details">
                  <label className="field-label" htmlFor={groupSelectId}>Your group</label>
                  <select
                    id={groupSelectId}
                    className="field"
                    value={communityGroup}
                    required
                    onChange={(e) => setCommunityGroup(e.target.value)}
                  >
                    <option value="">Choose your group</option>
                    {COMMUNITY_GROUPS.map((g) => <option key={g.id} value={g.id}>{g.label}</option>)}
                  </select>
                  <label className="plans-community-check">
                    <input
                      type="checkbox"
                      checked={communityConfirmed}
                      required
                      onChange={(e) => setCommunityConfirmed(e.target.checked)}
                    />
                    <span>I confirm I qualify. InvoicePrepper may ask for proof and can remove the discount if I don't.</span>
                  </label>
                  {communityIncomplete && (
                    <div id={communityHintId} className="plans-community-hint">
                      Choose your group and tick the confirmation to use the discount, or untick it to see regular prices.
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Free card: what every account has. No button, it is the default. */}
          <BorderGlow
            borderRadius={0}
            glowColor={darkMode ? "220 12 70" : "220 20 18"}
            glowIntensity={darkMode ? 0.9 : 2.2}
            glowRadius={darkMode ? 36 : 56}
            edgeSensitivity={8}
            coneSpread={30}
            fillOpacity={darkMode ? 0.15 : 0.5}
            colors={darkMode ? ["#b8bcc8", "#a4a8b4", "#9094a0"] : ["#555866", "#464a58", "#383c4a"]}
            backgroundColor="transparent"
            className="plans-modal-glow"
          >
            <div className="plans-modal-card">
              <div className="plans-modal-name">Free</div>
              <div className="plans-modal-price">{formatCad(0)}</div>
              <p style={{ fontSize: 12, color: "var(--text-muted)", margin: "0 0 8px" }}>No card needed</p>
              <p className="plans-modal-for">For a few invoices a month.</p>
              {/* Feature lists from lib/planFeatures.js, the same lists every page uses. */}
              <ul className="plans-modal-features">
                {FREE_FEATURES.map((f) => <li key={f}>{f}</li>)}
              </ul>
            </div>
          </BorderGlow>

          {/* Pro card */}
          <BorderGlow
            onMouseEnter={() => posthog.capture("plan card hovered", { plan: "pro" })}
            borderRadius={0}
            glowColor={darkMode ? "43 78 55" : "43 85 38"}
            glowIntensity={darkMode ? 1.0 : 2.2}
            glowRadius={darkMode ? 40 : 56}
            edgeSensitivity={5}
            coneSpread={35}
            fillOpacity={darkMode ? 0.2 : 0.5}
            colors={darkMode ? ["#E8B840", "#D4A030", "#C09020"] : ["#1a1814", "#252318", "#2e2c20"]}
            backgroundColor="transparent"
            className="plans-modal-glow"
          >
            <div className="plans-modal-card">
              <div className="plans-modal-name">Pro</div>
              {/* Someone already paying sees no list price: theirs may differ
                  (an older price, Voice AI, a discount), and Billing shows it. */}
              {!pays && <PlanPrice billing={billing} discounted={communityOn} />}
              <p style={{ fontSize: 12, color: "var(--text-muted)", margin: "0 0 8px" }}>
                {pays ? "You already have Pro features. Manage your plan in Billing." : billingNote(billing, communityOn, payCurrency)}
              </p>
              <p className="plans-modal-for">For people who invoice every week.</p>
              <ul className="plans-modal-features">
                <li className="plans-modal-includes">Everything in Free, plus:</li>
                {PRO_FEATURES.map((f) => <li key={f}>{f}</li>)}
              </ul>
              {trialAvailable && (
                <p style={{ fontSize: 12, color: "var(--text-muted)", margin: 0 }}>
                  First month free. Card required. Cancel in Billing before day {CARD_TRIAL_DAYS} and you are not charged.
                </p>
              )}
              {/* Already on Pro (or the old Voice AI plan, which includes it):
                  the note above says so, and Done gives a way out, instead
                  of two cards with nothing to press but the X. */}
              {pays && (
                <button className="plans-modal-btn" onClick={handleClose}>Done</button>
              )}
              {!pays && (
                <button
                  className="plans-modal-btn plans-modal-btn-pro"
                  onClick={() => onSelectPro(billing, selectedGroup, payCurrency)}
                  disabled={communityIncomplete}
                  aria-describedby={communityIncomplete ? communityHintId : undefined}
                >
                  {trialAvailable ? "Get your first month free" : "Get Pro"}
                </button>
              )}
            </div>
          </BorderGlow>

        </div>

      </div>
    </div>
  );
}
