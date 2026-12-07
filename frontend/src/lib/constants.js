// Free tier: max invoices per calendar month, resets on the 1st. Deleting an
// invoice does not free up a slot within the same month.
// Mirrored server-side in supabase/functions/receipts/index.ts - keep in sync.
export const FREE_INVOICE_LIMIT = 3;

// Subscription prices in CAD cents, for display only. Stripe holds the prices
// that are actually charged (the STRIPE_*_PRICE_ID env vars), so a price
// change in the Stripe dashboard has to be made here too, or the plan cards
// and the pre-checkout consent screen would quote the wrong amount.
// Whole cents, never fractional dollars: 12 * 0.7 is 8.399999999999999 in
// JavaScript, and a price shown to a customer must not drift like that.
//
// Two plans are sold: Free and Pro. Voice AI is no longer sold on its own
// (spoken AI fill is part of Pro), so it has no price here. People already
// on Voice AI keep it: "voice" stays a paid tier everywhere, and Billing
// shows their real Stripe price from subscription-status.
export const PLAN_PRICES_CENTS = {
  pro: { month: 499, year: 4999 },
};

// Community discount: 30% off Pro, monthly or yearly, for as long as the
// person stays subscribed. Stripe applies it with a coupon
// (STRIPE_COMMUNITY_COUPON_ID, 30% off, duration forever). These are the
// resulting prices, written out exactly. Stripe rounds a percentage discount
// to the nearest cent (30% of 499 is 149.7, so 150 off), which makes them
// $3.49 and $34.99; a test checks each one against 70% of the regular price
// rounded the same way.
export const COMMUNITY_DISCOUNT_PERCENT = 30;
export const COMMUNITY_PRICES_CENTS = {
  pro: { month: 349, year: 3499 },
};

// Daily caps on AI fill for paid accounts, per kind. Must match
// AI_DAILY_LIMITS in supabase/functions/_shared/aiUsage.ts (a test checks).
export const AI_DAILY_FILLS = { voice: 20, text: 20 };

// Who qualifies. The ids are what checkout sends and what Stripe metadata
// records; they must match COMMUNITY_GROUP_IDS in
// supabase/functions/_shared/communityDiscount.ts (a test checks). The labels
// are public copy, worded to match the SEO pages.
export const COMMUNITY_GROUPS = [
  { id: "trades",           label: "Skilled trades and apprentices" },
  { id: "firefighters",     label: "Firefighters (volunteer or career)" },
  { id: "first_responders", label: "Paramedics and other first responders" },
  { id: "healthcare",       label: "Healthcare workers" },
];

// "$9", "$6.30", "$80.50": whole dollars without cents, anything else with
// two decimals. forceCents gives "$9.00" for billing wording. Integer maths
// only, so there is no float rounding on the way to the screen.
export function formatCad(cents, { forceCents = false } = {}) {
  const dollars = Math.floor(cents / 100);
  const rest = cents % 100;
  if (rest === 0 && !forceCents) return `$${dollars}`;
  return `$${dollars}.${String(rest).padStart(2, "0")}`;
}

// What a year on the yearly price saves compared with 12 monthly payments,
// in cents (Pro: 499 * 12 - 4999 = 989, so $9.89). Shown as a dollar amount
// rather than a percentage: the percentages are not round numbers, and
// rounded "save X%" copy would not be exactly true.
export function yearlySavingCents(tier) {
  const p = PLAN_PRICES_CENTS[tier];
  return p ? p.month * 12 - p.year : 0;
}

// Pro's first month free: a card trial at Stripe Checkout (migration 026),
// exactly this many days, then the first charge. Marketing calls it "First
// month free"; the consent screen, Terms and emails state the exact length.
// Every screen reads this one constant. Must match CARD_TRIAL_DAYS in
// supabase/functions/_shared/proTrial.ts, which sets trial_period_days at
// checkout (a test checks).
export const CARD_TRIAL_DAYS = 30;

// The first charge of a card trial, as the consent screen shows it: today
// plus the trial length. Stripe starts counting when checkout completes, a
// moment after this, so the real charge is never earlier than the date shown
// and "cancel before" this date always avoids it. Counted in exact 24-hour
// days, as Stripe counts them, so a daylight saving change can't move the
// date shown past the real one.
export function trialChargeDate(now = new Date(), days = CARD_TRIAL_DAYS) {
  return new Date(now.getTime() + days * 24 * 60 * 60 * 1000);
}

// "Dec 20, 2026": the date format used for billing dates on screen.
export function formatBillingDate(date) {
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

export const STATUS_CONFIG = {
  draft:  { label: "Draft" },
  sent:   { label: "Sent" },
  paid:   { label: "Paid" },
  voided: { label: "Voided" },
};

export const NAV = [
  { key: "ALL",    label: "All" },
  { key: "draft",  label: "Draft" },
  { key: "sent",   label: "Sent" },
  { key: "paid",   label: "Paid" },
  { key: "voided", label: "Voided" },
  { key: "quotes", label: "Quotes" },
];

// Quotes skip "paid": accepting a quote converts it into an invoice instead.
export const QUOTE_STATUSES = ["draft", "sent", "voided"];

export const isQuote = (r) => r?.document_type === "quote";

export const STATUS_LABELS = {
  draft:  "Saved as draft",
  sent:   "Marked as sent",
  paid:   "Marked as paid",
  voided: "Invoice voided",
};

/*
  Currency symbol lookup. Used by fmt() and the PDF generator so an INR
  invoice renders as "₹5,000.00" instead of "$5,000.00" or "INR 5000.00".
  Anything not in this map falls back to the ISO code + space, which is
  the safe generic format jsPDF needs when a unicode symbol is unsupported.
*/
export const CURRENCY_SYMBOLS = {
  USD: "$",
  CAD: "$",
  AUD: "A$",
  NZD: "NZ$",
  EUR: "€",
  GBP: "£",
  INR: "₹",
  JPY: "¥",
  CHF: "CHF ",
  MXN: "MX$",
  BRL: "R$",
  SEK: "kr ",
  NOK: "kr ",
  SGD: "S$",
};

export function currencySymbol(code) {
  if (!code) return "$";
  return CURRENCY_SYMBOLS[code] || (code + " ");
}

// "$1,234.56" / "₹5,000.00": used on cards and in the detail panel totals block.
// Pass the invoice's currency so the symbol matches what the customer was billed in.
export function fmt(n, currency) {
  return currencySymbol(currency) + parseFloat(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

// Compact format for sidebar stat values: avoids overflow in narrow columns.
// Stats aggregate across invoices that may be in different currencies, so the
// symbol here reflects the user's display preference (passed in) rather than
// any one invoice's currency.
export function fmtStat(n, currency) {
  const s = currencySymbol(currency);
  if (n >= 1_000_000) return `${s}${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000)    return `${s}${(n / 1_000).toFixed(1)}K`;
  // Commas like every other amount in the app ("$5,073.47", not "$5073.47").
  return `${s}${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

// "Apr 18" short date. Anchors YYYY-MM-DD at local midnight so the day does not slip in negative UTC offsets.
export function fmtDate(d) {
  if (!d) return "";
  const safe = typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d + "T00:00:00" : d;
  const dt = new Date(safe);
  if (isNaN(dt.getTime())) return "";
  return dt.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}
