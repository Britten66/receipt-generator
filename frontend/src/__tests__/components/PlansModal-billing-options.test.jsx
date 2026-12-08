/*
  ══════════════════════════════════════════════════════════════════════════════
  COMPONENT TEST: PlansModal billing options (yearly, free trial, Community discount)
  File: components/PlansModal-billing-options.test.jsx
  ══════════════════════════════════════════════════════════════════════════════

  WHY THIS MATTERS:
  ─────────────────
  Every price on these screens is a promise. The yearly prices, the yearly
  saving and the Community discount prices must be exactly what Stripe will
  charge, and the choice the person makes (period, discount group) must
  reach checkout unchanged. The pre-checkout consent screen
  (UpgradeConfirmModal) has to repeat the exact charge, period and discount,
  because that is what the person agrees to.

  Two plans: Free and Pro. Pro's first month is free (a card trial,
  CARD_TRIAL_DAYS = 30) when the account can still start one, and the Pro
  button says so; every locked Pro control leads here.

  WHAT WE VERIFY:
  ───────────────
  1.  Monthly by default; Yearly shows $49.99 with the exact $9.89 saving
  2.  The chosen period is passed to onSelectPro
  3.  With the first month free available, the Pro button says so, states
      the card and cancel terms, and goes on to the consent screen
  4.  A grant user (tier overlaid to pro, stripe_tier free) still sees Pro
  5.  Community discount: exact checkbox and confirmation wording, the four
      groups, regular and discounted prices for both periods ($3.49, $34.99)
  6.  The Pro button waits for a group and the confirmation, then passes it
  7.  UpgradeConfirmModal: yearly wording, Community price and terms
  8.  UpgradeConfirmModal with the free month: CAD $0.00 today, free for 30
      days, the exact first charge date and amount, automatic renewal, and
      no charge if cancelled before that date, in the checkbox too
  ══════════════════════════════════════════════════════════════════════════════
*/

import { render, screen, fireEvent, within } from "@testing-library/react";
import { vi, describe, it, expect } from "vitest";
import PlansModal from "../../features/billing/PlansModal";
import UpgradeConfirmModal from "../../features/billing/UpgradeConfirmModal";

vi.mock("posthog-js", () => ({ default: { capture: vi.fn() } }));
// BorderGlow uses canvas/WebGL: stub it out so jsdom doesn't crash
vi.mock("../../layout/BorderGlow", () => ({
  default: ({ children }) => <div data-testid="border-glow">{children}</div>,
}));

function renderPlans(profile = { tier: "free" }, extra = {}) {
  const props = {
    profile, darkMode: false, currency: "CAD",
    onClose: vi.fn(), onSelectPro: vi.fn(), onSelectVoice: vi.fn(),
    ...extra,
  };
  render(<PlansModal {...props} />);
  return props;
}

const priceText = () => [...document.querySelectorAll(".plans-modal-price")].map((el) => el.textContent);

function claimDiscount({ group, confirm }) {
  fireEvent.click(screen.getByRole("checkbox", { name: "I qualify for the Community discount" }));
  if (group) fireEvent.change(screen.getByLabelText("Your group"), { target: { value: group } });
  if (confirm) {
    fireEvent.click(screen.getByRole("checkbox", {
      name: "I confirm I qualify. InvoicePrepper may ask for proof and can remove the discount if I don't.",
    }));
  }
}

describe("Billing", () => {

describe("PlansModal: monthly and yearly", () => {
  it("starts on monthly prices", () => {
    renderPlans();
    expect(screen.getByRole("button", { name: "Monthly" })).toHaveAttribute("aria-pressed", "true");
    expect(priceText()).toEqual(["$0", "$4.99/mo"]);
  });

  it("shows the yearly prices and the exact dollar saving", () => {
    renderPlans();
    fireEvent.click(screen.getByRole("button", { name: "Yearly" }));
    expect(screen.getByRole("button", { name: "Yearly" })).toHaveAttribute("aria-pressed", "true");
    expect(priceText()).toEqual(["$0", "$49.99/yr"]);
    expect(screen.getByText("Billed in CAD once a year. That's $9.89 less than 12 monthly payments.")).toBeInTheDocument();
  });

  it("never rounds the yearly saving into a percentage", () => {
    renderPlans();
    fireEvent.click(screen.getByRole("button", { name: "Yearly" }));
    expect(document.body.textContent).not.toMatch(/save\s*\d+(\.\d+)?%/i);
    for (const note of screen.getAllByText(/^Billed in CAD once a year/)) {
      expect(note.textContent).not.toMatch(/%/);
    }
  });

  it("passes the chosen period on to checkout", () => {
    const props = renderPlans();
    fireEvent.click(screen.getByRole("button", { name: "Yearly" }));
    fireEvent.click(screen.getByRole("button", { name: /get pro/i }));
    expect(props.onSelectPro).toHaveBeenCalledWith("year", null, "CAD");
    fireEvent.click(screen.getByRole("button", { name: "Monthly" }));
    fireEvent.click(screen.getByRole("button", { name: /get pro/i }));
    expect(props.onSelectPro).toHaveBeenLastCalledWith("month", null, "CAD");
  });
});

describe("PlansModal: first month free", () => {
  it("offers the free month on the Pro button, with the card and cancel terms", () => {
    renderPlans({ tier: "free", trial_available: true });
    expect(screen.getByRole("button", { name: "Get your first month free" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^get pro$/i })).not.toBeInTheDocument();
    expect(screen.getByText("First month free. Card required. Cancel in Billing before day 30 and you are not charged.")).toBeInTheDocument();
  });

  it("goes on to the consent screen with the chosen period, like Get Pro", () => {
    const props = renderPlans({ tier: "free", trial_available: true });
    fireEvent.click(screen.getByRole("button", { name: "Yearly" }));
    fireEvent.click(screen.getByRole("button", { name: "Get your first month free" }));
    expect(props.onSelectPro).toHaveBeenCalledWith("year", null, "CAD");
  });

  it("does not offer it when the trial isn't available", () => {
    renderPlans({ tier: "free", trial_available: false });
    expect(screen.queryByRole("button", { name: /first month free/i })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^get pro$/i })).toBeInTheDocument();
  });

  it("still offers Pro to someone on a trial, who pays nothing yet", () => {
    renderPlans({ tier: "pro", stripe_tier: "free", trial_days_left: 6 });
    expect(screen.getByRole("button", { name: /get pro/i })).toBeInTheDocument();
    expect(screen.getByText("Choose your plan")).toBeInTheDocument();
  });
});

describe("PlansModal: Community discount", () => {
  it("is off by default, with the exact checkbox wording", () => {
    renderPlans();
    expect(screen.getByRole("checkbox", { name: "I qualify for the Community discount" })).not.toBeChecked();
    expect(screen.queryByLabelText("Your group")).not.toBeInTheDocument();
  });

  it("ticking it shows the four groups and the required confirmation", () => {
    renderPlans();
    claimDiscount({});
    const select = screen.getByLabelText("Your group");
    expect(select).toBeRequired();
    expect(within(select).getAllByRole("option").map((o) => o.textContent)).toEqual([
      "Choose your group",
      "Skilled trades and apprentices",
      "Firefighters (volunteer or career)",
      "Paramedics and other first responders",
      "Healthcare workers",
    ]);
    expect(screen.getByRole("checkbox", {
      name: "I confirm I qualify. InvoicePrepper may ask for proof and can remove the discount if I don't.",
    })).toBeRequired();
  });

  it("shows the regular and discounted monthly prices", () => {
    renderPlans();
    claimDiscount({});
    expect(priceText()).toEqual([
      "$0",
      "Regular price $4.99 Community discount price $3.49/mo",
    ]);
  });

  it("shows the regular and discounted yearly prices", () => {
    renderPlans();
    fireEvent.click(screen.getByRole("button", { name: "Yearly" }));
    claimDiscount({});
    expect(priceText()).toEqual([
      "$0",
      "Regular price $49.99 Community discount price $34.99/yr",
    ]);
  });

  it("holds the plan buttons until a group is picked and the confirmation ticked", () => {
    const props = renderPlans();
    claimDiscount({});
    expect(screen.getByRole("button", { name: /get pro/i })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Your group"), { target: { value: "trades" } });
    expect(screen.getByRole("button", { name: /get pro/i })).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox", { name: /I confirm I qualify/ }));
    expect(screen.getByRole("button", { name: /get pro/i })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: /get pro/i }));
    expect(props.onSelectPro).toHaveBeenCalledWith("month", "trades", "CAD");
  });

  it("passes the group for Pro on yearly billing", () => {
    const props = renderPlans();
    fireEvent.click(screen.getByRole("button", { name: "Yearly" }));
    claimDiscount({ group: "healthcare", confirm: true });
    fireEvent.click(screen.getByRole("button", { name: /get pro/i }));
    expect(props.onSelectPro).toHaveBeenCalledWith("year", "healthcare", "CAD");
  });

  it("unticking it goes back to regular prices and no discount", () => {
    const props = renderPlans();
    claimDiscount({ group: "firefighters", confirm: true });
    fireEvent.click(screen.getByRole("checkbox", { name: "I qualify for the Community discount" }));
    expect(priceText()).toEqual(["$0", "$4.99/mo"]);
    fireEvent.click(screen.getByRole("button", { name: /get pro/i }));
    expect(props.onSelectPro).toHaveBeenCalledWith("month", null, "CAD");
  });
});

describe("UpgradeConfirmModal: the exact charge being agreed to", () => {
  function renderConfirm(extra) {
    render(
      <UpgradeConfirmModal
        targetTier="pro" agreed={false} onAgreeChange={vi.fn()}
        onClose={vi.fn()} onConfirm={vi.fn()} onOpenLegal={vi.fn()}
        {...extra}
      />
    );
    return document.querySelector(".upgrade-confirm-body").textContent;
  }

  it("monthly stays as before", () => {
    const text = renderConfirm({});
    expect(text).toMatch(/Pro: CAD \$4\.99 \/ month/);
    expect(text).toMatch(/charged CAD \$4\.99 each month/);
    expect(text).toMatch(/recurring monthly subscription/);
    expect(text).not.toMatch(/CAD \$0\.00/);
  });

  it("yearly says year everywhere, including the checkbox", () => {
    const text = renderConfirm({ interval: "year" });
    expect(text).toMatch(/Pro: CAD \$49\.99 \/ year/);
    expect(text).toMatch(/charged CAD \$49\.99 each year/);
    expect(text).toMatch(/recurring yearly subscription/);
    expect(text).not.toMatch(/month/);
  });

  it("with the Community discount, quotes the discounted charge and the terms", () => {
    const text = renderConfirm({ interval: "month", communityGroup: "trades" });
    expect(text).toMatch(/Pro: CAD \$3\.49 \/ month/);
    expect(text).toMatch(/charged CAD \$3\.49 each month/);
    expect(text).toMatch(/30% off the regular CAD \$4\.99 \/ month, for as long as\s+you stay subscribed/);
    expect(text).toMatch(/may ask for proof/);
  });

  it("Pro yearly with the discount is $34.99", () => {
    const text = renderConfirm({ interval: "year", communityGroup: "first_responders" });
    expect(text).toMatch(/charged CAD \$34\.99 each year/);
  });
});

describe("UpgradeConfirmModal: the first month free", () => {
  // Local noon, so the date shown can't shift with the test machine's zone.
  const NOW = new Date(2026, 11, 7, 12, 0, 0);
  function renderTrial(extra) {
    render(
      <UpgradeConfirmModal
        targetTier="pro" trial now={NOW} agreed={false} onAgreeChange={vi.fn()}
        onClose={vi.fn()} onConfirm={vi.fn()} onOpenLegal={vi.fn()}
        {...extra}
      />
    );
    return document.querySelector(".upgrade-confirm-body").textContent.replace(/\s+/g, " ");
  }

  it("shows CAD $0.00 today, the exact free period, first charge date and amount", () => {
    const text = renderTrial({});
    expect(text).toContain("Today: CAD $0.00");
    expect(text).toContain("Pro is free for 30 days, then CAD $4.99 a month until you cancel.");
    expect(text).toContain("Your first charge is CAD $4.99 on Jan 6, 2027.");
  });

  it("says it renews automatically and that cancelling before the date means no charge", () => {
    const text = renderTrial({});
    expect(text).toContain("Your subscription renews automatically every month until cancelled.");
    expect(text).toContain("Cancel anytime in Billing before Jan 6, 2027 and you will not be charged.");
  });

  it("the checkbox names the free 30 days and the automatic renewal", () => {
    renderTrial({});
    const box = screen.getByRole("checkbox", { name: /free for 30 days/i });
    expect(box).toHaveAccessibleName(/recurring monthly subscription at CAD \$4\.99 that renews automatically until I cancel/);
  });

  it("yearly with the Community discount quotes $34.99 a year", () => {
    const text = renderTrial({ interval: "year", communityGroup: "trades" });
    expect(text).toContain("Pro is free for 30 days, then CAD $34.99 a year until you cancel.");
    expect(text).toContain("Your first charge is CAD $34.99 on Jan 6, 2027.");
    expect(text).toContain("renews automatically every year until cancelled");
    expect(text).not.toMatch(/a month|every month/);
  });

  it("is titled as the free month, not a charge today", () => {
    renderTrial({});
    expect(screen.getByRole("dialog", { name: "Your first month of Pro is free" })).toBeInTheDocument();
  });
});

describe("Paying in US dollars", () => {
  // Pro costs the same numbers in USD and CAD, each its own Stripe price.
  // Whatever currency the screens show is the one checkout is asked for.
  it("starts on the currency it is given and says so on the Pro card", () => {
    renderPlans({ tier: "free" }, { currency: "USD" });
    expect(screen.getByRole("button", { name: "USD" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "CAD" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByText("Billed in USD")).toBeInTheDocument();
    expect(screen.queryByText(/Billed in CAD/)).not.toBeInTheDocument();
  });

  it("passes USD on to the consent screen, monthly or yearly", () => {
    const props = renderPlans({ tier: "free", trial_available: true }, { currency: "USD" });
    fireEvent.click(screen.getByRole("button", { name: "Yearly" }));
    expect(screen.getByText(/^Billed in USD once a year\./)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Get your first month free" }));
    expect(props.onSelectPro).toHaveBeenCalledWith("year", null, "USD");
  });

  it("switching to CAD changes the label and what is passed on", () => {
    const props = renderPlans({ tier: "free" }, { currency: "USD" });
    fireEvent.click(screen.getByRole("button", { name: "CAD" }));
    expect(screen.getByRole("button", { name: "CAD" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("Billed in CAD")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /get pro/i }));
    expect(props.onSelectPro).toHaveBeenCalledWith("month", null, "CAD");
  });

  it("anything other than USD starts on CAD, the server's rule", () => {
    renderPlans({ tier: "free" }, { currency: "EUR" });
    expect(screen.getByRole("button", { name: "CAD" })).toHaveAttribute("aria-pressed", "true");
  });

  it("someone already paying sees no currency switch", () => {
    renderPlans({ tier: "pro", stripe_tier: "pro" }, { currency: "USD" });
    expect(screen.queryByRole("group", { name: "Currency" })).not.toBeInTheDocument();
  });

  it("the consent screen names USD in every amount and in the checkbox", () => {
    render(
      <UpgradeConfirmModal
        targetTier="pro" currency="USD" trial now={new Date(2026, 11, 7, 12, 0, 0)} agreed={false}
        onAgreeChange={vi.fn()} onClose={vi.fn()} onConfirm={vi.fn()} onOpenLegal={vi.fn()}
      />
    );
    const text = document.querySelector(".upgrade-confirm-body").textContent.replace(/\s+/g, " ");
    expect(text).toContain("Today: USD $0.00");
    expect(text).toContain("Pro is free for 30 days, then USD $4.99 a month until you cancel.");
    expect(text).toContain("Your first charge is USD $4.99 on Jan 6, 2027.");
    expect(text).not.toContain("CAD");
    expect(screen.getByRole("checkbox", { name: /free for 30 days/i }))
      .toHaveAccessibleName(/recurring monthly subscription at USD \$4\.99 that renews automatically/);
  });

  it("the consent screen without a trial, with the Community discount, in USD", () => {
    render(
      <UpgradeConfirmModal
        targetTier="pro" currency="USD" interval="year" communityGroup="trades" agreed={false}
        onAgreeChange={vi.fn()} onClose={vi.fn()} onConfirm={vi.fn()} onOpenLegal={vi.fn()}
      />
    );
    const text = document.querySelector(".upgrade-confirm-body").textContent.replace(/\s+/g, " ");
    expect(text).toContain("Pro: USD $34.99 / year");
    expect(text).toContain("30% off the regular USD $49.99 / year");
    expect(text).toContain("You will be charged USD $34.99 each year.");
    expect(text).not.toContain("CAD");
  });
});

}); // Billing
