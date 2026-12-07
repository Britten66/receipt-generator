import { useEffect, useId, useRef } from "react";
import { QRCodeSVG } from "qrcode.react";
import posthog from "posthog-js";
import StatusBadge from "./StatusBadge";
import { STATUS_CONFIG, QUOTE_STATUSES, fmt, isQuote } from "../../lib/constants";
import { useSendInvoice } from "./useSendInvoice";
import { ProLockedButton } from "../billing/ProLock";
import { hasProAccess } from "../billing/proAccess";

// "Dec 5, 2026": the same on every screen size (was 2026-12-05).
function readableDate(day) {
  const d = new Date(String(day).slice(0, 10) + "T00:00:00");
  return isNaN(d.getTime()) ? "-" : d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

export default function InvoiceDetail({
  selectedReceipt, profile,
  setSelected, openEditReceipt, handleDelete, handleStatusChange, handleConvertQuote,
  setPdfPreviewUrl, showToast, onUpgradeClick,
}) {
  const {
    sendInvoiceTarget, setSendInvoiceTarget,
    sendInvoiceEmail, setSendInvoiceEmail,
    sendingInvoice,
    sendInvoiceConfirming, setSendInvoiceConfirming,
    handleSendInvoice,
  } = useSendInvoice({ profile, handleStatusChange, showToast });

  /*
    Focus handling for the preview panel. It is not a modal (the list stays
    usable beside it on desktop), but without this a keyboard user who opens
    an invoice would have to tab through every other card to reach it, and
    would be dropped on the page body when it closes. So: move focus into the
    panel when a different invoice opens, and hand it back to the card that
    opened it when the panel closes.
  */
  const panelRef    = useRef(null);
  const returnToRef = useRef(null);
  const headingId   = useId();
  const openId      = selectedReceipt?.id ?? null;
  useEffect(() => {
    const panel = panelRef.current;
    if (openId == null) {
      const el = returnToRef.current;
      returnToRef.current = null;
      const active = document.activeElement;
      const focusLost = !active || active === document.body;
      if (focusLost && el && el.isConnected) el.focus({ preventScroll: true });
      return;
    }
    const active = document.activeElement;
    if (active && active !== document.body && panel && !panel.contains(active)) {
      returnToRef.current = active;
    }
    panel?.focus({ preventScroll: true });
  }, [openId]);

  if (!selectedReceipt) return null;
  const quote = isQuote(selectedReceipt);
  const docNoun = quote ? "Quote" : "Invoice";
  const statusOptions = quote ? QUOTE_STATUSES : Object.keys(STATUS_CONFIG);

  return (
    <section className="detail-panel" ref={panelRef} tabIndex={-1} aria-labelledby={headingId}>
      <h2 id={headingId} className="sr-only">{docNoun} {selectedReceipt.receipt_number} preview</h2>

      {/* Header: edit / delete / close */}
      <div className="detail-header">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div style={{ display: "flex", gap: 6 }}>
            <button className="btn btn-ghost" style={{ border: "1px solid var(--border)" }} onClick={() => openEditReceipt(selectedReceipt)}><span aria-hidden="true">✎ </span>Edit</button>
            <button className="btn btn-danger" style={{ padding: "0 12px" }} onClick={() => handleDelete(selectedReceipt.id)}><span aria-hidden="true">✕ </span>Delete</button>
          </div>
          <button onClick={() => setSelected(null)} className="btn-icon close-btn" aria-label={`Close ${docNoun.toLowerCase()} preview`}>✕</button>
        </div>
      </div>

      {/* Invoice or quote document preview */}
      <div style={{ padding: "12px 14px 4px" }}>
        <div className="inv-doc">

          <div className="inv-doc-head">
            <span className="inv-doc-title">{quote ? "QUOTE" : "INVOICE"}</span>
            <div style={{ textAlign: "right" }}>
              <div style={{ fontSize: 12, color: "rgba(255,255,255,0.7)", letterSpacing: "0.12em", marginBottom: 2 }}>NO.</div>
              <div style={{ fontSize: 12, color: "#fff", fontFamily: "var(--mono)", fontWeight: 600, letterSpacing: "0.06em" }}>
                {selectedReceipt.receipt_number}
              </div>
            </div>
          </div>

          <div className="inv-doc-parties">
            <div className="inv-doc-party">
              <div className="inv-party-label">FROM</div>
              <div className="inv-party-name">{selectedReceipt.vendor_name}</div>
            </div>
            <div className="inv-doc-party">
              <div className="inv-party-label">{quote ? "PREPARED FOR" : "BILLED TO"}</div>
              <div className="inv-party-name">{selectedReceipt.customer_name}</div>
              {selectedReceipt.billing_period && (
                <div style={{ marginTop: 4 }}>
                  <div className="inv-party-label">PERIOD</div>
                  <div className="inv-party-name" style={{ fontSize: 12 }}>{selectedReceipt.billing_period}</div>
                </div>
              )}
            </div>
            <div className="inv-doc-party" style={{ textAlign: "right" }}>
              <div className="inv-party-label">DATE</div>
              <div className="inv-party-name" style={{ fontFamily: "var(--mono)", fontSize: 12 }}>
                {selectedReceipt.date ? readableDate(selectedReceipt.date) : "-"}
              </div>
              {selectedReceipt.due_by && (
                <div className="inv-due" style={{ marginTop: 4 }}>
                  <div className="inv-party-label">{quote ? "VALID UNTIL" : "DUE"}</div>
                  <div className="inv-party-name" style={{ fontFamily: "var(--mono)", fontSize: 12 }}>
                    {readableDate(selectedReceipt.due_by)}
                  </div>
                </div>
              )}
              <StatusBadge status={selectedReceipt.status} style={{ marginTop: 6 }} />
            </div>
          </div>

          <div style={{ height: 1, background: "var(--border)", margin: "0 14px" }} />

          <div style={{ padding: "10px 14px 0" }}>
            <table className="line-items-table">
              <thead>
                <tr>
                  <th>Description</th>
                  <th style={{ textAlign: "right" }}>{selectedReceipt.unit_label || "Qty"}</th>
                  <th style={{ textAlign: "right" }}>Unit</th>
                  <th style={{ textAlign: "right" }}>Total</th>
                </tr>
              </thead>
              <tbody>
                {selectedReceipt.line_items?.length ? (
                  selectedReceipt.line_items.map((li) => (
                    <tr key={li.id}>
                      <td>{li.description}</td>
                      <td className="number">{li.quantity}</td>
                      <td className="number">{fmt(li.unit_price, selectedReceipt.currency)}</td>
                      <td className="number">{fmt(li.total, selectedReceipt.currency)}</td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={4} style={{ color: "var(--text-muted)", paddingTop: 10, fontSize: 12, letterSpacing: "0.15em" }}>
                      No line items
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <div style={{ padding: "8px 14px 14px", borderTop: "1px solid var(--border-light)", marginTop: 4 }}>
            {selectedReceipt.unit_label && selectedReceipt.unit_label !== "Qty" && (
              <div className="total-line" style={{ opacity: 0.6 }}>
                <span className="tl-label">Total {selectedReceipt.unit_label}</span>
                <span className="tl-val">
                  {(selectedReceipt.line_items || []).reduce((s, i) => s + parseFloat(i.quantity || 0), 0).toFixed(2).replace(/\.00$/, "")}
                </span>
              </div>
            )}
            {parseFloat(selectedReceipt.subtotal || 0) > 0 && (
              <div className="total-line">
                <span className="tl-label">Subtotal</span>
                <span className="tl-val">{fmt(selectedReceipt.subtotal, selectedReceipt.currency)}</span>
              </div>
            )}
            {parseFloat(selectedReceipt.tax || 0) > 0 && (
              <div className="total-line">
                <span className="tl-label">Tax</span>
                <span className="tl-val">{fmt(selectedReceipt.tax, selectedReceipt.currency)}</span>
              </div>
            )}
            <div className="total-line grand">
              <span className="tl-label">Total</span>
              <span className="tl-val">{fmt(selectedReceipt.total, selectedReceipt.currency)}</span>
            </div>
          </div>

          {selectedReceipt.notes && (
            <div style={{ padding: "10px 14px 14px", borderTop: "1px solid var(--border-light)" }}>
              <div style={{ fontSize: 12, letterSpacing: "0.14em", textTransform: "uppercase", color: "var(--text-muted)", marginBottom: 5 }}>Notes</div>
              <div style={{ fontSize: 12, color: "var(--text-dim)", lineHeight: 1.55 }}>{selectedReceipt.notes}</div>
            </div>
          )}
        </div>
      </div>

      {/* Quote accepted: turns this same document into an invoice (Q-001014 -> INV-001014) */}
      {quote && selectedReceipt.status !== "voided" && (
        <div className="detail-section">
          <button className="btn btn-primary" style={{ width: "100%" }} onClick={() => handleConvertQuote(selectedReceipt.id)}>
            <span aria-hidden="true">✓ </span>Client accepted: Convert to Invoice
          </button>
        </div>
      )}

      {/* Status change */}
      <div className="detail-section">
        <div className="stat-label" id={`${headingId}-status`} style={{ marginBottom: 8 }}>Update Status</div>
        <div role="group" aria-labelledby={`${headingId}-status`} style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
          {statusOptions
            .filter((s) => s !== selectedReceipt.status)
            .map((s) => (
              <button key={s} className="btn btn-status" onClick={() => handleStatusChange(selectedReceipt.id, s)}>
                {s}
              </button>
            ))}
        </div>
      </div>

      {/* QR code */}
      {profile?.payment_url && !quote && !["paid", "voided"].includes(selectedReceipt.status) && (
        <div className="detail-section" style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 10, padding: "16px 14px" }}>
          <QRCodeSVG value={profile.payment_url} title="QR code for your payment link" size={130} bgColor="#ffffff" fgColor="#111110" level="M" />
          <div style={{ fontSize: 12, color: "var(--text-muted)", textAlign: "center", letterSpacing: "0.05em" }}>
            Scan to pay · {fmt(selectedReceipt.total, selectedReceipt.currency)}
          </div>
        </div>
      )}



      {/* PDF actions */}
      <div className="detail-section">

        {"share" in navigator && (profile?.tier === "pro" || profile?.tier === "voice") && (
          <button
            className="btn btn-ghost"
            style={{ width: "100%", marginBottom: 6 }}
            onClick={async () => {
              try {
                const { shareReceiptPDF } = await import("./ReceiptPDF");
                await shareReceiptPDF({ ...selectedReceipt, logo_url: selectedReceipt.logo_url || profile?.logo_url, tier: profile?.tier, currency: profile?.currency || "CAD", vendor_address: profile?.address || "", vendor_phone: profile?.phone || "", vendor_email: profile?.email || "", vendor_website: profile?.website || "" });
              } catch (err) {
                if (err?.name !== "AbortError") console.error("Share failed:", err);
              }
            }}
          >
            Share {docNoun}
          </button>
        )}

        {(() => {
          // Preview is only meaningful when it does something different from Download.
          // On iOS the in-app browser cannot render a blob PDF inline, so Preview
          // would just trigger a download, identical to the Download button. Hide it there.
          const isIOS = typeof navigator !== "undefined" && (
            /iPad|iPhone|iPod/.test(navigator.userAgent) ||
            (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.userAgent))
          );
          if (isIOS) return null;
          return (
            <button
              className="btn btn-ghost"
              style={{ width: "100%", marginBottom: 6 }}
              onClick={async () => {
                const isMobile = window.innerWidth <= 768;
                const win = !isMobile ? window.open("", "_blank") : null;
                const { downloadReceiptPDF, getPDFBlobUrl } = await import("./ReceiptPDF");
                const receiptData = { ...selectedReceipt, logo_url: selectedReceipt.logo_url || profile?.logo_url, tier: profile?.tier, currency: profile?.currency || "CAD", vendor_address: profile?.address || "", vendor_phone: profile?.phone || "", vendor_email: profile?.email || "", vendor_website: profile?.website || "" };
                if (isMobile) {
                  const url = await getPDFBlobUrl(receiptData);
                  setPdfPreviewUrl(url);
                } else {
                  const url = await getPDFBlobUrl(receiptData);
                  if (win) win.location.href = url;
                  else downloadReceiptPDF(receiptData);
                }
              }}
            >
              Preview PDF
            </button>
          );
        })()}

        <button
          className="btn btn-primary btn-download"
          style={{ width: "100%", marginBottom: 6 }}
          onClick={async () => {
            const { downloadReceiptPDF } = await import("./ReceiptPDF");
            downloadReceiptPDF({ ...selectedReceipt, logo_url: selectedReceipt.logo_url || profile?.logo_url, tier: profile?.tier, currency: profile?.currency || "CAD", vendor_address: profile?.address || "", vendor_phone: profile?.phone || "", vendor_email: profile?.email || "", vendor_website: profile?.website || "" });
            posthog.capture("pdf_downloaded", { invoice_status: selectedReceipt.status, tier: profile?.tier ?? "free" });
          }}
        >
          Download PDF
        </button>

        {(profile?.tier === "pro" || profile?.tier === "voice") && selectedReceipt.status === "sent" && (
          <div style={{ marginTop: 6 }}>
            <button
              className="btn btn-ghost"
              style={{ width: "100%" }}
              onClick={() => {
                setSendInvoiceTarget({ ...selectedReceipt, _isReminder: true });
                setSendInvoiceEmail(selectedReceipt.customer_email || "");
              }}
            >
              <span aria-hidden="true">&#8635; </span>Send Reminder
            </button>
          </div>
        )}

        <div style={{ marginTop: 6, borderTop: "1px solid var(--border-light)", paddingTop: 10 }}>
          {sendInvoiceTarget?.id === selectedReceipt.id ? (
            <div>
              {sendInvoiceConfirming ? (
                <div>
                  <p style={{ fontSize: 12, color: "var(--text)", marginBottom: 10, lineHeight: 1.5 }}>
                    Send {docNoun.toLowerCase()} to <strong>{sendInvoiceEmail}</strong>? Are you ready to send?
                  </p>
                  <div style={{ display: "flex", gap: 6 }}>
                    <button className="btn btn-ghost" style={{ flex: 1 }} onClick={() => setSendInvoiceConfirming(false)}>Go Back</button>
                    <button className="btn btn-primary" style={{ flex: 2 }} onClick={handleSendInvoice} disabled={sendingInvoice}>
                      {sendingInvoice ? "Sending..." : "Yes, Send"}
                    </button>
                  </div>
                </div>
              ) : (
                <div>
                  <input
                    className="field"
                    type="email"
                    placeholder="Client email address"
                    aria-label="Client email address"
                    autoComplete="email"
                    autoFocus
                    value={sendInvoiceEmail}
                    onChange={(e) => setSendInvoiceEmail(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && sendInvoiceEmail && setSendInvoiceConfirming(true)}
                    style={{ marginBottom: 6 }}
                  />
                  <div style={{ display: "flex", gap: 6 }}>
                    <button className="btn btn-ghost" style={{ flex: 1 }} onClick={() => { setSendInvoiceTarget(null); setSendInvoiceEmail(""); setSendInvoiceConfirming(false); }}>Cancel</button>
                    <button className="btn btn-primary" style={{ flex: 2 }} onClick={() => sendInvoiceEmail && setSendInvoiceConfirming(true)} disabled={!sendInvoiceEmail}>
                      Send {docNoun}
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : hasProAccess(profile) ? (
            <button
              className="btn btn-ghost"
              style={{ width: "100%" }}
              onClick={() => {
                setSendInvoiceTarget(selectedReceipt);
                setSendInvoiceEmail("");
              }}
            >
              <span aria-hidden="true">✉ </span>Send to Client
            </button>
          ) : (
            // Free users see Send too, locked: emailing invoices is the main
            // reason to upgrade, so it should be in view. send-invoice still
            // answers a free caller with 403, whatever the UI shows.
            <ProLockedButton source="send_invoice_locked" onUpgrade={onUpgradeClick} style={{ width: "100%" }}>
              <span aria-hidden="true">✉ </span>Send to Client
            </ProLockedButton>
          )}
        </div>
      </div>

    </section>
  );
}
