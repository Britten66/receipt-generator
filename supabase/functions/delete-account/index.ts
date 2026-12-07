import { createClient, SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import Stripe from "https://esm.sh/stripe@13.11.0?target=deno&no-check";
import { getCorsHeaders } from "../_shared/cors.ts";

const stripe = new Stripe(Deno.env.get("STRIPE_SECRET_KEY")!, {
  apiVersion: "2023-10-16",
  httpClient: Stripe.createFetchHttpClient(),
});

/*
  delete-account: removes everything we hold about a user, then the user.

  The privacy policy promises deletion of all associated data, so this has to
  actually reach every place a user's data lives, not just the main tables.
  Order:
    0. Read the profile. If that fails, stop: without it we can't find the
       Stripe subscription, and deleting anyway would leave them billed.
    1. Stripe subscription: cancel it. If that fails, stop and delete
       nothing, so nobody is charged after deleting their account.
    2. Stripe customer: delete it (best effort)
    3. Storage: logos/avatars (id-keyed folder and the legacy email-keyed
       one), any leftover voice recordings in audio-temp, and expense receipt
       photos in receipts (best effort)
    4. Database rows: line_items, receipts, voice_usage, email_usage,
       expenses, profile
       (any failure stops before the login is removed, so the user can retry)
    5. PostHog person and their events (best effort)
    6. The auth user, last

  Best-effort failures are logged with a [delete-account] tag and written to
  deletion_failures (migration 023) with the exact thing left over (Stripe
  customer id, storage path, PostHog distinct id), because once the profile
  is gone those ids exist nowhere else.

  What stays: Stripe keeps its own record of past charges and invoices even
  after the customer object is deleted. That is our billing record. How long
  InvoicePrepper must keep it for tax purposes is still to be confirmed by
  Chris (see docs/compliance).
*/

type Failure = { step: string; target: string; error: string };

function errText(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (err && typeof err === "object" && "message" in err) return String((err as { message: unknown }).message);
  return String(err);
}

// The old upload path, kept so we can still find files uploaded before the
// switch to user-id folders. Must match what uploadLogo.js used to do.
// Only ever called with the login email from the verified session. Never
// profiles.email: users can set that to anything, including someone else's
// address, which would point this at another user's folder.
function legacyEmailFolder(email: string | null | undefined): string {
  return (email ?? "").replace(/[^a-z0-9]/gi, "_");
}

// True when PostgREST says the table does not exist: 42P01 from Postgres,
// or PGRST205 when the table is missing from PostgREST's schema cache.
function isMissingTable(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code;
  return code === "42P01" || code === "PGRST205";
}

// Removes the files in one top-level folder of a bucket that this user owns.
//
// Ownership comes from storage.objects.owner_id via the
// deletion_list_storage_objects RPC (migration 023), because the Storage
// list API doesn't return the owner. Anything in the folder that belongs
// to someone else, or has no owner, is left alone and reported. That
// matters for the legacy email folders, where two different emails can
// sanitise to the same name (a.b@x.com and a_b@x.com).
async function removeOwnedFiles(
  admin: SupabaseClient,
  bucket: string,
  folder: string,
  userId: string,
  failures: Failure[],
): Promise<void> {
  // An empty folder name would match the bucket root, i.e. everyone's files.
  if (!folder) return;

  const { data, error } = await admin.rpc("deletion_list_storage_objects", { p_bucket: bucket, p_folder: folder });
  if (error) {
    // 023 not run, or the RPC failed. Don't fall back to deleting blind.
    throw new Error(`could not list ${bucket}/${folder}: ${error.message}`);
  }

  const rows = (data ?? []) as Array<{ name: string; owner_id: string | null }>;
  const mine = rows.filter((r) => r.owner_id === userId).map((r) => r.name);
  for (const r of rows) {
    if (r.owner_id !== userId) {
      console.error(`[delete-account] skipped ${bucket}/${r.name}: owner is not the deleting user`);
      failures.push({ step: `storage_${bucket}_not_owned`, target: `${bucket}/${r.name}`, error: `owner_id=${r.owner_id ?? "null"}` });
    }
  }

  for (let i = 0; i < mine.length; i += 100) {
    const batch = mine.slice(i, i + 100);
    const { error: removeError } = await admin.storage.from(bucket).remove(batch);
    if (removeError) throw new Error(`remove failed for ${batch.map((p) => `${bucket}/${p}`).join(", ")}: ${removeError.message}`);
  }
}

// Cancels the subscription unless Stripe already considers it over.
// Throws on anything else, and the caller stops the deletion.
async function cancelSubscriptionIfLive(subscriptionId: string): Promise<void> {
  let sub;
  try {
    sub = await stripe.subscriptions.retrieve(subscriptionId);
  } catch (err) {
    // Stripe has no such subscription: nothing left to bill.
    if ((err as { code?: string })?.code === "resource_missing") return;
    throw err;
  }
  if (sub.status === "canceled" || sub.status === "incomplete_expired") return;
  await stripe.subscriptions.cancel(subscriptionId);
}

// PostHog's private API lives on the app host, not the ingestion host
// (us.i.posthog.com becomes us.posthog.com).
function posthogApiHost(): string {
  const explicit = Deno.env.get("POSTHOG_PRIVATE_API_HOST");
  if (explicit) return explicit.replace(/\/$/, "");
  const ingest = Deno.env.get("POSTHOG_HOST") || "https://us.i.posthog.com";
  return ingest.replace(".i.posthog.com", ".posthog.com").replace(/\/$/, "");
}

async function deletePostHogPerson(userId: string): Promise<void> {
  const apiKey = Deno.env.get("POSTHOG_PERSONAL_API_KEY");
  const projectId = Deno.env.get("POSTHOG_PROJECT_ID");
  if (!apiKey || !projectId) {
    // Not a failure we can act on from here, but it must be visible: until
    // these are set, analytics history survives account deletion.
    console.log("[delete-account] PostHog person NOT deleted: POSTHOG_PERSONAL_API_KEY / POSTHOG_PROJECT_ID not set");
    return;
  }
  const base = `${posthogApiHost()}/api/projects/${projectId}/persons`;
  const headers = { "Authorization": `Bearer ${apiKey}`, "Content-Type": "application/json" };

  // bulk_delete takes distinct ids directly, so no lookup round trip.
  const bulk = await fetch(`${base}/bulk_delete/`, {
    method: "POST",
    headers,
    body: JSON.stringify({ distinct_ids: [userId], delete_events: true }),
  });
  if (bulk.ok) return;

  // Fallback if bulk_delete isn't available: find the person, delete it.
  const lookup = await fetch(`${base}/?distinct_id=${encodeURIComponent(userId)}`, { headers });
  if (!lookup.ok) throw new Error(`PostHog lookup HTTP ${lookup.status} (bulk_delete HTTP ${bulk.status})`);
  const found = await lookup.json();
  const personId = found?.results?.[0]?.id;
  if (!personId) return; // never identified, nothing to remove
  const del = await fetch(`${base}/${personId}/?delete_events=true`, { method: "DELETE", headers });
  if (!del.ok) throw new Error(`PostHog delete HTTP ${del.status}`);
}

// Writes leftover steps to deletion_failures so Chris can finish them by
// hand. Stores the user id, the step, the exact leftover (target) and the
// error text. If the table doesn't exist yet (023 not run), the
// console.error lines are the record.
async function recordFailures(admin: SupabaseClient, userId: string, failures: Failure[]) {
  if (!failures.length) return;
  try {
    const { error } = await admin.from("deletion_failures").insert(
      failures.map((f) => ({ user_id: userId, step: f.step, target: f.target, error: f.error })),
    );
    if (error) console.error("[delete-account] could not record failures:", error.message, JSON.stringify(failures));
  } catch (err) {
    console.error("[delete-account] could not record failures:", errText(err), JSON.stringify(failures));
  }
}

Deno.serve(async (req) => {
  const origin = req.headers.get("Origin");
  const corsHeaders = getCorsHeaders(origin);
  const fail = (message: string) =>
    new Response(JSON.stringify({ error: message }), { status: 500, headers: corsHeaders });

  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "DELETE") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), { status: 405, headers: corsHeaders });
  }

  // Auth check: anon key + user JWT
  const authClient = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_ANON_KEY")!,
    { global: { headers: { Authorization: req.headers.get("Authorization")! } } }
  );
  const { data: { user }, error: authError } = await authClient.auth.getUser();
  if (authError || !user) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: corsHeaders });
  }
  const userId = user.id;
  // Login email from the verified session; see legacyEmailFolder.
  const loginEmail = user.email ?? "";

  // Service role client: needed to delete auth user and bypass RLS
  const admin = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
  );

  const failures: Failure[] = [];
  // Runs one best-effort step. Never throws: logs, remembers, moves on.
  async function bestEffort(step: string, target: string, fn: () => Promise<unknown>) {
    try {
      await fn();
    } catch (err) {
      console.error(`[delete-account] ${step} failed for ${userId} (${target}):`, errText(err));
      failures.push({ step, target, error: errText(err).slice(0, 500) });
    }
  }

  // 0. Profile. A lookup error is not the same as "no profile": treat it as
  //    a hard stop, before anything has been touched.
  const { data: profile, error: profileError } = await admin
    .from("profiles")
    .select("stripe_subscription_id, stripe_customer_id")
    .eq("user_id", userId)
    .maybeSingle();
  if (profileError) {
    console.error(`[delete-account] profile lookup failed for ${userId}:`, profileError.message);
    return fail("We couldn't start deleting your account. Nothing was changed. Please try again, or email support@invoiceprepper.com.");
  }

  // 1. Stripe subscription. Blocking: if we can't confirm billing has
  //    stopped, nothing else is deleted and the user can try again.
  const subscriptionId = profile?.stripe_subscription_id as string | null | undefined;
  if (subscriptionId) {
    try {
      await cancelSubscriptionIfLive(subscriptionId);
    } catch (err) {
      console.error(`[delete-account] stripe_cancel_subscription failed for ${userId} (${subscriptionId}):`, errText(err));
      await recordFailures(admin, userId, [{ step: "stripe_cancel_subscription", target: subscriptionId, error: errText(err).slice(0, 500) }]);
      return fail("We couldn't cancel your subscription, so we stopped before deleting anything. Please try again, or email support@invoiceprepper.com.");
    }
  }

  // 2. Stripe customer, so their email and saved card go too.
  const customerId = profile?.stripe_customer_id as string | null | undefined;
  if (customerId) {
    await bestEffort("stripe_delete_customer", customerId, () => stripe.customers.del(customerId));
  }

  // 3. Storage. Current uploads sit under the user id; uploads from before
  //    the path change sit under the sanitised login email.
  await bestEffort("storage_logos", `logos/${userId}/`, () =>
    removeOwnedFiles(admin, "logos", userId, userId, failures));
  const legacy = legacyEmailFolder(loginEmail);
  if (legacy) {
    await bestEffort("storage_logos_legacy_email", `logos/${legacy}/`, () =>
      removeOwnedFiles(admin, "logos", legacy, userId, failures));
  }
  await bestEffort("storage_audio_temp", `audio-temp/${userId}/`, () =>
    removeOwnedFiles(admin, "audio-temp", userId, userId, failures));
  // Expense receipt photos (migration 027), stored as {user_id}/{expense_id}.jpg.
  // Listed by folder and owner rather than read from expenses.receipt_path,
  // so a photo whose row is already gone is still found.
  await bestEffort("storage_receipts", `receipts/${userId}/`, () =>
    removeOwnedFiles(admin, "receipts", userId, userId, failures));

  // 4. Database rows. Any failure here stops before the auth user goes.
  const dbSteps: Array<[string, () => Promise<{ error: unknown }>]> = [
    ["line_items", async () => {
      const { data: receipts, error } = await admin.from("receipts").select("id").eq("user_id", userId);
      if (error) return { error };
      if (!receipts?.length) return { error: null };
      return await admin.from("line_items").delete().in("receipt_id", receipts.map((r: { id: string }) => r.id));
    }],
    ["receipts", async () => await admin.from("receipts").delete().eq("user_id", userId)],
    ["voice_usage", async () => await admin.from("voice_usage").delete().eq("user_id", userId)],
    ["email_usage", async () => await admin.from("email_usage").delete().eq("user_id", userId)],
    ["expenses", async () => {
      const result = await admin.from("expenses").delete().eq("user_id", userId);
      // Before migration 027 runs there is no expenses table, so there is
      // nothing to delete. Any other error still stops the deletion.
      return isMissingTable(result.error) ? { error: null } : result;
    }],
    // Referral data lives on profiles (referral_code, referred_by_code), so
    // deleting the profile covers it. Other users' referred_by_code values
    // belong to them and stay.
    ["profiles", async () => await admin.from("profiles").delete().eq("user_id", userId)],
  ];
  for (const [step, run] of dbSteps) {
    const { error } = await run();
    if (error) {
      console.error(`[delete-account] db_${step} failed for ${userId}:`, errText(error));
      failures.push({ step: `db_${step}`, target: `public.${step}`, error: errText(error).slice(0, 500) });
      await recordFailures(admin, userId, failures);
      return fail("We couldn't finish deleting your data. Your login still works, so please try again, or email support@invoiceprepper.com.");
    }
  }

  // 5. Analytics.
  await bestEffort("posthog_delete_person", `posthog distinct_id ${userId}`, () => deletePostHogPerson(userId));

  // 6. The auth user: irreversible, so it goes last.
  const { error: deleteError } = await admin.auth.admin.deleteUser(userId);
  if (deleteError) {
    failures.push({ step: "auth_delete_user", target: `auth.users ${userId}`, error: deleteError.message });
    await recordFailures(admin, userId, failures);
    return fail(deleteError.message);
  }

  await recordFailures(admin, userId, failures);

  // followup_required tells the client a vendor step is queued for manual
  // cleanup, so the UI can say so instead of claiming everything is gone.
  return new Response(JSON.stringify({ ok: true, followup_required: failures.length > 0 }), { headers: corsHeaders });
});
