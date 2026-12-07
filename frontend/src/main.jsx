import { StrictMode, Suspense, lazy } from 'react'
import { createRoot } from 'react-dom/client'
import * as Sentry from '@sentry/react'
import './index.css'
import App from './App.jsx'
import { AuthProvider } from './features/auth/AuthContext.jsx'
import { captureRefFromUrl } from './api/referrals.js'
import { initSentry } from './lib/sentry.js'
import { initAnalytics } from './features/consent/analytics.js'
import CookieBanner from './features/consent/CookieBanner.jsx'
import ConsentReprompt from './features/consent/ConsentReprompt.jsx'
import { startConsentSync } from './features/consent/consentSync.js'

// Admin page lazy-loaded so its source does not ship in every user's bundle.
const AdminPage = lazy(() => import('./features/admin/AdminPage.jsx'))

captureRefFromUrl();

// Error reports are scrubbed of request bodies, emails and invoice fields
// before they leave the browser; see lib/sentry.js.
initSentry();

// PostHog loads opted out and stores nothing until the cookie banner gets a
// yes. Existing posthog.capture calls are no-ops until then.
initAnalytics();
// Signed-in users' analytics choice is copied to their profile so
// server-side events can respect it too.
startConsentSync();

function ErrorFallback() {
  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", height: "100vh", fontFamily: "monospace", color: "#5a5752", gap: 16 }}>
      <p style={{ fontSize: 13, letterSpacing: "0.08em" }}>Something went wrong. Please reload the page.</p>
      <button onClick={() => window.location.reload()} style={{ fontSize: 10, letterSpacing: "0.12em", textTransform: "uppercase", padding: "8px 18px", cursor: "pointer", background: "#1e1c18", color: "#f5f4f0", border: "none" }}>
        Reload
      </button>
    </div>
  );
}

const isAdminRoute = window.location.pathname === '/admin';

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <Sentry.ErrorBoundary fallback={<ErrorFallback />}>
      <AuthProvider>
        {isAdminRoute
          ? <Suspense fallback={null}><AdminPage /></Suspense>
          : <App />}
        <ConsentReprompt />
      </AuthProvider>
    </Sentry.ErrorBoundary>
    {/* Outside the error boundary so a crash in the app never hides the
        privacy controls. */}
    <CookieBanner />
  </StrictMode>,
)
