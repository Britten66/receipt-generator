/*
  ══════════════════════════════════════════════════════════════════════════════
  Upgrade prompts at the moment of need
  File: components/UpgradePrompts.test.jsx
  ══════════════════════════════════════════════════════════════════════════════

  When a free user taps a Pro feature or goes past the free limit, the plans
  open and say what they just tried (features/billing/upgradeReasons.js),
  with the Pro price, the first month free terms and one gold button. On the
  last free invoice of the month a calm notice says so, without a modal.
  ══════════════════════════════════════════════════════════════════════════════
*/
import { render, screen, renderHook, act } from "@testing-library/react";
import { vi, describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

vi.mock("../../layout/BorderGlow", () => ({ default: ({ children }) => <div>{children}</div> }));
vi.mock("posthog-js", () => ({ default: { capture: vi.fn() } }));
vi.mock("../../api/receipts", () => ({
  fetchReceipts: vi.fn().mockResolvedValue([]),
  fetchReceiptById: vi.fn(),
  createReceipt: vi.fn(),
  updateReceipt: vi.fn(),
  deleteReceipt: vi.fn(),
  convertQuoteToInvoice: vi.fn(),
}));

const { default: PlansModal } = await import("../../features/billing/PlansModal");
const { UPGRADE_REASONS, upgradeReason } = await import("../../features/billing/upgradeReasons");
const { useInvoices } = await import("../../features/invoices/useInvoices");
const { createReceipt } = await import("../../api/receipts");

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

// Every source string a locked Pro control or promptUpgrade call sends.
function sourcesInCode() {
  const found = new Set();
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) { if (name !== "__tests__") walk(path); continue; }
      if (!/\.jsx?$/.test(name)) continue;
      const text = readFileSync(path, "utf8");
      for (const m of text.matchAll(/<ProLockedButton[^>]*?source="([^"]+)"/g)) found.add(m[1]);
      for (const m of text.matchAll(/source="([^"]+)"\s*\n?\s*onUpgrade=\{onUpgradeClick\}/g)) found.add(m[1]);
      for (const m of text.matchAll(/promptUpgrade\("([^"]+)"\)/g)) found.add(m[1]);
      for (const m of text.matchAll(/onUpgrade\?\.\("([^"]+)"\)/g)) found.add(m[1]);
    }
  };
  walk(SRC);
  return [...found];
}

describe("Billing", () => {
describe("Upgrade prompts: the plans say what was tried", () => {
  it("every Pro control's source has a reason", () => {
    const sources = sourcesInCode();
    expect(sources.length).toBeGreaterThanOrEqual(6);
    for (const s of sources) expect(UPGRADE_REASONS[s], `no reason for "${s}"`).toBeTruthy();
  });

  it("the free limit names the limit and when it resets", () => {
    expect(upgradeReason("invoice_limit").title).toBe("You've used your 3 free invoices this month");
    expect(upgradeReason("invoice_limit").body).toMatch(/1st of next month/);
  });

  it("anything else opens the plans with no reason line", () => {
    expect(upgradeReason("unspecified")).toBeNull();
    expect(upgradeReason({ nativeEvent: {} })).toBeNull();
  });

  it("the plans show the reason above the cards, with the Pro price and one gold button", () => {
    const { container } = render(
      <PlansModal profile={{ tier: "free", trial_available: true }} darkMode={false} currency="CAD"
        onClose={vi.fn()} onSelectPro={vi.fn()} reason={upgradeReason("send_invoice_locked")} />
    );
    const reason = container.querySelector(".plans-modal-reason");
    expect(reason.textContent).toBe("Emailing invoices to clients is part of Pro" + "Pro sends the PDF to your client from the app, with your logo on it.");
    // It comes before the cards.
    const firstCard = container.querySelector(".plans-modal-card");
    expect(reason.compareDocumentPosition(firstCard) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getAllByText(/\$4\.99/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/First month free/i).length).toBeGreaterThan(0);
    // One gold button: the Pro one.
    expect(container.querySelectorAll(".plans-modal-btn-pro")).toHaveLength(1);
  });

  it("no reason, no line", () => {
    const { container } = render(
      <PlansModal profile={{ tier: "free" }} darkMode={false} currency="CAD" onClose={vi.fn()} onSelectPro={vi.fn()} />
    );
    expect(container.querySelector(".plans-modal-reason")).toBeNull();
  });
});

describe("Upgrade prompts: the last free invoice of the month", () => {
  const saveOne = async (profile) => {
    createReceipt.mockResolvedValue({ id: "new", receipt_number: "001003", document_type: "invoice", status: "draft" });
    const showToast = vi.fn();
    const { result } = renderHook(() => useInvoices({ session: {}, profile, showToast, onLimitReached: vi.fn() }));
    await act(async () => { await result.current.handleSaveReceipt({ customer_name: "Sample Client Co.", line_items: [] }); });
    return showToast;
  };

  it("says it's 3 of 3, calmly, with no modal", async () => {
    const showToast = await saveOne({ tier: "free", monthly_invoice_count: 2, legacy_unlimited_invoices: false });
    expect(showToast).toHaveBeenCalledWith("That's 3 of 3 free invoices or quotes this month. Pro has no monthly limit.", "promo");
  });

  it("an earlier invoice just says it was created", async () => {
    const showToast = await saveOne({ tier: "free", monthly_invoice_count: 0, legacy_unlimited_invoices: false });
    expect(showToast).toHaveBeenCalledWith("Invoice created.", "success");
  });

  it("Pro and grandfathered accounts never see it", async () => {
    for (const profile of [{ tier: "pro", monthly_invoice_count: 2 }, { tier: "free", monthly_invoice_count: 2, legacy_unlimited_invoices: true }]) {
      const showToast = await saveOne(profile);
      expect(showToast).toHaveBeenCalledWith("Invoice created.", "success");
    }
  });
});
});
