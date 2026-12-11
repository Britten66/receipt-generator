/*
  GST/HST number and default payment terms on the profile (migration 029).

  The profile edge function is the only writer of profiles. These checks
  read its source and the migration: the two new values are bounded, a bad
  terms value can't be saved, and the function keeps working if it is
  deployed before the migration runs.
*/
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const fn = readFileSync(`${REPO}/supabase/functions/profile/index.ts`, "utf8");
const sql = readFileSync(`${REPO}/supabase/migrations/029_profile_tax_number_terms.sql`, "utf8");

// Replicated from supabase/functions/profile/index.ts (termsDays).
function termsDays(val) {
  const n = typeof val === "number" ? val
    : typeof val === "string" && /^\d{1,3}$/.test(val.trim()) ? Number(val.trim())
    : NaN;
  return Number.isInteger(n) && n >= 0 && n <= 365 ? n : null;
}

describe("Security", () => {
describe("Profile: GST/HST number and payment terms (migration 029)", () => {
  it("the function's termsDays matches this copy", () => {
    const body = fn.slice(fn.indexOf("function termsDays"), fn.indexOf("}", fn.indexOf("return Number.isInteger")) + 1);
    expect(body).toContain('typeof val === "string" && /^\\d{1,3}$/.test(val.trim()) ? Number(val.trim())');
    expect(body).toContain("return Number.isInteger(n) && n >= 0 && n <= 365 ? n : null;");
  });

  it("only whole days from 0 to 365 are kept; anything else clears the default", () => {
    expect(termsDays(0)).toBe(0);
    expect(termsDays(14)).toBe(14);
    expect(termsDays("30")).toBe(30);
    expect(termsDays(365)).toBe(365);
    for (const bad of [-1, 366, 14.5, "Net 14", "1e3", "-5", "999", {}, [], true, undefined]) expect(termsDays(bad)).toBeNull();
    expect(termsDays("")).toBeNull();
    expect(termsDays(null)).toBeNull();
  });

  it("the number is trimmed and capped at 40 characters, like the database", () => {
    expect(fn).toMatch(/payload\.tax_number\s*=\s*str\(body\.tax_number,\s*40\)/);
    expect(sql).toMatch(/char_length\(tax_number\) <= 40/);
    expect(sql).toMatch(/payment_terms_days between 0 and 365/);
  });

  it("saves the rest of the profile if the migration hasn't run, without dropping consent fields", () => {
    expect(fn).toContain('const PROFILE_029_FIELDS = ["tax_number", "payment_terms_days"];');
    // Checked before the consent fallback, and only when the error names a 029 column.
    expect(fn.indexOf("PROFILE_029_FIELDS.some")).toBeLessThan(fn.indexOf("CONSENT_FIELDS.some((k) => k in payload)"));
    expect(fn).toMatch(/PROFILE_029_FIELDS\.some\(\(k\) => k in payload && errorText\.includes\(k\)\)/);
  });

  it("the migration is safe to run twice and starts everyone with no terms", () => {
    expect(sql).toMatch(/add column if not exists tax_number text;/);
    expect(sql).toMatch(/add column if not exists payment_terms_days integer;/);
    expect(sql).not.toMatch(/payment_terms_days integer\s+(not null|default)/i);
    expect(sql).toMatch(/if not exists \(\s*select 1 from pg_constraint where conname = 'profiles_tax_number_length'/);
  });
});
});
