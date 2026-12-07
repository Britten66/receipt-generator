/*
  ══════════════════════════════════════════════════════════════════════════════
  COMPONENT TEST: Insights view and its sidebar entry
  File: components/InsightsModal.test.jsx
  ══════════════════════════════════════════════════════════════════════════════

  WHY THIS MATTERS:
  ─────────────────
  Insights shows a Pro user their own income, what is owed and what is late,
  and lets them chase it. The numbers must be theirs and correct, the
  reminder must go through the same send path as the invoice panel, and the
  automatic reminders offer must save exactly one setting. Free users must
  only ever see a clearly labelled Example, never their own data.

  WHAT WE VERIFY:
  ───────────────
  1.  Headline numbers, insight cards and the overdue list from real data
  2.  The chart: square bars, colours from the CSS tokens, no animation
      with reduced motion, redrawn on a theme change, destroyed on close,
      and a table with the same numbers for screen readers
  3.  Send reminder loads the full invoice, prefills the last address,
      confirms, and posts to send-invoice with is_reminder
  4.  Reminder errors: a failed load or an invoice no longer sent
  5.  Turn on automatic reminders saves only auto_reminders_enabled, and
      puts it back with a message when the save fails
  6.  Empty state with New Invoice, loading state, currency picker
  7.  Free users: Example preview, sample numbers only, upgrade "insights"
  8.  Dialog basics: Escape closes, no axe violations
  9.  Sidebar: Insights sits in Reports and opens for Pro and free users
  ══════════════════════════════════════════════════════════════════════════════
*/

import { render, screen, fireEvent, within, waitFor, act, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi, describe, it, expect, beforeEach, afterEach } from "vitest";
import axe from "axe-core";
import { Chart } from "chart.js";
import InsightsModal from "../../features/insights/InsightsModal";
import AppSidebar from "../../layout/AppSidebar";
import { fetchReceiptById } from "../../api/receipts";
import { saveProfile } from "../../api/profile";
import { buildPDFBase64 } from "../../features/invoices/ReceiptPDF";
import { listExpenses } from "../../api/expenses";
import {
  FIRST_REMINDER_AFTER_DAYS,
  REMINDER_INTERVAL_DAYS,
  MAX_AUTO_REMINDERS,
} from "../../../../supabase/functions/_shared/reminders.ts";

// A stand-in for Chart.js: jsdom has no canvas. It records each chart made
// and its config so the tests can check what would be drawn.
vi.mock("chart.js", () => {
  class Chart {
    static instances = [];
    static register = vi.fn();
    constructor(canvas, config) {
      this.canvas = canvas;
      this.config = config;
      this.destroy = vi.fn();
      Chart.instances.push(this);
    }
  }
  return {
    Chart, BarController: {}, BarElement: {}, CategoryScale: {}, LinearScale: {}, Tooltip: {},
    LineController: {}, LineElement: {}, PointElement: {}, Legend: {},
  };
});
vi.mock("../../api/receipts", () => ({ fetchReceiptById: vi.fn() }));
vi.mock("../../api/profile", () => ({ saveProfile: vi.fn() }));
vi.mock("../../lib/supabase", () => ({
  supabase: { auth: { getSession: vi.fn(() => Promise.resolve({ data: { session: { access_token: "token" } } })) } },
}));
vi.mock("../../features/invoices/ReceiptPDF", () => ({ buildPDFBase64: vi.fn(() => Promise.resolve("PDFDATA")) }));
vi.mock("posthog-js", () => ({ default: { capture: vi.fn() } }));
// The Expenses API with only the fetch faked; the monthly totals are the
// Expenses feature's real ones.
vi.mock("../../api/expenses", async () => {
  const math = await vi.importActual("../../features/expenses/expenseMath");
  return { listExpenses: vi.fn(), monthlyExpenseTotals: math.monthlyExpenseTotals };
});

const PRO = { tier: "pro", currency: "CAD", auto_reminders_enabled: true };

const JORDAN = {
  id: "r3", receipt_number: "INV-000101", status: "sent", date: "2026-09-01", due_by: "2026-10-01",
  currency: "CAD", subtotal: 1000, tax: 130, total: 1130, customer_name: "Sample Client Co.",
  last_sent_to: "client@example.com",
};

const RECEIPTS = [
  { id: "r1", receipt_number: "INV-000098", status: "paid", date: "2026-12-02", currency: "CAD", subtotal: 1200, tax: 156, total: 1356, customer_name: "Sample Dental Clinic" },
  { id: "r2", receipt_number: "INV-000099", status: "paid", date: "2026-10-15", currency: "CAD", subtotal: 800, tax: 104, total: 904, customer_name: "Alder Studio" },
  JORDAN,
  { id: "r4", receipt_number: "INV-000102", status: "sent", date: "2026-11-10", due_by: "2026-11-25", currency: "CAD", subtotal: 500, tax: 65, total: 565, customer_name: "Northshore Bakery" },
  { id: "r5", receipt_number: "INV-000103", status: "sent", date: "2026-12-01", due_by: "2027-01-10", currency: "CAD", subtotal: 200, tax: 0, total: 200, customer_name: "Pine Ridge" },
  { id: "q1", receipt_number: "Q-000104", document_type: "quote", status: "sent", date: "2026-12-01", due_by: "2026-10-01", currency: "CAD", subtotal: 9000, tax: 0, total: 9000, customer_name: "Quote Client" },
];

function renderModal(overrides = {}) {
  const props = {
    receipts: RECEIPTS,
    loading: false,
    profile: PRO,
    onClose: vi.fn(),
    onUpgrade: vi.fn(),
    onNewInvoice: vi.fn(),
    onProfileChange: vi.fn(),
    handleStatusChange: vi.fn(),
    showToast: vi.fn(),
    ...overrides,
  };
  const utils = render(<InsightsModal {...props} />);
  return { ...utils, props };
}

// The stat block whose label is `label`.
function stat(label) {
  return screen.getByText(label, { selector: ".stat-label" }).closest(".stat-block");
}

let fetchMock;

beforeEach(() => {
  // Today is Sunday December 6, 2026, local time.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 6, 10, 0, 0));
  Chart.instances.length = 0;
  vi.mocked(fetchReceiptById).mockReset();
  vi.mocked(saveProfile).mockReset();
  vi.mocked(buildPDFBase64).mockClear();
  vi.mocked(listExpenses).mockReset();
  // Pending unless a test says otherwise, so expense loading never
  // updates the view in the middle of a test about something else.
  vi.mocked(listExpenses).mockReturnValue(new Promise(() => {}));
  fetchMock = vi.fn(() => Promise.resolve({ ok: true, json: () => Promise.resolve({}) }));
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  // Unmount before resetting the theme, so the chart's theme watcher does
  // not react to the reset after the test has finished.
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.documentElement.removeAttribute("data-theme");
  document.documentElement.removeAttribute("style");
});

describe("Insights: Pro dashboard", () => {
  it("shows the headline numbers for this month, outstanding, overdue and the year", () => {
    renderModal();
    expect(within(stat("Income this month")).getByText("$1,200.00", { selector: ".sr-only" })).toBeInTheDocument();
    expect(within(stat("Income this month")).getByText("December, before tax")).toBeInTheDocument();
    // Quotes are left out: the sent quote's $9,000 is not owed.
    expect(within(stat("Outstanding")).getByText("$1,895.00", { selector: ".sr-only" })).toBeInTheDocument();
    expect(within(stat("Outstanding")).getByText("3 invoices, inc. tax")).toBeInTheDocument();
    expect(within(stat("Overdue")).getByText("$1,695.00", { selector: ".sr-only" })).toBeInTheDocument();
    expect(within(stat("Overdue")).getByText("2 invoices, inc. tax")).toBeInTheDocument();
    expect(within(stat("Income this year")).getByText("$2,000.00", { selector: ".sr-only" })).toBeInTheDocument();
  });

  it("shows only the insights the data supports", () => {
    renderModal();
    const section = screen.getByRole("region", { name: "Insights" });
    const cards = within(section).getAllByRole("listitem");
    expect(cards).toHaveLength(1);
    expect(cards[0]).toHaveTextContent("An invoice for $1,130.00 is more than 30 days late.");
  });

  it("lists overdue invoices latest first, with amount and days late", () => {
    renderModal();
    const section = screen.getByRole("region", { name: "Overdue invoices" });
    const rows = within(section).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("Sample Client Co.");
    expect(rows[0]).toHaveTextContent("INV-000101");
    expect(rows[0]).toHaveTextContent("$1,130.00");
    expect(rows[0]).toHaveTextContent("66 days late");
    expect(rows[1]).toHaveTextContent("Northshore Bakery");
    expect(rows[1]).toHaveTextContent("11 days late");
    expect(section).not.toHaveTextContent("Pine Ridge");
    expect(section).not.toHaveTextContent("Quote Client");
  });

  it("says when nothing is overdue", () => {
    renderModal({ receipts: RECEIPTS.filter((r) => r.id === "r1" || r.id === "r5") });
    expect(screen.getByText("Nothing is overdue right now.")).toBeInTheDocument();
  });

  it("says what the chart counts", () => {
    renderModal();
    expect(screen.getByText("Paid invoices by invoice date, before tax, last 12 months.")).toBeInTheDocument();
  });
});

describe("Insights: chart", () => {
  it("draws square bars of monthly income in the theme's accent colour", () => {
    document.documentElement.style.setProperty("--accent", "#123456");
    renderModal();
    expect(Chart.instances).toHaveLength(1);
    const { config } = Chart.instances[0];
    expect(config.type).toBe("bar");
    const [dataset] = config.data.datasets;
    expect(dataset.borderRadius).toBe(0);
    expect(dataset.backgroundColor).toBe("#123456");
    expect(config.data.labels).toHaveLength(12);
    expect(config.data.labels[11]).toBe("Dec");
    expect(dataset.data[11]).toBe(1200);
    expect(dataset.data[9]).toBe(800);
    expect(config.options.plugins.tooltip.cornerRadius).toBe(0);
    expect(config.options.animation).not.toBe(false);
  });

  it("turns animation off when the user prefers reduced motion", () => {
    const original = window.matchMedia;
    window.matchMedia = (query) => ({
      matches: query.includes("reduce"), media: query,
      addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
    });
    try {
      renderModal();
      expect(Chart.instances[0].config.options.animation).toBe(false);
    } finally {
      window.matchMedia = original;
    }
  });

  it("redraws with new colours when the theme changes, and cleans up", async () => {
    const { unmount } = renderModal();
    const first = Chart.instances[0];
    document.documentElement.style.setProperty("--accent", "#abcdef");
    document.documentElement.setAttribute("data-theme", "dark");
    await waitFor(() => expect(Chart.instances.length).toBeGreaterThan(1));
    expect(first.destroy).toHaveBeenCalled();
    const latest = Chart.instances[Chart.instances.length - 1];
    expect(latest.config.data.datasets[0].backgroundColor).toBe("#abcdef");
    unmount();
    expect(latest.destroy).toHaveBeenCalled();
  });

  it("gives screen readers the same numbers in a table", () => {
    renderModal();
    const table = screen.getByRole("table", { name: "Income by month, before tax, in CAD" });
    const december = within(table).getByRole("rowheader", { name: "December 2026 (so far)" }).closest("tr");
    expect(within(december).getByRole("cell")).toHaveTextContent("$1,200.00");
    const october = within(table).getByRole("rowheader", { name: "October 2026" }).closest("tr");
    expect(within(october).getByRole("cell")).toHaveTextContent("$800.00");
    expect(within(table).getAllByRole("row")).toHaveLength(13);
    expect(screen.getByRole("img", { name: /Bar chart of income by month, January 2026 to December 2026, in CAD/ })).toBeInTheDocument();
  });

  it("shows a note instead of an empty chart when nothing was paid", () => {
    renderModal({ receipts: [JORDAN] });
    expect(screen.getByText("No paid invoices in the last 12 months yet.")).toBeInTheDocument();
    expect(Chart.instances).toHaveLength(0);
  });
});

describe("Insights: expenses and profit", () => {
  const EXPENSES = [
    { id: "e1", date: "2026-11-04", vendor: "Staples", currency: "CAD", subtotal: 200, gst_hst: 26, other_tax: 0, total: 226 },
    { id: "e2", date: "2026-12-01", vendor: "Rent", currency: "CAD", subtotal: 1500, gst_hst: 0, other_tax: 0, total: 1500 },
    { id: "e3", date: "2026-12-02", vendor: "Seattle Co", currency: "USD", subtotal: 999, gst_hst: 0, other_tax: 0, total: 999 },
  ];

  it("loads expenses for the chart's 12 months and adds them with a profit line", async () => {
    vi.mocked(listExpenses).mockResolvedValue(EXPENSES);
    renderModal();
    expect(listExpenses).toHaveBeenCalledWith({ from: "2026-01-01", to: "2027-01-01" });
    expect(await screen.findByRole("heading", { name: "Income and expenses by month" })).toBeInTheDocument();
    expect(screen.getByText(/Expenses are what you paid, less GST\/HST\. Profit is income minus expenses\./)).toBeInTheDocument();

    const { config } = Chart.instances[Chart.instances.length - 1];
    expect(config.data.datasets.map((d) => d.label)).toEqual(["Income", "Expenses", "Profit"]);
    const [income, expenses, profit] = config.data.datasets;
    expect(expenses.borderRadius).toBe(0);
    expect(profit.type).toBe("line");
    expect(config.options.plugins.legend.display).toBe(true);
    // November: no income, $200 of expenses (the GST/HST is left out).
    expect(income.data[10]).toBe(0);
    expect(expenses.data[10]).toBe(200);
    expect(profit.data[10]).toBe(-200);
    // December: $1,200 income, $1,500 rent. The USD expense is not added.
    expect(expenses.data[11]).toBe(1500);
    expect(profit.data[11]).toBe(-300);

    const table = screen.getByRole("table", { name: "Income, expenses and profit by month, in CAD" });
    const december = within(table).getByRole("rowheader", { name: "December 2026 (so far)" }).closest("tr");
    expect(within(december).getAllByRole("cell").map((c) => c.textContent)).toEqual(["$1,200.00", "$1,500.00", "-$300.00"]);
  });

  it("shows income alone when there are no expenses in this currency", async () => {
    vi.mocked(listExpenses).mockResolvedValue([EXPENSES[2]]);
    renderModal();
    await waitFor(() => expect(listExpenses).toHaveBeenCalled());
    await act(async () => {});
    expect(screen.getByRole("heading", { name: "Income by month" })).toBeInTheDocument();
    expect(Chart.instances[Chart.instances.length - 1].config.data.datasets).toHaveLength(1);
    expect(screen.queryByText(/Expenses could not be loaded/)).not.toBeInTheDocument();
  });

  it("says so when expenses fail to load, and keeps the income chart", async () => {
    vi.mocked(listExpenses).mockRejectedValue(Object.assign(new Error("offline"), { reason: "failed" }));
    renderModal();
    expect(await screen.findByText("Expenses could not be loaded, so the chart shows income only.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Income by month" })).toBeInTheDocument();
  });

  it("stays quiet when expenses are not set up on the server yet", async () => {
    vi.mocked(listExpenses).mockRejectedValue(Object.assign(new Error("missing"), { reason: "not_ready" }));
    renderModal();
    await waitFor(() => expect(listExpenses).toHaveBeenCalled());
    await act(async () => {});
    expect(screen.queryByText(/Expenses could not be loaded/)).not.toBeInTheDocument();
  });

  it("does not load expenses for free users, a new account or while loading", () => {
    renderModal({ profile: { tier: "free" } });
    cleanup();
    renderModal({ receipts: [] });
    cleanup();
    renderModal({ loading: true });
    expect(listExpenses).not.toHaveBeenCalled();
  });
});

describe("Insights: send reminder", () => {
  const FULL = { ...JORDAN, line_items: [{ id: "li1", description: "Design work", quantity: 1, unit_price: 1000, total: 1000 }] };

  it("loads the full invoice, confirms, and sends it as a reminder", async () => {
    const user = userEvent.setup();
    vi.mocked(fetchReceiptById).mockResolvedValue(FULL);
    const { props } = renderModal();

    await user.click(screen.getByRole("button", { name: "Send reminder for INV-000101, Sample Client Co." }));
    expect(fetchReceiptById).toHaveBeenCalledWith("r3");

    const email = await screen.findByLabelText("Client email address");
    expect(email).toHaveValue("client@example.com");
    await user.click(screen.getByRole("button", { name: "Send reminder" }));
    expect(screen.getByText(/Send a reminder for INV-000101 to/)).toHaveTextContent("Send a reminder for INV-000101 to client@example.com?");
    expect(fetchMock).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Yes, send" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/functions\/v1\/send-invoice$/);
    expect(JSON.parse(init.body)).toEqual({
      to: "client@example.com", receipt_id: "r3", pdf_base64: "PDFDATA", is_reminder: true,
    });
    expect(buildPDFBase64).toHaveBeenCalledWith(expect.objectContaining({ id: "r3", line_items: FULL.line_items }));
    await waitFor(() => expect(props.showToast).toHaveBeenCalledWith("Reminder sent to client@example.com.", "success"));
    // A sent invoice stays sent, so the status is left alone.
    expect(props.handleStatusChange).not.toHaveBeenCalled();
    // The form closes and focus goes back to the row's button.
    const rowButton = await screen.findByRole("button", { name: "Send reminder for INV-000101, Sample Client Co." });
    await waitFor(() => expect(rowButton).toHaveFocus());
  });

  it("shows the server's message when the send is refused, like the daily limit", async () => {
    const user = userEvent.setup();
    vi.mocked(fetchReceiptById).mockResolvedValue(FULL);
    fetchMock.mockResolvedValue({ ok: false, json: () => Promise.resolve({ error: "Daily email limit reached. Resets at midnight UTC." }) });
    const { props } = renderModal();
    await user.click(screen.getByRole("button", { name: "Send reminder for INV-000101, Sample Client Co." }));
    await user.click(await screen.findByRole("button", { name: "Send reminder" }));
    await user.click(screen.getByRole("button", { name: "Yes, send" }));
    await waitFor(() => expect(props.showToast).toHaveBeenCalledWith("Daily email limit reached. Resets at midnight UTC."));
  });

  it("can be cancelled, and starts empty when the invoice was never emailed", async () => {
    const user = userEvent.setup();
    vi.mocked(fetchReceiptById).mockResolvedValue({ ...FULL, last_sent_to: null });
    renderModal();
    await user.click(screen.getByRole("button", { name: "Send reminder for INV-000101, Sample Client Co." }));
    expect(await screen.findByLabelText("Client email address")).toHaveValue("");
    expect(screen.getByRole("button", { name: "Send reminder" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByLabelText("Client email address")).not.toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("says so when the invoice cannot be loaded", async () => {
    const user = userEvent.setup();
    vi.mocked(fetchReceiptById).mockResolvedValue({ error: "Not found" });
    const { props } = renderModal();
    await user.click(screen.getByRole("button", { name: "Send reminder for INV-000101, Sample Client Co." }));
    await waitFor(() => expect(props.showToast).toHaveBeenCalledWith("Could not load that invoice. Check your connection and try again."));
    expect(screen.queryByLabelText("Client email address")).not.toBeInTheDocument();
  });

  it("does not offer a reminder for an invoice that is no longer sent", async () => {
    const user = userEvent.setup();
    vi.mocked(fetchReceiptById).mockResolvedValue({ ...FULL, status: "paid" });
    const { props } = renderModal();
    await user.click(screen.getByRole("button", { name: "Send reminder for INV-000101, Sample Client Co." }));
    await waitFor(() => expect(props.showToast).toHaveBeenCalledWith("That invoice is no longer waiting for payment."));
    expect(screen.queryByLabelText("Client email address")).not.toBeInTheDocument();
  });
});

describe("Insights: automatic reminders offer", () => {
  const OFF = { ...PRO, auto_reminders_enabled: false };

  it("explains the schedule, matching the server's rules", () => {
    renderModal({ profile: OFF });
    expect(screen.getByText("Automatic reminders are off.")).toBeInTheDocument();
    const button = screen.getByRole("button", { name: "Turn on automatic reminders" });
    expect(REMINDER_INTERVAL_DAYS).toBe(7);
    expect(button).toHaveAccessibleDescription(
      `Sent ${FIRST_REMINDER_AFTER_DAYS} days after the due date, then once a week, up to ${MAX_AUTO_REMINDERS} reminders. Only for invoices you emailed from InvoicePrepper, and they stop when you mark the invoice paid.`
    );
  });

  it("saves only auto_reminders_enabled and confirms", async () => {
    const user = userEvent.setup();
    vi.mocked(saveProfile).mockResolvedValue({ user_id: "u1", auto_reminders_enabled: true });
    const { props } = renderModal({ profile: OFF });
    await user.click(screen.getByRole("button", { name: "Turn on automatic reminders" }));
    expect(saveProfile).toHaveBeenCalledTimes(1);
    expect(saveProfile).toHaveBeenCalledWith({ auto_reminders_enabled: true });
    expect(props.onProfileChange).toHaveBeenCalledTimes(1);
    const update = props.onProfileChange.mock.calls[0][0];
    expect(update(OFF)).toEqual({ ...OFF, auto_reminders_enabled: true });
    expect(await screen.findByRole("status")).toHaveTextContent("Automatic reminders are on. You can turn them off in your profile.");
  });

  it("puts the setting back and says so when the save fails", async () => {
    const user = userEvent.setup();
    vi.mocked(saveProfile).mockResolvedValue({ error: "Nope" });
    const { props } = renderModal({ profile: OFF });
    await user.click(screen.getByRole("button", { name: "Turn on automatic reminders" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't save that change. Please try again.");
    expect(props.onProfileChange).toHaveBeenCalledTimes(2);
    const undo = props.onProfileChange.mock.calls[1][0];
    expect(undo({ ...OFF, auto_reminders_enabled: true })).toEqual(OFF);
    expect(screen.getByRole("button", { name: "Turn on automatic reminders" })).toBeEnabled();
  });

  it("treats a network error as a failed save", async () => {
    const user = userEvent.setup();
    vi.mocked(saveProfile).mockRejectedValue(new Error("offline"));
    renderModal({ profile: OFF });
    await user.click(screen.getByRole("button", { name: "Turn on automatic reminders" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't save that change.");
  });

  it("is not offered when automatic reminders are already on", () => {
    renderModal({ profile: PRO });
    expect(screen.queryByRole("button", { name: "Turn on automatic reminders" })).not.toBeInTheDocument();
  });
});

describe("Insights: empty, loading and currencies", () => {
  it("shows one sentence and New Invoice for a brand-new account", async () => {
    const user = userEvent.setup();
    const { props } = renderModal({ receipts: [] });
    expect(screen.getByText("Your income and trends will show up here once you send your first invoice.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "New Invoice" }));
    expect(props.onNewInvoice).toHaveBeenCalledTimes(1);
    expect(Chart.instances).toHaveLength(0);
  });

  it("treats drafts and quotes alone as a new account", () => {
    renderModal({ receipts: [{ ...JORDAN, status: "draft" }, RECEIPTS[5]] });
    expect(screen.getByRole("button", { name: "New Invoice" })).toBeInTheDocument();
  });

  it("says it is loading while invoices load", () => {
    renderModal({ loading: true });
    expect(screen.getByRole("status")).toHaveTextContent("Loading your invoices...");
  });

  it("offers a currency picker when there is more than one, and never mixes them", async () => {
    const user = userEvent.setup();
    const usd = { id: "u1", status: "paid", date: "2026-12-03", currency: "USD", subtotal: 500, tax: 0, total: 500, customer_name: "Seattle Co" };
    renderModal({ receipts: [...RECEIPTS, usd] });
    const picker = screen.getByLabelText("Currency");
    expect(within(picker).getAllByRole("option").map((o) => o.value)).toEqual(["CAD", "USD"]);
    expect(within(stat("Income this month")).getByText("$1,200.00", { selector: ".sr-only" })).toBeInTheDocument();
    await user.selectOptions(picker, "USD");
    expect(within(stat("Income this month")).getByText("$500.00", { selector: ".sr-only" })).toBeInTheDocument();
    expect(within(stat("Outstanding")).getByText("$0.00", { selector: ".sr-only" })).toBeInTheDocument();
    // The overdue list still shows CAD invoices, labelled with their code.
    expect(screen.getByRole("region", { name: "Overdue invoices" })).toHaveTextContent("$1,130.00 CAD");
  });

  it("shows no picker for a single currency", () => {
    renderModal();
    expect(screen.queryByLabelText("Currency")).not.toBeInTheDocument();
  });
});

describe("Insights: free users see an Example", () => {
  const FREE = { tier: "free", currency: "CAD" };
  const SECRET = [{ ...RECEIPTS[0], customer_name: "Secret Client" }];

  it("labels the preview as an example and shows only sample numbers", () => {
    renderModal({ profile: FREE, receipts: SECRET });
    expect(screen.getByText("These are sample numbers, not your data.", { exact: false })).toBeInTheDocument();
    expect(screen.getAllByText("Example", { selector: ".insights-example-tag" }).length).toBeGreaterThanOrEqual(4);
    expect(screen.queryByText(/Secret Client/)).not.toBeInTheDocument();
    expect(screen.getByText("Sample Dental Clinic is 38% of your income this year.")).toBeInTheDocument();
    expect(screen.getByRole("table", { name: "Example. Income by month, before tax, in CAD" })).toBeInTheDocument();
  });

  it("has no working reminder controls and loads nothing", () => {
    renderModal({ profile: FREE, receipts: SECRET });
    expect(screen.queryByRole("button", { name: /Send reminder/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Turn on automatic reminders" })).not.toBeInTheDocument();
    expect(fetchReceiptById).not.toHaveBeenCalled();
    expect(saveProfile).not.toHaveBeenCalled();
  });

  it("sends the upgrade with source insights", async () => {
    const user = userEvent.setup();
    const { props } = renderModal({ profile: FREE });
    await user.click(screen.getByRole("button", { name: "See plans" }));
    expect(props.onUpgrade).toHaveBeenCalledWith("insights");
  });
});

describe("Insights: dialog", () => {
  it("is a labelled dialog that closes on Escape and from Close", async () => {
    const user = userEvent.setup();
    const { props } = renderModal();
    expect(screen.getByRole("dialog", { name: "Insights" })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(props.onClose).toHaveBeenCalledTimes(1);
    screen.getAllByRole("button", { name: /^close$/i }).forEach((b) => fireEvent.click(b));
    expect(props.onClose).toHaveBeenCalledTimes(3);
  });

  it("has no WCAG A/AA violations, for Pro, free and empty", async () => {
    for (const overrides of [{}, { profile: { tier: "free" } }, { receipts: [] }, { profile: { ...PRO, auto_reminders_enabled: false } }]) {
      const { container, unmount } = renderModal(overrides);
      let results;
      await act(async () => {
        results = await axe.run(container, {
          runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] },
          rules: { "color-contrast": { enabled: false }, region: { enabled: false } },
        });
      });
      expect(results.violations.map((v) => v.id)).toEqual([]);
      unmount();
    }
  });
});

describe("Dashboard", () => {
  function renderSidebar(tier) {
    const props = {
      receipts: [], revenue: 0, outstanding: 0, counts: {},
      filter: "ALL", setFilter: vi.fn(),
      profile: { tier },
      setShowProfileModal: vi.fn(), openNewReceipt: vi.fn(),
      setShowBilling: vi.fn(), setLegal: vi.fn(), setShowHelp: vi.fn(), setShowTrash: vi.fn(),
      onOpenTaxSummary: vi.fn(), onOpenInsights: vi.fn(), onUpgradeClick: vi.fn(),
    };
    render(<AppSidebar {...props} />);
    return props;
  }

  it("puts Insights in the Reports group, opening it for Pro users", () => {
    const props = renderSidebar("pro");
    const group = screen.getByRole("group", { name: "Reports" });
    fireEvent.click(within(group).getByRole("button", { name: "Insights" }));
    expect(props.onOpenInsights).toHaveBeenCalledTimes(1);
    expect(props.onUpgradeClick).not.toHaveBeenCalled();
  });

  it("marks Insights as Pro for free users and still opens the Example", () => {
    const props = renderSidebar("free");
    const item = screen.getByRole("button", { name: "Insights, Pro feature" });
    fireEvent.click(item);
    expect(props.onOpenInsights).toHaveBeenCalledTimes(1);
    expect(props.onUpgradeClick).not.toHaveBeenCalled();
  });
});
