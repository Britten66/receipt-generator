/*
  ══════════════════════════════════════════════════════════════════════════════
  LOGIC TEST: Insights numbers and sentences
  File: logic/insights-math.test.js
  ══════════════════════════════════════════════════════════════════════════════

  WHY THIS MATTERS:
  ─────────────────
  Insights tells a user how their business is doing. Every number has to
  match their invoices, every sentence has to be true, and a sentence has to
  stay hidden when there is too little data for it to mean anything.

  WHAT WE VERIFY:
  ───────────────
  1.  Local dates, no time zone slip, real days only, DST-proof day counts
  2.  Month and quarter windows, including year boundaries and leap years
  3.  Only invoices count: no quotes, drafts, voided or deleted rows
  4.  Income is paid invoices by invoice date, before tax, in whole cents
  5.  Outstanding and overdue per currency, CAD and USD never added
  6.  Overdue list sorted by days late, then amount
  7.  Client shares of this year's income, names matched loosely
  8.  Quiet regular clients, and the cases that must not be flagged
  9.  Quarter comparison, like for like when the quarter is unfinished
  10. Each insight sentence, its wording, and when it is hidden
  11. The free Example's sample numbers agree with each other
  ══════════════════════════════════════════════════════════════════════════════
*/

import { describe, it, expect } from "vitest";
import {
  localDay, parseDay, daysBetween, monthsEarlier, monthName, lastMonths,
  quarterOf, previousQuarterOf, isActiveInvoice, currencyOf, clientKey,
  currencyOptions, monthlyIncome, incomeBetween, daysLate, outstandingByCurrency,
  overdueInvoices, clientShares, quietClients, quarterComparison, percentChange,
  moneyText, countText, joinAnd, sharePercent, summarizeInsights,
  monthsRange, withExpenses, MAX_INSIGHTS,
} from "../../features/insights/insightsMath";
import {
  SAMPLE_MONTHS, SAMPLE_OVERDUE, SAMPLE_STATS, SAMPLE_INSIGHTS,
} from "../../features/insights/insightsSample";

const TODAY = "2026-12-06";

let nextId = 1;
function inv(overrides = {}) {
  return {
    id: `r${nextId++}`,
    document_type: "invoice",
    status: "paid",
    date: "2026-11-10",
    currency: "CAD",
    subtotal: 100,
    tax: 13,
    total: 113,
    customer_name: "Client",
    deleted_at: null,
    ...overrides,
  };
}

const insight = (summary, id) => summary.insights.find((i) => i.id === id);

// ─── Dates ────────────────────────────────────────────────────────────────────

describe("dates", () => {
  it("localDay uses the local calendar day, even late at night", () => {
    expect(localDay(new Date(2026, 0, 5))).toBe("2026-01-05");
    expect(localDay(new Date(2026, 2, 31, 23, 59, 59))).toBe("2026-03-31");
    expect(localDay(new Date(2026, 11, 31, 0, 0, 1))).toBe("2026-12-31");
  });

  it("parseDay keeps the written date with no time zone conversion", () => {
    expect(parseDay("2026-03-31")).toBe("2026-03-31");
    expect(parseDay("2026-03-31T23:30:00-07:00")).toBe("2026-03-31");
    expect(parseDay("2026-04-01T02:00:00Z")).toBe("2026-04-01");
  });

  it("parseDay rejects missing, malformed and impossible dates", () => {
    expect(parseDay(null)).toBeNull();
    expect(parseDay(undefined)).toBeNull();
    expect(parseDay(20260331)).toBeNull();
    expect(parseDay("")).toBeNull();
    expect(parseDay("31/03/2026")).toBeNull();
    expect(parseDay("2026-3-31")).toBeNull();
    expect(parseDay("2026-02-30")).toBeNull();
    expect(parseDay("2026-13-01")).toBeNull();
    expect(parseDay("2026-02-29")).toBeNull();
    expect(parseDay("2024-02-29")).toBe("2024-02-29");
  });

  it("daysBetween counts calendar days, unaffected by daylight saving", () => {
    expect(daysBetween("2026-12-06", "2026-12-06")).toBe(0);
    expect(daysBetween("2026-12-05", "2026-12-06")).toBe(1);
    expect(daysBetween("2026-12-06", "2026-12-05")).toBe(-1);
    // Clocks go forward on March 8, 2026 and back on November 1, 2026.
    expect(daysBetween("2026-03-07", "2026-03-09")).toBe(2);
    expect(daysBetween("2026-10-31", "2026-11-02")).toBe(2);
    expect(daysBetween("2025-12-31", "2026-01-01")).toBe(1);
    expect(daysBetween("2024-02-28", "2024-03-01")).toBe(2);
    expect(daysBetween("2026-01-01", "2027-01-01")).toBe(365);
  });

  it("daysBetween refuses a bad date instead of guessing", () => {
    expect(() => daysBetween("nope", TODAY)).toThrow(RangeError);
    expect(() => daysBetween(TODAY, "2026-02-30")).toThrow(RangeError);
  });

  it("monthsEarlier keeps the day and clamps to shorter months", () => {
    expect(monthsEarlier("2026-12-06", 3)).toBe("2026-09-06");
    expect(monthsEarlier("2026-05-31", 3)).toBe("2026-02-28");
    expect(monthsEarlier("2024-05-31", 3)).toBe("2024-02-29");
    expect(monthsEarlier("2026-02-15", 3)).toBe("2025-11-15");
    expect(monthsEarlier("2026-12-31", 3)).toBe("2026-09-30");
    expect(monthsEarlier("2026-07-10", 0)).toBe("2026-07-10");
  });

  it("monthName adds the year only when it is not this year", () => {
    expect(monthName("2026-08-14", TODAY)).toBe("August");
    expect(monthName("2025-08-14", TODAY)).toBe("August 2025");
    expect(monthName("2025-10-01", "2026-03-01")).toBe("October 2025");
  });

  it("lastMonths gives the 12 months ending this month, oldest first", () => {
    const months = lastMonths(TODAY);
    expect(months).toHaveLength(12);
    expect(months[0]).toEqual({ key: "2026-01", year: 2026, month: 1, short: "Jan", label: "January 2026" });
    expect(months[11]).toEqual({ key: "2026-12", year: 2026, month: 12, short: "Dec", label: "December 2026" });
  });

  it("lastMonths crosses the year boundary", () => {
    const months = lastMonths("2026-03-15");
    expect(months.map((m) => m.key)).toEqual([
      "2025-04", "2025-05", "2025-06", "2025-07", "2025-08", "2025-09",
      "2025-10", "2025-11", "2025-12", "2026-01", "2026-02", "2026-03",
    ]);
    expect(lastMonths("2026-01-01", 2).map((m) => m.label)).toEqual(["December 2025", "January 2026"]);
  });

  it("quarterOf and previousQuarterOf give inclusive calendar quarters", () => {
    expect(quarterOf(TODAY)).toEqual({ year: 2026, quarter: 4, start: "2026-10-01", end: "2026-12-31", label: "Q4 2026" });
    expect(quarterOf("2026-02-10")).toMatchObject({ quarter: 1, start: "2026-01-01", end: "2026-03-31" });
    expect(quarterOf("2026-06-30")).toMatchObject({ quarter: 2, start: "2026-04-01", end: "2026-06-30" });
    expect(quarterOf("2026-07-01")).toMatchObject({ quarter: 3, start: "2026-07-01", end: "2026-09-30" });
    expect(previousQuarterOf(TODAY)).toMatchObject({ label: "Q3 2026", start: "2026-07-01", end: "2026-09-30" });
    expect(previousQuarterOf("2026-02-10")).toMatchObject({ label: "Q4 2025", start: "2025-10-01", end: "2025-12-31" });
  });
});

// ─── Which rows count ─────────────────────────────────────────────────────────

describe("which rows count", () => {
  it("isActiveInvoice keeps invoices and old rows with no type, not quotes or trash", () => {
    expect(isActiveInvoice(inv())).toBe(true);
    expect(isActiveInvoice(inv({ document_type: undefined }))).toBe(true);
    expect(isActiveInvoice(inv({ document_type: null }))).toBe(true);
    expect(isActiveInvoice(inv({ document_type: "quote" }))).toBe(false);
    expect(isActiveInvoice(inv({ deleted_at: "2026-11-11T10:00:00Z" }))).toBe(false);
    expect(isActiveInvoice(null)).toBe(false);
  });

  it("currencyOf falls back to CAD like the receipts function", () => {
    expect(currencyOf(inv({ currency: "USD" }))).toBe("USD");
    expect(currencyOf(inv({ currency: null }))).toBe("CAD");
    expect(currencyOf(inv({ currency: "" }))).toBe("CAD");
  });

  it("clientKey matches names regardless of case and spacing", () => {
    expect(clientKey("  Sample   Client Co. ")).toBe("sample client co.");
    expect(clientKey("SAMPLE CLIENT CO.")).toBe(clientKey("sample client co."));
    expect(clientKey("")).toBe("");
    expect(clientKey(null)).toBe("");
  });
});

// ─── Currencies ───────────────────────────────────────────────────────────────

describe("currencyOptions", () => {
  it("offers the profile currency, or CAD, when nothing is sent yet", () => {
    expect(currencyOptions([], "USD")).toEqual(["USD"]);
    expect(currencyOptions([], undefined)).toEqual(["CAD"]);
    expect(currencyOptions([inv({ status: "draft", currency: "EUR" })], "CAD")).toEqual(["CAD"]);
  });

  it("lists currencies in use, most used first, the preferred one first", () => {
    const receipts = [
      inv({ currency: "USD" }), inv({ currency: "USD", status: "sent" }),
      inv({ currency: "CAD" }),
      inv({ currency: "EUR", document_type: "quote", status: "sent" }),
      inv({ currency: "GBP", status: "voided" }),
    ];
    expect(currencyOptions(receipts, undefined)).toEqual(["USD", "CAD"]);
    expect(currencyOptions(receipts, "CAD")).toEqual(["CAD", "USD"]);
    // A preferred currency with no invoices is not offered.
    expect(currencyOptions(receipts, "EUR")).toEqual(["USD", "CAD"]);
  });

  it("breaks ties with CAD first, then A to Z", () => {
    const receipts = [inv({ currency: "USD" }), inv({ currency: "AUD" }), inv({ currency: "CAD" })];
    expect(currencyOptions(receipts, undefined)).toEqual(["CAD", "AUD", "USD"]);
  });
});

// ─── Income ───────────────────────────────────────────────────────────────────

describe("monthlyIncome and incomeBetween", () => {
  it("adds paid invoices by invoice date, before tax, in whole cents", () => {
    const receipts = [
      inv({ date: "2026-11-02", subtotal: 0.1, total: 0.11 }),
      inv({ date: "2026-11-28", subtotal: 0.2, total: 0.23 }),
      inv({ date: "2026-12-01", subtotal: "1500.50", total: 1695.57 }),
    ];
    const months = monthlyIncome(receipts, { today: TODAY, currency: "CAD" });
    expect(months.find((m) => m.key === "2026-11")).toMatchObject({ incomeCents: 30, invoiceCount: 2 });
    expect(months[11]).toMatchObject({ key: "2026-12", incomeCents: 150050, invoiceCount: 1 });
    expect(months[0]).toMatchObject({ key: "2026-01", incomeCents: 0, invoiceCount: 0 });
  });

  it("puts the last day of a month in that month, with no time zone slip", () => {
    const receipts = [
      inv({ date: "2026-03-31", subtotal: 10 }),
      inv({ date: "2026-03-31T23:30:00-07:00", subtotal: 20 }),
      inv({ date: "2026-04-01", subtotal: 40 }),
    ];
    const months = monthlyIncome(receipts, { today: TODAY, currency: "CAD" });
    expect(months.find((m) => m.key === "2026-03").incomeCents).toBe(3000);
    expect(months.find((m) => m.key === "2026-04").incomeCents).toBe(4000);
  });

  it("leaves out unpaid, quotes, voided, deleted, other currencies and other months", () => {
    const receipts = [
      inv({ subtotal: 1 }),
      inv({ status: "sent", subtotal: 1000 }),
      inv({ status: "draft", subtotal: 1000 }),
      inv({ status: "voided", subtotal: 1000 }),
      inv({ document_type: "quote", status: "sent", subtotal: 1000 }),
      inv({ deleted_at: "2026-11-20T00:00:00Z", subtotal: 1000 }),
      inv({ currency: "USD", subtotal: 1000 }),
      inv({ date: "2025-12-31", subtotal: 1000 }),
      inv({ date: "2027-01-02", subtotal: 1000 }),
      inv({ date: null, subtotal: 1000 }),
      inv({ date: "not a date", subtotal: 1000 }),
    ];
    const months = monthlyIncome(receipts, { today: TODAY, currency: "CAD" });
    expect(months.reduce((s, m) => s + m.incomeCents, 0)).toBe(100);
  });

  it("incomeBetween includes both end days", () => {
    const receipts = [
      inv({ date: "2026-10-01", subtotal: 1 }),
      inv({ date: "2026-12-31", subtotal: 2 }),
      inv({ date: "2026-09-30", subtotal: 4 }),
      inv({ date: "2027-01-01", subtotal: 8 }),
    ];
    expect(incomeBetween(receipts, { start: "2026-10-01", end: "2026-12-31", currency: "CAD" })).toEqual({ cents: 300, count: 2 });
  });
});

describe("expenses and profit", () => {
  it("monthsRange covers exactly the chart's months, end exclusive", () => {
    expect(monthsRange(lastMonths(TODAY))).toEqual({ from: "2026-01-01", to: "2027-01-01" });
    expect(monthsRange(lastMonths("2026-03-15"))).toEqual({ from: "2025-04-01", to: "2026-04-01" });
  });

  it("withExpenses subtracts expenses less GST/HST, one currency only", () => {
    const months = monthlyIncome([inv({ date: "2026-11-05", subtotal: 1000 })], { today: TODAY, currency: "CAD" });
    const totals = [
      { month: "2026-10", currency: "CAD", count: 1, totalCents: 22600, gstHstCents: 2600, otherTaxCents: 0 },
      { month: "2026-11", currency: "CAD", count: 2, totalCents: 33900, gstHstCents: 3900, otherTaxCents: 0 },
      { month: "2026-11", currency: "USD", count: 1, totalCents: 99900, gstHstCents: 0, otherTaxCents: 0 },
      { month: "2025-11", currency: "CAD", count: 1, totalCents: 99900, gstHstCents: 0, otherTaxCents: 0 },
    ];
    const { months: out, hasExpenses } = withExpenses(months, totals, "CAD");
    expect(hasExpenses).toBe(true);
    expect(out.find((m) => m.key === "2026-10")).toMatchObject({ incomeCents: 0, expenseCents: 20000, profitCents: -20000 });
    expect(out.find((m) => m.key === "2026-11")).toMatchObject({ incomeCents: 100000, expenseCents: 30000, profitCents: 70000 });
    expect(out.find((m) => m.key === "2026-12")).toMatchObject({ expenseCents: 0, profitCents: 0 });
    // Provincial tax paid stays in: only GST/HST is taken off.
    const pst = withExpenses(months, [{ month: "2026-11", currency: "CAD", totalCents: 11200, gstHstCents: 500, otherTaxCents: 700 }], "CAD");
    expect(pst.months.find((m) => m.key === "2026-11").expenseCents).toBe(10700);
  });

  it("reports no expenses when none fall in these months in this currency", () => {
    const months = lastMonths(TODAY).map((m) => ({ ...m, incomeCents: 0 }));
    expect(withExpenses(months, [], "CAD").hasExpenses).toBe(false);
    expect(withExpenses(months, null, "CAD").hasExpenses).toBe(false);
    expect(withExpenses(months, [{ month: "2026-11", currency: "USD", totalCents: 100 }], "CAD").hasExpenses).toBe(false);
    expect(withExpenses(months, [{ month: "2025-11", currency: "CAD", totalCents: 100 }], "CAD").hasExpenses).toBe(false);
    // An expense with no currency is CAD, like everywhere else.
    expect(withExpenses(months, [{ month: "2026-11", totalCents: 100 }], "CAD").hasExpenses).toBe(true);
  });
});

// ─── Outstanding and overdue ──────────────────────────────────────────────────

describe("outstanding and overdue", () => {
  it("daysLate starts the day after the due date", () => {
    expect(daysLate({ due_by: "2026-12-06" }, TODAY)).toBe(0);
    expect(daysLate({ due_by: "2026-12-05" }, TODAY)).toBe(1);
    expect(daysLate({ due_by: "2026-12-20" }, TODAY)).toBe(0);
    expect(daysLate({ due_by: null }, TODAY)).toBe(0);
    expect(daysLate({}, TODAY)).toBe(0);
    expect(daysLate({ due_by: "2026-10-01" }, TODAY)).toBe(66);
  });

  it("totals sent invoices per currency, with tax, whatever their date", () => {
    const receipts = [
      inv({ status: "sent", total: 113, due_by: "2026-12-01" }),
      inv({ status: "sent", total: 50.5, due_by: "2026-12-30" }),
      inv({ status: "sent", total: 10, date: "2023-01-05", due_by: null }),
      inv({ status: "sent", total: 200, currency: "USD", due_by: "2026-11-01" }),
      inv({ status: "paid", total: 9999, due_by: "2026-11-01" }),
      inv({ status: "draft", total: 9999, due_by: "2026-11-01" }),
      inv({ document_type: "quote", status: "sent", total: 9999, due_by: "2026-11-01" }),
      inv({ status: "sent", total: 9999, due_by: "2026-11-01", deleted_at: "2026-11-02T00:00:00Z" }),
    ];
    const groups = outstandingByCurrency(receipts, { today: TODAY });
    expect(groups.find((g) => g.currency === "CAD")).toEqual({
      currency: "CAD", outstandingCents: 17350, outstandingCount: 3, overdueCents: 11300, overdueCount: 1,
    });
    expect(groups.find((g) => g.currency === "USD")).toEqual({
      currency: "USD", outstandingCents: 20000, outstandingCount: 1, overdueCents: 20000, overdueCount: 1,
    });
    expect(groups).toHaveLength(2);
  });

  it("lists overdue invoices latest first, then by amount, then number", () => {
    const receipts = [
      inv({ id: "a", receipt_number: "INV-3", status: "sent", total: 100, due_by: "2026-11-20", customer_name: " Pine  Ridge " }),
      inv({ id: "b", receipt_number: "INV-1", status: "sent", total: 100, due_by: "2026-10-01", customer_name: "Sample Client Co." }),
      inv({ id: "c", receipt_number: "INV-2", status: "sent", total: 500, due_by: "2026-11-20", customer_name: "Northshore" }),
      inv({ id: "d", receipt_number: "INV-0", status: "sent", total: 100, due_by: "2026-11-20", customer_name: "Harbour" }),
      inv({ id: "e", status: "sent", total: 100, due_by: "2026-12-06" }),
      inv({ id: "f", status: "paid", total: 100, due_by: "2026-10-01" }),
      inv({ id: "g", document_type: "quote", status: "sent", total: 100, due_by: "2026-10-01" }),
    ];
    const list = overdueInvoices(receipts, { today: TODAY });
    expect(list.map((o) => o.id)).toEqual(["b", "c", "d", "a"]);
    expect(list[0]).toEqual({
      id: "b", receiptNumber: "INV-1", customerName: "Sample Client Co.", currency: "CAD",
      totalCents: 10000, dueBy: "2026-10-01", daysLate: 66,
    });
    expect(list[3].customerName).toBe("Pine Ridge");
  });
});

// ─── Clients ──────────────────────────────────────────────────────────────────

describe("clientShares", () => {
  it("shares this year's paid income, matching names loosely", () => {
    const receipts = [
      inv({ customer_name: "sample dental clinic", date: "2026-02-01", subtotal: 1000 }),
      inv({ customer_name: "Sample  Dental Clinic", date: "2026-06-01", subtotal: 1000 }),
      inv({ customer_name: "Sample Dental Clinic", date: "2026-09-01", subtotal: 1000 }),
      inv({ customer_name: "Sample Client Co.", subtotal: 2000 }),
      inv({ customer_name: "", subtotal: 1000 }),
      inv({ customer_name: "Sample Client Co.", date: "2025-12-31", subtotal: 50000 }),
      inv({ customer_name: "Sample Client Co.", currency: "USD", subtotal: 50000 }),
      inv({ customer_name: "Sample Client Co.", status: "sent", subtotal: 50000 }),
    ];
    const shares = clientShares(receipts, { today: TODAY, currency: "CAD" });
    expect(shares.year).toBe(2026);
    expect(shares.totalCents).toBe(600000);
    expect(shares.invoiceCount).toBe(5);
    expect(shares.clients).toEqual([
      { key: "sample dental clinic", name: "Sample Dental Clinic", cents: 300000, count: 3, share: 0.5 },
      { key: "sample client co.", name: "Sample Client Co.", cents: 200000, count: 1, share: 200000 / 600000 },
    ]);
  });

  it("returns no clients and no share when there is no income", () => {
    expect(clientShares([], { today: TODAY, currency: "CAD" })).toEqual({ year: 2026, totalCents: 0, invoiceCount: 0, clients: [] });
  });
});

describe("quietClients", () => {
  const monthly = (name, days, extra = {}) => days.map((date) => inv({ customer_name: name, date, ...extra }));

  it("flags a regular client with no invoice for much longer than usual", () => {
    const receipts = monthly("Sample Client Co.", ["2026-05-15", "2026-06-15", "2026-07-15", "2026-08-14"]);
    expect(quietClients(receipts, { today: TODAY })).toEqual([
      { key: "sample client co.", name: "Sample Client Co.", lastDay: "2026-08-14", daysSince: 114, count: 4 },
    ]);
  });

  it("counts sent invoices as invoiced too", () => {
    const receipts = monthly("Sample Client Co.", ["2026-05-15", "2026-06-15", "2026-07-15"], { status: "sent" });
    expect(quietClients(receipts, { today: TODAY })).toHaveLength(1);
  });

  it("leaves out one-off clients, recent ones and clients from over a year ago", () => {
    const receipts = [
      ...monthly("Two Timer", ["2026-06-01", "2026-07-01"]),
      ...monthly("Recent", ["2026-09-01", "2026-10-01", "2026-11-01"]),
      ...monthly("Long Gone", ["2025-09-01", "2025-10-01", "2025-11-01"]),
    ];
    expect(quietClients(receipts, { today: TODAY })).toEqual([]);
  });

  it("allows for clients who are only invoiced now and then", () => {
    // Every three months: 149 days is under twice their usual gap.
    const receipts = monthly("Quarterly", ["2026-01-10", "2026-04-10", "2026-07-10"]);
    expect(quietClients(receipts, { today: TODAY })).toEqual([]);
  });

  it("leaves out a client with a draft on the go or a later invoice", () => {
    const receipts = [
      ...monthly("Drafting", ["2026-05-15", "2026-06-15", "2026-07-15"]),
      inv({ customer_name: "drafting", status: "draft", date: "2026-12-01" }),
      ...monthly("Future", ["2026-05-15", "2026-06-15", "2026-07-15", "2027-01-15"]),
    ];
    expect(quietClients(receipts, { today: TODAY })).toEqual([]);
  });

  it("ignores quotes, voided and deleted invoices", () => {
    const receipts = [
      ...monthly("Sample Client Co.", ["2026-05-15", "2026-06-15"]),
      inv({ customer_name: "Sample Client Co.", date: "2026-07-15", document_type: "quote", status: "sent" }),
      inv({ customer_name: "Sample Client Co.", date: "2026-07-15", status: "voided" }),
      inv({ customer_name: "Sample Client Co.", date: "2026-07-15", deleted_at: "2026-08-01T00:00:00Z" }),
    ];
    expect(quietClients(receipts, { today: TODAY })).toEqual([]);
  });

  it("puts the most regular clients first", () => {
    const receipts = [
      ...monthly("Three", ["2026-06-01", "2026-07-01", "2026-08-01"]),
      ...monthly("Five", ["2026-04-01", "2026-05-01", "2026-06-01", "2026-07-01", "2026-08-01"]),
    ];
    expect(quietClients(receipts, { today: TODAY }).map((c) => c.name)).toEqual(["Five", "Three"]);
  });
});

// ─── Quarters ─────────────────────────────────────────────────────────────────

describe("quarterComparison", () => {
  it("compares the quarter so far with the same stretch of last quarter", () => {
    const receipts = [
      inv({ date: "2026-07-01", subtotal: 1 }),
      inv({ date: "2026-09-06", subtotal: 2 }),
      inv({ date: "2026-09-07", subtotal: 4 }),
      inv({ date: "2026-10-01", subtotal: 8 }),
      inv({ date: "2026-12-06", subtotal: 16 }),
      inv({ date: "2026-12-07", subtotal: 32 }),
    ];
    expect(quarterComparison(receipts, { today: TODAY, currency: "CAD" })).toEqual({
      currentLabel: "Q4 2026",
      previousLabel: "Q3 2026",
      daysIn: 67,
      current: { cents: 5600, count: 3 },
      currentToDate: { cents: 2400, count: 2 },
      previous: { cents: 700, count: 3 },
      previousToDate: { cents: 300, count: 2 },
    });
  });
});

// ─── Small text helpers ───────────────────────────────────────────────────────

describe("text helpers", () => {
  it("percentChange rounds to whole percent and needs a base", () => {
    expect(percentChange(200000, 250000)).toBe(25);
    expect(percentChange(200000, 120000)).toBe(-40);
    expect(percentChange(3, 4)).toBe(33);
    expect(percentChange(0, 100)).toBeNull();
  });

  it("sharePercent never rounds up to all or down to none", () => {
    expect(sharePercent(0.3797)).toBe(38);
    expect(sharePercent(0.996)).toBe(99);
    expect(sharePercent(0.004)).toBe(1);
    expect(sharePercent(1)).toBe(100);
    expect(sharePercent(0)).toBe(0);
  });

  it("moneyText adds the currency code only when asked", () => {
    expect(moneyText(421000, "CAD")).toBe("$4,210.00");
    expect(moneyText(421000, "CAD", { withCode: true })).toBe("$4,210.00 CAD");
    expect(moneyText(50000, "USD", { withCode: true })).toBe("$500.00 USD");
  });

  it("countText and joinAnd read naturally", () => {
    expect(countText(1, "invoice", "invoices")).toBe("1 invoice");
    expect(countText(3, "invoice", "invoices")).toBe("3 invoices");
    expect(countText(0, "invoice", "invoices")).toBe("0 invoices");
    expect(joinAnd([])).toBe("");
    expect(joinAnd(["a"])).toBe("a");
    expect(joinAnd(["a", "b"])).toBe("a and b");
    expect(joinAnd(["a", "b", "c"])).toBe("a, b and c");
  });
});

// ─── The whole summary and its sentences ──────────────────────────────────────

describe("summarizeInsights", () => {
  it("reports no activity for drafts and quotes alone", () => {
    const receipts = [inv({ status: "draft" }), inv({ document_type: "quote", status: "sent" })];
    const s = summarizeInsights(receipts, { today: TODAY, currency: "CAD" });
    expect(s.hasActivity).toBe(false);
    expect(s.insights).toEqual([]);
    expect(summarizeInsights([], { today: TODAY, currency: "CAD" }).hasActivity).toBe(false);
  });

  it("gives the headline numbers for one currency and never adds CAD and USD", () => {
    const receipts = [
      inv({ date: "2026-12-02", subtotal: 300 }),
      inv({ date: "2026-03-02", subtotal: 200 }),
      inv({ date: "2025-12-30", subtotal: 999 }),
      inv({ date: "2026-12-02", subtotal: 700, currency: "USD" }),
      inv({ status: "sent", total: 113, due_by: "2026-11-01" }),
      inv({ status: "sent", total: 50, due_by: "2027-01-01" }),
      inv({ status: "sent", total: 800, currency: "USD", due_by: "2026-11-01" }),
    ];
    const s = summarizeInsights(receipts, { today: TODAY, currency: "CAD", currencies: ["CAD", "USD"] });
    expect(s.multiCurrency).toBe(true);
    expect(s.thisMonthCents).toBe(30000);
    expect(s.yearCents).toBe(50000);
    expect(s.outstanding).toEqual({ cents: 16300, count: 2 });
    expect(s.overdue).toEqual({ cents: 11300, count: 1 });
    // The overdue list covers every currency.
    expect(s.overdueList.map((o) => o.currency).sort()).toEqual(["CAD", "USD"]);

    const usd = summarizeInsights(receipts, { today: TODAY, currency: "USD", currencies: ["CAD", "USD"] });
    expect(usd.thisMonthCents).toBe(70000);
    expect(usd.outstanding).toEqual({ cents: 80000, count: 1 });
  });

  it("refuses a bad today", () => {
    expect(() => summarizeInsights([], { today: "12/06/2026", currency: "CAD" })).toThrow(RangeError);
  });

  describe("late invoices", () => {
    it("counts invoices more than 30 days late and adds their totals", () => {
      const receipts = [
        inv({ status: "sent", total: 1130, due_by: "2026-10-01" }),
        inv({ status: "sent", total: 500, due_by: "2026-11-01" }),
        inv({ status: "sent", total: 200, due_by: "2026-11-20" }),
        inv({ status: "sent", total: 900, due_by: "2026-11-06" }),
      ];
      const s = summarizeInsights(receipts, { today: TODAY, currency: "CAD" });
      // Nov 6 is exactly 30 days late, which is not more than 30.
      expect(insight(s, "late")).toEqual({
        id: "late", label: "Overdue", text: "2 invoices are more than 30 days late, $1,630.00 in total.",
      });
    });

    it("words a single late invoice on its own", () => {
      const s = summarizeInsights([inv({ status: "sent", total: 4210, due_by: "2026-10-01" })], { today: TODAY, currency: "CAD" });
      expect(insight(s, "late").text).toBe("An invoice for $4,210.00 is more than 30 days late.");
    });

    it("lists each currency's amount separately", () => {
      const receipts = [
        inv({ status: "sent", total: 1000, due_by: "2026-10-01" }),
        inv({ status: "sent", total: 250, due_by: "2026-10-01" }),
        inv({ status: "sent", total: 500, currency: "USD", due_by: "2026-10-01" }),
      ];
      const s = summarizeInsights(receipts, { today: TODAY, currency: "CAD", currencies: ["CAD", "USD"] });
      expect(insight(s, "late").text).toBe("3 invoices are more than 30 days late, $1,250.00 CAD and $500.00 USD in total.");
    });

    it("is hidden when nothing is more than 30 days late", () => {
      const s = summarizeInsights([inv({ status: "sent", due_by: "2026-11-20" })], { today: TODAY, currency: "CAD" });
      expect(insight(s, "late")).toBeUndefined();
    });
  });

  describe("top client", () => {
    const year = [
      inv({ customer_name: "Sample Dental Clinic", date: "2026-02-01", subtotal: 1000 }),
      inv({ customer_name: "Sample Dental Clinic", date: "2026-05-01", subtotal: 1000 }),
      inv({ customer_name: "Sample Dental Clinic", date: "2026-08-01", subtotal: 1000 }),
      inv({ customer_name: "Alder Studio", date: "2026-03-01", subtotal: 2000 }),
      inv({ customer_name: "Birch Co", date: "2026-04-01", subtotal: 1500 }),
      inv({ customer_name: "Cedar Ltd", date: "2026-06-01", subtotal: 1400 }),
    ];

    it("names a client with a large share of this year's income", () => {
      const s = summarizeInsights(year, { today: TODAY, currency: "CAD" });
      expect(insight(s, "top-client")).toEqual({
        id: "top-client", label: "Clients", text: "Sample Dental Clinic is 38% of your income this year.",
      });
    });

    it("names the currency when the account uses more than one", () => {
      const s = summarizeInsights(year, { today: TODAY, currency: "CAD", currencies: ["CAD", "USD"] });
      expect(insight(s, "top-client").text).toBe("Sample Dental Clinic is 38% of your CAD income this year.");
    });

    it("says all of it when one client is the whole year", () => {
      const s = summarizeInsights(year.slice(0, 3), { today: TODAY, currency: "CAD" });
      expect(insight(s, "top-client").text).toBe("All of your income this year came from Sample Dental Clinic.");
    });

    it("is hidden with fewer than 3 paid invoices this year or no big client", () => {
      expect(insight(summarizeInsights(year.slice(0, 2), { today: TODAY, currency: "CAD" }), "top-client")).toBeUndefined();
      const spread = ["A", "B", "C", "D"].map((n) => inv({ customer_name: n, date: "2026-05-01", subtotal: 100 }));
      expect(insight(summarizeInsights(spread, { today: TODAY, currency: "CAD" }), "top-client")).toBeUndefined();
    });
  });

  describe("quarter trend", () => {
    const paid = (date, subtotal) => inv({ date, subtotal, customer_name: `C ${date}` });

    it("says income is up when this quarter already beats all of last quarter", () => {
      const receipts = [
        paid("2026-07-10", 1000), paid("2026-08-10", 1000),
        paid("2026-10-10", 1500), paid("2026-11-10", 1000),
      ];
      const s = summarizeInsights(receipts, { today: TODAY, currency: "CAD" });
      expect(insight(s, "quarter")).toEqual({
        id: "quarter", label: "Trend", text: "Income this quarter is up 25% on last quarter.",
      });
    });

    it("compares like for like when this quarter is still behind", () => {
      const receipts = [
        paid("2026-07-05", 1000), paid("2026-08-05", 1000), paid("2026-09-20", 5000),
        paid("2026-10-05", 600), paid("2026-11-05", 600),
      ];
      const s = summarizeInsights(receipts, { today: TODAY, currency: "CAD" });
      expect(insight(s, "quarter").text).toBe("Income so far this quarter is down 40% compared with this time last quarter.");
    });

    it("can say up like for like too", () => {
      const receipts = [
        paid("2026-07-05", 500), paid("2026-08-05", 500), paid("2026-09-20", 9000),
        paid("2026-10-05", 600), paid("2026-11-05", 600),
      ];
      const s = summarizeInsights(receipts, { today: TODAY, currency: "CAD" });
      expect(insight(s, "quarter").text).toBe("Income so far this quarter is up 20% compared with this time last quarter.");
    });

    it("waits two weeks into a quarter before comparing like for like", () => {
      const receipts = [
        paid("2025-10-01", 1000), paid("2025-12-20", 1000),
        paid("2026-01-02", 100), paid("2026-01-05", 100),
      ];
      const s = summarizeInsights(receipts, { today: "2026-01-06", currency: "CAD" });
      expect(insight(s, "quarter")).toBeUndefined();
    });

    it("is hidden with too few invoices or a small change", () => {
      const thin = [paid("2026-08-10", 1000), paid("2026-10-10", 5000), paid("2026-11-10", 5000)];
      expect(insight(summarizeInsights(thin, { today: TODAY, currency: "CAD" }), "quarter")).toBeUndefined();
      const flat = [
        paid("2026-07-10", 1000), paid("2026-08-10", 1000),
        paid("2026-10-10", 1000), paid("2026-11-10", 1100),
      ];
      expect(insight(summarizeInsights(flat, { today: TODAY, currency: "CAD" }), "quarter")).toBeUndefined();
    });

    it("names the currency when the account uses more than one", () => {
      const receipts = [
        paid("2026-07-10", 1000), paid("2026-08-10", 1000),
        paid("2026-10-10", 1500), paid("2026-11-10", 1000),
      ];
      const s = summarizeInsights(receipts, { today: TODAY, currency: "CAD", currencies: ["CAD", "USD"] });
      expect(insight(s, "quarter").text).toBe("CAD income this quarter is up 25% on last quarter.");
    });
  });

  describe("quiet client", () => {
    it("names the month of the last invoice", () => {
      const receipts = ["2026-05-15", "2026-06-15", "2026-07-15", "2026-08-14"]
        .map((date) => inv({ customer_name: "Sample Client Co.", date }));
      const s = summarizeInsights(receipts, { today: TODAY, currency: "CAD" });
      expect(insight(s, "quiet")).toEqual({
        id: "quiet", label: "Follow up", text: "You have not invoiced Sample Client Co. since August.",
      });
    });

    it("adds the year when the last invoice was last year", () => {
      const receipts = ["2025-08-01", "2025-09-01", "2025-10-01"]
        .map((date) => inv({ customer_name: "Sample Client Co.", date }));
      const s = summarizeInsights(receipts, { today: "2026-03-01", currency: "CAD" });
      expect(insight(s, "quiet").text).toBe("You have not invoiced Sample Client Co. since October 2025.");
    });
  });

  describe("best month", () => {
    it("names the single best month of the last 12", () => {
      const receipts = [
        inv({ date: "2026-03-10", subtotal: 100, customer_name: "A" }),
        inv({ date: "2026-06-10", subtotal: 8200, customer_name: "B" }),
        inv({ date: "2026-09-10", subtotal: 300, customer_name: "C" }),
      ];
      const s = summarizeInsights(receipts, { today: TODAY, currency: "CAD" });
      expect(insight(s, "best-month")).toEqual({
        id: "best-month", label: "Best month", text: "June 2026 was your best month in the last 12 months, at $8,200.00 before tax.",
      });
    });

    it("is hidden with fewer than 3 months of income or a tie at the top", () => {
      const two = [inv({ date: "2026-03-10", subtotal: 100 }), inv({ date: "2026-06-10", subtotal: 200 })];
      expect(insight(summarizeInsights(two, { today: TODAY, currency: "CAD" }), "best-month")).toBeUndefined();
      const tie = [
        inv({ date: "2026-03-10", subtotal: 100 }),
        inv({ date: "2026-06-10", subtotal: 500 }),
        inv({ date: "2026-09-10", subtotal: 500 }),
      ];
      expect(insight(summarizeInsights(tie, { today: TODAY, currency: "CAD" }), "best-month")).toBeUndefined();
    });
  });

  it("shows at most 4 insights, in order of importance", () => {
    const receipts = [
      // Late
      inv({ status: "sent", total: 4210, due_by: "2026-10-01", customer_name: "Late Co" }),
      // Top client and best month
      inv({ customer_name: "Sample Dental Clinic", date: "2026-02-01", subtotal: 3000 }),
      inv({ customer_name: "Sample Dental Clinic", date: "2026-03-01", subtotal: 3000 }),
      inv({ customer_name: "Sample Dental Clinic", date: "2026-04-01", subtotal: 9000 }),
      // Quarter trend
      inv({ date: "2026-07-10", subtotal: 1000, customer_name: "Q" }),
      inv({ date: "2026-08-10", subtotal: 1000, customer_name: "Q" }),
      inv({ date: "2026-10-10", subtotal: 1500, customer_name: "R" }),
      inv({ date: "2026-11-10", subtotal: 1000, customer_name: "R" }),
      // Quiet client
      ...["2026-05-15", "2026-06-15", "2026-07-15", "2026-08-14"].map((date) => inv({ customer_name: "Sample Client Co.", date, subtotal: 10 })),
    ];
    const s = summarizeInsights(receipts, { today: TODAY, currency: "CAD" });
    expect(s.insights).toHaveLength(MAX_INSIGHTS);
    expect(s.insights.map((i) => i.id)).toEqual(["late", "top-client", "quarter", "quiet"]);
  });

  it("never uses an em dash, an arrow or a banned word in a sentence", () => {
    const receipts = [
      inv({ status: "sent", total: 4210, due_by: "2026-10-01" }),
      ...["2026-05-15", "2026-06-15", "2026-07-15", "2026-08-14"].map((date) => inv({ customer_name: "Sample Client Co.", date })),
    ];
    const s = summarizeInsights(receipts, { today: TODAY, currency: "CAD" });
    for (const { text } of [...s.insights, ...SAMPLE_INSIGHTS]) {
      expect(text).not.toMatch(/[\u2014\u2013\u2192]|->/);
      expect(text).not.toMatch(/\b(seamless|robust|unlock|simply|just)\b/i);
    }
  });
});

// ─── The free Example ─────────────────────────────────────────────────────────

describe("Example sample numbers", () => {
  const sum = (list) => list.reduce((s, m) => s + m.incomeCents, 0);

  it("has 12 months that add up to the year, with this month last", () => {
    expect(SAMPLE_MONTHS).toHaveLength(12);
    expect(sum(SAMPLE_MONTHS)).toBe(SAMPLE_STATS.yearCents);
    expect(SAMPLE_MONTHS[11].incomeCents).toBe(SAMPLE_STATS.thisMonthCents);
  });

  it("matches the quarter sentence: Q4 is up 24% on Q3", () => {
    expect(percentChange(sum(SAMPLE_MONTHS.slice(6, 9)), sum(SAMPLE_MONTHS.slice(9, 12)))).toBe(24);
    expect(SAMPLE_INSIGHTS.find((i) => i.id === "quarter").text).toContain("up 24%");
  });

  it("matches the late sentence and the overdue figure", () => {
    const late = SAMPLE_OVERDUE.filter((o) => o.daysLate > 30);
    expect(late).toHaveLength(3);
    expect(moneyText(late.reduce((s, o) => s + o.totalCents, 0), "CAD")).toBe("$4,210.00");
    expect(SAMPLE_INSIGHTS.find((i) => i.id === "late").text).toBe("3 invoices are more than 30 days late, $4,210.00 in total.");
    expect(SAMPLE_OVERDUE.reduce((s, o) => s + o.totalCents, 0)).toBe(SAMPLE_STATS.overdue.cents);
    expect(SAMPLE_OVERDUE).toHaveLength(SAMPLE_STATS.overdue.count);
    expect(SAMPLE_STATS.outstanding.cents).toBeGreaterThanOrEqual(SAMPLE_STATS.overdue.cents);
  });
});
