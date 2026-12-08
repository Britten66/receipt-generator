# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: profile.spec.js >> Profile >> help button opens help modal
- Location: src/__tests__/e2e/profile.spec.js:37:3

# Error details

```
Test timeout of 60000ms exceeded.
```

```
Error: locator.click: Test timeout of 60000ms exceeded.
Call log:
  - waiting for locator('.sidebar-footer').getByRole('button', { name: /^help$/i })
    - locator resolved to <button class="sidebar-footer-btn">…</button>
  - attempting click action
    2 × waiting for element to be visible, enabled and stable
      - element is visible, enabled and stable
      - scrolling into view if needed
      - done scrolling
      - <section role="region" class="cb-banner" aria-labelledby="_r_0_" aria-describedby="_r_1_">…</section> intercepts pointer events
    - retrying click action
    - waiting 20ms
    2 × waiting for element to be visible, enabled and stable
      - element is visible, enabled and stable
      - scrolling into view if needed
      - done scrolling
      - <p id="_r_1_" class="cb-text">…</p> from <section role="region" class="cb-banner" aria-labelledby="_r_0_" aria-describedby="_r_1_">…</section> subtree intercepts pointer events
    - retrying click action
      - waiting 100ms
    - waiting for element to be visible, enabled and stable
    - element is visible, enabled and stable
    - scrolling into view if needed
    - done scrolling
    - <p id="_r_1_" class="cb-text">…</p> from <section role="region" class="cb-banner" aria-labelledby="_r_0_" aria-describedby="_r_1_">…</section> subtree intercepts pointer events
  - retrying click action
    - waiting 500ms
    - waiting for element to be visible, enabled and stable
    - element is visible, enabled and stable
    - scrolling into view if needed
    - done scrolling
    - <section role="region" class="cb-banner" aria-labelledby="_r_0_" aria-describedby="_r_1_">…</section> intercepts pointer events
  - retrying click action
    - waiting 500ms
    - waiting for element to be visible, enabled and stable
    - element is visible, enabled and stable
    - scrolling into view if needed
    - done scrolling
    - <p id="_r_1_" class="cb-text">…</p> from <section role="region" class="cb-banner" aria-labelledby="_r_0_" aria-describedby="_r_1_">…</section> subtree intercepts pointer events
  27 × retrying click action
       - waiting 500ms
       - waiting for element to be visible, enabled and stable
       - element is visible, enabled and stable
       - scrolling into view if needed
       - done scrolling
       - <button type="button" class="cb-btn">Accept all</button> from <section role="region" class="cb-banner" aria-labelledby="_r_0_" aria-describedby="_r_1_">…</section> subtree intercepts pointer events
     - retrying click action
       - waiting 500ms
       - waiting for element to be visible, enabled and stable
       - element is visible, enabled and stable
       - scrolling into view if needed
       - done scrolling
       - <button type="button" class="cb-btn">Accept all</button> from <section role="region" class="cb-banner" aria-labelledby="_r_0_" aria-describedby="_r_1_">…</section> subtree intercepts pointer events
     - retrying click action
       - waiting 500ms
       - waiting for element to be visible, enabled and stable
       - element is visible, enabled and stable
       - scrolling into view if needed
       - done scrolling
       - <section role="region" class="cb-banner" aria-labelledby="_r_0_" aria-describedby="_r_1_">…</section> intercepts pointer events
     - retrying click action
       - waiting 500ms
       - waiting for element to be visible, enabled and stable
       - element is visible, enabled and stable
       - scrolling into view if needed
       - done scrolling
       - <button type="button" class="cb-btn">Accept all</button> from <section role="region" class="cb-banner" aria-labelledby="_r_0_" aria-describedby="_r_1_">…</section> subtree intercepts pointer events
  - retrying click action
    - waiting 500ms
    - waiting for element to be visible, enabled and stable
    - element is visible, enabled and stable
    - scrolling into view if needed
    - done scrolling
    - <button type="button" class="cb-btn">Accept all</button> from <section role="region" class="cb-banner" aria-labelledby="_r_0_" aria-describedby="_r_1_">…</section> subtree intercepts pointer events
  - retrying click action
    - waiting 500ms

```

# Page snapshot

```yaml
- generic [ref=e2]:
  - generic [ref=e3]:
    - link "Skip to invoices" [ref=e4] [cursor=pointer]:
      - /url: "#main-content"
    - banner [ref=e5]:
      - generic [ref=e6]:
        - button "Dark" [ref=e7] [cursor=pointer]
        - button "Upgrade" [ref=e8] [cursor=pointer]:
          - generic [ref=e9]: Upgrade
        - button "Color themes , Pro feature" [ref=e10] [cursor=pointer]:
          - generic [ref=e12]: Color themes
          - generic [ref=e13]:
            - img [ref=e14]
            - generic [ref=e17]: Pro
            - generic [ref=e18]: ", Pro feature"
      - generic [ref=e19]: Tuesday, Dec 8
      - generic [ref=e20]:
        - button "Refer a friend" [ref=e21] [cursor=pointer]:
          - img [ref=e22]
        - button "Notifications" [ref=e26] [cursor=pointer]:
          - img [ref=e27]
        - button "User menu" [ref=e30] [cursor=pointer]:
          - generic [ref=e31]: A
      - region "What's new" [ref=e32]:
        - paragraph [ref=e33]: InvoicePrepper has a new look. Text is easier to read, it fits your phone better, and Billing, Help and Trash are in your account menu.
        - button "Got it" [ref=e34] [cursor=pointer]
    - complementary [ref=e35]:
      - generic [ref=e36]:
        - button "New Invoice" [ref=e37] [cursor=pointer]:
          - img [ref=e38]
          - generic [ref=e39]: New Invoice
        - button "New Quote" [ref=e40] [cursor=pointer]:
          - img [ref=e41]
          - generic [ref=e42]: New Quote
      - generic [ref=e43]:
        - generic [ref=e44]:
          - generic [ref=e45]: Revenue
          - generic [ref=e46]: $0.00
        - generic [ref=e47]:
          - generic [ref=e48]: Outstanding
          - generic [ref=e49]: $0.00
          - generic [ref=e50]: inc. tax
        - generic [ref=e51]:
          - generic [ref=e52]: Invoices
          - generic [ref=e53]: "0"
      - group "View" [ref=e54]:
        - generic [ref=e55]: View
        - button "All 0" [pressed] [ref=e56] [cursor=pointer]:
          - text: All
          - generic [ref=e57]: "0"
        - button "Draft 0" [ref=e58] [cursor=pointer]:
          - text: Draft
          - generic [ref=e59]: "0"
        - button "Sent 0" [ref=e60] [cursor=pointer]:
          - text: Sent
          - generic [ref=e61]: "0"
        - button "Paid 0" [ref=e62] [cursor=pointer]:
          - text: Paid
          - generic [ref=e63]: "0"
        - button "Voided 0" [ref=e64] [cursor=pointer]:
          - text: Voided
          - generic [ref=e65]: "0"
        - button "Quotes 0" [ref=e66] [cursor=pointer]:
          - text: Quotes
          - generic [ref=e67]: "0"
      - group "Reports" [ref=e68]:
        - generic [ref=e69]: Reports
        - button "GST/HST summary , Pro feature" [ref=e70] [cursor=pointer]:
          - text: GST/HST summary
          - generic [ref=e71]:
            - img [ref=e72]
            - generic [ref=e75]: Pro
            - generic [ref=e76]: ", Pro feature"
        - button "Insights , Pro feature" [ref=e77] [cursor=pointer]:
          - text: Insights
          - generic [ref=e78]:
            - img [ref=e79]
            - generic [ref=e82]: Pro
            - generic [ref=e83]: ", Pro feature"
        - button "Expenses , Pro feature" [ref=e84] [cursor=pointer]:
          - text: Expenses
          - generic [ref=e85]:
            - img [ref=e86]
            - generic [ref=e89]: Pro
            - generic [ref=e90]: ", Pro feature"
      - generic [ref=e91]:
        - button "Your business details, printed on your invoices" [ref=e92] [cursor=pointer]:
          - img [ref=e93]
          - generic [ref=e94]: Your business details
        - group "Account actions" [ref=e95]:
          - button "Billing" [ref=e96] [cursor=pointer]:
            - img [ref=e97]
            - generic [ref=e99]: Billing
          - button "Terms" [ref=e100] [cursor=pointer]:
            - img [ref=e101]
            - generic [ref=e104]: Terms
          - button "Trash, recently deleted invoices" [ref=e105] [cursor=pointer]:
            - img [ref=e106]
            - generic [ref=e109]: Trash
          - button "Help" [ref=e110] [cursor=pointer]:
            - img [ref=e111]
            - generic [ref=e114]: Help
    - main [ref=e115]:
      - generic [ref=e116]:
        - generic [ref=e117]: Good evening, autotester
        - generic [ref=e118]: "All: 0 documents"
        - button "Switch to card grid" [pressed] [ref=e119] [cursor=pointer]:
          - img [ref=e120]
      - status [ref=e127]:
        - text: Nothing here yet
        - paragraph [ref=e128]: Your invoices and quotes will show up here. Use New invoice to make your first one, it takes about a minute.
    - link "Send feedback" [ref=e129] [cursor=pointer]:
      - /url: https://tally.so/r/2EJZRM
      - text: Feedback
    - status
  - region "Your privacy choices" [ref=e130]:
    - heading "Your privacy choices" [active] [level=2] [ref=e131]
    - paragraph [ref=e132]:
      - text: We use strictly necessary storage to keep you signed in and to take payments. With your permission we would also use PostHog analytics (US servers) to see which features get used. Analytics stays off unless you turn it on.
      - link "Privacy policy" [ref=e133] [cursor=pointer]:
        - /url: /privacy.html
    - generic [ref=e134]:
      - button "Accept all" [ref=e135] [cursor=pointer]
      - button "Reject all" [ref=e136] [cursor=pointer]
      - button "Customize" [ref=e137] [cursor=pointer]
```

# Test source

```ts
  1  | /*
  2  |   E2E: Profile: open, fields, close
  3  |   Suite: Profile
  4  | */
  5  | 
  6  | import { test, expect } from "@playwright/test";
  7  | 
  8  | test.describe("Profile", () => {
  9  |   test.beforeEach(async ({ page }) => {
  10 |     await page.goto("/");
  11 |     await page.locator(".sidebar").waitFor({ timeout: 15000 });
  12 |   });
  13 | 
  14 |   test("profile button is visible in sidebar", async ({ page }) => {
  15 |     const btn = page.locator(".sidebar .sidebar-business");
  16 |     await expect(btn).toBeVisible();
  17 |   });
  18 | 
  19 |   test("clicking profile button opens modal", async ({ page }) => {
  20 |     await page.locator(".sidebar .sidebar-business").click();
  21 |     await expect(page.locator(".modal-title")).toContainText("Profile");
  22 |   });
  23 | 
  24 |   test("profile modal has business name field", async ({ page }) => {
  25 |     await page.locator(".sidebar .sidebar-business").click();
  26 |     await page.locator(".modal").waitFor();
  27 |     await expect(page.locator(".modal .field").first()).toBeVisible();
  28 |   });
  29 | 
  30 |   test("profile modal closes on Escape", async ({ page }) => {
  31 |     await page.locator(".sidebar .sidebar-business").click();
  32 |     await page.locator(".modal").waitFor();
  33 |     await page.keyboard.press("Escape");
  34 |     await expect(page.locator(".modal")).not.toBeVisible();
  35 |   });
  36 | 
  37 |   test("help button opens help modal", async ({ page }) => {
> 38 |     await page.locator(".sidebar-footer").getByRole("button", { name: /^help$/i }).click();
     |                                                                                    ^ Error: locator.click: Test timeout of 60000ms exceeded.
  39 |     await expect(page.locator(".win-modal")).toBeVisible();
  40 |   });
  41 | });
  42 | 
```