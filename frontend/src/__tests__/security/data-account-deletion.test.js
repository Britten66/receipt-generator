/*
  SECURITY TEST: Account deletion reaches every place user data lives
  File: security/data-account-deletion.test.js

  WHY THIS MATTERS:
  The privacy policy promises deletion of all associated data. delete-account
  used to remove receipts, line items and the profile only, leaving logos,
  voice recordings, usage rows, the Stripe customer and the PostHog person.
  These tests read supabase/functions/delete-account/index.ts and lock in
  what it deletes, in what order, and where it must stop:
    - a failed profile lookup or subscription cancel stops everything, so
      nobody is billed after deleting their account
    - legacy logo folders come only from the verified login email, and only
      files this user owns are removed, so one user can't wipe another's
    - vendor failures are recorded with the exact leftover id
*/

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

// path.resolve rather than new URL(..., import.meta.url): Vite rewrites that
// pattern into an asset glob.
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const read = (p) => readFileSync(resolve(REPO_ROOT, p), "utf8");

const src = read("supabase/functions/delete-account/index.ts");
// Only the request handler, so helper definitions above it don't confuse
// the ordering checks.
const handler = src.slice(src.indexOf("Deno.serve("));
const pos = (needle, from = 0) => {
  const i = handler.indexOf(needle, from);
  if (i === -1) throw new Error(`delete-account handler is missing: ${needle}`);
  return i;
};

describe("Security", () => {

describe("Account deletion coverage", () => {
  it("cancels the Stripe subscription and deletes the Stripe customer", () => {
    expect(src).toContain("stripe.subscriptions.cancel(");
    expect(handler).toContain("stripe.customers.del(");
  });

  it("removes the user's logos (user id and legacy email folders) and audio-temp files", () => {
    expect(handler).toMatch(/removeOwnedFiles\(admin, "logos", userId, userId/);
    expect(handler).toMatch(/removeOwnedFiles\(admin, "logos", legacy, userId/);
    expect(handler).toMatch(/removeOwnedFiles\(admin, "audio-temp", userId, userId/);
  });

  it("never touches the bucket root when a folder name is empty", () => {
    expect(src).toMatch(/if \(!folder\) return;/);
  });

  it("deletes line_items, receipts, voice_usage, email_usage and profiles", () => {
    for (const table of ["line_items", "receipts", "voice_usage", "email_usage", "profiles"]) {
      expect(handler).toMatch(new RegExp(`from\\("${table}"\\)\\.delete\\(\\)`));
    }
  });

  it("deletes the PostHog person when the personal API key is configured, and logs when it isn't", () => {
    expect(src).toContain('Deno.env.get("POSTHOG_PERSONAL_API_KEY")');
    expect(src).toContain('Deno.env.get("POSTHOG_PROJECT_ID")');
    expect(src).toContain("delete_events");
    expect(src).toMatch(/console\.log\("\[delete-account\] PostHog person NOT deleted/);
  });
});

describe("Account deletion: other users' files are safe", () => {
  it("derives the legacy folder from the verified login email, never profiles.email", () => {
    expect(handler).toContain("const loginEmail = user.email");
    expect(handler).toContain("legacyEmailFolder(loginEmail)");
    expect(handler).not.toMatch(/legacyEmailFolder\(profile/);
    expect(handler).not.toMatch(/select\("[^"]*\bemail\b/);
  });

  it("only removes files whose owner_id is the deleting user", () => {
    expect(src).toContain('admin.rpc("deletion_list_storage_objects"');
    expect(src).toMatch(/filter\(\(r\) => r\.owner_id === userId\)/);
  });

  it("refuses to delete blind when ownership can't be checked", () => {
    expect(src).toMatch(/Don't fall back to deleting blind/);
    expect(src).not.toMatch(/storage\.from\(bucket\)\.list\(/);
  });
});

describe("Account deletion order", () => {
  it("runs profile lookup, Stripe, Storage, database rows, PostHog, then the auth user", () => {
    const order = [
      pos('from("profiles")\n    .select('),
      pos("cancelSubscriptionIfLive(subscriptionId)"),
      pos("stripe.customers.del("),
      pos('removeOwnedFiles(admin, "logos"'),
      pos('from("receipts").delete()'),
      pos('from("profiles").delete()'),
      pos("deletePostHogPerson(userId)"),
      pos("auth.admin.deleteUser(userId)"),
    ];
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });
});

describe("Account deletion stop conditions", () => {
  it("a failed profile lookup returns an error before Stripe or anything else is touched", () => {
    const check = pos("if (profileError)");
    const stop = pos("return fail(", check);
    expect(stop).toBeLessThan(pos("cancelSubscriptionIfLive(subscriptionId)"));
  });

  it("a failed subscription cancel stops the deletion before anything is removed", () => {
    const cancel = pos("cancelSubscriptionIfLive(subscriptionId)");
    const stop = pos("return fail(", cancel);
    expect(stop).toBeLessThan(pos("stripe.customers.del("));
    expect(handler).not.toMatch(/bestEffort\("stripe_cancel_subscription"/);
  });

  it("an already cancelled or missing subscription doesn't block deletion", () => {
    expect(src).toMatch(/sub\.status === "canceled"/);
    expect(src).toMatch(/code === "resource_missing"/);
  });

  it("stops before deleting the auth user if a database delete fails", () => {
    const dbFailReturn = pos("return fail(", pos('from("profiles").delete()'));
    expect(dbFailReturn).toBeLessThan(pos("auth.admin.deleteUser(userId)"));
  });
});

describe("Account deletion failure records", () => {
  it("vendor steps are best effort, logged with a tag", () => {
    expect(handler).toMatch(/bestEffort\("stripe_delete_customer", customerId/);
    expect(handler).toMatch(/bestEffort\("storage_audio_temp"/);
    expect(handler).toMatch(/bestEffort\("posthog_delete_person"/);
    expect(handler).toMatch(/console\.error\(`\[delete-account\]/);
  });

  it("each recorded failure carries the exact leftover target", () => {
    expect(src).toContain('from("deletion_failures").insert(');
    expect(src).toMatch(/target: f\.target/);
  });
});

describe("Account deletion: expenses and receipt photos (migration 027)", () => {
  it("removes every receipt photo the user owns in the receipts bucket, best effort and logged", () => {
    expect(handler).toMatch(/bestEffort\("storage_receipts", `receipts\/\$\{userId\}\/`/);
    expect(handler).toMatch(/removeOwnedFiles\(admin, "receipts", userId, userId, failures\)/);
  });

  it("deletes the expense rows before the profile and the auth user", () => {
    expect(handler).toMatch(/from\("expenses"\)\.delete\(\)\.eq\("user_id", userId\)/);
    const expenses = pos('from("expenses").delete()');
    expect(expenses).toBeLessThan(pos('from("profiles").delete()'));
    expect(expenses).toBeLessThan(pos("auth.admin.deleteUser(userId)"));
  });

  it("removes the photos before the rows, like the other storage steps", () => {
    expect(pos('removeOwnedFiles(admin, "receipts"')).toBeLessThan(pos('from("expenses").delete()'));
  });

  it("a missing expenses table (027 not run yet) is not an error, anything else still stops", () => {
    expect(src).toMatch(/code === "42P01" \|\| code === "PGRST205"/);
    expect(handler).toMatch(/isMissingTable\(result\.error\) \? \{ error: null \} : result/);
  });
});

describe("Account deletion migration", () => {
  const sql = read("supabase/migrations/023_storage_privacy.sql");

  it("creates deletion_failures with a target column, RLS on and no client access", () => {
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS public\.deletion_failures/);
    expect(sql).toMatch(/target\s+text/);
    expect(sql).toMatch(/ALTER TABLE public\.deletion_failures ENABLE ROW LEVEL SECURITY/);
    expect(sql).toMatch(/REVOKE ALL ON public\.deletion_failures FROM anon, authenticated/);
  });

  it("the ownership RPC is service role only and never matches the bucket root", () => {
    expect(sql).toMatch(/FUNCTION public\.deletion_list_storage_objects/);
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION public\.deletion_list_storage_objects\(text, text\) FROM PUBLIC, anon, authenticated/);
    expect(sql).toMatch(/GRANT EXECUTE ON FUNCTION public\.deletion_list_storage_objects\(text, text\) TO service_role/);
    expect(sql).toMatch(/COALESCE\(p_folder, ''\) <> ''/);
  });
});

}); // Security
