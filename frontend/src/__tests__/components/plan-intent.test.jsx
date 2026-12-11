/*
  The Pro choice from the landing page survives signing up.

  Tapping Pro on the landing page should lead, after sign-up, straight to
  the plans and the payment steps. "Continue with Google" leaves the site and
  comes back, and an email sign-up finishes from the confirmation link, so
  the choice is kept in localStorage for a day instead of only in memory.
*/
import { render, act } from "@testing-library/react";
import { vi, describe, it, expect, beforeEach } from "vitest";

vi.mock("../../lib/supabase", () => ({
  supabase: {
    auth: {
      getSession: vi.fn().mockResolvedValue({ data: { session: null } }),
      onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
    },
  },
}));
vi.mock("../../api/profile", () => ({ fetchProfile: vi.fn().mockResolvedValue(null) }));
vi.mock("posthog-js", () => ({ default: { capture: vi.fn(), identify: vi.fn(), reset: vi.fn() } }));

const { AuthProvider, useAuth } = await import("../../features/auth/AuthContext.jsx");
const { readPlanIntent, PLAN_INTENT_KEY } = await import("../../features/auth/planIntent.js");

const DAY = 24 * 60 * 60 * 1000;
const save = (value) => localStorage.setItem(PLAN_INTENT_KEY, JSON.stringify(value));

beforeEach(() => localStorage.clear());

describe("Plan intent", () => {
  describe("reading the saved choice", () => {
    it("is empty when nothing was saved", () => {
      expect(readPlanIntent()).toBe("");
    });

    it("is pro when Pro was chosen less than a day ago", () => {
      const now = Date.now();
      save({ plan: "pro", at: now - (DAY - 60_000) });
      expect(readPlanIntent(now)).toBe("pro");
    });

    it("is dropped after a day, and the stale record removed", () => {
      const now = Date.now();
      save({ plan: "pro", at: now - DAY });
      expect(readPlanIntent(now)).toBe("");
      expect(localStorage.getItem(PLAN_INTENT_KEY)).toBeNull();
    });

    it("ignores anything that isn't a Pro choice", () => {
      for (const bad of [{ plan: "voice", at: Date.now() }, { plan: "pro" }, "pro", 42]) {
        save(bad);
        expect(readPlanIntent()).toBe("");
      }
      localStorage.setItem(PLAN_INTENT_KEY, "{not json");
      expect(readPlanIntent()).toBe("");
    });
  });

  describe("in the app", () => {
    function renderWithAuth() {
      let auth;
      function Probe() { auth = useAuth(); return null; }
      render(<AuthProvider><Probe /></AuthProvider>);
      return () => auth;
    }

    it("saves the choice so a Google or email round trip keeps it", () => {
      const auth = renderWithAuth();
      act(() => auth().setPlanIntent("pro"));
      expect(auth().planIntent).toBe("pro");
      expect(JSON.parse(localStorage.getItem(PLAN_INTENT_KEY)).plan).toBe("pro");
    });

    it("picks the choice up again after the page reloads", () => {
      save({ plan: "pro", at: Date.now() });
      const auth = renderWithAuth();
      expect(auth().planIntent).toBe("pro");
    });

    it("a Pro button on /pricing (?signup=1&plan=pro) is remembered and opens the sign-up", async () => {
      window.history.replaceState({}, "", "/?signup=1&plan=pro");
      const auth = renderWithAuth();
      await act(async () => {});
      expect(auth().planIntent).toBe("pro");
      expect(readPlanIntent()).toBe("pro");
      expect(auth().showAuthModal).toBe(true);
      expect(auth().authModalMode).toBe("signup");
      // The query is cleaned from the address bar.
      expect(window.location.search).toBe("");
    });

    it("?signin=1 (Sign in on the static pages) opens the sign-in, not the sign-up", async () => {
      window.history.replaceState({}, "", "/?signin=1");
      const auth = renderWithAuth();
      await act(async () => {});
      expect(auth().showAuthModal).toBe(true);
      expect(auth().authModalMode).toBe("login");
      expect(auth().planIntent).toBe("");
      expect(window.location.search).toBe("");
    });

    it("a plain ?signup=1 does not choose Pro", async () => {
      window.history.replaceState({}, "", "/?signup=1");
      const auth = renderWithAuth();
      await act(async () => {});
      expect(auth().planIntent).toBe("");
      expect(auth().showAuthModal).toBe(true);
    });

    it("clearing it removes the saved copy, so the plans open only once", () => {
      save({ plan: "pro", at: Date.now() });
      const auth = renderWithAuth();
      act(() => auth().setPlanIntent(""));
      expect(auth().planIntent).toBe("");
      expect(localStorage.getItem(PLAN_INTENT_KEY)).toBeNull();
    });
  });
});
