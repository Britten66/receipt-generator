/*
  taxSummary.js: adds up the sales and GST/HST on a user's invoices for one
  calendar quarter or a full calendar year, and the GST/HST paid on their
  expenses in the same period, so the net figure can be shown.

  Pure functions only: no React, no network, and no reading the clock unless
  a date is passed in. Every rule here is unit tested in
  __tests__/logic/tax-summary.test.js.

  What counts toward the summary:
    - Invoices only. A quote is not a sale. Rows saved before quotes existed
      (migration 020) have no document_type, and those are invoices.
    - Sent and paid invoices only. A draft was never issued and a voided
      invoice was cancelled, so neither one charged the client any tax.
    - Nothing in the trash. Deleting an invoice sets deleted_at (soft delete).
    - Dated inside the period. The basis is the invoice date, not when the
      row was created, because the invoice date is what the client and the
      CRA see on the invoice.

  Money is turned into whole cents once per invoice and only whole numbers
  are added after that. Adding dollars as floats drifts: 0.1 + 0.2 is
  0.30000000000000004, and over a few hundred invoices that can move a total
  by a cent.

  Currencies are never mixed. CAD and USD each get their own groups and
  totals, because a sum of both is a number that means nothing.
*/

export const TAX_SUMMARY_NOTE =
  "For your records. Check these amounts with your accountant or the CRA before filing.";

export const SCOPE_NOTE =
  "Sent and paid invoices, by invoice date. Drafts, quotes, voided and deleted invoices are left out.";

// ─── Periods ──────────────────────────────────────────────────────────────────

// Calendar quarters. The end days are written out instead of computed so
// anyone reading this can check them at a glance.
export const QUARTERS = [
  { quarter: 1, label: "Q1", months: "Jan to Mar", start: "01-01", end: "03-31" },
  { quarter: 2, label: "Q2", months: "Apr to Jun", start: "04-01", end: "06-30" },
  { quarter: 3, label: "Q3", months: "Jul to Sep", start: "07-01", end: "09-30" },
  { quarter: 4, label: "Q4", months: "Oct to Dec", start: "10-01", end: "12-31" },
];

// A period is { year, quarter } where quarter is 1 to 4, or null for the
// full year. Anything else is a bug in the caller, so fail loudly rather
// than quietly report the wrong months.
function findQuarter({ year, quarter }) {
  if (!Number.isInteger(year)) throw new RangeError(`Invalid year: ${year}`);
  if (quarter == null) return null;
  const q = QUARTERS.find((x) => x.quarter === quarter);
  if (!q) throw new RangeError(`Invalid quarter: ${quarter}`);
  return q;
}

/** The calendar quarter that `date` falls in, using the user's local time. */
export function currentQuarter(date = new Date()) {
  return { year: date.getFullYear(), quarter: Math.floor(date.getMonth() / 3) + 1 };
}

/** First and last day of the period as YYYY-MM-DD, both inclusive. */
export function periodRange(period) {
  const q = findQuarter(period);
  return q
    ? { start: `${period.year}-${q.start}`, end: `${period.year}-${q.end}` }
    : { start: `${period.year}-01-01`, end: `${period.year}-12-31` };
}

/** "Q4 2026 (Oct to Dec)" or "Full year 2026". */
export function periodLabel(period) {
  const q = findQuarter(period);
  return q ? `${q.label} ${period.year} (${q.months})` : `Full year ${period.year}`;
}

// The invoice date as YYYY-MM-DD, or null if it is missing or malformed.
// Kept as text on purpose: new Date("2026-03-31") is midnight UTC, which is
// still March 30 in Canada, and would push the invoice into the wrong
// quarter. Comparing the date strings has no time zone at all.
function invoiceDay(invoice) {
  const day = typeof invoice.date === "string" ? invoice.date.slice(0, 10) : "";
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : null;
}

// ─── Money ────────────────────────────────────────────────────────────────────

/*
  Rounds an amount to whole cents, half up, exactly the way the invoice
  screens and PDF print it (they use toLocaleString with 2 decimals).

  It works on the number's digits instead of multiplying by 100, because
  the multiplication itself drifts: 1.005 * 100 is 100.49999999999999, so
  Math.round gives 100 while the invoice shows $1.01. Reading the digits
  gives 101, the same as the invoice.
*/
export function toCents(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || Math.abs(n) < 0.005) return 0;
  // Never exponent notation here: small values returned above, and the
  // receipts function caps amounts at 999,999,999.
  const [whole, fraction = ""] = String(Math.abs(n)).split(".");
  const digits = fraction.padEnd(3, "0");
  let cents = Number(whole) * 100 + Number(digits.slice(0, 2));
  if (Number(digits[2]) >= 5) cents += 1;
  return n < 0 ? -cents : cents;
}

/** Whole cents to a plain decimal string for files: 123456 -> "1234.56". */
export function centsToDecimal(cents) {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

// ─── Tax rate ─────────────────────────────────────────────────────────────────

// Rates Canadian businesses commonly charge as a single tax line: GST 5%,
// HST 13% (ON), 14% (NS), 15% (NB, NL, PE), and GST plus provincial tax
// charged together: 11% (SK), 12% (BC, MB), 14.975% (QC).
const COMMON_RATES = [5, 11, 12, 13, 14, 14.975, 15];

/*
  Invoices store the tax amount, not the rate, so the rate is worked out
  from tax / subtotal. Once tax is rounded to the cent that ratio is rarely
  clean (13% of $33.33 is $4.33, a ratio of 12.991%), so this picks the
  rate that explains the invoice exactly:
    1. The nearest common rate, if charging it on this subtotal gives this
       exact tax. That keeps Quebec's 14.975% from splitting into a separate
       14.98% row on small invoices.
    2. Otherwise the simplest percentage (0 to 3 decimals) that does.
    3. Otherwise the ratio rounded to 3 decimals.
  "Gives this exact tax" uses the same sum the invoice form does:
  subtotal * (rate / 100), rounded to the cent.

  Returns 0 for an invoice with no tax, and null when there is tax but no
  subtotal to divide by.
*/
export function inferTaxRate(subtotal, tax) {
  const taxCents = toCents(tax);
  if (taxCents === 0) return 0;
  const sub = Number(subtotal) || 0;
  if (toCents(sub) === 0) return null;

  const ratio = (Number(tax) / sub) * 100;
  const explainsTax = (rate) => toCents(sub * (rate / 100)) === taxCents;

  const nearest = COMMON_RATES.reduce((best, rate) =>
    Math.abs(rate - ratio) < Math.abs(best - ratio) ? rate : best
  );
  if (explainsTax(nearest)) return nearest;

  for (let places = 0; places <= 3; places++) {
    const rate = Number(ratio.toFixed(places));
    if (explainsTax(rate)) return rate;
  }
  return Number(ratio.toFixed(3));
}

/** "13%", "14.975%", "No tax (0%)", or "Rate unknown". */
export function rateLabel(rate) {
  if (rate === null) return "Rate unknown";
  if (rate === 0) return "No tax (0%)";
  return `${rate}%`;
}

// ─── Summary ──────────────────────────────────────────────────────────────────

function countsTowardTax(invoice) {
  if (!invoice || invoice.deleted_at) return false;
  if ((invoice.document_type ?? "invoice") !== "invoice") return false;
  return invoice.status === "sent" || invoice.status === "paid";
}

const emptyTotals = () => ({ count: 0, subtotalCents: 0, taxCents: 0, totalCents: 0 });

function addTo(totals, amounts) {
  totals.count += 1;
  totals.subtotalCents += amounts.subtotalCents;
  totals.taxCents += amounts.taxCents;
  totals.totalCents += amounts.totalCents;
}

// CAD first since that is what most users file in, then the rest A to Z.
function byCurrency(a, b) {
  if (a.currency === b.currency) return 0;
  if (a.currency === "CAD") return -1;
  if (b.currency === "CAD") return 1;
  return a.currency.localeCompare(b.currency);
}

// Lowest rate first, "Rate unknown" last.
function byRate(a, b) {
  if (a.rate === null) return 1;
  if (b.rate === null) return -1;
  return a.rate - b.rate;
}

/*
  summarizeTax(invoices, period): the whole report in one object.

  {
    period: { year, quarter, start, end, label },
    invoiceCount,                      // invoices that counted, all currencies
    currencies: [{
      currency: "CAD",
      rates:  [{ rate, label, count, subtotalCents, taxCents, totalCents }],
      totals: { count, subtotalCents, taxCents, totalCents },   // all rates
      paid:   { ...same },             // status "paid"
      unpaid: { ...same },             // status "sent", still owed
    }],
  }

  Each figure is the invoice's own stored subtotal, tax and total rounded to
  the cent, so every row matches what was on the invoices themselves.

  With `expenses` (an array, even an empty one) the summary also gets:
    expenseCount,                      // expenses dated in the period
    gstHst: [{ currency, invoiceCount, collectedCents,
               expenseCount, paidCents, netCents }]
  See netGstHst() below. Without it, gstHst is null and the report covers
  invoices only, for example when the expenses could not be loaded.
*/
export function summarizeTax(invoices, period, expenses) {
  const { start, end } = periodRange(period);
  const groups = new Map();
  let invoiceCount = 0;

  for (const invoice of invoices ?? []) {
    if (!countsTowardTax(invoice)) continue;
    const day = invoiceDay(invoice);
    if (!day || day < start || day > end) continue;

    const amounts = {
      subtotalCents: toCents(invoice.subtotal),
      taxCents: toCents(invoice.tax),
      totalCents: toCents(invoice.total),
    };
    // The receipts function stores CAD when no currency was given.
    const currency = invoice.currency || "CAD";
    if (!groups.has(currency)) {
      groups.set(currency, { currency, rates: new Map(), totals: emptyTotals(), paid: emptyTotals(), unpaid: emptyTotals() });
    }
    const group = groups.get(currency);

    const rate = inferTaxRate(invoice.subtotal, invoice.tax);
    if (!group.rates.has(rate)) {
      group.rates.set(rate, { rate, label: rateLabel(rate), ...emptyTotals() });
    }
    addTo(group.rates.get(rate), amounts);
    addTo(group.totals, amounts);
    addTo(invoice.status === "paid" ? group.paid : group.unpaid, amounts);
    invoiceCount += 1;
  }

  const summary = {
    period: { year: period.year, quarter: period.quarter ?? null, start, end, label: periodLabel(period) },
    invoiceCount,
    currencies: [...groups.values()]
      .sort(byCurrency)
      .map((group) => ({ ...group, rates: [...group.rates.values()].sort(byRate) })),
    gstHst: null,
  };
  if (Array.isArray(expenses)) {
    const spent = summarizeExpenseTax(expenses, period);
    summary.expenseCount = spent.expenseCount;
    summary.gstHst = netGstHst(summary, spent);
  }
  return summary;
}

// ─── Expenses and net GST/HST ─────────────────────────────────────────────────

export const NET_NOTE =
  "Net GST/HST is the tax charged on your invoices minus the GST/HST paid on your expenses. If your invoices charged PST or QST, it is in the first amount.";

export const NET_LABELS = {
  collected: "Tax charged on invoices",
  paid: "GST/HST paid on expenses",
  net: "Net GST/HST (collected minus paid)",
};

// The collected, paid and net rows for one currency, in the order the
// screen, the CSV and the PDF all show them. count is null for the net row,
// which is not a count of anything.
export function netRows(row) {
  return [
    { label: NET_LABELS.collected, count: row.invoiceCount, cents: row.collectedCents },
    { label: NET_LABELS.paid, count: row.expenseCount, cents: row.paidCents },
    { label: NET_LABELS.net, count: null, cents: row.netCents },
  ];
}

/*
  summarizeExpenseTax(expenses, period): GST/HST paid on expenses dated in
  the period, per currency.

  { expenseCount, currencies: [{ currency, count, gstHstCents, otherTaxCents, totalCents }] }

  Every expense dated in the period counts. Only gst_hst goes toward the net
  figure: PST, QST and the like (other_tax) are provincial and are kept apart.
*/
export function summarizeExpenseTax(expenses, period) {
  const { start, end } = periodRange(period);
  const groups = new Map();
  let expenseCount = 0;

  for (const expense of expenses ?? []) {
    if (!expense || expense.deleted_at) continue;
    const day = invoiceDay(expense);
    if (!day || day < start || day > end) continue;
    // The expenses table stores CAD when no currency was given.
    const currency = expense.currency || "CAD";
    if (!groups.has(currency)) {
      groups.set(currency, { currency, count: 0, gstHstCents: 0, otherTaxCents: 0, totalCents: 0 });
    }
    const group = groups.get(currency);
    group.count += 1;
    group.gstHstCents += toCents(expense.gst_hst);
    group.otherTaxCents += toCents(expense.other_tax);
    group.totalCents += toCents(expense.total);
    expenseCount += 1;
  }

  return { expenseCount, currencies: [...groups.values()].sort(byCurrency) };
}

/*
  netGstHst(invoiceSummary, expenseSummary): one row per currency that has
  invoices or expenses in the period, CAD first.

    collectedCents  tax charged on the period's sent and paid invoices
    paidCents       GST/HST paid on the period's expenses
    netCents        collected minus paid. Below zero when more was paid
                    than collected.

  Currencies are never mixed: USD expenses only ever come off USD invoices.
*/
export function netGstHst(invoiceSummary, expenseSummary) {
  const rows = new Map();
  const row = (currency) => {
    if (!rows.has(currency)) {
      rows.set(currency, { currency, invoiceCount: 0, collectedCents: 0, expenseCount: 0, paidCents: 0 });
    }
    return rows.get(currency);
  };
  for (const group of invoiceSummary.currencies) {
    const r = row(group.currency);
    r.invoiceCount = group.totals.count;
    r.collectedCents = group.totals.taxCents;
  }
  for (const group of expenseSummary.currencies) {
    const r = row(group.currency);
    r.expenseCount = group.count;
    r.paidCents = group.gstHstCents;
  }
  return [...rows.values()]
    .map((r) => ({ ...r, netCents: r.collectedCents - r.paidCents }))
    .sort(byCurrency);
}
