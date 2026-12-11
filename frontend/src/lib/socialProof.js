/*
  socialProof.js: customer quotes and usage numbers for the landing page,
  /pricing and the trade pages.

  Real ones only. Every quote needs the person's written OK to publish their
  words and name, and the date they gave it. Never write one from memory or
  make one up: a made-up review breaks the Competition Act and loses trust.

  While both are empty, every slot stays hidden: LandingPage.jsx renders
  nothing, and scripts/site/build-site.mjs writes nothing into the pages.

  TESTIMONIALS: [{ quote, name, role, consentDate: "YYYY-MM-DD" }]
  STATS: null, or { invoicesCreated: number, asOf: "YYYY-MM-DD" } counted
         from the database (receipts where document_type = 'invoice').
*/

export const TESTIMONIALS = [];

export const STATS = null;

export function hasSocialProof() {
  return TESTIMONIALS.length > 0 || !!STATS;
}
