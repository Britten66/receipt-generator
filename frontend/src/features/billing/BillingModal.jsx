import { useState, useEffect } from "react";
import { cancelSubscription, openBillingPortal, fetchSubscriptionStatus } from "../../api/billing";
import { FileText, Mail, Image, Bell, BarChart2, Link } from "lucide-react";
import { useDialog } from "../../lib/useDialog";
import { PLAN_PRICES_CENTS, COMMUNITY_PRICES_CENTS, COMMUNITY_DISCOUNT_PERCENT, formatCad } from "../../lib/constants";
import TrialOffer from "./TrialOffer";

export default function BillingModal({ profile, onClose, onUpgrade, onStartTrial }) {
  const { dialogProps, titleId } = useDialog(onClose);
  const [status,        setStatus]        = useState(null);  // null = loading
  const [statusErr,     setStatusErr]     = useState(null);
  const [cancelling,    setCancelling]    = useState(false);
  const [cancelledOn,   setCancelledOn]   = useState(null);
  const [portalLoading, setPortalLoading] = useState(false);
  const [actionErr,     setActionErr]     = useState(null);

  // Use stripe_tier here (not tier) because tier is now overlaid with referral grants.
  // Billing UI must reflect the actual paying state, not the granted state.
  const stripeTier = profile?.stripe_tier ?? profile?.tier ?? "free";
  const isPaid = stripeTier === "pro" || stripeTier === "voice";
  const tierLabel = stripeTier === "voice" ? "Voice AI" : stripeTier === "pro" ? "Pro" : "Free";
  // subscription-status reports the Stripe price's interval and any discount,
  // so this line shows what the person is actually charged: yearly or
  // monthly, Community price, or "before discount" for other codes. Until it
  // loads, the regular monthly price shows (what we always showed before).
  const yearly   = status?.interval === "year";
  const unit     = yearly ? "/ yr" : "/ mo";
  const intKey   = yearly ? "year" : "month";
  // When Stripe reports the price this subscription is actually on, use it:
  // someone who subscribed before a price change keeps their old price, and
  // the line must show that, not today's list price.
  // Voice AI is no longer sold, so it has no list price to fall back on:
  // until Stripe answers, a Voice AI subscriber sees the plan name alone.
  const chargedCents = Number.isInteger(status?.price_cents) ? status.price_cents : null;
  const currency = (status?.price_currency || "cad").toUpperCase();
  const listCents = stripeTier === "voice" ? null : PLAN_PRICES_CENTS.pro[intKey];
  const regularCents = chargedCents ?? listCents;
  // Stripe rounds a percentage discount to the nearest cent, and so does this.
  const communityCents = chargedCents != null
    ? chargedCents - Math.round((chargedCents * COMMUNITY_DISCOUNT_PERCENT) / 100)
    : stripeTier === "voice" ? null : COMMUNITY_PRICES_CENTS.pro[intKey];
  const chargeCents = status?.community_discount_group ? communityCents : regularCents;
  const tierPrice = chargeCents == null
    ? null
    : status?.community_discount_group
      ? `${currency} ${formatCad(chargeCents)} ${unit} (Community discount)`
      : `${currency} ${formatCad(chargeCents)} ${unit}${status?.has_discount ? " before discount" : ""}`;
  // The card trial (first month free): Stripe reports status "trialing" and the day it
  // ends. Then the first charge, at the price worked out above.
  const trialing = status?.status === "trialing";
  const afterTrial = chargeCents == null
    ? ""
    : ` Then ${currency} ${formatCad(chargeCents, { forceCents: true })} a ${yearly ? "year" : "month"}${status?.has_discount && !status?.community_discount_group ? " before discount" : ""}.`;
  // Free trial (migration 024). Billing shows what the user pays, so a trial
  // account is on the free view, labelled as a trial with its days left.
  const trialDaysLeft = profile?.trial_days_left ?? 0;
  const onTrial = trialDaysLeft > 0;
  const tierColor = stripeTier === "voice" ? "#4dd8e0" : "#6abf7b";
  // Grandfathered accounts (existed before the invoice cap shipped, see migration
  // 018) are permanently exempt - showing them "3 free invoices" here would be
  // flatly wrong and needlessly scary for people who actually have no limit.
  const isGrandfathered = !!profile?.legacy_unlimited_invoices;

  // Fetch live subscription state from Stripe on open
  useEffect(() => {
    if (!isPaid) { setStatus({ status: "free" }); return; }
    fetchSubscriptionStatus()
      .then(setStatus)
      .catch(err => setStatusErr(err.message));
  }, [isPaid]);

  async function handleCancel() {
    if (!window.confirm(trialing
      ? `Cancel your free trial?\n\nYou keep Pro until ${status?.trial_end || "the trial ends"} and you will not be charged. Then your account moves to Free.`
      : "Cancel your subscription?\n\nYou'll keep access until the end of your current billing period, then your account reverts to Free."
    )) return;
    setActionErr(null);
    setCancelling(true);
    try {
      const result = await cancelSubscription();
      setCancelledOn(result.cancel_at);
      // Optimistically update the local status so the UI reflects cancel_at_period_end
      setStatus(prev => prev ? { ...prev, cancel_at_period_end: true, cancel_at: result.cancel_at } : prev);
    } catch (err) {
      setActionErr(err.message || "Could not cancel. Please try again.");
    }
    setCancelling(false);
  }

  async function handlePortal() {
    setActionErr(null);
    setPortalLoading(true);
    try {
      await openBillingPortal();
    } catch (err) {
      setActionErr(err.message || "Could not open billing portal. Please try again.");
      setPortalLoading(false);
    }
  }

  // Determine what date line to show
  const isCancelling = cancelledOn || status?.cancel_at_period_end;
  const dateLabel    = isCancelling
    ? `Access ends ${cancelledOn || status?.cancel_at}`
    : trialing && status?.trial_end
      ? `Free trial, ends ${status.trial_end}.${afterTrial}`
      : status?.current_period_end
        ? `Next charge ${status.current_period_end}`
        : null;

  return (
    <>
      <div
        style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.45)", zIndex: 299 }}
        onClick={onClose}
      />
      <div className="modal" {...dialogProps} style={{ zIndex: 300, maxWidth: 380 }}>

        <div className="modal-header">
          <span className="modal-title" id={titleId}>Billing</span>
          <button className="btn btn-ghost" style={{ padding: "4px 10px" }} onClick={onClose} aria-label="Close">✕</button>
        </div>

        <div className="modal-body" style={{ display: "flex", flexDirection: "column", gap: 16 }}>

          {isPaid ? (
            <>
              {/* Plan row */}
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                <div>
                  <div style={{ fontSize: 13, fontWeight: 600, color: "var(--text)", lineHeight: 1.3 }}>
                    {tierPrice ? `${tierLabel} · ${tierPrice}` : tierLabel}
                  </div>
                  {status === null && !statusErr && (
                    <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 3 }}>Loading billing info...</div>
                  )}
                  {statusErr && (
                    <div role="alert" style={{ fontSize: 12, color: "var(--voided)", marginTop: 3 }}>{statusErr}</div>
                  )}
                  {dateLabel && (
                    <div style={{
                      fontSize: 12,
                      color: isCancelling ? "var(--voided)" : "var(--text-muted)",
                      marginTop: 3,
                    }}>
                      {dateLabel}
                    </div>
                  )}
                </div>
                <span style={{
                  fontSize: 12, fontWeight: 700, letterSpacing: "0.12em",
                  color: tierColor, border: `1px solid ${tierColor}`,
                  padding: "2px 8px", textTransform: "uppercase", whiteSpace: "nowrap",
                }}>
                  {tierLabel.toUpperCase()}
                </span>
              </div>

              {/* Cancelled notice or action buttons */}
              {isCancelling ? (
                <div style={{
                  fontSize: 12, color: "var(--text-muted)",
                  padding: "10px 12px", background: "var(--surface-2)",
                  border: "1px solid var(--border-light)",
                }}>
                  {trialing
                    ? `Trial cancelled. You will not be charged. ${dateLabel}.`
                    : `Subscription cancelled. ${dateLabel}.`}
                </div>
              ) : (
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <button
                    className="btn btn-ghost"
                    style={{ fontSize: 12, padding: "6px 12px" }}
                    onClick={handlePortal}
                    disabled={portalLoading}
                  >
                    {portalLoading ? "Opening..." : "Billing History"}
                  </button>
                  <button
                    className="btn btn-ghost"
                    style={{ fontSize: 12, padding: "6px 12px", color: "var(--voided)" }}
                    onClick={handleCancel}
                    disabled={cancelling || status === null}
                  >
                    {cancelling ? "Cancelling..." : trialing ? "Cancel trial" : "Cancel Subscription"}
                  </button>
                </div>
              )}

              {actionErr && (
                <div role="alert" style={{
                  fontSize: 12, color: "var(--voided)",
                  padding: "8px 10px", background: "var(--surface-2)",
                  border: "1px solid var(--border-light)",
                }}>
                  {actionErr}
                </div>
              )}
            </>
          ) : (
            /* Free plan */
            <>
              {/* Trial status: an old no-card trial still running, the card
                  trial on offer, or a trial that ended. Spelled out so Pro
                  features locking at the end reads as "your trial ended",
                  not as something breaking. */}
              {onTrial && (
                <div className="billing-trial-note">
                  <strong>Pro trial: {trialDaysLeft} {trialDaysLeft === 1 ? "day" : "days"} left.</strong>{" "}
                  No card on file, so nothing will be charged. After that you're on the Free plan below, and all your invoices stay.
                </div>
              )}
              {!onTrial && profile?.trial_available && onStartTrial && (
                <TrialOffer source="billing_modal" onStartTrial={onStartTrial} />
              )}
              {!onTrial && profile?.pro_trial_ended && (
                <div className="billing-trial-note">
                  Your free Pro trial has ended. You're on the Free plan, and all your invoices are still here.
                </div>
              )}

              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 4 }}>
                <div style={{ fontSize: 13, fontWeight: 600, color: "var(--text)" }}>Free plan</div>
                <span style={{ fontSize: 12, fontWeight: 700, letterSpacing: "0.12em", color: isGrandfathered ? "var(--accent)" : "var(--text-muted)", border: `1px solid ${isGrandfathered ? "var(--accent)" : "var(--border)"}`, padding: "2px 8px", textTransform: "uppercase" }}>{isGrandfathered ? "UNLIMITED" : "FREE"}</span>
              </div>

              {/* What's included on free */}
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {[
                  { icon: <FileText size={12} />, text: isGrandfathered ? "Unlimited invoices + PDF download" : "3 free invoices or quotes a month + PDF download" },
                  { icon: <BarChart2 size={12} />, text: "Track Draft, Sent, and Paid" },
                  { icon: <Link size={12} />, text: "Payment link + QR code on PDFs" },
                ].map(({ icon, text }) => (
                  <div key={text} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: "var(--text-dim)" }}>
                    <span style={{ color: "var(--text-muted)", flexShrink: 0 }}>{icon}</span>
                    {text}
                  </div>
                ))}
              </div>

              {/* What Pro adds */}
              <div style={{ borderTop: "1px solid var(--border-light)", paddingTop: 12, display: "flex", flexDirection: "column", gap: 6 }}>
                <div style={{ fontSize: 12, fontWeight: 700, letterSpacing: "0.12em", textTransform: "uppercase", color: "var(--text-muted)", marginBottom: 4 }}>Pro adds</div>
                {[
                  ...(isGrandfathered ? [] : [{ icon: <FileText size={12} />, text: "Unlimited invoices" }]),
                  { icon: <Mail size={12} />,  text: "Email invoices to clients" },
                  { icon: <Image size={12} />, text: "Logo on every PDF" },
                  { icon: <Bell size={12} />,  text: "Automatic reminders for late invoices" },
                ].map(({ icon, text }) => (
                  <div key={text} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: "var(--text-muted)" }}>
                    <span style={{ flexShrink: 0 }}>{icon}</span>
                    {text}
                  </div>
                ))}
              </div>

              {onUpgrade && (
                <button
                  className="btn"
                  style={{ fontSize: 12, padding: "8px 16px", alignSelf: "flex-start", marginTop: 4 }}
                  onClick={() => { onClose(); onUpgrade(); }}
                >
                  View Plans
                </button>
              )}
            </>
          )}

        </div>
      </div>
    </>
  );
}
