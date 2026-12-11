/*
  The voice waitlist (supabase/functions/waitlist, migration 030).

  Anyone can call it, with no account, so it must: save consent evidence
  that the caller can't rewrite, refuse anything without consent, never send
  email (so it can't be used to mail someone else), cap signups, and keep
  the table closed to the browser.
*/
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const fn = readFileSync(`${REPO}/supabase/functions/waitlist/index.ts`, "utf8");
const sql = readFileSync(`${REPO}/supabase/migrations/030_waitlist.sql`, "utf8");
const config = readFileSync(`${REPO}/supabase/config.toml`, "utf8");

describe("Security", () => {
describe("Waitlist: the function", () => {
  it("requires consent to be exactly true", () => {
    expect(fn).toContain("if (body.consent !== true)");
  });

  it("saves the fixed consent words, never words from the request", () => {
    expect(fn).toMatch(/consent_text:\s*CONSENT_TEXT\[topic/);
    expect(fn).not.toMatch(/consent_text:\s*body\./);
  });

  it("only knows the voice waitlist", () => {
    expect(fn).toContain('const TOPICS = new Set(["voice"]);');
    expect(sql).toMatch(/check \(topic in \('voice'\)\)/);
  });

  it("checks the email, caps the body and stores the address lowercase", () => {
    expect(fn).toMatch(/const MAX_BODY_BYTES = 4 \* 1024;/);
    expect(fn).toMatch(/\.trim\(\)\.toLowerCase\(\)/);
    expect(fn).toMatch(/email\.length > 254/);
  });

  it("treats a filled-in hidden field as a bot and saves nothing", () => {
    const trap = fn.indexOf("body.website");
    expect(trap).toBeGreaterThan(-1);
    expect(trap).toBeLessThan(fn.indexOf(".upsert("));
  });

  it("caps new signups across everyone in a time window", () => {
    expect(fn).toMatch(/MAX_PER_WINDOW/);
    expect(fn).toMatch(/\.gte\("created_at", since\)/);
    expect(fn).toMatch(/429/);
  });

  it("sends no email and never puts the address in the founder alert", () => {
    expect(fn).not.toMatch(/resend|sendEmail|api\.resend\.com/i);
    const alert = fn.slice(fn.indexOf("notifyFounder("));
    expect(alert.slice(0, alert.indexOf(";"))).not.toMatch(/email/);
  });

  it("is reachable without an account (it checks everything itself)", () => {
    expect(config).toMatch(/\[functions\.waitlist\]\s*\nverify_jwt = false/);
  });
});

describe("Waitlist: migration 030", () => {
  it("turns on RLS and gives the browser roles nothing", () => {
    expect(sql).toMatch(/alter table public\.waitlist_signups enable row level security;/);
    expect(sql).toMatch(/revoke all on public\.waitlist_signups from anon, authenticated;/);
    expect(sql).not.toMatch(/create policy/i);
  });

  it("keeps one row per email per feature, with the consent evidence", () => {
    expect(sql).toMatch(/unique \(email, topic\)/);
    for (const col of ["consent_text", "consent_at", "source_page"]) expect(sql).toContain(col);
  });
});
});
