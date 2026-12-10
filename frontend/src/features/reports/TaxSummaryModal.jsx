/*
  TaxSummaryModal.jsx: GST/HST summary for a calendar quarter or full year,
  with PDF and CSV downloads.

  Props:
    profile   : the user's profile. Without Pro, an upgrade panel shows
                instead of the report and nothing is fetched.
    onClose   : closes the modal (also Escape and the backdrop)
    onUpgrade : opens the plans modal, for the upgrade panel's button

  Data: the whole selected year is fetched once, every page of it (see
  api/reports.js), and summarizeTax() picks out the chosen quarter. Moving
  between quarters of the same year needs no new request. The year's
  expenses (api/expenses.js) load alongside, for the GST/HST paid on
  expenses and the net figure. If they can't load, the invoice report still
  shows and says the expense part is missing.
*/

import { useEffect, useId, useMemo, useState } from "react";
import { Lock } from "lucide-react";
import { useDialog } from "../../lib/useDialog";
import { fmt } from "../../lib/constants";
import { fetchInvoicesForYear } from "../../api/reports";
import { fetchExpensesForYear } from "../../api/expenses";
import { hasProAccess } from "../billing/proAccess";
import { QUARTERS, currentQuarter, netRows, summarizeTax } from "./taxSummary";
import { downloadTaxSummaryCsv, downloadTaxSummaryPdf } from "./taxSummaryExport";
import "./TaxSummary.css";

// This year and the six before it, since the CRA asks businesses to keep
// their records for six years.
const YEARS_SHOWN = 7;
const FULL_YEAR = "year";

// Negative amounts (a net refund) read "-$12.50" rather than "$-12.50".
const money = (cents, currency) => (cents < 0 ? `-${fmt(-cents / 100, currency)}` : fmt(cents / 100, currency));

/*
  Loads one year of rows with `load(year)`. Each result is tagged with the
  request it answers, so "loading" can be worked out during render instead
  of being set inside the effect, and an old reply (the user picked 2025,
  then 2026 before 2025 arrived) is simply ignored.
*/
function useYearRows(load, year, enabled) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState(null);
  const request = `${year}:${attempt}`;

  useEffect(() => {
    if (!enabled) return undefined;
    let current = true;
    // Through a promise, so a loader that throws counts as a failed load.
    Promise.resolve().then(() => load(year)).then(
      (rows) => { if (current) setResult({ request, rows }); },
      () => { if (current) setResult({ request, failed: true }); },
    );
    return () => { current = false; };
  }, [load, enabled, year, request]);

  const settled = result?.request === request ? result : null;
  return {
    rows: settled?.rows ?? null,
    failed: !!settled?.failed,
    loading: enabled && !settled,
    retry: () => setAttempt((n) => n + 1),
  };
}

/*
  A table's caption: the currency is always there for screen readers, and
  shown only when the summary has more than one currency to tell apart.
*/
function Caption({ currency, text, showCurrency }) {
  return (
    <caption>
      <span className={showCurrency ? undefined : "sr-only"}>{currency}</span>{" "}{text}
    </caption>
  );
}

// Short row names for the screen. The PDF and CSV keep the full wording
// from netRows(), since an accountant reads those.
const NET_SHORT = ["Charged on invoices", "Paid on expenses", "Net"];

// Tax charged, GST/HST paid on expenses, and the net, for one currency.
function NetTable({ row, showCurrency }) {
  const [collected, paid, net] = netRows(row).map((r, i) => ({ ...r, label: NET_SHORT[i] }));
  const cells = ({ count, cents }) => (
    <>
      <td>{count ?? ""}</td>
      <td>{money(cents, row.currency)}</td>
    </>
  );
  return (
    <table className="tax-summary-table">
      <Caption currency={row.currency} text="collected and paid" showCurrency={showCurrency} />
      <thead>
        <tr>
          <th scope="col">GST/HST</th>
          <th scope="col">Count</th>
          <th scope="col">Amount</th>
        </tr>
      </thead>
      <tbody>
        {[collected, paid].map((r) => (
          <tr key={r.label}>
            <th scope="row">{r.label}</th>
            {cells(r)}
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr>
          <th scope="row">{net.label}</th>
          {cells(net)}
        </tr>
      </tfoot>
    </table>
  );
}

function AmountsTable({ caption, currency, labelHeading, rows, footer, showCurrency }) {
  const amounts = (totals) => (
    <>
      <td>{totals.count}</td>
      <td>{money(totals.subtotalCents, currency)}</td>
      <td>{money(totals.taxCents, currency)}</td>
      <td>{money(totals.totalCents, currency)}</td>
    </>
  );
  return (
    <table className="tax-summary-table">
      <Caption currency={currency} text={caption} showCurrency={showCurrency} />
      <thead>
        <tr>
          <th scope="col">{labelHeading}</th>
          <th scope="col">Invoices</th>
          <th scope="col">Sales</th>
          <th scope="col">Tax</th>
          <th scope="col">Total</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(({ label, totals }) => (
          <tr key={label}>
            <th scope="row">{label}</th>
            {amounts(totals)}
          </tr>
        ))}
      </tbody>
      {footer && (
        <tfoot>
          <tr>
            <th scope="row">{footer.label}</th>
            {amounts(footer.totals)}
          </tr>
        </tfoot>
      )}
    </table>
  );
}

export default function TaxSummaryModal({ profile, onClose, onUpgrade }) {
  const { dialogProps, titleId } = useDialog(onClose);
  const periodId = useId();
  const yearId = useId();
  // Normally a free user never gets here (the sidebar item opens the plans
  // instead), but a trial can end while the modal is open, so check again.
  const canUse = hasProAccess(profile);

  // Opens on the quarter we are in now, the one most people come to check.
  const [period, setPeriod] = useState(() => currentQuarter());
  const [years] = useState(() => {
    const thisYear = new Date().getFullYear();
    return Array.from({ length: YEARS_SHOWN }, (_, i) => thisYear - i);
  });
  const [exportError, setExportError] = useState("");

  const { rows: invoices, failed, loading, retry } = useYearRows(fetchInvoicesForYear, period.year, canUse);
  const spent = useYearRows(fetchExpensesForYear, period.year, canUse);
  // Expenses that failed to load are left out (undefined), not counted as none.
  const summary = useMemo(
    () => (invoices ? summarizeTax(invoices, period, spent.rows ?? undefined) : null),
    [invoices, period, spent.rows]
  );

  function choosePeriod(value) {
    setPeriod((p) => ({ year: p.year, quarter: value === FULL_YEAR ? null : Number(value) }));
  }

  function download(save) {
    setExportError("");
    try {
      save();
    } catch {
      setExportError("Could not create the file. Try again.");
    }
  }

  // Nothing shows until the invoices and the expenses have both settled, so
  // the net at the top doesn't appear late and push the tables down.
  const ready = summary && !spent.loading;
  const multi = (summary?.currencies.length ?? 0) > 1;

  let statusText = "";
  if (loading || (summary && spent.loading)) statusText = "Loading your invoices...";
  else if (summary?.invoiceCount === 0) statusText = "No invoices in this period.";
  else if (summary) statusText = `${summary.invoiceCount} invoice${summary.invoiceCount === 1 ? "" : "s"}`;

  return (
    <div className="modal-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal tax-summary-modal" {...dialogProps}>

        <div className="modal-header">
          <span className="modal-title" id={titleId}>GST/HST summary</span>
          <button className="btn btn-ghost" style={{ padding: "4px 10px" }} onClick={onClose} aria-label="Close">✕</button>
        </div>

        <div className="modal-body">
          {!canUse ? (
            <div className="tax-summary-locked">
              <p><Lock size={14} strokeWidth={2} aria-hidden="true" /> Pro feature</p>
              <p>Your GST/HST by quarter, as a PDF or CSV.</p>
              <button type="button" className="btn btn-primary" onClick={onUpgrade}>See plans</button>
            </div>
          ) : (
            <>
              <div className="tax-summary-period">
                <div className="field-group">
                  <label className="field-label" htmlFor={periodId}>Period</label>
                  <select
                    id={periodId}
                    className="field"
                    value={period.quarter ?? FULL_YEAR}
                    onChange={(e) => choosePeriod(e.target.value)}
                  >
                    {QUARTERS.map((q) => (
                      <option key={q.quarter} value={q.quarter}>{q.label} ({q.months})</option>
                    ))}
                    <option value={FULL_YEAR}>Full year</option>
                  </select>
                </div>
                <div className="field-group">
                  <label className="field-label" htmlFor={yearId}>Year</label>
                  <select
                    id={yearId}
                    className="field"
                    value={period.year}
                    onChange={(e) => setPeriod((p) => ({ ...p, year: Number(e.target.value) }))}
                  >
                    {years.map((y) => <option key={y} value={y}>{y}</option>)}
                  </select>
                </div>
              </div>

              {/* Short and polite, so a screen reader hears the new count
                  after a period change without the whole table read out. */}
              <p className="tax-summary-status-line" role="status">{statusText}</p>

              {failed && (
                <>
                  <p className="tax-summary-hint" role="alert">Could not load your invoices.</p>
                  <button type="button" className="btn btn-ghost" style={{ justifySelf: "start" }} onClick={retry}>Try again</button>
                </>
              )}
              {exportError && <p className="tax-summary-hint" role="alert">{exportError}</p>}

              {/* The answer first: what was charged, what was paid on
                  expenses, and the difference. */}
              {ready && spent.failed && (
                <>
                  <p className="tax-summary-hint">Could not load your expenses.</p>
                  <button type="button" className="btn btn-ghost" style={{ justifySelf: "start" }} onClick={spent.retry}>Load expenses again</button>
                </>
              )}
              {ready && summary.gstHst?.length > 0 && (
                <div className="tax-summary-currency">
                  <h3>Net GST/HST</h3>
                  {summary.gstHst.map((row) => <NetTable key={row.currency} row={row} showCurrency={summary.gstHst.length > 1} />)}
                </div>
              )}

              {ready && summary.currencies.length > 0 && (
                <div className="tax-summary-currency">
                  <h3>Sales</h3>
                  {summary.currencies.map((group) => (
                    <div key={group.currency} className="tax-summary-currency">
                      <AmountsTable
                        caption="by tax rate"
                        currency={group.currency}
                        showCurrency={multi}
                        labelHeading="Tax rate"
                        rows={group.rates.map((r) => ({ label: r.label, totals: r }))}
                        footer={{ label: "All rates", totals: group.totals }}
                      />
                      <AmountsTable
                        caption="paid and unpaid"
                        currency={group.currency}
                        showCurrency={multi}
                        labelHeading="Status"
                        rows={[
                          { label: "Paid", totals: group.paid },
                          { label: "Unpaid", totals: group.unpaid },
                        ]}
                      />
                    </div>
                  ))}
                </div>
              )}

              {ready && <p className="tax-summary-hint">Check with your accountant before filing.</p>}
            </>
          )}
        </div>

        <div className="modal-footer">
          <button className="btn btn-ghost" onClick={onClose}>Close</button>
          {canUse && (
            <>
              {/* Wait for the expenses too, so a file never quietly leaves
                  them out while they are still loading. */}
              <button
                className="btn btn-ghost"
                disabled={!summary || spent.loading}
                onClick={() => download(() => downloadTaxSummaryCsv(summary))}
              >
                Download CSV
              </button>
              <button
                className="btn btn-primary"
                disabled={!summary || spent.loading}
                onClick={() => download(() => downloadTaxSummaryPdf(summary, { businessName: profile?.business_name }))}
              >
                Download PDF
              </button>
            </>
          )}
        </div>

      </div>
    </div>
  );
}
