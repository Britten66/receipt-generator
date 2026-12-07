/*
  ══════════════════════════════════════════════════════════════════════════════
  COMPONENT TEST: the account menu in the top bar
  File: components/AppTopbar-menu.test.jsx
  ══════════════════════════════════════════════════════════════════════════════

  WHY THIS MATTERS:
  ─────────────────
  On phones the desktop sidebar footer (Billing, Help, Trash) is hidden, so
  the account menu is the only way to reach them. Before this, the menu only
  had Profile & Settings and Sign Out: a phone user could not open Billing,
  which means they could not manage or cancel a subscription from a phone.

  WHAT WE VERIFY:
  ───────────────
  1. The menu lists Billing, Help and Trash
  2. Each one opens its window
  3. The Dark mode switch is in the menu (shown on phones by CSS)
  4. The gift icon still opens Refer a friend
  ══════════════════════════════════════════════════════════════════════════════
*/

import { render, screen, fireEvent } from "@testing-library/react";
import { vi, describe, it, expect } from "vitest";
import AppTopbar from "../../layout/AppTopbar";

vi.mock("posthog-js", () => ({ default: { capture: vi.fn() } }));
vi.mock("../../lib/supabase", () => ({ supabase: { auth: { signOut: vi.fn() } } }));

function renderTopbar() {
  const props = {
    darkMode: false, setDarkMode: vi.fn(),
    profile: { tier: "pro", stripe_tier: "pro" }, profileLoading: false,
    userEmail: "owner@example.com", avatarUrl: null, receipts: [],
    currentPalette: null, paletteExpanded: false, setPaletteExpanded: vi.fn(), setPalette: vi.fn(),
    setShowPlansModal: vi.fn(), setShowProfileModal: vi.fn(), setShowReferralModal: vi.fn(),
    setShowBilling: vi.fn(), setShowHelp: vi.fn(), setShowTrash: vi.fn(),
    onUpgradeClick: vi.fn(),
  };
  render(<AppTopbar {...props} />);
  return props;
}

// Radix opens the menu from the keyboard as well as the pointer.
function openMenu() {
  fireEvent.keyDown(screen.getByRole("button", { name: "User menu" }), { key: "Enter" });
}

describe("Account", () => {
  describe("Account menu", () => {
    it("lists Billing, Help and Trash next to Profile & Settings", () => {
      renderTopbar();
      openMenu();
      for (const name of ["Profile & Settings", "Billing", "Help", "Trash", "Sign Out"]) {
        expect(screen.getByRole("menuitem", { name })).toBeInTheDocument();
      }
    });

    it.each([
      ["Billing", "setShowBilling"],
      ["Help", "setShowHelp"],
      ["Trash", "setShowTrash"],
    ])("%s opens its window", (name, setter) => {
      const props = renderTopbar();
      openMenu();
      fireEvent.click(screen.getByRole("menuitem", { name }));
      expect(props[setter]).toHaveBeenCalledWith(true);
    });

    it("opens Refer a friend from the gift icon", () => {
      const props = renderTopbar();
      fireEvent.click(screen.getByRole("button", { name: "Refer a friend" }));
      expect(props.setShowReferralModal).toHaveBeenCalledWith(true);
    });

    it("has a Dark mode switch for phones", () => {
      const props = renderTopbar();
      openMenu();
      fireEvent.click(screen.getByRole("menuitem", { name: "Dark mode" }));
      expect(props.setDarkMode).toHaveBeenCalledWith(true);
    });
  });
});
