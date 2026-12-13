/*
  landingCopy.js: the words on the landing page (invoiceprepper.com/).

  LandingPage.jsx renders these, and scripts/site/build-site.mjs writes the
  same words into index.html as plain HTML, so search engines and link
  previews that don't run JavaScript still read the homepage. One copy of
  each sentence, so the two can't drift apart.

  `cur` is the currency the visitor will pay in ("USD" or "CAD"). The static
  HTML has no visitor yet, so it passes null and gets "USD or CAD" wording.

  Plain strings only, no JSX, so the Node build script can import it.
*/

import { CARD_TRIAL_DAYS, FREE_INVOICE_LIMIT, PLAN_PRICES_CENTS, formatCad, yearlySavingCents } from "./constants.js";
import { PLAN_SENTENCES, PRO_MONTH, PRO_YEAR } from "./planFeatures.js";
import { SUPPORT_EMAIL } from "./sitePages.js";

// "USD $4.99" for a known visitor, "$4.99 (USD or CAD)" for the static page.
const price = (cur, amount) => (cur ? `${cur} ${amount}` : `${amount} (USD or CAD)`);

export const HERO = {
  eyebrow: "InvoicePrepper",
  // One line per row of the big heading.
  titleLines: ["The invoice generator", "for people who", "just want to get paid."],
  desc: `Create, send, and track invoices. ${FREE_INVOICE_LIMIT} free a month, no credit card, no setup, no learning curve.`,
  cta: "Make your first invoice free",
  // The hero sells one thing, the free start. Pro's first month is offered
  // in the pricing section, where the choice is made.
  secondary: "See a sample invoice",
};

export const STEPS = {
  eyebrow: "How it works",
  // One speed claim on every page: "under two minutes", true for a first
  // invoice (a repeat client is quicker).
  title: "Your first invoice in under two minutes",
  items: [
    { label: "Fill in your invoice", desc: "Enter your client, line items, and amounts in a clean simple form. It works the same on your phone." },
    { label: "Download or send", desc: "Get a professional PDF instantly. Download it, or on Pro, email it directly to your client from the app." },
    { label: "Track what is paid", desc: "Every invoice shows Draft, Sent, or Paid. See your outstanding balance at a glance without touching a spreadsheet." },
  ],
};

export const PHONE = {
  eyebrow: "On your phone",
  title: "Make an invoice on your phone in under two minutes",
  desc: `Type who it's for, what you did and the price. The total adds itself up, and it's ready to download as a PDF. Free for ${FREE_INVOICE_LIMIT} invoices or quotes a month.`,
  pro: PLAN_SENTENCES.proAdds,
  note: "The app with sample data. No real clients.",
};

// Yearly Pro as a monthly figure, rounded to the cent: $49.99 / 12 = $4.1658,
// shown as $4.17. The saving against 12 monthly payments is exact: $59.88 -
// $49.99 = $9.89, which is 1.98 months of Pro, so it is "almost 2 months
// free", never "2 months free".
export const YEAR_AS_MONTH = formatCad(Math.round(PLAN_PRICES_CENTS.pro.year / 12), { forceCents: true });
export const YEAR_SAVING = formatCad(yearlySavingCents("pro"), { forceCents: true });

// interval: "month" or "year", the switch above the price cards.
export function pricingCopy(cur, interval = "month") {
  const yearly = interval === "year";
  return {
    title: "Simple pricing",
    sub: `Free covers ${FREE_INVOICE_LIMIT} invoices or quotes a month. Pro's first month is free, then ${price(cur, PRO_MONTH)} a month. Cancel before the free month ends and you pay nothing.`,
    proNote: `Card required. Free for ${CARD_TRIAL_DAYS} days, then ${yearly ? `${PRO_YEAR} a year` : `${PRO_MONTH} a month`} until you cancel. Cancel in Billing before day ${CARD_TRIAL_DAYS} and you pay nothing.`,
    yearNote: `or ${PRO_YEAR} a year`,
    // The big number and the line under it, for the switch's position.
    proPrice: yearly ? YEAR_AS_MONTH : PRO_MONTH,
    proPriceNote: yearly
      ? `Billed ${PRO_YEAR} a year${cur ? ` in ${cur}` : ""}. You save ${YEAR_SAVING}, almost 2 months free.`
      : `Billed monthly${cur ? ` in ${cur}` : ""}. Or ${PRO_YEAR} a year.`,
  };
}

// The trust strip: only plain facts that can be checked (privacy.html says
// how each one works). No counts, ratings or quotes here; real quotes go in
// socialProof.js.
export const TRUST = [
  { id: "canada", text: "Built and run in Nova Scotia, Canada" },
  { id: "stripe", text: "Payments handled by Stripe" },
  { id: "delete", text: "Delete your account any time" },
  { id: "privacy", text: "Your data under Canada's privacy law (PIPEDA)" },
];

// The landing FAQ. `email` marks the answer whose support address is a link.
export function landingFaq(cur) {
  return [
    {
      q: "Is the free plan really free?",
      a: `Yes. No card needed. You get ${FREE_INVOICE_LIMIT} invoices or quotes a month, no ads, no watermark, and you can export your invoices to CSV anytime.`,
    },
    {
      q: "Do I need a card for the free month?",
      a: `Yes. Pro is free for ${CARD_TRIAL_DAYS} days, then ${price(cur, PRO_MONTH)} a month (or ${PRO_YEAR} a year) until you cancel. We email you 7 days before the first charge. Cancel in Billing before then and you are not charged.`,
    },
    {
      q: "Which currency do I pay in?",
      a: `US dollars or Canadian dollars, at the same numbers: ${PRO_MONTH} a month or ${PRO_YEAR} a year. You choose before you pay, and the price you see is the price you are charged. If your card is in another currency, your bank converts it and may charge a fee.`,
    },
    {
      q: "Can I cancel anytime?",
      a: "Yes. Open Billing in the app and choose Cancel. During the free month you are not charged. After that you keep Pro until the end of the period you paid for. No cancellation fees.",
    },
    {
      q: "Is there AI?",
      a: "Not yet for everyone. Filling in an invoice by speaking or typing a sentence is in a closed test, and we'll announce it when it's ready. It isn't part of what Pro costs today.",
    },
    {
      q: "Need help?",
      a: `Email ${SUPPORT_EMAIL} and we will get back to you.`,
      email: true,
    },
  ];
}

export const FINAL_CTA = {
  title: "Ready to send your first invoice?",
  sub: `${FREE_INVOICE_LIMIT} free invoices or quotes a month, no card needed. Your first month of Pro is free when you're ready.`,
  cta: "Start Invoicing Free",
};
