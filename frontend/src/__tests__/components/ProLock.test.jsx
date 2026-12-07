/*
  ══════════════════════════════════════════════════════════════════════════════
  COMPONENT TEST: Locked Pro features (ProLock)
  File: components/ProLock.test.jsx
  ══════════════════════════════════════════════════════════════════════════════

  WHY THIS MATTERS:
  ─────────────────
  Free users used to never see Send by email, logo upload or colour themes,
  so they had no idea Pro offered them. Now those controls stay on screen
  with a small lock and a "Pro" label, and clicking one opens the plans
  (App's promptUpgrade fires "upgrade prompt shown" with the control's own
  source). A locked control must never do the real thing: the send form must
  not open, no file picker, no palette change. The server is still the real
  gate (send-invoice-pro-gate.test.js); this suite covers what the user sees.

  WHAT WE VERIFY:
  ───────────────
  1.  hasProAccess: pro and voice (including the trial overlay) only
  2.  ProLockedButton shows its label plus the Pro badge, announces
      ", Pro feature", and reports its source on click
  3.  InvoiceDetail: free users see Send locked; clicking asks to upgrade
      with "send_invoice_locked" and never opens the send form
  4.  ReceiptForm: "+ Add your logo" is locked with "logo_gate_form"
  5.  ProfileModal: logo upload is locked with "logo_gate_profile"
  6.  AppTopbar: colour themes locked with "themes_locked" for free users,
      the real picker for Pro, and the "Pro trial: N days left" badge
  ══════════════════════════════════════════════════════════════════════════════
*/

import { render, screen, fireEvent } from "@testing-library/react";
import { vi, describe, it, expect } from "vitest";
import { ProLockedButton } from "../../features/billing/ProLock";
import { hasProAccess } from "../../features/billing/proAccess";
import InvoiceDetail from "../../features/invoices/InvoiceDetail";
import ReceiptForm from "../../features/invoices/ReceiptForm";
import ProfileModal from "../../features/profile/ProfileModal";
import AppTopbar from "../../layout/AppTopbar";

const setSendInvoiceTarget = vi.fn();

vi.mock("posthog-js", () => ({ default: { capture: vi.fn() } }));
vi.mock("../../features/invoices/ReceiptPDF", () => ({
  downloadReceiptPDF: vi.fn(),
  shareReceiptPDF: vi.fn(),
  getPDFBlobUrl: vi.fn(() => Promise.resolve("blob:test")),
}));
vi.mock("../../features/invoices/useSendInvoice", () => ({
  useSendInvoice: () => ({
    sendInvoiceTarget: null,
    setSendInvoiceTarget,
    sendInvoiceEmail: "",
    setSendInvoiceEmail: vi.fn(),
    sendingInvoice: false,
    sendInvoiceConfirming: false,
    setSendInvoiceConfirming: vi.fn(),
    handleSendInvoice: vi.fn(),
  }),
}));
vi.mock("../../api/profile", () => ({ saveProfile: vi.fn() }));
vi.mock("../../api/uploadLogo", () => ({ uploadLogo: vi.fn() }));
vi.mock("../../api/aiParse", () => ({
  AI_TEXT_MAX: 1000, parseText: vi.fn(), parseAudio: vi.fn(), mapParsedToForm: vi.fn() }));
vi.mock("../../api/referrals", () => ({
  fetchReferralInfo: vi.fn(() => Promise.resolve({ error: "not needed here" })),
  trackReferralCopied: vi.fn(),
  trackReferralGrantSeen: vi.fn(),
}));
vi.mock("../../api/account", () => ({ deleteAccount: vi.fn() }));
vi.mock("../../lib/supabase", () => ({
  supabase: { auth: { resetPasswordForEmail: vi.fn(), signOut: vi.fn() } },
}));
vi.mock("../../features/consent/consentStore", () => ({ openCookieSettings: vi.fn() }));
vi.mock("../../features/notifications/NotificationsBell", () => ({ default: () => null }));

const INVOICE = {
  id: "1", receipt_number: "INV-000001", vendor_name: "My Biz", customer_name: "Alice",
  date: "2026-04-14", status: "draft", subtotal: 100, tax: 13, total: 113, notes: "",
  line_items: [{ id: "li1", description: "Drywall repair", quantity: 1, unit_price: 100, total: 100 }],
};

function renderDetail(tier) {
  const onUpgradeClick = vi.fn();
  render(
    <InvoiceDetail
      selectedReceipt={INVOICE} profile={{ tier }}
      setSelected={vi.fn()} openEditReceipt={vi.fn()} handleDelete={vi.fn()}
      handleStatusChange={vi.fn()} setPdfPreviewUrl={vi.fn()} showToast={vi.fn()}
      onUpgradeClick={onUpgradeClick}
    />
  );
  return onUpgradeClick;
}

function renderTopbar(profile) {
  const props = {
    darkMode: false, setDarkMode: vi.fn(),
    profile, profileLoading: false,
    userEmail: "owner@example.com", avatarUrl: null, receipts: [],
    currentPalette: null, paletteExpanded: false, setPaletteExpanded: vi.fn(), setPalette: vi.fn(),
    setShowPlansModal: vi.fn(), setShowProfileModal: vi.fn(), setShowReferralModal: vi.fn(),
    onUpgradeClick: vi.fn(),
  };
  render(<AppTopbar {...props} />);
  return props;
}

describe("Billing", () => {

describe("ProLock: the lock pattern", () => {
  it("hasProAccess is true for pro and voice only", () => {
    expect(hasProAccess({ tier: "pro" })).toBe(true);
    expect(hasProAccess({ tier: "voice" })).toBe(true);
    expect(hasProAccess({ tier: "free" })).toBe(false);
    expect(hasProAccess({})).toBe(false);
    expect(hasProAccess(null)).toBe(false);
  });

  it("shows the label with a lock and a Pro badge, and says so to screen readers", () => {
    render(<ProLockedButton source="test_control" onUpgrade={vi.fn()}>Automatic reminders</ProLockedButton>);
    const btn = screen.getByRole("button", { name: "Automatic reminders, Pro feature" });
    expect(btn).toHaveTextContent(/Pro/);
    expect(btn).toHaveAttribute("aria-haspopup", "dialog");
    expect(btn.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  });

  it("reports its own source when clicked", () => {
    const onUpgrade = vi.fn();
    render(<ProLockedButton source="test_control" onUpgrade={onUpgrade}>Automatic reminders</ProLockedButton>);
    fireEvent.click(screen.getByRole("button", { name: /automatic reminders/i }));
    expect(onUpgrade).toHaveBeenCalledWith("test_control");
  });

  it("keeps the caller's click handler from replacing the upgrade prompt", () => {
    const onUpgrade = vi.fn();
    const sneaky = vi.fn();
    render(<ProLockedButton source="test_control" onUpgrade={onUpgrade} onClick={sneaky}>Send</ProLockedButton>);
    fireEvent.click(screen.getByRole("button", { name: /send/i }));
    expect(onUpgrade).toHaveBeenCalledWith("test_control");
    expect(sneaky).not.toHaveBeenCalled();
  });
});

describe("InvoiceDetail: Send to Client for free users", () => {
  it("is visible but locked, and only asks to upgrade", () => {
    setSendInvoiceTarget.mockClear();
    const onUpgradeClick = renderDetail("free");
    fireEvent.click(screen.getByRole("button", { name: /send to client, pro feature/i }));
    expect(onUpgradeClick).toHaveBeenCalledWith("send_invoice_locked");
    expect(setSendInvoiceTarget).not.toHaveBeenCalled();
  });

  it("opens the real send form for Pro, with no lock and no upgrade prompt", () => {
    setSendInvoiceTarget.mockClear();
    const onUpgradeClick = renderDetail("pro");
    fireEvent.click(screen.getByRole("button", { name: "Send to Client" }));
    expect(setSendInvoiceTarget).toHaveBeenCalledWith(INVOICE);
    expect(onUpgradeClick).not.toHaveBeenCalled();
  });
});

describe("ReceiptForm: logo for free users", () => {
  it("shows + Add your logo locked, asking to upgrade from the form", () => {
    const onUpgradeClick = vi.fn();
    render(
      <ReceiptForm
        onSubmit={vi.fn()} onClose={vi.fn()} initialData={null}
        profile={{ tier: "free", business_name: "" }} userEmail="owner@example.com"
        onLogoUpdate={vi.fn()} onUpgradeClick={onUpgradeClick}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: /add your logo, pro feature/i }));
    expect(onUpgradeClick).toHaveBeenCalledWith("logo_gate_form");
  });
});

describe("ProfileModal: logo for free users", () => {
  function renderProfile(tier) {
    const onUpgradeClick = vi.fn();
    render(
      <ProfileModal
        profile={{ tier }} userEmail="owner@example.com"
        onSave={vi.fn()} onClose={vi.fn()} onUpgradeClick={onUpgradeClick} onExport={vi.fn()}
      />
    );
    return onUpgradeClick;
  }

  it("shows the upload control locked, asking to upgrade from the profile", () => {
    const onUpgradeClick = renderProfile("free");
    fireEvent.click(screen.getByRole("button", { name: /upload logo, pro feature/i }));
    expect(onUpgradeClick).toHaveBeenCalledWith("logo_gate_profile");
  });

  it("shows the real upload button for Pro", () => {
    renderProfile("pro");
    expect(screen.queryByRole("button", { name: /upload logo, pro feature/i })).not.toBeInTheDocument();
  });
});

describe("AppTopbar: colour themes and trial badge", () => {
  it("shows colour themes locked to free users", () => {
    const props = renderTopbar({ tier: "free" });
    fireEvent.click(screen.getByRole("button", { name: /color themes, pro feature/i }));
    expect(props.onUpgradeClick).toHaveBeenCalledWith("themes_locked");
    expect(props.setPalette).not.toHaveBeenCalled();
  });

  it("shows the real palette picker to Pro users, unlocked", () => {
    renderTopbar({ tier: "pro" });
    expect(screen.getByRole("group", { name: /color palette/i })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /pro feature/i })).not.toBeInTheDocument();
  });

  it("shows days left on a running trial, and opens the plans from it", () => {
    const props = renderTopbar({ tier: "pro", stripe_tier: "free", trial_days_left: 9 });
    fireEvent.click(screen.getByRole("button", { name: "Pro trial: 9 days left" }));
    expect(props.onUpgradeClick).toHaveBeenCalledWith("trial_badge");
  });

  it("says 1 day, not 1 days", () => {
    renderTopbar({ tier: "pro", stripe_tier: "free", trial_days_left: 1 });
    expect(screen.getByRole("button", { name: "Pro trial: 1 day left" })).toBeInTheDocument();
  });

  it("shows no trial badge without a running trial", () => {
    renderTopbar({ tier: "free", trial_days_left: 0 });
    expect(screen.queryByRole("button", { name: /pro trial/i })).not.toBeInTheDocument();
  });
});

}); // Billing
