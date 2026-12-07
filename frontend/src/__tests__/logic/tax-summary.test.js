/*
  ══════════════════════════════════════════════════════════════════════════════
  BUSINESS LOGIC TEST: GST/HST Summary
  File: logic/tax-summary.test.js
  ══════════════════════════════════════════════════════════════════════════════

  WHY THIS MATTERS:
  ─────────────────
  Users copy these numbers into their GST/HST return. An invoice counted in
  the wrong quarter, a quote counted as a sale, CAD added to USD, or a cent
  of float drift is a wrong number on a tax filing. These tests lock the
  rules so a refactor can never silently change what the report says.

  TESTS THE REAL MODULES:
  ───────────────────────
  frontend/src/features/reports/taxSummary.js        (pure calculation)
  frontend/src/features/reports/taxSummaryExport.js  (CSV text and PDF)

  WHAT WE VERIFY:
  ───────────────
  1.  Quarter and year ranges, labels and the current quarter
  2.  Quarter boundaries: Mar 31 is Q1, Apr 1 is Q2
  3.  Year boundaries: Dec 31 and Jan 1 land in different years
  4.  Only sent and paid invoices count: no quotes, drafts, voided or trashed
  5.  Currencies are never mixed, CAD is listed first
  6.  Grouping by tax rate, including zero tax and an unknown rate
  7.  Rates are recovered from cent-rounded tax (13%, 14.975%, odd rates)
  8.  Cents match what the invoice printed, and sums never drift
  9.  Paid and unpaid totals per currency
  10. CSV rows and number format, and the PDF carries the note
  ══════════════════════════════════════════════════════════════════════════════
*/

import { describe, it, expect } from "vitest";
import {
  QUARTERS, TAX_SUMMARY_NOTE,
  currentQuarter, periodRange, periodLabel,
  toCents, centsToDecimal, inferTaxRate, rateLabel, summarizeTax,
  summarizeExpenseTax, netGstHst, NET_NOTE,
} from "../../features/reports/taxSummary";
import { buildTaxSummaryCsv, buildTaxSummaryPdf } from "../../features/reports/taxSummaryExport";

describe("Invoice Logic", () => {

// A sent CAD invoice at 13% unless overridden.
let nextId = 1;
function inv(overrides = {}) {
  return {
    id: String(nextId++),
    document_type: "invoice",
    status: "sent",
    date: "2026-11-15",
    currency: "CAD",
    subtotal: 100,
    tax: 13,
    total: 113,
    deleted_at: null,
    ...overrides,
  };
}

const Q1_2026 = { year: 2026, quarter: 1 };
const Q2_2026 = { year: 2026, quarter: 2 };
const Q4_2026 = { year: 2026, quarter: 4 };
const YEAR_2026 = { year: 2026, quarter: null };

const cad = (summary) => summary.currencies.find((c) => c.currency === "CAD");

describe("taxSummary: periods", () => {
  it("has four calendar quarters that cover the whole year", () => {
    expect(QUARTERS.map((q) => `${q.start}..${q.end}`)).toEqual([
      "01-01..03-31", "04-01..06-30", "07-01..09-30", "10-01..12-31",
    ]);
  });

  it("gives inclusive date ranges for a quarter and a full year", () => {
    expect(periodRange(Q1_2026)).toEqual({ start: "2026-01-01", end: "2026-03-31" });
    expect(periodRange(Q4_2026)).toEqual({ start: "2026-10-01", end: "2026-12-31" });
    expect(periodRange(YEAR_2026)).toEqual({ start: "2026-01-01", end: "2026-12-31" });
  });

  it("labels periods in plain English", () => {
    expect(periodLabel(Q4_2026)).toBe("Q4 2026 (Oct to Dec)");
    expect(periodLabel(YEAR_2026)).toBe("Full year 2026");
  });

  it("finds the current quarter from a local date", () => {
    expect(currentQuarter(new Date(2026, 0, 1))).toEqual({ year: 2026, quarter: 1 });
    expect(currentQuarter(new Date(2026, 2, 31))).toEqual({ year: 2026, quarter: 1 });
    expect(currentQuarter(new Date(2026, 3, 1))).toEqual({ year: 2026, quarter: 2 });
    expect(currentQuarter(new Date(2026, 11, 31))).toEqual({ year: 2026, quarter: 4 });
  });

  it("rejects a quarter that does not exist instead of guessing", () => {
    expect(() => periodRange({ year: 2026, quarter: 5 })).toThrow(RangeError);
    expect(() => summarizeTax([], { year: "2026", quarter: 1 })).toThrow(RangeError);
  });
});

describe("taxSummary: quarter boundaries", () => {
  const invoices = [
    inv({ date: "2026-01-01", subtotal: 1, tax: 0, total: 1 }),
    inv({ date: "2026-03-31", subtotal: 2, tax: 0, total: 2 }),
    inv({ date: "2026-04-01", subtotal: 4, tax: 0, total: 4 }),
    inv({ date: "2026-06-30", subtotal: 8, tax: 0, total: 8 }),
  ];

  it("Mar 31 is the last day of Q1", () => {
    const s = summarizeTax(invoices, Q1_2026);
    expect(cad(s).totals).toMatchObject({ count: 2, subtotalCents: 300 });
  });

  it("Apr 1 is the first day of Q2", () => {
    const s = summarizeTax(invoices, Q2_2026);
    expect(cad(s).totals).toMatchObject({ count: 2, subtotalCents: 1200 });
  });

  it("reads only the date part, so no time zone can move an invoice", () => {
    // As a Date, this is Mar 31 in UTC but still Mar 31 or earlier in Canada:
    // either way it must stay in Q1, never slip into Q2.
    const s = summarizeTax([inv({ date: "2026-03-31T23:30:00Z" })], Q1_2026);
    expect(s.invoiceCount).toBe(1);
  });

  it("skips invoices with no usable date", () => {
    const s = summarizeTax([inv({ date: null }), inv({ date: "soon" }), inv({ date: "2026-1-5" })], YEAR_2026);
    expect(s.invoiceCount).toBe(0);
  });
});

describe("taxSummary: year boundaries", () => {
  const invoices = [
    inv({ date: "2025-12-31", subtotal: 1, tax: 0, total: 1 }),
    inv({ date: "2026-01-01", subtotal: 2, tax: 0, total: 2 }),
    inv({ date: "2026-12-31", subtotal: 4, tax: 0, total: 4 }),
    inv({ date: "2027-01-01", subtotal: 8, tax: 0, total: 8 }),
  ];

  it("Dec 31 of last year is not in Q1 of this year", () => {
    expect(cad(summarizeTax(invoices, Q1_2026)).totals.subtotalCents).toBe(200);
  });

  it("a full year runs Jan 1 to Dec 31 and nothing either side", () => {
    expect(cad(summarizeTax(invoices, YEAR_2026)).totals).toMatchObject({ count: 2, subtotalCents: 600 });
  });

  it("Q4 includes Dec 31 but not Jan 1 of the next year", () => {
    expect(cad(summarizeTax(invoices, Q4_2026)).totals.subtotalCents).toBe(400);
  });
});

describe("taxSummary: what counts", () => {
  it("leaves out quotes, even sent ones", () => {
    const s = summarizeTax([inv(), inv({ document_type: "quote" })], Q4_2026);
    expect(s.invoiceCount).toBe(1);
  });

  it("counts rows with no document_type as invoices (saved before quotes existed)", () => {
    const s = summarizeTax([inv({ document_type: undefined }), inv({ document_type: null })], Q4_2026);
    expect(s.invoiceCount).toBe(2);
  });

  it("leaves out drafts and voided invoices", () => {
    const s = summarizeTax([inv({ status: "draft" }), inv({ status: "voided" }), inv({ status: "paid" })], Q4_2026);
    expect(s.invoiceCount).toBe(1);
    expect(cad(s).paid.count).toBe(1);
  });

  it("leaves out invoices in the trash", () => {
    const s = summarizeTax([inv(), inv({ deleted_at: "2026-11-20T10:00:00Z" })], Q4_2026);
    expect(s.invoiceCount).toBe(1);
  });

  it("returns an empty report for no invoices", () => {
    for (const list of [[], null, undefined]) {
      const s = summarizeTax(list, Q4_2026);
      expect(s.invoiceCount).toBe(0);
      expect(s.currencies).toEqual([]);
      expect(s.period).toMatchObject({ year: 2026, quarter: 4, label: "Q4 2026 (Oct to Dec)" });
    }
  });
});

describe("taxSummary: currencies", () => {
  it("never adds CAD and USD together", () => {
    const s = summarizeTax([
      inv({ currency: "CAD", subtotal: 100, tax: 13, total: 113 }),
      inv({ currency: "USD", subtotal: 200, tax: 0, total: 200 }),
      inv({ currency: "CAD", subtotal: 50, tax: 6.5, total: 56.5 }),
    ], Q4_2026);
    expect(s.currencies.map((c) => c.currency)).toEqual(["CAD", "USD"]);
    expect(cad(s).totals).toEqual({ count: 2, subtotalCents: 15000, taxCents: 1950, totalCents: 16950 });
    expect(s.currencies[1].totals).toEqual({ count: 1, subtotalCents: 20000, taxCents: 0, totalCents: 20000 });
    expect(s.invoiceCount).toBe(3);
  });

  it("lists CAD first, then the rest alphabetically", () => {
    const s = summarizeTax([inv({ currency: "USD" }), inv({ currency: "EUR" }), inv({ currency: "CAD" })], Q4_2026);
    expect(s.currencies.map((c) => c.currency)).toEqual(["CAD", "EUR", "USD"]);
  });

  it("treats a missing currency as CAD, like the receipts function does", () => {
    const s = summarizeTax([inv({ currency: null }), inv({ currency: "CAD" })], Q4_2026);
    expect(s.currencies).toHaveLength(1);
    expect(cad(s).totals.count).toBe(2);
  });
});

describe("taxSummary: tax rates", () => {
  it("groups by rate within a currency, lowest rate first", () => {
    const s = summarizeTax([
      inv({ subtotal: 100, tax: 13, total: 113 }),
      inv({ subtotal: 100, tax: 5, total: 105 }),
      inv({ subtotal: 200, tax: 26, total: 226 }),
    ], Q4_2026);
    expect(cad(s).rates.map((r) => [r.label, r.count, r.taxCents])).toEqual([
      ["5%", 1, 500],
      ["13%", 2, 3900],
    ]);
  });

  it("puts zero-tax invoices in their own 'No tax' row", () => {
    const s = summarizeTax([inv({ subtotal: 500, tax: 0, total: 500 }), inv()], Q4_2026);
    expect(cad(s).rates[0]).toEqual({
      rate: 0, label: "No tax (0%)", count: 1, subtotalCents: 50000, taxCents: 0, totalCents: 50000,
    });
  });

  it("recovers 13% even when the stored tax was rounded to the cent", () => {
    // 13% of 33.33 is 4.3329. Stored as 4.33 the raw ratio is 12.991%.
    expect(inferTaxRate(33.33, 4.33)).toBe(13);
    expect(inferTaxRate(33.33, 33.33 * 0.13)).toBe(13);
  });

  it("keeps Quebec's 14.975% in one row for small and large invoices", () => {
    const s = summarizeTax([
      inv({ subtotal: 100, tax: 14.98, total: 114.98 }),
      inv({ subtotal: 1000, tax: 149.75, total: 1149.75 }),
      inv({ subtotal: 50, tax: 50 * (14.975 / 100), total: 57.49 }),
    ], Q4_2026);
    expect(cad(s).rates.map((r) => [r.label, r.count])).toEqual([["14.975%", 3]]);
  });

  it("keeps an uncommon rate rather than forcing it onto a common one", () => {
    expect(inferTaxRate(100, 7)).toBe(7);
    expect(inferTaxRate(80, 10)).toBe(12.5);
    expect(rateLabel(12.5)).toBe("12.5%");
  });

  it("lists tax with no subtotal as 'Rate unknown', after every real rate", () => {
    const s = summarizeTax([inv({ subtotal: 0, tax: 5, total: 5 }), inv()], Q4_2026);
    expect(cad(s).rates.map((r) => r.label)).toEqual(["13%", "Rate unknown"]);
    expect(inferTaxRate(0, 0)).toBe(0);
  });
});

describe("taxSummary: rounding to cents", () => {
  it("rounds half up, the same way the invoice prints the amount", () => {
    // 1.005 * 100 is 100.49999999999999 in floating point, which would round
    // down to 100. The invoice shows $1.01, so the report must too.
    expect(toCents(1.005)).toBe(101);
    expect(toCents(14.975)).toBe(1498);
    expect(toCents(0.125)).toBe(13);
    expect(toCents(1.9649999999999999)).toBe(196);
  });

  it("agrees with the app's own money formatting on many real tax amounts", () => {
    const shown = (n) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false });
    for (let c = 1; c < 20000; c += 7) {
      for (const rate of [5, 13, 14.975, 15]) {
        const tax = (c / 100) * (rate / 100);
        expect(centsToDecimal(toCents(tax))).toBe(shown(tax));
      }
    }
  });

  it("accepts numbers sent as strings and treats junk as zero", () => {
    expect(toCents("14.975")).toBe(1498);
    expect(toCents("100")).toBe(10000);
    expect(toCents(null)).toBe(0);
    expect(toCents(undefined)).toBe(0);
    expect(toCents("abc")).toBe(0);
    expect(toCents(0.004)).toBe(0);
  });

  it("adds a thousand 10-cent taxes to exactly $100.00 (floats give 99.9999999999986)", () => {
    const invoices = Array.from({ length: 1000 }, () => inv({ subtotal: 1, tax: 0.1, total: 1.1 }));
    const totals = cad(summarizeTax(invoices, Q4_2026)).totals;
    expect(totals.taxCents).toBe(10000);
    expect(totals.totalCents).toBe(110000);
  });

  it("rounds each invoice first, so the sum matches the invoices you sent", () => {
    // Each invoice showed $1.01 of tax. Adding the raw 1.005s first and
    // rounding once at the end comes out short of the $3.03 actually charged.
    const invoices = [1, 2, 3].map(() => inv({ subtotal: 20.1, tax: 1.005, total: 21.105 }));
    expect(cad(summarizeTax(invoices, Q4_2026)).totals.taxCents).toBe(303);
  });

  it("writes cents back as plain decimals with integer maths", () => {
    expect(centsToDecimal(0)).toBe("0.00");
    expect(centsToDecimal(5)).toBe("0.05");
    expect(centsToDecimal(123456)).toBe("1234.56");
    expect(centsToDecimal(-250)).toBe("-2.50");
  });
});

describe("taxSummary: paid and unpaid", () => {
  it("splits each currency's totals by whether the invoice is paid", () => {
    const s = summarizeTax([
      inv({ status: "paid", subtotal: 100, tax: 13, total: 113 }),
      inv({ status: "sent", subtotal: 200, tax: 26, total: 226 }),
      inv({ status: "paid", subtotal: 300, tax: 39, total: 339 }),
      inv({ status: "paid", currency: "USD", subtotal: 50, tax: 0, total: 50 }),
    ], Q4_2026);
    const c = cad(s);
    expect(c.paid).toEqual({ count: 2, subtotalCents: 40000, taxCents: 5200, totalCents: 45200 });
    expect(c.unpaid).toEqual({ count: 1, subtotalCents: 20000, taxCents: 2600, totalCents: 22600 });
    expect(c.paid.taxCents + c.unpaid.taxCents).toBe(c.totals.taxCents);
    expect(s.currencies[1].unpaid.count).toBe(0);
  });
});

describe("taxSummary CSV and PDF", () => {
  const summary = summarizeTax([
    inv({ status: "paid", subtotal: 1234.5, tax: 160.49, total: 1394.99 }),
    inv({ status: "sent", subtotal: 100, tax: 0, total: 100 }),
    inv({ status: "sent", currency: "USD", subtotal: 10, tax: 0.5, total: 10.5 }),
  ], Q4_2026);

  it("has one header row and a row per rate, all rates, paid and unpaid", () => {
    const lines = buildTaxSummaryCsv(summary).split("\r\n");
    expect(lines[0]).toBe('"Period","Currency","Row","Invoices","Sales before tax","Tax charged","Total"');
    expect(lines.slice(1).map((l) => l.split(",").slice(1, 3).join(","))).toEqual([
      '"CAD","No tax (0%)"', '"CAD","13%"', '"CAD","All rates"', '"CAD","Paid"', '"CAD","Unpaid"',
      '"USD","5%"', '"USD","All rates"', '"USD","Paid"', '"USD","Unpaid"',
    ]);
  });

  it("writes amounts as plain decimals a spreadsheet reads as numbers", () => {
    const allRates = buildTaxSummaryCsv(summary).split("\r\n")[3];
    expect(allRates).toBe('"Q4 2026 (Oct to Dec)","CAD","All rates","2","1334.50","160.49","1494.99"');
  });

  it("is just the header when nothing counted", () => {
    expect(buildTaxSummaryCsv(summarizeTax([], Q4_2026)).split("\r\n")).toHaveLength(1);
  });

  it("builds a PDF that carries the accountant note and a table per currency", () => {
    const pdf = buildTaxSummaryPdf(summary, { businessName: "Maple Plumbing", preparedOn: new Date(2026, 11, 6) }).output();
    expect(pdf).toContain("GST/HST summary");
    expect(pdf).toContain("Maple Plumbing");
    expect(pdf).toContain("Prepared 2026-12-06");
    expect(pdf).toContain(TAX_SUMMARY_NOTE.split(".")[0]);
    expect(pdf).toContain("CAD: by tax rate");
    expect(pdf).toContain("USD: paid and unpaid");
    expect(pdf).toContain("1,394.99");
  });
});

// ─── Expenses: GST/HST paid and the net figure ───────────────────────────────

function exp(overrides = {}) {
  return { id: `e${nextId++}`, date: "2026-11-10", currency: "CAD", total: 113, gst_hst: 13, other_tax: 0, ...overrides };
}

describe("taxSummary: GST/HST paid on expenses", () => {
  it("adds up GST/HST paid on expenses dated in the period, by currency", () => {
    const s = summarizeExpenseTax([
      exp({ gst_hst: 13 }),
      exp({ gst_hst: 2.5, date: "2026-12-31" }),
      exp({ gst_hst: 5, currency: "USD" }),
      exp({ gst_hst: 99, date: "2026-09-30" }),   // Q3
      exp({ gst_hst: 99, date: "2027-01-01" }),   // next year
    ], Q4_2026);
    expect(s.expenseCount).toBe(3);
    expect(s.currencies.map((c) => [c.currency, c.count, c.gstHstCents])).toEqual([["CAD", 2, 1550], ["USD", 1, 500]]);
  });

  it("keeps PST and QST out of GST/HST paid", () => {
    const s = summarizeExpenseTax([exp({ gst_hst: 0.97, other_tax: 1.94, total: 22.38 })], Q4_2026);
    expect(s.currencies[0]).toMatchObject({ gstHstCents: 97, otherTaxCents: 194, totalCents: 2238 });
  });

  it("adds a thousand 10-cent GST amounts to exactly $100.00", () => {
    const s = summarizeExpenseTax(Array.from({ length: 1000 }, () => exp({ gst_hst: 0.1 })), Q4_2026);
    expect(s.currencies[0].gstHstCents).toBe(10000);
  });

  it("skips expenses with no usable date and anything marked deleted", () => {
    const s = summarizeExpenseTax([exp({ date: null }), exp({ date: "11/10/2026" }), exp({ deleted_at: "2026-11-11" })], Q4_2026);
    expect(s.expenseCount).toBe(0);
  });
});

describe("taxSummary: net GST/HST", () => {
  const invoices = [inv({ tax: 130, subtotal: 1000, total: 1130 }), inv({ currency: "USD", tax: 0, subtotal: 50, total: 50 })];

  it("is tax charged on invoices minus GST/HST paid on expenses, per currency", () => {
    const s = summarizeTax(invoices, Q4_2026, [exp({ gst_hst: 13 }), exp({ gst_hst: 6.5 })]);
    expect(s.expenseCount).toBe(2);
    expect(s.gstHst).toEqual([
      { currency: "CAD", invoiceCount: 1, collectedCents: 13000, expenseCount: 2, paidCents: 1950, netCents: 11050 },
      { currency: "USD", invoiceCount: 1, collectedCents: 0, expenseCount: 0, paidCents: 0, netCents: 0 },
    ]);
  });

  it("with no expenses in the period, paid is zero and the net is the tax charged", () => {
    const s = summarizeTax(invoices, Q4_2026, [exp({ date: "2026-01-15" })]);
    expect(s.expenseCount).toBe(0);
    expect(cad({ currencies: s.gstHst })).toMatchObject({ paidCents: 0, netCents: 13000 });
  });

  it("with no expenses at all, it is the same", () => {
    const s = summarizeTax(invoices, Q4_2026, []);
    expect(s.gstHst.map((r) => r.netCents)).toEqual([13000, 0]);
  });

  it("can go below zero when more GST/HST was paid than charged", () => {
    const s = summarizeTax([], Q4_2026, [exp({ gst_hst: 45.5 })]);
    expect(s.gstHst).toEqual([{ currency: "CAD", invoiceCount: 0, collectedCents: 0, expenseCount: 1, paidCents: 4550, netCents: -4550 }]);
  });

  it("never takes USD expenses off CAD invoices", () => {
    const s = summarizeTax(invoices, Q4_2026, [exp({ currency: "USD", gst_hst: 3 })]);
    expect(s.gstHst.find((r) => r.currency === "CAD").netCents).toBe(13000);
    expect(s.gstHst.find((r) => r.currency === "USD").netCents).toBe(-300);
  });

  it("is empty for a period with no invoices and no expenses", () => {
    expect(summarizeTax([], Q4_2026, []).gstHst).toEqual([]);
  });

  it("is left out (null) when the expenses are not given, for example when they failed to load", () => {
    expect(summarizeTax(invoices, Q4_2026).gstHst).toBeNull();
    expect(summarizeTax(invoices, Q4_2026, undefined).gstHst).toBeNull();
  });

  it("netGstHst lists CAD first, then other currencies A to Z", () => {
    const rows = netGstHst({ currencies: [] }, { currencies: [
      { currency: "USD", count: 1, gstHstCents: 1 }, { currency: "EUR", count: 1, gstHstCents: 1 }, { currency: "CAD", count: 1, gstHstCents: 1 },
    ] });
    expect(rows.map((r) => r.currency)).toEqual(["CAD", "EUR", "USD"]);
  });
});

describe("taxSummary CSV and PDF: net GST/HST", () => {
  const summary = summarizeTax(
    [inv({ status: "paid", subtotal: 100, tax: 13, total: 113 })],
    Q4_2026,
    [exp({ gst_hst: 4.73, total: 41.11 })],
  );

  it("adds a second table after a blank line: tax charged, GST/HST paid and net", () => {
    const lines = buildTaxSummaryCsv(summary).split("\r\n");
    const blank = lines.indexOf("");
    expect(blank).toBeGreaterThan(0);
    expect(lines.slice(blank + 1)).toEqual([
      '"Period","Currency","Row","Count","Amount"',
      '"Q4 2026 (Oct to Dec)","CAD","Tax charged on invoices","1","13.00"',
      '"Q4 2026 (Oct to Dec)","CAD","GST/HST paid on expenses","1","4.73"',
      '"Q4 2026 (Oct to Dec)","CAD","Net GST/HST (collected minus paid)","","8.27"',
    ]);
  });

  it("leaves the first table exactly as it was", () => {
    const lines = buildTaxSummaryCsv(summary).split("\r\n");
    expect(lines[0]).toBe('"Period","Currency","Row","Invoices","Sales before tax","Tax charged","Total"');
    expect(lines[2]).toBe('"Q4 2026 (Oct to Dec)","CAD","All rates","1","100.00","13.00","113.00"');
  });

  it("writes a negative net as a plain negative decimal", () => {
    const lines = buildTaxSummaryCsv(summarizeTax([], Q4_2026, [exp({ gst_hst: 2.5 })])).split("\r\n");
    expect(lines[lines.length - 1]).toBe('"Q4 2026 (Oct to Dec)","CAD","Net GST/HST (collected minus paid)","","-2.50"');
  });

  it("puts the net table and its note in the PDF, keeping the accountant note", () => {
    const pdf = buildTaxSummaryPdf(summary, { preparedOn: new Date(2026, 11, 6) }).output();
    expect(pdf).toContain(TAX_SUMMARY_NOTE.split(".")[0]);
    expect(pdf).toContain("CAD: GST/HST collected and paid");
    expect(pdf).toContain("GST/HST paid on expenses");
    expect(pdf).toContain("Net GST/HST \\(collected minus paid\\)");
    expect(pdf).toContain("8.27");
    expect(pdf).toContain(NET_NOTE.split(" minus")[0]);
  });

  it("still shows expenses in the PDF when the period has no invoices", () => {
    const pdf = buildTaxSummaryPdf(summarizeTax([], Q4_2026, [exp({ gst_hst: 2.5 })])).output();
    expect(pdf).toContain("No sent or paid invoices in this period.");
    expect(pdf).toContain("CAD: GST/HST collected and paid");
    expect(pdf).toContain("-2.50");
  });
});

}); // Invoice Logic
