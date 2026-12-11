/*
  ══════════════════════════════════════════════════════════════════════════════
  SECURITY / LEGAL TEST: the privacy policy covers what the app collects
  File: security/privacy-policy-coverage.test.js
  ══════════════════════════════════════════════════════════════════════════════

  WHY THIS MATTERS:
  ─────────────────
  PIPEDA expects the policy to say what is collected, why, how long it is
  kept and how to get it removed. The December release added a voice
  waitlist (emails from people without accounts), a GST/HST number and
  payment terms on the profile, and a Try page that keeps a draft in the
  browser. Each must be in the policy, and the policy's promises must be
  backed by the code: the 12 month waitlist limit by a scheduled delete.

  WHAT WE VERIFY:
  ───────────────
  1. The page's "Last updated" date is the version new users accept
  2. Collection, purpose, retention and rights all mention the waitlist
  3. Tax number, payment terms and the Try page draft are disclosed
  4. Migration 031 deletes waitlist rows after 12 months, as promised
  5. The waitlist form's small print makes the same promise
  6. The security policy lets Sentry error reports through
  ══════════════════════════════════════════════════════════════════════════════
*/

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PRIVACY_VERSION, TERMS_VERSION } from "../../features/consent/legalVersions.js";
import { MAX_AGE_MS } from "../../features/try/tryDraft.js";

// jsdom resolves relative URLs against localhost, so use path functions.
const HERE = dirname(fileURLToPath(import.meta.url));
const FRONTEND = resolve(HERE, "../../..");
const REPO = resolve(FRONTEND, "..");
const read = (file) => readFileSync(resolve(FRONTEND, file), "utf8");

const privacyDoc = new DOMParser().parseFromString(read("public/privacy.html"), "text/html");
// The policy's sections by their heading number, as plain text.
function section(number) {
  const heading = [...privacyDoc.querySelectorAll("#legal-body h2")]
    .find((h) => h.textContent.trim().startsWith(`${number}.`));
  if (!heading) throw new Error(`No section ${number} in privacy.html`);
  return heading.parentElement.textContent.replace(/\s+/g, " ");
}

describe("Privacy policy: versions", () => {
  it("shows the same date that new users are recorded as accepting", () => {
    const meta = privacyDoc.querySelector(".meta").textContent;
    expect(meta).toContain(`Last updated: ${PRIVACY_VERSION}`);
  });

  it("the Terms page also matches its recorded version", () => {
    const terms = new DOMParser().parseFromString(read("public/terms.html"), "text/html");
    expect(terms.querySelector(".meta").textContent).toContain(`Last updated: ${TERMS_VERSION}`);
  });
});

describe("Privacy policy: the waitlist is disclosed end to end", () => {
  it("says what is collected from people who join", () => {
    const s = section(3);
    expect(s).toMatch(/Waitlists \(no account needed\)/);
    expect(s).toMatch(/email address/);
    expect(s).toMatch(/exact words you agreed to/);
  });

  it("says the email is used once, for that feature only", () => {
    expect(section(4)).toMatch(/email you once when a feature you joined the waitlist for is ready, and for nothing else/);
  });

  it("names where it is stored, who sends it, and what the owner's alert contains", () => {
    const s = section(7);
    expect(s).toMatch(/Supabase:.*waitlist signups/);
    expect(s).toMatch(/Resend:.*waitlist/);
    expect(s).toMatch(/ntfy\.sh:.*joins a waitlist.*never an email address/);
  });

  it("says how long it is kept, including the 12 month limit", () => {
    const s = section(11);
    expect(s).toMatch(/Waitlist signups:.*then deleted/);
    expect(s).toMatch(/12 months/);
  });

  it("says how to get off the list", () => {
    expect(section(12)).toMatch(/Waitlists:.*email us and we will delete your signup/);
  });
});

describe("Privacy policy: other December additions", () => {
  it("lists the tax number and payment terms in the business profile", () => {
    const s = section(3);
    expect(s).toMatch(/GST\/HST or other tax number/);
    expect(s).toMatch(/default payment terms/);
  });

  it("explains the Try page draft and how long the browser keeps it", () => {
    expect(section(3)).toMatch(/Try page:.*stays in your browser/);
    expect(section(14)).toMatch(/Try page draft:.*up to one day/);
    expect(section(11)).toMatch(/Try page drafts:.*up to one day/);
    // "One day" in the policy is the limit the code actually applies.
    expect(MAX_AGE_MS).toBe(24 * 60 * 60 * 1000);
  });
});

describe("The policy's promises are backed by code", () => {
  it("migration 031 deletes waitlist signups older than 12 months, every day", () => {
    const sql = readFileSync(resolve(REPO, "supabase/migrations/031_waitlist_retention.sql"), "utf8");
    expect(sql).toMatch(/cron\.schedule\(\s*'waitlist-retention-daily',\s*'30 14 \* \* \*'/);
    expect(sql).toMatch(/DELETE FROM public\.waitlist_signups WHERE consent_at < now\(\) - interval '12 months'/);
    // Re-running the file must replace the job, not add a second one.
    expect(sql).toMatch(/cron\.unschedule\(jobid\) FROM cron\.job WHERE jobname = 'waitlist-retention-daily'/);
  });

  it("the waitlist form tells people the same thing the policy does", () => {
    const voice = read("public/voice-invoicing.html");
    expect(voice).toMatch(/only for this one message, then delete it, and never keep it more than 12 months/);
    expect(voice).toMatch(/href="https:\/\/invoiceprepper\.com\/privacy"/);
  });
});

describe("Security policy: error reports can reach Sentry", () => {
  it("connect-src allows Sentry's ingest hosts, default and US region", () => {
    const csp = read("public/_headers").split("\n").find((l) => l.includes("Content-Security-Policy:"));
    const connect = csp.split(";").map((d) => d.trim()).find((d) => d.startsWith("connect-src "));
    expect(connect).toContain("https://*.ingest.sentry.io");
    expect(connect).toContain("https://*.ingest.us.sentry.io");
  });
});
