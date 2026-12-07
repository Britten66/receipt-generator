import { useState, useEffect } from "react";
import { cancelSubscription, openBillingPortal, fetchSubscriptionStatus } from "../../api/billing";
import { FileText, Mail, Image, Mic, BarChart2, Link } from "lucide-react";
import { useDialog } from "../../lib/useDialog";

export default function BillingModal({ profile, onClose, onUpgrade }) {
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
  const tierPrice = stripeTier === "voice" ? "CAD $12 / mo" : "CAD $9 / mo";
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
    if (!window.confirm(
      "Cancel your subscription?\n\nYou'll keep access until the end of your current billing period, then your account reverts to Free."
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
                    {tierLabel} · {tierPrice}
                  </div>
                  {status === null && !statusErr && (
                    <div style={{ fontSize: 10, color: "var(--text-muted)", marginTop: 3 }}>Loading billing info...</div>
                  )}
                  {statusErr && (
                    <div role="alert" style={{ fontSize: 10, color: "var(--voided)", marginTop: 3 }}>{statusErr}</div>
                  )}
                  {dateLabel && (
                    <div style={{
                      fontSize: 10,
                      color: isCancelling ? "var(--voided)" : "var(--text-muted)",
                      marginTop: 3,
                    }}>
                      {dateLabel}
                    </div>
                  )}
                </div>
                <span style={{
                  fontSize: 9, fontWeight: 700, letterSpacing: "0.12em",
                  color: tierColor, border: `1px solid ${tierColor}`,
                  padding: "2px 8px", textTransform: "uppercase", whiteSpace: "nowrap",
                }}>
                  {tierLabel.toUpperCase()}
                </span>
              </div>

              {/* Cancelled notice or action buttons */}
              {isCancelling ? (
                <div style={{
                  fontSize: 11, color: "var(--text-muted)",
                  padding: "10px 12px", background: "var(--surface-2)",
                  border: "1px solid var(--border-light)",
                }}>
                  Subscription cancelled. {dateLabel}.
                </div>
              ) : (
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <button
                    className="btn btn-ghost"
                    style={{ fontSize: 10, padding: "6px 12px" }}
                    onClick={handlePortal}
                    disabled={portalLoading}
                  >
                    {portalLoading ? "Opening..." : "Billing History"}
                  </button>
                  <button
                    className="btn btn-ghost"
                    style={{ fontSize: 10, padding: "6px 12px", color: "var(--voided)" }}
                    onClick={handleCancel}
                    disabled={cancelling || status === null}
                  >
                    {cancelling ? "Cancelling..." : "Cancel Subscription"}
                  </button>
                </div>
              )}

              {actionErr && (
                <div role="alert" style={{
                  fontSize: 10, color: "var(--voided)",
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
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 4 }}>
                <div style={{ fontSize: 13, fontWeight: 600, color: "var(--text)" }}>Free plan</div>
                <span style={{ fontSize: 9, fontWeight: 700, letterSpacing: "0.12em", color: isGrandfathered ? "var(--accent)" : "var(--text-muted)", border: `1px solid ${isGrandfathered ? "var(--accent)" : "var(--border)"}`, padding: "2px 8px", textTransform: "uppercase" }}>{isGrandfathered ? "UNLIMITED" : "FREE"}</span>
              </div>

              {/* What's included on free */}
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {[
                  { icon: <FileText size={12} />, text: isGrandfathered ? "Unlimited invoices + PDF download" : "3 free invoices or quotes a month + PDF download" },
                  { icon: <BarChart2 size={12} />, text: "Track Draft, Sent, and Paid" },
                  { icon: <Link size={12} />, text: "Payment link + QR code on PDFs" },
                ].map(({ icon, text }) => (
                  <div key={text} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 11, color: "var(--text-dim)" }}>
                    <span style={{ color: "var(--text-muted)", flexShrink: 0 }}>{icon}</span>
                    {text}
                  </div>
                ))}
              </div>

              {/* What Pro/Voice adds */}
              <div style={{ borderTop: "1px solid var(--border-light)", paddingTop: 12, display: "flex", flexDirection: "column", gap: 6 }}>
                <div style={{ fontSize: 9, fontWeight: 700, letterSpacing: "0.12em", textTransform: "uppercase", color: "var(--text-muted)", marginBottom: 4 }}>Unlock on Pro and Voice AI</div>
                {[
                  ...(isGrandfathered ? [] : [{ icon: <FileText size={12} />, text: "Unlimited invoices" }]),
                  { icon: <Mail size={12} />,  text: "Email invoices to clients" },
                  { icon: <Image size={12} />, text: "Logo on every PDF" },
                  { icon: <Mic size={12} />,   text: "Voice AI: speak your invoice (Voice AI plan)" },
                ].map(({ icon, text }) => (
                  <div key={text} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 11, color: "var(--text-muted)" }}>
                    <span style={{ flexShrink: 0 }}>{icon}</span>
                    {text}
                  </div>
                ))}
              </div>

              {onUpgrade && (
                <button
                  className="btn"
                  style={{ fontSize: 10, padding: "8px 16px", alignSelf: "flex-start", marginTop: 4 }}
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
