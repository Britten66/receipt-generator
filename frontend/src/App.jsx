import { useState, useEffect, useRef, lazy, Suspense } from "react";
import { LayoutGrid, Rows3 } from "lucide-react";
import ReceiptForm         from "./features/invoices/ReceiptForm";
import LandingPage         from "./layout/LandingPage";
import AuthModal           from "./features/auth/AuthModal";
import ProfileModal        from "./features/profile/ProfileModal";
import PasswordUpdateModal from "./features/profile/PasswordUpdateModal";
import HelpModal           from "./features/profile/HelpModal";
import LegalModal          from "./features/profile/LegalModal";
import BillingModal        from "./features/billing/BillingModal";
import PlansModal          from "./features/billing/PlansModal";
import UpgradeConfirmModal from "./features/billing/UpgradeConfirmModal";
import Tutorial            from "./features/onboarding/Tutorial";
import ConsentModal        from "./features/auth/ConsentModal";
import UpgradeThanksModal  from "./features/billing/UpgradeThanksModal";
import ReferralModal       from "./features/referrals/ReferralModal";
import posthog             from "posthog-js";
import { startCheckout, notifyInterest } from "./api/billing";
import { defaultBillingCurrency } from "./lib/billingCurrency";
import { fetchProfile } from "./api/profile";
import { listSchedules } from "./api/invoiceSchedules";
import { trackTrialStarted } from "./api/trial";
import { exportInvoicesCSV } from "./services/csvExport";
import { applyPalette, clearPalette, PALETTE_KEYS, readPaletteFromStorage } from "./lib/themes";
import { STATUS_CONFIG } from "./lib/constants";
import { useAuth } from "./features/auth/AuthContext";
import { useInvoices } from "./features/invoices/useInvoices";
import AppTopbar       from "./layout/AppTopbar";
import AppSidebar      from "./layout/AppSidebar";
import InvoiceGrid     from "./features/invoices/InvoiceGrid";
import InvoiceDetail   from "./features/invoices/InvoiceDetail";
import TrashModal      from "./features/invoices/trash/TrashModal";
import TaxSummaryModal from "./features/reports/TaxSummaryModal";
import InsightsModal   from "./features/insights/InsightsModal";
import ExpensesModal   from "./features/expenses/ExpensesModal";
import { localDay }      from "./features/insights/insightsMath";
import { moneySummary }  from "./features/invoices/humanDates";
import HomeScreenTip from "./features/install/HomeScreenTip";
import { isReprompt } from "./features/consent/legalVersions";
import { useDialog } from "./lib/useDialog";
import { upgradeReason } from "./features/billing/upgradeReasons";
import FirstRunChecklist from "./features/onboarding/FirstRunChecklist";
import { SAMPLE_INVOICE } from "./features/onboarding/activation";
import { saveProfile } from "./api/profile";
import { clearTryDraft, isTryPage, readTryDraft } from "./features/try/tryDraft";

// /try: make an invoice without an account. Loaded only on that page.
const TryInvoice = lazy(() => import("./features/try/TryInvoice"));
import "./App.css";

// ─── 3. APP COMPONENT ────────────────────────────────────────────────────────

export default function App() {

  // ─── STATE ─────────────────────────────────────────────────────────────────

  // Theme
  // ─── AUTH + PROFILE (from AuthContext) ────────────────────────────────────
  const {
    session, authLoading,
    showAuthModal, setShowAuthModal,
    authModalMode, setAuthModalMode,
    showPasswordUpdate, setShowPasswordUpdate,
    entered, setEntered,
    preferredCurrency, handleCurrencyChange,
    profile, setProfile, profileLoading,
    showWelcome, setShowWelcome,
    planIntent, setPlanIntent,
  } = useAuth();

  // ─── THEME ─────────────────────────────────────────────────────────────────
  const [darkMode, setDarkMode] = useState(() => localStorage.getItem("dark_mode") === "1");
  const [invoiceView, setInvoiceView] = useState(() => localStorage.getItem("invoice_view") || "row");
  function toggleInvoiceView() {
    const next = invoiceView === "row" ? "grid" : "row";
    setInvoiceView(next);
    localStorage.setItem("invoice_view", next);
  }
  const [lightPalette, setLightPaletteState] = useState(() => readPaletteFromStorage("theme_light_palette"));
  const [darkPalette,  setDarkPaletteState]  = useState(() => readPaletteFromStorage("theme_dark_palette"));
  const [paletteExpanded, setPaletteExpanded] = useState(false);
  const currentPalette = darkMode ? darkPalette : lightPalette;

  // ─── UI STATE ──────────────────────────────────────────────────────────────
  const [swipedId, setSwipedId] = useState(null);
const [showProfileModal, setShowProfileModal]           = useState(false);
  const [showHelp, setShowHelp]                           = useState(false);
  const [showBilling, setShowBilling]                     = useState(false);
  const [showTrash, setShowTrash]                         = useState(false);
  const [showTaxSummary, setShowTaxSummary]               = useState(false);
  const [showInsights, setShowInsights]                   = useState(false);
  const [showExpenses, setShowExpenses]                   = useState(false);
  const [showPlansModal, setShowPlansModal]               = useState(false);
  // Why the plans are open, when it was a locked Pro control or the free
  // limit (features/billing/upgradeReasons.js). Cleared when they close.
  const [planReason, setPlanReason]                       = useState(null);
  const [showUpgradeThanks, setShowUpgradeThanks]         = useState(false);
  const [legal, setLegal]                                 = useState(null);
  const [upgradeLegal, setUpgradeLegal]                   = useState(null);
  const [showUpgradeConfirm, setShowUpgradeConfirm]       = useState(false);
  const [showReferralModal, setShowReferralModal]         = useState(false);
  const [upgradeAgreed, setUpgradeAgreed]                 = useState(false);
  const [upgradeTargetTier, setUpgradeTargetTier]         = useState("pro");
  const [upgradeInterval, setUpgradeInterval]             = useState("month");
  const [upgradeCurrency, setUpgradeCurrency]             = useState("CAD");
  const [upgradeCommunity, setUpgradeCommunity]           = useState(null);
  const [upgradeTrial, setUpgradeTrial]                   = useState(false);
  const [pdfPreviewUrl, setPdfPreviewUrl]                 = useState(null);
  const [toast, setToast]                                 = useState(null);
  const savedScrollY = useRef(0);

  // ─── INVOICES (from useInvoices hook) ──────────────────────────────────────
  function showToast(msg, type = "error") {
    setToast({ msg, type });
    setTimeout(() => setToast(null), type === "promo" ? 6000 : 3500);
  }

  const {
    receipts, loading, filter, setFilter,
    setSelected, selectedReceipt,
    showForm, setShowForm,
    editingReceipt,
    loadReceipts,
    handleSaveReceipt, handleDismissForm, handleStatusChange, handleDelete, handleConvertQuote,
    selectFull, openNewReceipt, openEditReceipt, newDocumentType, newPrefill,
    counts, revenue, outstanding, filtered, invoiceCount,
    isFreeTier, atFreeLimit, monthlyInvoiceCount, isGrandfathered,
  } = useInvoices({
    session, profile, showToast,
    onLimitReached: () => {
      posthog.capture("upgrade prompt shown", { source: "invoice_limit" });
      setPlanReason(upgradeReason("invoice_limit"));
      setShowPlansModal(true);
    },
  });

// ─── EFFECTS ───────────────────────────────────────────────────────────────

  // Load receipts when session changes
  useEffect(() => {
    if (!session) return;
    loadReceipts();
  }, [session]);

  // First-time consent only: accounts with no acceptance on file at all
  // (new email signups and Google OAuth users). Re-prompts after a policy
  // change belong to ConsentReprompt (mounted in main.jsx), so the two never
  // stack. Derived rather than stored, so it closes the moment the profile
  // has an acceptance. terms_agreed_at exists with or without migration 022,
  // so accepting always sticks and nobody can be caught in a loop.
  const showConsent = !!session && !profileLoading && !isReprompt(profile);

  // ConsentModal has already saved the full record by the time this runs
  // (and merged it into the shared profile), so only mirror it locally.
  async function handleConsentAccept({ optIn }) {
    const consentAt = new Date().toISOString();
    try {
      localStorage.setItem("consent_at", consentAt);
      localStorage.setItem("email_opt_in", optIn ? "1" : "0");
    } catch { /* storage blocked: the profile copy is what counts */ }
    setProfile((p) => ({ ...(p || {}), terms_agreed_at: p?.terms_agreed_at || consentAt, email_marketing_ok: optIn }));
  }

  // Dark mode
  useEffect(() => {
    if (darkMode) {
      document.documentElement.setAttribute("data-theme", "dark");
      document.documentElement.style.background = "#2c3032";
      localStorage.setItem("dark_mode", "1");
    } else {
      document.documentElement.removeAttribute("data-theme");
      document.documentElement.style.background = "#dcdcda";
      localStorage.setItem("dark_mode", "0");
    }
  }, [darkMode]);

  // Palette
  useEffect(() => {
    if (!entered) { clearPalette(); return; }
    applyPalette(currentPalette, darkMode ? "dark" : "light");
  }, [entered, currentPalette, darkMode]);

  // Escape closes the detail preview.
  useEffect(() => {
    if (!selectedReceipt) return;
    function onKey(e) {
      // A dialog on top (the invoice form, say) handles its own Escape and
      // marks the event, so one press does not also close the preview.
      if (e.key === "Escape" && !e.defaultPrevented) setSelected(null);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedReceipt, setSelected]);

  // One-time "What's new" toast for returning users after the May 16 layout update.
  useEffect(() => {
    if (!entered || loading || !receipts.length) return;
    if (localStorage.getItem("whatsnew_2026_05_16")) return;
    showToast(
      "New layout: rows by default. Tap an invoice to preview, click anywhere or press Esc to close.",
      "promo"
    );
    localStorage.setItem("whatsnew_2026_05_16", "1");
  }, [entered, loading, receipts.length]);

  // One-time notice for grandfathered users: the free plan now caps new
  // signups at 3 invoices or quotes a month, but accounts that existed before that
  // change are permanently exempt. Not a Pro trial, no expiry to explain later.
  useEffect(() => {
    if (!entered || profileLoading || !profile?.legacy_unlimited_invoices) return;
    if (localStorage.getItem("backer_badge_2026_09")) return;
    showToast(
      "You're a startup backer: unlimited invoices with no monthly cap, as our thanks for joining early. This isn't Pro (no email sending or logo), just our thanks for being here early.",
      "promo"
    );
    localStorage.setItem("backer_badge_2026_09", "1");
  }, [entered, profileLoading, profile?.legacy_unlimited_invoices]);

  // One-time notice when a free Pro trial runs out: the old no-card trial
  // (migration 024), or a card trial cancelled before its first charge. Without
  // it, Send and the logo would just lock one morning and read as a bug: the
  // exact worry migration 018 raised about time-limited Pro access.
  useEffect(() => {
    const userId = session?.user?.id;
    if (!entered || profileLoading || !userId || !profile?.pro_trial_ended) return;
    const key = `trial_ended_notice_${userId}`;
    if (localStorage.getItem(key)) return;
    showToast(
      "Your free Pro trial has ended. You're back on the Free plan, and all your invoices are still here.",
      "promo"
    );
    localStorage.setItem(key, "1");
  }, [entered, profileLoading, session?.user?.id, profile?.pro_trial_ended]);

  // Lock body scroll when any modal is open
  useEffect(() => {
    const anyOpen = showForm || showProfileModal || showHelp || showBilling || !!legal || !!upgradeLegal
      || showUpgradeConfirm || showWelcome || showUpgradeThanks || showPlansModal || showAuthModal || !!pdfPreviewUrl || showConsent;
    if (anyOpen) {
      savedScrollY.current           = window.scrollY;
      document.body.style.position   = "fixed";
      document.body.style.top        = `-${savedScrollY.current}px`;
      document.body.style.width      = "100%";
      document.body.style.overflow   = "hidden";
    } else {
      document.body.style.position   = "";
      document.body.style.top        = "";
      document.body.style.width      = "";
      document.body.style.overflow   = "";
      window.scrollTo(0, savedScrollY.current);
    }
    return () => {
      document.body.style.position   = "";
      document.body.style.top        = "";
      document.body.style.width      = "";
      document.body.style.overflow   = "";
    };
  }, [showForm, showProfileModal, showHelp, showBilling, legal, upgradeLegal, showUpgradeConfirm, showWelcome, showUpgradeThanks, showPlansModal, showAuthModal, pdfPreviewUrl, showConsent]);

  // "Remind me to invoice": a tapped notification or the reminder email lands
  // on /?invoiceFor=<schedule id>. Open a new invoice with that client filled
  // in. Nothing is saved or sent until the person does it themselves. Kept in
  // a ref so both effects below always call the latest openNewReceipt.
  const openInvoiceForRef = useRef(null);
  openInvoiceForRef.current = async (scheduleId) => {
    try {
      const match = (await listSchedules()).find((s) => s.id === scheduleId);
      openNewReceipt("invoice", match ? { customer_name: match.client_name } : null);
    } catch {
      openNewReceipt("invoice");
    }
  };

  // An invoice made on /try before signing up: once the person is in and past
  // the first-time consent screen, open it as a new invoice so nothing they
  // typed is lost. Nothing is saved until they save it. Through a ref so the
  // effect always calls the latest openNewReceipt.
  const openTryDraftRef = useRef(null);
  openTryDraftRef.current = (draft) => {
    setShowWelcome(false);
    openNewReceipt("invoice", draft);
  };
  useEffect(() => {
    if (!session || !entered || profileLoading || showConsent) return;
    if (isTryPage()) window.history.replaceState({}, "", "/");
    const draft = readTryDraft();
    if (!draft) return;
    clearTryDraft();
    openTryDraftRef.current(draft);
  }, [session, entered, profileLoading, showConsent]);

  // Arriving from a link (the app was closed, or the email button).
  useEffect(() => {
    if (!session) return;
    const params = new URLSearchParams(window.location.search);
    const scheduleId = params.get("invoiceFor");
    if (!scheduleId) return;
    params.delete("invoiceFor");
    const rest = params.toString();
    window.history.replaceState({}, "", window.location.pathname + (rest ? `?${rest}` : ""));
    openInvoiceForRef.current(scheduleId);
  }, [session]);

  // Tapped while the app was already open: the service worker (public/push-sw.js)
  // focuses this window and posts the link instead of opening a new one.
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    const onMessage = (event) => {
      if (event.data?.type !== "open-url") return;
      try {
        const scheduleId = new URL(event.data.url).searchParams.get("invoiceFor");
        if (scheduleId && session) openInvoiceForRef.current(scheduleId);
      } catch { /* not a URL: ignore */ }
    };
    navigator.serviceWorker.addEventListener("message", onMessage);
    return () => navigator.serviceWorker.removeEventListener("message", onMessage);
  }, [session]);

  // Post-checkout upgrade poll
  useEffect(() => {
    if (!session) return;
    const params = new URLSearchParams(window.location.search);
    if (!params.has("upgraded")) return;
    window.history.replaceState({}, "", window.location.pathname);
    let attempts = 0;
    const interval = setInterval(async () => {
      attempts++;
      const p = await fetchProfile();
      if (p?.tier === "pro" || p?.tier === "voice") {
        posthog.capture("plan_upgraded", { plan: p.tier, invoice_count: receipts.length });
        // The webhook records stripe_trial_ends_at when the checkout started
        // the card trial, the free first month (migration 026).
        if (p.stripe_trial_ends_at) trackTrialStarted("checkout");
        setProfile(p);
        clearInterval(interval);
        if (session?.user?.id) {
          const key = `upgrade_thanks_shown_${session.user.id}`;
          if (!localStorage.getItem(key)) { localStorage.setItem(key, "1"); setShowUpgradeThanks(true); }
        }
      } else if (attempts >= 10) {
        clearInterval(interval);
      }
    }, 2000);
    return () => clearInterval(interval);
  }, [session]);

  // ─── HANDLERS ──────────────────────────────────────────────────────────────

  function setPalette(key) {
    const safe = key && PALETTE_KEYS.has(key) ? key : null;
    if (darkMode) {
      setDarkPaletteState(safe);
      if (safe) localStorage.setItem("theme_dark_palette", safe);
      else localStorage.removeItem("theme_dark_palette");
    } else {
      setLightPaletteState(safe);
      if (safe) localStorage.setItem("theme_light_palette", safe);
      else localStorage.removeItem("theme_light_palette");
    }
  }

  // communityGroup: set only when PlansModal's Community discount claim was
  // complete (group picked and "I confirm I qualify" ticked), else null.
  // The trial flag is fixed here, when the consent screen opens, so the
  // screen the person agrees to and the checkout request say the same thing
  // (stripe-checkout refuses if its own eligibility check disagrees).
  // currency: "USD" or "CAD", from the plans screen's switch; a shortcut
  // straight to the consent screen (the upgrade toast) uses the same best
  // guess the plans screen starts on.
  function openUpgradeConfirm(tier, interval = "month", communityGroup = null, currency = billingCurrencyGuess()) {
    setUpgradeTargetTier(tier);
    setUpgradeInterval(interval);
    setUpgradeCurrency(currency);
    setUpgradeCommunity(communityGroup);
    setUpgradeTrial(tier === "pro" && !!profile?.trial_available);
    setUpgradeAgreed(false);
    setShowUpgradeConfirm(true);
  }

  // Pro is billed in USD or CAD (lib/billingCurrency.js). The guess starts
  // from the invoice currency, then the browser's time zone and language.
  function billingCurrencyGuess() {
    return defaultBillingCurrency(profile?.currency || preferredCurrency);
  }

  // Continue to Payment on the consent screen: the only place the app sends
  // anyone to Stripe. It charges in the currency that screen showed.
  function handleConfirmCheckout() {
    setShowUpgradeConfirm(false);
    startCheckout(upgradeTargetTier, upgradeCurrency, upgradeInterval, upgradeCommunity, upgradeTrial).catch(async (err) => {
      if (err?.code === "TRIAL_CHANGED") {
        // The trial became available or was used since the profile loaded.
        // Reload it and show the plans again, so the next consent screen
        // has the right terms.
        const fresh = await fetchProfile().catch(() => null);
        if (fresh?.user_id) setProfile(fresh);
        showToast(err.message);
        setShowPlansModal(true);
        return;
      }
      showToast("Couldn't open checkout. Try again.");
    });
  }

  // Every locked Pro control (features/billing/ProLock.jsx) ends up here, via
  // the onUpgradeClick prop: one event name with a distinct source per
  // control, then the plans, which offer the free trial first when the
  // account can still start one. A click event can arrive in place of a
  // source string from older callers, so only a string counts.
  function promptUpgrade(source) {
    posthog.capture("upgrade prompt shown", { source: typeof source === "string" ? source : "unspecified" });
    // Name what they just tried at the top of the plans (upgradeReasons.js).
    setPlanReason(upgradeReason(source));
    setShowPlansModal(true);
  }

  // "Get your first month free" in Billing. The card trial starts at Stripe
  // Checkout, so this only opens the plans (monthly or yearly, Community
  // discount), then the consent screen, the same path as every other way to
  // Stripe.
  function openTrialFlow(source) {
    posthog.capture("trial cta clicked", { location: typeof source === "string" ? source : "unspecified" });
    setShowBilling(false);
    setShowPlansModal(true);
  }

  // Someone chose Pro on the landing page (AuthContext planIntent). Once they
  // are in, past the first-time consent screen, open the plans for them. The
  // first-run tour waits for another time (Help can show it again), so two
  // dialogs never compete.
  useEffect(() => {
    if (!planIntent || !entered || !session || profileLoading || showConsent) return;
    setPlanIntent("");
    // Already on Pro (or Voice AI): there is nothing to choose, so don't open
    // the plans just because Pro was tapped on the landing page.
    if (profile?.tier === "pro" || profile?.tier === "voice") return;
    setShowWelcome(false);
    posthog.capture("upgrade prompt shown", { source: "landing" });
    setShowPlansModal(true);
  }, [planIntent, entered, session, profileLoading, showConsent, profile?.tier]);

  // Saves the invoice, and if the profile has no business name yet, keeps the
  // "Issued by" name from this first invoice (or the /try draft) as the
  // business name, so the next invoice starts with it and the first-run
  // checklist's business step is done without a trip to the profile.
  async function saveReceiptAndBusinessName(data) {
    await handleSaveReceipt(data);
    const name = typeof data?.vendor_name === "string" ? data.vendor_name.trim() : "";
    if (!name || profile?.business_name) return;
    try {
      const saved = await saveProfile({ business_name: name });
      if (saved && !saved.error) setProfile((p) => ({ ...(p || {}), business_name: name }));
    } catch {
      // Not worth interrupting a saved invoice over: they can add it in Profile.
    }
  }

  async function handleExport() {
    try {
      await exportInvoicesCSV(receipts);
    } catch {
      showToast("Export failed. Try again.", "error");
    }
  }

  const userEmail  = session?.user?.email ?? "";
  const avatarUrl  = profile?.avatar_url || null;

  // Time-based greeting. Name priority: business_name > email username > nothing.
  const hour         = new Date().getHours();
  const salutation   = hour >= 5 && hour < 12 ? "Good morning"
                     : hour >= 12 && hour < 17 ? "Good afternoon"
                     : "Good evening";
  const greetingName = profile?.business_name || userEmail.split("@")[0] || "";
  const greeting     = greetingName ? `${salutation}, ${greetingName}` : salutation;
  // Today's date and the plain-English money line at the top of the list.
  const today        = localDay(new Date());
  const moneyLine    = moneySummary(receipts, today);

  // ─── EARLY RETURNS ──────────────────────────────────────────────────────────

  if (authLoading) return null;

  // /try without an account: the no-signup invoice page. Its sign-up keeps
  // the person on the page (Back just closes the form).
  if ((!entered || !session) && isTryPage()) {
    return (
      <>
        <Suspense fallback={null}>
          <TryInvoice
            onCreateAccount={() => { setAuthModalMode("signup"); setShowAuthModal(true); }}
            onSignIn={() => { setAuthModalMode("login"); setShowAuthModal(true); }}
          />
        </Suspense>
        {showAuthModal && (
          <AuthModal
            initialMode={authModalMode}
            onBack={() => setShowAuthModal(false)}
            onClose={() => setShowAuthModal(false)}
          />
        )}
      </>
    );
  }

  // Show landing whenever not entered OR entered but no session yet.
  // This ensures the AuthModal always has a back button (onBack resets to landing).
  if (!entered || !session) {
    return (
      <>
        <LandingPage
          darkMode={darkMode}
          onToggleDark={() => setDarkMode(!darkMode)}
          currency={preferredCurrency}
          onCurrencyChange={handleCurrencyChange}
          onSignIn={() => { setAuthModalMode("login"); setShowAuthModal(true); }}
          onSignUp={() => { setAuthModalMode("signup"); setShowAuthModal(true); }}
          onEnter={() => {
            localStorage.setItem("app_entered", "1");
            setEntered(true);
            if (!session) setShowAuthModal(true);
          }}
          onStartTrial={() => {
            // Pro on the landing page: sign up (or in), then the plans and the
            // consent screen open in the app (planIntent). Nothing goes to
            // Stripe from here.
            posthog.capture("trial cta clicked", { location: "landing_pricing" });
            setPlanIntent("pro");
            localStorage.setItem("app_entered", "1");
            setEntered(true);
            if (!session) { setAuthModalMode("signup"); setShowAuthModal(true); }
          }}
        />
        {showAuthModal && (
          <AuthModal
            initialMode={authModalMode}
            onBack={() => { setShowAuthModal(false); setPlanIntent(""); localStorage.removeItem("app_entered"); setEntered(false); }}
            onClose={() => setShowAuthModal(false)}
          />
        )}
      </>
    );
  }

  // ─── 8. RENDER ──────────────────────────────────────────────────────────────

  return (
    <div className="app-shell">

      {/* First tab stop: lets keyboard users jump past the top bar and sidebar. */}
      <a href="#main-content" className="skip-link">Skip to invoices</a>

      <AppTopbar
        darkMode={darkMode} setDarkMode={setDarkMode}
        profile={profile} profileLoading={profileLoading}
        userEmail={userEmail} avatarUrl={avatarUrl}
        receipts={receipts}
        currentPalette={currentPalette}
        paletteExpanded={paletteExpanded} setPaletteExpanded={setPaletteExpanded}
        setPalette={setPalette}
        setShowPlansModal={(v) => { if (v) posthog.capture("upgrade prompt shown", { source: "topbar" }); setShowPlansModal(v); }} setShowProfileModal={setShowProfileModal}
        setShowReferralModal={setShowReferralModal}
        setShowBilling={setShowBilling} setShowHelp={setShowHelp} setShowTrash={setShowTrash}
        userId={session?.user?.id} accountCreatedAt={session?.user?.created_at}
        onUpgradeClick={promptUpgrade}
      />

      <AppSidebar
        receipts={receipts} invoiceCount={invoiceCount} revenue={revenue} outstanding={outstanding} counts={counts}
        filter={filter} setFilter={setFilter}
        profile={profile} isFreeTier={isFreeTier && !isGrandfathered} atFreeLimit={atFreeLimit} monthlyInvoiceCount={monthlyInvoiceCount}
        setShowProfileModal={setShowProfileModal} openNewReceipt={openNewReceipt}
        setShowBilling={setShowBilling} setLegal={setLegal} setShowHelp={setShowHelp} setShowTrash={setShowTrash}
        onOpenTaxSummary={() => setShowTaxSummary(true)} onUpgradeClick={promptUpgrade}
        onOpenInsights={() => setShowInsights(true)}
        onOpenExpenses={() => setShowExpenses(true)}
      />

      {/* ── MAIN ── toolbar greeting + receipt grid + detail panel */}
      <main className="main" id="main-content" tabIndex={-1}>

        {/* Toolbar: greeting, count, view toggle. */}
        <div className="toolbar">
          <span className="toolbar-greeting">{greeting}</span>
          <span className="toolbar-title">
            {filter === "quotes"
              ? `Quotes: ${filtered.length}`
              : `${filter === "ALL" ? "All" : STATUS_CONFIG[filter]?.label}: ${filtered.length} ${filter === "ALL" ? "document" : "invoice"}${filtered.length !== 1 ? "s" : ""}`}
          </span>
          <button
            type="button"
            className="view-toggle"
            onClick={toggleInvoiceView}
            title={invoiceView === "row" ? "Switch to card grid" : "Switch to compact rows"}
            aria-label={invoiceView === "row" ? "Switch to card grid" : "Switch to compact rows"}
            aria-pressed={invoiceView === "row"}
          >
            {invoiceView === "row" ? <LayoutGrid size={16} /> : <Rows3 size={16} />}
          </button>
        </div>

        <div className="content-area">
          {/* Click outside any card clears the detail preview. */}
          <div
            className="receipt-grid-wrap"
            onClick={(e) => {
              if (!e.target.closest(".receipt-card")) setSelected(null);
            }}
          >
            <HomeScreenTip invoiceCount={receipts.length} />
            {moneyLine && filter === "ALL" && (
              <p className="money-summary">
                {moneyLine.owed}{moneyLine.late && <> <span className="money-summary-late">{moneyLine.late}</span></>}
              </p>
            )}
            {!loading && (
              <FirstRunChecklist
                profile={profile}
                receipts={receipts}
                userId={session?.user?.id}
                onOpenProfile={() => setShowProfileModal(true)}
                onNewInvoice={() => openNewReceipt("invoice")}
                onStartSample={() => openNewReceipt("invoice", SAMPLE_INVOICE)}
              />
            )}
            <InvoiceGrid
              today={today}
              viewMode={invoiceView}
              loading={loading} filtered={filtered} selectedReceipt={selectedReceipt}
              swipedId={swipedId} setSwipedId={setSwipedId}
              handleDelete={handleDelete} selectFull={selectFull}
              openEditReceipt={openEditReceipt}
              emptyHint={receipts.length === 0 ? "Your invoices and quotes will show up here. Use New invoice to make your first one: it takes under two minutes." : null}
            />
          </div>
          <InvoiceDetail
            selectedReceipt={selectedReceipt} profile={profile}
            setSelected={setSelected} openEditReceipt={openEditReceipt}
            handleDelete={handleDelete} handleStatusChange={handleStatusChange} handleConvertQuote={handleConvertQuote}
            setPdfPreviewUrl={setPdfPreviewUrl} showToast={showToast}
            onUpgradeClick={promptUpgrade}
          />
        </div>
      </main>

      {/* ─── 9. MODALS ──────────────────────────────────────────────────────────
          Each modal is a separate component file in src/components/.
          This section is just the mount conditions and prop wiring.       */}

      {/* Create / edit invoice form */}
      {showForm && (
        <ReceiptForm
          initialData={editingReceipt}
          documentType={newDocumentType}
          prefill={newPrefill}
          profile={profile}
          userEmail={userEmail}
          onLogoUpdate={(url) => setProfile((p) => ({ ...p, logo_url: url }))}
          onUpgradeClick={promptUpgrade}
          onSubmit={saveReceiptAndBusinessName}
          onClose={handleDismissForm}
        />
      )}

      {/* Sign in / sign up */}
      {showAuthModal && (
        <AuthModal initialMode={authModalMode} onClose={() => setShowAuthModal(false)} />
      )}

      {/* Password reset (linked from email) */}
      {showPasswordUpdate && (
        <PasswordUpdateModal onClose={() => setShowPasswordUpdate(false)} />
      )}

      {/* Help */}
      {showHelp && (
        <HelpModal onClose={() => setShowHelp(false)} onLegal={setLegal} onShowTutorial={() => setShowWelcome(true)} aiTester={!!profile?.ai_tester} />
      )}


      {/* Billing */}
      {showBilling && (
        <BillingModal profile={profile} onClose={() => setShowBilling(false)} onUpgrade={() => { posthog.capture("upgrade prompt shown", { source: "billing" }); setShowPlansModal(true); }} onStartTrial={openTrialFlow} />
      )}

      {/* Profile / settings */}
      {showProfileModal && (
        <ProfileModal
          profile={profile}
          userEmail={session?.user?.email}
          onSave={(p) => setProfile(p)}
          onClose={() => setShowProfileModal(false)}
          onUpgradeClick={(source) => { setShowProfileModal(false); promptUpgrade(source); }}
          onExport={handleExport}
          clientNames={receipts.map((r) => r.customer_name)}
        />
      )}

      {/* Plans (Free and Pro) */}
      {showPlansModal && (
        <PlansModal
          profile={profile}
          darkMode={darkMode}
          currency={billingCurrencyGuess()}
          reason={planReason}
          onClose={() => { setShowPlansModal(false); setPlanReason(null); }}
          onSelectPro={(interval, group, currency) => { posthog.capture("plan card clicked", { plan: "pro", interval, currency, community_group: group, trial: !!profile?.trial_available }); notifyInterest("pro"); setShowPlansModal(false); setPlanReason(null); openUpgradeConfirm("pro", interval, group, currency); }}
        />
      )}

      {/* Pre-Stripe consent (user must agree to recurring billing) */}
      {showUpgradeConfirm && (
        <UpgradeConfirmModal
          targetTier={upgradeTargetTier}
          interval={upgradeInterval}
          currency={upgradeCurrency}
          communityGroup={upgradeCommunity}
          trial={upgradeTrial}
          agreed={upgradeAgreed}
          onAgreeChange={(e) => setUpgradeAgreed(e.target.checked)}
          onClose={() => setShowUpgradeConfirm(false)}
          onConfirm={handleConfirmCheckout}
          onOpenLegal={(type) => setUpgradeLegal(type)}
        />
      )}
      {/* Legal links inside upgrade confirm modal open a second LegalModal on top */}
      {upgradeLegal && <LegalModal type={upgradeLegal} onClose={() => setUpgradeLegal(null)} />}

      {/* In-app PDF preview overlay (Android mobile only) */}
      {pdfPreviewUrl && (
        <PdfPreview
          url={pdfPreviewUrl}
          onClose={() => { URL.revokeObjectURL(pdfPreviewUrl); setPdfPreviewUrl(null); }}
        />
      )}

      {/* First-time consent (any account with no acceptance on file) */}
      {showConsent && (
        <ConsentModal
          onAccept={handleConsentAccept}
          onOpenLegal={(type) => setLegal(type)}
        />
      )}

      {/* First-run tutorial (new user, shown once, or again from Help). Waits
          for consent so two dialogs never compete for focus, and for the
          profile so it does not flash up for a frame before the consent
          screen. Its action buttons close it before opening their screen. */}
      {showWelcome && session && !profileLoading && !showConsent && (
        <Tutorial
          profile={profile}
          onClose={() => setShowWelcome(false)}
          onOpenProfile={() => setShowProfileModal(true)}
          onNewInvoice={() => openNewReceipt()}
          onSeePlans={() => { posthog.capture("upgrade prompt shown", { source: "tutorial" }); setShowPlansModal(true); }}
        />
      )}

      {/* Legal (terms / privacy). Rendered after everything that can open
          it, consent included, so it always lands on top. */}
      {legal && <LegalModal type={legal} onClose={() => setLegal(null)} />}

      {/* Referral program */}
      {showReferralModal && <ReferralModal onClose={() => setShowReferralModal(false)} onCopy={() => showToast("Thanks for participating in our promo! Your feedback is welcome and will help make this a better tool for your work.", "promo")} />}

      {showTrash && (
        <TrashModal
          onClose={() => setShowTrash(false)}
          showToast={showToast}
          onRestored={loadReceipts}
        />
      )}

      {/* GST/HST summary (Pro). Free users are sent to the plans from the
          sidebar, so the upgrade here only shows if Pro lapses while open. */}
      {showTaxSummary && (
        <TaxSummaryModal
          profile={profile}
          onClose={() => setShowTaxSummary(false)}
          onUpgrade={() => { setShowTaxSummary(false); promptUpgrade("tax summary"); }}
        />
      )}

      {/* Insights (Pro). Free users see a labelled Example preview with
          the way to upgrade, so it opens for everyone. */}
      {showInsights && (
        <InsightsModal
          receipts={receipts} loading={loading} profile={profile}
          onClose={() => setShowInsights(false)}
          onUpgrade={(source) => { setShowInsights(false); promptUpgrade(source); }}
          onNewInvoice={() => { setShowInsights(false); openNewReceipt(); }}
          onProfileChange={setProfile}
          handleStatusChange={handleStatusChange}
          showToast={showToast}
        />
      )}

      {/* Expenses (adding and editing is Pro). Opens for everyone so saved
          expenses stay viewable and downloadable after a plan ends. */}
      {showExpenses && (
        <ExpensesModal
          profile={profile}
          onClose={() => setShowExpenses(false)}
          onUpgradeClick={(source) => { setShowExpenses(false); promptUpgrade(source); }}
        />
      )}

      {/* Upgrade thanks (post-checkout, shown once) */}
      {showUpgradeThanks && <UpgradeThanksModal profile={profile} onClose={() => setShowUpgradeThanks(false)} />}

      {/* Feedback button: floating bottom-right, authenticated users only */}
      {session && (
        <a
          href="https://tally.so/r/2EJZRM"
          target="_blank"
          rel="noopener noreferrer"
          className="feedback-fab"
          onClick={() => posthog.capture("feedback_clicked", { tier: profile?.tier ?? "free" })}
          aria-label="Send feedback"
        >
          Feedback
        </a>
      )}


      {/*
        Toast: success (green) / upgrade (accent copper) / promo (surface) / error (red).
        The wrapper is always mounted as a polite live region, because screen
        readers often miss a region that appears with its text already inside.
        Errors get role="alert" so they interrupt. Background and text use the
        --toast-* tokens, which keep at least 4.5:1 in light and dark themes.
      */}
      <div className="toast-region" role="status" aria-live="polite" aria-atomic="true">
      {toast && (
        <ToastBody
          toast={toast}
          onUpgrade={() => openUpgradeConfirm("pro")}
          style={{
            position: "fixed", bottom: 24, left: "50%", transform: "translateX(-50%)",
            background: toast.type === "success" ? "var(--toast-success-bg)" : toast.type === "upgrade" ? "var(--accent)" : toast.type === "promo" ? "var(--surface)" : "var(--toast-error-bg)",
            color: toast.type === "promo" ? "var(--text)" : toast.type === "upgrade" ? "var(--on-accent)" : "#fff",
            padding: toast.type === "promo" ? "14px 22px" : "10px 20px",
            fontSize: toast.type === "promo" ? 12 : 10,
            letterSpacing: toast.type === "promo" ? "0.02em" : "0.15em",
            textTransform: toast.type === "promo" ? "none" : "uppercase",
            fontFamily: "var(--mono)", zIndex: 500,
            border: "1px solid rgba(0,0,0,0.2)", boxShadow: "2px 2px 0 rgba(0,0,0,0.15)",
            whiteSpace: toast.type === "promo" ? "normal" : "nowrap",
            maxWidth: toast.type === "promo" ? 320 : undefined,
            textAlign: toast.type === "promo" ? "center" : undefined,
            lineHeight: toast.type === "promo" ? 1.5 : undefined,
            cursor: toast.type === "upgrade" ? "pointer" : "default",
          }}
        />
      )}
      </div>

    </div>
  );
}

// The upgrade toast is clickable, so it is a real button and keyboard users
// can reach it. Every other toast is plain text.
function ToastBody({ toast, style, onUpgrade }) {
  if (toast.type === "upgrade") {
    return (
      <button type="button" className="toast-btn" style={style} onClick={onUpgrade}>
        {toast.msg}<span aria-hidden="true"> →</span>
      </button>
    );
  }
  return (
    <div role={toast.type === "error" ? "alert" : undefined} style={style}>
      {toast.msg}
    </div>
  );
}

// Full-screen PDF preview used on Android. It covers the whole app, so it is
// a modal dialog like the others: focus goes in, Escape closes it, and focus
// returns to the Preview button afterwards.
function PdfPreview({ url, onClose }) {
  const { dialogProps, titleId } = useDialog(onClose);
  return (
    <div {...dialogProps} style={{ position: "fixed", inset: 0, zIndex: 600, display: "flex", flexDirection: "column", background: "#000", paddingTop: "env(safe-area-inset-top)" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "10px 16px", background: "var(--surface)", borderBottom: "1px solid var(--border)", flexShrink: 0 }}>
        <span id={titleId} style={{ fontFamily: "var(--mono)", fontSize: 12, letterSpacing: "0.12em", textTransform: "uppercase", color: "var(--text-dim)" }}>PDF Preview</span>
        <button className="btn btn-ghost" style={{ padding: "4px 10px" }} onClick={onClose}>Close</button>
      </div>
      <iframe src={url} title="PDF Preview" style={{ flex: 1, border: "none", width: "100%" }} />
    </div>
  );
}
