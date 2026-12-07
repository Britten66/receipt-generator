/*
  SECURITY TEST: Voice recordings are always cleaned up; logos are keyed by user id
  File: security/data-storage-files.test.js

  WHY THIS MATTERS:
  1. voice-parse deleted the uploaded recording only after a successful
     download. A tier 403, rate limit 429 or signed-URL error left the audio
     in audio-temp indefinitely. Cleanup now sits in a finally block that
     covers every return after the path is validated.
  2. Logos and avatars were stored under a folder named after the user's
     email in a public bucket, so the email ended up in every PDF and email
     that embedded the logo. New uploads use the user id.
*/

import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const read = (p) => readFileSync(resolve(REPO_ROOT, p), "utf8");

const { uploadMock, getUserMock } = vi.hoisted(() => ({
  uploadMock: vi.fn(),
  getUserMock: vi.fn(),
}));

vi.mock("../../lib/supabase", () => ({
  supabase: {
    auth: { getUser: getUserMock },
    storage: {
      from: () => ({
        upload: uploadMock,
        getPublicUrl: (path) => ({ data: { publicUrl: `https://cdn.example/logos/${path}` } }),
      }),
    },
  },
}));

import { uploadLogo } from "../../api/uploadLogo";

describe("Security", () => {

describe("Voice recording cleanup", () => {
  const src = read("supabase/functions/voice-parse/index.ts");
  const handler = src.slice(src.indexOf("Deno.serve("));
  const tryAt = handler.indexOf("\n  try {\n    const { data: profile");
  const finallyAt = handler.indexOf("} finally {");

  it("wraps the work after path validation in try/finally", () => {
    expect(tryAt).toBeGreaterThan(-1);
    expect(finallyAt).toBeGreaterThan(tryAt);
  });

  it("the finally block removes the recording from audio-temp and waits for it", () => {
    const fin = handler.slice(finallyAt);
    expect(fin).toMatch(/await adminClient\.storage\.from\("audio-temp"\)\.remove\(\[storagePath\]\)/);
  });

  it("the tier check and the daily rate limit are inside the try, so their early returns clean up", () => {
    // AI fill-in is a closed test (isAiTester), with a daily cap.
    const tierCheck = handler.indexOf("!isAiTester(user.id, profile?.tier)");
    const rateLimit = handler.indexOf('aiLimitMessage("voice")');
    expect(tierCheck).toBeGreaterThan(tryAt);
    expect(rateLimit).toBeGreaterThan(tryAt);
    expect(rateLimit).toBeLessThan(finallyAt);
  });

  it("no fire-and-forget delete is left behind", () => {
    expect(src).not.toMatch(/remove\(\[storagePath\]\)\.then\(/);
  });

  it("rejects path tricks before the service role delete can see them", () => {
    expect(handler).toMatch(/fileName\.includes\("\.\."\)/);
  });
});

describe("Logo storage path", () => {
  beforeEach(() => {
    uploadMock.mockReset().mockResolvedValue({ error: null });
    getUserMock.mockReset().mockResolvedValue({ data: { user: { id: "user-123", email: "jane@example.com" } } });
  });

  it("uploads logos under the user id, not the email", async () => {
    const file = new File(["x"], "logo.png", { type: "image/png" });
    const url = await uploadLogo({ file, userEmail: "jane@example.com", type: "logo" });
    expect(uploadMock.mock.calls[0][0]).toBe("user-123/logo");
    expect(url).toContain("user-123/logo");
    expect(url).not.toContain("jane");
  });

  it("uploads avatars under the user id too", async () => {
    const file = new File(["x"], "me.png", { type: "image/png" });
    await uploadLogo({ file, userEmail: "jane@example.com", type: "avatar" });
    expect(uploadMock.mock.calls[0][0]).toBe("user-123/avatar");
  });

  it("does not upload at all without a signed-in user", async () => {
    getUserMock.mockResolvedValue({ data: { user: null } });
    const file = new File(["x"], "logo.png", { type: "image/png" });
    expect(await uploadLogo({ file, type: "logo" })).toBeNull();
    expect(uploadMock).not.toHaveBeenCalled();
  });

  it("migration 023 lets users write only to their own user-id folder in logos", () => {
    const sql = read("supabase/migrations/023_storage_privacy.sql");
    expect(sql).toMatch(/bucket_id = 'logos'\s+AND \(storage\.foldername\(name\)\)\[1\] = auth\.uid\(\)::text/);
    expect(sql).toMatch(/logos_insert_own_uid_folder/);
  });
});

}); // Security
