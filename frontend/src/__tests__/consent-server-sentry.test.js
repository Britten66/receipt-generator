// @vitest-environment node
// esbuild refuses to run under jsdom (its TextEncoder fails a sanity check), and nothing here needs a DOM.
/*
  Server-side consent validation and Sentry scrubbing.

  The profile edge function is Deno TypeScript, so instead of copying its
  logic here (and letting the copy drift), the consent helpers are cut out
  of the real file, transpiled with esbuild and run directly. If the
  markers below move, this test fails loudly rather than testing nothing.
*/

import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { transformSync } from "esbuild";

vi.mock("@sentry/react", () => ({ init: vi.fn() }));
import { scrubEvent, scrubBreadcrumb } from "../lib/sentry.js";

const here = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(resolve(here, "../../../supabase/functions/profile/index.ts"), "utf8");

function loadConsentHelpers() {
  const strStart = src.indexOf("function str(");
  const strEnd = src.indexOf("// URL fields");
  const start = src.indexOf("const CONSENT_FIELDS");
  const end = src.indexOf("// If the user has an active referral grant");
  if ([strStart, strEnd, start, end].some((i) => i === -1)) throw new Error("profile/index.ts markers moved");
  const ts = src.slice(strStart, strEnd) + src.slice(start, end) + "\nreturn { applyConsentFields };";
  const js = transformSync(ts, { loader: "ts" }).code;
  return new Function(js)();
}

const { applyConsentFields } = loadConsentHelpers();

function run(body) {
  const payload = {};
  const error = applyConsentFields(body, payload);
  return { error, payload };
}

describe("Privacy and consent", () => {
  describe("Profile consent fields", () => {
    it("accepts a complete signup record", () => {
      const before = Date.now();
      const now = new Date().toISOString();
      const { error, payload } = run({
        terms_version: "2026-10-12", privacy_version: "2026-10-12",
        terms_accepted_at: now, age_attested_at: now,
        marketing_consent: true, marketing_consent_at: now,
        marketing_consent_wording: "Send me occasional emails.", marketing_consent_source: "signup",
      });
      expect(error).toBeNull();
      expect(payload.marketing_consent).toBe(true);
      expect(Date.parse(payload.terms_accepted_at)).toBeGreaterThanOrEqual(before);
    });

    it("never keeps a client timestamp, even a plausible one", () => {
      const { payload } = run({ age_attested_at: new Date(Date.now() - 60_000).toISOString() });
      expect(Date.parse(payload.age_attested_at)).toBeGreaterThan(Date.now() - 5_000);
    });

    it("accepts reprompt as a marketing source", () => {
      expect(run({ marketing_consent: true, marketing_consent_wording: "x", marketing_consent_source: "reprompt" }).error).toBeNull();
    });

    it("stores the analytics choice as a strict boolean with server time", () => {
      const before = Date.now();
      const { error, payload } = run({ analytics_consent: true, analytics_consent_at: "2001-01-01T00:00:00Z" });
      expect(error).toBeNull();
      expect(payload.analytics_consent).toBe(true);
      expect(Date.parse(payload.analytics_consent_at)).toBeGreaterThanOrEqual(before);
      expect(run({ analytics_consent: "true" }).error).toMatch(/analytics_consent/);
    });

    it("rejects a non-boolean marketing_consent instead of coercing it", () => {
      expect(run({ marketing_consent: "yes" }).error).toMatch(/marketing_consent/);
      expect(run({ marketing_consent: 1 }).error).toMatch(/marketing_consent/);
    });

    it("refuses a marketing yes without the wording that was shown", () => {
      expect(run({ marketing_consent: true }).error).toMatch(/wording/);
    });

    it("rejects malformed versions and unknown sources", () => {
      expect(run({ terms_version: "<script>" }).error).toMatch(/terms_version/);
      expect(run({ terms_version: "x".repeat(40) }).error).toMatch(/terms_version/);
      expect(run({ marketing_consent_source: "import" }).error).toMatch(/source/);
    });

    it("caps the stored wording length", () => {
      const { payload } = run({ marketing_consent: false, marketing_consent_wording: "a".repeat(2000) });
      expect(payload.marketing_consent_wording.length).toBe(500);
    });

    it("replaces a backdated or garbage timestamp with server time", () => {
      const before = Date.now();
      const { payload } = run({ terms_accepted_at: "2001-01-01T00:00:00Z", age_attested_at: "not a date" });
      expect(Date.parse(payload.terms_accepted_at)).toBeGreaterThanOrEqual(before);
      expect(Date.parse(payload.age_attested_at)).toBeGreaterThanOrEqual(before);
    });

    it("ignores nulls so an existing record cannot be erased", () => {
      const { error, payload } = run({ terms_accepted_at: null, marketing_consent: null, terms_version: null });
      expect(error).toBeNull();
      expect(payload).toEqual({});
    });
  });

  describe("Sentry scrubbing", () => {
    it("drops request bodies, cookies and query strings", () => {
      const out = scrubEvent({
        request: { url: "https://x.test/profile?email=a@b.co", data: '{"customer_name":"Jane"}', cookies: "c=1", headers: { a: "b" } },
      });
      expect(out.request.data).toBeUndefined();
      expect(out.request.cookies).toBeUndefined();
      expect(out.request.headers).toBeUndefined();
      expect(out.request.url).toBe("https://x.test/profile");
    });

    it("removes emails, phone numbers and amounts from messages", () => {
      const out = scrubEvent({
        message: "Failed for jane@client.ca, call 902-555-1234 about $1,250.00",
        exception: { values: [{ type: "Error", value: "send to bob@x.com failed" }] },
      });
      expect(out.message).toBe("Failed for [email], call [phone] about [amount]");
      expect(out.exception.values[0].value).toBe("send to [email] failed");
    });

    it("filters invoice fields wherever they appear in extra data", () => {
      const out = scrubEvent({
        extra: { receipt: { customer_name: "Jane", notes: "gate code 1234", line_items: [{ description: "Tile" }], id: "r1" } },
        user: { id: "u1", email: "a@b.co", ip_address: "1.2.3.4" },
      });
      expect(out.extra.receipt.customer_name).toBe("[Filtered]");
      expect(out.extra.receipt.notes).toBe("[Filtered]");
      expect(out.extra.receipt.line_items).toBe("[Filtered]");
      expect(out.extra.receipt.id).toBe("r1");
      expect(out.user).toEqual({ id: "u1" });
    });

    it("drops typing breadcrumbs and logged objects", () => {
      expect(scrubBreadcrumb({ category: "ui.input", message: "input#customer" })).toBeNull();
      const crumb = scrubBreadcrumb({ category: "console", message: "saved for a@b.co", data: { arguments: [{ total: 5 }] } });
      expect(crumb.message).toBe("saved for [email]");
      expect(crumb.data.arguments).toBeUndefined();
    });

    it("keeps dates and browser names intact so reports stay useful", () => {
      const out = scrubEvent({ message: "failed on 2026-10-12", contexts: { browser: { name: "Chrome" } } });
      expect(out.message).toBe("failed on 2026-10-12");
      expect(out.contexts.browser.name).toBe("Chrome");
    });
  });
});
