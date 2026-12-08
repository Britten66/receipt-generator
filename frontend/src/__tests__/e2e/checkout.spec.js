/*
  ══════════════════════════════════════════════════════════════════════════════
  E2E: upgrading, from the dashboard to the hand-off to Stripe
  File: e2e/checkout.spec.js
  ══════════════════════════════════════════════════════════════════════════════

  WHY THIS MATTERS:
  ─────────────────
  Paying is the one flow that must never break. These tests drive the real
  UI in a browser with a signed-in test account whose data is answered here
  (page.route), so they run anywhere without a password and never touch the
  live database or Stripe. They stop at the hand-off: they check exactly
  what the app asks stripe-checkout for (plan, month or year, USD or CAD,
  discount)
  and that the browser goes to the URL Stripe returns.

  The Stripe side itself (prices, webhook, tier update) is covered by the
  unit tests in security/stripe-*.test.js and by the post-deploy check in
  docs/compliance/LEGAL-ASSESSMENT-2026-12-06.md.

  WHAT WE VERIFY:
  ───────────────
  1. Free user who already had a trial: Upgrade, Get Pro, consent shows
     CAD $4.99, Continue sends { tier: pro, interval: month, currency: CAD,
     trial: false } and goes to Stripe
  2. Free user who can still get the free first month, yearly with the
     Community discount: the button reads "Get your first month free", the
     consent screen shows CAD $0.00 today and CAD $34.99 after, the box
     repeats the free period and renewal, and the request carries trial: true
     and the discount claim
  3. Someone in the US starts on USD: the plans and consent screens say USD
     $4.99, never CAD, and the request carries currency: USD
  4. The landing page's "Get your first month free" opens sign up
  5. On a phone, the account menu opens Billing

  The starting currency follows the browser's time zone (lib/billingCurrency.js),
  so each group of tests sets one rather than depending on the machine's.
  ══════════════════════════════════════════════════════════════════════════════
*/

/* global process, Buffer */ // Playwright specs run in Node.
import { test, expect } from "@playwright/test";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// The Supabase URL decides the browser storage key for the session.
function supabaseUrl() {
  if (process.env.VITE_SUPABASE_URL) return process.env.VITE_SUPABASE_URL;
  try {
    const env = fs.readFileSync(path.join(__dirname, "../../../.env"), "utf8");
    return env.match(/VITE_SUPABASE_URL=(\S+)/)?.[1] ?? null;
  } catch {
    return null;
  }
}

const SUPA = supabaseUrl();
const STRIPE_URL = "https://checkout.stripe.com/c/pay/e2e_test_session";
const USER_ID = "00000000-0000-4000-8000-0000000000e2";
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");

function fakeState() {
  const exp = Math.floor(Date.now() / 1000) + 86400;
  const created = new Date(Date.now() - 90 * 864e5).toISOString();
  const user = { id: USER_ID, aud: "authenticated", role: "authenticated", email: "e2e@example.com", created_at: created, app_metadata: { provider: "email" }, user_metadata: {} };
  const session = {
    access_token: `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: USER_ID, exp, role: "authenticated" })}.sig`,
    refresh_token: "r", token_type: "bearer", expires_in: 86400, expires_at: exp, user,
  };
  const profile = {
    user_id: USER_ID, email: "e2e@example.com", business_name: "E2E Plumbing", currency: "CAD",
    tier: "free", stripe_tier: "free", tax_rate: 0.15, tax_label: "HST", monthly_invoice_count: 1,
    legacy_unlimited_invoices: false, pro_grant_until: null, pro_trial_started_at: created,
    trial_days_left: 0, trial_available: false, pro_trial_ended: false,
    terms_version: null, privacy_version: null, terms_accepted_at: created, terms_agreed_at: created,
  };
  return { session, user, profile };
}

// Signs the test account in and answers every Supabase call. Returns the
// list of stripe-checkout request bodies the app sent.
async function signedIn(page, { trialAvailable = false } = {}) {
  test.skip(!SUPA, "VITE_SUPABASE_URL is not available");
  const host = new URL(SUPA).host;
  const ref = host.split(".")[0];
  const state = fakeState();
  if (trialAvailable) {
    state.profile.trial_available = true;
    state.profile.pro_trial_started_at = null;
  }
  // The consent screen must not interrupt: accept the current legal versions.
  const versions = await import("../../features/consent/legalVersions.js");
  state.profile.terms_version = versions.TERMS_VERSION;
  state.profile.privacy_version = versions.PRIVACY_VERSION;

  const checkoutBodies = [];
  await page.addInitScript(([key, session]) => {
    localStorage.setItem(key, JSON.stringify(session));
    localStorage.setItem("app_entered", "1");
    localStorage.setItem("whatsnew_2026_05_16", "1");
    localStorage.setItem("ip_cookie_consent", JSON.stringify({ version: 1, necessary: true, analytics: false, decided_at: new Date().toISOString() }));
  }, [`sb-${ref}-auth-token`, state.session]);

  await page.route(STRIPE_URL, (route) => route.fulfill({ contentType: "text/html", body: "<title>Stripe Checkout (test)</title><h1>Stripe Checkout (test)</h1>" }));
  await page.route((url) => url.host === host, async (route) => {
    const req = route.request();
    const p = new URL(req.url()).pathname;
    const json = (body) => route.fulfill({
      status: 200, contentType: "application/json",
      headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" },
      body: JSON.stringify(body),
    });
    if (req.method() === "OPTIONS") return json({});
    if (p.startsWith("/auth/v1/user")) return json(state.user);
    if (p.startsWith("/auth/v1/token")) return json(state.session);
    if (p === "/functions/v1/profile") return json(state.profile);
    if (p === "/functions/v1/receipts") return json([]);
    if (p === "/functions/v1/subscription-status") return json({ status: "free" });
    if (p === "/functions/v1/stripe-checkout") {
      checkoutBodies.push(JSON.parse(req.postData() || "{}"));
      return json({ url: STRIPE_URL });
    }
    if (p.startsWith("/rest/v1/profiles")) {
      const single = (req.headers()["accept"] || "").includes("vnd.pgrst.object");
      return json(single ? state.profile : [state.profile]);
    }
    if (p.startsWith("/rest/v1/")) return json([]);
    return json({});
  });
  // Analytics never loads without consent, but block its hosts outright as
  // well (by host: the app's own /src/lib/sentry.js must still load).
  await page.route((url) => /posthog|sentry\.io|ingest/.test(url.host), (route) => route.abort());
  return checkoutBodies;
}

test.describe("Checkout: dashboard to Stripe", () => {
  // A Canadian user: the plans screen starts on CAD.
  test.use({ timezoneId: "America/Halifax" });

  test("free user upgrades to Pro monthly and is sent to Stripe in CAD", async ({ page }) => {
    const bodies = await signedIn(page);
    await page.goto("/");
    await page.getByRole("button", { name: "Upgrade" }).first().click();
    await expect(page.getByRole("dialog", { name: /choose your plan/i })).toBeVisible();

    const getPro = page.getByRole("button", { name: /^get pro$/i });
    await getPro.scrollIntoViewIfNeeded();
    await expect(getPro).toBeInViewport();
    await getPro.click();

    const consent = page.getByRole("dialog").filter({ hasText: /continue to secure payment/i });
    await expect(consent).toContainText("CAD $4.99");
    await expect(consent).not.toContainText("CAD $0.00");
    const pay = page.getByRole("button", { name: /continue to secure payment/i });
    await expect(pay).toBeDisabled();
    await page.getByRole("checkbox", { name: /recurring monthly subscription/i }).check();
    await pay.click();

    await expect(page).toHaveURL(STRIPE_URL);
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toMatchObject({ tier: "pro", interval: "month", currency: "CAD", trial: false });
    expect(bodies[0].community_discount).toBeUndefined();
  });

  test("first month free, yearly with the Community discount, says what happens after", async ({ page }) => {
    const bodies = await signedIn(page, { trialAvailable: true });
    await page.goto("/");
    await page.getByRole("button", { name: "Upgrade" }).first().click();
    await page.getByRole("button", { name: /^yearly$/i }).click();
    await page.getByRole("checkbox", { name: /i qualify for the community discount/i }).check();
    await page.getByRole("combobox", { name: /your group/i }).selectOption("trades");
    await page.getByRole("checkbox", { name: /i confirm i qualify/i }).check();

    const getPro = page.getByRole("button", { name: /^get your first month free$/i });
    await getPro.scrollIntoViewIfNeeded();
    await getPro.click();

    const consent = page.getByRole("dialog").filter({ hasText: /continue to secure payment/i });
    await expect(consent).toContainText("Today: CAD $0.00");
    await expect(consent).toContainText("then CAD $34.99 a year until you cancel");
    await expect(consent).toContainText("renews automatically");
    await page.getByRole("checkbox", { name: /free for 30 days, then a recurring yearly subscription at CAD \$34\.99/i }).check();
    await page.getByRole("button", { name: /continue to secure payment/i }).click();

    await expect(page).toHaveURL(STRIPE_URL);
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toMatchObject({
      tier: "pro", interval: "year", currency: "CAD", trial: true,
      community_discount: { group: "trades", confirmed: true },
    });
  });
});

test.describe("Checkout in US dollars", () => {
  test.use({ timezoneId: "America/New_York", locale: "en-US" });

  test("someone in the US sees USD on every screen and is sent to Stripe in USD", async ({ page }) => {
    const bodies = await signedIn(page);
    await page.goto("/");
    await page.getByRole("button", { name: "Upgrade" }).first().click();
    const plans = page.getByRole("dialog", { name: /choose your plan/i });
    await expect(plans).toBeVisible();
    await expect(plans.getByRole("button", { name: "USD" })).toHaveAttribute("aria-pressed", "true");
    await expect(plans).toContainText("Billed in USD");

    const getPro = page.getByRole("button", { name: /^get pro$/i });
    await getPro.scrollIntoViewIfNeeded();
    await getPro.click();

    const consent = page.getByRole("dialog").filter({ hasText: /continue to secure payment/i });
    await expect(consent).toContainText("Pro: USD $4.99 / month");
    await expect(consent).toContainText("You will be charged USD $4.99 each month.");
    await expect(consent).not.toContainText("CAD");
    await page.getByRole("checkbox", { name: /recurring monthly subscription/i }).check();
    await page.getByRole("button", { name: /continue to secure payment/i }).click();

    await expect(page).toHaveURL(STRIPE_URL);
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toMatchObject({ tier: "pro", interval: "month", currency: "USD", trial: false });
  });
});

test.describe("Pro from the landing page, after signing in elsewhere", () => {
  test.use({ timezoneId: "America/Halifax" });

  // "Continue with Google" and the email confirmation link both reload the
  // app. The Pro choice is saved before that, so the person lands on the
  // plans, not an empty dashboard, and only once.
  test("coming back signed in opens the plans, then forgets the choice", async ({ page }) => {
    await signedIn(page);
    await page.addInitScript(() => {
      if (!sessionStorage.getItem("e2e_intent_set")) {
        sessionStorage.setItem("e2e_intent_set", "1");
        localStorage.setItem("pending_plan_intent", JSON.stringify({ plan: "pro", at: Date.now() }));
      }
    });
    await page.goto("/");
    await expect(page.getByRole("dialog", { name: /choose your plan/i })).toBeVisible();
    await expect.poll(() => page.evaluate(() => localStorage.getItem("pending_plan_intent"))).toBeNull();

    await page.getByRole("button", { name: "Close" }).first().click();
    await page.reload();
    await expect(page.getByRole("button", { name: "Upgrade" }).first()).toBeVisible();
    await expect(page.getByRole("dialog", { name: /choose your plan/i })).toHaveCount(0);
  });
});

test.describe("Trial: landing page", () => {
  test("Get your first month free opens sign up", async ({ page }) => {
    await page.route((url) => /posthog|sentry\.io|ingest/.test(url.host), (route) => route.abort());
    await page.goto("/");
    const trial = page.getByRole("button", { name: /^get your first month free$/i });
    await trial.scrollIntoViewIfNeeded();
    await trial.click();
    await expect(page.getByText("Create your account")).toBeVisible();
  });
});

test.describe("Billing: reachable on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("the account menu opens Billing", async ({ page }) => {
    await signedIn(page);
    await page.goto("/");
    await page.getByRole("button", { name: "User menu" }).click();
    await page.getByRole("menuitem", { name: "Billing" }).click();
    await expect(page.getByRole("dialog", { name: /billing/i })).toBeVisible();
  });
});
