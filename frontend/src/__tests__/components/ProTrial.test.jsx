/*
  ══════════════════════════════════════════════════════════════════════════════
  COMPONENT TEST: Pro trial and billing status
  File: components/ProTrial.test.jsx
  ══════════════════════════════════════════════════════════════════════════════

  WHY THIS MATTERS:
  ─────────────────
  Pro's first month is free now (a card trial at Stripe Checkout, 30 days,
  migration 026). The offer in Billing must say a card is required and how
  to avoid the charge, and open the plans and consent screen rather than
  start anything itself. Old no-card trials (024) still running must still
  show their days left, and an ended trial must be spelled out: migration
  018 warned that Pro access which silently expires reads as a bug.
  BillingModal must also show what each subscriber actually pays: yearly
  price for yearly plans, the Community price for the Community discount,
  and "before discount" when a promotion code is running.

  WHAT WE VERIFY:
  ───────────────
  1.  TrialOffer: card required and the cancel terms, calls onStartTrial
      with its source, shows the error next to the button if that fails
  2.  BillingModal (free): free-month offer when available, days left on an
      old trial, and a clear note once a trial has ended
  3.  BillingModal (paid): yearly, Community and promotion code price lines
  4.  api/trial.js: the "trial started" event, and the app no longer calls
      the retired start_pro_trial() anywhere
  ══════════════════════════════════════════════════════════════════════════════
*/

import { render, screen, fireEvent } from "@testing-library/react";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { vi, describe, it, expect, beforeEach } from "vitest";
import posthog from "posthog-js";
import TrialOffer from "../../features/billing/TrialOffer";
import BillingModal from "../../features/billing/BillingModal";
import { fetchSubscriptionStatus } from "../../api/billing";
import { trackTrialStarted } from "../../api/trial";

vi.mock("posthog-js", () => ({ default: { capture: vi.fn() } }));
vi.mock("../../api/billing", () => ({
  fetchSubscriptionStatus: vi.fn(() => Promise.resolve({ status: "active", current_period_end: "May 14, 2027", cancel_at_period_end: false })),
  cancelSubscription: vi.fn(),
  openBillingPortal: vi.fn(),
}));

function renderBilling(profile, extra = {}) {
  const props = { profile, onClose: vi.fn(), onUpgrade: vi.fn(), onStartTrial: vi.fn(() => Promise.resolve()), ...extra };
  render(<BillingModal {...props} />);
  return props;
}

describe("Billing", () => {

beforeEach(() => {
  posthog.capture.mockReset();
});

describe("TrialOffer: the first month free", () => {
  it("says a card is required and how to avoid the charge", () => {
    render(<TrialOffer source="plans_modal" onStartTrial={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Get your first month free" })).toBeInTheDocument();
    expect(screen.getByText(/Card required\./)).toHaveTextContent("Cancel in Billing before day 30 and you are not charged.");
    expect(screen.queryByText(/No card needed/)).not.toBeInTheDocument();
  });

  it("hands off with its source, and waits while that runs", async () => {
    const onStartTrial = vi.fn(() => Promise.resolve());
    render(<TrialOffer source="billing_modal" onStartTrial={onStartTrial} />);
    fireEvent.click(screen.getByRole("button", { name: "Get your first month free" }));
    expect(onStartTrial).toHaveBeenCalledWith("billing_modal");
    expect(screen.getByRole("button", { name: "Get your first month free" })).toBeDisabled();
    expect(await screen.findByRole("button", { name: "Get your first month free" })).toBeEnabled();
  });

  it("shows why it couldn't open the plans, and lets them try again", async () => {
    const onStartTrial = vi.fn(() => Promise.reject(new Error("Couldn't open the plans. Please try again.")));
    render(<TrialOffer source="plans_modal" onStartTrial={onStartTrial} />);
    fireEvent.click(screen.getByRole("button", { name: "Get your first month free" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't open the plans. Please try again.");
    expect(screen.getByRole("button", { name: "Get your first month free" })).toBeEnabled();
  });
});

describe("BillingModal: free trial status", () => {
  it("offers the free month to an eligible free account", () => {
    const props = renderBilling({ tier: "free", trial_available: true, trial_days_left: 0 });
    fireEvent.click(screen.getByRole("button", { name: "Get your first month free" }));
    expect(props.onStartTrial).toHaveBeenCalledWith("billing_modal");
  });

  it("offers it to grandfathered accounts too", () => {
    renderBilling({ tier: "free", legacy_unlimited_invoices: true, trial_available: true });
    expect(screen.getByRole("button", { name: "Get your first month free" })).toBeInTheDocument();
    expect(screen.getByText("UNLIMITED")).toBeInTheDocument();
  });

  it("shows days left while an old no-card trial runs, and no second offer", () => {
    renderBilling({ tier: "pro", stripe_tier: "free", trial_days_left: 9, trial_available: false });
    expect(screen.getByText("Pro trial: 9 days left.")).toBeInTheDocument();
    expect(screen.getByText(/nothing will be charged/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /first month free/i })).not.toBeInTheDocument();
  });

  it("says plainly that the trial ended and the invoices are still there", () => {
    renderBilling({ tier: "free", stripe_tier: "free", trial_days_left: 0, trial_available: false, pro_trial_ended: true });
    expect(screen.getByText(/Your free Pro trial has ended/)).toHaveTextContent(/all your invoices are still here/);
    expect(screen.queryByRole("button", { name: /first month free/i })).not.toBeInTheDocument();
  });
});

describe("BillingModal: the price line matches what is charged", () => {
  it("shows the yearly price to a yearly subscriber", async () => {
    vi.mocked(fetchSubscriptionStatus).mockResolvedValueOnce({ status: "active", current_period_end: "Dec 6, 2027", interval: "year" });
    renderBilling({ tier: "pro" });
    expect(await screen.findByText("Pro · CAD $49.99 / yr")).toBeInTheDocument();
  });

  // A Voice AI subscriber from before keeps their own price: Voice AI is no
  // longer sold, so it has no list price and the line uses Stripe's.
  it("shows the Community price to a Community discount subscriber", async () => {
    vi.mocked(fetchSubscriptionStatus).mockResolvedValueOnce({ status: "active", interval: "year", price_cents: 11500, price_currency: "cad", community_discount_group: "healthcare", has_discount: true });
    renderBilling({ tier: "voice" });
    expect(await screen.findByText("Voice AI · CAD $80.50 / yr (Community discount)")).toBeInTheDocument();
  });

  it("shows the price a subscriber is actually on, after a price change", async () => {
    vi.mocked(fetchSubscriptionStatus).mockResolvedValueOnce({ status: "active", interval: "month", price_cents: 900, price_currency: "cad" });
    renderBilling({ tier: "pro" });
    expect(await screen.findByText("Pro · CAD $9 / mo")).toBeInTheDocument();
  });

  it("works out the Community price from the actual price", async () => {
    vi.mocked(fetchSubscriptionStatus).mockResolvedValueOnce({ status: "active", interval: "month", price_cents: 900, price_currency: "cad", community_discount_group: "trades", has_discount: true });
    renderBilling({ tier: "pro" });
    expect(await screen.findByText("Pro · CAD $6.30 / mo (Community discount)")).toBeInTheDocument();
  });

  it("marks the regular price as before discount when a promotion code runs", async () => {
    vi.mocked(fetchSubscriptionStatus).mockResolvedValueOnce({ status: "active", interval: "month", has_discount: true });
    renderBilling({ tier: "pro" });
    expect(await screen.findByText("Pro · CAD $4.99 / mo before discount")).toBeInTheDocument();
  });
});

// The no-card trial used to start in the browser through start_pro_trial()
// (migration 024). Migration 026 takes EXECUTE on it away from app users,
// and the free month starts at Stripe Checkout instead, so the app must not
// call it anywhere. What api/trial.js keeps is the analytics event.
describe("api/trial: the free month starts at checkout", () => {
  it("records \"trial started\" with where it began", () => {
    trackTrialStarted("checkout");
    expect(posthog.capture).toHaveBeenCalledWith("trial started", { source: "checkout" });
  });

  it("never calls the retired start_pro_trial() from the app", () => {
    const SRC = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
    const files = [];
    const walk = (dir) => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) { if (name !== "__tests__") walk(p); }
        else if (/\.(js|jsx)$/.test(name)) files.push(p);
      }
    };
    walk(SRC);
    expect(files.length).toBeGreaterThan(20);
    // Calls only: comments may still mention the old function by name.
    for (const f of files) expect(readFileSync(f, "utf8"), f).not.toMatch(/rpc\(\s*["'\x60]start_pro_trial|startProTrial\(/);
  });

  it("never lets analytics block the trial", () => {
    posthog.capture.mockImplementationOnce(() => { throw new Error("analytics down"); });
    expect(() => trackTrialStarted("checkout")).not.toThrow();
  });
});

}); // Billing
