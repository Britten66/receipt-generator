/*
  Copying the cookie banner's analytics choice onto the signed-in user's
  profile, so server-side analytics follows the same yes or no.

  It must never create a profile row (that would race the first profile
  load, which is what attaches a referral code to a new account).
*/

import { vi, describe, it, expect, beforeEach } from "vitest";

const sb = vi.hoisted(() => ({
  session: null,
  row: null,
  rowError: null,
}));
vi.mock("../lib/supabase", () => ({
  supabase: {
    auth: { getSession: async () => ({ data: { session: sb.session } }) },
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: sb.row, error: sb.rowError }) }) }),
    }),
  },
}));
const profileApi = vi.hoisted(() => ({ saveProfile: vi.fn(async () => ({ ok: true })) }));
vi.mock("../api/profile", () => profileApi);

import { syncAnalyticsConsent } from "../api/consent.js";

const choice = (analytics) => ({ version: 1, necessary: true, analytics, decided_at: "2026-10-12T10:00:00.000Z" });

beforeEach(() => {
  localStorage.clear();
  profileApi.saveProfile.mockClear();
  sb.session = { user: { id: "u1" } };
  sb.row = { analytics_consent: false };
  sb.rowError = null;
});

describe("Privacy and consent", () => {
  describe("Analytics choice on the profile", () => {
    it("saves an Accept to the signed-in user's profile", async () => {
      await syncAnalyticsConsent(choice(true));
      expect(profileApi.saveProfile).toHaveBeenCalledWith({ analytics_consent: true });
    });

    it("saves a later Reject too", async () => {
      sb.row = { analytics_consent: true };
      await syncAnalyticsConsent(choice(false));
      expect(profileApi.saveProfile).toHaveBeenCalledWith({ analytics_consent: false });
    });

    it("skips the write when the profile already matches", async () => {
      await syncAnalyticsConsent(choice(false));
      expect(profileApi.saveProfile).not.toHaveBeenCalled();
    });

    it("does nothing for signed-out visitors", async () => {
      sb.session = null;
      await syncAnalyticsConsent(choice(true));
      expect(profileApi.saveProfile).not.toHaveBeenCalled();
    });

    it("never creates a profile row", async () => {
      sb.row = null;
      await syncAnalyticsConsent(choice(true));
      expect(profileApi.saveProfile).not.toHaveBeenCalled();
    });

    it("does not repeat a sync that already went through", async () => {
      await syncAnalyticsConsent(choice(true));
      sb.row = { analytics_consent: false };
      await syncAnalyticsConsent(choice(true));
      expect(profileApi.saveProfile).toHaveBeenCalledTimes(1);
    });
  });
});
