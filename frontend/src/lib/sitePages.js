/*
  sitePages.js: every public page of invoiceprepper.com, in one list.

  It drives:
    - the footer on every static page and on the landing page, so every
      page links to every other public page (scripts/site/build-site.mjs
      writes the static footers; LandingPage.jsx renders the same groups),
    - sitemap.xml (written by the same script),
    - the social tags and the "is this page in the footer" tests.

  To add a page: put its HTML file in public/, add it here, then run
  `npm run site` in frontend/ (the build runs it too).

  file: the HTML file under frontend/, relative to frontend/.
  footer: the group it is listed under; null keeps it out of the footer.
*/

export const SITE_URL = "https://invoiceprepper.com";

export const FOOTER_GROUPS = [
  { id: "product", label: "InvoicePrepper" },
  { id: "trade", label: "By trade" },
  { id: "discount", label: "Discounts" },
  { id: "company", label: "Company" },
];

export const SITE_PAGES = [
  { path: "/", file: "index.html", label: "Home", footer: "product", changefreq: "weekly", priority: "1.0" },
  { path: "/pricing", file: "public/pricing.html", label: "Pricing", footer: "product", changefreq: "monthly", priority: "0.9" },
  { path: "/free-invoice-generator", file: "public/free-invoice-generator.html", label: "Free invoice generator", footer: "product", changefreq: "monthly", priority: "0.9" },
  { path: "/voice-invoicing", file: "public/voice-invoicing.html", label: "Voice invoicing", footer: "product", changefreq: "monthly", priority: "0.7" },
  { path: "/how-to-invoice-clients", file: "public/how-to-invoice-clients.html", label: "How to invoice clients", footer: "product", changefreq: "monthly", priority: "0.7" },
  { path: "/invoice-simple-alternative", file: "public/invoice-simple-alternative.html", label: "Invoice Simple alternative", footer: "product", changefreq: "monthly", priority: "0.7" },

  { path: "/invoice-for-contractors", file: "public/invoice-for-contractors.html", label: "Contractors", footer: "trade", changefreq: "monthly", priority: "0.8" },
  { path: "/invoice-for-electricians", file: "public/invoice-for-electricians.html", label: "Electricians", footer: "trade", changefreq: "monthly", priority: "0.8" },
  { path: "/invoice-for-plumbers", file: "public/invoice-for-plumbers.html", label: "Plumbers", footer: "trade", changefreq: "monthly", priority: "0.8" },
  { path: "/invoice-for-painters", file: "public/invoice-for-painters.html", label: "Painters", footer: "trade", changefreq: "monthly", priority: "0.8" },
  { path: "/invoice-for-landscapers", file: "public/invoice-for-landscapers.html", label: "Landscapers", footer: "trade", changefreq: "monthly", priority: "0.8" },
  { path: "/invoice-for-handymen", file: "public/invoice-for-handymen.html", label: "Handymen", footer: "trade", changefreq: "monthly", priority: "0.8" },
  { path: "/invoice-for-cleaners", file: "public/invoice-for-cleaners.html", label: "Cleaners", footer: "trade", changefreq: "monthly", priority: "0.8" },
  { path: "/invoice-for-designers", file: "public/invoice-for-designers.html", label: "Designers", footer: "trade", changefreq: "monthly", priority: "0.8" },
  { path: "/invoice-for-photographers", file: "public/invoice-for-photographers.html", label: "Photographers", footer: "trade", changefreq: "monthly", priority: "0.8" },
  { path: "/invoice-for-tutors", file: "public/invoice-for-tutors.html", label: "Tutors", footer: "trade", changefreq: "monthly", priority: "0.8" },
  { path: "/invoice-for-personal-trainers", file: "public/invoice-for-personal-trainers.html", label: "Personal trainers", footer: "trade", changefreq: "monthly", priority: "0.8" },
  { path: "/invoice-for-freelancers", file: "public/invoice-for-freelancers.html", label: "Freelancers", footer: "trade", changefreq: "monthly", priority: "0.8" },

  { path: "/community-discount", file: "public/community-discount.html", label: "Community discount", footer: "discount", changefreq: "monthly", priority: "0.8" },
  { path: "/trades-discount", file: "public/trades-discount.html", label: "Trades discount", footer: "discount", changefreq: "monthly", priority: "0.7" },
  { path: "/firefighter-discount", file: "public/firefighter-discount.html", label: "Firefighter discount", footer: "discount", changefreq: "monthly", priority: "0.7" },
  { path: "/first-responder-discount", file: "public/first-responder-discount.html", label: "First responder discount", footer: "discount", changefreq: "monthly", priority: "0.7" },
  { path: "/healthcare-worker-discount", file: "public/healthcare-worker-discount.html", label: "Healthcare worker discount", footer: "discount", changefreq: "monthly", priority: "0.7" },

  { path: "/changelog", file: "public/changelog/index.html", label: "What's new", footer: "company", changefreq: "weekly", priority: "0.6" },
  { path: "/blog", file: "public/blog/index.html", label: "Our story", footer: "company", changefreq: "monthly", priority: "0.6" },
  { path: "/blog/whats-new-april-2026", file: "public/blog/whats-new-april-2026.html", label: "April 2026 update", footer: "company", changefreq: "yearly", priority: "0.5" },
  { path: "/terms", file: "public/terms.html", label: "Terms", footer: "company", changefreq: "yearly", priority: "0.3" },
  { path: "/privacy", file: "public/privacy.html", label: "Privacy", footer: "company", changefreq: "yearly", priority: "0.3" },
];

export const SUPPORT_EMAIL = "support@invoiceprepper.com";
export const LEGAL_LINE = "InvoicePrepper by First Sip Solutions Web Development, Nova Scotia. InvoicePrepper helps you make and track invoices. It is not accounting or tax advice.";

// The pages in one footer group, in list order.
export function footerLinks(group) {
  return SITE_PAGES.filter((p) => p.footer === group);
}
