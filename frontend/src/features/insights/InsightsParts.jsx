/*
  InsightsParts.jsx: the pieces the real dashboard and the free Example
  preview share, so the two always look the same.
*/

import { fmt, fmtDate, fmtStat } from "../../lib/constants";
import { countText, moneyText } from "./insightsMath";

/*
  The headline numbers, in the sidebar's stat style. The short figure
  ("$12.3K") is what fits; screen readers get the exact amount instead.
  stats: [{ id, label, cents, currency, sub }]
*/
export function StatRow({ stats }) {
  return (
    <div className="insights-stats">
      {stats.map((s) => (
        <div key={s.id} className="stat-block insights-stat">
          <div className="stat-label">{s.label}</div>
          <div className="stat-value">
            <span aria-hidden="true">{fmtStat(s.cents / 100, s.currency)}</span>
            <span className="sr-only">{fmt(s.cents / 100, s.currency)}</span>
          </div>
          {s.sub && <div className="stat-sub">{s.sub}</div>}
        </div>
      ))}
    </div>
  );
}

/** A section heading, with the Example tag when showing sample numbers. */
export function SectionHeading({ id, children, example = false }) {
  return (
    <h3 id={id} className="insights-heading">
      {children}
      {example && <span className="insights-example-tag">Example</span>}
    </h3>
  );
}

/* The rule-based insight cards. insights: [{ id, label, text }] */
export function InsightCards({ insights }) {
  if (insights.length === 0) {
    return (
      <p className="insights-hint">
        Insights show up here as you send and get paid for more invoices.
      </p>
    );
  }
  return (
    <ul className="insights-cards">
      {insights.map((i) => (
        <li key={i.id} className="insights-card">
          <span className="insights-card-label">{i.label}</span>
          <p className="insights-card-text">{i.text}</p>
        </li>
      ))}
    </ul>
  );
}

/*
  One overdue invoice: client, number, due date, amount and days late.
  `children` is the row's action (the reminder controls), if any.
*/
export function OverdueRow({ item, multiCurrency, children }) {
  return (
    <li className="insights-overdue-row">
      <div className="insights-overdue-main">
        <span className="insights-overdue-client">{item.customerName || "No client name"}</span>
        <span className="insights-overdue-meta">
          {[item.receiptNumber, item.dueBy ? `due ${fmtDate(item.dueBy)}` : ""].filter(Boolean).join(" · ")}
        </span>
      </div>
      <div className="insights-overdue-figures">
        <span className="insights-overdue-amount">{moneyText(item.totalCents, item.currency, { withCode: multiCurrency })}</span>
        <span className="insights-overdue-late">{countText(item.daysLate, "day late", "days late")}</span>
      </div>
      {children}
    </li>
  );
}
