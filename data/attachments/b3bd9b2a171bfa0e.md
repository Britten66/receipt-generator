# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: profile.spec.js >> Profile >> clicking profile button opens modal
- Location: src/__tests__/e2e/profile.spec.js:19:3

# Error details

```
Error: expect(locator).toContainText(expected) failed

Locator: locator('.modal-title')
Expected substring: "Profile"
Error: strict mode violation: locator('.modal-title') resolved to 2 elements:
    1) <span id="_r_7_" class="modal-title">New Quote</span> aka getByLabel('New Quote').getByText('New Quote')
    2) <h2 id="_r_c_" class="modal-title">Before you continue</h2> aka getByRole('heading', { name: 'Before you continue' })

Call log:
  - Expect "toContainText" with timeout 5000ms
  - waiting for locator('.modal-title')
    4 × locator resolved to <span id="_r_7_" class="modal-title">New Quote</span>
      - unexpected value "New Quote"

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
        - generic [ref=e81]: Good afternoon, autotester
        - generic [ref=e82]: "All: 0 documents"
        - button "Switch to card grid" [pressed] [ref=e83] [cursor=pointer]:
          - img [ref=e84]
      - status [ref=e91]: Nothing here yet
    - dialog "New Quote" [ref=e93]:
      - generic [ref=e94]:
        - generic [ref=e95]: New Quote
        - button "Close" [ref=e96] [cursor=pointer]: ✕
      - generic [ref=e97]:
        - generic [ref=e98]:
          - generic [ref=e99]: Document Type
          - group "Document Type" [ref=e100]:
            - button "Invoice" [ref=e101] [cursor=pointer]
            - button "Quote" [pressed] [ref=e102] [cursor=pointer]
            - generic [ref=e103]: Not a bill. Convert it to an invoice once the client says yes.
        - generic [ref=e104]:
          - generic [ref=e105]:
            - generic [ref=e106]: Issued By (Your Business) *
            - textbox "Issued By (Your Business) *" [ref=e107]:
              - /placeholder: Business Name
          - generic [ref=e108]:
            - generic [ref=e109]: Prepared For (Client) *
            - textbox "Prepared For (Client) *" [ref=e110]:
              - /placeholder: Client Name or Company
        - generic [ref=e111]:
          - generic [ref=e112]:
            - generic [ref=e113]: "Quote #"
            - 'textbox "Quote #" [ref=e114]':
              - /placeholder: "Auto: 001001"
          - generic [ref=e115]:
            - generic [ref=e116]: Issue Date
            - button "Issue Date Dec 7, 2026" [ref=e118] [cursor=pointer]:
              - img [ref=e119]
              - generic [ref=e121]: Dec 7, 2026
          - generic [ref=e122]:
            - generic [ref=e123]: Valid Until (optional)
            - button "Valid Until (optional) No expiry" [ref=e125] [cursor=pointer]:
              - img [ref=e126]
              - generic [ref=e128]: No expiry
          - generic [ref=e129]:
            - generic [ref=e130]: Billing Period (optional)
            - textbox "Billing Period (optional)" [ref=e131]:
              - /placeholder: e.g. May 1-31 2026
          - generic [ref=e132]:
            - generic [ref=e133]: Currency
            - combobox "Currency" [ref=e134]:
              - option "USD"
              - option "CAD" [selected]
              - option "EUR"
              - option "GBP"
              - option "AUD"
              - option "NZD"
              - option "CHF"
              - option "JPY"
              - option "MXN"
              - option "BRL"
              - option "INR"
              - option "SEK"
              - option "NOK"
              - option "SGD"
        - generic [ref=e135]:
          - generic [ref=e136]: Products & Services
          - generic [ref=e137]:
            - generic [ref=e138]: Description
            - combobox "Quantity unit" [ref=e140] [cursor=pointer]:
              - option "Qty" [selected]
              - option "Hrs"
              - option "Days"
            - generic [ref=e141]: Price
            - generic [ref=e142]: Total
          - generic [ref=e143]:
            - textbox "Line 1 description" [ref=e144]:
              - /placeholder: Item or service description
            - spinbutton "Line 1 quantity" [ref=e145]: "1"
            - spinbutton "Line 1 price" [ref=e146]
            - textbox "Line 1 total" [ref=e147]:
              - /placeholder: $0.00
            - button "Remove line 1" [ref=e148] [cursor=pointer]: ✕
          - button "+ Add Line Item" [ref=e149] [cursor=pointer]
        - generic [ref=e150]:
          - generic [ref=e151]:
            - generic [ref=e152]: Subtotal
            - generic [ref=e153]: $0.00
          - generic [ref=e154]:
            - button "TAX EXEMPT" [ref=e155] [cursor=pointer]
            - generic [ref=e156]:
              - textbox "Tax label" [ref=e157]:
                - /placeholder: Tax label (GST, VAT…)
                - text: Tax
              - spinbutton "Tax rate, percent" [ref=e158]: "0"
              - generic [ref=e159]: "%"
              - generic [ref=e160]: $0.00
          - generic [ref=e161]:
            - generic [ref=e162]: Total Amount
            - generic [ref=e163]: $0.00
        - button "+ Add Note" [ref=e164] [cursor=pointer]
        - button "+ Add your logo" [ref=e165] [cursor=pointer]
      - generic [ref=e166]:
        - button "Cancel" [ref=e167] [cursor=pointer]
        - button "Create Quote" [ref=e168] [cursor=pointer]
    - link "Send feedback" [ref=e169] [cursor=pointer]:
      - /url: https://tally.so/r/2EJZRM
      - text: Feedback
    - status
  - dialog "Before you continue" [active] [ref=e171]:
    - heading "Before you continue" [level=2] [ref=e173]
    - generic [ref=e174]:
      - paragraph [ref=e175]: Our Terms or Privacy Policy have changed. Please review and confirm to keep using InvoicePrepper.
      - generic [ref=e176] [cursor=pointer]:
        - checkbox "I have read and agree to the Terms of Service and Privacy Policy . (required)" [ref=e177]
        - generic [ref=e178]:
          - text: I have read and agree to the
          - button "Terms of Service" [ref=e179]
          - text: and
          - button "Privacy Policy" [ref=e180]
          - text: . (required)
      - generic [ref=e181] [cursor=pointer]:
        - checkbox "I am 18 or older and using InvoicePrepper for business. (required)" [ref=e182]
        - generic [ref=e183]: I am 18 or older and using InvoicePrepper for business. (required)
    - button "Continue" [ref=e185] [cursor=pointer]
  - region "Your privacy choices" [ref=e186]:
    - heading "Your privacy choices" [level=2] [ref=e187]
    - paragraph [ref=e188]:
      - text: We use strictly necessary storage to keep you signed in and to take payments. With your permission we would also use PostHog analytics (US servers) to see which features get used. Analytics stays off unless you turn it on.
      - link "Privacy policy" [ref=e189] [cursor=pointer]:
        - /url: /privacy.html
    - generic [ref=e190]:
      - button "Accept all" [ref=e191] [cursor=pointer]
      - button "Reject all" [ref=e192] [cursor=pointer]
      - button "Customize" [ref=e193] [cursor=pointer]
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
  15 |     const btn = page.locator(".sidebar .btn-ghost").first();
  16 |     await expect(btn).toBeVisible();
  17 |   });
  18 | 
  19 |   test("clicking profile button opens modal", async ({ page }) => {
  20 |     await page.locator(".sidebar .btn-ghost").first().click();
> 21 |     await expect(page.locator(".modal-title")).toContainText("Profile");
     |                                                ^ Error: expect(locator).toContainText(expected) failed
  22 |   });
  23 | 
  24 |   test("profile modal has business name field", async ({ page }) => {
  25 |     await page.locator(".sidebar .btn-ghost").first().click();
  26 |     await page.locator(".modal").waitFor();
  27 |     await expect(page.locator(".modal .field").first()).toBeVisible();
  28 |   });
  29 | 
  30 |   test("profile modal closes on Escape", async ({ page }) => {
  31 |     await page.locator(".sidebar .btn-ghost").first().click();
  32 |     await page.locator(".modal").waitFor();
  33 |     await page.keyboard.press("Escape");
  34 |     await expect(page.locator(".modal")).not.toBeVisible();
  35 |   });
  36 | 
  37 |   test("help button opens help modal", async ({ page }) => {
  38 |     await page.locator(".help-btn").click();
  39 |     await expect(page.locator(".win-modal")).toBeVisible();
  40 |   });
  41 | });
  42 | 
```