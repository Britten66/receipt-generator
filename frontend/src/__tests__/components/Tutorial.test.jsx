/*
  ══════════════════════════════════════════════════════════════════════════════
  COMPONENT TEST: Tutorial (first-run tour)
  File: components/Tutorial.test.jsx
  ══════════════════════════════════════════════════════════════════════════════

  WHY THIS MATTERS:
  ─────────────────
  The tutorial is the first thing every new user sees, and it replaced the
  old WelcomeModal. If a dismiss path breaks, new users get stuck behind it.
  If an action button stops closing the tour before opening its screen, two
  dialogs fight over focus. If the emailing step guesses the plan wrong, a
  paying customer is told to upgrade, or a free user is promised something
  they do not have.

  WHAT WE VERIFY:
  ───────────────
  1.  It is a labelled dialog with the first step, the buddy
      (decorative), and the support email
  2.  Next and Back move between the 4 steps; Back is hidden on step 1
  3.  Each step change is announced through a polite live region
  4.  Focus lands on Next when Back disappears
  5.  The last step swaps Next for Done, hides Skip, and Done closes
  6.  Skip, the close button, Escape and the backdrop all close it once
  7.  Action buttons close the tour first, then call their callback
  8.  The emailing step words itself for paid, trial, grant and free users,
      and copes with profiles that have no trial fields yet
  9.  Help's "Show the tutorial again" reopens it at step 1
  10. axe-core finds no WCAG A/AA violations on any step
  ══════════════════════════════════════════════════════════════════════════════
*/

import { render, screen, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi, describe, it, expect } from "vitest";
import axe from "axe-core";
import { useState } from "react";
import Tutorial from "../../features/onboarding/Tutorial";
import HelpModal from "../../features/profile/HelpModal";
import { trialDaysLeft, TRIAL_DAYS } from "../../features/onboarding/emailAccess";

vi.mock("../../features/consent/consentStore", () => ({ openCookieSettings: vi.fn() }));

describe("Dashboard", () => {

const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (n) => new Date(Date.now() - n * DAY).toISOString();

function renderTutorial(overrides = {}) {
  const props = {
    onClose: vi.fn(),
    profile: { tier: "free", stripe_tier: "free" },
    onOpenProfile: vi.fn(),
    onNewInvoice: vi.fn(),
    onSeePlans: vi.fn(),
    ...overrides,
  };
  render(<Tutorial {...props} />);
  return props;
}

const next = () => screen.getByRole("button", { name: /^next$/i });
const heading = () => screen.getByRole("heading", { level: 2 });

async function goToStep(user, n) {
  for (let i = 1; i < n; i++) await user.click(next());
}

describe("Tutorial: content", () => {
  it("is a modal dialog named Welcome to InvoicePrepper", () => {
    renderTutorial();
    const dialog = screen.getByRole("dialog", { name: /welcome to invoiceprepper/i });
    expect(dialog).toHaveAttribute("aria-modal", "true");
  });

  it("starts on the business details step", () => {
    renderTutorial();
    expect(heading()).toHaveTextContent("Add your business details");
    expect(screen.getByText("Step 1 of 4")).toBeInTheDocument();
  });

  it("describes the dialog with the current step so it is read on open", () => {
    renderTutorial();
    expect(screen.getByRole("dialog")).toHaveAccessibleDescription(/add your business details/i);
  });

  it("shows the winking buddy on step 1, hidden from screen readers", () => {
    renderTutorial();
    const visible = Array.from(document.querySelectorAll(".tutorial-avatar img")).filter((img) => !img.hidden);
    expect(visible).toHaveLength(1);
    expect(visible[0]).toHaveAttribute("src", "/brand/guide-buddy-wink.svg");
    expect(visible[0]).toHaveAttribute("alt", "");
    expect(visible[0].closest("[aria-hidden='true']")).not.toBeNull();
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("keeps the support email link", () => {
    renderTutorial();
    expect(screen.getByRole("link", { name: /support@invoiceprepper\.com/i }))
      .toHaveAttribute("href", "mailto:support@invoiceprepper.com");
  });

  it("has no axe-core WCAG A/AA violations on any step", async () => {
    const user = userEvent.setup();
    renderTutorial();
    for (let i = 0; i < 4; i++) {
      const results = await axe.run(document.body, {
        runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] },
        rules: {
          "color-contrast": { enabled: false }, // jsdom cannot compute colours
          region: { enabled: false },           // rendered without the app shell
        },
      });
      expect(results.violations.map((v) => `step ${i + 1}: ${v.id}`)).toEqual([]);
      if (i < 3) await user.click(next());
    }
  });
});

describe("Tutorial: step navigation", () => {
  it("Back is hidden on the first step", () => {
    renderTutorial();
    expect(screen.queryByRole("button", { name: /^back$/i })).toBeNull();
  });

  it("Next walks through all four steps in order", async () => {
    const user = userEvent.setup();
    renderTutorial();
    const titles = [heading().textContent];
    for (let i = 0; i < 3; i++) {
      await user.click(next());
      titles.push(heading().textContent);
    }
    expect(titles).toEqual([
      "Add your business details",
      "Create your first invoice",
      "Email it straight to your client",
      "Turn on automatic reminders",
    ]);
  });

  it("Back returns to the previous step", async () => {
    const user = userEvent.setup();
    renderTutorial();
    await goToStep(user, 3);
    await user.click(screen.getByRole("button", { name: /^back$/i }));
    expect(heading()).toHaveTextContent("Create your first invoice");
    expect(screen.getByText("Step 2 of 4")).toBeInTheDocument();
  });

  it("switches to the smiling buddy after step 1", async () => {
    const user = userEvent.setup();
    renderTutorial();
    await user.click(next());
    const visible = Array.from(document.querySelectorAll(".tutorial-avatar img")).filter((img) => !img.hidden);
    expect(visible).toHaveLength(1);
    expect(visible[0]).toHaveAttribute("src", "/brand/guide-buddy.svg");
  });

  it("announces each step change in a polite live region", async () => {
    const user = userEvent.setup();
    renderTutorial();
    const live = document.querySelector("[aria-live='polite']");
    expect(live).toHaveTextContent("");
    await user.click(next());
    expect(live).toHaveTextContent("Step 2 of 4: Create your first invoice");
    await user.click(screen.getByRole("button", { name: /^back$/i }));
    expect(live).toHaveTextContent("Step 1 of 4: Add your business details");
  });

  it("moves focus to Next when Back disappears on step 1", async () => {
    const user = userEvent.setup();
    renderTutorial();
    await user.click(next());
    await user.click(screen.getByRole("button", { name: /^back$/i }));
    expect(document.activeElement).toBe(next());
  });

  it("does not call onClose while moving between steps", async () => {
    const user = userEvent.setup();
    const { onClose } = renderTutorial();
    await goToStep(user, 4);
    await user.click(screen.getByRole("button", { name: /^back$/i }));
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("Tutorial: final step", () => {
  it("replaces Next with Done and hides Skip", async () => {
    const user = userEvent.setup();
    renderTutorial();
    await goToStep(user, 4);
    expect(screen.getByText("Step 4 of 4")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^next$/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /^skip$/i })).toBeNull();
    expect(screen.getByRole("button", { name: /^done$/i })).toBeInTheDocument();
  });

  it("Done calls onClose once", async () => {
    const user = userEvent.setup();
    const { onClose } = renderTutorial();
    await goToStep(user, 4);
    await user.click(screen.getByRole("button", { name: /^done$/i }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("labels reminders as Pro for free users", async () => {
    const user = userEvent.setup();
    renderTutorial();
    await goToStep(user, 4);
    expect(screen.getByText(/with pro, we can email your clients a reminder when an invoice is past due/i)).toBeInTheDocument();
  });
});

describe("Tutorial: dismiss paths", () => {
  it("Skip calls onClose once and opens nothing else", () => {
    const props = renderTutorial();
    fireEvent.click(screen.getByRole("button", { name: /^skip$/i }));
    expect(props.onClose).toHaveBeenCalledTimes(1);
    expect(props.onOpenProfile).not.toHaveBeenCalled();
    expect(props.onNewInvoice).not.toHaveBeenCalled();
  });

  it("Skip works from a middle step too", async () => {
    const user = userEvent.setup();
    const { onClose } = renderTutorial();
    await goToStep(user, 2);
    await user.click(screen.getByRole("button", { name: /^skip$/i }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("close button calls onClose", () => {
    const { onClose } = renderTutorial();
    fireEvent.click(screen.getByRole("button", { name: /^close$/i }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("Escape calls onClose", async () => {
    const user = userEvent.setup();
    const { onClose } = renderTutorial();
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("backdrop click calls onClose, a click inside does not", () => {
    const { onClose } = renderTutorial();
    fireEvent.click(heading());
    expect(onClose).not.toHaveBeenCalled();
    const backdrop = document.querySelector(".modal-backdrop");
    fireEvent.click(backdrop, { target: backdrop });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("Tutorial: action callbacks", () => {
  it("step 1 closes the tour, then opens the profile", async () => {
    const user = userEvent.setup();
    const { onClose, onOpenProfile } = renderTutorial();
    await user.click(screen.getByRole("button", { name: /open my profile/i }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onOpenProfile).toHaveBeenCalledTimes(1);
    expect(onClose.mock.invocationCallOrder[0]).toBeLessThan(onOpenProfile.mock.invocationCallOrder[0]);
  });

  it("step 2 closes the tour, then opens the new invoice form", async () => {
    const user = userEvent.setup();
    const { onClose, onNewInvoice, onOpenProfile } = renderTutorial();
    await goToStep(user, 2);
    await user.click(screen.getByRole("button", { name: /start an invoice/i }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onNewInvoice).toHaveBeenCalledTimes(1);
    expect(onOpenProfile).not.toHaveBeenCalled();
    expect(onClose.mock.invocationCallOrder[0]).toBeLessThan(onNewInvoice.mock.invocationCallOrder[0]);
  });

  it("step 3 offers plans to a free user", async () => {
    const user = userEvent.setup();
    const { onClose, onSeePlans } = renderTutorial();
    await goToStep(user, 3);
    await user.click(screen.getByRole("button", { name: /see pro plans/i }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSeePlans).toHaveBeenCalledTimes(1);
  });

  it("step 4 closes the tour, then opens the profile for reminders", async () => {
    const user = userEvent.setup();
    const { onClose, onOpenProfile } = renderTutorial();
    await goToStep(user, 4);
    await user.click(screen.getByRole("button", { name: /set up reminders/i }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onOpenProfile).toHaveBeenCalledTimes(1);
  });

  it("hides an action button when its callback is not wired", async () => {
    const user = userEvent.setup();
    renderTutorial({ onOpenProfile: undefined, onSeePlans: undefined });
    expect(screen.queryByRole("button", { name: /open my profile/i })).toBeNull();
    await goToStep(user, 3);
    expect(screen.queryByRole("button", { name: /see pro plans/i })).toBeNull();
  });
});

describe("Tutorial: email step wording", () => {
  async function emailText(profile) {
    const user = userEvent.setup();
    renderTutorial({ profile });
    await goToStep(user, 3);
    expect(heading()).toHaveTextContent("Email it straight to your client");
    return document.querySelector(".tutorial-text").textContent;
  }

  it("free user: Pro feature with the first month free", async () => {
    const text = await emailText({ tier: "free", stripe_tier: "free" });
    expect(text).toMatch(/pro feature/i);
    expect(text).toMatch(/your first month of pro is free/i);
  });

  it("paying Pro user: included, no upgrade button", async () => {
    const text = await emailText({ tier: "pro", stripe_tier: "pro" });
    expect(text).toMatch(/included with your plan/i);
    expect(screen.queryByRole("button", { name: /see pro plans/i })).toBeNull();
  });

  it("Voice AI user: included", async () => {
    const text = await emailText({ tier: "voice", stripe_tier: "voice" });
    expect(text).toMatch(/included with your plan/i);
  });

  it("active trial: included, with days left from pro_trial_started_at", async () => {
    const text = await emailText({ tier: "pro", stripe_tier: "free", pro_trial_started_at: daysAgo(3.5) });
    expect(text).toMatch(/included in your free pro trial \(11 days left\)/i);
  });

  it("active trial: prefers a days-left count from the server", async () => {
    const text = await emailText({ tier: "pro", stripe_tier: "free", pro_trial_started_at: daysAgo(1), trial_days_left: 1 });
    expect(text).toMatch(/\(1 day left\)/i);
  });

  it("expired trial: Pro feature, no second trial offered", async () => {
    const text = await emailText({ tier: "free", stripe_tier: "free", pro_trial_started_at: daysAgo(30) });
    expect(text).toMatch(/pro feature/i);
    expect(text).not.toMatch(/first month/i);
  });

  // The profile function sends trial_days_left as a whole number, 0 when no
  // trial is running, so 0 alone can't mean "trial used". trial_available decides.
  it("server profile, trial never started (trial_days_left 0): still offers the trial", async () => {
    const text = await emailText({ tier: "free", stripe_tier: "free", pro_trial_started_at: null, trial_days_left: 0, trial_available: true });
    expect(text).toMatch(/your first month of pro is free/i);
  });

  it("server profile, trial used up (trial_days_left 0): no second trial offered", async () => {
    const text = await emailText({ tier: "free", stripe_tier: "free", pro_trial_started_at: daysAgo(20), trial_days_left: 0, trial_available: false });
    expect(text).toMatch(/pro feature/i);
    expect(text).not.toMatch(/first month/i);
  });

  it("referral grant: included", async () => {
    const until = new Date(Date.now() + 10 * DAY).toISOString();
    const text = await emailText({ tier: "pro", stripe_tier: "free", pro_grant_until: until });
    expect(text).toMatch(/included with your free pro time/i);
  });

  it("older profile with only tier: pro still counts as included", async () => {
    const text = await emailText({ tier: "pro" });
    expect(text).toMatch(/included with your plan/i);
  });

  it("no profile at all: falls back to the free wording", async () => {
    const text = await emailText(null);
    expect(text).toMatch(/your first month of pro is free/i);
  });

  it("trialDaysLeft ignores bad dates and never goes below zero", () => {
    expect(trialDaysLeft({})).toBeNull();
    expect(trialDaysLeft({ pro_trial_started_at: "not a date" })).toBeNull();
    expect(trialDaysLeft({ pro_trial_started_at: daysAgo(TRIAL_DAYS + 5) })).toBe(0);
    expect(trialDaysLeft({ trial_days_left: -2 })).toBe(0);
  });
});

describe("Tutorial: show again from Help", () => {
  // A small stand-in for App: Help is open, and its new link reopens the
  // tour through the same flag App uses for the first-run tour.
  function Harness() {
    const [showHelp, setShowHelp] = useState(true);
    const [showTour, setShowTour] = useState(false);
    return (
      <>
        {showHelp && <HelpModal onClose={() => setShowHelp(false)} onShowTutorial={() => setShowTour(true)} />}
        {showTour && <Tutorial onClose={() => setShowTour(false)} profile={{ tier: "free" }} />}
      </>
    );
  }

  it("closes Help and opens the tour at step 1", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole("button", { name: /show the tutorial again/i }));
    expect(screen.queryByText("How it works")).toBeNull();
    expect(screen.getByRole("dialog", { name: /welcome to invoiceprepper/i })).toBeInTheDocument();
    expect(heading()).toHaveTextContent("Add your business details");
  });

  it("the reopened tour still closes with Skip", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole("button", { name: /show the tutorial again/i }));
    await user.click(screen.getByRole("button", { name: /^skip$/i }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});


}); // Dashboard
