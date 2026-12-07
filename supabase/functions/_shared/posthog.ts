// PostHog client for Supabase Edge Functions (Deno).
// Edge functions are short-lived serverless processes, so we use flushAt: 1
// and flushInterval: 0 to send events immediately, and call shutdown() after capture.
//
// Functions should not create a client themselves. Use captureWithConsent,
// which only sends when the user has turned analytics on (Quebec Law 25
// s.8.1 and PIPEDA: tracking is off by default). No consent, no event.
//
// deno-lint-ignore-file no-explicit-any
import { PostHog } from "https://esm.sh/posthog-node@5.0.0";
import { lookupAnalyticsConsent } from "./analyticsConsent.ts";

function createPostHogClient(): PostHog {
  const apiKey = Deno.env.get("POSTHOG_API_KEY") ?? "";
  const host   = Deno.env.get("POSTHOG_HOST") ?? "";
  return new PostHog(apiKey, {
    host,
    flushAt: 1,
    flushInterval: 0,
    // Off: automatic exception capture would send stack traces (which can
    // hold request data) with no consent check. Errors go to function logs.
    enableExceptionAutocapture: false,
  });
}

// Returns true if PostHog is configured. Use to skip tracking when keys are absent.
export function isPostHogConfigured(): boolean {
  return !!Deno.env.get("POSTHOG_API_KEY");
}

// Never blocks more than 2s: prevents EarlyDrop when PostHog is unconfigured or slow.
async function safeShutdown(ph: PostHog): Promise<void> {
  try {
    await Promise.race([ph.shutdown(), new Promise((r) => setTimeout(r, 2000))]);
  } catch {
    // swallow: analytics must never break core operations
  }
}

export interface ServerEvent {
  event: string;
  properties?: Record<string, unknown>;
  // Person properties, sent through identify. Keep these to plan/tier style
  // values: never email or anything from an invoice.
  set?: Record<string, unknown>;
  setOnce?: Record<string, unknown>;
}

// Sends one event for userId, but only if that user's profile says
// analytics_consent = true. `db` is any supabase client that can read the
// user's profile row (the user-scoped client works under RLS; webhooks pass
// the service role client). Never throws.
export async function captureWithConsent(db: any, userId: string, ev: ServerEvent): Promise<boolean> {
  if (!isPostHogConfigured() || !userId) return false;
  if (!(await lookupAnalyticsConsent(db, userId))) return false;

  const ph = createPostHogClient();
  try {
    if (ev.set || ev.setOnce) {
      ph.identify({
        distinctId: userId,
        properties: {
          ...(ev.set ? { $set: ev.set } : {}),
          ...(ev.setOnce ? { $set_once: ev.setOnce } : {}),
        },
      });
    }
    ph.capture({ distinctId: userId, event: ev.event, properties: ev.properties ?? {} });
  } catch (e) {
    console.error("[posthog] capture failed", e);
  }
  await safeShutdown(ph);
  return true;
}
