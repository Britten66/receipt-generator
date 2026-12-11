import { useState, useEffect, useRef } from "react";
import { Gift, PenLine, Send, CircleCheck, MapPin, CreditCard, Trash2, ShieldCheck } from "lucide-react";
import posthog from "posthog-js";
import LegalModal from "../features/profile/LegalModal";
import ReferralModal from "../features/referrals/ReferralModal";
import BorderGlow from "./BorderGlow";
import HeroVideo from "./HeroVideo";
import VideoDialog from "./VideoDialog";
import "./LandingPage.css";
import { openCookieSettings } from "../features/consent/consentStore";
import { formatCad } from "../lib/constants";
import { BILLING_CURRENCIES, defaultBillingCurrency } from "../lib/billingCurrency";
import { FREE_FEATURES, PRO_FEATURES } from "../lib/planFeatures";
import { FINAL_CTA, HERO, PHONE, STEPS, TRUST, landingFaq, pricingCopy } from "../lib/landingCopy";
import { FOOTER_GROUPS, LEGAL_LINE, SUPPORT_EMAIL, footerLinks } from "../lib/sitePages";
import SocialProof from "./SocialProof";

/*
  The landing page (invoiceprepper.com/).

  The words, prices and plan lists come from lib/ (landingCopy.js,
  planFeatures.js, sitePages.js). scripts/site/build-site.mjs writes the same
  words into index.html for crawlers and into the static pages, so a change
  there shows up everywhere. Two plans: Free and Pro. AI fill-in is a closed
  test, not part of Pro.

  Design rules (Dec 2026 design pass):
    - One primary action per screen, in the action colour (--action, gold).
      Gold is used for nothing else; secondary actions are outlined.
    - The hero sells only the free start. Pro's first month is offered in
      the pricing section, where the choice is made.
    - Square corners everywhere (--radius: 0).
    - Motion only where it explains: the product clips, which pause off
      screen and stay still for people who ask for reduced motion.
*/

const FREE_PRICE = formatCad(0);
const STEP_ICONS = [PenLine, Send, CircleCheck];
const TRUST_ICONS = { canada: MapPin, stripe: CreditCard, delete: Trash2, privacy: ShieldCheck };

// The support answer in the FAQ, with the address as a link.
function FaqAnswer({ text, email }) {
  if (!email || !text.includes(SUPPORT_EMAIL)) return text;
  const [before, after] = text.split(SUPPORT_EMAIL);
  return <>{before}<a href={`mailto:${SUPPORT_EMAIL}`} className="lv2-faq-link">{SUPPORT_EMAIL}</a>{after}</>;
}

// Plain, checkable facts (landingCopy.js TRUST). Shown under the hero and
// again just above pricing, where the decision is made.
function TrustStrip({ label }) {
  return (
    <section className="lv3-trust" aria-label={label}>
      <ul>
        {TRUST.map(({ id, text }) => {
          const Icon = TRUST_ICONS[id];
          return (
            <li key={id}>
              <Icon size={18} strokeWidth={1.6} aria-hidden="true" />
              <span>{text}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

// A two-way switch (Monthly/Yearly, USD/CAD): square, one choice pressed.
function Segmented({ label, options, value, onChange }) {
  return (
    <div className="lv3-segmented" role="group" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={value === o.value}
          className={value === o.value ? "is-on" : undefined}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

// onStartTrial: every Pro button here. It signs the person up (or in), then
// the app opens the plans and the consent screen; nothing goes to Stripe
// from this page.
export default function LandingPage({ onEnter, onStartTrial, onSignIn, onSignUp, darkMode, onToggleDark, currency, onCurrencyChange }) {
  const [legal, setLegal] = useState(null);
  // USD or CAD: the same guess the plans screen starts on, where the
  // person can switch before paying (lib/billingCurrency.js).
  const payCurrency = defaultBillingCurrency(currency);
  const [billingInterval, setBillingInterval] = useState("month");
  const pricing = pricingCopy(payCurrency, billingInterval);
  const [ctaVariant, setCtaVariant] = useState("control");
  const refCode = typeof localStorage !== "undefined" ? localStorage.getItem("pending_ref_code") : null;
  const [showReferralModal, setShowReferralModal] = useState(false);
  const [showVideo, setShowVideo] = useState(false);
  const [exampleLoading, setExampleLoading] = useState(false);
  const [examplePdfUrl, setExamplePdfUrl] = useState(null);
  const [navScrolled, setNavScrolled] = useState(false);
  const [pastHero, setPastHero] = useState(false);
  const navSentinelRef = useRef(null);
  const heroCtaRef = useRef(null);

  async function handleTryMe() {
    if (exampleLoading) return;
    setExampleLoading(true);
    posthog.capture("sample_pdf_opened", { location: "hero" });
    try {
      const { getExamplePDFBlobUrl } = await import("../features/invoices/ReceiptPDF");
      const url = await getExamplePDFBlobUrl();
      setExamplePdfUrl(url);
    } finally {
      setExampleLoading(false);
    }
  }

  function closeExamplePdf() {
    if (examplePdfUrl) URL.revokeObjectURL(examplePdfUrl);
    setExamplePdfUrl(null);
  }

  function startFree(location) {
    posthog.capture("cta_clicked", { variant: ctaVariant, location });
    onEnter();
  }

  useEffect(() => {
    if (!examplePdfUrl) return;
    function onKey(e) { if (e.key === "Escape") closeExamplePdf(); }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [examplePdfUrl]);

  // A/B test: hero CTA copy. Flag key: landing-cta-copy
  // Variants: control ("Start Invoicing Free") vs first-invoice ("Create Your First Invoice")
  useEffect(() => {
    posthog.onFeatureFlags(() => {
      const flag = posthog.getFeatureFlag("landing-cta-copy");
      if (flag === "first-invoice") setCtaVariant("first-invoice");
    });
  }, []);

  // Stripe-style nav: transparent at top, solid once scrolled past the sentinel.
  // IntersectionObserver fires once per state change (not per scroll frame).
  useEffect(() => {
    const sentinel = navSentinelRef.current;
    if (!sentinel) return;
    const observer = new IntersectionObserver(
      ([entry]) => setNavScrolled(!entry.isIntersecting),
      { threshold: 0 }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, []);

  // The phone bar (CSS shows it under 768px only): appears once the hero's
  // button has scrolled up out of view, so the main action is always one tap
  // away, and never competes with the hero button itself.
  useEffect(() => {
    const cta = heroCtaRef.current;
    if (!cta || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => {
      setPastHero(!entry.isIntersecting && entry.boundingClientRect.top < 0);
    });
    observer.observe(cta);
    return () => observer.disconnect();
  }, []);

  return (
    <div className="landing-v2">

      {/* Sentinel: nav goes solid the moment this scrolls out of view */}
      <div ref={navSentinelRef} className="lv2-nav-sentinel" aria-hidden="true" />

      {/* One nav on every marketing page: logo, How it works, Pricing, FAQ,
          Sign in, and Sign up as the one primary action. The theme switch
          is in the footer and the currency switch in the pricing section. */}
      <nav className={`lv2-topbar${navScrolled ? " lv2-topbar-scrolled" : ""}`} aria-label="Primary">
        <div className="lv2-topbar-inner">
          <div className="lv2-nav-left">
            <a className="lv2-nav-wordmark" href="/" aria-label="InvoicePrepper home">
              Invoice <span className="lv2-nav-wordmark-divider">|</span> <span className="lv2-nav-wordmark-chip">Prepper</span>
            </a>
            <a className="lv2-nav-link" href="#how-it-works">How it works</a>
            <a className="lv2-nav-link" href="/pricing">Pricing</a>
            <a className="lv2-nav-link" href="#faq">FAQ</a>
          </div>
          <div className="lv2-nav-controls">
            <button type="button" className="lv2-nav-login" onClick={onSignIn}>Sign in</button>
            <button type="button" className="lv2-signin lv3-btn-action" onClick={onSignUp}>Sign up</button>
          </div>
        </div>
      </nav>

      <main>
      {refCode && (
        <div className="lv2-ref-banner" role="status">
          <span><strong>You've been invited.</strong> Sign up with code <code>{refCode}</code> to claim 1 month of Pro free.</span>
        </div>
      )}

      {/* Hero: one offer (the free start), one secondary action (the sample). */}
      <section className="lv2-hero">
        <div className="lv2-hero-text">
          <p className="lv2-eyebrow">{HERO.eyebrow}</p>
          <h1 className="lv2-title">
            {HERO.titleLines.map((line, i) => <span key={line}>{i > 0 && <br />}{line}</span>)}
          </h1>
          <p className="lv2-desc">{HERO.desc}</p>
          <div className="lv3-hero-actions">
            <button ref={heroCtaRef} type="button" className="lv2-cta lv3-btn-action" onClick={() => startFree("hero")}>
              {HERO.cta}
            </button>
            <button type="button" className="lv3-btn-secondary" onClick={handleTryMe} disabled={exampleLoading}>
              {exampleLoading ? "Opening sample..." : HERO.secondary}
            </button>
          </div>
        </div>

        <div className="lv2-preview-wrap">
          {/* Neutral glow only: gold is kept for buttons. */}
          <BorderGlow
            borderRadius={0}
            glowColor={darkMode ? "40 10 70" : "25 10 12"}
            glowIntensity={darkMode ? 1.2 : 1.1}
            glowRadius={40}
            edgeSensitivity={8}
            coneSpread={28}
            fillOpacity={darkMode ? 0.18 : 0.16}
            colors={darkMode ? ["#9098a8", "#c4b99a", "#7d8490"] : ["#606878", "#7a756c", "#8a8f98"]}
            backgroundColor="transparent"
            className="lv2-border-glow"
          >
            <div className="lv2-hero-preview" aria-label="The InvoicePrepper dashboard with sample invoices">
              <HeroVideo
                src="/clips/hero-dashboard.mp4"
                poster="/clips/hero-dashboard-poster.jpg"
                name="product demo"
                rate={1}
                onExpand={() => {
                  posthog.capture("demo_video_opened", { location: "hero" });
                  setShowVideo(true);
                }}
              />
            </div>
          </BorderGlow>
        </div>
      </section>

      <TrustStrip label="About InvoicePrepper" />

      {/* How it works */}
      <section id="how-it-works" className="lv2-steps">
        <p className="lv2-steps-eyebrow">{STEPS.eyebrow}</p>
        <h2 className="lv2-steps-title">{STEPS.title}</h2>
        <div className="lv2-steps-grid">
          {STEPS.items.map((step, i) => {
            const Icon = STEP_ICONS[i];
            return (
              <div className="lv2-step" key={step.label}>
                <Icon className="lv2-step-icon" size={26} strokeWidth={1.6} aria-hidden="true" />
                <div className="lv2-step-label">{step.label}</div>
                <p className="lv2-step-desc">{step.desc}</p>
              </div>
            );
          })}
        </div>
      </section>

      {/* On your phone: the real dashboard in an iPhone frame, sample data */}
      <section className="lv2-phone" aria-labelledby="lv2-phone-title">
        <div className="lv2-phone-text">
          <p className="lv2-steps-eyebrow">{PHONE.eyebrow}</p>
          <h2 id="lv2-phone-title" className="lv2-phone-title">{PHONE.title}</h2>
          <p className="lv2-phone-desc">{PHONE.desc}</p>
          <p className="lv2-phone-desc">{PHONE.pro}</p>
          <p className="lv2-phone-note">{PHONE.note}</p>
        </div>
        <div className="lv2-phone-media">
          {/* Two copies of the clip, each rendered on its theme's page grey so
              no box shows around the phone. key remounts the player when the
              theme changes, so its play state stays true. */}
          <HeroVideo
            key={darkMode ? "dark" : "light"}
            src={darkMode ? "/clips/phone-dashboard-dark.mp4" : "/clips/phone-dashboard.mp4"}
            poster={darkMode ? "/clips/phone-dashboard-dark-poster.jpg" : "/clips/phone-dashboard-poster.jpg"}
            name="phone demo video"
            videoClassName="lv2-phone-video"
            toggleClassName="lv2-hero-video-toggle lv2-phone-toggle"
            rate={1}
          />
        </div>
      </section>

      {/* Right above pricing: the same plain facts, and real quotes once there
          are some (SocialProof renders nothing until then). */}
      <TrustStrip label="Before you choose a plan" />
      <SocialProof />

      {/* Pricing: Pro is the recommended choice (gold border, gold button);
          Free is outlined and quieter. Both buttons sit right under the price,
          so they line up without leaving a gap in the shorter card. */}
      <section id="pricing" className="lv2-pricing">
        <h2 className="lv2-pricing-title">{pricing.title}</h2>
        <p className="lv2-pricing-sub">{pricing.sub}</p>
        <div className="lv3-pricing-controls">
          <Segmented
            label="Billing period"
            value={billingInterval}
            onChange={setBillingInterval}
            options={[{ value: "month", label: "Monthly" }, { value: "year", label: "Yearly" }]}
          />
          <Segmented
            label="Currency"
            value={payCurrency}
            onChange={onCurrencyChange}
            options={BILLING_CURRENCIES.map((c) => ({ value: c, label: c }))}
          />
        </div>
        <div className="lv2-plans">

          <BorderGlow
            borderRadius={0}
            glowColor={darkMode ? "220 12 70" : "220 20 18"}
            glowIntensity={darkMode ? 0.9 : 2.2}
            glowRadius={darkMode ? 36 : 60}
            edgeSensitivity={8}
            coneSpread={30}
            fillOpacity={darkMode ? 0.15 : 0.55}
            colors={darkMode ? ["#b8bcc8", "#a4a8b4", "#9094a0"] : ["#555866", "#464a58", "#383c4a"]}
            backgroundColor="transparent"
            className="lv2-plan-glow"
          >
            <div className="lv2-plan lv3-plan">
              <div className="lv3-plan-head">
                <div className="lv2-plan-name">Free</div>
                <div className="lv2-plan-price">{FREE_PRICE}</div>
                <p className="lv2-plan-note">No card needed. Free for as long as you like.</p>
              </div>
              <button type="button" className="lv2-plan-btn lv3-btn-secondary" onClick={() => startFree("pricing_free")}>Get started free</button>
              <ul className="lv2-plan-list">
                {FREE_FEATURES.map((f) => <li key={f}>{f}</li>)}
              </ul>
            </div>
          </BorderGlow>

          <BorderGlow
            borderRadius={0}
            glowColor={darkMode ? "220 12 70" : "220 20 18"}
            glowIntensity={darkMode ? 1.0 : 2.2}
            glowRadius={darkMode ? 40 : 62}
            edgeSensitivity={5}
            coneSpread={35}
            fillOpacity={darkMode ? 0.2 : 0.55}
            colors={darkMode ? ["#b8bcc8", "#a4a8b4", "#9094a0"] : ["#555866", "#464a58", "#383c4a"]}
            backgroundColor="transparent"
            className="lv2-plan-glow"
          >
            <div className="lv2-plan lv2-plan-pro lv3-plan lv3-plan-recommended">
              <span className="lv3-plan-badge">Recommended</span>
              <div className="lv3-plan-head">
                <div className="lv2-plan-name">Pro</div>
                <div className="lv2-plan-price">{pricing.proPrice}<span>/mo</span></div>
                <p className="lv2-plan-note">{pricing.proPriceNote} Billed in {payCurrency}.</p>
              </div>
              <button type="button" className="lv2-plan-btn lv3-btn-action" onClick={onStartTrial ?? onEnter}>Get your first month free</button>
              <ul className="lv2-plan-list">
                {PRO_FEATURES.map((f) => <li key={f}>{f}</li>)}
              </ul>
              <p className="lv3-plan-terms">{pricing.proNote}</p>
            </div>
          </BorderGlow>

        </div>
        {/* The referral offer, once, under the cards instead of inside one. */}
        <button type="button" className="lv2-plans-referral" onClick={() => setShowReferralModal(true)}>
          <Gift size={15} strokeWidth={1.75} aria-hidden="true" />
          Refer a friend: you both get a free month
        </button>
        <a className="lv2-plans-full" href="/pricing">Full pricing and the Community discount</a>
      </section>

      {/* FAQ */}
      <section id="faq" className="lv2-faq-editorial">
        <div className="lv2-faq-left">
          <span className="lv2-faq-eyebrow">Common Questions</span>
          <h2 className="lv2-faq-headline">Simple answers.</h2>
          <p className="lv2-faq-tagline">Everything you need to know before you send your first invoice.</p>
        </div>
        <div className="lv2-faq-right">
          {landingFaq(payCurrency).map(({ q, a, email }) => (
            <div className="lv2-faq-item2" key={q}>
              <h3 className="lv2-faq-q2">{q}</h3>
              <p className="lv2-faq-a2"><FaqAnswer text={a} email={email} /></p>
            </div>
          ))}
        </div>
      </section>

      {/* Final CTA */}
      <section className="lv2-final-cta">
        <h2 className="lv2-final-cta-title">{FINAL_CTA.title}</h2>
        <p className="lv2-final-cta-sub">{FINAL_CTA.sub}</p>
        <button type="button" className="lv2-cta lv3-btn-action" onClick={() => startFree("final")}>{FINAL_CTA.cta}</button>
      </section>

      </main>

      {/* Footer: every public page, grouped, from lib/sitePages.js (the
          static pages get the same list from scripts/site/build-site.mjs),
          the theme switch, then who runs it under its registered name. */}
      <footer className="lv2-footer lv2-footer-slim">
        <div className="lv2-footer-brandline">
          <span className="lv2-footer-icon" aria-hidden="true" />
          <span className="lv2-footer-name">InvoicePrepper</span>
        </div>
        <div className="lv2-footer-groups">
          {FOOTER_GROUPS.map((group) => (
            <nav className="lv2-footer-group" aria-label={group.label} key={group.id}>
              <h2 className="lv2-footer-heading">{group.label}</h2>
              <ul>
                {footerLinks(group.id).filter((p) => p.path !== "/").map((p) => (
                  <li key={p.path}><a href={p.path} className="lv2-footer-link">{p.label}</a></li>
                ))}
                {group.id === "company" && (
                  <>
                    <li><button type="button" className="lv2-footer-link" onClick={openCookieSettings}>Cookie settings</button></li>
                    <li><a href={`mailto:${SUPPORT_EMAIL}`} className="lv2-footer-link">Contact</a></li>
                  </>
                )}
              </ul>
            </nav>
          ))}
        </div>
        <button type="button" className="lv3-theme-toggle" onClick={onToggleDark} aria-pressed={darkMode}>
          Dark mode: {darkMode ? "on" : "off"}
        </button>
        <p className="lv2-footer-copyline">© {new Date().getFullYear()} {LEGAL_LINE}</p>
      </footer>

      {/* Phones: once the hero's button is out of view, keep the main action
          one tap away. Hidden on wider screens (CSS). */}
      <div className={`lv3-sticky-cta${pastHero ? " is-shown" : ""}`} aria-hidden={!pastHero}>
        <button type="button" className="lv3-btn-action" tabIndex={pastHero ? 0 : -1} onClick={() => startFree("sticky_mobile")}>
          {HERO.cta}
        </button>
      </div>

      {legal && <LegalModal type={legal} onClose={() => setLegal(null)} />}

      {examplePdfUrl && (
        <div style={{ position: "fixed", inset: 0, zIndex: 600, display: "flex", flexDirection: "column", background: "var(--bg)", paddingTop: "env(safe-area-inset-top)" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "10px 16px", background: "var(--surface)", borderBottom: "1px solid var(--border)", flexShrink: 0 }}>
            <span style={{ fontFamily: "var(--mono)", fontSize: 13, letterSpacing: "0.12em", textTransform: "uppercase", color: "var(--text-dim)" }}>Example Invoice</span>
            <button onClick={closeExamplePdf} style={{ fontFamily: "var(--mono)", fontSize: 13, letterSpacing: "0.1em", textTransform: "uppercase", background: "none", border: "1px solid var(--border)", color: "var(--text)", padding: "6px 12px", cursor: "pointer" }}>Close</button>
          </div>
          <iframe src={examplePdfUrl} title="Example Invoice" style={{ flex: 1, border: "none", width: "100%" }} />
        </div>
      )}

      <VideoDialog
        open={showVideo}
        onClose={() => setShowVideo(false)}
        src="/clips/hero-dashboard.mp4"
        poster="/clips/hero-dashboard-poster.jpg"
        title="InvoicePrepper in action"
        label="Demo: the InvoicePrepper dashboard with sample invoices"
      />

      {showReferralModal && (
        <ReferralModal onClose={() => setShowReferralModal(false)} onSignUp={onSignUp} />
      )}

    </div>
  );
}
