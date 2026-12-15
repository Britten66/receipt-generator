/*
  A new invoice must never be saved with a $0.00 total when its lines add up
  to more.

  The bug (fixed 2026-12-14): closing a new invoice without pressing Save keeps
  it as a draft, and the app sent the lines but not the subtotal, tax or total.
  The receipts function saved those as 0, so the invoice, its PDF and the email
  all said Total $0.00 while a line said $700.00.

  The app now sends the totals (ReceiptForm.test.jsx checks that). The receipts
  function also works them out from the lines when they are missing, for
  anyone still running an older copy of the app.
*/

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { receiptTotals } from "../../../../supabase/functions/_shared/receiptTotals.ts";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const RECEIPTS_FN = readFileSync(resolve(REPO_ROOT, "supabase/functions/receipts/index.ts"), "utf8");

const lines = [
  { description: "Built and launched", quantity: 1, unit_price: 0, total: 0 },
  { description: "Monthly standard", quantity: 1, unit_price: 700, total: 700 },
];

describe("receiptTotals: a draft saved without totals", () => {
  it("adds up the lines when the subtotal and total are missing", () => {
    expect(receiptTotals({}, lines)).toEqual({ subtotal: 700, tax: 0, total: 700 });
  });

  it("treats null and empty totals as missing", () => {
    expect(receiptTotals({ subtotal: null, total: "" }, lines)).toEqual({ subtotal: 700, tax: 0, total: 700 });
  });

  it("adds the tax it was sent to the worked-out subtotal", () => {
    expect(receiptTotals({ tax: 91 }, lines)).toEqual({ subtotal: 700, tax: 91, total: 791 });
  });

  it("rounds to the cent", () => {
    const thirds = [{ total: 0.1 }, { total: 0.2 }];
    expect(receiptTotals({}, thirds)).toEqual({ subtotal: 0.3, tax: 0, total: 0.3 });
  });

  it("gives 0 for no lines, odd lines or a missing list", () => {
    expect(receiptTotals({}, [])).toEqual({ subtotal: 0, tax: 0, total: 0 });
    expect(receiptTotals({}, [null, "x", { total: "abc" }, { total: -50 }])).toEqual({ subtotal: 0, tax: 0, total: 0 });
    expect(receiptTotals({}, undefined)).toEqual({ subtotal: 0, tax: 0, total: 0 });
  });
});

describe("receiptTotals: totals the app did send are kept", () => {
  it("keeps the subtotal, tax and total as sent", () => {
    expect(receiptTotals({ subtotal: 700, tax: 91, total: 791 }, lines)).toEqual({ subtotal: 700, tax: 91, total: 791 });
  });

  it("keeps a total of 0 that was really sent", () => {
    expect(receiptTotals({ subtotal: 0, tax: 0, total: 0 }, lines)).toEqual({ subtotal: 0, tax: 0, total: 0 });
  });

  it("still clamps amounts to the safe range", () => {
    expect(receiptTotals({ subtotal: -5, tax: -1, total: 2e12 }, [])).toEqual({ subtotal: 0, tax: 0, total: 999_999_999 });
  });
});

describe("receipts function uses it for new invoices", () => {
  it("works out the totals with receiptTotals before saving", () => {
    expect(RECEIPTS_FN).toMatch(/import \{ receiptTotals \} from "\.\.\/_shared\/receiptTotals\.ts"/);
    expect(RECEIPTS_FN).toMatch(/const \{ subtotal, tax, total \} = receiptTotals\(body, raw_items\)/);
    expect(RECEIPTS_FN).not.toMatch(/subtotal: num\(body\.subtotal\)/);
  });
});
