/*
  ══════════════════════════════════════════════════════════════════════════════
  BUSINESS LOGIC TEST: reading Canadian receipts
  File: logic/receipt-parser.test.js
  ══════════════════════════════════════════════════════════════════════════════

  WHY THIS MATTERS:
  ─────────────────
  "Scan a receipt" fills in an expense from the text on-device OCR found.
  The person checks every field before saving, but a wrong GST/HST amount
  that looks plausible can slip through and end up in the GST/HST summary.
  These tests use realistic receipt text (made-up "Sample" businesses only)
  and lock in what is read, and what is deliberately left blank.

  TESTS THE REAL MODULE:
  ──────────────────────
  frontend/src/features/expenses/receiptParser.js

  WHAT WE VERIFY:
  ───────────────
  1. Amounts: English and French formats, never percentages or litres
  2. Dates: ISO and month names first, ambiguous numeric dates left blank
  3. Whole receipts: hardware store, gas station, restaurant with a tip,
     Quebec (TPS and TVQ), coffee shop, office supply store with a plain
     "Tax" line, BC (GST and PST), amounts on the line after their label,
     and a messy OCR read
  4. Nothing readable gives nulls, never a guess
  ══════════════════════════════════════════════════════════════════════════════
*/

import { describe, it, expect } from "vitest";
import { findAmounts, parseReceiptDate, parseReceiptText, parseVendor } from "../../features/expenses/receiptParser";

const receipt = (lines) => lines.join("\n");

describe("Expenses", () => {

describe("receiptParser: amounts", () => {
  it("reads English amounts with or without thousands separators and a dollar sign", () => {
    expect(findAmounts("TOTAL $1,252.86")).toEqual([125286]);
    expect(findAmounts("SUBTOTAL 36.38")).toEqual([3638]);
    expect(findAmounts("3 @ 4.98   14.94")).toEqual([498, 1494]);
  });

  it("reads French amounts: decimal comma, space for thousands, $ after", () => {
    expect(findAmounts("Total 22,38 $")).toEqual([2238]);
    expect(findAmounts("Sous-total 1 234,56")).toEqual([123456]);
  });

  it("ignores percentages, litres, prices per litre and registration numbers", () => {
    expect(findAmounts("HST 13.00%")).toEqual([]);
    expect(findAmounts("TVQ 9,975% 1,94")).toEqual([194]);
    expect(findAmounts("42.318 L @ 1.429 $/L")).toEqual([]);
    expect(findAmounts("GST# 12345 6789 RT0001")).toEqual([]);
    expect(findAmounts("PAPER 8.5X11")).toEqual([]);
  });

  it("allows for OCR reading $ as S and a space around the decimal point", () => {
    expect(findAmounts("TOTAL S64.39")).toEqual([6439]);
    expect(findAmounts("TOTAL 64 .39")).toEqual([6439]);
  });
});

describe("receiptParser: dates", () => {
  it("reads ISO dates and year-first dates with slashes", () => {
    expect(parseReceiptDate("2026-11-03 14:22")).toBe("2026-11-03");
    expect(parseReceiptDate("2026/11/20 15:03")).toBe("2026-11-20");
  });

  it("reads month names in English and French, either order", () => {
    expect(parseReceiptDate("Nov 3, 2026 08:14")).toBe("2026-11-03");
    expect(parseReceiptDate("November 21, 2026")).toBe("2026-11-21");
    expect(parseReceiptDate("03 NOV 2026 10:41 AM")).toBe("2026-11-03");
    expect(parseReceiptDate("1er décembre 2026")).toBe("2026-12-01");
    expect(parseReceiptDate("12-JAN-26")).toBe("2026-01-12");
  });

  it("uses a numeric date only when it can mean just one day", () => {
    expect(parseReceiptDate("11/28/2026 7:42 PM")).toBe("2026-11-28");
    expect(parseReceiptDate("28/11/2026")).toBe("2026-11-28");
    expect(parseReceiptDate("05/05/2026")).toBe("2026-05-05");
    // March 11 or November 3? Left for the person to enter.
    expect(parseReceiptDate("03/11/2026 09:12")).toBeNull();
  });

  it("prefers an ISO or month-name date over an ambiguous one", () => {
    expect(parseReceiptDate("03/11/2026\nPrinted Nov 3, 2026")).toBe("2026-11-03");
  });

  it("rejects days that are not on the calendar and old two-digit years", () => {
    expect(parseReceiptDate("2026-02-30")).toBeNull();
    expect(parseReceiptDate("MAR 2 12.99")).toBeNull();
  });
});

describe("receiptParser: vendor", () => {
  it("skips addresses, phone numbers, city lines and 'receipt' headers", () => {
    expect(parseVendor(["RECEIPT", "1234 Main St", "(902) 555-0199", "Sample Bakery"])).toBe("Sample Bakery");
    expect(parseVendor(["Halifax NS", "SAMPLE FLORIST"])).toBe("SAMPLE FLORIST");
  });

  it("takes the name after 'Welcome to' and drops a store number", () => {
    expect(parseVendor(["Welcome to Sample Bakery"])).toBe("Sample Bakery");
    expect(parseVendor(["Sample Cafe #4521"])).toBe("Sample Cafe");
  });

  it("keeps a name that starts with a digit", () => {
    expect(parseVendor(["24-7 Sample Market"])).toBe("24-7 Sample Market");
  });
});

describe("receiptParser: whole receipts", () => {
  it("hardware store, Ontario, HST 13%", () => {
    const text = receipt([
      "SAMPLE HARDWARE STORE",
      "1234 KING ST W",
      "TORONTO, ON M5V 1A1",
      "(416) 555-0199",
      "STORE 7001   REG 12   TRANS 4521",
      "2026-11-03  14:22",
      "2X4X8 SPF STUD        3 @ 4.98     14.94",
      "DECK SCREWS 2.5IN                  12.47",
      "WOOD GLUE                           8.97",
      "SUBTOTAL                           36.38",
      "HST 13%                             4.73",
      "TOTAL                             $41.11",
      "CREDIT                            41.11",
      "HST REG # 123456789RT0001",
    ]);
    expect(parseReceiptText(text)).toEqual({
      vendor: "SAMPLE HARDWARE STORE", date: "2026-11-03",
      subtotal: 36.38, gstHst: 4.73, otherTax: null, total: 41.11,
    });
  });

  it("gas station, Alberta, GST included in the fuel price", () => {
    const text = receipt([
      "SAMPLE GAS STATION",
      "5520 GATEWAY BLVD NW",
      "EDMONTON AB T6H 2H6",
      "Nov 3, 2026   08:14",
      "PUMP 04  REGULAR",
      "42.318 L @ 1.429 $/L",
      "FUEL TOTAL           $60.47",
      "GST INCLUDED          $2.88",
      "TOTAL                $60.47",
      "DEBIT                $60.47",
      "GST# 12345 6789 RT0001",
      "THANK YOU",
    ]);
    // No subtotal printed: worked out as total minus GST.
    expect(parseReceiptText(text)).toEqual({
      vendor: "SAMPLE GAS STATION", date: "2026-11-03",
      subtotal: 57.59, gstHst: 2.88, otherTax: null, total: 60.47,
    });
  });

  it("restaurant, Nova Scotia, HST 14%, with a tip on the card slip", () => {
    const text = receipt([
      "Sample Restaurant",
      "1475 Water St, Halifax NS",
      "Server: Amy   Table 12",
      "11/28/2026 7:42 PM",
      "2 Fish & Chips          44.00",
      "1 Caesar Salad          14.00",
      "2 Pint House Lager      18.00",
      "Subtotal                76.00",
      "HST 14%                 10.64",
      "Total                   86.64",
      "Tip                     15.00",
      "Total                  101.64",
      "Thank you!",
    ]);
    // The total is what was paid, tip included.
    expect(parseReceiptText(text)).toEqual({
      vendor: "Sample Restaurant", date: "2026-11-28",
      subtotal: 76, gstHst: 10.64, otherTax: null, total: 101.64,
    });
  });

  it("Quebec convenience store, in French, with TPS (GST) and TVQ (QST)", () => {
    const text = receipt([
      "SAMPLE DÉPANNEUR",
      "1234, rue Saint-Denis",
      "Montréal (Québec) H2X 3K8",
      "Date: 2026-11-03 18:05",
      "PILES AA (4)             9,99",
      "RUBAN ADHÉSIF            5,49",
      "STYLOS (10)              3,99",
      "Sous-total              19,47",
      "TPS 5%                   0,97",
      "TVQ 9,975%               1,94",
      "Total                   22,38 $",
      "TPS: 123456789 RT0001",
      "TVQ: 1234567890 TQ0001",
      "Merci de votre visite!",
    ]);
    // QST is provincial, so it goes in other tax, not GST/HST.
    expect(parseReceiptText(text)).toEqual({
      vendor: "SAMPLE DÉPANNEUR", date: "2026-11-03",
      subtotal: 19.47, gstHst: 0.97, otherTax: 1.94, total: 22.38,
    });
  });

  it("coffee shop, Alberta, GST only, with an ambiguous date left blank", () => {
    const text = receipt([
      "Sample Cafe #4521",
      "Calgary AB",
      "03/11/2026 09:12",
      "1 Med Dark Roast    2.29",
      "1 Sesame Bagel      2.19",
      "SUBTOTAL            4.48",
      "GST                 0.22",
      "TOTAL               4.70",
    ]);
    expect(parseReceiptText(text)).toEqual({
      vendor: "Sample Cafe", date: null,
      subtotal: 4.48, gstHst: 0.22, otherTax: null, total: 4.7,
    });
  });

  it("office supply store, Ontario, a plain 'Tax' line worked out as HST from its rate", () => {
    const text = receipt([
      "SAMPLE OFFICE SUPPLY",
      "Store 112  Ottawa ON",
      "Receipt 0042-112-7781",
      "03 NOV 2026  10:41 AM",
      "PRINTER PAPER 8.5X11     12.99",
      "INK CARTRIDGE 63XL       54.99",
      "Sub-Total                67.98",
      "Tax                       8.84",
      "Total                    76.82",
    ]);
    expect(parseReceiptText(text)).toEqual({
      vendor: "SAMPLE OFFICE SUPPLY", date: "2026-11-03",
      subtotal: 67.98, gstHst: 8.84, otherTax: null, total: 76.82,
    });
  });

  it("pharmacy, BC, GST 5% and PST 7% on separate lines", () => {
    const text = receipt([
      "SAMPLE PHARMACY",
      "Vancouver BC",
      "2026/11/20 15:03",
      "USB-C CABLE 2M          19.99",
      "PHONE CASE              29.99",
      "SUBTOTAL                49.98",
      "GST 5%                   2.50",
      "PST 7%                   3.50",
      "TOTAL                   55.98",
    ]);
    expect(parseReceiptText(text)).toEqual({
      vendor: "SAMPLE PHARMACY", date: "2026-11-20",
      subtotal: 49.98, gstHst: 2.5, otherTax: 3.5, total: 55.98,
    });
  });

  it("building supply, Nova Scotia, each amount on the line after its label", () => {
    const text = receipt([
      "SAMPLE BUILDING SUPPLY",
      "Dartmouth NS",
      "November 21, 2026",
      "TABLE SAW 10IN",
      "1,099.00",
      "SUBTOTAL",
      "1,099.00",
      "HST 14%",
      "153.86",
      "TOTAL",
      "1,252.86",
    ]);
    expect(parseReceiptText(text)).toEqual({
      vendor: "SAMPLE BUILDING SUPPLY", date: "2026-11-21",
      subtotal: 1099, gstHst: 153.86, otherTax: null, total: 1252.86,
    });
  });

  it("a messy OCR read: 0 for O, 5 for S, 1 for I, S for $, stray marks", () => {
    const text = receipt([
      "~ SAMPLE AUT0M0T1VE ~",
      "#0123 KANATA ON",
      "Tel 613-555-0142",
      "Date: N0v 14, 2026",
      "MOTOR OIL 5W30 5L      34.99",
      'WIPER BLADE 22"        21.99',
      "SUBT0TAL               56.98",
      "H5T 13%                 7.41",
      "T0TAL                  S64.39",
      "CREDIT                 64.39",
    ]);
    expect(parseReceiptText(text)).toEqual({
      vendor: "SAMPLE AUTOMOTIVE", date: "2026-11-14",
      subtotal: 56.98, gstHst: 7.41, otherTax: null, total: 64.39,
    });
  });

  it("works out the total when only the subtotal and taxes were read", () => {
    const text = receipt(["Sample Bakery", "Subtotal 10.00", "GST 0.50"]);
    expect(parseReceiptText(text)).toMatchObject({ subtotal: 10, gstHst: 0.5, total: 10.5 });
  });

  it("splits a plain 12% tax line into 5% GST and the rest as PST", () => {
    const text = receipt(["Sample Florist", "Subtotal 50.00", "Tax 6.00", "Total 56.00"]);
    expect(parseReceiptText(text)).toMatchObject({ gstHst: 2.5, otherTax: 3.5 });
  });

  it("ignores 'Total savings' and a line naming GST and PST together", () => {
    const text = receipt([
      "Sample Grocer",
      "Subtotal 20.00",
      "GST/PST 12% 2.40",
      "Total savings 5.00",
      "Total 22.40",
    ]);
    expect(parseReceiptText(text)).toEqual({
      vendor: "Sample Grocer", date: null,
      subtotal: 20, gstHst: null, otherTax: null, total: 22.4,
    });
  });
});

describe("receiptParser: nothing to read", () => {
  it("returns nulls for empty or unreadable text, never a guess", () => {
    const blank = { vendor: null, date: null, subtotal: null, gstHst: null, otherTax: null, total: null };
    expect(parseReceiptText("")).toEqual(blank);
    expect(parseReceiptText(null)).toEqual(blank);
    expect(parseReceiptText("~~ ## .. ||\n@@ 12 34")).toEqual(blank);
  });

  it("does not invent a subtotal when no tax was found", () => {
    expect(parseReceiptText("Sample Bakery\nTOTAL 9.50")).toMatchObject({ subtotal: null, gstHst: null, total: 9.5 });
  });
});

}); // Expenses
