/*
  ══════════════════════════════════════════════════════════════════════════════
  COMPONENT TEST: ProfileModal automatic reminders switch
  File: components/ProfileModal-auto-reminders.test.jsx
  ══════════════════════════════════════════════════════════════════════════════

  WHY THIS MATTERS:
  ─────────────────
  Turning this on lets InvoicePrepper email the user's clients on their
  behalf. The user has to see exactly what it does before switching it on,
  the switch has to save the one field it controls and nothing else, and it
  must never show "on" when the save failed. Free users see it locked with a
  "Pro" label (billing/ProLock.jsx) and clicking it opens the plans.

  WHAT WE VERIFY:
  ───────────────
  1. Pro users get a labelled checkbox that reflects auto_reminders_enabled
  2. The schedule text matches the server's schedule constants
  3. Toggling saves only { auto_reminders_enabled } through saveProfile
  4. A failed save flips the switch back and says so
  5. Voice users get the switch too
  6. Free users get no checkbox, a locked button with a Pro label, and
     clicking it asks to upgrade with source "reminders_toggle" without saving
  ══════════════════════════════════════════════════════════════════════════════
*/

import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { vi, describe, it, expect, beforeEach } from "vitest";
import ProfileModal from "../../features/profile/ProfileModal";
import { saveProfile } from "../../api/profile";
import {
  FIRST_REMINDER_AFTER_DAYS,
  MAX_AUTO_REMINDERS,
} from "../../../../supabase/functions/_shared/reminders.ts";

vi.mock("../../api/profile", () => ({ saveProfile: vi.fn() }));
vi.mock("../../api/referrals", () => ({
  fetchReferralInfo: vi.fn(() => Promise.resolve({ error: "not needed here" })),
  trackReferralCopied: vi.fn(),
  trackReferralGrantSeen: vi.fn(),
}));
vi.mock("../../api/uploadLogo", () => ({ uploadLogo: vi.fn() }));
vi.mock("../../api/account", () => ({ deleteAccount: vi.fn() }));
vi.mock("../../lib/supabase", () => ({
  supabase: { auth: { resetPasswordForEmail: vi.fn(), signOut: vi.fn() } },
}));
vi.mock("../../features/consent/consentStore", () => ({ openCookieSettings: vi.fn() }));

const SWITCH_LABEL = /Email clients a reminder when an invoice is overdue/;

function renderModal(profile, overrides = {}) {
  const props = {
    profile,
    userEmail: "owner@example.com",
    onSave: vi.fn(),
    onClose: vi.fn(),
    onUpgradeClick: vi.fn(),
    onExport: vi.fn(),
    ...overrides,
  };
  render(<ProfileModal {...props} />);
  return props;
}

describe("Dashboard", () => {

beforeEach(() => {
  saveProfile.mockReset();
  saveProfile.mockResolvedValue({ ok: true });
});

describe("ProfileModal: automatic reminders for Pro users", () => {
  it("shows the section with a labelled switch, off by default", () => {
    renderModal({ tier: "pro" });
    expect(screen.getByText("Automatic reminders")).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: SWITCH_LABEL })).not.toBeChecked();
  });

  it("reflects a saved setting", () => {
    renderModal({ tier: "pro", auto_reminders_enabled: true });
    expect(screen.getByRole("checkbox", { name: SWITCH_LABEL })).toBeChecked();
  });

  it("explains the schedule with the same numbers the server uses", () => {
    renderModal({ tier: "pro" });
    const text = screen.getByRole("checkbox", { name: SWITCH_LABEL }).closest("label").textContent;
    expect(text).toContain(`${FIRST_REMINDER_AFTER_DAYS} days after the due date`);
    expect(text).toContain("once a week");
    expect(text).toContain(`up to ${MAX_AUTO_REMINDERS} reminders`);
    expect(text).toContain("Only for invoices you emailed from InvoicePrepper");
    expect(text).not.toContain("\u2014");
  });

  it("saves only auto_reminders_enabled when switched on", async () => {
    const props = renderModal({ tier: "pro", business_name: "Acme" });
    fireEvent.click(screen.getByRole("checkbox", { name: SWITCH_LABEL }));
    await waitFor(() => expect(saveProfile).toHaveBeenCalledWith({ auto_reminders_enabled: true }));
    expect(props.onSave).toHaveBeenCalledWith({ tier: "pro", business_name: "Acme", auto_reminders_enabled: true });
  });

  it("saves false when switched off", async () => {
    renderModal({ tier: "pro", auto_reminders_enabled: true });
    fireEvent.click(screen.getByRole("checkbox", { name: SWITCH_LABEL }));
    await waitFor(() => expect(saveProfile).toHaveBeenCalledWith({ auto_reminders_enabled: false }));
  });

  it("flips back and says so when the server refuses the change", async () => {
    saveProfile.mockResolvedValue({ error: "column does not exist" });
    const props = renderModal({ tier: "pro" });
    fireEvent.click(screen.getByRole("checkbox", { name: SWITCH_LABEL }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't save that change");
    expect(props.onSave).toHaveBeenLastCalledWith({ tier: "pro", auto_reminders_enabled: false });
  });

  it("flips back when the request itself fails", async () => {
    saveProfile.mockRejectedValue(new Error("offline"));
    const props = renderModal({ tier: "pro" });
    fireEvent.click(screen.getByRole("checkbox", { name: SWITCH_LABEL }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(props.onSave).toHaveBeenLastCalledWith({ tier: "pro", auto_reminders_enabled: false });
  });

  it("is available on the Voice AI plan too", () => {
    renderModal({ tier: "voice" });
    expect(screen.getByRole("checkbox", { name: SWITCH_LABEL })).toBeInTheDocument();
  });
});

describe("ProfileModal: automatic reminders for free users", () => {
  it("shows the feature locked with a Pro label instead of a switch", () => {
    renderModal({ tier: "free" });
    expect(screen.queryByRole("checkbox", { name: SWITCH_LABEL })).toBeNull();
    const locked = screen.getByRole("button", { name: SWITCH_LABEL });
    expect(locked).toHaveAccessibleName(/Pro feature/);
  });

  it("asks to upgrade from this control and saves nothing", () => {
    const props = renderModal({ tier: "free" });
    fireEvent.click(screen.getByRole("button", { name: SWITCH_LABEL }));
    expect(props.onUpgradeClick).toHaveBeenCalledWith("reminders_toggle");
    expect(saveProfile).not.toHaveBeenCalled();
  });

  it("treats a missing profile as free", () => {
    renderModal(null);
    expect(screen.getByRole("button", { name: SWITCH_LABEL })).toBeInTheDocument();
  });
});

}); // Dashboard
