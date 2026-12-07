/*
  insightsMath.js: the numbers and sentences behind the Insights view.

  Pure functions only: no React, no network, and no clock of their own.
  Anything that depends on "today" takes it as a YYYY-MM-DD string, so the
  view decides what today is (the user's local date) and the tests can pin
  it. Every rule here is unit tested in __tests__/logic/insights-math.test.js.

  What counts:
    - Invoices only. A quote is not money earned or owed. Rows saved before
      quotes existed (migration 020) have no document_type, and those are
      invoices.
    - Nothing in the trash (deleted_at set).
    - Drafts and voided invoices never count.
    - Income is paid invoices, by invoice date, before tax (the subtotal,
      the same figure as the sidebar's Revenue). The app does not record the
      day an invoice was paid, so "income in March" means paid invoices
      dated in March, and nothing here claims how long clients take to pay.
    - Outstanding is sent invoices not yet marked paid, including tax,
      since that is what the client owes. Overdue is the outstanding ones
      whose due date has passed. An invoice is due on its due date and late
      from the day after.

  Dates stay as YYYY-MM-DD text. new Date("2026-03-31") is midnight UTC,
  which is still March 30 in Canada, so parsing would move invoices into
  the wrong month. Day counts are done in UTC on the date parts alone, so a
  daylight saving change can never make a day 23 hours long.

  Money is whole cents (toCents, shared with the GST/HST summary) and only
  whole numbers are added, so totals never drift by a cent.

  Currencies are never added together. Totals are per currency, and a
  sentence that covers more than one currency lists each amount on its own.
*/

import { fmt } from "../../lib/constants";
import { toCents } from "../reports/taxSummary";

export const MONTHS_SHOWN = 12;
export const MAX_INSIGHTS = 4;

// Thresholds for the insight cards. Each one keeps a card from appearing
// when there is too little data for the sentence to mean anything.
export const LATE_DAYS = 30;                // "more than 30 days late"
export const TOP_CLIENT_MIN_SHARE = 0.3;    // a client is worth naming at 30%
export const TOP_CLIENT_MIN_INVOICES = 3;   // paid invoices this year
export const QUARTER_MIN_INVOICES = 2;      // paid invoices in each period compared
export const QUARTER_MIN_CHANGE = 10;       // percent, smaller moves are noise
export const QUARTER_MIN_DAYS = 14;         // days into the quarter before comparing
export const QUIET_MIN_INVOICES = 3;        // a regular client, not a one-off
export const QUIET_MIN_DAYS = 60;           // at least two months without an invoice
export const QUIET_MAX_DAYS = 365;          // older than a year is history, not a nudge
export const BEST_MONTH_MIN_MONTHS = 3;     // months with income before naming a best one

const DAY_MS = 24 * 60 * 60 * 1000;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH_LONG = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const pad2 = (n) => String(n).padStart(2, "0");

// ─── Dates ────────────────────────────────────────────────────────────────────

/** A Date's calendar day in the user's local time zone, as YYYY-MM-DD. */
export function localDay(date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

/*
  The YYYY-MM-DD part of a stored date, or null if it is missing, malformed
  or not a real day (2026-02-30). A timestamp's date part is kept as written,
  with no time zone conversion.
*/
export function parseDay(value) {
  if (typeof value !== "string") return null;
  const day = value.slice(0, 10);
  if (!DAY_RE.test(day)) return null;
  const [y, m, d] = day.split("-").map(Number);
  const check = new Date(Date.UTC(y, m - 1, d));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) return null;
  return day;
}

function requireDay(value) {
  const day = parseDay(value);
  if (!day) throw new RangeError(`Invalid day: ${value}`);
  return day;
}

function dayNumber(day) {
  const [y, m, d] = day.split("-").map(Number);
  return Date.UTC(y, m - 1, d) / DAY_MS;
}

/** Whole calendar days from `from` to `to`. Positive when `to` is later. */
export function daysBetween(from, to) {
  return Math.round(dayNumber(requireDay(to)) - dayNumber(requireDay(from)));
}

/*
  The same day `months` months earlier, clamped to the end of a shorter
  month: May 31 minus 3 months is Feb 28 (or 29 in a leap year).
*/
export function monthsEarlier(day, months) {
  const [y, m, d] = requireDay(day).split("-").map(Number);
  const index = y * 12 + (m - 1) - months;
  const year = Math.floor(index / 12);
  const month = index - year * 12 + 1;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${year}-${pad2(month)}-${pad2(Math.min(d, lastDay))}`;
}

/** "August", or "August 2025" when the day is not in `today`'s year. */
export function monthName(day, today) {
  const d = requireDay(day);
  const name = MONTH_LONG[Number(d.slice(5, 7)) - 1];
  return d.slice(0, 4) === requireDay(today).slice(0, 4) ? name : `${name} ${d.slice(0, 4)}`;
}

/*
  The `count` calendar months ending with today's month, oldest first:
  [{ key: "2026-01", year: 2026, month: 1, short: "Jan", label: "January 2026" }, ...]
*/
export function lastMonths(today, count = MONTHS_SHOWN) {
  const [y, m] = requireDay(today).split("-").map(Number);
  const out = [];
  for (let i = count - 1; i >= 0; i--) {
    const index = y * 12 + (m - 1) - i;
    const year = Math.floor(index / 12);
    const month = index - year * 12 + 1;
    out.push({
      key: `${year}-${pad2(month)}`,
      year,
      month,
      short: MONTH_SHORT[month - 1],
      label: `${MONTH_LONG[month - 1]} ${year}`,
    });
  }
  return out;
}

/** The calendar quarter a day falls in: { year, quarter, start, end, label }. */
export function quarterOf(day) {
  const [y, m] = requireDay(day).split("-").map(Number);
  const quarter = Math.floor((m - 1) / 3) + 1;
  const firstMonth = (quarter - 1) * 3 + 1;
  const lastMonth = firstMonth + 2;
  const lastDay = new Date(Date.UTC(y, lastMonth, 0)).getUTCDate();
  return {
    year: y,
    quarter,
    start: `${y}-${pad2(firstMonth)}-01`,
    end: `${y}-${pad2(lastMonth)}-${pad2(lastDay)}`,
    label: `Q${quarter} ${y}`,
  };
}

/** The quarter before the one `day` falls in. */
export function previousQuarterOf(day) {
  return quarterOf(monthsEarlier(quarterOf(day).start, 3));
}

// ─── Which rows count ─────────────────────────────────────────────────────────

/** An invoice (not a quote) that is not in the trash. */
export function isActiveInvoice(r) {
  return !!r && !r.deleted_at && (r.document_type ?? "invoice") === "invoice";
}

// The receipts function stores CAD when no currency was given.
export function currencyOf(r) {
  return r?.currency || "CAD";
}

const isPaid = (r) => isActiveInvoice(r) && r.status === "paid";
const isOutstanding = (r) => isActiveInvoice(r) && r.status === "sent";
const isIssued = (r) => isPaid(r) || isOutstanding(r);

// Income is the amount before tax, like the sidebar's Revenue.
const incomeCents = (r) => toCents(r.subtotal);
// What the client owes includes tax.
const owedCents = (r) => toCents(r.total);

/*
  Client names are typed by hand, so "Sample Client Co.", "sample client co." and
  "Sample  Client Co. " are the same client. Returns "" for a blank name.
*/
export function clientKey(name) {
  return String(name ?? "").trim().replace(/\s+/g, " ").toLowerCase();
}

const cleanName = (name) => String(name ?? "").trim().replace(/\s+/g, " ");

// ─── Currencies ───────────────────────────────────────────────────────────────

/*
  The currencies the user has sent or been paid in, the one used most first.
  `preferred` (the profile's currency) goes first when it is in use, and is
  the only option for an account with nothing sent yet. Ties go to CAD, then
  A to Z, so the order never jumps around between renders.
*/
export function currencyOptions(receipts, preferred) {
  const counts = new Map();
  for (const r of receipts ?? []) {
    if (!isIssued(r)) continue;
    const c = currencyOf(r);
    counts.set(c, (counts.get(c) ?? 0) + 1);
  }
  if (counts.size === 0) return [preferred || "CAD"];
  const list = [...counts.keys()].sort((a, b) => {
    if (a === preferred) return -1;
    if (b === preferred) return 1;
    if (counts.get(b) !== counts.get(a)) return counts.get(b) - counts.get(a);
    if (a === "CAD") return -1;
    if (b === "CAD") return 1;
    return a.localeCompare(b);
  });
  return list;
}

// ─── Income ───────────────────────────────────────────────────────────────────

/*
  Paid income in one currency for each of the last `months` calendar
  months, oldest first. Each entry is a lastMonths() entry plus
  incomeCents and invoiceCount.
*/
export function monthlyIncome(receipts, { today, currency, months = MONTHS_SHOWN }) {
  const window = lastMonths(today, months);
  const totals = new Map(window.map((m) => [m.key, { incomeCents: 0, invoiceCount: 0 }]));
  for (const r of receipts ?? []) {
    if (!isPaid(r) || currencyOf(r) !== currency) continue;
    const day = parseDay(r.date);
    const slot = day && totals.get(day.slice(0, 7));
    if (!slot) continue;
    slot.incomeCents += incomeCents(r);
    slot.invoiceCount += 1;
  }
  return window.map((m) => ({ ...m, ...totals.get(m.key) }));
}

/*
  The first day of the oldest month and the first day of the month after
  the newest, as YYYY-MM-DD (end exclusive), so other data such as expenses
  can be loaded for exactly the chart's months.
*/
export function monthsRange(months) {
  const first = months[0];
  const last = months[months.length - 1];
  const next = last.month === 12 ? `${last.year + 1}-01` : `${last.year}-${pad2(last.month + 1)}`;
  return { from: `${first.key}-01`, to: `${next}-01` };
}

/*
  Adds expenses and profit to monthlyIncome() entries, for one currency.

  expenseTotals is monthlyExpenseTotals() from the Expenses feature:
  [{ month: "2026-11", currency, totalCents, gstHstCents, ... }].
  An expense counts as what was paid less its GST/HST, since income here is
  before the tax charged. Each month gains expenseCents and profitCents
  (income minus expenses). hasExpenses is false when no expense in this
  currency falls in these months, so the view never shows a "profit" that
  is only income because nothing was recorded.
*/
export function withExpenses(months, expenseTotals, currency) {
  const byMonth = new Map();
  for (const row of expenseTotals ?? []) {
    if ((row?.currency || "CAD") !== currency || typeof row.month !== "string") continue;
    const cents = (Number(row.totalCents) || 0) - (Number(row.gstHstCents) || 0);
    byMonth.set(row.month, (byMonth.get(row.month) ?? 0) + cents);
  }
  const out = months.map((m) => {
    const expenseCents = byMonth.get(m.key) ?? 0;
    return { ...m, expenseCents, profitCents: m.incomeCents - expenseCents };
  });
  return { months: out, hasExpenses: months.some((m) => byMonth.has(m.key)) };
}

/** Paid income in one currency dated from `start` to `end`, both inclusive. */
export function incomeBetween(receipts, { start, end, currency }) {
  let cents = 0;
  let count = 0;
  for (const r of receipts ?? []) {
    if (!isPaid(r) || currencyOf(r) !== currency) continue;
    const day = parseDay(r.date);
    if (!day || day < start || day > end) continue;
    cents += incomeCents(r);
    count += 1;
  }
  return { cents, count };
}

// ─── Outstanding and overdue ──────────────────────────────────────────────────

/** Days past the due date, or 0 when not late (no due date, or due today or later). */
export function daysLate(r, today) {
  const due = parseDay(r?.due_by);
  if (!due) return 0;
  return Math.max(0, daysBetween(due, today));
}

/*
  Sent, unpaid invoices per currency:
  [{ currency, outstandingCents, outstandingCount, overdueCents, overdueCount }]
  Every outstanding invoice counts whatever its date, since an invoice from
  two years ago that was never paid is still owed.
*/
export function outstandingByCurrency(receipts, { today }) {
  const groups = new Map();
  for (const r of receipts ?? []) {
    if (!isOutstanding(r)) continue;
    const currency = currencyOf(r);
    if (!groups.has(currency)) {
      groups.set(currency, { currency, outstandingCents: 0, outstandingCount: 0, overdueCents: 0, overdueCount: 0 });
    }
    const g = groups.get(currency);
    const cents = owedCents(r);
    g.outstandingCents += cents;
    g.outstandingCount += 1;
    if (daysLate(r, today) > 0) {
      g.overdueCents += cents;
      g.overdueCount += 1;
    }
  }
  return [...groups.values()];
}

/*
  Every overdue invoice, all currencies, latest first:
  [{ id, receiptNumber, customerName, currency, totalCents, dueBy, daysLate }]
  Ties go to the larger amount, then the invoice number, so the order is
  stable.
*/
export function overdueInvoices(receipts, { today }) {
  const out = [];
  for (const r of receipts ?? []) {
    if (!isOutstanding(r)) continue;
    const late = daysLate(r, today);
    if (late <= 0) continue;
    out.push({
      id: r.id,
      receiptNumber: r.receipt_number || "",
      customerName: cleanName(r.customer_name),
      currency: currencyOf(r),
      totalCents: owedCents(r),
      dueBy: parseDay(r.due_by),
      daysLate: late,
    });
  }
  return out.sort((a, b) =>
    b.daysLate - a.daysLate
    || b.totalCents - a.totalCents
    || a.receiptNumber.localeCompare(b.receiptNumber)
  );
}

// ─── Clients ──────────────────────────────────────────────────────────────────

/*
  Each client's share of this calendar year's paid income in one currency:
  { year, totalCents, invoiceCount, clients: [{ key, name, cents, count, share }] }
  totalCents is all paid income this year, including invoices with no
  client name, so shares are of the user's whole income. The name shown is
  the spelling on the client's latest invoice.
*/
export function clientShares(receipts, { today, currency }) {
  const year = requireDay(today).slice(0, 4);
  const clients = new Map();
  let totalCents = 0;
  let invoiceCount = 0;
  for (const r of receipts ?? []) {
    if (!isPaid(r) || currencyOf(r) !== currency) continue;
    const day = parseDay(r.date);
    if (!day || day.slice(0, 4) !== year) continue;
    const cents = incomeCents(r);
    totalCents += cents;
    invoiceCount += 1;
    const key = clientKey(r.customer_name);
    if (!key) continue;
    const c = clients.get(key) ?? { key, name: "", lastDay: "", cents: 0, count: 0 };
    c.cents += cents;
    c.count += 1;
    if (day >= c.lastDay) { c.lastDay = day; c.name = cleanName(r.customer_name); }
    clients.set(key, c);
  }
  const list = [...clients.values()]
    .map(({ key, name, cents, count }) => ({ key, name, cents, count, share: totalCents > 0 ? cents / totalCents : 0 }))
    .sort((a, b) => b.cents - a.cents || a.name.localeCompare(b.name));
  return { year: Number(year), totalCents, invoiceCount, clients: list };
}

function median(sorted) {
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/*
  Regular clients who have gone quiet: at least QUIET_MIN_INVOICES sent or
  paid invoices, the latest one between QUIET_MIN_DAYS and QUIET_MAX_DAYS
  ago, and a longer wait than usual (twice their typical gap between
  invoices). A client with a draft on the go is left out, since the user is
  already working on their next invoice.
  [{ key, name, lastDay, daysSince, count }], most regular clients first.
*/
export function quietClients(receipts, { today }) {
  requireDay(today);
  const clients = new Map();
  const drafting = new Set();
  for (const r of receipts ?? []) {
    if (!isActiveInvoice(r)) continue;
    const key = clientKey(r.customer_name);
    if (!key) continue;
    if (r.status === "draft") { drafting.add(key); continue; }
    if (!isIssued(r)) continue;
    const day = parseDay(r.date);
    if (!day) continue;
    const c = clients.get(key) ?? { key, name: "", lastDay: "", days: [] };
    c.days.push(day);
    if (day >= c.lastDay) { c.lastDay = day; c.name = cleanName(r.customer_name); }
    clients.set(key, c);
  }

  const out = [];
  for (const c of clients.values()) {
    if (c.days.length < QUIET_MIN_INVOICES || drafting.has(c.key)) continue;
    const days = [...new Set(c.days)].sort();
    const lastDay = days[days.length - 1];
    const daysSince = daysBetween(lastDay, today);
    if (daysSince < QUIET_MIN_DAYS || daysSince > QUIET_MAX_DAYS) continue;
    const gaps = [];
    for (let i = 1; i < days.length; i++) gaps.push(daysBetween(days[i - 1], days[i]));
    const usualGap = gaps.length ? median(gaps.sort((a, b) => a - b)) : 0;
    if (daysSince < 2 * usualGap) continue;
    out.push({ key: c.key, name: c.name, lastDay, daysSince, count: c.days.length });
  }
  return out.sort((a, b) => b.count - a.count || b.daysSince - a.daysSince || a.name.localeCompare(b.name));
}

// ─── Quarters ─────────────────────────────────────────────────────────────────

/*
  This quarter's paid income against last quarter's, in one currency.
    current            the whole current quarter
    currentToDate      quarter start to today
    previous           the whole previous quarter
    previousToDate     previous quarter start to the same point (today
                       minus 3 months), for a like-for-like comparison
  Each is { cents, count }. daysIn is today's day number in the quarter
  (1 on the first day).
*/
export function quarterComparison(receipts, { today, currency }) {
  const q = quarterOf(today);
  const p = previousQuarterOf(today);
  const samePoint = monthsEarlier(today, 3);
  return {
    currentLabel: q.label,
    previousLabel: p.label,
    daysIn: daysBetween(q.start, today) + 1,
    current: incomeBetween(receipts, { start: q.start, end: q.end, currency }),
    currentToDate: incomeBetween(receipts, { start: q.start, end: today, currency }),
    previous: incomeBetween(receipts, { start: p.start, end: p.end, currency }),
    previousToDate: incomeBetween(receipts, { start: p.start, end: samePoint, currency }),
  };
}

/** Whole-number percent change from `before` to `after`, or null when before is 0. */
export function percentChange(before, after) {
  if (!before) return null;
  return Math.round(((after - before) / before) * 100);
}

// ─── Sentences ────────────────────────────────────────────────────────────────

/*
  Money for a sentence. With `withCode` (the account uses more than one
  currency) the code follows, because CAD and USD both print as "$".
*/
export function moneyText(cents, currency, { withCode = false } = {}) {
  const text = fmt(cents / 100, currency);
  return withCode ? `${text} ${currency}` : text;
}

/** "1 invoice", "3 invoices". */
export function countText(n, one, many) {
  return `${n} ${n === 1 ? one : many}`;
}

/** "a", "a and b", "a, b and c". */
export function joinAnd(items) {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/*
  A share as a whole percent that never claims more than is true: 99.6%
  shows as 99%, not 100%, and anything above zero shows as at least 1%.
*/
export function sharePercent(share) {
  if (share >= 1) return 100;
  if (share <= 0) return 0;
  return Math.min(99, Math.max(1, Math.round(share * 100)));
}

function lateInsight(overdue, { multiCurrency }) {
  const late = overdue.filter((o) => o.daysLate > LATE_DAYS);
  if (late.length === 0) return null;
  const byCurrency = new Map();
  for (const o of late) byCurrency.set(o.currency, (byCurrency.get(o.currency) ?? 0) + o.totalCents);
  const withCode = multiCurrency || byCurrency.size > 1;
  const amounts = joinAnd([...byCurrency].map(([c, cents]) => moneyText(cents, c, { withCode })));
  const text = late.length === 1
    ? `An invoice for ${amounts} is more than ${LATE_DAYS} days late.`
    : `${late.length} invoices are more than ${LATE_DAYS} days late, ${amounts} in total.`;
  return { id: "late", label: "Overdue", text };
}

function topClientInsight(shares, { currency, multiCurrency }) {
  const top = shares.clients[0];
  if (!top || shares.invoiceCount < TOP_CLIENT_MIN_INVOICES) return null;
  if (top.share < TOP_CLIENT_MIN_SHARE) return null;
  const income = multiCurrency ? `your ${currency} income` : "your income";
  const text = top.share >= 1
    ? `All of ${income} this year came from ${top.name}.`
    : `${top.name} is ${sharePercent(top.share)}% of ${income} this year.`;
  return { id: "top-client", label: "Clients", text };
}

function quarterInsight(q, { currency, multiCurrency }) {
  const income = multiCurrency ? `${currency} income` : "Income";
  // Already ahead of the whole of last quarter, even with this one unfinished.
  if (q.previous.count >= QUARTER_MIN_INVOICES && q.current.count >= QUARTER_MIN_INVOICES
      && q.current.cents > q.previous.cents) {
    const change = percentChange(q.previous.cents, q.current.cents);
    if (change >= QUARTER_MIN_CHANGE) {
      return { id: "quarter", label: "Trend", text: `${income} this quarter is up ${change}% on last quarter.` };
    }
  }
  // Otherwise compare like for like: the quarter so far against the same
  // stretch of last quarter. Comparing part of a quarter with a whole one
  // would always look like a drop early on.
  if (q.daysIn < QUARTER_MIN_DAYS) return null;
  if (q.previousToDate.count < QUARTER_MIN_INVOICES || q.currentToDate.count < QUARTER_MIN_INVOICES) return null;
  const change = percentChange(q.previousToDate.cents, q.currentToDate.cents);
  if (change === null || Math.abs(change) < QUARTER_MIN_CHANGE) return null;
  const direction = change > 0 ? "up" : "down";
  return {
    id: "quarter",
    label: "Trend",
    text: `${income} so far this quarter is ${direction} ${Math.abs(change)}% compared with this time last quarter.`,
  };
}

function quietInsight(quiet, { today }) {
  const c = quiet[0];
  if (!c) return null;
  return { id: "quiet", label: "Follow up", text: `You have not invoiced ${c.name} since ${monthName(c.lastDay, today)}.` };
}

function bestMonthInsight(months, { currency, multiCurrency }) {
  const withIncome = months.filter((m) => m.incomeCents > 0);
  if (withIncome.length < BEST_MONTH_MIN_MONTHS) return null;
  const top = Math.max(...withIncome.map((m) => m.incomeCents));
  const best = withIncome.filter((m) => m.incomeCents === top);
  // Two months level at the top: neither one is "the best month".
  if (best.length !== 1) return null;
  const income = moneyText(top, currency, { withCode: multiCurrency });
  return {
    id: "best-month",
    label: "Best month",
    text: `${best[0].label} was your best month in the last ${months.length} months, at ${income} before tax.`,
  };
}

// ─── Everything for the view ──────────────────────────────────────────────────

/*
  summarizeInsights(receipts, { today, currency, currencies }): one object
  with everything the Insights view shows, for one currency.

  {
    today, currency, multiCurrency,
    hasActivity,        // at least one sent or paid invoice, any currency
    months,             // monthlyIncome() for the last 12 months
    thisMonthCents, yearCents,
    outstanding: { cents, count }, overdue: { cents, count },
    overdueList,        // overdueInvoices(), every currency
    insights,           // up to MAX_INSIGHTS { id, label, text }
  }
*/
export function summarizeInsights(receipts, { today, currency, currencies = [currency] }) {
  requireDay(today);
  const multiCurrency = currencies.length > 1;
  const list = receipts ?? [];

  const months = monthlyIncome(list, { today, currency });
  const year = today.slice(0, 4);
  const yearIncome = incomeBetween(list, { start: `${year}-01-01`, end: `${year}-12-31`, currency });
  const owed = outstandingByCurrency(list, { today }).find((g) => g.currency === currency);
  const overdueList = overdueInvoices(list, { today });
  const shares = clientShares(list, { today, currency });
  const quarter = quarterComparison(list, { today, currency });
  const quiet = quietClients(list, { today });

  const insights = [
    lateInsight(overdueList, { multiCurrency }),
    topClientInsight(shares, { currency, multiCurrency }),
    quarterInsight(quarter, { currency, multiCurrency }),
    quietInsight(quiet, { today }),
    bestMonthInsight(months, { currency, multiCurrency }),
  ].filter(Boolean).slice(0, MAX_INSIGHTS);

  return {
    today,
    currency,
    multiCurrency,
    hasActivity: list.some(isIssued),
    months,
    thisMonthCents: months[months.length - 1].incomeCents,
    yearCents: yearIncome.cents,
    outstanding: { cents: owed?.outstandingCents ?? 0, count: owed?.outstandingCount ?? 0 },
    overdue: { cents: owed?.overdueCents ?? 0, count: owed?.overdueCount ?? 0 },
    overdueList,
    insights,
  };
}
