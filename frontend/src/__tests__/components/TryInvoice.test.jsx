/*
  /try: make an invoice without an account. Download gives a PDF marked
  SAMPLE; "Create a free account" keeps what was typed and opens sign-up.
*/
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { vi, describe, it, expect, beforeEach } from "vitest";
import axe from "axe-core";

const downloadSamplePDF = vi.fn().mockResolvedValue(undefined);
vi.mock("../../features/invoices/ReceiptPDF", () => ({ downloadSamplePDF: (...args) => downloadSamplePDF(...args) }));
vi.mock("posthog-js", () => ({ default: { capture: vi.fn() } }));

const { default: TryInvoice } = await import("../../features/try/TryInvoice");
const { readTryDraft } = await import("../../features/try/tryDraft");

function renderTry() {
  const props = { onCreateAccount: vi.fn(), onSignIn: vi.fn() };
  const view = render(<TryInvoice {...props} />);
  return { ...props, ...view };
}

function fillIn() {
  fireEvent.change(screen.getByLabelText("Your business name"), { target: { value: "Sample Renovations" } });
  fireEvent.change(screen.getByLabelText("Client name"), { target: { value: "Sample Client Co." } });
  const line = within(screen.getByRole("group", { name: "Line 1" }));
  fireEvent.change(line.getByLabelText("What you did"), { target: { value: "Labour" } });
  fireEvent.change(line.getByLabelText("Qty"), { target: { value: "6" } });
  fireEvent.change(line.getByLabelText("Price"), { target: { value: "85" } });
  fireEvent.change(screen.getByLabelText("Tax name"), { target: { value: "HST" } });
  fireEvent.change(screen.getByLabelText("Tax rate (%)"), { target: { value: "15" } });
}

beforeEach(() => {
  localStorage.clear();
  downloadSamplePDF.mockClear();
});

describe("Invoices", () => {
describe("Try without an account", () => {
  it("says no account is needed and the PDF is marked SAMPLE", () => {
    renderTry();
    expect(screen.getByRole("heading", { name: "Make an invoice" })).toBeInTheDocument();
    expect(screen.getByText(/No account needed/)).toHaveTextContent("marked SAMPLE");
  });

  it("shows the totals as you type", () => {
    renderTry();
    fillIn();
    expect(screen.getByText(/^Total/)).toHaveTextContent("$586.50");
  });

  it("downloads a sample PDF with the right lines and totals, and saves nothing", async () => {
    renderTry();
    fillIn();
    fireEvent.click(screen.getByRole("button", { name: "Download sample PDF" }));
    await waitFor(() => expect(downloadSamplePDF).toHaveBeenCalledTimes(1));
    const receipt = downloadSamplePDF.mock.calls[0][0];
    expect(receipt).toMatchObject({
      vendor_name: "Sample Renovations",
      customer_name: "Sample Client Co.",
      subtotal: 510,
      tax: 76.5,
      total: 586.5,
      line_items: [{ description: "Labour", quantity: 6, unit_price: 85, total: 510 }],
    });
    expect(readTryDraft()).toBeNull();
    expect(await screen.findByRole("heading", { name: /Like it\?/ })).toBeInTheDocument();
  });

  it("Create a free account keeps what was typed, in the invoice form's shape", () => {
    const { onCreateAccount } = renderTry();
    fillIn();
    fireEvent.click(screen.getByRole("button", { name: "Create a free account" }));
    expect(onCreateAccount).toHaveBeenCalledTimes(1);
    expect(readTryDraft()).toEqual({
      vendor_name: "Sample Renovations",
      customer_name: "Sample Client Co.",
      notes: "",
      currency: "CAD",
      taxLabel: "HST",
      taxRate: "15",
      line_items: [{ description: "Labour", quantity: "6", unit_price: "85", total: "510.00" }],
    });
  });

  it("adds and removes lines, but always keeps one", () => {
    renderTry();
    const remove = () => screen.getAllByRole("button", { name: /Remove line/ });
    expect(remove()[0]).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "+ Add line" }));
    expect(screen.getByRole("group", { name: "Line 2" })).toBeInTheDocument();
    fireEvent.click(remove()[1]);
    expect(screen.queryByRole("group", { name: "Line 2" })).not.toBeInTheDocument();
  });

  it("says so if the PDF can't be made", async () => {
    downloadSamplePDF.mockRejectedValueOnce(new Error("boom"));
    renderTry();
    fireEvent.click(screen.getByRole("button", { name: "Download sample PDF" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not make the PDF. Try again.");
  });

  it("Sign in opens the sign-in", () => {
    const { onSignIn } = renderTry();
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(onSignIn).toHaveBeenCalledTimes(1);
  });

  it("has no WCAG A/AA violations", async () => {
    const { container } = renderTry();
    // Same rule set as the Accessibility suite.
    const results = await axe.run(container, {
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] },
      rules: { "color-contrast": { enabled: false }, region: { enabled: false } },
    });
    expect(results.violations.map((v) => v.id)).toEqual([]);
  });
});
});
