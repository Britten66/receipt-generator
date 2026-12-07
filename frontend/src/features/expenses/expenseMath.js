/*
  expenseMath.js: the rules behind the Expenses screen, kept apart from React
  and the network so they can be tested on their own
  (__tests__/logic/expense-math.test.js).

    - reading money typed into the form ("$1,234.56", "12,50")
    - checking a form before it is saved, with the same limits as the
      database (migration 027), so a save never fails on a rule the form
      could have caught
    - grouping expenses by month with each month's totals
    - monthly totals for the Insights view (monthlyExpenseTotals)
    - the CSV export
    - the size a photo is shrunk to before upload

  Money is whole cents and only whole numbers are added (toCents from the
  GST/HST summary), so totals never drift by a cent. Currencies are never
  added together. Dates stay as YYYY-MM-DD text, so no time zone can move an
  expense into another month.
*/

import { CURRENCY_SYMBOLS, fmt } from "../../lib/constants";
import { centsToDecimal, toCents } from "../reports/taxSummary";

// Same limits as the check constraints in migration 027.
export const LIMITS = {
  vendor: 120,
  category: 60,
  description: 1000,
  maxCents: 10_000_000 * 100, // amounts must stay below ten million
};

export const CURRENCIES = Object.keys(CURRENCY_SYMBOLS);

// A short list so expenses can be sorted later. Saved as plain text, so the
// list can change without touching old expenses.
export const CATEGORIES = [
  "Advertising",
  "Bank and card fees",
  "Fuel",
  "Insurance",
  "Meals",
  "Office supplies",
  "Phone and internet",
  "Professional fees",
  "Rent",
  "Software and subscriptions",
  "Supplies and materials",
  "Tools and equipment",
  "Travel",
  "Vehicle",
  "Other",
];

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

// YYYY-MM-DD that is a day on the calendar (no February 30).
function isRealDay(s) {
  if (!DAY_RE.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

// ─── Money in the form ────────────────────────────────────────────────────────

/*
  What someone typed in an amount field, in whole cents.
    ""           null (left blank)
    "12" "12.5" "$1,234.56" "1 234,56" "12,50 $"   the amount
    anything else, or a negative amount             NaN
*/
export function parseMoneyInput(value) {
  let s = String(value ?? "").replace(/[\s\u00a0$]/g, "").replace(/^CAD|CAD$/i, "");
  if (s === "") return null;
  if (/^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(s)) s = s.replace(/,/g, "");
  else if (/^\d+,\d{1,2}$/.test(s)) s = s.replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return NaN;
  const [whole, fraction = ""] = s.split(".");
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return Number.isSafeInteger(cents) ? cents : NaN;
}

/** Cents back to what the form shows: 1250 -> "12.50", null -> "". */
export function centsToInput(cents) {
  return cents === null || cents === undefined || Number.isNaN(cents) ? "" : centsToDecimal(cents);
}

/** "$12.50", or "-$3.00" for a negative amount (fmt alone gives "$-3.00"). */
export function money(cents, currency) {
  const text = fmt(Math.abs(cents) / 100, currency);
  return cents < 0 ? `-${text}` : text;
}

// ─── The form ─────────────────────────────────────────────────────────────────

/** Today in the person's own time zone, as YYYY-MM-DD. */
export function localToday(now = new Date()) {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

export function emptyForm({ currency = "CAD", today = localToday() } = {}) {
  return {
    date: today, vendor: "", category: "", description: "",
    subtotal: "", gst_hst: "", other_tax: "", total: "",
    currency: CURRENCIES.includes(currency) ? currency : "CAD",
  };
}

/** A saved expense, as form text. */
export function formFromExpense(e) {
  const amount = (v) => (v === null || v === undefined || v === "" ? "" : centsToDecimal(toCents(v)));
  return {
    date: e.date ?? "",
    vendor: e.vendor ?? "",
    category: e.category ?? "",
    description: e.description ?? "",
    subtotal: amount(e.subtotal),
    gst_hst: amount(e.gst_hst),
    other_tax: amount(e.other_tax),
    total: amount(e.total),
    currency: e.currency || "CAD",
  };
}

const SCAN_FIELDS = {
  vendor: "vendor", date: "date", subtotal: "subtotal",
  gstHst: "gst_hst", otherTax: "other_tax", total: "total",
};

/*
  Puts what parseReceiptText() read into the form. A field the person has
  already typed in (listed in `touched`) is never overwritten, because they
  may start typing while the receipt is still being read.
  Returns the new form and the names of the fields that were filled.
*/
export function applyScan(form, scan, touched = new Set()) {
  const next = { ...form };
  const filled = [];
  for (const [from, field] of Object.entries(SCAN_FIELDS)) {
    const value = scan?.[from];
    if (value === null || value === undefined || touched.has(field)) continue;
    next[field] = typeof value === "number" ? centsToDecimal(Math.round(value * 100)) : String(value);
    filled.push(field);
  }
  return { form: next, filled };
}

const AMOUNT_FIELDS = [
  ["subtotal", "Subtotal"],
  ["gst_hst", "GST/HST paid"],
  ["other_tax", "Other tax"],
  ["total", "Total"],
];

/*
  Checks a form and turns it into the row to save.
  Returns { errors, values }. errors maps a field name to a plain message;
  values is only complete when there are no errors. Amounts go to the
  database as decimal text ("12.50") so no float rounding is involved.
*/
export function validateExpenseForm(form) {
  const errors = {};
  const values = {};

  const date = String(form.date ?? "").trim();
  if (!date) errors.date = "Enter the date on the receipt.";
  else if (!isRealDay(date) || date < "2000-01-01" || date > "2099-12-31") {
    errors.date = "Enter a real date between 2000 and 2099.";
  } else values.date = date;

  for (const [field, label] of AMOUNT_FIELDS) {
    const cents = parseMoneyInput(form[field]);
    if (cents === null) {
      if (field === "total") errors.total = "Enter the total you paid.";
      else values[field] = field === "subtotal" ? null : "0.00";
    } else if (Number.isNaN(cents)) {
      errors[field] = `${label} must be an amount like 12.50.`;
    } else if (cents >= LIMITS.maxCents) {
      errors[field] = `${label} must be less than 10,000,000.`;
    } else {
      values[field] = centsToDecimal(cents);
    }
  }

  for (const field of ["vendor", "category", "description"]) {
    const text = String(form[field] ?? "").trim();
    if (text.length > LIMITS[field]) errors[field] = `Keep this under ${LIMITS[field] + 1} characters.`;
    else values[field] = text || null;
  }

  const currency = String(form.currency ?? "").toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) errors.currency = "Choose a currency.";
  else values.currency = currency;

  return { errors, values };
}

/*
  When subtotal, taxes and total are all filled in but do not add up, the
  sum they do make, in cents. Otherwise null. Only a hint: a tip, a deposit
  or a gift card can make a real receipt look like this.
*/
export function addUpMismatch(form) {
  const subtotal = parseMoneyInput(form.subtotal);
  const total = parseMoneyInput(form.total);
  const gst = parseMoneyInput(form.gst_hst) ?? 0;
  const other = parseMoneyInput(form.other_tax) ?? 0;
  if ([subtotal, total, gst, other].some((n) => n === null || Number.isNaN(n))) return null;
  const sum = subtotal + gst + other;
  return sum === total ? null : sum;
}

// ─── Lists and totals ─────────────────────────────────────────────────────────

function expenseDay(e) {
  const day = typeof e?.date === "string" ? e.date.slice(0, 10) : "";
  return DAY_RE.test(day) ? day : null;
}

// CAD first since that is what most users file in, then the rest A to Z.
function byCurrency(a, b) {
  if (a.currency === b.currency) return 0;
  if (a.currency === "CAD") return -1;
  if (b.currency === "CAD") return 1;
  return a.currency.localeCompare(b.currency);
}

/** "2026-11" -> "November 2026". */
export function monthLabel(key) {
  const [year, month] = key.split("-").map(Number);
  return `${MONTH_NAMES[month - 1]} ${year}`;
}

/*
  monthlyExpenseTotals(expenses): one entry per month and currency, oldest
  month first, for charts such as the Insights view.

    [{ month: "2026-11", currency: "CAD", count, totalCents, gstHstCents, otherTaxCents }]

  totalCents is what was paid, taxes included. gstHstCents is the GST/HST
  paid. Expenses with no usable date are left out. Pass the expenses for
  the months you want; nothing here reads the clock.
*/
export function monthlyExpenseTotals(expenses) {
  const rows = new Map();
  for (const e of expenses ?? []) {
    const day = expenseDay(e);
    if (!day) continue;
    const month = day.slice(0, 7);
    const currency = e.currency || "CAD";
    const key = `${month}|${currency}`;
    if (!rows.has(key)) rows.set(key, { month, currency, count: 0, totalCents: 0, gstHstCents: 0, otherTaxCents: 0 });
    const row = rows.get(key);
    row.count += 1;
    row.totalCents += toCents(e.total);
    row.gstHstCents += toCents(e.gst_hst);
    row.otherTaxCents += toCents(e.other_tax);
  }
  return [...rows.values()].sort((a, b) => (a.month === b.month ? byCurrency(a, b) : a.month < b.month ? -1 : 1));
}

/*
  The list on screen: newest month first, each month's expenses newest
  first, with totals per currency.

    [{ key: "2026-11", label: "November 2026", items: [...],
       totals: [{ currency, count, totalCents, gstHstCents }] }]
*/
export function groupExpensesByMonth(expenses) {
  const months = new Map();
  for (const e of expenses ?? []) {
    const day = expenseDay(e);
    if (!day) continue;
    const key = day.slice(0, 7);
    if (!months.has(key)) months.set(key, []);
    months.get(key).push(e);
  }
  const totalsByMonth = new Map();
  for (const r of monthlyExpenseTotals(expenses)) {
    if (!totalsByMonth.has(r.month)) totalsByMonth.set(r.month, []);
    totalsByMonth.get(r.month).push({ currency: r.currency, count: r.count, totalCents: r.totalCents, gstHstCents: r.gstHstCents });
  }
  const newestFirst = (a, b) => {
    const da = expenseDay(a);
    const db = expenseDay(b);
    if (da !== db) return da < db ? 1 : -1;
    return String(b.created_at ?? "").localeCompare(String(a.created_at ?? ""));
  };
  return [...months.entries()]
    .sort(([a], [b]) => (a < b ? 1 : -1))
    .map(([key, items]) => ({
      key,
      label: monthLabel(key),
      items: [...items].sort(newestFirst),
      totals: totalsByMonth.get(key) ?? [],
    }));
}

// ─── CSV ──────────────────────────────────────────────────────────────────────

// Quoted (RFC 4180). Text a spreadsheet would run as a formula (starting
// with = + - @) gets a leading apostrophe, so a vendor name read off a
// receipt can never become a formula in Excel.
function cell(v) {
  let s = String(v ?? "");
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

const amountCell = (v) => (v === null || v === undefined || v === "" ? "" : centsToDecimal(toCents(v)));

export const EXPENSE_CSV_HEADERS = [
  "Date", "Vendor", "Category", "Description",
  "Subtotal", "GST/HST paid", "Other tax (PST, QST)", "Total", "Currency", "Receipt photo",
];

/** Every expense, oldest first, one row each. CRLF line ends for Excel. */
export function buildExpensesCsv(expenses) {
  const rows = [...(expenses ?? [])].sort((a, b) => {
    const da = expenseDay(a) ?? "";
    const db = expenseDay(b) ?? "";
    return da === db ? String(a.created_at ?? "").localeCompare(String(b.created_at ?? "")) : da < db ? -1 : 1;
  });
  const lines = [EXPENSE_CSV_HEADERS.map(cell).join(",")];
  for (const e of rows) {
    lines.push([
      cell(e.date ?? ""),
      cell(e.vendor ?? ""),
      cell(e.category ?? ""),
      cell(e.description ?? ""),
      cell(amountCell(e.subtotal)),
      cell(amountCell(e.gst_hst ?? 0)),
      cell(amountCell(e.other_tax ?? 0)),
      cell(amountCell(e.total)),
      cell(e.currency || "CAD"),
      cell(e.receipt_path ? "Yes" : "No"),
    ].join(","));
  }
  return lines.join("\r\n");
}

// ─── Photos ───────────────────────────────────────────────────────────────────

/*
  The size a photo is drawn at so its longest side is at most `max` pixels,
  keeping its shape. Never makes a photo bigger.
*/
export function fitWithin(width, height, max) {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const scale = Math.min(1, max / Math.max(w, h));
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
}
