/*
  Which currency Pro is billed in: US dollars or Canadian dollars, at the
  same numbers in both ($4.99 a month, $49.99 a year, Community $3.49 and
  $34.99). Each currency has its own Stripe price (STRIPE_PRO_PRICE_ID and
  STRIPE_PRO_PRICE_ID_USD, and the yearly pair), so the amount charged is
  exactly the amount shown, with no conversion by Stripe.

  Every price screen names the currency (landing cards, the plans screen,
  the consent screen, Billing), and checkout sends the same one, so the
  price shown is the price charged.

  The default is a best guess at where the person is. The plans screen
  shows it and lets them switch before they pay:
    - they invoice in something other than CAD (USD, EUR, GBP...): USD
    - otherwise CAD when the browser's time zone or language is Canadian
    - otherwise USD
*/

export const BILLING_CURRENCIES = ["USD", "CAD"];

// What checkout accepts. Anything unexpected is CAD, the same rule the
// server uses (resolveCheckoutPrice in supabase/functions/_shared).
export function normalizeBillingCurrency(value) {
  return value === "USD" ? "USD" : "CAD";
}

// Canada's IANA time zones, current names and the older aliases browsers
// may still report. The "Canada/..." legacy names are matched by prefix.
const CANADIAN_TIME_ZONES = new Set([
  "America/St_Johns", "America/Halifax", "America/Glace_Bay", "America/Moncton",
  "America/Goose_Bay", "America/Blanc-Sablon", "America/Toronto", "America/Montreal",
  "America/Nipigon", "America/Thunder_Bay", "America/Iqaluit", "America/Pangnirtung",
  "America/Atikokan", "America/Coral_Harbour", "America/Winnipeg", "America/Rainy_River",
  "America/Resolute", "America/Rankin_Inlet", "America/Regina", "America/Swift_Current",
  "America/Edmonton", "America/Cambridge_Bay", "America/Yellowknife", "America/Inuvik",
  "America/Creston", "America/Dawson_Creek", "America/Fort_Nelson", "America/Vancouver",
  "America/Whitehorse", "America/Dawson",
]);

export function browserLocale() {
  let timeZone = "";
  try {
    timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "";
  } catch {
    // A browser without Intl time zones: fall back to the language alone.
  }
  const nav = typeof navigator === "undefined" ? null : navigator;
  const languages = nav ? (nav.languages?.length ? [...nav.languages] : [nav.language]) : [];
  return { timeZone, languages: languages.filter(Boolean) };
}

export function looksCanadian({ timeZone = "", languages = [] } = {}) {
  if (CANADIAN_TIME_ZONES.has(timeZone) || timeZone.startsWith("Canada/")) return true;
  return languages.some((lang) => /-CA$/i.test(lang));
}

export function defaultBillingCurrency(invoiceCurrency, locale = browserLocale()) {
  if (invoiceCurrency && invoiceCurrency !== "CAD") return "USD";
  return looksCanadian(locale) ? "CAD" : "USD";
}
