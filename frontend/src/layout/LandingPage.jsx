import { useState, useEffect, useRef } from "react";
import { Gift, PenLine, Send, CircleCheck } from "lucide-react";
import posthog from "posthog-js";
import LegalModal from "../features/profile/LegalModal";
import ReferralModal from "../features/referrals/ReferralModal";
import BorderGlow from "./BorderGlow";
import HeroVideo from "./HeroVideo";
import VideoDialog from "./VideoDialog";
import FloatingCurrency from "./FloatingCurrency";
import Threads from "./Threads";
import "./LandingPage.css";
import { openCookieSettings } from "../features/consent/consentStore";
import { PLAN_PRICES_CENTS, FREE_INVOICE_LIMIT, CARD_TRIAL_DAYS, formatCad } from "../lib/constants";
import { defaultBillingCurrency } from "../lib/billingCurrency";

// Card and table prices come from the same constants as the plan screen and
// the pre-checkout consent screen, so a price change is made in one place.
// Two plans: Free and Pro. AI fill-in is a closed test, not part of Pro.
const PRO_MONTH = formatCad(PLAN_PRICES_CENTS.pro.month);
const PRO_YEAR = formatCad(PLAN_PRICES_CENTS.pro.year);
const FREE_PRICE = formatCad(0);

// onStartTrial: every Pro button here. It signs the person up (or in), then
// the app opens the plans and the consent screen; nothing goes to Stripe
// from this page.
export default function LandingPage({ onEnter, onStartTrial, onSignIn, onSignUp, darkMode, onToggleDark, currency, onCurrencyChange }) {
  const [legal, setLegal] = useState(null);
  // USD or CAD: the same guess the plans screen starts on, where the
  // person can switch before paying (lib/billingCurrency.js).
  const payCurrency = defaultBillingCurrency(currency);
  const [ctaVariant, setCtaVariant] = useState("control");
  const refCode = typeof localStorage !== "undefined" ? localStorage.getItem("pending_ref_code") : null;
  const [showReferralModal, setShowReferralModal] = useState(false);
  const [showVideo, setShowVideo] = useState(false);
  const [exampleLoading, setExampleLoading] = useState(false);
  const [examplePdfUrl, setExamplePdfUrl] = useState(null);
  const [navScrolled, setNavScrolled] = useState(false);
  const navSentinelRef = useRef(null);

  async function handleTryMe() {
    if (exampleLoading) return;
    setExampleLoading(true);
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

  return (
    <div className="landing-v2">

      {/* Sentinel: nav goes solid the moment this scrolls out of view */}
      <div ref={navSentinelRef} className="lv2-nav-sentinel" aria-hidden="true" />

      <nav className={`lv2-topbar${navScrolled ? " lv2-topbar-scrolled" : ""}`} aria-label="Primary">
        <div className="lv2-topbar-inner">
          <div className="lv2-nav-left">
            <span className="lv2-nav-wordmark">
              Invoice <span className="lv2-nav-wordmark-divider">|</span> <span className="lv2-nav-wordmark-chip">Prepper</span>
            </span>
            <a className="lv2-nav-link" href="#how-it-works">How it works</a>
            <a className="lv2-nav-link" href="#pricing">Pricing</a>
            <a className="lv2-nav-link" href="#faq">FAQ</a>
          </div>
          <div className="lv2-nav-controls">
            <button className="dark-toggle" onClick={onToggleDark}>
              {darkMode ? "Light" : "Dark"}
            </button>
            <select
              className="lv2-currency-select"
              value={currency}
              onChange={(e) => onCurrencyChange(e.target.value)}
              aria-label="Select currency"
            >
              <option value="CAD">$ CAD</option>
              <option value="USD">$ USD</option>
              <option value="GBP">£ GBP</option>
              <option value="EUR">€ EUR</option>
              <option value="AUD">$ AUD</option>
              <option value="INR">₹ INR</option>
            </select>
            <button className="lv2-nav-login" onClick={onSignIn}>Sign In</button>
            <button className="lv2-signin" onClick={onSignUp}>Sign Up</button>
          </div>
        </div>
      </nav>

      <main>
      {refCode && (
        <div className="lv2-ref-banner" role="status">
          <span><strong>You've been invited.</strong> Sign up with code <code>{refCode}</code> to claim 1 month of Pro free.</span>
        </div>
      )}

      {/* 2: Hero: hook + invoice preview */}
      <section className="lv2-hero">
        <FloatingCurrency />
        <div className="lv2-hero-text">
          <p className="lv2-eyebrow">InvoicePrepper</p>
          <h1 className="lv2-title">The invoice generator<br />for people who<br />just want to get paid.</h1>
          <p className="lv2-desc">Create, send, and track invoices. 3 free a month, no credit card, no setup, no learning curve.</p>
          <button className="lv2-cta" onClick={() => {
            posthog.capture("cta_clicked", { variant: ctaVariant, location: "hero" });
            onEnter();
          }}>
            Make your first invoice free
          </button>
          <button type="button" className="lv2-sample-link" onClick={handleTryMe} disabled={exampleLoading}>
            {exampleLoading ? "Opening sample..." : "See a sample"}
          </button>
          <p className="lv2-sub">First month of Pro free · Cancel anytime</p>
        </div>

        <div className="lv2-preview-wrap">
          <BorderGlow
            borderRadius={0}
            glowColor={darkMode ? "180 155 50" : "25 10 12"}
            glowIntensity={darkMode ? 1.6 : 1.3}
            glowRadius={48}
            edgeSensitivity={8}
            coneSpread={28}
            fillOpacity={darkMode ? 0.28 : 0.22}
            colors={darkMode ? ["#9098a8", "#D4AF37", "#4dd8e0"] : ["#606878", "#b8942a", "#28b8c0"]}
            backgroundColor="transparent"
            className="lv2-border-glow"
          >
            <div className="lv2-hero-preview" aria-label="Sample invoice preview">
              <HeroVideo
                onExpand={() => {
                  posthog.capture("demo_video_opened", { location: "hero" });
                  setShowVideo(true);
                }}
              />
            </div>
          </BorderGlow>
        </div>
      </section>

      {/* 5: How it works */}
      <section id="how-it-works" className="lv2-steps">
        <p className="lv2-steps-eyebrow">How it works</p>
        <h2 className="lv2-steps-title">Invoice sent in under 60 seconds</h2>
        <div className="lv2-steps-grid">
          <div className="lv2-step">
            <PenLine className="lv2-step-icon" size={26} strokeWidth={1.6} aria-hidden="true" />
            <div className="lv2-step-label">Fill in your invoice</div>
            <p className="lv2-step-desc">Enter your client, line items, and amounts in a clean simple form. It works the same on your phone.</p>
          </div>
          <div className="lv2-step">
            <Send className="lv2-step-icon" size={26} strokeWidth={1.6} aria-hidden="true" />
            <div className="lv2-step-label">Download or send</div>
            <p className="lv2-step-desc">Get a professional PDF instantly. Download it, or on Pro, email it directly to your client from the app.</p>
          </div>
          <div className="lv2-step">
            <CircleCheck className="lv2-step-icon" size={26} strokeWidth={1.6} aria-hidden="true" />
            <div className="lv2-step-label">Track what is paid</div>
            <p className="lv2-step-desc">Every invoice shows Draft, Sent, or Paid. See your outstanding balance at a glance without touching a spreadsheet.</p>
          </div>
        </div>
      </section>

      {/* 6: On your phone: the real dashboard in an iPhone frame, sample data */}
      <section className="lv2-phone" aria-labelledby="lv2-phone-title">
        <div className="lv2-phone-text">
          <p className="lv2-steps-eyebrow">On your phone</p>
          <h2 id="lv2-phone-title" className="lv2-phone-title">Make an invoice on your phone in under a minute</h2>
          <p className="lv2-phone-desc">Type who it's for, what you did and the price. The total adds itself up, and it's ready to download as a PDF. Free for {FREE_INVOICE_LIMIT} invoices or quotes a month.</p>
          <p className="lv2-phone-desc">Pro adds the extras: unlimited invoices, emailing them with your logo, reminders when a client is late, and a heads-up when someone hasn't paid.</p>
          <p className="lv2-phone-note">The app with sample data. No real clients.</p>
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

      {/* 7: Threads break */}
      <div className="lv2-texture-break" aria-hidden="true">
        <Threads
          color={darkMode ? [0.85, 0.72, 0.45] : [0.22, 0.2, 0.18]}
          amplitude={1.0}
          distance={0.2}
          enableMouseInteraction={true}
        />
      </div>

      {/* 8: Pricing */}
      <section id="pricing" className="lv2-pricing">
        <h2 className="lv2-pricing-title">Simple pricing</h2>
        <p className="lv2-pricing-sub">Free covers {FREE_INVOICE_LIMIT} invoices or quotes a month. Pro's first month is free, then {payCurrency} {PRO_MONTH} a month. Cancel before the free month ends and you pay nothing.</p>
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
            <div className="lv2-plan">
              <div className="lv2-plan-name">Free</div>
              <div className="lv2-plan-price">{FREE_PRICE}</div>
              <p className="lv2-plan-note">No card needed</p>
              <ul className="lv2-plan-list">
                <li>{FREE_INVOICE_LIMIT} invoices or quotes a month</li>
                <li>PDF download, no watermark</li>
                <li>See what's paid and what's owed</li>
                <li>Export to a spreadsheet</li>
              </ul>
              <div className="lv2-plan-actions">
                <button className="lv2-plan-btn lv2-plan-btn-ghost" onClick={onEnter}>Get Started Free</button>
              </div>
            </div>
          </BorderGlow>

          <BorderGlow
            borderRadius={0}
            glowColor={darkMode ? "43 78 55" : "43 85 38"}
            glowIntensity={darkMode ? 1.0 : 2.2}
            glowRadius={darkMode ? 40 : 62}
            edgeSensitivity={5}
            coneSpread={35}
            fillOpacity={darkMode ? 0.2 : 0.55}
            colors={darkMode ? ["#E8B840", "#D4A030", "#C09020"] : ["#1a1814", "#252318", "#2e2c20"]}
            backgroundColor="transparent"
            className="lv2-plan-glow"
          >
            <div className="lv2-plan lv2-plan-pro">
              <div className="lv2-plan-name">Pro</div>
              <div className="lv2-plan-price">{PRO_MONTH}<span>/mo</span></div>
              <p className="lv2-plan-note">or {PRO_YEAR} a year · Billed in {payCurrency}</p>
              <p className="lv2-plan-first">Your first month is free.</p>
              <ul className="lv2-plan-list">
                <li>Unlimited invoices and quotes</li>
                <li>Email invoices with your logo</li>
                <li>Automatic reminders to late clients</li>
                <li>See who owes you and who pays on time</li>
                <li>Receipts and GST/HST totals</li>
              </ul>
              <p className="lv2-plan-note">Card required. Free for {CARD_TRIAL_DAYS} days, then {PRO_MONTH} a month until you cancel. Cancel in Billing before day {CARD_TRIAL_DAYS} and you pay nothing.</p>
              <div className="lv2-plan-actions">
                <button className="lv2-plan-btn lv2-plan-btn-primary" onClick={onStartTrial ?? onEnter}>Get your first month free</button>
              </div>
            </div>
          </BorderGlow>

        </div>
        {/* The referral offer, once, under the cards instead of inside one. */}
        <button type="button" className="lv2-plans-referral" onClick={() => setShowReferralModal(true)}>
          <Gift size={14} strokeWidth={1.75} aria-hidden="true" />
          <span>Refer a friend and you both get a free month of Pro</span>
        </button>
      </section>

      {/* 8: FAQ */}

      <section id="faq" className="lv2-faq-editorial">
        <div className="lv2-faq-left">
          <span className="lv2-faq-eyebrow">Common Questions</span>
          <h2 className="lv2-faq-headline">Simple answers.</h2>
          <p className="lv2-faq-tagline">Everything you need to know before you send your first invoice.</p>
        </div>
        <div className="lv2-faq-right">
          <div className="lv2-faq-item2">
            <h3 className="lv2-faq-q2">Is the free plan really free?</h3>
            <p className="lv2-faq-a2">Yes. No card needed. You get {FREE_INVOICE_LIMIT} invoices or quotes a month, no ads, no watermark, and you can export your invoices to CSV anytime.</p>
          </div>
          <div className="lv2-faq-item2">
            <h3 className="lv2-faq-q2">Do I need a card for the free month?</h3>
            <p className="lv2-faq-a2">Yes. Pro is free for {CARD_TRIAL_DAYS} days, then {payCurrency} {PRO_MONTH} a month (or {PRO_YEAR} a year) until you cancel. We email you 7 days before the first charge. Cancel in Billing before then and you are not charged.</p>
          </div>
          <div className="lv2-faq-item2">
            <h3 className="lv2-faq-q2">Which currency do I pay in?</h3>
            <p className="lv2-faq-a2">US dollars or Canadian dollars, at the same numbers: {PRO_MONTH} a month or {PRO_YEAR} a year. You choose before you pay, and the price you see is the price you are charged. If your card is in another currency, your bank converts it and may charge a fee.</p>
          </div>
          <div className="lv2-faq-item2">
            <h3 className="lv2-faq-q2">Can I cancel anytime?</h3>
            <p className="lv2-faq-a2">Yes. Open Billing in the app and choose Cancel. During the free month you are not charged. After that you keep Pro until the end of the period you paid for. No cancellation fees.</p>
          </div>
          <div className="lv2-faq-item2">
            <h3 className="lv2-faq-q2">Is there AI?</h3>
            <p className="lv2-faq-a2">Not yet for everyone. Filling in an invoice by speaking or typing a sentence is in a closed test, and we'll announce it when it's ready. It isn't part of what Pro costs today.</p>
          </div>
          <div className="lv2-faq-item2">
            <h3 className="lv2-faq-q2">Need help?</h3>
            <p className="lv2-faq-a2">Email <a href="mailto:support@invoiceprepper.com" className="lv2-faq-link">support@invoiceprepper.com</a> and we will get back to you.</p>
          </div>
        </div>
      </section>

      {/* 9: Final CTA */}
      <section className="lv2-final-cta">
        <h2 className="lv2-final-cta-title">Ready to send your first invoice?</h2>
        <p className="lv2-final-cta-sub">{FREE_INVOICE_LIMIT} free invoices or quotes a month, no card needed. Your first month of Pro is free when you're ready.</p>
        <button className="lv2-cta" onClick={onEnter}>Start Invoicing Free</button>
      </section>

      </main>

      {/* Footer: slim, in the First Sip style. One row of links, one short line
          that keeps the links to the trade pages (already indexed), and who
          runs it under its registered name. */}
      <footer className="lv2-footer lv2-footer-slim">
        <div className="lv2-footer-brandline">
          <span className="lv2-footer-icon" aria-hidden="true" />
          <span className="lv2-footer-name">InvoicePrepper</span>
        </div>
        <nav className="lv2-footer-row" aria-label="Footer">
          <a href="#pricing" className="lv2-footer-link">Pricing</a>
          <a href="#faq" className="lv2-footer-link">Questions</a>
          <a href="/changelog" className="lv2-footer-link">What's new</a>
          <a href="/community-discount" className="lv2-footer-link">Community discount</a>
          <a href="/terms" className="lv2-footer-link">Terms</a>
          <a href="/privacy" className="lv2-footer-link">Privacy</a>
          <button type="button" className="lv2-footer-link" onClick={openCookieSettings}>Cookie settings</button>
          <a href="mailto:support@invoiceprepper.com" className="lv2-footer-link">Contact</a>
        </nav>
        <p className="lv2-footer-made">
          Made for <a href="/invoice-for-freelancers">freelancers</a>, <a href="/invoice-for-contractors">contractors</a>, <a href="/invoice-for-designers">designers</a>, <a href="/invoice-for-photographers">photographers</a>, <a href="/invoice-for-tutors">tutors</a>, <a href="/invoice-for-personal-trainers">trainers</a>, <a href="/invoice-for-cleaners">cleaners</a>, <a href="/invoice-for-electricians">electricians</a>, <a href="/invoice-for-plumbers">plumbers</a>, <a href="/invoice-for-painters">painters</a>, <a href="/invoice-for-landscapers">landscapers</a> and <a href="/invoice-for-handymen">handymen</a>. Also see the <a href="/free-invoice-generator">free invoice generator</a>, <a href="/voice-invoicing">voice invoicing</a>, <a href="/how-to-invoice-clients">how to invoice clients</a> and <a href="/blog">our story</a>.
        </p>
        <p className="lv2-footer-copyline">© {new Date().getFullYear()} InvoicePrepper by First Sip Solutions Web Development, Nova Scotia. InvoicePrepper helps you make and track invoices. It is not accounting or tax advice.</p>
      </footer>

      {legal && <LegalModal type={legal} onClose={() => setLegal(null)} />}

      {examplePdfUrl && (
        <div style={{ position: "fixed", inset: 0, zIndex: 600, display: "flex", flexDirection: "column", background: "#000", paddingTop: "env(safe-area-inset-top)" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "10px 16px", background: "var(--surface)", borderBottom: "1px solid var(--border)", flexShrink: 0 }}>
            <span style={{ fontFamily: "var(--mono)", fontSize: 12, letterSpacing: "0.12em", textTransform: "uppercase", color: "var(--text-dim)" }}>Example Invoice</span>
            <button onClick={closeExamplePdf} style={{ fontFamily: "var(--mono)", fontSize: 12, letterSpacing: "0.1em", textTransform: "uppercase", background: "none", border: "1px solid var(--border)", color: "var(--text-dim)", padding: "4px 12px", cursor: "pointer" }}>Close</button>
          </div>
          <iframe src={examplePdfUrl} title="Example Invoice" style={{ flex: 1, border: "none", width: "100%" }} />
        </div>
      )}

      <VideoDialog
        open={showVideo}
        onClose={() => setShowVideo(false)}
        src="/hero.mp4"
        poster="/hero-poster.jpg"
        title="InvoicePrepper in action"
        label="Demo: making an invoice in InvoicePrepper"
      />

      {showReferralModal && (
        <ReferralModal onClose={() => setShowReferralModal(false)} onSignUp={onSignUp} />
      )}

    </div>
  );
}
