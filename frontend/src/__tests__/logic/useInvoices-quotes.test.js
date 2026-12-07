/*
  ══════════════════════════════════════════════════════════════════════════════
  LOGIC TEST: useInvoices: quotes stay out of the money
  File: logic/useInvoices-quotes.test.js
  ══════════════════════════════════════════════════════════════════════════════

  WHY THIS MATTERS:
  ─────────────────
  Quotes and invoices live in the same receipts list. The sidebar's Revenue
  and Outstanding numbers, and the Draft/Sent/Paid/Voided counts, are about
  money the user is owed. A sent quote is NOT money owed: if it leaked into
  Outstanding, the dashboard would overstate what clients owe. The Quotes tab
  must show only quotes, and the status tabs must show only invoices.

  The hook also drives the create flow: openNewReceipt("quote") has to tell
  the form to start in quote mode, and accepting a quote has to update the
  same row in place (Q- becomes INV-) after the user confirms.

  WHAT WE VERIFY:
  ───────────────
  1.  outstanding sums sent invoices only, never sent quotes
  2.  revenue sums paid invoices only
  3.  status counts (draft/sent/paid/voided) exclude quotes
  4.  counts.quotes is the number of quotes
  5.  invoiceCount is the number of non-quote rows
  6.  filter "quotes" returns only quotes
  7.  status filters return only invoices
  8.  filter "ALL" returns both
  9.  rows with no document_type count as invoices
  10. openNewReceipt sets newDocumentType (invoice by default, quote on request)
  11. handleConvertQuote converts in place after confirm (sending the local
      date), and not without it; server errors and network failures leave
      the quote untouched
  ══════════════════════════════════════════════════════════════════════════════
*/

import { renderHook, act, waitFor } from "@testing-library/react";
import { vi, describe, it, expect, beforeEach, afterEach } from "vitest";

vi.mock("posthog-js", () => ({ default: { capture: vi.fn() } }));

vi.mock("../../api/receipts", () => ({
  fetchReceipts: vi.fn(),
  fetchReceiptById: vi.fn(),
  createReceipt: vi.fn(),
  updateReceipt: vi.fn(),
  deleteReceipt: vi.fn(),
  convertQuoteToInvoice: vi.fn(),
}));

import { useInvoices } from "../../features/invoices/useInvoices";
import { fetchReceipts, convertQuoteToInvoice } from "../../api/receipts";

describe("Invoice Logic", () => {

// Mixed list: every status appears as both an invoice and a quote, so any
// place that forgets to exclude quotes shows up as a wrong number.
const ROWS = [
  { id: "i1", receipt_number: "INV-001001", document_type: "invoice", status: "draft",  subtotal: "10",  total: "11.30" },
  { id: "i2", receipt_number: "INV-001002", document_type: "invoice", status: "sent",   subtotal: "100", total: "113" },
  { id: "i3", receipt_number: "INV-001003", document_type: "invoice", status: "paid",   subtotal: "200", total: "226" },
  { id: "i4", receipt_number: "INV-001004", document_type: "invoice", status: "voided", subtotal: "50",  total: "56.50" },
  // Legacy row from before migration 020: no document_type, must count as an invoice
  { id: "i5", receipt_number: "INV-000999", status: "sent", subtotal: "20", total: "22.60" },
  { id: "q1", receipt_number: "Q-001005",  document_type: "quote",   status: "draft",  subtotal: "999", total: "1000" },
  { id: "q2", receipt_number: "Q-001006",  document_type: "quote",   status: "sent",   subtotal: "5000", total: "5650" },
  { id: "q3", receipt_number: "Q-001007",  document_type: "quote",   status: "voided", subtotal: "300", total: "339" },
  // A quote can't be paid server-side, but if one ever arrived, revenue must still ignore it
  { id: "q4", receipt_number: "Q-001008",  document_type: "quote",   status: "paid",   subtotal: "7777", total: "8788" },
];

async function renderLoaded(rows = ROWS) {
  fetchReceipts.mockResolvedValue(rows);
  const showToast = vi.fn();
  const hook = renderHook(() =>
    useInvoices({ session: {}, profile: { tier: "pro" }, showToast, onLimitReached: vi.fn() })
  );
  await act(async () => { await hook.result.current.loadReceipts(); });
  await waitFor(() => expect(hook.result.current.receipts).toHaveLength(rows.length));
  return { ...hook, showToast };
}

const ids = (list) => list.map((r) => r.id).sort();

beforeEach(() => vi.clearAllMocks());

describe("useInvoices quotes: money stats", () => {
  it("outstanding sums sent invoices only, never sent quotes", async () => {
    const { result } = await renderLoaded();
    // i2 (113) + i5 (22.60), not q2 (5650)
    expect(result.current.outstanding).toBeCloseTo(135.6, 2);
  });

  it("revenue sums paid invoice subtotals only", async () => {
    const { result } = await renderLoaded();
    // i3 only, not q4
    expect(result.current.revenue).toBeCloseTo(200, 2);
  });

  it("a list with only quotes has zero revenue and zero outstanding", async () => {
    const { result } = await renderLoaded(ROWS.filter((r) => r.document_type === "quote"));
    expect(result.current.revenue).toBe(0);
    expect(result.current.outstanding).toBe(0);
  });
});

describe("useInvoices quotes: counts", () => {
  it("status counts exclude quotes", async () => {
    const { result } = await renderLoaded();
    expect(result.current.counts.draft).toBe(1);
    expect(result.current.counts.sent).toBe(2);
    expect(result.current.counts.paid).toBe(1);
    expect(result.current.counts.voided).toBe(1);
  });

  it("counts.quotes is the number of quotes", async () => {
    const { result } = await renderLoaded();
    expect(result.current.counts.quotes).toBe(4);
  });

  it("invoiceCount is the number of non-quote rows", async () => {
    const { result } = await renderLoaded();
    expect(result.current.invoiceCount).toBe(5);
    expect(result.current.invoiceCount + result.current.counts.quotes).toBe(ROWS.length);
  });

  it("counts.quotes is 0 when there are no quotes", async () => {
    const { result } = await renderLoaded(ROWS.filter((r) => r.document_type !== "quote"));
    expect(result.current.counts.quotes).toBe(0);
    expect(result.current.invoiceCount).toBe(5);
  });
});

describe("useInvoices quotes: filters", () => {
  it("ALL shows invoices and quotes", async () => {
    const { result } = await renderLoaded();
    expect(result.current.filtered).toHaveLength(ROWS.length);
  });

  it("quotes filter shows only quotes", async () => {
    const { result } = await renderLoaded();
    act(() => result.current.setFilter("quotes"));
    expect(ids(result.current.filtered)).toEqual(["q1", "q2", "q3", "q4"]);
  });

  it("sent filter shows only sent invoices, not sent quotes", async () => {
    const { result } = await renderLoaded();
    act(() => result.current.setFilter("sent"));
    expect(ids(result.current.filtered)).toEqual(["i2", "i5"]);
  });

  it("draft, paid and voided filters show only invoices", async () => {
    const { result } = await renderLoaded();
    act(() => result.current.setFilter("draft"));
    expect(ids(result.current.filtered)).toEqual(["i1"]);
    act(() => result.current.setFilter("paid"));
    expect(ids(result.current.filtered)).toEqual(["i3"]);
    act(() => result.current.setFilter("voided"));
    expect(ids(result.current.filtered)).toEqual(["i4"]);
  });
});

describe("useInvoices quotes: new document type", () => {
  it("defaults to invoice", async () => {
    const { result } = await renderLoaded();
    expect(result.current.newDocumentType).toBe("invoice");
    act(() => result.current.openNewReceipt());
    expect(result.current.newDocumentType).toBe("invoice");
    expect(result.current.showForm).toBe(true);
  });

  it("openNewReceipt('quote') starts the form in quote mode", async () => {
    const { result } = await renderLoaded();
    act(() => result.current.openNewReceipt("quote"));
    expect(result.current.newDocumentType).toBe("quote");
    expect(result.current.showForm).toBe(true);
  });

  it("anything other than 'quote' falls back to invoice", async () => {
    const { result } = await renderLoaded();
    act(() => result.current.openNewReceipt("quote"));
    act(() => result.current.openNewReceipt("receipt"));
    expect(result.current.newDocumentType).toBe("invoice");
  });
});

describe("useInvoices quotes: convert to invoice", () => {
  let confirmSpy;
  afterEach(() => confirmSpy?.mockRestore());

  it("updates the same row in place after the user confirms", async () => {
    confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
    convertQuoteToInvoice.mockResolvedValue({
      id: "q2", receipt_number: "INV-001006", document_type: "invoice", status: "draft", total: "5650",
    });
    const { result, showToast } = await renderLoaded();

    await act(async () => { await result.current.handleConvertQuote("q2"); });

    // Sends the browser's local date (YYYY-MM-DD) so an evening conversion
    // isn't stamped with tomorrow's UTC date
    const now = new Date();
    const localToday = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    expect(convertQuoteToInvoice).toHaveBeenCalledWith("q2", localToday);
    const row = result.current.receipts.find((r) => r.id === "q2");
    expect(row.receipt_number).toBe("INV-001006");
    expect(row.document_type).toBe("invoice");
    expect(result.current.receipts).toHaveLength(ROWS.length);
    expect(result.current.counts.quotes).toBe(3);
    expect(result.current.invoiceCount).toBe(6);
    expect(showToast).toHaveBeenCalledWith("Converted to invoice INV-001006.", "success");
  });

  it("does nothing when the user cancels the confirm", async () => {
    confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(false);
    const { result } = await renderLoaded();
    await act(async () => { await result.current.handleConvertQuote("q2"); });
    expect(convertQuoteToInvoice).not.toHaveBeenCalled();
    expect(result.current.counts.quotes).toBe(4);
  });

  it("leaves the quote alone and shows the error when the server refuses", async () => {
    confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
    convertQuoteToInvoice.mockResolvedValue({ error: "Quote not found" });
    const { result, showToast } = await renderLoaded();
    await act(async () => { await result.current.handleConvertQuote("q2"); });
    expect(result.current.receipts.find((r) => r.id === "q2").document_type).toBe("quote");
    expect(showToast).toHaveBeenCalledWith("Quote not found");
  });

  it("keeps the quote and shows a toast when the request throws", async () => {
    confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
    convertQuoteToInvoice.mockRejectedValue(new Error("network down"));
    const { result, showToast } = await renderLoaded();
    await act(async () => { await result.current.handleConvertQuote("q2"); });
    expect(result.current.receipts.find((r) => r.id === "q2").document_type).toBe("quote");
    expect(showToast).toHaveBeenCalledTimes(1);
    expect(showToast.mock.calls[0][0]).toMatch(/could not convert quote/i);
  });
});

}); // Invoice Logic
