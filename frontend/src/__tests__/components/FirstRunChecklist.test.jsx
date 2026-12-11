/*
  First-run activation: three steps from sign-up to a finished invoice
  (features/onboarding/FirstRunChecklist.jsx, activation.js), each step sent
  to PostHog once so the drop-off point shows.
*/
import { render, screen, fireEvent } from "@testing-library/react";
import { vi, describe, it, expect, beforeEach } from "vitest";

const capture = vi.fn();
vi.mock("posthog-js", () => ({ default: { capture: (...a) => capture(...a) } }));

const { default: FirstRunChecklist } = await import("../../features/onboarding/FirstRunChecklist");
const { activationSteps, markFirstPdf, SAMPLE_INVOICE } = await import("../../features/onboarding/activation");

const UID = "user-1";
function renderList(profile = {}, receipts = []) {
  const props = { onOpenProfile: vi.fn(), onNewInvoice: vi.fn(), onStartSample: vi.fn() };
  const view = render(<FirstRunChecklist profile={profile} receipts={receipts} userId={UID} {...props} />);
  return { ...props, ...view };
}

beforeEach(() => { localStorage.clear(); capture.mockClear(); });

describe("Dashboard", () => {
describe("First run: the steps", () => {
  it("are business name, a first invoice (not a quote), then a PDF or a sent invoice", () => {
    expect(activationSteps({ profile: {}, receipts: [], userId: UID })).toEqual({ business: false, invoice: false, pdf: false });
    expect(activationSteps({ profile: { business_name: "  " }, receipts: [{ document_type: "quote", status: "sent" }], userId: UID }))
      .toEqual({ business: false, invoice: false, pdf: false });
    expect(activationSteps({ profile: { business_name: "Sample Renovations" }, receipts: [{ document_type: "invoice", status: "draft" }], userId: UID }))
      .toEqual({ business: true, invoice: true, pdf: false });
    expect(activationSteps({ profile: {}, receipts: [{ status: "sent" }], userId: UID }).pdf).toBe(true);
    markFirstPdf(UID);
    expect(activationSteps({ profile: {}, receipts: [{ status: "draft" }], userId: UID }).pdf).toBe(true);
  });

  it("the sample invoice is clearly made up and says to change it", () => {
    expect(SAMPLE_INVOICE.customer_name).toBe("Sample Client Co.");
    expect(SAMPLE_INVOICE.notes).toMatch(/sample/i);
    expect(SAMPLE_INVOICE.line_items.length).toBeGreaterThan(0);
  });
});

describe("First run: the checklist", () => {
  it("shows the three steps with the next one's actions", () => {
    const { onOpenProfile } = renderList();
    expect(screen.getByRole("heading", { name: "Get your first invoice out" })).toBeInTheDocument();
    expect(screen.getAllByRole("listitem").map((li) => li.querySelector(".frc-label").textContent))
      .toEqual(["Add your business details", "Make your first invoice", "Download or send it"]);
    fireEvent.click(screen.getByRole("button", { name: "Add details" }));
    expect(onOpenProfile).toHaveBeenCalledTimes(1);
  });

  it("offers a sample invoice from the very start, before business details", () => {
    renderList();
    expect(screen.getByRole("button", { name: "Start from a sample invoice" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add details" })).toBeInTheDocument();
  });

  it("starts the sample or a blank invoice, and marks business details done once set", () => {
    const { onStartSample, onNewInvoice } = renderList({ business_name: "Sample Renovations" });
    fireEvent.click(screen.getByRole("button", { name: "Start from a sample invoice" }));
    fireEvent.click(screen.getByRole("button", { name: "New invoice" }));
    expect(onStartSample).toHaveBeenCalledTimes(1);
    expect(onNewInvoice).toHaveBeenCalledTimes(1);
    expect(capture).toHaveBeenCalledWith("sample invoice started");
    expect(screen.getByText("Add your business details").closest("li")).toHaveClass("is-done");
  });

  it("sends each finished step to PostHog once", () => {
    const { rerender } = renderList({ business_name: "Sample Renovations" });
    rerender(<FirstRunChecklist profile={{ business_name: "Sample Renovations" }} receipts={[]} userId={UID} onOpenProfile={vi.fn()} onNewInvoice={vi.fn()} onStartSample={vi.fn()} />);
    expect(capture.mock.calls.filter(([e, p]) => e === "activation step completed" && p.step === "business")).toHaveLength(1);
    rerender(<FirstRunChecklist profile={{ business_name: "Sample Renovations" }} receipts={[{ document_type: "invoice", status: "draft" }]} userId={UID} onOpenProfile={vi.fn()} onNewInvoice={vi.fn()} onStartSample={vi.fn()} />);
    expect(capture).toHaveBeenCalledWith("activation step completed", { step: "invoice" });
  });

  it("disappears when all three are done, and says so to PostHog", () => {
    const { container } = renderList({ business_name: "Sample Renovations" }, [{ document_type: "invoice", status: "sent" }]);
    expect(container.querySelector(".frc")).toBeNull();
    expect(capture).toHaveBeenCalledWith("activation completed");
  });

  it("can be hidden, and stays hidden", () => {
    const { unmount } = renderList();
    fireEvent.click(screen.getByRole("button", { name: "Hide" }));
    expect(screen.queryByRole("heading", { name: "Get your first invoice out" })).toBeNull();
    unmount();
    renderList();
    expect(screen.queryByRole("heading", { name: "Get your first invoice out" })).toBeNull();
  });
});
});
