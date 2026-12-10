/*
  ══════════════════════════════════════════════════════════════════════════════
  COMPONENT TEST: PlansModal
  File: components/PlansModal.test.jsx
  ══════════════════════════════════════════════════════════════════════════════

  WHY THIS MATTERS:
  ─────────────────
  PlansModal is the main upgrade conversion surface. If the Pro card shows
  to pro users, or the wrong price displays, or a button is wired to the
  wrong handler, real upgrade revenue is affected. These tests lock the
  exact conditional rendering and callback wiring.

  WHAT WE VERIFY:
  ───────────────
  Two plans are sold now: Free and Pro. Voice AI is part of Pro, so there is
  no Voice AI card or button.

  1.  Free user sees the Free and Pro cards, and no Voice AI card
  2.  A paying user sees no buy button, and is pointed to Billing
  3.  Title is "Choose your plan" for everyone
  4.  CAD pricing shown whatever the invoice currency
  5.  Prices are $0 and $4.99
  6.  "Get Pro" button calls onSelectPro
  7.  With the first month free available, the button says so
  9.  Close button calls onClose
  10. Backdrop click calls onClose
  ══════════════════════════════════════════════════════════════════════════════
*/

import { render, screen, fireEvent } from "@testing-library/react";
import { vi, describe, it, expect } from "vitest";
import PlansModal from "../../features/billing/PlansModal";

describe("Billing", () => {

// BorderGlow uses canvas/WebGL: stub it out so jsdom doesn't crash
vi.mock("../../layout/BorderGlow", () => ({
  default: ({ children }) => <div data-testid="border-glow">{children}</div>,
}));

const baseProps = {
  darkMode: false,
  currency: "CAD",
  onClose: vi.fn(),
  onSelectPro: vi.fn(),
  onSelectVoice: vi.fn(),
};

function renderModal(profileTier = "free", currencyOverride = "CAD") {
  const props = {
    ...baseProps,
    onClose: vi.fn(),
    onSelectPro: vi.fn(),
    onSelectVoice: vi.fn(),
    profile: { tier: profileTier },
    currency: currencyOverride,
  };
  render(<PlansModal {...props} />);
  return props;
}

describe("PlansModal: free user view", () => {
  it("shows the Free and Pro cards, and no Voice AI card", () => {
    renderModal("free");
    expect(screen.getByText("Free")).toBeInTheDocument();
    expect(screen.getByText("Pro")).toBeInTheDocument();
    expect(screen.queryByText("Voice AI")).not.toBeInTheDocument();
  });

  it("title is 'Choose your plan'", () => {
    renderModal("free");
    expect(screen.getByText("Choose your plan")).toBeInTheDocument();
  });

  it("shows Get Pro button", () => {
    renderModal("free");
    expect(screen.getByRole("button", { name: /get pro/i })).toBeInTheDocument();
  });

  it("sells Pro without AI: AI fill-in is a closed test, not part of Pro", () => {
    renderModal("free");
    expect(screen.queryByRole("button", { name: /voice ai/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/AI fills in the invoice/)).not.toBeInTheDocument();
    expect(screen.getByText(/Unlimited invoices and quotes/)).toBeInTheDocument();
  });
});

describe("PlansModal: pro user view", () => {
  it("hides the Pro card for pro users", () => {
    renderModal("pro");
    expect(screen.queryByRole("button", { name: /get pro/i })).not.toBeInTheDocument();
  });

  it("points a paying user to Billing instead of selling them anything", () => {
    renderModal("pro");
    expect(screen.getByText(/Manage your plan in Billing/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /first month free/i })).not.toBeInTheDocument();
  });

  it("treats a Voice AI subscriber as paying too", () => {
    renderModal("voice");
    expect(screen.queryByRole("button", { name: /get pro/i })).not.toBeInTheDocument();
    expect(screen.getByText("Choose your plan")).toBeInTheDocument();
  });

  it("gives a paying user a Done button, not just the X", () => {
    const props = renderModal("voice");
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it("shows no Done button to someone who can still buy Pro", () => {
    renderModal("free");
    expect(screen.queryByRole("button", { name: "Done" })).not.toBeInTheDocument();
  });
});

describe("PlansModal: pricing", () => {
  /*
    Subscriptions are billed in CAD by Stripe regardless of the user's
    invoice-currency preference, so the modal now always shows the CAD
    price with a "Billed in CAD" footnote. The old behaviour displayed
    misleading labels like "INR $9" when an India user opened the modal.
  */
  it("always shows CAD billing note regardless of selected invoice currency", () => {
    renderModal("free", "INR");
    expect(screen.getAllByText(/Billed in CAD/i).length).toBeGreaterThan(0);
    expect(screen.queryByText(/INR \$/)).toBeNull();
  });

  it("displays the Free and Pro prices as plain dollar amounts", () => {
    renderModal("free", "CAD");
    expect(screen.getByText(/^\$0$/)).toBeInTheDocument();
    expect(screen.getByText(/^\$4\.99$/)).toBeInTheDocument();
  });
});

describe("PlansModal: callbacks", () => {
  it("Get Pro button calls onSelectPro", () => {
    const { onSelectPro } = renderModal("free");
    fireEvent.click(screen.getByRole("button", { name: /get pro/i }));
    expect(onSelectPro).toHaveBeenCalledTimes(1);
  });

  it("with the first month free available, the Pro button says so and still calls onSelectPro", () => {
    const onSelectPro = vi.fn();
    render(<PlansModal {...baseProps} onSelectPro={onSelectPro} profile={{ tier: "free", trial_available: true }} />);
    fireEvent.click(screen.getByRole("button", { name: "Get your first month free" }));
    expect(onSelectPro).toHaveBeenCalledWith("month", null, "CAD");
  });

  it("close button calls onClose", () => {
    const { onClose } = renderModal("free");
    fireEvent.click(screen.getByRole("button", { name: /^close$/i }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("backdrop click calls onClose", () => {
    const { onClose } = renderModal("free");
    const backdrop = document.querySelector(".modal-backdrop");
    fireEvent.click(backdrop, { target: backdrop });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});


}); // Billing