/*
  COMPONENT TEST: the last step of the upgrade walkthrough
  File: components/UpgradeThanksModal.test.jsx

  After paying, the person should see exactly when the free month ends and
  what to try first, with no promise the app doesn't keep.
*/
import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import UpgradeThanksModal from "../../features/billing/UpgradeThanksModal";

describe("Billing", () => {
  describe("Upgrade walkthrough: back to your invoices", () => {
    it("shows the free month's end date and the 7-day email", () => {
      const ends = new Date(Date.now() + 30 * 864e5).toISOString();
      render(<UpgradeThanksModal profile={{ stripe_trial_ends_at: ends }} onClose={vi.fn()} />);
      expect(screen.getByText(/your free month runs until/i)).toHaveTextContent(/7 days before your first charge/);
      expect(screen.getByRole("list", { name: /upgrade steps/i })).toBeInTheDocument();
    });

    it("says Pro is on when there is no free month", () => {
      render(<UpgradeThanksModal profile={{ stripe_trial_ends_at: null }} onClose={vi.fn()} />);
      expect(screen.getByText(/all pro features are on/i)).toBeInTheDocument();
      expect(screen.queryByText(/free month/i)).toBeNull();
    });

    it("goes back to the invoices", () => {
      const onClose = vi.fn();
      render(<UpgradeThanksModal profile={{}} onClose={onClose} />);
      fireEvent.click(screen.getByRole("button", { name: "Go to my invoices" }));
      expect(onClose).toHaveBeenCalled();
    });

    it("never mentions AI", () => {
      render(<UpgradeThanksModal profile={{}} onClose={vi.fn()} />);
      expect(document.body.textContent).not.toMatch(/\bAI\b/);
    });
  });
});
