/*
  ══════════════════════════════════════════════════════════════════════════════
  COMPONENT TEST: putting InvoicePrepper on the home screen
  File: components/HomeScreenTip.test.jsx
  ══════════════════════════════════════════════════════════════════════════════

  WHY THIS MATTERS:
  ─────────────────
  People who keep the app on their home screen come back. The row must show
  on phones only, once there is an invoice, never inside the installed app,
  use Chrome's own install dialog when there is one, and otherwise give the
  right two steps (iPhone has no install dialog a site can open).
  ══════════════════════════════════════════════════════════════════════════════
*/
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("posthog-js", () => ({ default: { capture: vi.fn() } }));
const { default: HomeScreenTip } = await import("../../features/install/HomeScreenTip");
const { platformOf, shouldShowTip, HOME_TIP_KEY, SHOW_TIP_EVENT, _setDeferredForTest } = await import("../../features/install/homeScreen");

function setMedia({ phone = true, standalone = false } = {}) {
  window.matchMedia = vi.fn((q) => ({
    matches: q.includes("display-mode: standalone") ? standalone : q.includes("max-width: 768px") ? phone : false,
    media: q, addEventListener: vi.fn(), removeEventListener: vi.fn(),
  }));
}
function setUA(ua) { Object.defineProperty(navigator, "userAgent", { value: ua, configurable: true }); }
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1";
const ANDROID = "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36";

describe("Dashboard", () => {
  describe("Add to home screen", () => {
    beforeEach(() => { localStorage.clear(); _setDeferredForTest(null); setMedia(); setUA(IPHONE); });

    it("knows iPhone, iPad and Android", () => {
      expect(platformOf(IPHONE)).toBe("ios");
      expect(platformOf("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15", 5)).toBe("ios");
      expect(platformOf(ANDROID)).toBe("android");
      expect(platformOf("Mozilla/5.0 (Windows NT 10.0) Chrome/131")).toBe("other");
    });

    it("shows only on a phone, in the browser, once there is an invoice", () => {
      expect(shouldShowTip({ phone: true, standalone: false, state: "", invoiceCount: 1 })).toBe(true);
      expect(shouldShowTip({ phone: false, standalone: false, state: "", invoiceCount: 1 })).toBe(false);
      expect(shouldShowTip({ phone: true, standalone: true, state: "", invoiceCount: 1 })).toBe(false);
      expect(shouldShowTip({ phone: true, standalone: false, state: "", invoiceCount: 0 })).toBe(false);
      expect(shouldShowTip({ phone: true, standalone: false, state: "dismissed", invoiceCount: 1 })).toBe(false);
    });

    it("gives iPhone users the Share steps", () => {
      render(<HomeScreenTip invoiceCount={2} />);
      fireEvent.click(screen.getByRole("button", { name: "Add" }));
      expect(screen.getByText(/tap share/i)).toHaveTextContent("Add to Home Screen");
      fireEvent.click(screen.getByRole("button", { name: "Got it" }));
      expect(screen.queryByRole("region", { name: /add to home screen/i })).toBeNull();
      expect(localStorage.getItem(HOME_TIP_KEY)).toBe("dismissed");
    });

    it("opens Chrome's own install dialog when there is one", async () => {
      setUA(ANDROID);
      const prompt = vi.fn(() => Promise.resolve());
      _setDeferredForTest({ prompt, userChoice: Promise.resolve({ outcome: "accepted" }) });
      render(<HomeScreenTip invoiceCount={1} />);
      await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Add" })); });
      expect(prompt).toHaveBeenCalledTimes(1);
      await waitFor(() => expect(localStorage.getItem(HOME_TIP_KEY)).toBe("added"));
    });

    it("never shows inside the installed app, or on a computer", () => {
      setMedia({ standalone: true });
      const { unmount } = render(<HomeScreenTip invoiceCount={3} />);
      expect(screen.queryByRole("region", { name: /add to home screen/i })).toBeNull();
      unmount();
      setMedia({ phone: false });
      render(<HomeScreenTip invoiceCount={3} />);
      expect(screen.queryByRole("region", { name: /add to home screen/i })).toBeNull();
    });

    it("comes back from the account menu after Not now", () => {
      render(<HomeScreenTip invoiceCount={1} />);
      fireEvent.click(screen.getByRole("button", { name: "Not now" }));
      expect(screen.queryByRole("region", { name: /add to home screen/i })).toBeNull();
      act(() => { window.dispatchEvent(new Event(SHOW_TIP_EVENT)); });
      expect(screen.getByRole("region", { name: /add to home screen/i })).toBeInTheDocument();
    });
  });
});
