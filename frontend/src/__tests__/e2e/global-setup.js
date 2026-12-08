/*
  global-setup.js: Runs once before all Playwright tests.
  Logs in with the test account and saves the session to disk.
  All dashboard tests reuse this session: no login in every test.
*/

import { chromium } from "@playwright/test";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const AUTH_FILE = path.join(__dirname, ".auth/user.json");

export default async function globalSetup() {
  const email    = process.env.TEST_EMAIL;
  const password = process.env.TEST_PASSWORD;

  if (!email || !password) {
    console.warn(
      "TEST_EMAIL and TEST_PASSWORD not set: skipping auth setup. " +
      "Dashboard project tests will be skipped, public project tests will still run."
    );
    return;
  }

  // CI uses the runner's preinstalled Chrome (bundled Chromium is not
  // downloaded there); local runs use bundled Chromium.
  const browser = await chromium.launch(process.env.CI ? { channel: "chrome" } : {});
  const page    = await browser.newPage();
  // Browser errors, so a failure here says why (never includes the email or password).
  const consoleErrors = [];
  page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text().slice(0, 200)); });
  page.on("pageerror", (e) => consoleErrors.push(`pageerror: ${String(e.message).slice(0, 200)}`));

  await page.goto("http://localhost:5173");

  // Open sign in modal
  await page.getByRole("button", { name: /^sign in$/i }).click();
  await page.getByText("Welcome back").waitFor();

  // Fill credentials and submit
  await page.fill("#auth-email",    email);
  await page.fill("#auth-password", password);
  await page.getByRole("button", { name: /^sign in$/i }).last().click();

  // Dismiss welcome modal if it appears (shows on first login)
  try {
    const welcome = page.locator(".welcome-modal, [class*='welcome']").first();
    await welcome.waitFor({ timeout: 5000 });
    await page.keyboard.press("Escape");
  } catch {
    // No welcome modal: continue
  }

  // The one-time consent screen (shown after a Terms update) has more than
  // one required box: the Terms and the age and business-use statement.
  // Tick every box in it, continue, and wait for it to close, or every
  // dashboard test after this is blocked behind it.
  try {
    await page.getByText("Before you continue").waitFor({ timeout: 5000 });
    const consent = page.getByRole("dialog").filter({ hasText: "Before you continue" });
    for (const box of await consent.locator("input[type='checkbox']").all()) await box.check();
    await consent.getByRole("button", { name: /continue/i }).click();
    await page.getByText("Before you continue").waitFor({ state: "hidden", timeout: 10000 });
  } catch {
    // No consent modal: continue
  }

  // Wait for dashboard shell. If it never shows, report what is on screen
  // instead (sign-in error text, which dialog is open, browser errors), so
  // the CI log explains the failure. No credentials are ever printed.
  try {
    await page.locator(".app-shell, .sidebar").first().waitFor({ timeout: 20000 });
  } catch (err) {
    const visible = async (loc) => loc.isVisible().catch(() => false);
    const alerts = await page.locator("[role='alert'], .auth-error, .form-error").allInnerTexts().catch(() => []);
    const dialogs = await page.getByRole("dialog").allInnerTexts().catch(() => []);
    console.log("GLOBAL SETUP DIAGNOSTICS");
    console.log("  url:", page.url().replace(/[?#].*$/, ""));
    console.log("  sign-in box still open:", await visible(page.getByText("Welcome back")));
    console.log("  consent screen open:", await visible(page.getByText("Before you continue")));
    console.log("  landing page showing:", await visible(page.locator(".lv2-hero")));
    console.log("  alerts:", JSON.stringify(alerts.map((a) => a.slice(0, 160))));
    console.log("  dialogs:", JSON.stringify(dialogs.map((d) => d.replace(/\s+/g, " ").slice(0, 160))));
    console.log("  browser errors:", JSON.stringify(consoleErrors.slice(0, 8)));
    await browser.close();
    throw err;
  }

  // Answer the cookie banner once (Reject all, the privacy-friendly choice),
  // so the saved session has a decision and the banner does not cover the
  // bottom of the screen (Trash, Help) in every dashboard test.
  const rejectAll = page.getByRole("button", { name: /reject all/i });
  // It can appear a moment after the dashboard, so wait briefly for it.
  const bannerShown = await rejectAll
    .waitFor({ state: "visible", timeout: 5000 })
    .then(() => true, () => false);
  if (bannerShown) {
    await rejectAll.click();
    await rejectAll.waitFor({ state: "hidden", timeout: 5000 }).catch(() => {});
  }

  // Save session
  await page.context().storageState({ path: AUTH_FILE });
  await browser.close();
}
