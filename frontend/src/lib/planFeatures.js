/*
  planFeatures.js: what each plan includes, in one place.

  Every screen and page that lists plan features reads this file: the plans
  screen in the app, the landing page, /pricing, and the static SEO pages
  (scripts/site/build-site.mjs writes these sentences into them at build
  time). Change a feature here and every page follows.

  Only list what the app really does today, and keep each list in step with
  the code that gates it:
    - Free: FREE_INVOICE_LIMIT in constants.js, PDF with no watermark, the
      status tracking every account has, invoice CSV export (not gated).
    - Pro: hasProAccess() checks in billing/proAccess.js and the server,
      plus the logo upload, which ProfileModal locks for free accounts.
  AI fill-in (voice or typed) is a closed test and is in no plan.

  Plain strings only, no JSX, so the Node build script can import it.
*/

import {
  CARD_TRIAL_DAYS,
  COMMUNITY_DISCOUNT_PERCENT,
  COMMUNITY_PRICES_CENTS,
  FREE_INVOICE_LIMIT,
  PLAN_PRICES_CENTS,
  formatCad,
} from "./constants.js";

// Each feature: [the short label for lists, the phrase used in sentences].
const FREE = [
  [`${FREE_INVOICE_LIMIT} invoices or quotes a month`, `${FREE_INVOICE_LIMIT} invoices or quotes a month`],
  ["PDF download, no watermark", "PDF download with no watermark"],
  ["Track draft, sent and paid", "tracking what is draft, sent and paid"],
  ["Export invoices (CSV)", "CSV export of your invoices"],
];

// Pro is written as what it does for you, not as a feature name. Each label
// fits on one line of the price card on a 360px-wide phone, so keep labels
// to 30 characters or fewer. Each line must stay true: reminders go out for
// invoices emailed from the app once the person turns them on; Insights
// flags late payers from their own invoices; a receipt photo fills in the
// expense for them to check.
const PRO = [
  ["Unlimited invoices and quotes", "unlimited invoices and quotes"],
  ["Your logo on every invoice", "your logo on every invoice"],
  ["Email invoices to your clients", "sending invoices straight to your client's inbox"],
  ["Automatic payment reminders", "automatic reminders to late payers"],
  ["See which clients pay late", "Insights that show who pays late before you take their next job"],
  ["Snap receipts to log expenses", "receipt photos that keep your expenses ready for tax time"],
  ["GST/HST totals ready to file", "a GST/HST summary ready when you file"],
];

export const FREE_FEATURES = FREE.map(([label]) => label);
export const PRO_FEATURES = PRO.map(([label]) => label);

// Prices as shown on screen. Stripe holds the charged prices; see constants.js.
export const PRO_MONTH = formatCad(PLAN_PRICES_CENTS.pro.month);
export const PRO_YEAR = formatCad(PLAN_PRICES_CENTS.pro.year);
export const COMMUNITY_MONTH = formatCad(COMMUNITY_PRICES_CENTS.pro.month);
export const COMMUNITY_YEAR = formatCad(COMMUNITY_PRICES_CENTS.pro.year);

// "a, b, and c", for the sentences below (the last comma keeps "x and y" items apart).
function listText(rows) {
  const phrases = rows.map(([, phrase]) => phrase);
  if (phrases.length < 2) return phrases.join("");
  return `${phrases.slice(0, -1).join(", ")}, and ${phrases[phrases.length - 1]}`;
}

// The sentences the static pages use, built from the lists above.
export const PLAN_SENTENCES = {
  free: `The free plan includes ${listText(FREE)}. No credit card needed.`,
  proAdds: `Pro adds ${listText(PRO)}.`,
  proPrice: `Pro is ${PRO_MONTH} a month or ${PRO_YEAR} a year, in US or Canadian dollars, and your first month is free (card required, cancel anytime).`,
  community: `The Community discount takes ${COMMUNITY_DISCOUNT_PERCENT}% off Pro (${COMMUNITY_MONTH} a month or ${COMMUNITY_YEAR} a year) for skilled trades, firefighters, first responders and healthcare workers.`,
  ai: "Filling in an invoice by voice or by typing a sentence (AI fill-in) is a closed test. It is not part of Pro and will be announced when it is ready.",
  trial: `Pro is free for ${CARD_TRIAL_DAYS} days, then ${PRO_MONTH} a month until you cancel.`,
};
