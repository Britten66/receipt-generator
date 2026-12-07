/*
  ExpensesModal.jsx: the Expenses view. A list of expenses grouped by month,
  each month with its total and the GST/HST paid, for one year at a time.

  Props:
    profile        : the user's profile. Pro (hasProAccess) can scan, add
                     and edit. Without Pro the expenses already saved stay
                     listed, can be opened, deleted and downloaded, and the
                     add buttons are locked (billing/ProLock.jsx). The
                     database enforces the same rule (migration 027).
    onClose        : closes the view (also Escape and the backdrop)
    onUpgradeClick : (source) opens the plans; source is "expenses"

  On phones the modal fills the screen, and "Scan a receipt" is the first,
  full-width button. It opens the camera (capture="environment"); the photo
  is read on the device while the expense form is already open.
*/

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Camera, Download, Lock, Plus } from "lucide-react";
import { useDialog } from "../../lib/useDialog";
import { fmtDate } from "../../lib/constants";
import { downloadExpensesCsv, fetchExpensesForYear } from "../../api/expenses";
import { ProLockedButton } from "../billing/ProLock";
import { hasProAccess } from "../billing/proAccess";
import { toCents } from "../reports/taxSummary";
import { groupExpensesByMonth, money } from "./expenseMath";
import ExpenseFormModal from "./ExpenseFormModal";
import ReceiptPhotoModal from "./ReceiptPhotoModal";
import "./Expenses.css";

// This year and the six before it, as in the GST/HST summary (the CRA asks
// businesses to keep records for six years).
const YEARS_SHOWN = 7;

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

/*
  Loads one year of expenses. A result is tagged with the request it
  answers, so an old reply is ignored, and "loading" is worked out during
  render. After a save the list reloads but keeps showing the rows it has
  until the new ones arrive, so it doesn't flash empty.
*/
function useYearExpenses(year) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState(null);
  const request = `${year}:${attempt}`;

  useEffect(() => {
    let current = true;
    Promise.resolve().then(() => fetchExpensesForYear(year)).then(
      (rows) => { if (current) setResult({ request, year, rows }); },
      (error) => { if (current) setResult({ request, year, error }); },
    );
    return () => { current = false; };
  }, [year, request]);

  const settled = result?.request === request ? result : null;
  const sameYear = result?.year === year ? result : null;
  return {
    rows: settled ? settled.rows ?? null : sameYear?.rows ?? null,
    error: settled?.error ?? null,
    loading: !settled,
    reload: () => setAttempt((n) => n + 1),
  };
}

// "4 expenses, total $123.45, GST/HST paid $5.67" for each currency.
function monthTotals(totals) {
  const several = totals.length > 1;
  return totals.map((t) => {
    const where = several || t.currency !== "CAD" ? ` in ${t.currency}` : "";
    return `${plural(t.count, "expense")}${where}, total ${money(t.totalCents, t.currency)}, GST/HST paid ${money(t.gstHstCents, t.currency)}`;
  });
}

function ExpenseRow({ expense, onOpen }) {
  const gst = toCents(expense.gst_hst);
  const meta = [
    fmtDate(expense.date),
    expense.category,
    gst ? `GST/HST ${money(gst, expense.currency)}` : null,
    expense.receipt_path ? "Photo" : null,
  ].filter(Boolean).join(" · ");
  return (
    <button type="button" className="expense-row" aria-haspopup="dialog" onClick={() => onOpen(expense)}>
      <span className="expense-row-vendor">{expense.vendor || "No vendor"}</span>
      <span className="expense-row-amount">{money(toCents(expense.total), expense.currency)}</span>
      <span className="expense-row-meta">{meta}</span>
    </button>
  );
}

export default function ExpensesModal({ profile, onClose, onUpgradeClick }) {
  const { dialogProps, titleId } = useDialog(onClose);
  const uid = useId();
  const yearId = `${uid}-year`;
  const canEdit = hasProAccess(profile);

  const [years] = useState(() => {
    const thisYear = new Date().getFullYear();
    return Array.from({ length: YEARS_SHOWN }, (_, i) => thisYear - i);
  });
  const [year, setYear] = useState(years[0]);
  const { rows, error, loading, reload } = useYearExpenses(year);
  const months = useMemo(() => groupExpensesByMonth(rows ?? []), [rows]);

  const [editing, setEditing] = useState(null);     // { mode, expense?, photoFile? }
  const [viewing, setViewing] = useState(null);     // expense whose photo is open
  const [notice, setNotice] = useState("");
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  const scanInput = useRef(null);

  function onScanPicked(e) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) { setNotice(""); setEditing({ mode: "new", photoFile: file }); }
  }

  function open(expense) {
    setNotice("");
    setEditing({ mode: canEdit ? "edit" : "view", expense });
  }

  function finished(message, savedDate) {
    setEditing(null);
    setNotice(message);
    // Show the year the expense was saved in, so it can be seen in the list.
    const savedYear = Number(String(savedDate ?? "").slice(0, 4));
    if (savedYear && savedYear !== year && years.includes(savedYear)) setYear(savedYear);
    else reload();
  }

  async function exportCsv() {
    setExporting(true);
    setExportError("");
    setNotice("");
    try {
      const count = await downloadExpensesCsv();
      setNotice(`Downloaded ${plural(count, "expense")}.`);
    } catch (err) {
      setExportError(err?.reason ? err.message : "Could not download your expenses. Try again.");
    } finally {
      setExporting(false);
    }
  }

  let listStatus = "";
  if (loading && !rows) listStatus = "Loading your expenses...";
  else if (rows && rows.length === 0) listStatus = `No expenses dated in ${year}.`;
  else if (rows) listStatus = `${plural(rows.length, "expense")} dated in ${year}.`;

  return (
    <>
      <div className="modal-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
        <div className="modal expenses-modal" {...dialogProps}>

          <div className="modal-header">
            <span className="modal-title" id={titleId}>Expenses</span>
            <button className="btn btn-ghost" style={{ padding: "4px 10px" }} onClick={onClose} aria-label="Close">✕</button>
          </div>

          <div className="modal-body expenses-body">
            {canEdit ? (
              <div className="expenses-actions">
                <button type="button" className="btn btn-primary" aria-haspopup="dialog" onClick={() => scanInput.current?.click()}>
                  <Camera size={16} strokeWidth={2} aria-hidden="true" />
                  <span>Scan a receipt</span>
                </button>
                <button type="button" className="btn btn-ghost" aria-haspopup="dialog" onClick={() => { setNotice(""); setEditing({ mode: "new" }); }}>
                  <Plus size={16} strokeWidth={2} aria-hidden="true" />
                  <span>Add expense</span>
                </button>
                {/* Opens the camera on phones, a file picker elsewhere. */}
                <input ref={scanInput} type="file" accept="image/*" capture="environment" hidden onChange={onScanPicked} />
              </div>
            ) : (
              <div className="expenses-locked">
                <p><Lock size={14} strokeWidth={2} aria-hidden="true" /> Expenses are part of Pro.</p>
                <p>Take a photo of a receipt and the vendor, date, amounts and GST/HST are read on your device for you to check. The GST/HST summary then shows what you paid and the net.</p>
                {rows?.length > 0 && <p>The expenses you saved stay here. You can open, download or delete them.</p>}
                <div className="expenses-actions">
                  <ProLockedButton source="expenses" onUpgrade={onUpgradeClick} className="btn btn-primary">Scan a receipt</ProLockedButton>
                  <ProLockedButton source="expenses" onUpgrade={onUpgradeClick} className="btn btn-ghost">Add expense</ProLockedButton>
                </div>
              </div>
            )}

            <div className="expenses-toolbar">
              <div className="field-group">
                <label className="field-label" htmlFor={yearId}>Year</label>
                <select id={yearId} className="field" value={year} onChange={(e) => { setNotice(""); setYear(Number(e.target.value)); }}>
                  {years.map((y) => <option key={y} value={y}>{y}</option>)}
                </select>
              </div>
              <button type="button" className="btn btn-ghost" onClick={exportCsv} disabled={exporting}>
                <Download size={14} strokeWidth={2} aria-hidden="true" />
                <span>{exporting ? "Preparing..." : "Download expenses (CSV)"}</span>
              </button>
            </div>
            <p className="expenses-hint">The CSV has every expense you have saved, from every year.</p>

            {/* Short and polite: the result of the last action, then the count. */}
            <p className="expenses-status" role="status">{[notice, listStatus].filter(Boolean).join(" ")}</p>

            {error && (
              <>
                <p className="expenses-error" role="alert">
                  {error.reason ? error.message : "Could not load your expenses. Check your connection and try again."}
                </p>
                <button type="button" className="btn btn-ghost" style={{ justifySelf: "start" }} onClick={reload}>Try again</button>
              </>
            )}
            {exportError && <p className="expenses-error" role="alert">{exportError}</p>}

            {months.map((m) => (
              <section key={m.key} className="expenses-month" aria-labelledby={`${uid}-${m.key}`}>
                <h3 id={`${uid}-${m.key}`}>{m.label}</h3>
                {monthTotals(m.totals).map((line) => <p key={line} className="expenses-hint">{line}</p>)}
                <ul className="expenses-list">
                  {m.items.map((e) => (
                    <li key={e.id}><ExpenseRow expense={e} onOpen={open} /></li>
                  ))}
                </ul>
              </section>
            ))}
          </div>

          <div className="modal-footer">
            <button className="btn btn-ghost" onClick={onClose}>Close</button>
          </div>
        </div>
      </div>

      {editing && (
        <ExpenseFormModal
          mode={editing.mode}
          expense={editing.expense}
          photoFile={editing.photoFile}
          profile={profile}
          onClose={() => setEditing(null)}
          onSaved={(saved, message) => finished(message, saved?.date)}
          onDeleted={(message) => finished(message)}
          onViewPhoto={(expense) => setViewing(expense)}
          onUpgradeClick={onUpgradeClick}
        />
      )}
      {viewing && <ReceiptPhotoModal expense={viewing} onClose={() => setViewing(null)} />}
    </>
  );
}
