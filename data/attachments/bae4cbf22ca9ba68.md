# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: billing.spec.js >> Billing >> clicking billing opens modal
- Location: src/__tests__/e2e/billing.spec.js:18:3

# Error details

```
Test timeout of 60000ms exceeded.
```

```
Error: locator.click: Test timeout of 60000ms exceeded.
Call log:
  - waiting for locator('.sidebar').getByText(/billing/i)
    - locator resolved to <span>Billing</span>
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
      - <section role="region" class="cb-banner" aria-labelledby="_r_0_" aria-describedby="_r_1_">…</section> intercepts pointer events
    - retrying click action
      - waiting 100ms
    - waiting for element to be visible, enabled and stable
    - element is visible, enabled and stable
    - scrolling into view if needed
    - done scrolling
    - <section role="region" class="cb-banner" aria-labelledby="_r_0_" aria-describedby="_r_1_">…</section> intercepts pointer events
  112 × retrying click action
        - waiting 500ms
        - waiting for element to be visible, enabled and stable
        - element is visible, enabled and stable
        - scrolling into view if needed
        - done scrolling
        - <div class="modal-backdrop">…</div> intercepts pointer events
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
      - generic [ref=e10]: Monday, Dec 7
      - generic [ref=e11]:
        - button "Refer a friend" [ref=e12] [cursor=pointer]:
          - img [ref=e13]
        - button "Notifications" [ref=e17] [cursor=pointer]:
          - img [ref=e18]
        - button "User menu" [ref=e21] [cursor=pointer]:
          - generic [ref=e22]: A
    - complementary [ref=e23]:
      - generic [ref=e24]:
        - button "New Invoice" [ref=e25] [cursor=pointer]:
          - img [ref=e26]
          - generic [ref=e27]: New Invoice
        - button "New Quote" [ref=e28] [cursor=pointer]:
          - img [ref=e29]
          - generic [ref=e30]: New Quote
      - generic [ref=e31]:
        - generic [ref=e32]:
          - generic [ref=e33]: Revenue
          - generic [ref=e34]: $0.00
        - generic [ref=e35]:
          - generic [ref=e36]: Outstanding
          - generic [ref=e37]: $0.00
          - generic [ref=e38]: inc. tax
        - generic [ref=e39]:
          - generic [ref=e40]: Invoices
          - generic [ref=e41]: "0"
      - group "View" [ref=e42]:
        - generic [ref=e43]: View
        - button "All 0" [pressed] [ref=e44] [cursor=pointer]:
          - text: All
          - generic [ref=e45]: "0"
        - button "Draft 0" [ref=e46] [cursor=pointer]:
          - text: Draft
          - generic [ref=e47]: "0"
        - button "Sent 0" [ref=e48] [cursor=pointer]:
          - text: Sent
          - generic [ref=e49]: "0"
        - button "Paid 0" [ref=e50] [cursor=pointer]:
          - text: Paid
          - generic [ref=e51]: "0"
        - button "Voided 0" [ref=e52] [cursor=pointer]:
          - text: Voided
          - generic [ref=e53]: "0"
        - button "Quotes 0" [ref=e54] [cursor=pointer]:
          - text: Quotes
          - generic [ref=e55]: "0"
      - generic [ref=e56]:
        - button "Add Business Profile" [ref=e57] [cursor=pointer]:
          - img [ref=e58]
          - text: Add Business Profile
        - group "Account actions" [ref=e59]:
          - button "Billing" [ref=e60] [cursor=pointer]:
            - img [ref=e61]
            - generic [ref=e63]: Billing
          - button "Terms" [ref=e64] [cursor=pointer]:
            - img [ref=e65]
            - generic [ref=e68]: Terms
          - button "Trash, recently deleted invoices" [ref=e69] [cursor=pointer]:
            - img [ref=e70]
            - generic [ref=e73]: Trash
          - button "Help" [ref=e74] [cursor=pointer]:
            - img [ref=e75]
            - generic [ref=e78]: Help
    - main [ref=e79]:
      - generic [ref=e80]:
        - generic [ref=e81]: Good evening, autotester
        - generic [ref=e82]: "All: 0 documents"
        - button "Switch to card grid" [pressed] [ref=e83] [cursor=pointer]:
          - img [ref=e84]
      - status [ref=e91]: Nothing here yet
    - link "Send feedback" [ref=e92] [cursor=pointer]:
      - /url: https://tally.so/r/2EJZRM
      - text: Feedback
    - status
  - dialog "Before you continue" [active] [ref=e94]:
    - heading "Before you continue" [level=2] [ref=e96]
    - generic [ref=e97]:
      - paragraph [ref=e98]: Our Terms or Privacy Policy have changed. Please review and confirm to keep using InvoicePrepper.
      - generic [ref=e99] [cursor=pointer]:
        - checkbox "I have read and agree to the Terms of Service and Privacy Policy . (required)" [ref=e100]
        - generic [ref=e101]:
          - text: I have read and agree to the
          - button "Terms of Service" [ref=e102]
          - text: and
          - button "Privacy Policy" [ref=e103]
          - text: . (required)
      - generic [ref=e104] [cursor=pointer]:
        - checkbox "I am 18 or older and using InvoicePrepper for business. (required)" [ref=e105]
        - generic [ref=e106]: I am 18 or older and using InvoicePrepper for business. (required)
    - button "Continue" [ref=e108] [cursor=pointer]
  - region "Your privacy choices" [ref=e109]:
    - heading "Your privacy choices" [level=2] [ref=e110]
    - paragraph [ref=e111]:
      - text: We use strictly necessary storage to keep you signed in and to take payments. With your permission we would also use PostHog analytics (US servers) to see which features get used. Analytics stays off unless you turn it on.
      - link "Privacy policy" [ref=e112] [cursor=pointer]:
        - /url: /privacy.html
    - generic [ref=e113]:
      - button "Accept all" [ref=e114] [cursor=pointer]
      - button "Reject all" [ref=e115] [cursor=pointer]
      - button "Customize" [ref=e116] [cursor=pointer]
```

# Test source

```ts
  1  | /*
  2  |   E2E: Billing: open modal, plan display, close
  3  |   Suite: Billing
  4  | */
  5  | 
  6  | import { test, expect } from "@playwright/test";
  7  | 
  8  | test.describe("Billing", () => {
  9  |   test.beforeEach(async ({ page }) => {
  10 |     await page.goto("/");
  11 |     await page.locator(".sidebar").waitFor({ timeout: 15000 });
  12 |   });
  13 | 
  14 |   test("billing link is visible in sidebar", async ({ page }) => {
  15 |     await expect(page.locator(".sidebar").getByText(/billing/i)).toBeVisible();
  16 |   });
  17 | 
  18 |   test("clicking billing opens modal", async ({ page }) => {
> 19 |     await page.locator(".sidebar").getByText(/billing/i).click();
     |                                                          ^ Error: locator.click: Test timeout of 60000ms exceeded.
  20 |     await expect(page.locator(".modal-title")).toContainText("Billing");
  21 |   });
  22 | 
  23 |   test("billing modal shows current plan", async ({ page }) => {
  24 |     await page.locator(".sidebar").getByText(/billing/i).click();
  25 |     await page.locator(".modal").waitFor();
  26 |     await expect(page.locator(".modal")).toContainText(/free|pro|voice/i);
  27 |   });
  28 | 
  29 |   test("billing modal closes on Escape", async ({ page }) => {
  30 |     await page.locator(".sidebar").getByText(/billing/i).click();
  31 |     await page.locator(".modal").waitFor();
  32 |     await page.keyboard.press("Escape");
  33 |     await expect(page.locator(".modal")).not.toBeVisible();
  34 |   });
  35 | 
  36 |   test("trash button opens recently deleted modal", async ({ page }) => {
  37 |     await page.locator(".trash-btn").click();
  38 |     await expect(page.locator(".modal")).toBeVisible();
  39 |   });
  40 | });
  41 | 
```