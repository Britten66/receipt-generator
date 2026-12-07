/*
  BUSINESS LOGIC TEST: expense form rules, monthly totals and the CSV
  File: logic/expense-math.test.js

  WHY THIS MATTERS:
  Expenses feed the GST/HST summary. A misread amount, a total that drifts
  by a cent, or USD added to CAD would put a wrong number in front of
  someone about to file. The form checks mirror the database limits
  (migration 027) so a save never fails on a rule the form could catch.

  TESTS THE REAL MODULE: frontend/src/features/expenses/expenseMath.js
*/

import { describe, it, expect, vi } from "vitest";

// api/expenses.js is imported only for its re-export; no client is needed.
vi.mock("../../lib/supabase", () => ({ supabase: {} }));
import {
  CATEGORIES, EXPENSE_CSV_HEADERS,
  addUpMismatch, applyScan, buildExpensesCsv, centsToInput, emptyForm, fitWithin,
  formFromExpense, groupExpensesByMonth, money, monthLabel, monthlyExpenseTotals,
  parseMoneyInput, validateExpenseForm,
} from "../../features/expenses/expenseMath";
import { monthlyExpenseTotals as fromApi } from "../../api/expenses";

const form = (overrides = {}) => ({ ...emptyForm({ today: "2026-11-03" }), total: "41.11", ...overrides });

describe("Expenses", () => {

describe("expenseMath: money typed into the form", () => {
  it("reads plain, dollar-sign, thousands and French decimal-comma amounts as cents", () => {
    expect(parseMoneyInput("12")).toBe(1200);
    expect(parseMoneyInput("12.5")).toBe(1250);
    expect(parseMoneyInput("$1,234.56")).toBe(123456);
    expect(parseMoneyInput("1 234,56")).toBe(123456);
    expect(parseMoneyInput("12,50 $")).toBe(1250);
    expect(parseMoneyInput("0.10")).toBe(10);
  });

  it("treats blank as not entered, and junk or negatives as invalid", () => {
    expect(parseMoneyInput("")).toBeNull();
    expect(parseMoneyInput("   ")).toBeNull();
    expect(parseMoneyInput("abc")).toBeNaN();
    expect(parseMoneyInput("-5.00")).toBeNaN();
    expect(parseMoneyInput("1.234")).toBeNaN();
  });

  it("writes cents back as form text, and negatives as -$", () => {
    expect(centsToInput(1250)).toBe("12.50");
    expect(centsToInput(null)).toBe("");
    expect(money(-1250, "CAD")).toBe("-$12.50");
    expect(money(1250, "CAD")).toBe("$12.50");
  });
});

describe("expenseMath: checking the form", () => {
  it("turns a good form into a row with decimal text amounts", () => {
    const { errors, values } = validateExpenseForm(form({
      vendor: " Sample Hardware Store ", subtotal: "36.38", gst_hst: "4.73", category: "Tools and equipment",
    }));
    expect(errors).toEqual({});
    expect(values).toEqual({
      date: "2026-11-03", vendor: "Sample Hardware Store", category: "Tools and equipment", description: null,
      subtotal: "36.38", gst_hst: "4.73", other_tax: "0.00", total: "41.11", currency: "CAD",
    });
  });

  it("needs a date and a total", () => {
    const { errors } = validateExpenseForm(form({ date: "", total: "" }));
    expect(errors.date).toBe("Enter the date on the receipt.");
    expect(errors.total).toBe("Enter the total you paid.");
  });

  it("refuses dates that are not real or outside 2000 to 2099", () => {
    expect(validateExpenseForm(form({ date: "2026-02-30" })).errors.date).toMatch(/real date/);
    expect(validateExpenseForm(form({ date: "1999-12-31" })).errors.date).toMatch(/real date/);
  });

  it("refuses amounts that are not amounts or are ten million or more, like the database", () => {
    expect(validateExpenseForm(form({ gst_hst: "abc" })).errors.gst_hst).toBe("GST/HST paid must be an amount like 12.50.");
    expect(validateExpenseForm(form({ total: "10000000" })).errors.total).toMatch(/less than 10,000,000/);
    expect(validateExpenseForm(form({ total: "9999999.99" })).errors.total).toBeUndefined();
  });

  it("keeps text within the database limits", () => {
    expect(validateExpenseForm(form({ vendor: "x".repeat(121) })).errors.vendor).toBeDefined();
    expect(validateExpenseForm(form({ vendor: "x".repeat(120) })).errors.vendor).toBeUndefined();
    expect(validateExpenseForm(form({ description: "x".repeat(1001) })).errors.description).toBeDefined();
  });

  it("only accepts a three-letter currency code", () => {
    expect(validateExpenseForm(form({ currency: "" })).errors.currency).toBeDefined();
    expect(validateExpenseForm(form({ currency: "usd" })).values.currency).toBe("USD");
  });

  it("notices when subtotal and taxes don't add up to the total, without blocking", () => {
    expect(addUpMismatch(form({ subtotal: "76.00", gst_hst: "10.64", total: "101.64" }))).toBe(8664);
    expect(addUpMismatch(form({ subtotal: "76.00", gst_hst: "10.64", total: "86.64" }))).toBeNull();
    expect(addUpMismatch(form({ subtotal: "", total: "86.64" }))).toBeNull();
  });

  it("round-trips a saved expense into the form", () => {
    expect(formFromExpense({ date: "2026-11-03", vendor: "Sample Cafe", subtotal: null, gst_hst: 0.22, other_tax: 0, total: 4.7, currency: "CAD" }))
      .toMatchObject({ subtotal: "", gst_hst: "0.22", other_tax: "0.00", total: "4.70", category: "" });
  });

  it("has a category list ending in Other", () => {
    expect(CATEGORIES.at(-1)).toBe("Other");
  });
});

describe("expenseMath: filling the form from a scan", () => {
  const scan = { vendor: "Sample Pharmacy", date: "2026-11-20", subtotal: 49.98, gstHst: 2.5, otherTax: 3.5, total: 55.98 };

  it("fills every field the scan read", () => {
    const { form: next, filled } = applyScan(emptyForm({ today: "2026-12-07" }), scan);
    expect(next).toMatchObject({ vendor: "Sample Pharmacy", date: "2026-11-20", subtotal: "49.98", gst_hst: "2.50", other_tax: "3.50", total: "55.98" });
    expect(filled).toHaveLength(6);
  });

  it("never overwrites a field the person already typed in", () => {
    const start = { ...emptyForm({ today: "2026-12-07" }), vendor: "My own name", total: "60.00" };
    const { form: next, filled } = applyScan(start, scan, new Set(["vendor", "total"]));
    expect(next.vendor).toBe("My own name");
    expect(next.total).toBe("60.00");
    expect(filled).not.toContain("vendor");
  });

  it("leaves fields the scan couldn't read alone", () => {
    const { form: next, filled } = applyScan(emptyForm({ today: "2026-12-07" }), { vendor: null, date: null, total: 9.5 });
    expect(next.date).toBe("2026-12-07");
    expect(filled).toEqual(["total"]);
  });
});

describe("expenseMath: months and totals", () => {
  const expenses = [
    { id: "a", date: "2026-11-03", currency: "CAD", total: 41.11, gst_hst: 4.73, other_tax: 0, created_at: "2026-11-03T10:00:00Z" },
    { id: "b", date: "2026-11-20", currency: "CAD", total: 55.98, gst_hst: 2.5, other_tax: 3.5, created_at: "2026-11-20T10:00:00Z" },
    { id: "c", date: "2026-11-21", currency: "USD", total: 10, gst_hst: 0, other_tax: 0 },
    { id: "d", date: "2026-10-31", currency: null, total: 4.7, gst_hst: 0.22, other_tax: 0 },
    { id: "e", date: null, currency: "CAD", total: 99, gst_hst: 9, other_tax: 0 },
  ];

  it("groups newest month first, newest expense first, with totals per currency", () => {
    const months = groupExpensesByMonth(expenses);
    expect(months.map((m) => m.label)).toEqual(["November 2026", "October 2026"]);
    expect(months[0].items.map((e) => e.id)).toEqual(["c", "b", "a"]);
    expect(months[0].totals).toEqual([
      { currency: "CAD", count: 2, totalCents: 9709, gstHstCents: 723 },
      { currency: "USD", count: 1, totalCents: 1000, gstHstCents: 0 },
    ]);
  });

  it("gives monthly totals oldest first for charts, never mixing currencies", () => {
    expect(monthlyExpenseTotals(expenses)).toEqual([
      { month: "2026-10", currency: "CAD", count: 1, totalCents: 470, gstHstCents: 22, otherTaxCents: 0 },
      { month: "2026-11", currency: "CAD", count: 2, totalCents: 9709, gstHstCents: 723, otherTaxCents: 350 },
      { month: "2026-11", currency: "USD", count: 1, totalCents: 1000, gstHstCents: 0, otherTaxCents: 0 },
    ]);
  });

  it("is the same helper api/expenses.js exports for the Insights view", () => {
    expect(fromApi).toBe(monthlyExpenseTotals);
  });

  it("is empty for no expenses", () => {
    expect(groupExpensesByMonth([])).toEqual([]);
    expect(monthlyExpenseTotals(null)).toEqual([]);
  });

  it("labels months in plain English", () => {
    expect(monthLabel("2026-01")).toBe("January 2026");
  });
});

describe("expenseMath: CSV", () => {
  it("has one header row, then every expense oldest first, amounts as plain decimals", () => {
    const lines = buildExpensesCsv([
      { date: "2026-11-20", vendor: "Sample Pharmacy", category: "Office supplies", subtotal: 49.98, gst_hst: 2.5, other_tax: 3.5, total: 55.98, currency: "CAD", receipt_path: "u/x.jpg" },
      { date: "2026-11-03", vendor: 'Sample "Quoted" Store', subtotal: null, gst_hst: 4.73, other_tax: 0, total: 41.11, currency: "CAD" },
    ]).split("\r\n");
    expect(lines[0]).toBe(EXPENSE_CSV_HEADERS.map((h) => `"${h}"`).join(","));
    expect(lines[1]).toBe('"2026-11-03","Sample ""Quoted"" Store","","","","4.73","0.00","41.11","CAD","No"');
    expect(lines[2]).toBe('"2026-11-20","Sample Pharmacy","Office supplies","","49.98","2.50","3.50","55.98","CAD","Yes"');
  });

  it("stops text read off a receipt from becoming a spreadsheet formula", () => {
    const line = buildExpensesCsv([{ date: "2026-11-03", vendor: "=HYPERLINK(1)", total: 1 }]).split("\r\n")[1];
    expect(line).toContain(`"'=HYPERLINK(1)"`);
  });

  it("is just the header for no expenses", () => {
    expect(buildExpensesCsv([]).split("\r\n")).toHaveLength(1);
  });
});

describe("expenseMath: photo size", () => {
  it("shrinks the longest side to the limit and keeps the shape", () => {
    expect(fitWithin(3024, 4032, 1600)).toEqual({ width: 1200, height: 1600 });
    expect(fitWithin(4032, 3024, 1600)).toEqual({ width: 1600, height: 1200 });
  });

  it("never makes a small photo bigger", () => {
    expect(fitWithin(800, 600, 1600)).toEqual({ width: 800, height: 600 });
  });
});

}); // Expenses
