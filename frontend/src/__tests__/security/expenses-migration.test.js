/*
  SECURITY TEST: expenses and receipt photos (migration 027)
  File: security/expenses-migration.test.js

  WHY THIS MATTERS:
  The app writes the expenses table and the receipts bucket directly with
  the user's own token, so the database is the only real gate:
    - a user only ever sees, changes or deletes their own rows and files
    - saving and editing need paid features, checked in SQL the same way
      as _shared/entitlements.ts, so the REST API unlocks nothing
    - seeing, exporting and deleting stay open after a plan ends
    - anon gets nothing, the bucket is private and small
  These tests read the migration and lock those rules in.
*/

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const read = (p) => readFileSync(resolve(REPO_ROOT, p), "utf8");
const sql = read("supabase/migrations/027_expenses.sql");
const entitlements = read("supabase/functions/_shared/entitlements.ts");

// The text of one CREATE POLICY statement, up to its closing semicolon.
function policy(name) {
  const start = sql.indexOf(`CREATE POLICY ${name}`);
  if (start === -1) throw new Error(`missing policy ${name}`);
  return sql.slice(start, sql.indexOf(";", start));
}

describe("Security", () => {

describe("Expenses: table rules", () => {
  it("has row level security on", () => {
    expect(sql).toMatch(/ALTER TABLE public\.expenses ENABLE ROW LEVEL SECURITY/);
  });

  it("lets a user read and delete only their own rows, with or without Pro", () => {
    for (const name of ["expenses_select_own", "expenses_delete_own"]) {
      const p = policy(name);
      expect(p).toMatch(/TO authenticated/);
      expect(p).toMatch(/user_id = \(SELECT auth\.uid\(\)\)/);
      expect(p).not.toMatch(/caller_has_paid_features/);
    }
  });

  it("lets a user add or change only their own rows, and only with paid features", () => {
    for (const name of ["expenses_insert_own_paid", "expenses_update_own_paid"]) {
      const p = policy(name);
      expect(p).toMatch(/user_id = \(SELECT auth\.uid\(\)\)/);
      expect(p).toMatch(/public\.caller_has_paid_features\(\)/);
    }
    expect(policy("expenses_update_own_paid")).toMatch(/USING[\s\S]*caller_has_paid_features[\s\S]*WITH CHECK[\s\S]*caller_has_paid_features/);
  });

  it("gives anon nothing and authenticated only the columns the app writes", () => {
    expect(sql).toMatch(/REVOKE ALL ON public\.expenses FROM PUBLIC, anon, authenticated/);
    expect(sql).toMatch(/GRANT SELECT, DELETE ON public\.expenses TO authenticated/);
    const insert = sql.match(/GRANT INSERT \(([^)]*)\)/)[1];
    const update = sql.match(/GRANT UPDATE \(([^)]*)\)/)[1];
    for (const cols of [insert, update]) {
      expect(cols).not.toMatch(/\buser_id\b|\bid\b|created_at|updated_at/);
    }
    expect(sql).not.toMatch(/GRANT[^;]*\banon\b/);
  });

  it("fills user_id from the session and pins the row's identity on update", () => {
    expect(sql).toMatch(/user_id\s+uuid\s+NOT NULL DEFAULT auth\.uid\(\) REFERENCES auth\.users \(id\) ON DELETE CASCADE/);
    expect(sql).toMatch(/NEW\.user_id\s+:= OLD\.user_id/);
    expect(sql).toMatch(/NEW\.id\s+:= OLD\.id/);
  });

  it("only lets receipt_path name the row's own photo", () => {
    expect(sql).toMatch(/receipt_path IS NULL OR receipt_path = user_id::text \|\| '\/' \|\| id::text \|\| '\.jpg'/);
  });

  it("has non-negative amounts with an upper bound, and text limits", () => {
    for (const col of ["gst_hst", "other_tax", "total"]) {
      expect(sql).toMatch(new RegExp(`CHECK \\(${col} >= 0 AND ${col} < 10000000\\)`));
    }
    expect(sql).toMatch(/char_length\(vendor\) <= 120/);
    expect(sql).toMatch(/char_length\(description\) <= 1000/);
    expect(sql).toMatch(/currency ~ '\^\[A-Z\]\{3\}\$'/);
  });
});

describe("Expenses: the paid features check mirrors entitlements.ts", () => {
  const fn = sql.slice(sql.indexOf("CREATE OR REPLACE FUNCTION public.caller_has_paid_features"), sql.indexOf("$$;", sql.indexOf("caller_has_paid_features")));

  it("is SECURITY DEFINER with a fixed search_path and looks only at the caller", () => {
    expect(fn).toMatch(/SECURITY DEFINER/);
    expect(fn).toMatch(/SET search_path = public/);
    expect(fn).toMatch(/p\.user_id = auth\.uid\(\)::text/);
    expect(fn).not.toMatch(/\(p_/); // no arguments: nobody can ask about another account
  });

  it("counts the same tiers and the same temporary grant", () => {
    expect(entitlements).toMatch(/tier === "pro" \|\| tier === "voice"/);
    expect(fn).toMatch(/COALESCE\(p\.tier, 'free'\) IN \('pro', 'voice'\)/);
    expect(entitlements).toMatch(/pro_grant_until/);
    expect(fn).toMatch(/p\.pro_grant_until > now\(\)/);
  });

  it("can be run by signed-in users (policies need it) but not anon", () => {
    expect(sql).toMatch(/REVOKE EXECUTE ON FUNCTION public\.caller_has_paid_features\(\) FROM anon/);
    expect(sql).toMatch(/GRANT\s+EXECUTE ON FUNCTION public\.caller_has_paid_features\(\) TO authenticated/);
  });
});

describe("Expenses: receipts bucket", () => {
  it("is private, 5 MB, images only", () => {
    expect(sql).toMatch(/VALUES \('receipts', 'receipts', false, 5242880, ARRAY\['image\/jpeg', 'image\/png', 'image\/webp'\]\)/);
    expect(sql).toMatch(/SET public\s+= false/);
  });

  it("keeps every file action inside the user's own folder", () => {
    for (const name of ["select", "delete", "insert", "update"]) {
      expect(policy(`"receipts_${name}_own_uid_folder"`)).toMatch(/bucket_id = 'receipts'\s+AND \(storage\.foldername\(name\)\)\[1\] = \(SELECT auth\.uid\(\)\)::text/);
    }
  });

  it("allows uploads only with paid features, only as {user_id}/{own expense id}.jpg", () => {
    for (const name of ["insert", "update"]) {
      const p = policy(`"receipts_${name}_own_uid_folder"`);
      expect(p).toMatch(/caller_has_paid_features/);
      expect(p).toMatch(/e\.id::text \|\| '\.jpg' = storage\.filename\(name\)/);
      expect(p).toMatch(/\\\.jpg\$'/);
    }
    expect(policy('"receipts_select_own_uid_folder"')).not.toMatch(/caller_has_paid_features/);
    expect(policy('"receipts_delete_own_uid_folder"')).not.toMatch(/caller_has_paid_features/);
  });
});

describe("Expenses: wording", () => {
  it("has the SQL Editor header like the other migrations and no em dashes", () => {
    expect(sql).toMatch(/Run in Supabase Dashboard > SQL Editor/);
    expect(sql).not.toMatch(/—/);
  });
});

}); // Security
