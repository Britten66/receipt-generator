/*
  ══════════════════════════════════════════════════════════════════════════════
  COMPONENT TEST: the landing page after the Dec 2026 design pass
  File: components/LandingPage-design.test.jsx
  ══════════════════════════════════════════════════════════════════════════════

  WHAT WE VERIFY:
  1. The hero sells one thing (the free start) with one secondary action
  2. No floating symbols and no wave section
  3. One nav: logo, How it works, Pricing, FAQ, Sign in, Sign up; no theme
     or currency control up there
  4. The trust strip (plain facts) under the hero and above pricing
  5. Pricing: Pro is recommended, Monthly/Yearly switch with the right maths,
     the currency switch, Free is the quiet outlined option
  6. The footer theme switch
  7. The phone bar appears only once the hero button scrolls away
  ══════════════════════════════════════════════════════════════════════════════
*/
import { render, screen, fireEvent, within, act } from "@testing-library/react";
import { vi, describe, it, expect, beforeEach, afterEach } from "vitest";

vi.mock("posthog-js", () => ({ default: { capture: vi.fn(), onFeatureFlags: vi.fn(), getFeatureFlag: vi.fn() } }));
vi.mock("../../features/referrals/ReferralModal", () => ({ default: () => null }));
vi.mock("../../features/consent/consentStore", () => ({ openCookieSettings: vi.fn() }));

const { default: LandingPage } = await import("../../layout/LandingPage");
const { TRUST } = await import("../../lib/landingCopy");

// jsdom has no IntersectionObserver: a stand-in that tests can trigger.
let observers = [];
class FakeObserver {
  constructor(cb) { this.cb = cb; this.targets = []; observers.push(this); }
  observe(el) { this.targets.push(el); }
  disconnect() {}
}

function renderLanding(overrides = {}) {
  const props = {
    onEnter: vi.fn(), onStartTrial: vi.fn(), onSignIn: vi.fn(), onSignUp: vi.fn(),
    darkMode: true, onToggleDark: vi.fn(), currency: "USD", onCurrencyChange: vi.fn(),
    ...overrides,
  };
  const view = render(<LandingPage {...props} />);
  return { ...props, ...view };
}

beforeEach(() => {
  observers = [];
  window.IntersectionObserver = FakeObserver;
  window.HTMLMediaElement.prototype.play = vi.fn(() => Promise.resolve());
  window.HTMLMediaElement.prototype.pause = vi.fn();
});
afterEach(() => { delete window.IntersectionObserver; });

describe("Landing Page", () => {
describe("Landing: hero", () => {
  it("offers only the free start, with See a sample invoice as the one secondary action", () => {
    const { container } = renderLanding();
    const hero = container.querySelector(".lv2-hero");
    const buttons = within(hero).getAllByRole("button").filter((b) => !/demo|Watch/.test(b.getAttribute("aria-label") || ""));
    expect(buttons.map((b) => b.textContent)).toEqual(["Make your first invoice free", "See a sample invoice"]);
    expect(buttons[0]).toHaveClass("lv3-btn-action");
    expect(buttons[1]).toHaveClass("lv3-btn-secondary");
    expect(hero.textContent).not.toMatch(/First month of Pro/i);
  });

  it("has no floating currency symbols and no wave section", () => {
    const { container } = renderLanding();
    expect(container.querySelector(".fc-layer")).toBeNull();
    expect(container.querySelector(".lv2-texture-break")).toBeNull();
    expect(container.querySelector("canvas")).toBeNull();
  });
});

describe("Landing: nav", () => {
  it("is logo, three links, Sign in and Sign up, with no theme or currency control", () => {
    const { onSignIn, onSignUp } = renderLanding();
    const nav = screen.getByRole("navigation", { name: "Primary" });
    expect(within(nav).getAllByRole("link").map((a) => a.textContent.trim())).toEqual([
      "Invoice | Prepper", "How it works", "Pricing", "FAQ",
    ]);
    expect(within(nav).getByRole("link", { name: "Pricing" })).toHaveAttribute("href", "/pricing");
    expect(within(nav).queryByRole("combobox")).toBeNull();
    expect(within(nav).queryByRole("button", { name: /light|dark/i })).toBeNull();
    fireEvent.click(within(nav).getByRole("button", { name: "Sign in" }));
    fireEvent.click(within(nav).getByRole("button", { name: "Sign up" }));
    expect(onSignIn).toHaveBeenCalledTimes(1);
    expect(onSignUp).toHaveBeenCalledTimes(1);
    expect(within(nav).getByRole("button", { name: "Sign up" })).toHaveClass("lv3-btn-action");
  });
});

describe("Landing: trust strip", () => {
  it("shows the plain facts under the hero and again above pricing", () => {
    renderLanding();
    for (const name of ["About InvoicePrepper", "Before you choose a plan"]) {
      const strip = screen.getByRole("region", { name });
      expect(within(strip).getAllByRole("listitem").map((li) => li.textContent)).toEqual(TRUST.map((t) => t.text));
    }
  });
});

describe("Landing: pricing", () => {
  const pro = () => screen.getByText("Recommended").closest(".lv2-plan");

  it("recommends Pro, with the gold button, and keeps Free outlined", () => {
    renderLanding();
    expect(within(pro()).getByRole("button", { name: "Get your first month free" })).toHaveClass("lv3-btn-action");
    expect(screen.getByRole("button", { name: "Get started free" })).toHaveClass("lv3-btn-secondary");
  });

  it("shows monthly by default and yearly as $4.17 a month, billed $49.99, saving $9.89", () => {
    renderLanding();
    expect(pro().querySelector(".lv2-plan-price").textContent).toBe("$4.99/mo");
    // The note names the currency once (no separate "Billed in" sentence).
    expect(pro().querySelector(".lv2-plan-note").textContent).toMatch(/^Billed monthly in (USD|CAD)\. Or \$49\.99 a year\.$/);
    fireEvent.click(screen.getByRole("button", { name: "Yearly" }));
    expect(screen.getByRole("button", { name: "Yearly" })).toHaveAttribute("aria-pressed", "true");
    expect(pro().querySelector(".lv2-plan-price").textContent).toBe("$4.17/mo");
    expect(pro().querySelector(".lv2-plan-note").textContent).toMatch(/^Billed \$49\.99 a year in (USD|CAD)\. You save \$9\.89, almost 2 months free\.$/);
    expect(pro().querySelector(".lv3-plan-terms").textContent).toContain("then $49.99 a year until you cancel");
  });

  it("the yearly maths is right: 4999 / 12 rounds to 417, and 12 x 499 - 4999 = 989", () => {
    expect(Math.round(4999 / 12)).toBe(417);
    expect(12 * 499 - 4999).toBe(989);
    // 9.89 / 4.99 = 1.98 months, so "almost 2 months", never "2 months free".
    expect(989 / 499).toBeLessThan(2);
  });

  it("switches the billing currency in the pricing section", () => {
    const { onCurrencyChange } = renderLanding({ currency: "USD" });
    const group = screen.getByRole("group", { name: "Currency" });
    expect(within(group).getByRole("button", { name: "USD" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(within(group).getByRole("button", { name: "CAD" }));
    expect(onCurrencyChange).toHaveBeenCalledWith("CAD");
  });

  it("keeps the card-required trial terms in readable body text on the Pro card", () => {
    renderLanding();
    expect(pro().querySelector(".lv3-plan-terms").textContent).toMatch(/^Card required\. Free for 30 days/);
  });
});

describe("Landing: footer and phone bar", () => {
  it("has the theme switch in the footer, showing its state", () => {
    const { onToggleDark } = renderLanding({ darkMode: true });
    const toggle = screen.getByRole("button", { name: "Dark mode: on" });
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    expect(toggle.closest("footer")).not.toBeNull();
    fireEvent.click(toggle);
    expect(onToggleDark).toHaveBeenCalledTimes(1);
  });

  it("shows the phone bar only after the hero button scrolls away", () => {
    const { container, onEnter } = renderLanding();
    const bar = container.querySelector(".lv3-sticky-cta");
    expect(bar).toHaveAttribute("aria-hidden", "true");
    const heroButton = screen.getAllByRole("button", { name: "Make your first invoice free" })[0];
    const watcher = observers.find((o) => o.targets.includes(heroButton));
    act(() => watcher.cb([{ isIntersecting: false, boundingClientRect: { top: -40 } }]));
    expect(bar).toHaveAttribute("aria-hidden", "false");
    expect(bar).toHaveClass("is-shown");
    fireEvent.click(within(bar).getByRole("button"));
    expect(onEnter).toHaveBeenCalledTimes(1);
    act(() => watcher.cb([{ isIntersecting: true, boundingClientRect: { top: 200 } }]));
    expect(bar).toHaveAttribute("aria-hidden", "true");
  });
});
});
