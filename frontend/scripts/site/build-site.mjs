/*
  build-site.mjs: keeps the public pages of invoiceprepper.com consistent.

  The landing page is a React app; every other public page is a hand-written
  HTML file in public/. This script writes the parts that must be the same
  everywhere, from the shared data in src/lib/:

    - social tags (Open Graph and Twitter), with the 1200x630 share image
    - the top nav (with Pricing) and the footer (every public page, from
      sitePages.js), plus the small stylesheet both use
    - FAQPage structured data, built from each page's visible FAQ so the
      two can never disagree
    - plan sentences wherever a page has a <!-- site:plan:NAME --> marker
      (planFeatures.js is the one source of what each plan includes)
    - the product screenshot block on trade pages and the hidden social
      proof slot (socialProof.js)
    - on index.html: the homepage words as plain HTML inside #root (from
      landingCopy.js), so crawlers that don't run JavaScript can read it,
      and the SoftwareApplication and FAQPage structured data
    - sitemap.xml, with each page's lastmod taken from lastmod.json: a page
      whose content changed gets today's date, others keep theirs

  Each generated part sits between <!-- site:NAME --> and <!-- /site:NAME -->
  markers. Edit the page around them freely; edit the data, not the markers.

  Run:   npm run site            (writes the files; the build runs it too)
         npm run site -- --check (writes nothing, exits 1 if anything is stale)
*/

import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { FOOTER_GROUPS, LEGAL_LINE, SITE_PAGES, SITE_URL, SUPPORT_EMAIL, footerLinks } from "../../src/lib/sitePages.js";
import {
  COMMUNITY_MONTH, COMMUNITY_YEAR, FREE_FEATURES, PLAN_SENTENCES, PRO_FEATURES, PRO_MONTH, PRO_YEAR,
} from "../../src/lib/planFeatures.js";
import { FINAL_CTA, HERO, PHONE, STEPS, TRUST, landingFaq, pricingCopy } from "../../src/lib/landingCopy.js";
import { STATS, TESTIMONIALS } from "../../src/lib/socialProof.js";
import { PLAN_PRICES_CENTS, formatCad, yearlySavingCents } from "../../src/lib/constants.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const LASTMOD_FILE = join(ROOT, "scripts", "site", "lastmod.json");
const SITEMAP_FILE = join(ROOT, "public", "sitemap.xml");

// The share image every page uses. Twitter's summary_large_image wants 2:1
// or wider and at least 300x157; 1200x630 is what every network crops well.
export const SHARE_IMAGE = {
  url: `${SITE_URL}/social-card.png`,
  width: 1200,
  height: 630,
  alt: "InvoicePrepper: make an invoice on your phone and get paid",
};

// Pages that get the product screenshot block (item: show the product).
const TRADE_PATHS = new Set(SITE_PAGES.filter((p) => p.footer === "trade").map((p) => p.path));

// ─── Small helpers ───────────────────────────────────────────────────────────

const escapeHtml = (s) => String(s)
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// JSON for a <script> tag: "<" escaped so text can never close the tag.
const jsonForScript = (value) => JSON.stringify(value, null, 2).replace(/</g, "\\u003c");

const ENTITIES = { amp: "&", quot: "\"", apos: "'", "#39": "'", lt: "<", gt: ">", nbsp: " ", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", middot: "·", hellip: "…" };

// Visible HTML to plain text, for structured data.
function htmlToText(html) {
  return html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<[^>]+>/g, "")
    .replace(/&([a-z]+|#\d+);/gi, (m, name) => ENTITIES[name.toLowerCase()] ?? (name.startsWith("#") ? String.fromCharCode(Number(name.slice(1))) : m))
    .replace(/\s+/g, " ")
    .trim();
}

function attr(html, re) {
  const m = html.match(re);
  return m ? htmlToText(m[1]) : "";
}

/*
  Replaces the content between <!-- site:NAME --> and <!-- /site:NAME -->.
  The first time (no markers yet) `insert(html, block)` places the block.
*/
function setBlock(html, name, content, insert) {
  const open = `<!-- site:${name} -->`;
  const close = `<!-- /site:${name} -->`;
  const block = `${open}${content}${close}`;
  const i = html.indexOf(open);
  if (i !== -1) {
    const j = html.indexOf(close, i);
    if (j === -1) throw new Error(`site:${name}: opening marker without a closing one`);
    return html.slice(0, i) + block + html.slice(j + close.length);
  }
  if (!insert) return html;
  const next = insert(html, block);
  if (next === html) throw new Error(`site:${name}: could not find where to put the block`);
  return next;
}

// ─── Page parts ──────────────────────────────────────────────────────────────

function pageMeta(html, page) {
  const head = html.slice(0, html.indexOf("</head>"));
  return {
    // Hand-written share titles and descriptions are kept; otherwise the
    // page's own title and description are used.
    title: attr(head, /property="og:title"\s+content="([^"]*)"/) || attr(head, /<title>([\s\S]*?)<\/title>/),
    description: attr(head, /property="og:description"\s+content="([^"]*)"/) || attr(head, /name="description"\s+content="([^"]*)"/),
    url: attr(head, /rel="canonical"\s+href="([^"]*)"/) || `${SITE_URL}${page.path}`,
    type: page.path.startsWith("/blog/") ? "article" : "website",
  };
}

function socialBlock(meta) {
  const t = escapeHtml(meta.title);
  const d = escapeHtml(meta.description);
  const img = SHARE_IMAGE;
  return `
  <meta property="og:type" content="${meta.type}" />
  <meta property="og:url" content="${escapeHtml(meta.url)}" />
  <meta property="og:title" content="${t}" />
  <meta property="og:description" content="${d}" />
  <meta property="og:image" content="${img.url}" />
  <meta property="og:image:width" content="${img.width}" />
  <meta property="og:image:height" content="${img.height}" />
  <meta property="og:image:alt" content="${escapeHtml(img.alt)}" />
  <meta property="og:site_name" content="InvoicePrepper" />
  <meta property="og:locale" content="en_CA" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${t}" />
  <meta name="twitter:description" content="${d}" />
  <meta name="twitter:image" content="${img.url}" />
  <meta name="twitter:image:alt" content="${escapeHtml(img.alt)}" />
  `;
}

// The theme, set before anything paints: the same setting the app uses
// (dark_mode in localStorage, written by the footer switch here and by the
// app), otherwise the device's light or dark preference.
const THEME_SCRIPT = `
  <script>
    (function () {
      try {
        var stored = localStorage.getItem("dark_mode");
        var dark = stored !== null ? stored === "1" : window.matchMedia("(prefers-color-scheme: dark)").matches;
        if (dark) document.documentElement.setAttribute("data-theme", "dark");
      } catch (e) {}
    })();
  </script>
  `;

/*
  Shared styles for every static page, after the page's own <style>, so they
  win. They give the static pages the landing page's look and rules:
  - the same colour tokens as the app (App.css), light and dark
  - Satoshi, served from this site (scripts/site/fetch-fonts.mjs)
  - gold (--action) for primary buttons only; outlined secondary buttons
  - square corners, hard offset shadows that collapse when pressed
  - body text 15-18px, labels 13px or more, prose no wider than 68ch
*/
const CHROME_CSS = `
  <style>
    @font-face { font-family: "Satoshi"; src: url("/fonts/satoshi-400.woff2") format("woff2"); font-weight: 400; font-style: normal; font-display: swap; }
    @font-face { font-family: "Satoshi"; src: url("/fonts/satoshi-500.woff2") format("woff2"); font-weight: 500; font-style: normal; font-display: swap; }
    @font-face { font-family: "Satoshi"; src: url("/fonts/satoshi-700.woff2") format("woff2"); font-weight: 600 700; font-style: normal; font-display: swap; }
    :root {
      color-scheme: light;
      --bg: #dcdcda; --surface: #e8e8e5; --surface-2: #f0f0ed;
      --text: #111110; --text-dim: #3a3a38; --text-muted: #555553;
      --border: #a8a8a4; --border-light: #c4c4c0; --accent: #855628;
      --yes: #2f5e33; --no: #555553;
      --mono: ui-monospace, "Courier New", monospace;
      --radius: 0;
      --action: #D9B873; --action-hover: #ecc97e; --on-action: #1a1814;
      --action-edge: #8a6a2e; --action-shadow: #6b5222;
      /* The closing call-to-action band: dark on the light theme. */
      --band-bg: #111110; --band-text: #f5f4f0; --band-dim: #c9c6bd;
    }
    html[data-theme="dark"] {
      color-scheme: dark;
      --bg: #2c3032; --surface: #212426; --surface-2: #26292b;
      --text: #e8dcc8; --text-dim: #c4b99a; --text-muted: #a3a3a0;
      --border: #4a4f54; --border-light: #34383b; --accent: #c4b99a;
      --yes: #7cc47f; --no: #a3a3a0;
      --band-bg: #212426; --band-text: #e8dcc8; --band-dim: #c4b99a;
    }
    body { font-family: "Satoshi", helvetica, arial, sans-serif; font-size: 16px; background: var(--bg); color: var(--text); }
    h1, h2 { font-weight: 700; }
    :focus-visible { outline: 2px solid var(--text); outline-offset: 2px; }

    /* Readable text: bigger sizes, lines of about 68 characters. Satoshi
       averages about 0.44em a character, so 30em is roughly 68 at any size.
       (The ch unit is the width of "0" and would allow over 100 here.) */
    .eyebrow { font-size: 13px; color: var(--accent); }
    .lead { font-size: 18px; max-width: 30em; color: var(--text); }
    .section p, .section ul, .section ol, .section div[style] { max-width: 30em; }
    .faq-list, .faq { max-width: 32em; }
    .card h3, .feature h3 { font-size: 17px; }
    .card p, .feature p { font-size: 15px; color: var(--text-dim); }
    .faq-q { font-size: 17px; }
    .faq-a { font-size: 16px; color: var(--text-dim); }
    .cta-sub { font-size: 13px; color: var(--text-dim); }
    /* Nothing under 13px: small labels the pages define themselves. */
    .wrap th, .wrap caption, .wrap table th, .entry-date, .section-divider, .step-num, .example-label, .crumbs a, .crumbs span,
    .tax-province, .tax-type, .photo-credit, .photo-credit a, .meta, .tag, .back-link, .breadcrumb { font-size: 13px; }
    .tag-infra { color: var(--text-muted); border-color: var(--text-muted); }
    .step-body, .use-case, .use-case strong { font-size: 15px; }
    .yes { color: var(--yes); }
    .no { color: var(--no); }

    /* Feature cards: three across, so six make two full rows; a clear hover. */
    .cards, .features { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; }
    .card, .feature { transition: border-color 0.15s ease; }
    .card:hover, .feature:hover { border-color: var(--text-dim); }
    @media (max-width: 900px) { .cards, .features { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
    @media (max-width: 560px) { .cards, .features { grid-template-columns: 1fr; } }

    /* Buttons: gold means "do this", and nothing else is gold. */
    .cta-btn, .final-cta .cta-btn, .site-btn-action {
      display: inline-flex; align-items: center; justify-content: center;
      min-height: 48px; padding: 14px 28px;
      background: var(--action); color: var(--on-action);
      border: 1px solid var(--action-edge); border-radius: var(--radius);
      box-shadow: 3px 3px 0 var(--action-shadow);
      font-family: var(--mono); font-size: 14px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; text-decoration: none;
      transition: transform 0.08s ease, box-shadow 0.08s ease, background-color 0.15s ease;
    }
    .cta-btn:hover, .final-cta .cta-btn:hover, .site-btn-action:hover { background: var(--action-hover); }
    .site-btn-secondary {
      display: inline-flex; align-items: center; justify-content: center;
      min-height: 36px; padding: 6px 14px;
      background: transparent; color: var(--text); border: 1px solid var(--text); border-radius: var(--radius);
      font-family: var(--mono); font-size: 13px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; text-decoration: none;
    }
    .cta-btn:active, .final-cta .cta-btn:active, .site-btn-action:active { transform: translate(3px, 3px); box-shadow: 0 0 0 transparent; }

    /* Call-to-action bands (.final-cta, and .cta-box / .cta-block on two
       pages): dark on the light theme, a raised surface on the dark one, with
       text colours that pass AA on both. */
    .final-cta, .cta-box, .cta-block { background: var(--band-bg); }
    html[data-theme="dark"] .final-cta, html[data-theme="dark"] .cta-box, html[data-theme="dark"] .cta-block { border-top: 1px solid var(--border); border-bottom: 1px solid var(--border); }
    .final-cta h2, .cta-box h2, .cta-block h2, .cta-box h3, .cta-block h3 { color: var(--band-text); }
    .final-cta p, .cta-box p, .cta-block p, .final-cta .cta-sub, .cta-box .cta-sub, .cta-block .cta-sub { color: var(--band-dim); }

    /* One nav on every page: logo, three links, Sign in, Sign up. */
    .site-nav { display: flex; align-items: center; justify-content: space-between; gap: 12px 20px; flex-wrap: wrap; padding: 14px 32px; border-bottom: 1px solid var(--border); background: var(--bg); }
    .site-nav .nav-brand { font-size: 13px; }
    .site-nav-links { display: flex; gap: 20px; margin-right: auto; margin-left: 16px; }
    .site-nav-right { display: flex; align-items: center; gap: 10px; }
    .site-nav-link { font-family: var(--mono); font-size: 13px; font-weight: 700; letter-spacing: 0.1em; text-transform: uppercase; color: var(--text); text-decoration: none; }
    .site-nav-link:hover { text-decoration: underline; text-underline-offset: 4px; }
    .site-nav .site-btn-action { min-height: 36px; padding: 6px 14px; font-size: 13px; box-shadow: 2px 2px 0 var(--action-shadow); }
    @media (max-width: 760px) { .site-nav-links { display: none; } }
    /* Phones: logo, Sign in and Sign up on one row (fits 360px and up). */
    @media (max-width: 640px) {
      .site-nav { flex-wrap: nowrap; padding: 10px 14px; gap: 8px; }
      .site-nav .nav-brand { font-size: 12px; letter-spacing: 0.06em; white-space: nowrap; }
      .site-nav-right { gap: 8px; }
      .site-nav .site-btn-action, .site-nav .site-btn-secondary { padding: 6px 8px; letter-spacing: 0.04em; white-space: nowrap; }
    }

    /* Footer. Background, alignment and case are set here because some pages
       style the bare footer element dark and centred. */
    .site-footer { border-top: 1px solid var(--border); margin-top: 32px; padding: 32px; background: var(--bg); text-align: left; text-transform: none; font-family: var(--mono); font-size: 13px; letter-spacing: 0.04em; color: var(--text-dim); }
    .site-footer-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 24px; max-width: 980px; margin: 0 auto; }
    .site-footer h2 { font-family: inherit; font-size: 13px; letter-spacing: 0.12em; text-transform: uppercase; color: var(--text); margin: 0 0 10px; }
    .site-footer ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }
    .site-footer li { line-height: 1.5; }
    .site-footer a { color: var(--text-dim); text-decoration: underline; }
    .site-footer a:hover { color: var(--text); }
    .site-footer-legal { max-width: 980px; margin: 22px auto 0; line-height: 1.6; text-transform: none; letter-spacing: 0.02em; }
    .site-theme-toggle { display: block; margin: 22px auto 0; min-height: 40px; padding: 8px 16px; background: transparent; border: 1px solid var(--text); border-radius: var(--radius); color: var(--text); font-family: var(--mono); font-size: 13px; letter-spacing: 0.08em; text-transform: uppercase; cursor: pointer; }
    @media (max-width: 640px) { .site-footer { padding: 28px 20px; } }

    /* The button again where interest peaks, on trade pages. */
    .site-mid-cta { display: flex; flex-wrap: wrap; align-items: center; gap: 12px 20px; }
    .site-mid-cta .cta-sub { margin: 0; }

    /* Phones: the main action stays one tap away once the hero scrolls up. */
    .site-sticky-cta { display: none; }
    @media (max-width: 768px) {
      .site-sticky-cta { display: block; position: fixed; left: 0; right: 0; bottom: 0; z-index: 50; padding: 10px 16px calc(10px + env(safe-area-inset-bottom)); background: var(--bg); border-top: 1px solid var(--border); transform: translateY(110%); visibility: hidden; transition: transform 0.2s ease, visibility 0.2s; }
      .site-sticky-cta.is-shown { transform: none; visibility: visible; }
      .site-sticky-cta .cta-btn { width: 100%; }
      body.has-sticky-cta .site-footer { padding-bottom: calc(96px + env(safe-area-inset-bottom)); }
    }

    .site-demo { display: grid; gap: 14px; }
    .site-demo-shots { display: flex; gap: 16px; flex-wrap: wrap; align-items: flex-start; }
    .site-demo img { width: 220px; max-width: 100%; height: auto; border: 1px solid var(--border); border-radius: var(--radius); }
    .site-demo p { font-size: 15px; color: var(--text-dim); line-height: 1.6; }
    .site-demo a { color: var(--text); }
    .site-proof blockquote { margin: 0 0 12px; padding: 14px 16px; border-left: 3px solid var(--text-dim); background: var(--surface); font-size: 16px; line-height: 1.6; }
    .site-proof cite { display: block; margin-top: 6px; font-style: normal; font-size: 14px; color: var(--text-dim); }

    @media (prefers-reduced-motion: reduce) { .cta-btn, .site-btn-action, .site-sticky-cta, .card, .feature { transition: none; } }
  </style>
  `;

// The FAQ link goes to the page's own FAQ when it has one.
function navBlock({ hasFaq }) {
  return `
  <nav class="site-nav" aria-label="Main">
    <a href="${SITE_URL}" class="nav-brand">Invoice <span class="nav-brand-divider">|</span> <span class="nav-brand-chip">Prepper</span></a>
    <div class="site-nav-links">
      <a href="${SITE_URL}/#how-it-works" class="site-nav-link">How it works</a>
      <a href="${SITE_URL}/pricing" class="site-nav-link">Pricing</a>
      <a href="${hasFaq ? "#faq" : `${SITE_URL}/#faq`}" class="site-nav-link">FAQ</a>
    </div>
    <div class="site-nav-right">
      <a href="${SITE_URL}/?signin=1" class="site-btn-secondary">Sign in</a>
      <a href="${SITE_URL}/?signup=1" class="site-btn-action">Sign up</a>
    </div>
  </nav>
  `;
}

// Trade pages: the button again after the section where interest peaks.
function midCtaBlock() {
  return `
  <div class="wrap section site-mid-cta">
    <a href="${SITE_URL}/?signup=1" class="cta-btn">${escapeHtml(HERO.cta)}</a>
    <p class="cta-sub">${escapeHtml(HERO.desc.replace(/^Create, send, and track invoices\. /, ""))}</p>
  </div>
  `;
}

// Trade pages, phones only: a slim bar once the hero's button is off screen.
function stickyCtaBlock() {
  return `
  <div class="site-sticky-cta" aria-hidden="true">
    <a href="${SITE_URL}/?signup=1" class="cta-btn" tabindex="-1">${escapeHtml(HERO.cta)}</a>
  </div>
  `;
}

// The footer theme switch and the sticky bar, without a framework.
const SITE_SCRIPT = `
  <script>
    (function () {
      var root = document.documentElement;
      var toggle = document.querySelector("[data-theme-toggle]");
      function show() {
        var dark = root.getAttribute("data-theme") === "dark";
        if (!toggle) return;
        toggle.setAttribute("aria-pressed", dark ? "true" : "false");
        toggle.textContent = "Dark mode: " + (dark ? "on" : "off");
      }
      if (toggle) {
        toggle.addEventListener("click", function () {
          var dark = root.getAttribute("data-theme") !== "dark";
          if (dark) root.setAttribute("data-theme", "dark"); else root.removeAttribute("data-theme");
          try { localStorage.setItem("dark_mode", dark ? "1" : "0"); } catch (e) {}
          show();
        });
      }
      show();
      var bar = document.querySelector(".site-sticky-cta");
      var heroButton = document.querySelector(".hero .cta-btn");
      if (bar && heroButton && "IntersectionObserver" in window) {
        document.body.classList.add("has-sticky-cta");
        var link = bar.querySelector("a");
        new IntersectionObserver(function (entries) {
          var past = !entries[0].isIntersecting && entries[0].boundingClientRect.top < 0;
          bar.classList.toggle("is-shown", past);
          bar.setAttribute("aria-hidden", past ? "false" : "true");
          link.tabIndex = past ? 0 : -1;
        }).observe(heroButton);
      }
    })();
  </script>
  `;

export function footerHtml({ year = new Date().getUTCFullYear(), indent = "  " } = {}) {
  const groups = FOOTER_GROUPS.map((g) => {
    const links = footerLinks(g.id).map((p) => `${indent}        <li><a href="${SITE_URL}${p.path === "/" ? "" : p.path}">${escapeHtml(p.label)}</a></li>`);
    if (g.id === "company") links.push(`${indent}        <li><a href="mailto:${SUPPORT_EMAIL}">Contact</a></li>`);
    return `${indent}    <div>
${indent}      <h2>${escapeHtml(g.label)}</h2>
${indent}      <ul>
${links.join("\n")}
${indent}      </ul>
${indent}    </div>`;
  });
  return `
${indent}<footer class="site-footer">
${indent}  <div class="site-footer-grid">
${groups.join("\n")}
${indent}  </div>
${indent}  <button type="button" class="site-theme-toggle" data-theme-toggle aria-pressed="false">Dark mode: off</button>
${indent}  <p class="site-footer-legal">&copy; ${year} ${escapeHtml(LEGAL_LINE)}</p>
${indent}</footer>
${indent}`;
}

// The visible FAQ on a page: each .faq-q followed by its .faq-a.
export function visibleFaq(html) {
  const pairs = [];
  // Pages write the pair as <div>s, <h3> and <p>, or two <p>s; all are read.
  const re = /<(div|h3|p) class="faq-q">([\s\S]*?)<\/\1>\s*<(div|p) class="faq-a">([\s\S]*?)<\/\3>/g;
  let m;
  while ((m = re.exec(html))) pairs.push({ q: htmlToText(m[2]), a: htmlToText(m[4]) });
  const questions = (html.match(/class="faq-q"/g) || []).length;
  if (questions !== pairs.length) throw new Error(`FAQ markup: ${questions} questions but ${pairs.length} question and answer pairs`);
  return pairs;
}

function faqLd(pairs) {
  const data = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: pairs.map(({ q, a }) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })),
  };
  return `
  <script type="application/ld+json">
  ${jsonForScript(data).replace(/\n/g, "\n  ")}
  </script>
  `;
}

function appLd() {
  const pro = PLAN_PRICES_CENTS.pro;
  const dollars = (cents) => (cents / 100).toFixed(2);
  const offers = [];
  for (const currency of ["CAD", "USD"]) {
    offers.push({ "@type": "Offer", name: `Free (${currency})`, price: "0", priceCurrency: currency, description: FREE_FEATURES.join(". ") });
    offers.push({ "@type": "Offer", name: `Pro, monthly (${currency})`, price: dollars(pro.month), priceCurrency: currency, description: `Per month, first month free. ${PRO_FEATURES.join(". ")}` });
    offers.push({ "@type": "Offer", name: `Pro, yearly (${currency})`, price: dollars(pro.year), priceCurrency: currency, description: `Per year, first month free. ${PRO_FEATURES.join(". ")}` });
  }
  const data = {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: "InvoicePrepper",
    url: SITE_URL,
    applicationCategory: "BusinessApplication",
    operatingSystem: "Web",
    description: `Free invoice generator for freelancers, contractors, and small businesses. Make an invoice, download the PDF, and track who has paid. ${PLAN_SENTENCES.proAdds}`,
    image: SHARE_IMAGE.url,
    offers,
    publisher: { "@type": "Organization", name: "InvoicePrepper", url: SITE_URL },
  };
  return `
    <script type="application/ld+json">
    ${jsonForScript(data).replace(/\n/g, "\n    ")}
    </script>
    `;
}

// Product screenshots, for the trade pages. Real screens from the app with
// sample data, plus the sample PDF.
function demoBlock() {
  return `
  <div class="wrap section site-demo">
    <h2>See what you get</h2>
    <div class="site-demo-shots">
      <img src="/screens/new-invoice-phone.png" width="390" height="844" loading="lazy" alt="The new invoice form on a phone, filled in with a sample client, two line items and HST" />
      <img src="/screens/invoice-list-phone.png" width="390" height="844" loading="lazy" alt="The invoice list on a phone, showing which invoices are paid, sent and overdue" />
    </div>
    <p>The real app on a phone, with sample data. <a href="/sample-invoice.pdf">Open a sample invoice PDF</a> to see what your client gets.</p>
  </div>
  `;
}

// Monthly and yearly prices, regular and with the Community discount.
function priceTable() {
  const saving = formatCad(yearlySavingCents("pro"), { forceCents: true });
  return `
    <table class="price-table">
      <thead><tr><th scope="col">Pro</th><th scope="col">Monthly</th><th scope="col">Yearly</th></tr></thead>
      <tbody>
        <tr><th scope="row">Regular price</th><td>${PRO_MONTH} a month</td><td>${PRO_YEAR} a year</td></tr>
        <tr><th scope="row">With the Community discount</th><td>${COMMUNITY_MONTH} a month</td><td>${COMMUNITY_YEAR} a year</td></tr>
      </tbody>
    </table>
    <p>The same numbers in US dollars or Canadian dollars. Yearly saves ${saving} compared with 12 monthly payments. Either way, the first month is free.</p>
    `;
}

const LISTS = { free: FREE_FEATURES, pro: PRO_FEATURES };
const PRICES = { month: PRO_MONTH, year: PRO_YEAR, communityMonth: COMMUNITY_MONTH, communityYear: COMMUNITY_YEAR };

// Fills every <!-- site:KIND:NAME --> marker from `values`.
function fillMarkers(html, kind, values, render, file) {
  const re = new RegExp(`<!-- site:${kind}:(\\w+) -->[\\s\\S]*?<!-- \\/site:${kind}:\\1 -->`, "g");
  return html.replace(re, (m, name) => {
    if (!(name in values)) throw new Error(`${file}: unknown ${kind} "${name}"`);
    return `<!-- site:${kind}:${name} -->${render(values[name])}<!-- /site:${kind}:${name} -->`;
  });
}

// Hidden until socialProof.js has real entries.
function proofBlock() {
  if (TESTIMONIALS.length === 0 && !STATS) return "";
  const quotes = TESTIMONIALS.map((t) => `
    <blockquote>${escapeHtml(t.quote)}<cite>${escapeHtml(t.name)}${t.role ? `, ${escapeHtml(t.role)}` : ""}</cite></blockquote>`).join("");
  const stat = STATS ? `
    <p>${STATS.invoicesCreated.toLocaleString("en-CA")} invoices made with InvoicePrepper (as of ${escapeHtml(STATS.asOf)}).</p>` : "";
  return `
  <div class="wrap section site-proof">
    <h2>What people say</h2>${stat}${quotes}
  </div>
  `;
}

// ─── The homepage words as HTML, inside #root ────────────────────────────────

function prerenderBlock() {
  const pricing = pricingCopy(null);
  const li = (items) => items.map((t) => `<li>${escapeHtml(t)}</li>`).join("");
  const faq = landingFaq(null).map(({ q, a, email }) => {
    const answer = email
      ? escapeHtml(a).replace(SUPPORT_EMAIL, `<a href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a>`)
      : escapeHtml(a);
    return `<h3>${escapeHtml(q)}</h3><p>${answer}</p>`;
  }).join("\n          ");
  const proof = proofBlock().trim();
  return `
      <div id="ssr" class="ssr">
        <header><a href="/">InvoicePrepper</a> · <a href="/pricing">Pricing</a> · <a href="/?signup=1">Sign up</a></header>
        <main>
          <p>${escapeHtml(HERO.eyebrow)}</p>
          <h1>${escapeHtml(HERO.titleLines.join(" "))}</h1>
          <p>${escapeHtml(HERO.desc)}</p>
          <p><a href="/?signup=1">${escapeHtml(HERO.cta)}</a> · <a href="/sample-invoice.pdf">${escapeHtml(HERO.secondary)}</a></p>
          <ul>${TRUST.map((t) => `<li>${escapeHtml(t.text)}</li>`).join("")}</ul>
          <h2>${escapeHtml(STEPS.title)}</h2>
          ${STEPS.items.map((s) => `<h3>${escapeHtml(s.label)}</h3><p>${escapeHtml(s.desc)}</p>`).join("\n          ")}
          <h2>${escapeHtml(PHONE.title)}</h2>
          <p>${escapeHtml(PHONE.desc)}</p>
          <p>${escapeHtml(PHONE.pro)}</p>
          <h2>${escapeHtml(pricing.title)}</h2>
          <p>${escapeHtml(pricing.sub)}</p>
          <h3>Free: $0</h3><ul>${li(FREE_FEATURES)}</ul>
          <h3>Pro: ${PRO_MONTH} a month or ${PRO_YEAR} a year</h3><ul>${li(PRO_FEATURES)}</ul>
          <p>${escapeHtml(pricing.proNote)} ${escapeHtml(PLAN_SENTENCES.community)} <a href="/pricing">Full pricing</a></p>${proof ? `\n          ${proof}` : ""}
          <h2>Common questions</h2>
          ${faq}
          <h2>${escapeHtml(FINAL_CTA.title)}</h2>
          <p>${escapeHtml(FINAL_CTA.sub)}</p>
          <p><a href="/?signup=1">${escapeHtml(FINAL_CTA.cta)}</a></p>
        </main>${footerHtml({ indent: "        " }).replace(/\s+$/, "")}
      </div>
    `;
}

// ─── Building one page ───────────────────────────────────────────────────────

function removeOldSocialTags(html) {
  const end = html.indexOf("</head>");
  const head = html.slice(0, end)
    .replace(/^[ \t]*<meta\s+(property="og:[^"]*"|name="twitter:[^"]*")[^>]*>[ \t]*\r?\n/gm, "")
    .replace(/^[ \t]*<!-- (Open Graph|Twitter \/ X Card) -->[ \t]*\r?\n/gm, "");
  return head + html.slice(end);
}

function afterCanonical(html, block) {
  const m = html.match(/^([ \t]*)<link rel="canonical"[^>]*>[ \t]*\r?\n/m);
  if (!m) return html.replace("</head>", `  ${block}\n</head>`);
  const at = m.index + m[0].length;
  return html.slice(0, at) + `${m[1]}${block}\n` + html.slice(at);
}

function replaceFaqScript(html, block) {
  // One script only: the match may not run past a </script> into the next.
  const re = /[ \t]*<script type="application\/ld\+json">(?:(?!<\/script>)[\s\S])*?"@type":\s*"FAQPage"(?:(?!<\/script>)[\s\S])*<\/script>/;
  if (re.test(html)) return html.replace(re, `  ${block}`);
  return html.replace("</head>", `  ${block}\n</head>`);
}

function replaceTopNav(html, block) {
  const re = /[ \t]*<nav\b[^>]*>(?:(?!<\/nav>)[\s\S])*?class="nav-brand"[\s\S]*?<\/nav>/;
  return html.replace(re, `  ${block}`);
}

function replaceFooter(html, block) {
  const re = /[ \t]*<footer\b[\s\S]*<\/footer>/;
  return html.replace(re, `  ${block}`);
}

// After the hero: its <div class="wrap hero"> has no nested divs.
function afterHero(html, block) {
  const start = html.indexOf('<div class="wrap hero">');
  if (start === -1) return html;
  const end = html.indexOf("</div>", start) + "</div>".length;
  return `${html.slice(0, end)}\n\n  ${block}${html.slice(end)}`;
}

// Right after <meta name="viewport">, so the theme is set before any paint.
function afterViewport(html, block) {
  const m = html.match(/^([ \t]*)<meta name="viewport"[^>]*>[ \t]*\r?\n/m);
  if (!m) return html;
  const at = m.index + m[0].length;
  return html.slice(0, at) + `${m[1]}${block}\n` + html.slice(at);
}

// Just before the heading above the page's first FAQ question, so the nav's
// FAQ link (#faq) lands on the heading.
function beforeFaqHeading(html, block) {
  const q = html.indexOf('class="faq-q"');
  const h2 = q === -1 ? -1 : html.lastIndexOf("<h2", q);
  if (h2 === -1) return html;
  return `${html.slice(0, h2)}${block}\n    ${html.slice(h2)}`;
}

// After the first "What ..." section (what every invoice needs, what the
// invoice looks like), where interest peaks; before the FAQ if there is none.
function afterFirstWhatSection(html, block) {
  const h = html.search(/<h2>What /);
  if (h !== -1) {
    const hr = html.indexOf('<div class="wrap"><hr /></div>', h);
    if (hr !== -1) return `${html.slice(0, hr)}${block}\n\n  ${html.slice(hr)}`;
  }
  return beforeFaqSection(html, block);
}

// Before the FAQ, or before the closing call to action on pages without one.
function beforeFaqSection(html, block) {
  let at = html.search(/[ \t]*<div class="wrap section faq-section">/);
  if (at === -1) at = html.search(/[ \t]*<div class="final-cta">/);
  if (at === -1) return html;
  return `${html.slice(0, at)}  ${block}\n\n${html.slice(at)}`;
}

function buildStaticPage(page, html) {
  try {
    return buildStaticPageParts(page, html);
  } catch (err) {
    throw new Error(`${page.file}: ${err.message}`);
  }
}

function buildStaticPageParts(page, html) {
  const meta = pageMeta(html, page);
  let out = removeOldSocialTags(html);
  out = setBlock(out, "social", socialBlock(meta), afterCanonical);
  out = setBlock(out, "theme-script", THEME_SCRIPT, afterViewport);
  out = setBlock(out, "chrome-css", CHROME_CSS, (h, b) => h.replace("</head>", `  ${b}\n</head>`));
  const hasFaq = (out.match(/class="faq-q"/g) || []).length > 0;
  out = setBlock(out, "nav", navBlock({ hasFaq }), replaceTopNav);
  out = setBlock(out, "footer", footerHtml(), replaceFooter);
  out = setBlock(out, "scripts", SITE_SCRIPT, (h, b) => h.replace("</body>", `  ${b}\n</body>`));
  if (hasFaq && !/id="faq"/.test(out.replace(/<!-- site:faq-anchor -->[\s\S]*?<!-- \/site:faq-anchor -->/, ""))) {
    out = setBlock(out, "faq-anchor", '<span id="faq"></span>', beforeFaqHeading);
  }

  // Plan words first, so the FAQ data below reads the final text.
  out = fillMarkers(out, "plan", PLAN_SENTENCES, escapeHtml, page.file);
  out = fillMarkers(out, "price", PRICES, escapeHtml, page.file);
  out = fillMarkers(out, "list", LISTS, (items) => items.map((t) => `<li>${escapeHtml(t)}</li>`).join(""), page.file);
  out = setBlock(out, "price-table", priceTable());

  if (TRADE_PATHS.has(page.path)) {
    out = setBlock(out, "demo", demoBlock(), afterHero);
    out = setBlock(out, "proof", proofBlock(), beforeFaqSection);
    out = setBlock(out, "mid-cta", midCtaBlock(), afterFirstWhatSection);
    out = setBlock(out, "sticky-cta", stickyCtaBlock(), (h, b) => h.replace("<!-- site:scripts -->", `${b}\n  <!-- site:scripts -->`));
  }
  if (page.path === "/pricing") out = setBlock(out, "proof", proofBlock());

  const faq = visibleFaq(out);
  if (faq.length > 0) out = setBlock(out, "faq-ld", faqLd(faq), replaceFaqScript);
  return out;
}

function buildHomepage(html) {
  const meta = pageMeta(html, { path: "/" });
  let out = removeOldSocialTags(html);
  out = setBlock(out, "social", socialBlock(meta).replace(/\n  /g, "\n    "), afterCanonical);
  out = setBlock(out, "app-ld", appLd(), (h, b) => h.replace(
    /[ \t]*<!-- Structured Data: SoftwareApplication -->\s*<script type="application\/ld\+json">[\s\S]*?<\/script>/,
    `    ${b}`,
  ));
  out = setBlock(out, "faq-ld", faqLd(landingFaq(null)).replace(/\n  /g, "\n    "), (h, b) => h.replace("</head>", `    ${b}\n  </head>`));
  out = setBlock(out, "prerender", prerenderBlock(), (h, b) => h.replace('<div id="root"></div>', `<div id="root">${b}</div>`));
  return out;
}

// ─── Sitemap ─────────────────────────────────────────────────────────────────

const hash = (text) => createHash("sha256").update(text).digest("hex").slice(0, 16);

function sitemapXml(dates) {
  const urls = SITE_PAGES.map((p) => `  <url>
    <loc>${SITE_URL}${p.path}</loc>
    <lastmod>${dates[p.path]}</lastmod>
    <changefreq>${p.changefreq}</changefreq>
    <priority>${p.priority}</priority>
  </url>`);
  return `<?xml version="1.0" encoding="UTF-8"?>
<!-- Written by scripts/site/build-site.mjs from src/lib/sitePages.js. Edit those, not this file. -->
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.join("\n")}
</urlset>
`;
}

// ─── Run ─────────────────────────────────────────────────────────────────────

/*
  Builds every page in memory. Returns { files: [{ path, before, after }],
  lastmod, sitemap }. `today` is "YYYY-MM-DD", the date a changed page gets.
*/
export function buildSite({ today = new Date().toISOString().slice(0, 10) } = {}) {
  const previous = existsSync(LASTMOD_FILE) ? JSON.parse(readFileSync(LASTMOD_FILE, "utf8")) : {};
  const files = [];
  const lastmod = {};
  for (const page of SITE_PAGES) {
    const path = join(ROOT, page.file);
    const before = readFileSync(path, "utf8");
    const after = page.path === "/" ? buildHomepage(before) : buildStaticPage(page, before);
    files.push({ path, before, after });
    const h = hash(after);
    lastmod[page.path] = previous[page.path]?.hash === h ? previous[page.path] : { hash: h, lastmod: today };
  }
  const dates = Object.fromEntries(Object.entries(lastmod).map(([k, v]) => [k, v.lastmod]));
  const lastmodJson = `${JSON.stringify(lastmod, null, 2)}\n`;
  files.push({ path: LASTMOD_FILE, before: existsSync(LASTMOD_FILE) ? readFileSync(LASTMOD_FILE, "utf8") : "", after: lastmodJson });
  files.push({ path: SITEMAP_FILE, before: readFileSync(SITEMAP_FILE, "utf8"), after: sitemapXml(dates) });
  return { files, dates };
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const check = process.argv.includes("--check");
  const { files } = buildSite();
  const stale = files.filter((f) => f.before !== f.after);
  if (check) {
    if (stale.length) {
      console.error(`These files are out of date. Run "npm run site" in frontend/:\n  ${stale.map((f) => f.path.slice(ROOT.length + 1)).join("\n  ")}`);
      process.exit(1);
    }
    console.log("Site files are up to date.");
  } else {
    for (const f of stale) writeFileSync(f.path, f.after);
    console.log(stale.length ? `Updated ${stale.length} file(s).` : "Site files are up to date.");
  }
}
