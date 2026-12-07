/*
  InsightsModal.jsx: the Insights view, opened from Reports in the sidebar.

  Pro users see their own numbers: headline figures, income by month,
  rule-based insights and the overdue list with reminders. Everything is
  worked out in the browser from the invoices the app has already loaded
  (insightsMath.js), so it costs nothing to run and never calls an AI.

  Free users see an Example preview made of fixed sample numbers
  (insightsSample.js), labelled "Example" on every section, with the way to
  upgrade. None of their own data is shown or used for it.

  Expenses: when the Expenses feature's API is there (api/expenses.js with
  listExpenses and monthlyExpenseTotals), the chart adds expenses per month
  and a profit line for the same 12 months. Both are checked for before
  use, nothing is shown while they load or if loading fails, and an account
  with no expenses in those months sees income alone.

  Props:
    receipts           every invoice and quote the app has loaded
    loading            true while those are still loading
    profile            the user's profile
    onClose            closes the view (also Escape and the backdrop)
    onUpgrade(source)  opens the plans, source "insights"
    onNewInvoice       starts a new invoice, for the empty state
    onProfileChange    App's setProfile, for the automatic reminders offer
    handleStatusChange from useInvoices, for the reminder send path
    showToast          App's toast
*/

import { useEffect, useId, useMemo, useState } from "react";
import { useDialog } from "../../lib/useDialog";
import { hasProAccess } from "../billing/proAccess";
import IncomeChart from "./IncomeChart";
import OverdueList from "./OverdueList";
import { InsightCards, OverdueRow, SectionHeading, StatRow } from "./InsightsParts";
import * as expensesApi from "../../api/expenses";
import {
  countText, currencyOptions, localDay, monthsRange, summarizeInsights, withExpenses,
} from "./insightsMath";
import {
  SAMPLE_CURRENCY, SAMPLE_INSIGHTS, SAMPLE_MONTHS, SAMPLE_OVERDUE, SAMPLE_STATS,
} from "./insightsSample";
import "./Insights.css";

// Supabase answers a single request with at most this many rows by default,
// and the invoice list is one request. At this size older invoices may be
// missing from the list, so the view says what it is based on.
const LIST_CAP = 1000;

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

// Feature check, so a change to the Expenses API turns the extra series off
// instead of breaking Insights.
const EXPENSES_AVAILABLE = typeof expensesApi.listExpenses === "function"
  && typeof expensesApi.monthlyExpenseTotals === "function";

/*
  Loads the expenses dated in the chart's months. Each result is tagged with
  the request it answers, so a slow old reply is ignored and "loading" is
  worked out during render (the same pattern as the GST/HST summary).
  Returns null until there is something to show. A database without the
  expenses table yet ("not_ready") is not an error worth showing.
*/
function useExpenseTotals({ from, to, enabled }) {
  const [result, setResult] = useState(null);
  const request = `${from}:${to}`;
  useEffect(() => {
    if (!enabled) return undefined;
    let current = true;
    expensesApi.listExpenses({ from, to }).then(
      (rows) => { if (current) setResult({ request, totals: expensesApi.monthlyExpenseTotals(rows) }); },
      (err) => { if (current) setResult({ request, failed: err?.reason !== "not_ready" }); },
    );
    return () => { current = false; };
  }, [enabled, from, to, request]);
  const settled = enabled && result?.request === request ? result : null;
  return { totals: settled?.totals ?? null, failed: !!settled?.failed };
}

function headlineStats({ thisMonthLabel, yearLabel, thisMonthCents, yearCents, outstanding, overdue, currency }) {
  return [
    { id: "month", label: "Income this month", cents: thisMonthCents, currency, sub: `${thisMonthLabel}, before tax` },
    { id: "outstanding", label: "Outstanding", cents: outstanding.cents, currency, sub: `${countText(outstanding.count, "invoice", "invoices")}, inc. tax` },
    { id: "overdue", label: "Overdue", cents: overdue.cents, currency, sub: `${countText(overdue.count, "invoice", "invoices")}, inc. tax` },
    { id: "year", label: "Income this year", cents: yearCents, currency, sub: `${yearLabel}, before tax` },
  ];
}

function Dashboard({ receipts, loading, profile, onNewInvoice, onProfileChange, handleStatusChange, showToast }) {
  const ids = { currency: useId(), chart: useId(), insights: useId(), overdue: useId() };
  // The user's local date, fixed while the view is open.
  const [today] = useState(() => localDay(new Date()));
  const options = useMemo(() => currencyOptions(receipts, profile?.currency), [receipts, profile?.currency]);
  const [picked, setPicked] = useState(null);
  const currency = picked && options.includes(picked) ? picked : options[0];
  const data = useMemo(
    () => summarizeInsights(receipts, { today, currency, currencies: options }),
    [receipts, today, currency, options]
  );

  const range = monthsRange(data.months);
  const expenses = useExpenseTotals({ ...range, enabled: EXPENSES_AVAILABLE && !loading && data.hasActivity });
  const chart = useMemo(
    () => (expenses.totals ? withExpenses(data.months, expenses.totals, currency) : { months: data.months, hasExpenses: false }),
    [expenses.totals, data.months, currency]
  );

  if (loading) return <p className="insights-hint" role="status">Loading your invoices...</p>;

  if (!data.hasActivity) {
    return (
      <div className="insights-empty">
        <p>Your income and trends will show up here once you send your first invoice.</p>
        <button type="button" className="btn btn-primary" onClick={onNewInvoice}>New Invoice</button>
      </div>
    );
  }

  const stats = headlineStats({
    thisMonthLabel: MONTH_NAMES[Number(today.slice(5, 7)) - 1],
    yearLabel: today.slice(0, 4),
    ...data,
  });
  const anyIncome = data.months.some((m) => m.incomeCents > 0);
  const showExpenses = chart.hasExpenses;
  const inCurrency = data.multiCurrency ? `, in ${currency}` : "";

  return (
    <>
      {options.length > 1 && (
        <div className="insights-currency">
          <label className="field-label" htmlFor={ids.currency}>Currency</label>
          <select id={ids.currency} className="field" value={currency} onChange={(e) => setPicked(e.target.value)}>
            {options.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <p className="insights-hint">Amounts are never added across currencies. The overdue list shows every currency.</p>
        </div>
      )}

      <StatRow stats={stats} />

      <section className="insights-section" aria-labelledby={ids.chart}>
        <SectionHeading id={ids.chart}>{showExpenses ? "Income and expenses by month" : "Income by month"}</SectionHeading>
        <p className="insights-hint">
          Paid invoices by invoice date, before tax, last 12 months{inCurrency}.
          {showExpenses && " Expenses are what you paid, less GST/HST. Profit is income minus expenses."}
        </p>
        {anyIncome || showExpenses ? (
          <IncomeChart
            months={chart.months}
            currency={currency}
            showExpenses={showExpenses}
            caption={showExpenses
              ? `Income, expenses and profit by month, in ${currency}`
              : `Income by month, before tax, in ${currency}`}
          />
        ) : (
          <p className="insights-hint">No paid invoices in the last 12 months yet.</p>
        )}
        {expenses.failed && (
          <p className="insights-hint">Expenses could not be loaded, so the chart shows income only.</p>
        )}
      </section>

      <div className="insights-columns">
        <section className="insights-section" aria-labelledby={ids.insights}>
          <SectionHeading id={ids.insights}>Insights</SectionHeading>
          <InsightCards insights={data.insights} />
        </section>

        <section className="insights-section" aria-labelledby={ids.overdue}>
          <SectionHeading id={ids.overdue}>Overdue invoices</SectionHeading>
          <OverdueList
            items={data.overdueList}
            multiCurrency={data.multiCurrency}
            profile={profile}
            onProfileChange={onProfileChange}
            handleStatusChange={handleStatusChange}
            showToast={showToast}
          />
        </section>
      </div>

      {receipts.length >= LIST_CAP && (
        <p className="insights-hint">Based on your {LIST_CAP.toLocaleString("en-CA")} most recent invoices and quotes.</p>
      )}
    </>
  );
}

function Example({ onUpgrade }) {
  const ids = { chart: useId(), insights: useId(), overdue: useId() };
  const stats = headlineStats({
    thisMonthLabel: "December",
    yearLabel: "This year",
    ...SAMPLE_STATS,
    currency: SAMPLE_CURRENCY,
  });
  return (
    <>
      <div className="insights-example-banner">
        <span className="insights-example-tag">Example</span>
        <p>These are sample numbers, not your data. With Pro, Insights shows your own income, overdue invoices and trends, and lets you send reminders from one place.</p>
        <button type="button" className="btn btn-primary" onClick={() => onUpgrade?.("insights")}>See plans</button>
      </div>

      <section className="insights-example" aria-label="Example with sample numbers">
        <StatRow stats={stats} />

        <section className="insights-section" aria-labelledby={ids.chart}>
          <SectionHeading id={ids.chart} example>Income by month</SectionHeading>
          <IncomeChart months={SAMPLE_MONTHS} currency={SAMPLE_CURRENCY} caption="Example. Income by month, before tax, in CAD" />
        </section>

        <div className="insights-columns">
          <section className="insights-section" aria-labelledby={ids.insights}>
            <SectionHeading id={ids.insights} example>Insights</SectionHeading>
            <InsightCards insights={SAMPLE_INSIGHTS} />
          </section>
          <section className="insights-section" aria-labelledby={ids.overdue}>
            <SectionHeading id={ids.overdue} example>Overdue invoices</SectionHeading>
            <ul className="insights-overdue">
              {SAMPLE_OVERDUE.map((item) => <OverdueRow key={item.id} item={item} multiCurrency={false} />)}
            </ul>
          </section>
        </div>
      </section>
    </>
  );
}

export default function InsightsModal({
  receipts = [], loading = false, profile,
  onClose, onUpgrade, onNewInvoice, onProfileChange, handleStatusChange, showToast,
}) {
  const { dialogProps, titleId } = useDialog(onClose);
  // A trial can end while the view is open, so this is checked on every render.
  const canUse = hasProAccess(profile);

  return (
    <div className="modal-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal insights-modal" {...dialogProps}>
        <div className="modal-header">
          <span className="modal-title" id={titleId}>Insights</span>
          <button className="btn btn-ghost" style={{ padding: "4px 10px" }} onClick={onClose} aria-label="Close">✕</button>
        </div>

        <div className="modal-body insights-body">
          {canUse ? (
            <Dashboard
              receipts={receipts}
              loading={loading}
              profile={profile}
              onNewInvoice={onNewInvoice}
              onProfileChange={onProfileChange}
              handleStatusChange={handleStatusChange}
              showToast={showToast}
            />
          ) : (
            <Example onUpgrade={onUpgrade} />
          )}
        </div>

        <div className="modal-footer">
          <button className="btn btn-ghost" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}
