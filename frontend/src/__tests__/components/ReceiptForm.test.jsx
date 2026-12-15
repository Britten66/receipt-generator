/*
  ══════════════════════════════════════════════════════════════════════════════
  COMPONENT TEST: ReceiptForm: validation, line items, AI tier gate
  File: components/ReceiptForm.test.jsx
  ══════════════════════════════════════════════════════════════════════════════

  WHY THIS MATTERS:
  ─────────────────
  ReceiptForm is the core product. Submit validation, line item management,
  and AI tier gating are all here. If submit fires with empty fields, bad
  data reaches the database. If the AI input shows to free users, they get
  pro features without paying.

  WHAT WE VERIFY:
  ───────────────
  1.  Form renders with Issued By and Billed To fields
  2.  Submit blocked (alert) when vendor_name empty
  3.  Submit blocked (alert) when customer_name empty
  4.  Submit fires onSubmit when required fields filled
  5.  Line item description field is present
  6.  "+ Add Line Item" button adds a new row
  7.  AI text input visible for pro user (desktop)
  8.  AI text input visible for voice user (desktop)
  9.  AI section hidden for free user
  10. Close button calls onClose
  ══════════════════════════════════════════════════════════════════════════════
*/

import { render, screen, fireEvent } from "@testing-library/react";
import { vi, describe, it, expect, beforeEach } from "vitest";
import ReceiptForm from "../../features/invoices/ReceiptForm";

describe("Dashboard", () => {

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
// Set pointer:fine = true so isDesktop=true and text input renders
Object.defineProperty(window, "matchMedia", {
  writable: true,
  value: vi.fn().mockImplementation((query) => ({
    matches: query === "(pointer: fine)", // desktop = true
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })),
});

function renderForm(tier = "free", initialData = null, extraProfile = {}) {
  const props = {
    onSubmit: vi.fn(),
    onClose: vi.fn(),
    initialData,
    profile: { tier, business_name: "", ...extraProfile },
    userEmail: "test@example.com",
    onLogoUpdate: vi.fn(),
    onUpgradeClick: vi.fn(),
  };
  render(<ReceiptForm {...props} />);
  return props;
}

describe("ReceiptForm: renders", () => {
  it("renders Issued By field", () => {
    renderForm();
    expect(screen.getByPlaceholderText(/business name/i)).toBeInTheDocument();
  });

  it("renders Billed To field", () => {
    renderForm();
    expect(screen.getByPlaceholderText(/client name or company/i)).toBeInTheDocument();
  });

  it("close button calls onClose", () => {
    const { onClose } = renderForm();
    // The cancel/close button in the footer
    fireEvent.click(screen.getByRole("button", { name: /cancel/i }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  // Closing a new invoice keeps it as a draft. Before 2026-12-14 the totals
  // were left out here, so the draft was saved with Total $0.00 while a line
  // said $700.00.
  it("closing sends the subtotal, tax and total with the lines", () => {
    const { onClose } = renderForm();
    fireEvent.change(screen.getByLabelText("Line 1 description"), { target: { value: "Monthly standard" } });
    fireEvent.change(screen.getByLabelText("Line 1 price"), { target: { value: "700" } });
    fireEvent.click(screen.getByRole("button", { name: /cancel/i }));

    const saved = onClose.mock.calls[0][0];
    expect(saved.line_items[0].total).toBe("700.00");
    expect(saved.subtotal).toBe(700);
    expect(typeof saved.tax).toBe("number");
    expect(saved.total).toBeCloseTo(700 + saved.tax, 2);
  });
});

describe("ReceiptForm: submit validation", () => {
  beforeEach(() => {
    vi.spyOn(window, "alert").mockImplementation(() => {});
  });

  it("blocks submit and shows alert when vendor_name empty", () => {
    const { onSubmit } = renderForm();
    // Leave vendor_name empty, fill customer_name
    fireEvent.change(screen.getByPlaceholderText(/client name or company/i), { target: { value: "Alice" } });
    fireEvent.click(screen.getByRole("button", { name: /create invoice|save changes/i }));
    expect(window.alert).toHaveBeenCalled();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("blocks submit when customer_name empty", () => {
    const { onSubmit } = renderForm();
    fireEvent.change(screen.getByPlaceholderText(/business name/i), { target: { value: "My Biz" } });
    // Leave customer_name empty
    fireEvent.click(screen.getByRole("button", { name: /create invoice|save changes/i }));
    expect(window.alert).toHaveBeenCalled();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("calls onSubmit when both required fields are filled", () => {
    const { onSubmit } = renderForm();
    fireEvent.change(screen.getByPlaceholderText(/business name/i), { target: { value: "My Biz" } });
    fireEvent.change(screen.getByPlaceholderText(/client name or company/i), { target: { value: "Alice" } });
    fireEvent.click(screen.getByRole("button", { name: /create invoice|save changes/i }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });
});

describe("ReceiptForm: moving lines up and down", () => {
  function fillLines(...names) {
    for (let i = 1; i < names.length; i++) fireEvent.click(screen.getByRole("button", { name: /\+ add line item/i }));
    names.forEach((name, i) => {
      fireEvent.change(screen.getByLabelText(`Line ${i + 1} description`), { target: { value: name } });
    });
  }
  const order = () => screen.getAllByPlaceholderText(/description/i).map((el) => el.value);

  it("each line has a move handle on its left", () => {
    renderForm();
    fireEvent.click(screen.getByRole("button", { name: /\+ add line item/i }));
    const handle = screen.getByRole("button", { name: /^Move line 1\./ });
    const row = handle.closest(".line-item-row");
    expect(row.firstElementChild).toBe(handle);
  });

  it("the handle is hidden while there is only one line", () => {
    renderForm();
    expect(screen.getByRole("button", { name: /^Move line 1\./ })).toBeDisabled();
  });

  it("the down arrow moves a line down, and focus stays on it", () => {
    renderForm();
    fillLines("Labour", "Materials", "Travel");
    const handle = screen.getByRole("button", { name: /^Move line 1\./ });
    handle.focus();
    fireEvent.keyDown(handle, { key: "ArrowDown" });
    expect(order()).toEqual(["Materials", "Labour", "Travel"]);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: /^Move line 2\./ }));
    expect(screen.getByText("Line 1 moved to position 2 of 3.")).toBeInTheDocument();
  });

  it("the up arrow moves a line up, and stops at the top", () => {
    renderForm();
    fillLines("Labour", "Materials", "Travel");
    fireEvent.keyDown(screen.getByRole("button", { name: /^Move line 3\./ }), { key: "ArrowUp" });
    expect(order()).toEqual(["Labour", "Travel", "Materials"]);
    fireEvent.keyDown(screen.getByRole("button", { name: /^Move line 1\./ }), { key: "ArrowUp" });
    expect(order()).toEqual(["Labour", "Travel", "Materials"]);
  });

  it("a moved line keeps its own quantity, price and total", () => {
    renderForm();
    fillLines("Labour", "Materials");
    fireEvent.change(screen.getByLabelText("Line 1 price"), { target: { value: "80" } });
    fireEvent.change(screen.getByLabelText("Line 2 price"), { target: { value: "25" } });
    fireEvent.keyDown(screen.getByRole("button", { name: /^Move line 1\./ }), { key: "ArrowDown" });
    expect(screen.getByLabelText("Line 1 description")).toHaveValue("Materials");
    expect(screen.getByLabelText("Line 1 price")).toHaveValue(25);
    expect(screen.getByLabelText("Line 2 description")).toHaveValue("Labour");
    expect(screen.getByLabelText("Line 2 price")).toHaveValue(80);
  });

  it("the new order is what gets saved, with no internal keys", () => {
    vi.spyOn(window, "alert").mockImplementation(() => {});
    const { onSubmit } = renderForm();
    fireEvent.change(screen.getByPlaceholderText(/business name/i), { target: { value: "My Biz" } });
    fireEvent.change(screen.getByPlaceholderText(/client name or company/i), { target: { value: "Alice" } });
    fillLines("Labour", "Materials");
    fireEvent.keyDown(screen.getByRole("button", { name: /^Move line 2\./ }), { key: "ArrowUp" });
    fireEvent.click(screen.getByRole("button", { name: /create invoice|save changes/i }));
    const saved = onSubmit.mock.calls[0][0].line_items;
    expect(saved.map((l) => l.description)).toEqual(["Materials", "Labour"]);
    expect(saved[0]).not.toHaveProperty("_key");
  });
});

describe("ReceiptForm: line items", () => {
  it("renders at least one line item description field", () => {
    renderForm();
    expect(screen.getByPlaceholderText(/description/i)).toBeInTheDocument();
  });

  it("Add Line Item button adds a new row", () => {
    renderForm();
    const before = screen.getAllByPlaceholderText(/description/i).length;
    fireEvent.click(screen.getByRole("button", { name: /\+ add line item/i }));
    const after = screen.getAllByPlaceholderText(/description/i).length;
    expect(after).toBe(before + 1);
  });
});

describe("ReceiptForm: AI fill-in closed test", () => {
  it("shows for an account in the closed test", () => {
    renderForm("pro", null, { ai_tester: true });
    expect(screen.getByPlaceholderText(/describe the job/i)).toBeInTheDocument();
  });

  it("is hidden for an ordinary Pro account (AI is not part of Pro)", () => {
    renderForm("pro");
    expect(screen.queryByPlaceholderText(/describe the job/i)).not.toBeInTheDocument();
  });

  it("is hidden for a free account", () => {
    renderForm("free");
    expect(screen.queryByPlaceholderText(/describe the job/i)).not.toBeInTheDocument();
  });

  it("fill-in is a plain raised button, with no tones and no beta tag", () => {
    renderForm("pro", null, { ai_tester: true });
    expect(screen.getByRole("button", { name: "Fill in" })).toHaveClass("btn", "btn-primary");
    expect(screen.queryByText(/^beta$/i)).toBeNull();
    expect(screen.getByLabelText(/describe the job/i)).toHaveAttribute("maxLength", "1000");
  });
});


}); // Dashboard