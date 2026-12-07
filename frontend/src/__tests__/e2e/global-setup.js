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

  // Wait for dashboard shell
  await page.locator(".app-shell, .sidebar").first().waitFor({ timeout: 20000 });

  // Save session
  await page.context().storageState({ path: AUTH_FILE });
  await browser.close();
}
