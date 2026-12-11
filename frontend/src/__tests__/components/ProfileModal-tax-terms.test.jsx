/*
  ProfileModal: GST/HST number and default payment terms (migration 029).
  Both print on every invoice PDF; the terms also set a new invoice's due
  date. Every account starts with no terms, so nothing changes until the
  person picks some.
*/
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { vi, describe, it, expect, beforeEach } from "vitest";
import ProfileModal from "../../features/profile/ProfileModal";
import { saveProfile } from "../../api/profile";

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

describe("Account", () => {
describe("ProfileModal: GST/HST number and payment terms", () => {
  beforeEach(() => {
    saveProfile.mockReset();
    saveProfile.mockResolvedValue({});
  });

  it("starts with no default terms and an empty number for a profile without them", () => {
    renderModal({ tier: "free" });
    expect(screen.getByLabelText("GST/HST number")).toHaveValue("");
    expect(screen.getByLabelText("Payment terms")).toHaveValue("");
    expect(screen.getByRole("option", { name: "No default" }).selected).toBe(true);
  });

  it("shows saved values, including due on receipt (0)", () => {
    renderModal({ tier: "free", tax_number: "123456789 RT0001", payment_terms_days: 0 });
    expect(screen.getByLabelText("GST/HST number")).toHaveValue("123456789 RT0001");
    expect(screen.getByLabelText("Payment terms")).toHaveValue("0");
  });

  it("saves the number and the terms as a number of days", async () => {
    renderModal({ tier: "free" });
    fireEvent.change(screen.getByLabelText("GST/HST number"), { target: { value: "123456789 RT0001" } });
    fireEvent.change(screen.getByLabelText("Payment terms"), { target: { value: "14" } });
    fireEvent.click(screen.getByRole("button", { name: "Save Profile" }));
    await waitFor(() => expect(saveProfile).toHaveBeenCalled());
    expect(saveProfile.mock.calls.at(-1)[0]).toMatchObject({ tax_number: "123456789 RT0001", payment_terms_days: 14 });
  });

  it("No default saves as null, which turns the terms off", async () => {
    renderModal({ tier: "free", payment_terms_days: 30 });
    fireEvent.change(screen.getByLabelText("Payment terms"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save Profile" }));
    await waitFor(() => expect(saveProfile).toHaveBeenCalled());
    expect(saveProfile.mock.calls.at(-1)[0].payment_terms_days).toBeNull();
  });

  it("offers the common presets", () => {
    renderModal({ tier: "free" });
    const options = [...screen.getByLabelText("Payment terms").querySelectorAll("option")].map((o) => o.textContent);
    expect(options).toEqual(["No default", "Due on receipt", "Net 7", "Net 14", "Net 15", "Net 30", "Net 45", "Net 60"]);
  });
});
});
