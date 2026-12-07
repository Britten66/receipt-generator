/*
  UpgradeThanksModal.jsx: shown once after a successful Pro checkout.

  Triggered in App.jsx by the ?upgraded=true URL param polling loop: once the
  webhook confirms the tier change in the DB, the modal flag is set in localStorage
  (key: upgrade_thanks_shown_{userId}) so it only shows once per user.

  The last step of the upgrade walkthrough: it confirms what happened, when
  the free month ends (from profile.stripe_trial_ends_at, set by the webhook),
  and the three things worth trying first.

  Props:
    profile : the signed-in profile (for the free month's end date)
    onClose : called when the user clicks "Go to my invoices" or the backdrop
*/

import { useState } from "react";
import { useDialog } from "../../lib/useDialog";
import { formatBillingDate } from "../../lib/constants";

export default function UpgradeThanksModal({ profile, onClose }) {
  const { dialogProps, titleId } = useDialog(onClose);
  const trialEnds = profile?.stripe_trial_ends_at ? new Date(profile.stripe_trial_ends_at) : null;
  const [openedAt] = useState(() => Date.now()); // read once, not on every render
  const inTrial = !!trialEnds && trialEnds.getTime() > openedAt;

  return (
    <div className="modal-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" {...dialogProps} style={{ maxWidth: 400 }}>

        <div className="modal-header">
          <span className="modal-title" id={titleId}>You're on Pro</span>
          <button className="btn btn-ghost" style={{ padding: "4px 10px" }} onClick={onClose} aria-label="Close">✕</button>
        </div>

        <div className="modal-body" style={{ display: "flex", flexDirection: "column", gap: 12 }}>

          <ol className="upgrade-steps" aria-label="Upgrade steps">
            <li className="upgrade-step is-done"><span aria-hidden="true">1</span>Plan</li>
            <li className="upgrade-step is-done"><span aria-hidden="true">2</span>Confirm</li>
            <li className="upgrade-step is-done"><span aria-hidden="true">3</span>Pay securely</li>
            <li className="upgrade-step is-current" aria-current="step"><span aria-hidden="true">4</span>Back to your invoices</li>
          </ol>

          <div style={{ fontSize: 14, color: "var(--text)", lineHeight: 1.6 }}>
            {inTrial
              ? <>Your free month runs until <strong>{formatBillingDate(trialEnds)}</strong>. We'll email you 7 days before your first charge, and you can cancel anytime in Billing.</>
              : <>All Pro features are on. Your invoices are exactly where they were.</>}
          </div>

          <div>
            <div className="upgrade-next-head">Try these first</div>
            <ul className="upgrade-assure">
              <li>Open an invoice and choose <strong>Send to client</strong>: it goes out by email with your logo.</li>
              <li>Turn on <strong>automatic reminders</strong> in Profile, so late clients get a polite nudge.</li>
              <li>Open <strong>Insights</strong> to see who owes you and who pays on time.</li>
            </ul>
          </div>

          <div style={{ fontSize: 12, color: "var(--text-dim)", lineHeight: 1.6, borderTop: "1px solid var(--border)", paddingTop: 10 }}>
            Questions or something not working? Email{" "}
            <a href="mailto:support@invoiceprepper.com" style={{ color: "var(--accent)" }}>support@invoiceprepper.com</a>
          </div>

        </div>

        <div className="modal-footer">
          <button className="btn btn-primary" onClick={onClose}>Go to my invoices</button>
        </div>

      </div>
    </div>
  );
}
