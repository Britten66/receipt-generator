/*
  SECURITY TEST: Commercial email consent, unsubscribe and sender identification
  File: security/data-email-consent.test.js

  WHY THIS MATTERS:
  CASL needs express consent, sender identification (name, mailing address,
  contact) and a working unsubscribe on every commercial email. The referral
  broadcast had none of these. All Resend sends now go through
  supabase/functions/_shared/email.ts, which looks consent up itself and adds
  the footer and List-Unsubscribe headers. Invoice emails stay transactional
  but must name the vendor.

  The shared module has no Deno calls at import time, so we import it here
  and run the real functions with a stubbed Deno.env and fetch.
*/

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { Buffer } from "node:buffer";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import {
  createUnsubscribeToken,
  verifyUnsubscribeToken,
  hasMarketingConsent,
  sendCommercialEmail,
  sendTransactionalEmail,
} from "../../../../supabase/functions/_shared/email.ts";

// Repo root, four levels up from this file. path.resolve rather than
// new URL(..., import.meta.url): Vite rewrites that pattern into an asset glob.
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const root = (p) => resolve(REPO_ROOT, p);
const read = (p) => readFileSync(root(p), "utf8");

const USER_ID = "3f2b8c1e-5a7d-4e2f-9b1c-0d8e7f6a5b4c";
const SECRET = "test-unsubscribe-secret";

function stubDeno(env) {
  globalThis.Deno = { env: { get: (k) => env[k] } };
}

// Minimal fake of the supabase-js query chain used by lookupMarketingConsent.
function fakeAdmin(profile) {
  return {
    from: () => ({
      select: () => ({
        eq: () => ({ maybeSingle: async () => ({ data: profile, error: null }) }),
      }),
    }),
  };
}

describe("Security", () => {

describe("Unsubscribe tokens", () => {
  it("a token verifies back to the same user id", async () => {
    const token = await createUnsubscribeToken(USER_ID, SECRET);
    expect(await verifyUnsubscribeToken(token, SECRET)).toBe(USER_ID);
  });

  it("a token signed with a different secret is rejected", async () => {
    const token = await createUnsubscribeToken(USER_ID, "other-secret");
    expect(await verifyUnsubscribeToken(token, SECRET)).toBeNull();
  });

  it("swapping in another user id invalidates the signature", async () => {
    const token = await createUnsubscribeToken(USER_ID, SECRET);
    const otherId = Buffer.from("aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee").toString("base64url");
    const forged = `${otherId}.${token.split(".")[1]}`;
    expect(await verifyUnsubscribeToken(forged, SECRET)).toBeNull();
  });

  it("garbage and empty tokens are rejected", async () => {
    expect(await verifyUnsubscribeToken("", SECRET)).toBeNull();
    expect(await verifyUnsubscribeToken("abc", SECRET)).toBeNull();
    expect(await verifyUnsubscribeToken("a.b", SECRET)).toBeNull();
  });
});

describe("Marketing consent check", () => {
  it("marketing_consent true is consent", () => {
    expect(hasMarketingConsent({ marketing_consent: true, email_marketing_ok: false })).toBe(true);
  });

  it("legacy rows with NULL marketing_consent are not consent, even if the pre-checked flag is true", () => {
    expect(hasMarketingConsent({ marketing_consent: null, email_marketing_ok: true })).toBe(false);
  });

  it("falls back to email_marketing_ok only when the new column does not exist", () => {
    expect(hasMarketingConsent({ email_marketing_ok: true })).toBe(true);
    expect(hasMarketingConsent({ email_marketing_ok: false })).toBe(false);
  });

  it("no profile means no consent", () => {
    expect(hasMarketingConsent(null)).toBe(false);
  });
});

describe("Commercial email sending", () => {
  let fetchMock;
  beforeEach(() => {
    fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ id: "em_1" }) });
    globalThis.fetch = fetchMock;
    stubDeno({
      RESEND_API_KEY: "re_test",
      UNSUBSCRIBE_SECRET: SECRET,
      BUSINESS_MAILING_ADDRESS: "123 Test St, Halifax NS",
      SUPABASE_URL: "https://example.supabase.co",
    });
  });
  afterEach(() => { delete globalThis.Deno; });

  const msg = { userId: USER_ID, to: "user@example.com", subject: "Hi", html: "<html><body><p>Hello</p></body></html>" };

  it("does not send to a user without marketing consent", async () => {
    const res = await sendCommercialEmail(fakeAdmin({ marketing_consent: false }), msg);
    expect(res.skipped).toBe("no_consent");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends with List-Unsubscribe and one-click headers when consent is given", async () => {
    const res = await sendCommercialEmail(fakeAdmin({ marketing_consent: true }), msg);
    expect(res.ok).toBe(true);
    const payload = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(payload.headers["List-Unsubscribe"]).toMatch(/^<https:\/\/example\.supabase\.co\/functions\/v1\/unsubscribe\?token=/);
    expect(payload.headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
  });

  it("adds sender name, business, mailing address, support email and unsubscribe link to the body", async () => {
    await sendCommercialEmail(fakeAdmin({ marketing_consent: true }), msg);
    const { html } = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(html).toContain("Christopher Britten");
    expect(html).toContain("InvoicePrepper");
    expect(html).toContain("123 Test St, Halifax NS");
    expect(html).toContain("support@invoiceprepper.com");
    // The body link goes to our static page, not straight to the function,
    // so a link scanner opening it changes nothing.
    expect(html).toMatch(/https:\/\/invoiceprepper\.com\/unsubscribe\?token=/);
    expect(html).not.toMatch(/functions\/v1\/unsubscribe/);
  });

  it("refuses to send without a mailing address or unsubscribe secret", async () => {
    stubDeno({ RESEND_API_KEY: "re_test", SUPABASE_URL: "https://example.supabase.co" });
    const res = await sendCommercialEmail(fakeAdmin({ marketing_consent: true }), msg);
    expect(res.ok).toBe(false);
    expect(res.skipped).toBe("misconfigured");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("Transactional invoice email", () => {
  afterEach(() => { delete globalThis.Deno; });

  it("refuses to send an invoice email with no identifiable sender", async () => {
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock;
    stubDeno({ RESEND_API_KEY: "re_test" });
    const res = await sendTransactionalEmail({ from: "InvoicePrepper <invoices@invoiceprepper.com>", to: "c@example.com", subject: "s", html: "h", senderName: "  " });
    expect(res.ok).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("send-invoice goes through the shared helper and names the vendor", () => {
    const src = read("supabase/functions/send-invoice/index.ts");
    expect(src).toContain("sendTransactionalEmail(");
    expect(src).toMatch(/senderName,/);
    expect(src).not.toContain("api.resend.com");
  });
});

describe("Unsubscribe endpoint", () => {
  const src = read("supabase/functions/unsubscribe/index.ts");
  const getBranch = src.slice(src.indexOf('if (req.method === "GET")'), src.indexOf('if (req.method !== "POST")'));

  it("needs no login: it never asks for a user session", () => {
    expect(src).not.toContain("auth.getUser");
    expect(src).toContain("verifyUnsubscribeToken");
  });

  it("withdraws consent on POST and keeps the original opt-in record", () => {
    expect(src).toMatch(/marketing_consent:\s*false/);
    expect(src).toMatch(/email_marketing_ok:\s*false/);
    expect(src).toContain("marketing_consent_withdrawn_at");
    expect(src).not.toMatch(/marketing_consent_at:/);
  });

  it("a GET changes nothing: it returns plain text pointing to the page", () => {
    expect(getBranch.length).toBeGreaterThan(0);
    expect(getBranch).not.toContain("withdrawConsent");
    expect(getBranch).toContain("text/plain");
    expect(getBranch).toContain("unsubscribePageUrl");
  });

  it("accepts the token from the query string (RFC 8058 one-click) or a JSON body (the page)", () => {
    expect(src).toMatch(/searchParams\.get\("token"\)/);
    expect(src).toMatch(/body\?\.token/);
  });

  it("answers CORS preflight so the page on invoiceprepper.com can POST", () => {
    expect(src).toContain("getCorsHeaders(origin)");
    expect(src).toMatch(/req\.method === "OPTIONS"/);
    expect(read("supabase/functions/_shared/cors.ts")).toContain('"https://invoiceprepper.com"');
  });

  it("is deployed without gateway JWT checks", () => {
    expect(read("supabase/config.toml")).toMatch(/\[functions\.unsubscribe\]\s*\n(#.*\n)?verify_jwt = false/);
  });
});

describe("Unsubscribe page", () => {
  const page = read("frontend/public/unsubscribe.html");

  it("only unsubscribes when the button is pressed, never on page load", () => {
    expect(page).toMatch(/addEventListener\("click"/);
    const beforeClick = page.slice(0, page.indexOf('addEventListener("click"'));
    expect(beforeClick).not.toContain("fetch(");
  });

  it("POSTs the token from the URL to the unsubscribe function", () => {
    expect(page).toMatch(/searchParams|URLSearchParams/);
    expect(page).toMatch(/method: "POST"/);
    expect(page).toContain("/functions/v1/unsubscribe");
  });

  it("is kept out of search results and doesn't leak the token as a referrer", () => {
    expect(page).toMatch(/<meta name="robots" content="noindex/);
    expect(page).toMatch(/<meta name="referrer" content="no-referrer"/);
  });

  it("announces the result to screen readers", () => {
    expect(page).toMatch(/role="status"/);
  });

  it("uses no m-dashes", () => {
    expect(page).not.toContain("\u2014");
  });
});

describe("Referral broadcast", () => {
  it("is sent through sendCommercialEmail, never straight to Resend", () => {
    const src = read("supabase/functions/send-broadcast/index.ts");
    expect(src).toContain("sendCommercialEmail(");
    expect(src).toContain("hasMarketingConsent");
    expect(src).not.toContain("api.resend.com");
  });

  it("defaults to a dry run so a stray call can't mail everyone", () => {
    expect(read("supabase/functions/send-broadcast/index.ts")).toMatch(/dry_run !== false/);
  });

  it("the human-readable template carries sender ID, address and unsubscribe placeholders", () => {
    const tpl = read("docs/referrals/email-template.html");
    expect(tpl).toContain("Christopher Britten");
    expect(tpl).toContain("{{MAILING_ADDRESS}}");
    expect(tpl).toContain("{{UNSUBSCRIBE_URL}}");
    expect(tpl).toContain("support@invoiceprepper.com");
  });
});

}); // Security
