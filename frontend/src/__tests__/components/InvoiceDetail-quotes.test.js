/*
  ══════════════════════════════════════════════════════════════════════════════
  COMPONENT TEST: InvoiceDetail: quote vs invoice
  File: components/InvoiceDetail-quotes.test.js
  ══════════════════════════════════════════════════════════════════════════════

  WHY THIS MATTERS:
  ─────────────────
  The detail panel renders both invoices and quotes. A quote is not a bill:
  if the panel showed a "Scan to pay" QR code or a "paid" status button on a
  quote, the user (or their client) could treat an unaccepted estimate as
  money owed. The only way forward for a quote is "Convert to Invoice", and
  that button must call the convert handler with the right id, and must not
  appear on a voided quote or on a regular invoice.

  Written as .js with createElement (not .jsx) because vitest.config.js only
  picks up *.test.js / *.test.ts files.

  WHAT WE VERIFY:
  ───────────────
  1.  Quote shows QUOTE title, PREPARED FOR, VALID UNTIL
  2.  Invoice still shows INVOICE title, BILLED TO, DUE
  3.  Convert button shows on a draft or sent quote
  4.  Convert button calls handleConvertQuote with the quote id
  5.  Convert button hidden on a voided quote
  6.  Convert button never shows on an invoice
  7.  Quote status options exclude "paid"
  8.  Invoice status options still include "paid"
  9.  QR pay block hidden on a quote even with a payment_url
  10. QR pay block still shows on an unpaid invoice with a payment_url
  ══════════════════════════════════════════════════════════════════════════════
*/

import { createElement as h } from "react";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { vi, describe, it, expect, afterEach } from "vitest";
import InvoiceDetail from "../../features/invoices/InvoiceDetail";

// Mock posthog so no network calls happen
vi.mock("posthog-js", () => ({ default: { capture: vi.fn() } }));

// Mock ReceiptPDF dynamic imports
vi.mock("../../features/invoices/ReceiptPDF", () => ({
  downloadReceiptPDF: vi.fn(),
  shareReceiptPDF: vi.fn(),
  getPDFBlobUrl: vi.fn(() => Promise.resolve("blob:test")),
}));

// Mock useSendInvoice hook
vi.mock("../../features/invoices/useSendInvoice", () => ({
  useSendInvoice: () => ({
    sendInvoiceTarget: null,
    setSendInvoiceTarget: vi.fn(),
    sendInvoiceEmail: "",
    setSendInvoiceEmail: vi.fn(),
    sendingInvoice: false,
    sendInvoiceConfirming: false,
    setSendInvoiceConfirming: vi.fn(),
    handleSendInvoice: vi.fn(),
  }),
}));

describe("Invoices", () => {

afterEach(() => cleanup());

const MOCK_INVOICE = {
  id: "inv-1",
  receipt_number: "INV-001001",
  document_type: "invoice",
  vendor_name: "My Biz",
  customer_name: "Alice",
  date: "2026-04-14",
  due_by: "2026-05-14",
  status: "draft",
  subtotal: 100,
  tax: 13,
  total: 113,
  notes: "",
  line_items: [{ id: "li1", description: "Web Design", quantity: 1, unit_price: 100, total: 100 }],
};

const MOCK_QUOTE = {
  ...MOCK_INVOICE,
  id: "q-1",
  receipt_number: "Q-001002",
  document_type: "quote",
};

const CONVERT_RE = /convert to invoice/i;

function renderDetail(receipt, profile = { tier: "free" }) {
  const props = {
    selectedReceipt: receipt,
    profile,
    setSelected: vi.fn(),
    openEditReceipt: vi.fn(),
    handleDelete: vi.fn(),
    handleStatusChange: vi.fn(),
    handleConvertQuote: vi.fn(),
    setPdfPreviewUrl: vi.fn(),
    showToast: vi.fn(),
  };
  const utils = render(h(InvoiceDetail, props));
  return { ...props, ...utils };
}

describe("InvoiceDetail quotes: document labels", () => {
  it("quote shows QUOTE, PREPARED FOR and VALID UNTIL", () => {
    renderDetail(MOCK_QUOTE);
    expect(screen.getByText("QUOTE")).toBeTruthy();
    expect(screen.getByText("PREPARED FOR")).toBeTruthy();
    expect(screen.getByText("VALID UNTIL")).toBeTruthy();
    expect(screen.queryByText("INVOICE")).toBeNull();
    expect(screen.queryByText("BILLED TO")).toBeNull();
    expect(screen.queryByText("DUE")).toBeNull();
  });

  it("invoice still shows INVOICE, BILLED TO and DUE", () => {
    renderDetail(MOCK_INVOICE);
    expect(screen.getByText("INVOICE")).toBeTruthy();
    expect(screen.getByText("BILLED TO")).toBeTruthy();
    expect(screen.getByText("DUE")).toBeTruthy();
    expect(screen.queryByText("QUOTE")).toBeNull();
    expect(screen.queryByText("PREPARED FOR")).toBeNull();
    expect(screen.queryByText("VALID UNTIL")).toBeNull();
  });

  it("a row with no document_type is treated as an invoice", () => {
    const { document_type: _omit, ...legacy } = MOCK_INVOICE;
    renderDetail(legacy);
    expect(screen.getByText("INVOICE")).toBeTruthy();
    expect(screen.queryByRole("button", { name: CONVERT_RE })).toBeNull();
  });
});

describe("InvoiceDetail quotes: convert to invoice", () => {
  it("shows the convert button on a draft quote", () => {
    renderDetail({ ...MOCK_QUOTE, status: "draft" });
    expect(screen.getByRole("button", { name: CONVERT_RE })).toBeTruthy();
  });

  it("shows the convert button on a sent quote", () => {
    renderDetail({ ...MOCK_QUOTE, status: "sent" });
    expect(screen.getByRole("button", { name: CONVERT_RE })).toBeTruthy();
  });

  it("calls handleConvertQuote with the quote id", () => {
    const { handleConvertQuote } = renderDetail(MOCK_QUOTE);
    fireEvent.click(screen.getByRole("button", { name: CONVERT_RE }));
    expect(handleConvertQuote).toHaveBeenCalledTimes(1);
    expect(handleConvertQuote).toHaveBeenCalledWith("q-1");
  });

  it("hides the convert button on a voided quote", () => {
    renderDetail({ ...MOCK_QUOTE, status: "voided" });
    expect(screen.queryByRole("button", { name: CONVERT_RE })).toBeNull();
  });

  it("never shows the convert button on an invoice", () => {
    for (const status of ["draft", "sent", "paid", "voided"]) {
      cleanup();
      renderDetail({ ...MOCK_INVOICE, status });
      expect(screen.queryByRole("button", { name: CONVERT_RE })).toBeNull();
    }
  });
});

describe("InvoiceDetail quotes: status options", () => {
  it("quote offers no 'paid' status button", () => {
    renderDetail({ ...MOCK_QUOTE, status: "draft" });
    expect(screen.queryByRole("button", { name: /^paid$/i })).toBeNull();
    expect(screen.getByRole("button", { name: /^sent$/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^voided$/i })).toBeTruthy();
  });

  it("quote status buttons exclude the current status", () => {
    renderDetail({ ...MOCK_QUOTE, status: "sent" });
    expect(screen.queryByRole("button", { name: /^sent$/i })).toBeNull();
    expect(screen.getByRole("button", { name: /^draft$/i })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^paid$/i })).toBeNull();
  });

  it("invoice still offers 'paid'", () => {
    renderDetail({ ...MOCK_INVOICE, status: "draft" });
    expect(screen.getByRole("button", { name: /^paid$/i })).toBeTruthy();
  });

  it("clicking a quote status calls handleStatusChange with the quote id", () => {
    const { handleStatusChange } = renderDetail({ ...MOCK_QUOTE, status: "draft" });
    fireEvent.click(screen.getByRole("button", { name: /^sent$/i }));
    expect(handleStatusChange).toHaveBeenCalledWith("q-1", "sent");
  });
});

describe("InvoiceDetail quotes: pay QR code", () => {
  const PAYING_PROFILE = { tier: "pro", payment_url: "https://pay.example.com/me" };

  it("hides the Scan to pay block on a quote even with a payment_url", () => {
    renderDetail({ ...MOCK_QUOTE, status: "sent" }, PAYING_PROFILE);
    expect(screen.queryByText(/scan to pay/i)).toBeNull();
  });

  it("still shows the Scan to pay block on an unpaid invoice", () => {
    renderDetail({ ...MOCK_INVOICE, status: "sent" }, PAYING_PROFILE);
    expect(screen.getByText(/scan to pay/i)).toBeTruthy();
  });
});

}); // Invoices
