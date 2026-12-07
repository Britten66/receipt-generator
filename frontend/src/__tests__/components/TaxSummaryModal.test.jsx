/*
  ══════════════════════════════════════════════════════════════════════════════
  COMPONENT TEST: TaxSummaryModal and its sidebar entry
  File: components/TaxSummaryModal.test.jsx
  ══════════════════════════════════════════════════════════════════════════════

  WHY THIS MATTERS:
  ─────────────────
  The GST/HST summary is what a user reads before filing a return. It has to
  open on the right quarter, show each currency's totals correctly, update
  when the period changes, and stay locked for free users. It is also a
  modal, so it has to work from the keyboard like every other dialog.

  WHAT WE VERIFY:
  ───────────────
  1.  Opens on the current quarter and loads that year's invoices
  2.  Shows per-currency tables by tax rate with an "All rates" total
  3.  Shows paid and unpaid totals per currency
  4.  Leaves drafts and quotes out of the count
  5.  Changing quarter reuses the loaded year; changing year loads it
  6.  Empty period, loading and error states (with Try again)
  7.  CSV and PDF downloads get the summary for the chosen period
  8.  Free users get the upgrade panel, nothing is fetched
  9.  Labelled dialog and controls, Escape closes, no axe violations
  10. Sidebar: Pro users open the report, free users see the lock and
      are sent to the plans with source "tax summary"
  ══════════════════════════════════════════════════════════════════════════════
*/

import { render, screen, fireEvent, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi, describe, it, expect, beforeEach, afterEach } from "vitest";
import axe from "axe-core";
import TaxSummaryModal from "../../features/reports/TaxSummaryModal";
import AppSidebar from "../../layout/AppSidebar";
import { fetchInvoicesForYear } from "../../api/reports";
import { fetchExpensesForYear } from "../../api/expenses";
import { downloadTaxSummaryCsv, downloadTaxSummaryPdf } from "../../features/reports/taxSummaryExport";

// No network, and no real file downloads.
vi.mock("../../api/reports", () => ({ fetchInvoicesForYear: vi.fn() }));
vi.mock("../../api/expenses", () => ({ fetchExpensesForYear: vi.fn() }));
vi.mock("../../features/reports/taxSummaryExport", () => ({
  downloadTaxSummaryCsv: vi.fn(),
  downloadTaxSummaryPdf: vi.fn(),
}));

const INVOICES_2026 = [
  { id: "1", status: "paid", date: "2026-10-05", currency: "CAD", subtotal: 1000, tax: 130, total: 1130 },
  { id: "2", status: "sent", date: "2026-11-20", currency: "CAD", subtotal: 500, tax: 65, total: 565 },
  { id: "3", status: "paid", date: "2026-12-01", currency: "USD", subtotal: 800, tax: 0, total: 800 },
  { id: "4", status: "sent", date: "2026-02-10", currency: "CAD", subtotal: 200, tax: 10, total: 210 },
  { id: "5", status: "draft", date: "2026-11-02", currency: "CAD", subtotal: 9000, tax: 1170, total: 10170 },
  { id: "6", document_type: "quote", status: "sent", date: "2026-11-03", currency: "CAD", subtotal: 4000, tax: 520, total: 4520 },
];
const INVOICES_2025 = [
  { id: "7", status: "paid", date: "2025-07-15", currency: "CAD", subtotal: 300, tax: 39, total: 339 },
];

const PRO = { tier: "pro", business_name: "Maple Plumbing" };

function renderModal(overrides = {}) {
  const props = { profile: PRO, onClose: vi.fn(), onUpgrade: vi.fn(), ...overrides };
  render(<TaxSummaryModal {...props} />);
  return props;
}

// Rows are matched by their header cell, then checked cell by cell.
function rowCells(table, label) {
  const header = within(table).getByRole("rowheader", { name: label });
  return within(header.closest("tr")).getAllByRole("cell").map((c) => c.textContent);
}

beforeEach(() => {
  // Today is Nov 15, 2026, so the modal should open on Q4 2026.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 10, 15));
  vi.mocked(fetchInvoicesForYear).mockReset();
  vi.mocked(fetchInvoicesForYear).mockImplementation((year) =>
    Promise.resolve(year === 2026 ? INVOICES_2026 : year === 2025 ? INVOICES_2025 : [])
  );
  // No expenses unless a test says otherwise, so the invoice tests above
  // read exactly as they did before expenses existed.
  vi.mocked(fetchExpensesForYear).mockReset();
  vi.mocked(fetchExpensesForYear).mockResolvedValue([]);
  vi.mocked(downloadTaxSummaryCsv).mockReset();
  vi.mocked(downloadTaxSummaryPdf).mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("Invoices", () => {

describe("TaxSummaryModal: totals", () => {
  it("opens on the current quarter and loads that year", async () => {
    renderModal();
    expect(screen.getByLabelText("Period")).toHaveValue("4");
    expect(screen.getByLabelText("Year")).toHaveValue("2026");
    expect(await screen.findByText("Q4 2026 (Oct to Dec): 3 invoices.")).toBeInTheDocument();
    expect(fetchInvoicesForYear).toHaveBeenCalledTimes(1);
    expect(fetchInvoicesForYear).toHaveBeenCalledWith(2026);
  });

  it("shows each currency in its own table, by tax rate, with an all rates total", async () => {
    renderModal();
    const cadTable = await screen.findByRole("table", { name: "CAD by tax rate" });
    expect(rowCells(cadTable, "13%")).toEqual(["2", "$1,500.00", "$195.00", "$1,695.00"]);
    expect(rowCells(cadTable, "All rates")).toEqual(["2", "$1,500.00", "$195.00", "$1,695.00"]);

    const usdTable = screen.getByRole("table", { name: "USD by tax rate" });
    expect(rowCells(usdTable, "No tax (0%)")).toEqual(["1", "$800.00", "$0.00", "$800.00"]);
  });

  it("shows paid and unpaid totals for each currency", async () => {
    renderModal();
    const cadStatus = await screen.findByRole("table", { name: "CAD paid and unpaid" });
    expect(rowCells(cadStatus, "Paid")).toEqual(["1", "$1,000.00", "$130.00", "$1,130.00"]);
    expect(rowCells(cadStatus, "Unpaid")).toEqual(["1", "$500.00", "$65.00", "$565.00"]);
  });

  it("leaves drafts and quotes out, and says so", async () => {
    renderModal();
    await screen.findByText("Q4 2026 (Oct to Dec): 3 invoices.");
    expect(screen.queryByText("$9,000.00")).toBeNull();
    expect(screen.queryByText("$4,000.00")).toBeNull();
    expect(screen.getByText(/Drafts, quotes, voided and deleted invoices are left out/)).toBeInTheDocument();
  });

  it("shows the note to check with an accountant or the CRA", () => {
    renderModal();
    expect(screen.getByText("For your records. Check these amounts with your accountant or the CRA before filing.")).toBeInTheDocument();
  });
});

describe("TaxSummaryModal: period", () => {
  it("switches quarter using the year already loaded", async () => {
    renderModal();
    await screen.findByText("Q4 2026 (Oct to Dec): 3 invoices.");
    fireEvent.change(screen.getByLabelText("Period"), { target: { value: "1" } });
    expect(await screen.findByText("Q1 2026 (Jan to Mar): 1 invoice.")).toBeInTheDocument();
    expect(rowCells(screen.getByRole("table", { name: "CAD by tax rate" }), "5%")).toEqual(["1", "$200.00", "$10.00", "$210.00"]);
    expect(fetchInvoicesForYear).toHaveBeenCalledTimes(1);
  });

  it("loads a different year, and can show the full year", async () => {
    renderModal();
    await screen.findByText("Q4 2026 (Oct to Dec): 3 invoices.");
    fireEvent.change(screen.getByLabelText("Year"), { target: { value: "2025" } });
    fireEvent.change(screen.getByLabelText("Period"), { target: { value: "year" } });
    expect(await screen.findByText("Full year 2025: 1 invoice.")).toBeInTheDocument();
    expect(fetchInvoicesForYear).toHaveBeenLastCalledWith(2025);
  });

  it("says when a period has nothing to report", async () => {
    renderModal();
    fireEvent.change(screen.getByLabelText("Period"), { target: { value: "2" } });
    expect(await screen.findByText("No sent or paid invoices dated in Q2 2026 (Apr to Jun).")).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("shows loading, then an error with a Try again that reloads", async () => {
    vi.mocked(fetchInvoicesForYear).mockRejectedValueOnce(new Error("offline"));
    renderModal();
    expect(screen.getByText("Loading your invoices...")).toBeInTheDocument();
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load your invoices");

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Q4 2026 (Oct to Dec): 3 invoices.")).toBeInTheDocument();
    expect(fetchInvoicesForYear).toHaveBeenCalledTimes(2);
  });
});

describe("TaxSummaryModal: downloads", () => {
  it("keeps the download buttons off until the invoices have loaded", async () => {
    renderModal();
    expect(screen.getByRole("button", { name: "Download CSV" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Download PDF" })).toBeDisabled();
    await screen.findByText("Q4 2026 (Oct to Dec): 3 invoices.");
    expect(screen.getByRole("button", { name: "Download CSV" })).toBeEnabled();
  });

  it("downloads the CSV for the period on screen", async () => {
    renderModal();
    await screen.findByText("Q4 2026 (Oct to Dec): 3 invoices.");
    fireEvent.click(screen.getByRole("button", { name: "Download CSV" }));
    const [summary] = vi.mocked(downloadTaxSummaryCsv).mock.calls[0];
    expect(summary.period.label).toBe("Q4 2026 (Oct to Dec)");
    expect(summary.currencies.map((c) => c.currency)).toEqual(["CAD", "USD"]);
  });

  it("downloads the PDF with the business name on it", async () => {
    renderModal();
    await screen.findByText("Q4 2026 (Oct to Dec): 3 invoices.");
    fireEvent.click(screen.getByRole("button", { name: "Download PDF" }));
    expect(downloadTaxSummaryPdf).toHaveBeenCalledWith(
      expect.objectContaining({ invoiceCount: 3 }),
      { businessName: "Maple Plumbing" }
    );
  });

  it("says so if the file could not be made", async () => {
    vi.mocked(downloadTaxSummaryPdf).mockImplementationOnce(() => { throw new Error("boom"); });
    renderModal();
    await screen.findByText("Q4 2026 (Oct to Dec): 3 invoices.");
    fireEvent.click(screen.getByRole("button", { name: "Download PDF" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Could not create the file. Try again.");
  });
});

describe("TaxSummaryModal: locked for free users", () => {
  it("shows the upgrade panel instead of the report, and fetches nothing", () => {
    renderModal({ profile: { tier: "free" } });
    expect(screen.getByText("The GST/HST summary is part of Pro.")).toBeInTheDocument();
    expect(screen.queryByLabelText("Period")).toBeNull();
    expect(screen.queryByRole("button", { name: /download/i })).toBeNull();
    expect(fetchInvoicesForYear).not.toHaveBeenCalled();
  });

  it("See plans asks to upgrade", () => {
    const { onUpgrade } = renderModal({ profile: { tier: "free" } });
    fireEvent.click(screen.getByRole("button", { name: "See plans" }));
    expect(onUpgrade).toHaveBeenCalledTimes(1);
  });

  it("treats a missing profile as free", () => {
    renderModal({ profile: null });
    expect(screen.getByText("The GST/HST summary is part of Pro.")).toBeInTheDocument();
  });

  it("is unlocked for Voice AI users too", async () => {
    renderModal({ profile: { tier: "voice" } });
    expect(await screen.findByText("Q4 2026 (Oct to Dec): 3 invoices.")).toBeInTheDocument();
  });
});

describe("TaxSummaryModal: keyboard and screen readers", () => {
  it("is a labelled modal dialog with labelled period controls", () => {
    renderModal();
    expect(screen.getByRole("dialog", { name: "GST/HST summary" })).toHaveAttribute("aria-modal", "true");
    expect(screen.getByRole("combobox", { name: "Period" })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Year" })).toBeInTheDocument();
  });

  it("has no WCAG A/AA violations, with the report showing or locked", async () => {
    for (const profile of [PRO, { tier: "free" }]) {
      const { container, unmount } = render(<TaxSummaryModal profile={profile} onClose={vi.fn()} onUpgrade={vi.fn()} />);
      if (profile === PRO) await screen.findAllByRole("table");
      // Same rule set as the Accessibility suite.
      const results = await axe.run(container, {
        runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] },
        rules: { "color-contrast": { enabled: false }, region: { enabled: false } },
      });
      expect(results.violations.map((v) => v.id)).toEqual([]);
      unmount();
    }
  });

  it("closes on Escape", async () => {
    const user = userEvent.setup();
    const { onClose } = renderModal();
    await screen.findByText("Q4 2026 (Oct to Dec): 3 invoices.");
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes from either Close button (the header X and the footer)", () => {
    const { onClose } = renderModal();
    const buttons = screen.getAllByRole("button", { name: /^close$/i });
    expect(buttons).toHaveLength(2);
    buttons.forEach((b) => fireEvent.click(b));
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});

describe("TaxSummaryModal: GST/HST paid on expenses", () => {
  const EXPENSES_2026 = [
    { id: "e1", date: "2026-10-10", currency: "CAD", total: 113, gst_hst: 13, other_tax: 0 },
    { id: "e2", date: "2026-11-02", currency: "CAD", total: 52.5, gst_hst: 2.5, other_tax: 0 },
    // Q1, so not in the Q4 figures.
    { id: "e3", date: "2026-02-01", currency: "CAD", total: 226, gst_hst: 26, other_tax: 0 },
  ];

  it("loads the year's expenses with the invoices, once", async () => {
    vi.mocked(fetchExpensesForYear).mockResolvedValue(EXPENSES_2026);
    renderModal();
    await screen.findByRole("table", { name: "CAD collected and paid" });
    expect(fetchExpensesForYear).toHaveBeenCalledTimes(1);
    expect(fetchExpensesForYear).toHaveBeenCalledWith(2026);
  });

  it("shows tax charged, GST/HST paid and the net for each currency", async () => {
    vi.mocked(fetchExpensesForYear).mockResolvedValue(EXPENSES_2026);
    renderModal();
    const cad = await screen.findByRole("table", { name: "CAD collected and paid" });
    expect(rowCells(cad, "Tax charged on invoices")).toEqual(["2", "$195.00"]);
    expect(rowCells(cad, "GST/HST paid on expenses")).toEqual(["2", "$15.50"]);
    expect(rowCells(cad, "Net GST/HST (collected minus paid)")).toEqual(["", "$179.50"]);
    // USD had an invoice with no tax and no expenses.
    const usd = screen.getByRole("table", { name: "USD collected and paid" });
    expect(rowCells(usd, "Net GST/HST (collected minus paid)")).toEqual(["", "$0.00"]);
    expect(screen.getByText(/2 expenses dated in Q4 2026/)).toBeInTheDocument();
  });

  it("with no expenses, paid is zero and the net is the tax charged", async () => {
    renderModal();
    const cad = await screen.findByRole("table", { name: "CAD collected and paid" });
    expect(rowCells(cad, "GST/HST paid on expenses")).toEqual(["0", "$0.00"]);
    expect(rowCells(cad, "Net GST/HST (collected minus paid)")).toEqual(["", "$195.00"]);
    expect(screen.getByText(/No expenses dated in Q4 2026/)).toBeInTheDocument();
  });

  it("shows a negative net when more GST/HST was paid than charged", async () => {
    vi.mocked(fetchExpensesForYear).mockResolvedValue([
      { id: "e9", date: "2026-04-15", currency: "CAD", total: 1130, gst_hst: 130, other_tax: 0 },
    ]);
    renderModal();
    fireEvent.change(screen.getByLabelText("Period"), { target: { value: "2" } });
    const cad = await screen.findByRole("table", { name: "CAD collected and paid" });
    expect(rowCells(cad, "Net GST/HST (collected minus paid)")).toEqual(["", "-$130.00"]);
  });

  it("still shows the invoice report when expenses can't load, and says so", async () => {
    vi.mocked(fetchExpensesForYear).mockRejectedValueOnce(new Error("offline"));
    renderModal();
    expect(await screen.findByText(/Could not load your expenses/)).toBeInTheDocument();
    expect(screen.getByRole("table", { name: "CAD by tax rate" })).toBeInTheDocument();
    expect(screen.queryByRole("table", { name: "CAD collected and paid" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Load expenses again" }));
    expect(await screen.findByRole("table", { name: "CAD collected and paid" })).toBeInTheDocument();
    expect(fetchExpensesForYear).toHaveBeenCalledTimes(2);
  });

  it("passes the expense figures to the CSV download", async () => {
    vi.mocked(fetchExpensesForYear).mockResolvedValue(EXPENSES_2026);
    renderModal();
    await screen.findByRole("table", { name: "CAD collected and paid" });
    fireEvent.click(screen.getByRole("button", { name: "Download CSV" }));
    const [summary] = vi.mocked(downloadTaxSummaryCsv).mock.calls[0];
    expect(summary.gstHst.find((r) => r.currency === "CAD")).toMatchObject({ collectedCents: 19500, paidCents: 1550, netCents: 17950 });
  });

  it("does not load expenses for free users", () => {
    renderModal({ profile: { tier: "free" } });
    expect(fetchExpensesForYear).not.toHaveBeenCalled();
  });
});

}); // Invoices

describe("Dashboard", () => {

function renderSidebar(profile) {
  const props = {
    receipts: [], revenue: 0, outstanding: 0, counts: {},
    filter: "ALL", setFilter: vi.fn(),
    profile,
    setShowProfileModal: vi.fn(), openNewReceipt: vi.fn(),
    setShowBilling: vi.fn(), setLegal: vi.fn(), setShowHelp: vi.fn(), setShowTrash: vi.fn(),
    onOpenTaxSummary: vi.fn(), onUpgradeClick: vi.fn(),
  };
  render(<AppSidebar {...props} />);
  return props;
}

describe("AppSidebar: GST/HST summary", () => {
  it("opens the report for Pro users, with no lock", () => {
    const props = renderSidebar({ tier: "pro" });
    const item = screen.getByRole("button", { name: "GST/HST summary" });
    fireEvent.click(item);
    expect(props.onOpenTaxSummary).toHaveBeenCalledTimes(1);
    expect(props.onUpgradeClick).not.toHaveBeenCalled();
  });

  it("shows free users the item with a Pro lock, and sends them to the plans", () => {
    const props = renderSidebar({ tier: "free" });
    const item = screen.getByRole("button", { name: "GST/HST summary, Pro feature" });
    expect(within(item).getByText("Pro")).toBeInTheDocument();
    fireEvent.click(item);
    expect(props.onUpgradeClick).toHaveBeenCalledWith("tax summary");
    expect(props.onOpenTaxSummary).not.toHaveBeenCalled();
  });

  it("sits in its own labelled Reports group", () => {
    renderSidebar({ tier: "voice" });
    const group = screen.getByRole("group", { name: "Reports" });
    expect(within(group).getByRole("button", { name: "GST/HST summary" })).toBeInTheDocument();
  });
});

}); // Dashboard
