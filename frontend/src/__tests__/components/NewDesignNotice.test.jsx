/*
  ══════════════════════════════════════════════════════════════════════════════
  COMPONENT TEST: the one-time "new look" notice
  File: components/NewDesignNotice.test.jsx
  ══════════════════════════════════════════════════════════════════════════════

  WHY THIS MATTERS:
  ─────────────────
  Existing users should be told the design changed, once. People who sign up
  after the change never saw the old look, so telling them about a "new look"
  would not be true.

  WHAT WE VERIFY:
  ───────────────
  1. Accounts created before the change see it
  2. Accounts created on or after the change do not
  3. "Got it" hides it and it stays hidden after a reload
  4. Missing or bad account dates never show it
  ══════════════════════════════════════════════════════════════════════════════
*/

import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect, beforeEach } from "vitest";
import NewDesignNotice from "../../features/notifications/NewDesignNotice";
import { shouldShowNewDesignNotice, NEW_DESIGN_TEXT, DESIGN_CHANGED_ON } from "../../features/notifications/designNoticeRules";

const OLD = "2026-09-01T12:00:00Z";
const NEW = `${DESIGN_CHANGED_ON}T08:00:00Z`;

beforeEach(() => localStorage.clear());

describe("Notifications", () => {
  describe("New design notice", () => {
    it("shows to accounts created before the redesign", () => {
      render(<NewDesignNotice userId="u1" accountCreatedAt={OLD} />);
      expect(screen.getByRole("region", { name: "What's new" })).toHaveTextContent(NEW_DESIGN_TEXT);
    });

    it("does not show to accounts created on or after the redesign", () => {
      render(<NewDesignNotice userId="u2" accountCreatedAt={NEW} />);
      expect(screen.queryByRole("region", { name: "What's new" })).toBeNull();
    });

    it("hides on Got it and stays hidden next time", () => {
      const { unmount } = render(<NewDesignNotice userId="u3" accountCreatedAt={OLD} />);
      fireEvent.click(screen.getByRole("button", { name: "Got it" }));
      expect(screen.queryByRole("region", { name: "What's new" })).toBeNull();
      unmount();
      render(<NewDesignNotice userId="u3" accountCreatedAt={OLD} />);
      expect(screen.queryByRole("region", { name: "What's new" })).toBeNull();
    });

    it("never shows without a user or a valid account date", () => {
      expect(shouldShowNewDesignNotice(null, OLD)).toBe(false);
      expect(shouldShowNewDesignNotice("u4", null)).toBe(false);
      expect(shouldShowNewDesignNotice("u4", "not a date")).toBe(false);
    });
  });
});
