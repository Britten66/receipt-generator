/*
  tryDraft.js: the invoice someone made on /try before having an account.

  "Create a free account" on /try saves what they typed here, then the
  sign-up opens. Once they are signed in (and past the first-time consent
  screen), App opens a new invoice filled in from it and clears it, so
  nothing they typed is lost. It has to survive a page load: Google sign-in
  leaves the site and comes back, and an email sign-up finishes from the
  link in the confirmation email. Kept for a day, then dropped, like the
  Pro choice in auth/planIntent.js.

  Only in this browser's storage: nothing is sent anywhere until the person
  saves the invoice in the app.
*/

export const TRY_DRAFT_KEY = "pending_try_invoice";
export const MAX_AGE_MS = 24 * 60 * 60 * 1000;

export function saveTryDraft(draft, now = Date.now()) {
  try {
    localStorage.setItem(TRY_DRAFT_KEY, JSON.stringify({ draft, at: now }));
  } catch {
    // Storage blocked: the sign-up still opens, the draft just isn't kept.
  }
}

// The saved draft, or null when there is none, it is too old, or unreadable.
export function readTryDraft(now = Date.now()) {
  try {
    const saved = JSON.parse(localStorage.getItem(TRY_DRAFT_KEY) || "null");
    if (saved?.draft && typeof saved.draft === "object" && now - saved.at >= 0 && now - saved.at < MAX_AGE_MS) {
      return saved.draft;
    }
    localStorage.removeItem(TRY_DRAFT_KEY);
  } catch {
    // Unreadable or storage blocked: no draft.
  }
  return null;
}

export function clearTryDraft() {
  try {
    localStorage.removeItem(TRY_DRAFT_KEY);
  } catch {
    // Storage blocked: nothing to clear.
  }
}

export function isTryPage(pathname = window.location.pathname) {
  return pathname === "/try" || pathname === "/try/";
}

// A number typed into the form ("1,250.50" or "") as a number; 0 if not one.
export function num(s) {
  const n = parseFloat(String(s ?? "").replace(/,/g, ""));
  return Number.isFinite(n) ? n : 0;
}

// Totals in whole cents, so the PDF and the screen agree to the cent.
export function tryTotals(items, taxRate) {
  const lines = items.map((item) => Math.round(num(item.quantity) * num(item.unit_price) * 100));
  const subtotal = lines.reduce((a, b) => a + b, 0);
  const tax = Math.round(subtotal * Math.max(0, num(taxRate)) / 100);
  return { lines, subtotal, tax, total: subtotal + tax };
}

// Today in the person's own time zone, as "YYYY-MM-DD" (not the UTC date).
export function localToday(now = new Date()) {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}
