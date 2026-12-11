/*
  The invoice form: default payment terms from the profile (migration 029)
  and an invoice drafted on /try before sign-up.

  Terms: a new invoice's due date starts at the invoice date plus the
  profile's terms. Quotes, edits and accounts without terms are unchanged.
  Draft: what was typed on /try opens in the form, nothing lost.
*/
import { render, screen, fireEvent } from "@testing-library/react";
import { vi, describe, it, expect, beforeEach, afterEach } from "vitest";
import ReceiptForm from "../../features/invoices/ReceiptForm";

vi.mock("../../api/profile", () => ({ saveProfile: vi.fn() }));
vi.mock("../../api/uploadLogo", () => ({ uploadLogo: vi.fn() }));
vi.mock("../../api/aiParse", () => ({ AI_TEXT_MAX: 1000, parseText: vi.fn(), parseAudio: vi.fn(), mapParsedToForm: vi.fn() }));
vi.mock("posthog-js", () => ({ default: { capture: vi.fn() } }));

Object.defineProperty(window, "matchMedia", {
  writable: true,
  value: vi.fn().mockImplementation((query) => ({ matches: false, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
});

function renderForm({ profile = {}, documentType = "invoice", initialData = null, prefill = null } = {}) {
  const onSubmit = vi.fn();
  render(
    <ReceiptForm
      onSubmit={onSubmit}
      onClose={vi.fn()}
      initialData={initialData}
      documentType={documentType}
      prefill={prefill}
      profile={{ tier: "free", business_name: "Sample Renovations", ...profile }}
      userEmail="test@example.com"
      onLogoUpdate={vi.fn()}
      onUpgradeClick={vi.fn()}
    />
  );
  return onSubmit;
}

function submit(onSubmit, client = "Sample Client Co.") {
  fireEvent.change(screen.getByPlaceholderText(/client name or company/i), { target: { value: client } });
  fireEvent.click(screen.getByRole("button", { name: /create invoice|create quote|save changes/i }));
  expect(onSubmit).toHaveBeenCalledTimes(1);
  return onSubmit.mock.calls[0][0];
}

beforeEach(() => {
  window.alert = vi.fn();
  localStorage.clear();
  // 9 pm on Dec 10, local time: already Dec 11 in UTC west of Greenwich.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 10, 21, 0));
});
afterEach(() => vi.useRealTimers());

describe("Invoices", () => {
describe("ReceiptForm: default payment terms", () => {
  it("a new invoice is dated today in local time, not the UTC date", () => {
    const data = submit(renderForm());
    expect(data.date).toBe("2026-12-10");
  });

  it("Net 14 sets the due date 14 days after the invoice date", () => {
    const data = submit(renderForm({ profile: { payment_terms_days: 14 } }));
    expect(data.due_by).toBe("2026-12-24");
  });

  it("due on receipt (0) sets the due date to the invoice date", () => {
    const data = submit(renderForm({ profile: { payment_terms_days: 0 } }));
    expect(data.due_by).toBe("2026-12-10");
  });

  it("no default terms leaves the due date empty, as before", () => {
    expect(submit(renderForm()).due_by).toBe("");
  });

  it("terms stored as null (no default) also leave it empty", () => {
    expect(submit(renderForm({ profile: { payment_terms_days: null } })).due_by).toBe("");
  });

  it("quotes are not given a due date from terms", () => {
    const data = submit(renderForm({ profile: { payment_terms_days: 30 }, documentType: "quote" }));
    expect(data.due_by).toBe("");
  });

  it("editing an invoice keeps its own due date", () => {
    const initialData = {
      id: "r1", vendor_name: "Sample Renovations", customer_name: "Sample Client Co.", date: "2026-11-01",
      due_by: null, status: "sent", subtotal: 100, tax: 0, total: 100, currency: "CAD", line_items: [],
    };
    const data = submit(renderForm({ profile: { payment_terms_days: 14 }, initialData }));
    expect(data.due_by).toBe("");
  });
});

describe("ReceiptForm: an invoice drafted on /try", () => {
  const draft = {
    vendor_name: "Sample Renovations",
    customer_name: "Sample Client Co.",
    notes: "e-Transfer to pay@example.test",
    currency: "CAD",
    taxLabel: "HST",
    taxRate: "15",
    line_items: [
      { description: "Labour", quantity: "6", unit_price: "85", total: "510.00" },
      { description: "Hardware", quantity: "1", unit_price: "240", total: "240.00" },
    ],
  };

  it("opens with everything that was typed", () => {
    renderForm({ profile: { business_name: "" }, prefill: draft });
    expect(screen.getByPlaceholderText(/business name/i)).toHaveValue("Sample Renovations");
    expect(screen.getByPlaceholderText(/client name or company/i)).toHaveValue("Sample Client Co.");
    expect(screen.getAllByPlaceholderText(/description/i).map((i) => i.value)).toEqual(["Labour", "Hardware"]);
    expect(screen.getByDisplayValue("e-Transfer to pay@example.test")).toBeInTheDocument();
  });

  it("saves the same totals the sample PDF showed", () => {
    const onSubmit = renderForm({ profile: { business_name: "" }, prefill: draft });
    fireEvent.click(screen.getByRole("button", { name: /create invoice/i }));
    const data = onSubmit.mock.calls[0][0];
    expect(data.subtotal).toBeCloseTo(750, 2);
    expect(data.tax).toBeCloseTo(112.5, 2);
    expect(data.total).toBeCloseTo(862.5, 2);
    expect(data.line_items.map((i) => i.description)).toEqual(["Labour", "Hardware"]);
  });

  it("keeps the business name from the profile when there is one", () => {
    renderForm({ profile: { business_name: "Profile Name Inc." }, prefill: draft });
    expect(screen.getByPlaceholderText(/business name/i)).toHaveValue("Profile Name Inc.");
  });
});
});
