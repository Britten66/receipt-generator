/*
  SECURITY TEST: No personal data or invoice content in analytics or push alerts
  File: security/data-analytics-pii.test.js

  WHY THIS MATTERS:
  Server-side PostHog used to receive the user's email (notify-signup) and
  invoice numbers. ntfy.sh, a public pub/sub service, received signup and
  checkout-click emails. Neither was disclosed. Analytics now identifies by
  user id only, keeps totals as plain numbers, and ntfy gets a short user id
  prefix and the plan.

  These tests scan every edge function for PostHog capture/identify calls and
  check the properties they send, and run the real ntfy message builder.
*/

import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { buildNtfyBody, shortRef } from "../../../../supabase/functions/_shared/ntfy.ts";
import { hasAnalyticsConsentFlag, lookupAnalyticsConsent } from "../../../../supabase/functions/_shared/analyticsConsent.ts";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const FUNCTIONS = resolve(REPO_ROOT, "supabase/functions");
const read = (p) => readFileSync(resolve(REPO_ROOT, p), "utf8");

const functionSources = readdirSync(FUNCTIONS, { withFileTypes: true })
  .filter((d) => d.isDirectory() && existsSync(resolve(FUNCTIONS, d.name, "index.ts")))
  .map((d) => ({ name: d.name, src: readFileSync(resolve(FUNCTIONS, d.name, "index.ts"), "utf8") }));

// Pulls out the event object passed to each captureWithConsent(db, id, {...})
// call by brace matching, so we only look at what is actually sent.
function analyticsCalls(src) {
  const calls = [];
  const re = /captureWithConsent\([^{]*\{/g;
  let m;
  while ((m = re.exec(src))) {
    let depth = 0;
    let i = m.index + m[0].length - 1;
    const start = i;
    for (; i < src.length; i++) {
      if (src[i] === "{") depth++;
      else if (src[i] === "}" && --depth === 0) break;
    }
    // Drop comments: they explain what we don't send and would trip the scan.
    calls.push(src.slice(start, i + 1).replace(/\/\/.*$/gm, ""));
  }
  return calls;
}

const FORBIDDEN = [
  /\bemail\b/,
  /customer_name/,
  /vendor_name/,
  /receipt_number/,
  /business_name/,
  /\bnotes\b/,
  /description/,
  /transcript/,
];

describe("Security", () => {

describe("Server analytics properties", () => {
  it("finds the PostHog calls we expect to check", () => {
    const total = functionSources.reduce((n, f) => n + analyticsCalls(f.src).length, 0);
    expect(total).toBeGreaterThanOrEqual(8);
  });

  for (const { name, src } of functionSources) {
    for (const call of analyticsCalls(src)) {
      it(`${name}: analytics call sends no email or invoice content`, () => {
        for (const bad of FORBIDDEN) expect(call).not.toMatch(bad);
      });
    }
  }

  it("notify-signup identifies the new user by id only", () => {
    const src = read("supabase/functions/notify-signup/index.ts");
    expect(src).toMatch(/captureWithConsent\(admin, userId,/);
    expect(src).not.toMatch(/set: \{[^}]*email/);
  });

  it("invoice created keeps the total as a number", () => {
    expect(read("supabase/functions/receipts/index.ts")).toMatch(/total: receipt\.total/);
  });
});

describe("Server analytics consent", () => {
  it("no function creates its own PostHog client; every event goes through captureWithConsent", () => {
    for (const { name, src } of functionSources) {
      expect(src, name).not.toContain("createPostHogClient");
      expect(src, name).not.toContain("posthog-node");
    }
  });

  it("the helper checks consent before it creates a client", () => {
    const helper = read("supabase/functions/_shared/posthog.ts");
    const body = helper.slice(helper.indexOf("export async function captureWithConsent"));
    expect(body.indexOf("lookupAnalyticsConsent(")).toBeGreaterThan(-1);
    expect(body.indexOf("lookupAnalyticsConsent(")).toBeLessThan(body.indexOf("createPostHogClient()"));
    expect(helper).toMatch(/enableExceptionAutocapture: false/);
  });

  it("only an explicit analytics_consent = true counts", () => {
    expect(hasAnalyticsConsentFlag({ analytics_consent: true })).toBe(true);
    expect(hasAnalyticsConsentFlag({ analytics_consent: false })).toBe(false);
    expect(hasAnalyticsConsentFlag({ analytics_consent: null })).toBe(false);
    expect(hasAnalyticsConsentFlag({ tier: "pro" })).toBe(false); // column missing
    expect(hasAnalyticsConsentFlag(null)).toBe(false);
  });

  it("a failed profile lookup means no consent", async () => {
    const db = { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: { message: "boom" } }) }) }) }) };
    expect(await lookupAnalyticsConsent(db, "u1")).toBe(false);
    const throwing = { from: () => { throw new Error("down"); } };
    expect(await lookupAnalyticsConsent(throwing, "u1")).toBe(false);
  });
});

describe("Founder push alerts", () => {
  it("ntfy messages carry a short user reference and plan, nothing else", () => {
    const body = buildNtfyBody("3f2b8c1e-5a7d-4e2f-9b1c-0d8e7f6a5b4c", "pro", "clicked Pro");
    expect(body).toBe("user 3f2b8c1e clicked Pro (plan: pro)");
  });

  it("shortRef can't leak an email even if one is passed by mistake", () => {
    expect(shortRef("jane.doe@example.com")).not.toContain("@");
    expect(shortRef("jane.doe@example.com")).not.toContain("jane.doe");
  });

  it("no function posts to ntfy.sh directly; they all go through the shared helper", () => {
    for (const { name, src } of functionSources) {
      expect(src, name).not.toContain("ntfy.sh/");
    }
  });

  it("notify-interest no longer puts the user's email in the push body", () => {
    expect(read("supabase/functions/notify-interest/index.ts")).not.toContain("user.email");
  });

  it("notify-signup does not log the raw webhook payload (it contains the email)", () => {
    expect(read("supabase/functions/notify-signup/index.ts")).not.toMatch(/JSON\.stringify\(payload\)/);
  });
});

describe("AI prompts and welcome email accuracy", () => {
  for (const fn of ["voice-parse", "text-parse"]) {
    it(`${fn} doesn't guess a rate for "plus HST" and uses a correct GST example`, () => {
      const src = read(`supabase/functions/${fn}/index.ts`);
      expect(src).not.toMatch(/"plus HST" → 13/);
      expect(src).not.toMatch(/"15% GST"/);
      expect(src).toMatch(/"5% GST" → 5/);
      expect(src).toMatch(/"plus HST", "plus tax"\), return null/);
    });
  }

  it("the welcome email doesn't promise a share link feature", () => {
    expect(read("supabase/functions/notify-signup/index.ts")).not.toMatch(/share link/i);
  });
});

describe("Function logs", () => {
  it("AI parse failures log the output length, not the client names and prices in it", () => {
    for (const fn of ["voice-parse", "text-parse"]) {
      const src = read(`supabase/functions/${fn}/index.ts`);
      expect(src, fn).not.toMatch(/console\.error\("LLaMA JSON parse failed:", extractJson/);
    }
  });
});

}); // Security
