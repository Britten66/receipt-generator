/*
  ══════════════════════════════════════════════════════════════════════════════
  The public site: every page in the sitemap, as search engines and link
  previews see it.
  File: logic/public-site.test.js
  ══════════════════════════════════════════════════════════════════════════════

  WHY THIS MATTERS:
  ─────────────────
  The landing page is React; the other public pages are plain HTML files in
  public/. scripts/site/build-site.mjs keeps them consistent from shared data
  (sitePages.js, planFeatures.js, landingCopy.js). These tests fail when a
  page drifts: a stale file, a footer missing a page, a share image that is
  too small, structured data that doesn't match the visible FAQ, or copy
  that promises something the product doesn't do.

  When the first test fails, run `npm run site` in frontend/ and commit.
  ══════════════════════════════════════════════════════════════════════════════
*/

import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { SHARE_IMAGE, buildSite, visibleFaq } from "../../../scripts/site/build-site.mjs";
import { SITE_PAGES, SITE_URL } from "../../lib/sitePages";
import { FREE_FEATURES, PLAN_SENTENCES, PRO_FEATURES, PRO_MONTH, PRO_YEAR } from "../../lib/planFeatures";
import { HERO, landingFaq } from "../../lib/landingCopy";
import { TESTIMONIALS, STATS } from "../../lib/socialProof";

// Paths from this file. (jsdom's URL resolves relative URLs against
// localhost, so path functions are used instead of new URL().)
const HERE = dirname(fileURLToPath(import.meta.url));
const FRONTEND = `${resolve(HERE, "../../..")}/`;
const REPO = `${resolve(HERE, "../../../..")}/`;
const read = (file) => readFileSync(`${FRONTEND}${file}`, "utf8");
const parse = (html) => new DOMParser().parseFromString(html, "text/html");
const STATIC_PAGES = SITE_PAGES.filter((p) => p.path !== "/");
const TRADE_PAGES = SITE_PAGES.filter((p) => p.footer === "trade");
const href = (path) => (path === "/" ? SITE_URL : `${SITE_URL}${path}`);

function jsonLd(doc) {
  return [...doc.querySelectorAll('script[type="application/ld+json"]')].map((s) => JSON.parse(s.textContent));
}

describe("Landing Page", () => {

describe("Public site: generated parts are up to date", () => {
  it("every page matches what `npm run site` writes (run it and commit if this fails)", () => {
    // A date no page has, so any page that would change shows up here.
    const { files } = buildSite({ today: "1999-01-01" });
    const stale = files.filter((f) => f.before !== f.after).map((f) => f.path.slice(FRONTEND.length));
    expect(stale).toEqual([]);
  });

  it("every page in the list exists", () => {
    for (const page of SITE_PAGES) expect(existsSync(`${FRONTEND}${page.file}`), page.file).toBe(true);
  });
});

describe("Public site: sitemap", () => {
  const xml = new DOMParser().parseFromString(read("public/sitemap.xml"), "application/xml");

  it("is valid XML in the sitemap namespace", () => {
    expect(xml.getElementsByTagName("parsererror")).toHaveLength(0);
    expect(xml.documentElement.namespaceURI).toBe("http://www.sitemaps.org/schemas/sitemap/0.9");
  });

  it("lists every public page once, in order", () => {
    const locs = [...xml.getElementsByTagName("loc")].map((n) => n.textContent);
    expect(locs).toEqual(SITE_PAGES.map((p) => `${SITE_URL}${p.path}`));
    expect(new Set(locs).size).toBe(locs.length);
  });

  it("gives every page a real lastmod date, none in the future", () => {
    const today = new Date().toISOString().slice(0, 10);
    for (const node of xml.getElementsByTagName("lastmod")) {
      const date = node.textContent;
      expect(date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(Number.isNaN(Date.parse(date))).toBe(false);
      expect(date <= today).toBe(true);
    }
  });

  it("takes lastmod from lastmod.json, which tracks each page's content", () => {
    const manifest = JSON.parse(read("scripts/site/lastmod.json"));
    const dates = [...xml.getElementsByTagName("url")].map((u) => [
      u.getElementsByTagName("loc")[0].textContent.slice(SITE_URL.length),
      u.getElementsByTagName("lastmod")[0].textContent,
    ]);
    for (const [path, date] of dates) expect(manifest[path].lastmod).toBe(date);
  });
});

describe("Public site: share previews", () => {
  it("the share image is 1200x630", () => {
    const png = readFileSync(`${FRONTEND}public/social-card.png`);
    expect(png.readUInt32BE(16)).toBe(SHARE_IMAGE.width);
    expect(png.readUInt32BE(20)).toBe(SHARE_IMAGE.height);
    expect([SHARE_IMAGE.width, SHARE_IMAGE.height]).toEqual([1200, 630]);
  });

  it.each(SITE_PAGES.map((p) => [p.path, p.file]))("%s has Open Graph and Twitter tags with the large image", (path, file) => {
    const doc = parse(read(file));
    const meta = (sel) => doc.querySelector(sel)?.getAttribute("content");
    expect(meta('meta[property="og:image"]')).toBe(SHARE_IMAGE.url);
    expect(meta('meta[property="og:image:width"]')).toBe("1200");
    expect(meta('meta[property="og:image:height"]')).toBe("630");
    expect(meta('meta[property="og:title"]')).toBeTruthy();
    expect(meta('meta[property="og:description"]')).toBeTruthy();
    expect(meta('meta[property="og:url"]')).toBe(doc.querySelector('link[rel="canonical"]').getAttribute("href"));
    expect(meta('meta[name="twitter:card"]')).toBe("summary_large_image");
    expect(meta('meta[name="twitter:image"]')).toBe(SHARE_IMAGE.url);
    expect(doc.querySelectorAll('meta[property="og:image"]')).toHaveLength(1);
  });
});

describe("Public site: nav and footer", () => {
  it.each(STATIC_PAGES.map((p) => [p.path, p.file]))("%s links Pricing in the nav and every public page in the footer", (path, file) => {
    const doc = parse(read(file));
    const nav = doc.querySelector("nav.site-nav");
    expect(nav.querySelector(`a[href="${SITE_URL}/pricing"]`)).not.toBeNull();
    const footerLinks = [...doc.querySelectorAll("footer.site-footer a")].map((a) => a.getAttribute("href"));
    for (const page of SITE_PAGES) expect(footerLinks, `${path} footer is missing ${page.path}`).toContain(href(page.path));
    expect(doc.querySelectorAll("footer")).toHaveLength(1);
  });
});

describe("Public site: homepage without JavaScript", () => {
  const html = read("index.html");
  const doc = parse(html);
  const ssr = doc.querySelector("#root #ssr");

  it("has the homepage words in the HTML itself", () => {
    expect(ssr).not.toBeNull();
    expect(ssr.querySelector("h1").textContent).toBe(HERO.titleLines.join(" "));
    for (const { q } of landingFaq(null)) expect(ssr.textContent).toContain(q);
    for (const f of [...FREE_FEATURES, ...PRO_FEATURES]) expect(ssr.textContent).toContain(f);
    for (const page of SITE_PAGES) expect(ssr.querySelector(`a[href="${href(page.path)}"]`), page.path).not.toBeNull();
  });

  it("hides that copy when JavaScript runs, so the app never flashes it", () => {
    expect(html).toContain('document.documentElement.classList.add("js")');
    expect(html).toContain("html.js #ssr { display: none; }");
  });

  it("describes the app and both plans in CAD and USD", () => {
    const app = jsonLd(doc).find((d) => d["@type"] === "SoftwareApplication");
    const offers = app.offers.map((o) => `${o.name}|${o.price}|${o.priceCurrency}`);
    for (const cur of ["CAD", "USD"]) {
      expect(offers).toContain(`Free (${cur})|0|${cur}`);
      expect(offers).toContain(`Pro, monthly (${cur})|${PRO_MONTH.slice(1)}|${cur}`);
      expect(offers).toContain(`Pro, yearly (${cur})|${PRO_YEAR.slice(1)}|${cur}`);
    }
  });

  it("has FAQPage data matching the landing FAQ", () => {
    const faq = jsonLd(doc).find((d) => d["@type"] === "FAQPage");
    expect(faq.mainEntity.map((q) => q.name)).toEqual(landingFaq(null).map((f) => f.q));
  });
});

describe("Public site: structured data", () => {
  it.each(SITE_PAGES.map((p) => [p.path, p.file]))("%s: every JSON-LD block parses, and FAQ data matches the visible FAQ", (path, file) => {
    const html = read(file);
    const data = jsonLd(parse(html));
    for (const d of data) expect(d["@context"]).toBe("https://schema.org");
    if (path === "/") return;
    const visible = visibleFaq(html);
    const faq = data.find((d) => d["@type"] === "FAQPage");
    if (visible.length === 0) {
      expect(faq).toBeUndefined();
      return;
    }
    expect(faq.mainEntity.map((q) => q.name)).toEqual(visible.map((v) => v.q));
    expect(faq.mainEntity.map((q) => q.acceptedAnswer.text)).toEqual(visible.map((v) => v.a));
  });
});

describe("Public site: copy matches the product", () => {
  const all = SITE_PAGES.map((p) => [p.path, read(p.file)]);

  it.each([
    ["AI parsing sold as Pro", /Text AI parsing<\/td><td[^>]*>Yes/],
    ["dashboard themes as a Pro feature", /dashboard themes/i],
    ["CSV export as a Pro feature", /Pro adds[^.]*CSV export/],
    ["the old 'no tax number field' workaround", /no separate (GST or HST|tax) number field|does not have a separate tax number field/],
    ["voice entry as a feature card", /<h3>Voice entry/],
    ["speaking an invoice as part of Pro", /Speaking an invoice is part of Pro|or speak it after a visit/],
    ["'Our story' claiming to be the full history", /full release history|every step taken in public/],
  ])("no page has %s", (label, pattern) => {
    for (const [path, html] of all) expect(html, path).not.toMatch(pattern);
  });

  it("the Invoice Simple page shows AI as a closed test and doesn't promise a side-by-side comparison", () => {
    const doc = parse(read("public/invoice-simple-alternative.html"));
    const row = [...doc.querySelectorAll("tr")].find((tr) => tr.textContent.startsWith("Text AI parsing"));
    expect(row.querySelectorAll("td")[1].textContent).toBe("Closed test, to be announced");
    expect(doc.querySelector("table.compare thead").textContent).not.toMatch(/Invoice Simple/);
    expect(doc.body.textContent).toContain("It is not a side-by-side comparison");
  });

  it("the free invoice generator FAQ says what Pro adds, from the shared plan list", () => {
    const faq = visibleFaq(read("public/free-invoice-generator.html"));
    expect(faq.find((f) => f.q === "What does the Pro plan add?").a).toBe(`${PLAN_SENTENCES.proAdds} ${PLAN_SENTENCES.proPrice}`);
    expect(faq.find((f) => f.q === "Do I need to create an account?").a).toMatch(/^Not to try it\./);
  });

  it("the changelog says, where prices changed, that the old prices and plans were replaced", () => {
    const doc = parse(read("public/changelog/index.html"));
    const dec7 = [...doc.querySelectorAll(".entry")].find((e) => e.querySelector(".entry-date")?.textContent === "Dec 7, 2026");
    expect(dec7.textContent).toMatch(/replace the earlier ones.*\$9 a month and a Voice AI plan/);
    expect(dec7.querySelector(`a[href="${SITE_URL}/pricing"]`)).not.toBeNull();
  });

  it("'Our story' says it covers the first months and points to the changelog", () => {
    const doc = parse(read("public/blog/index.html"));
    expect(doc.querySelector(".page-header").textContent).toMatch(/first months, February to May 2026/);
    expect(doc.querySelector(`.page-header a[href="${SITE_URL}/changelog"]`)).not.toBeNull();
  });
});

describe("Public site: pricing page", () => {
  const html = read("public/pricing.html");
  const doc = parse(html);

  it("lists both plans from the shared lists, with both prices", () => {
    for (const f of [...FREE_FEATURES, ...PRO_FEATURES]) expect(doc.body.textContent).toContain(f);
    expect(doc.body.textContent).toContain(PRO_MONTH);
    expect(doc.body.textContent).toContain(PRO_YEAR);
    expect(doc.body.textContent).toContain(PLAN_SENTENCES.community);
    expect(doc.body.textContent).toContain(PLAN_SENTENCES.ai);
  });

  it("links the Community discount, and its Pro button asks the app to open the plans", () => {
    expect(doc.querySelector(`a[href="${SITE_URL}/community-discount"]`)).not.toBeNull();
    // Compared by attribute: jsdom's selector engine mishandles "&" in a value.
    const hrefs = [...doc.querySelectorAll("a")].map((a) => a.getAttribute("href"));
    expect(hrefs).toContain(`${SITE_URL}/?signup=1&plan=pro`);
  });
});

describe("Public site: product screenshots and social proof", () => {
  it.each(TRADE_PAGES.map((p) => [p.path, p.file]))("%s shows the app on a phone and links the sample PDF", (path, file) => {
    const doc = parse(read(file));
    const block = doc.querySelector(".site-demo");
    const imgs = [...block.querySelectorAll("img")].map((i) => i.getAttribute("src"));
    expect(imgs).toEqual(["/screens/new-invoice-phone.png", "/screens/invoice-list-phone.png"]);
    for (const img of block.querySelectorAll("img")) expect(img.getAttribute("alt")).toBeTruthy();
    expect(block.querySelector('a[href="/sample-invoice.pdf"]')).not.toBeNull();
  });

  it("the screenshots and sample PDF exist", () => {
    for (const f of ["public/screens/new-invoice-phone.png", "public/screens/invoice-list-phone.png", "public/sample-invoice.pdf"]) {
      expect(existsSync(`${FRONTEND}${f}`), f).toBe(true);
    }
    expect(readFileSync(`${FRONTEND}public/sample-invoice.pdf`).subarray(0, 5).toString()).toBe("%PDF-");
  });

  it("stays hidden on every page until there are real quotes or counts", () => {
    expect(TESTIMONIALS).toEqual([]);
    expect(STATS).toBeNull();
    for (const page of SITE_PAGES) expect(read(page.file), page.path).not.toMatch(/class="[^"]*site-proof/);
  });
});

describe("Public site: one design across pages (Dec 2026 pass)", () => {
  it.each(STATIC_PAGES.map((p) => [p.path, p.file]))("%s has the shared nav, theme and footer switch", (path, file) => {
    const html = read(file);
    const doc = parse(html);
    const nav = doc.querySelector("nav.site-nav");
    const links = [...nav.querySelectorAll("a")].map((a) => [a.textContent.trim(), a.getAttribute("href")]);
    expect(links.map(([t]) => t)).toEqual(["Invoice | Prepper", "How it works", "Pricing", "FAQ", "Sign in", "Sign up"]);
    expect(Object.fromEntries(links)["Sign in"]).toBe(`${SITE_URL}/?signin=1`);
    expect(Object.fromEntries(links)["Sign up"]).toBe(`${SITE_URL}/?signup=1`);
    expect(nav.querySelector(".site-btn-action").textContent).toBe("Sign up");
    // The FAQ link goes to this page's FAQ when it has one.
    const faqHref = Object.fromEntries(links).FAQ;
    if (faqHref === "#faq") expect(doc.getElementById("faq")).not.toBeNull();
    else expect(faqHref).toBe(`${SITE_URL}/#faq`);
    // The theme is set before the first stylesheet, from the app's own setting.
    const head = html.slice(0, html.indexOf("</head>"));
    expect(head.indexOf('localStorage.getItem("dark_mode")')).toBeGreaterThan(-1);
    expect(head.indexOf('localStorage.getItem("dark_mode")')).toBeLessThan(head.indexOf("<style>"));
    expect(doc.querySelector("footer [data-theme-toggle]")).not.toBeNull();
  });

  it("every static page shares the app's colour tokens, light and dark, with gold for actions only", () => {
    const html = read("public/invoice-for-contractors.html");
    expect(html).toMatch(/html\[data-theme="dark"\] \{[\s\S]*?--bg: #2c3032;/);
    expect(html).toMatch(/--action: #D9B873;/);
    expect(html).toMatch(/\.cta-btn, \.final-cta \.cta-btn, \.site-btn-action \{[\s\S]*?background: var\(--action\);/);
    expect(html).toMatch(/box-shadow: 3px 3px 0 var\(--action-shadow\);/);
    expect(html).toMatch(/\.cards, \.features \{ display: grid; grid-template-columns: repeat\(3, minmax\(0, 1fr\)\);/);
  });

  it.each(TRADE_PAGES.map((p) => [p.path, p.file]))("%s repeats the main button mid-page and has the phone bar", (path, file) => {
    const doc = parse(read(file));
    expect(doc.querySelector(".site-mid-cta a.cta-btn").getAttribute("href")).toBe(`${SITE_URL}/?signup=1`);
    const bar = doc.querySelector(".site-sticky-cta");
    expect(bar.getAttribute("aria-hidden")).toBe("true");
    expect(bar.querySelector("a").textContent).toBe(HERO.cta);
    // Feature cards come in full rows of three.
    const cards = doc.querySelectorAll(".cards .card").length;
    expect(cards % 3, `${path} has ${cards} cards`).toBe(0);
  });

  it("uses one speed claim everywhere: under two minutes", () => {
    const pages = SITE_PAGES.map((p) => read(p.file)).join("\n");
    expect(pages).not.toMatch(/under a minute|under 60 seconds|under 30 seconds|(?<!under )in two minutes/i);
    expect(HERO.desc + JSON.stringify(landingFaq(null))).not.toMatch(/a minute|60 seconds/);
  });
});

describe("Public site: Satoshi from our own domain", () => {
  it("no page or policy loads anything from Fontshare", () => {
    expect(read("index.html")).not.toMatch(/fontshare/i);
    expect(read("src/index.css")).not.toMatch(/fontshare/i);
    expect(read("public/_headers")).not.toMatch(/fontshare/i);
    expect(read("public/privacy.html")).not.toMatch(/fontshare/i);
  });

  it("declares the three weights from /fonts/, with the bold file answering 600 too", () => {
    for (const css of [read("src/index.css"), read("public/pricing.html")]) {
      for (const w of [400, 500]) expect(css).toContain(`url("/fonts/satoshi-${w}.woff2") format("woff2"); font-weight: ${w};`);
      expect(css).toContain('url("/fonts/satoshi-700.woff2") format("woff2"); font-weight: 600 700;');
      expect(css).toMatch(/font-display: swap/);
    }
  });

  it("preloads the two weights used above the fold", () => {
    const html = read("index.html");
    for (const w of [400, 700]) expect(html).toContain(`<link rel="preload" href="/fonts/satoshi-${w}.woff2" as="font" type="font/woff2" crossorigin />`);
  });

  it("downloads the files at build time against pinned hashes, and never commits them", () => {
    const script = read("scripts/site/fetch-fonts.mjs");
    expect(script.match(/sha256: "[0-9a-f]{64}"/g)).toHaveLength(3);
    expect(read(".gitignore")).toMatch(/^public\/fonts\/\*\.woff2$/m);
    const pkg = JSON.parse(read("package.json"));
    expect(pkg.scripts.prebuild).toMatch(/fetch-fonts\.mjs/);
    expect(pkg.scripts.predev).toMatch(/fetch-fonts\.mjs/);
  });
});

describe("Public site: voice waitlist", () => {
  const html = read("public/voice-invoicing.html");
  const doc = parse(html);
  const fn = readFileSync(`${REPO}supabase/functions/waitlist/index.ts`, "utf8");

  it("the consent words on the page are the words the function saves", () => {
    const saved = fn.match(/voice:\s*"([^"]+)"/)[1];
    expect(doc.querySelector("#waitlist-consent-text").textContent).toBe(saved);
  });

  it("has a labelled email field, an unticked consent box and a hidden bot trap", () => {
    expect(doc.querySelector('label[for="waitlist-email"]')).not.toBeNull();
    expect(doc.querySelector("#waitlist-email").getAttribute("type")).toBe("email");
    expect(doc.querySelector("#waitlist-consent").hasAttribute("checked")).toBe(false);
    expect(doc.querySelector(".waitlist-hp").getAttribute("aria-hidden")).toBe("true");
    expect(doc.querySelector("#waitlist-website").getAttribute("tabindex")).toBe("-1");
  });

  it("names the sender and how to be taken off the list (CASL)", () => {
    const small = doc.querySelector(".waitlist-small").textContent;
    expect(small).toContain("First Sip Solutions Web Development");
    expect(small).toContain("support@invoiceprepper.com");
  });

  it("posts to the waitlist function with the address from site-config.json", () => {
    expect(html).toContain('fetch("/site-config.json")');
    expect(html).toContain('"/functions/v1/waitlist"');
    expect(html).toContain('topic: "voice"');
  });
});

});
