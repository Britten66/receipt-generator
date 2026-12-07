/*
  ══════════════════════════════════════════════════════════════════════════════
  COMPONENT TEST: ReceiptForm: Invoice / Quote toggle
  File: components/ReceiptForm-quotes.test.js
  ══════════════════════════════════════════════════════════════════════════════

  WHY THIS MATTERS:
  ─────────────────
  The form is where a document becomes a quote or an invoice. The choice is
  sent to the server as document_type and can't be changed afterwards through
  a normal edit (document_type is not in the server's ALLOWED_FIELDS). So:

    - the toggle must only appear when creating, never when editing, or the
      user would think they changed the type when the server ignored it
    - picking Quote must actually send document_type "quote", or the user
      emails a "quote" that is really an invoice with a Pay Now button
    - the labels must match the type (Quote #, Valid Until, Prepared For)
    - opening the form from "New Quote" must start in quote mode

  Written as .js with createElement (not .jsx) because vitest.config.js only
  picks up *.test.js / *.test.ts files.

  WHAT WE VERIFY:
  ───────────────
  1.  New form shows the Invoice / Quote toggle, Invoice selected by default
  2.  Choosing Quote changes the title, labels and submit button
  3.  Submitting in quote mode sends document_type "quote"
  4.  Submitting in default mode sends document_type "invoice"
  5.  Switching back to Invoice restores invoice labels and payload
  6.  documentType="quote" prop starts the form in quote mode
  7.  Editing an existing invoice hides the toggle
  8.  Editing an existing quote hides the toggle and keeps quote labels
  9.  Editing a quote keeps document_type "quote" in the submit payload
  ══════════════════════════════════════════════════════════════════════════════
*/

import { createElement as h } from "react";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { vi, describe, it, expect, afterEach } from "vitest";
import ReceiptForm from "../../features/invoices/ReceiptForm";

// Mock all external dependencies
vi.mock("../../api/profile", () => ({ saveProfile: vi.fn() }));
vi.mock("../../api/uploadLogo", () => ({ uploadLogo: vi.fn() }));
vi.mock("../../api/aiParse", () => ({
  AI_TEXT_MAX: 1000,
  parseText: vi.fn(),
  parseAudio: vi.fn(),
  mapParsedToForm: vi.fn(),
}));
vi.mock("posthog-js", () => ({ default: { capture: vi.fn() } }));

// Stub matchMedia: jsdom doesn't implement it
Object.defineProperty(window, "matchMedia", {
  writable: true,
  value: vi.fn().mockImplementation((query) => ({
    matches: query === "(pointer: fine)",
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })),
});

describe("Dashboard", () => {

afterEach(() => cleanup());

const EXISTING_INVOICE = {
  id: "inv-1",
  receipt_number: "INV-001001",
  document_type: "invoice",
  vendor_name: "My Biz",
  customer_name: "Alice",
  date: "2026-04-14",
  due_by: "",
  status: "draft",
  subtotal: 100,
  tax: 13,
  total: 113,
  currency: "CAD",
  notes: "",
  line_items: [{ id: "li1", description: "Web Design", quantity: 1, unit_price: 100, total: 100 }],
};

const EXISTING_QUOTE = { ...EXISTING_INVOICE, id: "q-1", receipt_number: "Q-001002", document_type: "quote" };

function renderForm({ initialData = null, documentType } = {}) {
  const props = {
    onSubmit: vi.fn(),
    onClose: vi.fn(),
    initialData,
    profile: { tier: "free", business_name: "My Biz" },
    userEmail: "test@example.com",
    onLogoUpdate: vi.fn(),
    onUpgradeClick: vi.fn(),
  };
  if (documentType !== undefined) props.documentType = documentType;
  render(h(ReceiptForm, props));
  return props;
}

const toggleGroup = () => screen.queryByRole("group", { name: /document type/i });
const invoiceBtn  = () => screen.getByRole("button", { name: /^invoice$/i });
const quoteBtn    = () => screen.getByRole("button", { name: /^quote$/i });

function fillClient() {
  fireEvent.change(screen.getByPlaceholderText(/client name or company/i), { target: { value: "Alice" } });
}

describe("ReceiptForm quotes: toggle on a new document", () => {
  it("shows the Invoice / Quote toggle with Invoice selected", () => {
    renderForm();
    expect(toggleGroup()).not.toBeNull();
    expect(invoiceBtn().getAttribute("aria-pressed")).toBe("true");
    expect(quoteBtn().getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByText("New Invoice")).toBeTruthy();
  });

  it("choosing Quote changes the title, labels and submit button", () => {
    renderForm();
    fireEvent.click(quoteBtn());
    expect(quoteBtn().getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText("New Quote")).toBeTruthy();
    expect(screen.getByText("Quote #")).toBeTruthy();
    expect(screen.getByText(/^Valid Until/)).toBeTruthy();
    expect(screen.getByText("Prepared For (Client) *")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Create Quote" })).toBeTruthy();
    expect(screen.queryByText("New Invoice")).toBeNull();
    expect(screen.queryByText("Invoice #")).toBeNull();
    expect(screen.queryByText(/^Due Date/)).toBeNull();
    expect(screen.queryByText("Billed To (Client) *")).toBeNull();
  });

  it("submitting in quote mode sends document_type quote", () => {
    const { onSubmit } = renderForm();
    fireEvent.click(quoteBtn());
    fillClient();
    fireEvent.click(screen.getByRole("button", { name: "Create Quote" }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0][0].document_type).toBe("quote");
  });

  it("submitting without touching the toggle sends document_type invoice", () => {
    const { onSubmit } = renderForm();
    fillClient();
    fireEvent.click(screen.getByRole("button", { name: "Create Invoice" }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0][0].document_type).toBe("invoice");
  });

  it("switching back to Invoice restores invoice labels and payload", () => {
    const { onSubmit } = renderForm();
    fireEvent.click(quoteBtn());
    fireEvent.click(invoiceBtn());
    expect(screen.getByText("New Invoice")).toBeTruthy();
    expect(screen.getByText("Invoice #")).toBeTruthy();
    expect(screen.getByText(/^Due Date/)).toBeTruthy();
    fillClient();
    fireEvent.click(screen.getByRole("button", { name: "Create Invoice" }));
    expect(onSubmit.mock.calls[0][0].document_type).toBe("invoice");
  });
});

describe("ReceiptForm quotes: documentType prop", () => {
  it("documentType quote starts the form in quote mode", () => {
    const { onSubmit } = renderForm({ documentType: "quote" });
    expect(screen.getByText("New Quote")).toBeTruthy();
    expect(quoteBtn().getAttribute("aria-pressed")).toBe("true");
    fillClient();
    fireEvent.click(screen.getByRole("button", { name: "Create Quote" }));
    expect(onSubmit.mock.calls[0][0].document_type).toBe("quote");
  });

  it("documentType invoice starts the form in invoice mode", () => {
    renderForm({ documentType: "invoice" });
    expect(screen.getByText("New Invoice")).toBeTruthy();
    expect(invoiceBtn().getAttribute("aria-pressed")).toBe("true");
  });
});

describe("ReceiptForm quotes: editing an existing document", () => {
  it("editing an invoice hides the toggle", () => {
    renderForm({ initialData: EXISTING_INVOICE });
    expect(screen.getByText("Edit Invoice")).toBeTruthy();
    expect(toggleGroup()).toBeNull();
    expect(screen.queryByRole("button", { name: /^quote$/i })).toBeNull();
  });

  it("editing a quote hides the toggle and keeps quote labels", () => {
    renderForm({ initialData: EXISTING_QUOTE });
    expect(screen.getByText("Edit Quote")).toBeTruthy();
    expect(toggleGroup()).toBeNull();
    expect(screen.getByText("Quote #")).toBeTruthy();
    expect(screen.getByText(/^Valid Until/)).toBeTruthy();
  });

  it("editing a quote keeps document_type quote in the payload", () => {
    const { onSubmit } = renderForm({ initialData: EXISTING_QUOTE });
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0][0].document_type).toBe("quote");
    expect(onSubmit.mock.calls[0][0].id).toBe("q-1");
  });

  it("documentType prop does not override the type of the document being edited", () => {
    renderForm({ initialData: EXISTING_INVOICE, documentType: "quote" });
    expect(screen.getByText("Edit Invoice")).toBeTruthy();
    expect(screen.getByText("Invoice #")).toBeTruthy();
  });
});

}); // Dashboard
