/*
  UpgradeConfirmModal.jsx: pre-checkout consent modal.

  Every path to Stripe goes through this screen. The user must tick a box
  agreeing to the exact terms shown before "Continue to Payment" is enabled,
  so what they agree to is what Stripe will do.

  Two versions:
    - With the free first month (trial, from profile.trial_available, the same
      rule stripe-checkout uses): today's charge (USD $0.00 or CAD $0.00), that Pro is
      free for CARD_TRIAL_DAYS (30) days and then the price until cancelled,
      the exact date and amount of the first charge, that it renews
      automatically, and that cancelling in Billing before that date means no
      charge. The checkbox repeats the free period and the automatic renewal.
      The app sends trial: true with the checkout, and stripe-checkout refuses
      if it would not add the trial after all.
    - Without a trial: the charge today and how it renews.

  Props:
    targetTier   : "pro". Voice AI is no longer sold, so the screen always
                   quotes Pro; the prop stays for older callers.
    interval     : "month" (default) | "year": the billing period chosen in PlansModal.
                   The price, the charge wording and the checkbox all follow it.
    communityGroup: a COMMUNITY_GROUPS id when the Community discount was claimed in
                   PlansModal, else null. The charge shown is then the discounted one.
    currency     : "USD" | "CAD": the billing currency chosen in PlansModal. Every
                   amount here names it, and checkout charges in it.
    trial        : true when checkout will add the free first month
    now          : the current time (tests pass a fixed one); decides the charge date
    agreed       : boolean: whether the checkbox is checked
    onAgreeChange: called with the checkbox event when user toggles the checkbox
    onClose      : called when user dismisses without confirming
    onConfirm    : called when user clicks "Continue to Payment" (checkbox must be checked)
    onOpenLegal  : called with "terms" | "privacy" when user clicks those inline links
*/

import {
  PLAN_PRICES_CENTS, COMMUNITY_PRICES_CENTS, COMMUNITY_DISCOUNT_PERCENT, CARD_TRIAL_DAYS,
  formatCad, trialChargeDate, formatBillingDate,
} from "../../lib/constants";
import { useDialog } from "../../lib/useDialog";
import { normalizeBillingCurrency } from "../../lib/billingCurrency";

const linkStyle = { background: "none", border: "none", padding: 0, color: "var(--accent)", cursor: "pointer", fontSize: 12, textDecoration: "underline" };

// eslint-disable-next-line no-unused-vars
export default function UpgradeConfirmModal({ targetTier, interval = "month", currency = "CAD", communityGroup = null, trial = false, now, agreed, onAgreeChange, onClose, onConfirm, onOpenLegal }) {
  const { dialogProps, titleId } = useDialog(onClose);
  const cur      = normalizeBillingCurrency(currency);
  const yearly   = interval === "year";
  const intKey   = yearly ? "year" : "month";
  const regular  = formatCad(PLAN_PRICES_CENTS.pro[intKey], { forceCents: true });
  // With the Community discount, Stripe's 30%-off-forever coupon makes every
  // charge the discounted amount, so that is the price the person agrees to.
  const price    = communityGroup
    ? formatCad(COMMUNITY_PRICES_CENTS.pro[intKey], { forceCents: true })
    : regular;
  const period   = yearly ? "year" : "month";
  const withTrial = !!trial;
  const chargeDate = formatBillingDate(trialChargeDate(now ?? new Date()));

  return (
    <div className="modal-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal upgrade-confirm-modal" {...dialogProps} style={{ maxWidth: 380 }}>

        <div className="modal-header">
          <span className="modal-title" id={titleId}>{withTrial ? "Your first month of Pro is free" : "Upgrade to Pro"}</span>
          <button className="btn btn-ghost" style={{ padding: "4px 10px" }} onClick={onClose} aria-label="Close">✕</button>
        </div>

        <div className="modal-body upgrade-confirm-body" style={{ display: "flex", flexDirection: "column", gap: 12 }}>

          {/* Where they are in the four steps, so paying never feels like a leap. */}
          <ol className="upgrade-steps" aria-label="Upgrade steps">
            <li className="upgrade-step is-done"><span aria-hidden="true">1</span>Plan</li>
            <li className="upgrade-step is-current" aria-current="step"><span aria-hidden="true">2</span>Confirm</li>
            <li className="upgrade-step"><span aria-hidden="true">3</span>Pay securely</li>
            <li className="upgrade-step"><span aria-hidden="true">4</span>Back to your invoices</li>
          </ol>

          {withTrial ? (
            <>
              <div style={{ fontSize: 13, fontWeight: 600, color: "var(--text)" }}>
                Today: {cur} $0.00
              </div>
              <div style={{ fontSize: 12, color: "var(--text)", lineHeight: 1.6 }}>
                Pro is free for {CARD_TRIAL_DAYS} days, then {cur} {price} a {period} until you cancel.
                Your first charge is {cur} {price} on {chargeDate}.
              </div>
            </>
          ) : (
            <div style={{ fontSize: 13, fontWeight: 600, color: "var(--text)" }}>
              Pro: {cur} {price} / {period}
            </div>
          )}

          {communityGroup && (
            <div style={{ fontSize: 12, color: "var(--text-dim)", lineHeight: 1.6 }}>
              Community discount: {COMMUNITY_DISCOUNT_PERCENT}% off the regular {cur} {regular} / {period}, for as long as
              you stay subscribed. InvoicePrepper may ask for proof that you qualify and can remove the discount if you don't.
            </div>
          )}

          {withTrial ? (
            <div style={{ fontSize: 12, color: "var(--text-dim)", lineHeight: 1.6 }}>
              Your subscription renews automatically every {period} until cancelled. Cancel anytime in Billing
              before {chargeDate} and you will not be charged. A card is needed to start. After the first charge,
              cancelling takes effect at the end of the billing period. No partial refunds.
            </div>
          ) : (
            <div style={{ fontSize: 12, color: "var(--text-dim)", lineHeight: 1.6 }}>
              You will be charged {cur} {price} each {period}. Your subscription renews automatically until
              cancelled. Cancellation takes effect at the end of the current billing period. No partial refunds.
            </div>
          )}

          {/* Peace of mind: every line here is true and checked (see the
              comments in send-reminders and stripe-checkout). */}
          <ul className="upgrade-assure">
            <li>Your invoices and clients stay exactly where they are.</li>
            <li>You pay on Stripe's secure page: card, or Apple Pay and Google Pay where your device has them. We never see your card number.</li>
            {withTrial
              ? <li>We email you 7 days before your first charge. Cancel anytime in Billing.</li>
              : <li>Cancel anytime in Billing. No cancellation fees.</li>}
          </ul>

          <label style={{ display: "flex", gap: 10, alignItems: "flex-start", cursor: "pointer", fontSize: 12, color: "var(--text-dim)", lineHeight: 1.5 }}>
            <input
              type="checkbox"
              checked={agreed}
              onChange={onAgreeChange}
              style={{ marginTop: 2, flexShrink: 0 }}
            />
            <span>
              {withTrial
                ? <>I understand Pro is free for {CARD_TRIAL_DAYS} days, then a recurring {yearly ? "yearly" : "monthly"} subscription at {cur} {price} that renews automatically until I cancel, and I agree to the{" "}</>
                : <>I understand this is a recurring {yearly ? "yearly" : "monthly"} subscription and I agree to the{" "}</>}
              <button type="button" onClick={() => onOpenLegal("terms")} style={linkStyle}>
                Terms of Service
              </button>
              {" "}and{" "}
              <button type="button" onClick={() => onOpenLegal("privacy")} style={linkStyle}>
                Privacy Policy
              </button>.
            </span>
          </label>

          {!agreed && (
            <div style={{ fontSize: 12, color: "var(--text-muted)" }}>You must check the box above to continue.</div>
          )}

        </div>

        <div className="modal-footer">
          <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={!agreed} onClick={onConfirm}>
            Continue to secure payment
          </button>
        </div>

      </div>
    </div>
  );
}
