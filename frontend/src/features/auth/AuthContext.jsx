import { createContext, useContext, useState, useEffect } from "react";
import { supabase } from "../../lib/supabase";
import { fetchProfile } from "../../api/profile";
import posthog from "posthog-js";
import { readPlanIntent, savePlanIntent } from "./planIntent";

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [session, setSession]                     = useState(null);
  const [authLoading, setAuthLoading]             = useState(true);
  const [showAuthModal, setShowAuthModal]         = useState(false);
  const [authModalMode, setAuthModalMode]         = useState("signup");
  const [showPasswordUpdate, setShowPasswordUpdate] = useState(false);
  const [entered, setEntered]                     = useState(() => !!localStorage.getItem("app_entered"));
  const [preferredCurrency, setPreferredCurrency] = useState(
    () => localStorage.getItem("preferred_currency") || "CAD"
  );
  const [profile, setProfile]                     = useState(null);
  const [profileLoading, setProfileLoading]       = useState(true);
  const [showWelcome, setShowWelcome]             = useState(false);
  // "pro" when someone chose Pro on the landing page (the trial button or a
  // Pro header). It survives signing up or in, including a Google round trip
  // or an email confirmation link (saved in localStorage, see planIntent.js). App
  // opens the plans once the person is in and past the first-time consent
  // screen, then clears it. It never goes to Stripe by itself: every path to
  // Stripe passes the plans and the consent screen (UpgradeConfirmModal), so
  // the person sees the terms before paying.
  const [planIntent, setPlanIntentState]          = useState(readPlanIntent);
  function setPlanIntent(value) {
    const plan = value === "pro" ? "pro" : "";
    setPlanIntentState(plan);
    savePlanIntent(plan);
  }

  function handleCurrencyChange(val) {
    setPreferredCurrency(val);
    localStorage.setItem("preferred_currency", val);
  }

  // Auth listener
  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session: existing } }) => {
      if (existing) { setSession(existing); setEntered(true); setAuthLoading(false); }
    });

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, newSession) => {
      if (event === "PASSWORD_RECOVERY") {
        setShowPasswordUpdate(true);
        setSession(newSession);
        setAuthLoading(false);
        return;
      }

      if (event === "INITIAL_SESSION" && newSession) {
        try {
          const { exp } = JSON.parse(atob(newSession.access_token.split(".")[1]));
          if (exp * 1000 < Date.now()) return;
        } catch { /* malformed token: fall through */ }
      }

      if (!newSession) {
        setSession(null);
        if (event === "SIGNED_OUT") { localStorage.removeItem("app_entered"); setEntered(false); setPlanIntent(""); posthog.reset(); }
        setShowAuthModal(false);
      } else {
        setSession(newSession);
        setShowAuthModal(false);
        setEntered(true);
        if (event === "SIGNED_IN") posthog.identify(newSession.user.id);

        if (event === "SIGNED_IN" && newSession?.user?.created_at) {
          const ageMs = Date.now() - new Date(newSession.user.created_at).getTime();
          if (ageMs < 2 * 60 * 1000) {
            setShowWelcome(true);
            posthog.capture("signup_completed", {
              method: newSession.user.app_metadata?.provider ?? "email",
            });
          }
        }
      }
      setAuthLoading(false);
    });

    return () => subscription.unsubscribe();
  }, []);

  // Load profile when session changes
  useEffect(() => {
    if (!session) return;
    fetchProfile().then((p) => {
      setProfile(p || null);
      setProfileLoading(false);
    });
  }, [session]);

  // Open signup modal when arriving from SEO pages with ?signup=1. A Pro
  // button there (on /pricing) adds plan=pro, remembered like the landing
  // page's Pro buttons, so the plans open once the person is signed up.
  // ?signin=1 (the Sign in button on the static pages) opens the sign-in.
  useEffect(() => {
    if (session) return;
    const params = new URLSearchParams(window.location.search);
    const signIn = params.has("signin");
    if (!params.has("signup") && !signIn) return;
    if (params.get("plan") === "pro") {
      setPlanIntentState("pro");
      savePlanIntent("pro");
    }
    window.history.replaceState({}, "", window.location.pathname);
    setAuthModalMode(signIn ? "login" : "signup");
    setShowAuthModal(true);
  }, [session]);

  return (
    <AuthContext.Provider value={{
      session, authLoading,
      showAuthModal, setShowAuthModal,
      authModalMode, setAuthModalMode,
      showPasswordUpdate, setShowPasswordUpdate,
      entered, setEntered,
      preferredCurrency, handleCurrencyChange,
      profile, setProfile, profileLoading,
      showWelcome, setShowWelcome,
      planIntent, setPlanIntent,
    }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
