/*
  OverdueList.jsx: the Pro overdue list, with a "Send reminder" button per
  invoice and an offer to turn on automatic reminders.

  Sending reuses the invoice panel's reminder path as is: useSendInvoice
  builds the same PDF and posts to the same send-invoice function with
  is_reminder set, so the server applies the same rules (Pro only, the
  user's own invoice, the daily email limit) and the same toasts show.
  The list only holds the invoice summary, so the full invoice (with its
  line items, for the PDF) is loaded first, as the invoice panel does.

  The automatic reminders offer saves the same profile setting as the
  switch in ProfileModal (auto_reminders_enabled, and nothing else), the
  same way: shown on straight away, and put back with a message if the
  server did not keep it.

  Props:
    items              overdueInvoices() entries
    multiCurrency      label amounts with their currency code
    profile            the user's profile
    onProfileChange    App's setProfile (takes an updater function)
    handleStatusChange from useInvoices, passed through to useSendInvoice
    showToast          App's toast
*/

import { useEffect, useId, useRef, useState } from "react";
import { fetchReceiptById } from "../../api/receipts";
import { saveProfile } from "../../api/profile";
import { useSendInvoice } from "../invoices/useSendInvoice";
import { OverdueRow } from "./InsightsParts";

// Same words as the switch in ProfileModal. Must match the schedule in
// supabase/functions/_shared/reminders.ts (3 days, weekly, 3 reminders);
// a test checks it against those constants.
const AUTO_REMINDER_SCHEDULE =
  "Sent 3 days after the due date, then once a week, up to 3 reminders. Only for invoices you emailed from InvoicePrepper, and they stop when you mark the invoice paid.";

// Enough to act on without a wall of rows; the rest are one tap away.
const ROWS_SHOWN = 8;

function AutoRemindersOffer({ profile, onProfileChange }) {
  const [state, setState] = useState("idle"); // idle | saving | failed | done
  const descriptionId = useId();

  if (state === "done") {
    return (
      <p className="insights-auto-done" role="status">
        Automatic reminders are on. You can turn them off in your profile.
      </p>
    );
  }
  if (profile?.auto_reminders_enabled === true) return null;

  async function turnOn() {
    setState("saving");
    onProfileChange((p) => ({ ...(p || {}), auto_reminders_enabled: true }));
    let saved = false;
    try {
      const result = await saveProfile({ auto_reminders_enabled: true });
      saved = !!result && !result.error;
    } catch {
      saved = false;
    }
    if (saved) {
      setState("done");
    } else {
      onProfileChange((p) => ({ ...(p || {}), auto_reminders_enabled: false }));
      setState("failed");
    }
  }

  return (
    <div className="insights-auto">
      <div>
        <p className="insights-auto-title">Automatic reminders are off.</p>
        <p className="insights-hint" id={descriptionId}>{AUTO_REMINDER_SCHEDULE}</p>
      </div>
      <button
        type="button"
        className="btn btn-ghost insights-auto-btn"
        aria-describedby={descriptionId}
        disabled={state === "saving"}
        onClick={turnOn}
      >
        {state === "saving" ? "Turning on..." : "Turn on automatic reminders"}
      </button>
      {state === "failed" && (
        <p className="insights-error" role="alert">Couldn&apos;t save that change. Please try again.</p>
      )}
    </div>
  );
}

function ReminderForm({ item, email, setEmail, confirming, setConfirming, sending, onSend, onCancel }) {
  const inputId = useId();
  const number = item.receiptNumber || "this invoice";
  if (confirming) {
    return (
      <div className="insights-reminder-form">
        <p className="insights-reminder-confirm">
          Send a reminder for {number} to <strong>{email}</strong>?
        </p>
        <div className="insights-reminder-actions">
          <button type="button" className="btn btn-ghost" onClick={() => setConfirming(false)}>Go back</button>
          <button type="button" className="btn btn-primary" onClick={onSend} disabled={sending}>
            {sending ? "Sending..." : "Yes, send"}
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="insights-reminder-form">
      <label className="field-label" htmlFor={inputId}>Client email address</label>
      <input
        id={inputId}
        className="field"
        type="email"
        autoComplete="email"
        autoFocus
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && email) { e.preventDefault(); setConfirming(true); } }}
      />
      <div className="insights-reminder-actions">
        <button type="button" className="btn btn-ghost" onClick={onCancel}>Cancel</button>
        <button type="button" className="btn btn-primary" onClick={() => email && setConfirming(true)} disabled={!email}>
          Send reminder
        </button>
      </div>
    </div>
  );
}

export default function OverdueList({ items, multiCurrency, profile, onProfileChange, handleStatusChange, showToast }) {
  const {
    sendInvoiceTarget, setSendInvoiceTarget,
    sendInvoiceEmail, setSendInvoiceEmail,
    sendingInvoice,
    sendInvoiceConfirming, setSendInvoiceConfirming,
    handleSendInvoice,
  } = useSendInvoice({ profile, handleStatusChange, showToast });
  const [loadingId, setLoadingId] = useState(null);
  const [showAll, setShowAll] = useState(false);

  // When a reminder form closes (sent or cancelled) the button that had
  // focus is gone, so put keyboard focus back on that row's Send reminder.
  const listRef = useRef(null);
  const lastOpenRef = useRef(null);
  const openId = sendInvoiceTarget?.id ?? null;
  useEffect(() => {
    const closed = lastOpenRef.current;
    lastOpenRef.current = openId;
    if (closed == null || openId != null) return;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    const buttons = listRef.current ? Array.from(listRef.current.querySelectorAll("[data-reminder-id]")) : [];
    buttons.find((b) => b.dataset.reminderId === String(closed))?.focus();
  }, [openId]);

  async function startReminder(item) {
    setLoadingId(item.id);
    let full = null;
    try {
      full = await fetchReceiptById(item.id);
    } catch {
      full = null;
    }
    setLoadingId(null);
    if (!full || full.error) {
      showToast("Could not load that invoice. Check your connection and try again.");
      return;
    }
    // Same rule as the invoice panel: reminders are for sent invoices only.
    if (full.status !== "sent") {
      showToast("That invoice is no longer waiting for payment.");
      return;
    }
    setSendInvoiceConfirming(false);
    setSendInvoiceTarget({ ...full, _isReminder: true });
    // Start from the address the invoice was last emailed to, if any. The
    // user can change it and confirms it before anything is sent.
    setSendInvoiceEmail(full.customer_email || full.last_sent_to || "");
  }

  function cancelReminder() {
    setSendInvoiceTarget(null);
    setSendInvoiceEmail("");
    setSendInvoiceConfirming(false);
  }

  const shown = showAll ? items : items.slice(0, ROWS_SHOWN);

  return (
    <>
      {items.length === 0 ? (
        <p className="insights-hint">Nothing is overdue right now.</p>
      ) : (
        <ul className="insights-overdue" ref={listRef}>
          {shown.map((item) => {
            const open = openId === item.id;
            const loadingThis = loadingId === item.id;
            const who = [item.receiptNumber, item.customerName].filter(Boolean).join(", ");
            return (
              <OverdueRow key={item.id} item={item} multiCurrency={multiCurrency}>
                {open ? (
                  <ReminderForm
                    item={item}
                    email={sendInvoiceEmail}
                    setEmail={setSendInvoiceEmail}
                    confirming={sendInvoiceConfirming}
                    setConfirming={setSendInvoiceConfirming}
                    sending={sendingInvoice}
                    onSend={handleSendInvoice}
                    onCancel={cancelReminder}
                  />
                ) : (
                  <button
                    type="button"
                    className="btn btn-ghost insights-reminder-btn"
                    data-reminder-id={item.id}
                    aria-label={!loadingThis && who ? `Send reminder for ${who}` : undefined}
                    disabled={loadingThis || sendingInvoice}
                    onClick={() => startReminder(item)}
                  >
                    {loadingThis ? "Loading..." : "Send reminder"}
                  </button>
                )}
              </OverdueRow>
            );
          })}
        </ul>
      )}
      {items.length > ROWS_SHOWN && (
        <button type="button" className="btn btn-ghost insights-show-all" onClick={() => setShowAll((v) => !v)}>
          {showAll ? "Show fewer" : `Show all ${items.length} overdue invoices`}
        </button>
      )}
      <AutoRemindersOffer profile={profile} onProfileChange={onProfileChange} />
    </>
  );
}
