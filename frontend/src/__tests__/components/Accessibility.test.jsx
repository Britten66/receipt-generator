/*
  ══════════════════════════════════════════════════════════════════════════════
  COMPONENT TEST: Accessibility (WCAG 2.1 AA)
  File: components/Accessibility.test.jsx
  ══════════════════════════════════════════════════════════════════════════════

  WHY THIS MATTERS:
  ─────────────────
  Keyboard and screen reader users could not open an invoice, modals let
  focus wander behind them, and many form fields were named only by their
  placeholder. These tests make those regressions fail in CI instead of
  waiting for a user to hit them.

  WHAT WE VERIFY:
  ───────────────
  1.  axe-core finds no WCAG A/AA violations in InvoiceGrid (grid and row
      view), InvoiceDetail, ReceiptForm (free, Pro with AI input, edit mode,
      notes open) and AppSidebar
  2.  Every input, select and textarea has a real label, not just a
      placeholder (axe accepts placeholders as names, so we check this
      ourselves)
  3.  Invoice cards are buttons with a full accessible name and open with
      Enter and Space
  4.  Card delete buttons say which invoice they delete
  5.  Modals have role="dialog", aria-modal and a label, move focus in,
      keep Tab inside, close on Escape and give focus back to the trigger
  6.  ReceiptForm still asks before discarding unsaved edits on Escape

  Colour contrast and landmark rules are off here: jsdom has no layout or
  computed colours. Contrast is covered by the token table in the changelog.
  ══════════════════════════════════════════════════════════════════════════════
*/

import { render, screen, fireEvent, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi, describe, it, expect, beforeEach, afterEach } from "vitest";
import axe from "axe-core";
import { useState } from "react";

import InvoiceGrid from "../../features/invoices/InvoiceGrid";
import InvoiceDetail from "../../features/invoices/InvoiceDetail";
import ReceiptForm from "../../features/invoices/ReceiptForm";
import AppSidebar from "../../layout/AppSidebar";
import Tutorial from "../../features/onboarding/Tutorial";
import PlansModal from "../../features/billing/PlansModal";

vi.mock("posthog-js", () => ({ default: { capture: vi.fn() } }));
vi.mock("../../api/profile", () => ({ saveProfile: vi.fn() }));
vi.mock("../../api/uploadLogo", () => ({ uploadLogo: vi.fn() }));
vi.mock("../../api/aiParse", () => ({
  AI_TEXT_MAX: 1000,
  parseText: vi.fn(),
  parseAudio: vi.fn(),
  mapParsedToForm: vi.fn(),
}));
vi.mock("../../features/invoices/ReceiptPDF", () => ({
  downloadReceiptPDF: vi.fn(),
  shareReceiptPDF: vi.fn(),
  getPDFBlobUrl: vi.fn(() => Promise.resolve("blob:test")),
}));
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

describe("Accessibility", () => {

// Desktop pointer so ReceiptForm shows the AI text input for Pro.
beforeEach(() => {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    configurable: true,
    value: vi.fn().mockImplementation((query) => ({
      matches: query === "(pointer: fine)",
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function expectNoAxeViolations(node) {
  const results = await axe.run(node, {
    runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] },
    rules: {
      "color-contrast": { enabled: false }, // jsdom cannot compute colours
      region: { enabled: false },           // components render without the app shell
    },
  });
  const summary = results.violations.map(
    (v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`
  );
  expect(summary).toEqual([]);
}

// axe treats a placeholder as an accessible name. WCAG 3.3.2 wants a real
// label, so check that every visible form control has one.
function expectEveryFieldLabelled(node) {
  const fields = node.querySelectorAll("input, select, textarea");
  const unlabelled = [];
  fields.forEach((el) => {
    if (el.type === "hidden" || el.type === "file") return;
    if (el.closest("[aria-hidden='true']")) return;
    const named =
      (el.labels && el.labels.length > 0) ||
      el.getAttribute("aria-label") ||
      el.getAttribute("aria-labelledby");
    if (!named) unlabelled.push(el.outerHTML.slice(0, 120));
  });
  expect(unlabelled).toEqual([]);
}

const INVOICES = [
  { id: "1", receipt_number: "INV-000001", customer_name: "Alice", vendor_name: "My Biz", status: "draft", total: 100, currency: "CAD", date: "2026-04-14" },
  { id: "2", receipt_number: "INV-000002", customer_name: "Bob",   vendor_name: "My Biz", status: "sent",  total: 200, currency: "CAD", date: "2026-04-18" },
];

function gridProps(overrides = {}) {
  return {
    loading: false,
    filtered: INVOICES,
    selectedReceipt: null,
    swipedId: null,
    setSwipedId: vi.fn(),
    handleDelete: vi.fn(),
    selectFull: vi.fn(),
    openEditReceipt: vi.fn(),
    ...overrides,
  };
}

const DETAIL_INVOICE = {
  id: "1",
  receipt_number: "INV-000001",
  vendor_name: "My Biz",
  customer_name: "Alice",
  date: "2026-04-14",
  status: "sent",
  subtotal: 100,
  tax: 13,
  total: 113,
  notes: "Thanks",
  line_items: [{ id: "li1", description: "Web Design", quantity: 1, unit_price: 100, total: 100 }],
};

function detailProps(overrides = {}) {
  return {
    selectedReceipt: DETAIL_INVOICE,
    profile: { tier: "pro", payment_url: "https://pay.example.com" },
    setSelected: vi.fn(),
    openEditReceipt: vi.fn(),
    handleDelete: vi.fn(),
    handleStatusChange: vi.fn(),
    setPdfPreviewUrl: vi.fn(),
    showToast: vi.fn(),
    ...overrides,
  };
}

function formProps(tier = "free", initialData = null) {
  return {
    onSubmit: vi.fn(),
    onClose: vi.fn(),
    initialData,
    profile: { tier, business_name: "My Biz" },
    userEmail: "test@example.com",
    onLogoUpdate: vi.fn(),
    onUpgradeClick: vi.fn(),
  };
}

const EDIT_INVOICE = {
  id: "abc",
  receipt_number: "INV-000009",
  vendor_name: "My Biz",
  customer_name: "Alice",
  date: "2026-04-14",
  currency: "CAD",
  subtotal: 100,
  tax: 0,
  total: 100,
  notes: "Net 30",
  unit_label: "Hrs",
  line_items: [{ description: "Design", quantity: 2, unit_price: 50, total: 100 }],
};

function sidebarProps() {
  return {
    receipts: INVOICES,
    revenue: 300,
    outstanding: 200,
    counts: { draft: 1, sent: 1, paid: 0, voided: 0 },
    filter: "ALL",
    setFilter: vi.fn(),
    profile: { business_name: "Acme Co" },
    isFreeTier: true,
    atFreeLimit: false,
    monthlyInvoiceCount: 1,
    setShowProfileModal: vi.fn(),
    openNewReceipt: vi.fn(),
    setShowBilling: vi.fn(),
    setLegal: vi.fn(),
    setShowHelp: vi.fn(),
    setShowTrash: vi.fn(),
  };
}

// ── axe ────────────────────────────────────────────────────────────────────

describe("Automated checks (axe-core)", () => {
  it("InvoiceGrid card view has no violations", async () => {
    const { container } = render(<InvoiceGrid {...gridProps()} viewMode="grid" />);
    await expectNoAxeViolations(container);
  });

  it("InvoiceGrid row view with a selected card has no violations", async () => {
    const { container } = render(<InvoiceGrid {...gridProps({ selectedReceipt: INVOICES[1] })} viewMode="row" />);
    await expectNoAxeViolations(container);
  });

  it("InvoiceDetail has no violations", async () => {
    const { container } = render(<InvoiceDetail {...detailProps()} />);
    await expectNoAxeViolations(container);
  });

  it("ReceiptForm (free, new invoice) has no violations and every field is labelled", async () => {
    const { baseElement } = render(<ReceiptForm {...formProps("free")} />);
    await expectNoAxeViolations(baseElement);
    expectEveryFieldLabelled(baseElement);
  });

  it("ReceiptForm (Pro, AI text input) has no violations and every field is labelled", async () => {
    const { baseElement } = render(<ReceiptForm {...formProps("pro")} />);
    await expectNoAxeViolations(baseElement);
    expectEveryFieldLabelled(baseElement);
  });

  it("ReceiptForm (edit mode with notes) has no violations and every field is labelled", async () => {
    const { baseElement } = render(<ReceiptForm {...formProps("pro", EDIT_INVOICE)} />);
    await expectNoAxeViolations(baseElement);
    expectEveryFieldLabelled(baseElement);
    expect(screen.getByLabelText(/invoice #/i)).toHaveValue("INV-000009");
  });

  it("AppSidebar has no violations", async () => {
    const { container } = render(<AppSidebar {...sidebarProps()} />);
    await expectNoAxeViolations(container);
  });
});

// ── Invoice cards ──────────────────────────────────────────────────────────

describe("Invoice cards are keyboard operable", () => {
  it("each card exposes a button named with number, client, total and status", () => {
    render(<InvoiceGrid {...gridProps()} />);
    const btn = screen.getByRole("button", { name: /invoice inv-000002, bob, .*200\.00, sent/i });
    expect(btn).toBeInTheDocument();
    expect(btn).toHaveAttribute("aria-expanded", "false");
  });

  it("Enter and Space open the invoice", async () => {
    const user = userEvent.setup();
    const props = gridProps();
    render(<InvoiceGrid {...props} />);
    const btn = screen.getByRole("button", { name: /^invoice inv-000001/i });
    btn.focus();
    await user.keyboard("{Enter}");
    expect(props.selectFull).toHaveBeenCalledWith("1");
    await user.keyboard(" ");
    expect(props.selectFull).toHaveBeenCalledTimes(2);
  });

  it("Tab reaches the card, then its delete button", async () => {
    const user = userEvent.setup();
    render(<InvoiceGrid {...gridProps()} />);
    await user.tab();
    expect(document.activeElement).toHaveAccessibleName(/invoice inv-000001/i);
    await user.tab();
    expect(document.activeElement).toHaveAccessibleName("Delete invoice INV-000001");
  });

  it("delete buttons name the invoice and call handleDelete", () => {
    const props = gridProps();
    render(<InvoiceGrid {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Delete invoice INV-000002" }));
    expect(props.handleDelete).toHaveBeenCalledWith("2");
  });

  it("the hidden swipe delete is not a tab stop until the card is swiped", () => {
    const { container, rerender } = render(<InvoiceGrid {...gridProps()} />);
    const swipe = container.querySelector(".swipe-delete-btn");
    expect(swipe).toHaveAttribute("tabindex", "-1");
    rerender(<InvoiceGrid {...gridProps({ swipedId: "1" })} />);
    expect(container.querySelector(".swipe-delete-btn")).toHaveAttribute("tabindex", "0");
  });
});

// ── Detail panel ───────────────────────────────────────────────────────────

describe("Invoice preview panel", () => {
  it("moves focus into the panel when it opens and labels it", () => {
    render(<InvoiceDetail {...detailProps()} />);
    const panel = screen.getByRole("region", { name: /invoice inv-000001 preview/i });
    expect(document.activeElement).toBe(panel);
    expect(screen.getByRole("button", { name: "Close invoice preview" })).toBeInTheDocument();
  });

  it("returns focus to the card that opened it when it closes", () => {
    function Harness() {
      const [selected, setSelected] = useState(null);
      return (
        <>
          <button onClick={() => setSelected(DETAIL_INVOICE)}>open</button>
          <InvoiceDetail {...detailProps({ selectedReceipt: selected, setSelected })} />
        </>
      );
    }
    render(<Harness />);
    const opener = screen.getByRole("button", { name: "open" });
    opener.focus();
    fireEvent.click(opener);
    fireEvent.click(screen.getByRole("button", { name: "Close invoice preview" }));
    expect(document.activeElement).toBe(opener);
  });
});

// ── Dialogs ────────────────────────────────────────────────────────────────

describe("Modal dialogs", () => {
  it("ReceiptForm is a labelled modal dialog and takes focus", () => {
    render(<ReceiptForm {...formProps()} />);
    const dialog = screen.getByRole("dialog", { name: "New Invoice" });
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(dialog.contains(document.activeElement)).toBe(true);
  });

  it("Escape closes a new ReceiptForm", async () => {
    const user = userEvent.setup();
    const props = formProps();
    render(<ReceiptForm {...props} />);
    await user.keyboard("{Escape}");
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it("Escape on an edited invoice asks before discarding changes", async () => {
    const user = userEvent.setup();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const props = formProps("free", EDIT_INVOICE);
    render(<ReceiptForm {...props} />);
    // Let the populate effect finish so the next change counts as an edit.
    await act(() => new Promise((r) => setTimeout(r, 5)));
    fireEvent.change(screen.getByLabelText(/billed to/i), { target: { value: "Carol" } });
    await user.keyboard("{Escape}");
    expect(confirm).toHaveBeenCalled();
    expect(props.onClose).not.toHaveBeenCalled();
  });

  it("Tab and Shift+Tab stay inside the dialog", async () => {
    const user = userEvent.setup();
    render(
      <>
        <button>outside before</button>
        <Tutorial onClose={vi.fn()} />
        <button>outside after</button>
      </>
    );
    const dialog = screen.getByRole("dialog", { name: /welcome to invoiceprepper/i });
    for (let i = 0; i < 8; i++) {
      await user.tab();
      expect(dialog.contains(document.activeElement)).toBe(true);
    }
    for (let i = 0; i < 8; i++) {
      await user.tab({ shift: true });
      expect(dialog.contains(document.activeElement)).toBe(true);
    }
  });

  it("closing a dialog returns focus to the button that opened it", () => {
    function Harness() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button onClick={() => setOpen(true)}>open welcome</button>
          {open && <Tutorial onClose={() => setOpen(false)} />}
        </>
      );
    }
    render(<Harness />);
    const opener = screen.getByRole("button", { name: "open welcome" });
    opener.focus();
    fireEvent.click(opener);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^close$/i }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it("PlansModal now closes on Escape", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<PlansModal profile={{ tier: "free" }} darkMode={false} currency="CAD" onClose={onClose} onSelectPro={vi.fn()} onSelectVoice={vi.fn()} />);
    expect(screen.getByRole("dialog", { name: /choose your plan/i })).toHaveAttribute("aria-modal", "true");
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("only the top dialog reacts to Escape when two are stacked", async () => {
    const user = userEvent.setup();
    const bottom = vi.fn();
    const top = vi.fn();
    render(
      <>
        <Tutorial onClose={bottom} />
        <PlansModal profile={{ tier: "free" }} darkMode={false} currency="CAD" onClose={top} onSelectPro={vi.fn()} onSelectVoice={vi.fn()} />
      </>
    );
    await user.keyboard("{Escape}");
    expect(top).toHaveBeenCalledTimes(1);
    expect(bottom).not.toHaveBeenCalled();
  });
});

// ── Quote mode (merged from quote-mode) ────────────────────────────────────
// Quotes reuse the invoice UI, so they have to meet the same bar: a named
// card button that says Quote, a labelled document type control, labelled
// quote fields, and keyboard access to New Quote and Convert to Invoice.

const QUOTE = {
  id: "q1", receipt_number: "Q-001003", document_type: "quote", customer_name: "Carol",
  vendor_name: "My Biz", status: "sent", total: 450, currency: "CAD", date: "2026-04-20",
  due_by: "2026-05-20", subtotal: 450, tax: 0,
  line_items: [{ id: "li9", description: "Deck repair", quantity: 1, unit_price: 450, total: 450 }],
};

describe("Quote mode accessibility", () => {
  it("InvoiceGrid with a quote card has no violations and the card says Quote", async () => {
    const { container } = render(<InvoiceGrid {...gridProps({ filtered: [...INVOICES, QUOTE] })} />);
    await expectNoAxeViolations(container);
    expect(screen.getByRole("button", { name: "Quote Q-001003, Carol, $450.00, Sent" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Invoice INV-000001, Alice, $100.00, Draft" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete quote Q-001003" })).toBeInTheDocument();
  });

  it("InvoiceDetail for a quote has no violations, names itself a quote and offers no payment QR", async () => {
    const handleConvertQuote = vi.fn();
    const { container } = render(<InvoiceDetail {...detailProps({ selectedReceipt: QUOTE, handleConvertQuote })} />);
    await expectNoAxeViolations(container);
    expect(screen.getByRole("region", { name: "Quote Q-001003 preview" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Close quote preview" })).toBeInTheDocument();
    expect(screen.queryByText(/scan to pay/i)).toBeNull();
    // The check glyph is decorative, so the name is just the words.
    const convert = screen.getByRole("button", { name: "Client accepted: Convert to Invoice" });
    convert.focus();
    expect(document.activeElement).toBe(convert);
    fireEvent.click(convert);
    expect(handleConvertQuote).toHaveBeenCalledWith("q1");
  });

  it("ReceiptForm in quote mode has no violations, every field is labelled, quote labels are tied to inputs", async () => {
    const { baseElement } = render(<ReceiptForm {...formProps("free")} documentType="quote" />);
    await expectNoAxeViolations(baseElement);
    expectEveryFieldLabelled(baseElement);
    expect(screen.getByLabelText(/prepared for \(client\)/i)).toHaveAttribute("id", "rf-customer");
    expect(screen.getByLabelText(/quote #/i)).toHaveAttribute("id", "rf-number");
    expect(document.getElementById("rf-due-label")).toHaveTextContent(/valid until/i);
  });

  it("the document type toggle is a labelled group with a described quote hint", () => {
    render(<ReceiptForm {...formProps("free")} />);
    const group = screen.getByRole("group", { name: "Document Type" });
    expect(group).not.toHaveAttribute("aria-describedby");
    fireEvent.click(screen.getByRole("button", { name: /^quote$/i }));
    expect(group).toHaveAttribute("aria-describedby", "rf-doctype-hint");
    expect(document.getElementById("rf-doctype-hint")).toHaveTextContent(/not a bill/i);
  });

  it("the document type toggle works from the keyboard", async () => {
    const user = userEvent.setup();
    render(<ReceiptForm {...formProps("free")} />);
    const quoteBtn = screen.getByRole("button", { name: /^quote$/i });
    quoteBtn.focus();
    await user.keyboard("{Enter}");
    expect(quoteBtn).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Create Quote" })).toBeInTheDocument();
    const invoiceBtn = screen.getByRole("button", { name: /^invoice$/i });
    invoiceBtn.focus();
    await user.keyboard(" ");
    expect(invoiceBtn).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Create Invoice" })).toBeInTheDocument();
  });

  it("New Quote is named by its visible text and opens a quote from the keyboard", async () => {
    const user = userEvent.setup();
    const props = sidebarProps();
    const { container } = render(<AppSidebar {...props} />);
    await expectNoAxeViolations(container);
    const btn = screen.getByRole("button", { name: "New Quote" });
    btn.focus();
    await user.keyboard("{Enter}");
    expect(props.openNewReceipt).toHaveBeenCalledWith("quote");
  });
});

});
