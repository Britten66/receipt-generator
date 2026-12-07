/*
  TrialOffer.jsx: the one-time "First month free" offer.

  Shown in BillingModal's free view, only when the profile function reports
  trial_available: the account can start the card trial (migration 026), Pro
  free for CARD_TRIAL_DAYS (30) days. A card is required and Stripe charges
  it when the free period ends, unless the person cancels in Billing first.
  The button does not start anything by itself: it opens the plans (monthly or yearly, Community discount) and then
  the consent screen, the same path as every other way to Stripe.

  (It used to start a no-card trial straight away through start_pro_trial().
  That trial is no longer given.)

  Presentational: the parent passes onStartTrial (App's openTrialFlow), so
  this component can be tested without network mocks.

  Props:
    source      : where the offer was shown, sent with the "trial cta clicked" event
    onStartTrial: (source) => void | Promise. A rejection shows next to the button.
*/

import { useState } from "react";
import { CARD_TRIAL_DAYS } from "../../lib/constants";

export default function TrialOffer({ source, onStartTrial }) {
  const [starting, setStarting] = useState(false);
  const [error, setError]       = useState(null);

  async function handleStart() {
    setError(null);
    setStarting(true);
    try {
      await onStartTrial(source);
    } catch (err) {
      setError(err?.message || "Couldn't open the plans. Please try again.");
    }
    setStarting(false);
  }

  return (
    <div className="trial-offer">
      <div className="trial-offer-text">
        <div className="trial-offer-title">First month of Pro free</div>
        <div className="trial-offer-copy">
          Card required. Cancel in Billing before day {CARD_TRIAL_DAYS} and you are not charged.
          Email invoices to clients, put your logo on them, and skip the monthly invoice limit.
        </div>
      </div>
      <button type="button" className="btn btn-primary trial-offer-btn" onClick={handleStart} disabled={starting}>
        Get your first month free
      </button>
      {error && <div role="alert" className="trial-offer-error">{error}</div>}
    </div>
  );
}
