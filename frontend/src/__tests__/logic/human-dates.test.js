/*
  ══════════════════════════════════════════════════════════════════════════════
  LOGIC TEST: plain-English dates on the dashboard
  File: logic/human-dates.test.js
  ══════════════════════════════════════════════════════════════════════════════

  WHY THIS MATTERS:
  ─────────────────
  The dashboard says "12 days late" or "Due in 9 days" instead of raw dates,
  and opens with "Clients owe you ...". Those words must be exactly true:
  no made-up paid dates, no adding CAD and USD together, quotes never
  counted as money owed.
  ══════════════════════════════════════════════════════════════════════════════
*/

import { describe, it, expect } from "vitest";
import { whenText, moneySummary } from "../../features/invoices/humanDates";

const TODAY = "2026-12-07";
const inv = (o) => ({ document_type: "invoice", status: "sent", currency: "CAD", date: "2026-11-20", total: 100, ...o });

describe("Invoice Logic", () => {
  describe("Human dates in the list", () => {
    it("says how late an overdue invoice is", () => {
      expect(whenText(inv({ due_by: "2026-11-25" }), TODAY)).toEqual({ text: "12 days late", tone: "late" });
      expect(whenText(inv({ due_by: "2026-12-06" }), TODAY)).toEqual({ text: "1 day late", tone: "late" });
    });

    it("counts down to the due date", () => {
      expect(whenText(inv({ due_by: "2026-12-07" }), TODAY).text).toBe("Due today");
      expect(whenText(inv({ due_by: "2026-12-08" }), TODAY).text).toBe("Due tomorrow");
      expect(whenText(inv({ due_by: "2026-12-16" }), TODAY)).toEqual({ text: "Due in 9 days", tone: "soon" });
    });

    it("shows a plain date when the due date is far off or missing", () => {
      expect(whenText(inv({ due_by: "2027-01-31" }), TODAY).text).toMatch(/^Due Jan 31/);
      expect(whenText(inv({ due_by: null }), TODAY).text).toMatch(/^Sent Nov 20/);
    });

    it("never invents a paid date", () => {
      expect(whenText(inv({ status: "paid", due_by: "2026-11-01" }), TODAY).text).toMatch(/^Paid · invoiced Nov 20/);
    });

    it("labels drafts, quotes and voided invoices", () => {
      expect(whenText(inv({ status: "draft" }), TODAY).text).toMatch(/^Draft · Nov 20/);
      expect(whenText(inv({ document_type: "quote" }), TODAY).text).toMatch(/^Quote · Nov 20/);
      expect(whenText(inv({ status: "voided" }), TODAY).text).toBe("Voided");
    });
  });

  describe("The money summary", () => {
    it("is empty with no invoices, and calm when nothing is owed", () => {
      expect(moneySummary([], TODAY)).toBeNull();
      expect(moneySummary([inv({ status: "paid" })], TODAY)).toEqual({ owed: "Nobody owes you anything right now.", late: "" });
    });

    it("adds up what is owed and names a single late client", () => {
      const s = moneySummary([
        inv({ total: 1840, due_by: "2026-11-25", customer_name: "Sample Dental Clinic" }),
        inv({ total: 3210.75, due_by: "2026-12-16" }),
        inv({ status: "paid", total: 999 }),
        inv({ document_type: "quote", total: 5000 }),
      ], TODAY);
      expect(s.owed).toBe("Clients owe you $5,050.75 across 2 invoices.");
      expect(s.late).toBe("Sample Dental Clinic is 12 days late.");
    });

    it("counts several late invoices without naming them all", () => {
      const s = moneySummary([inv({ due_by: "2026-11-25" }), inv({ due_by: "2026-12-01" })], TODAY);
      expect(s.late).toBe("2 invoices are late. The oldest is 12 days late.");
    });

    it("never adds two currencies together", () => {
      const s = moneySummary([inv({ total: 100 }), inv({ total: 50, currency: "USD" })], TODAY);
      expect(s.owed).toMatch(/CAD/);
      expect(s.owed).toMatch(/USD/);
      expect(s.owed).toMatch(/across 2 invoices/);
    });
  });
});
