/*
  Tests for src/api/expenses.js: reads and writes for expenses and receipt
  photos (migration 027).

  Why: the photo path must always be {user_id}/{expense_id}.jpg (the storage
  policy allows nothing else), a list must never stop at Supabase's row cap,
  and a database refusal must reach the person as a plain sentence.

  Strategy: a fake Supabase client that records every call.
*/

import { describe, it, expect, vi, beforeEach } from "vitest";

const db = vi.hoisted(() => ({ rows: [], cap: 1000, error: null, calls: [], single: null, storage: [], storageError: null }));

vi.mock("../../lib/supabase", () => {
  function table(name) {
    const q = { table: name, filters: [], orders: [] };
    db.calls.push(q);
    const builder = {
      select(cols, opts) { q.select = cols; q.options = opts; return builder; },
      insert(values) { q.op = "insert"; q.values = values; return builder; },
      update(values) { q.op = "update"; q.values = values; return builder; },
      delete() { q.op = "delete"; return builder; },
      eq(col, val) { q.filters.push(["eq", col, val]); return builder; },
      gte(col, val) { q.filters.push(["gte", col, val]); return builder; },
      lt(col, val) { q.filters.push(["lt", col, val]); return builder; },
      order(col, o) { q.orders.push([col, o?.ascending]); return builder; },
      range(from, to) {
        q.range = [from, to];
        if (db.error) return Promise.resolve({ data: null, error: db.error, count: null });
        const end = Math.min(to + 1, from + db.cap);
        return Promise.resolve({ data: db.rows.slice(from, end), error: null, count: q.options?.count === "exact" ? db.rows.length : null });
      },
      single() { return Promise.resolve(db.error ? { data: null, error: db.error } : { data: db.single ?? { id: "exp-1", ...q.values }, error: null }); },
      then(resolve) { return Promise.resolve({ error: db.error }).then(resolve); },
    };
    return builder;
  }
  const bucket = (name) => ({
    upload: vi.fn((path, blob, opts) => { db.storage.push(["upload", name, path, opts]); return Promise.resolve({ error: db.storageError }); }),
    remove: vi.fn((paths) => { db.storage.push(["remove", name, paths]); return Promise.resolve({ error: db.storageError }); }),
    createSignedUrl: vi.fn((path, seconds) => { db.storage.push(["sign", name, path, seconds]); return Promise.resolve({ data: { signedUrl: `https://x.supabase.co/sign/${path}` }, error: null }); }),
  });
  return {
    supabase: {
      from: vi.fn(table),
      storage: { from: vi.fn(bucket) },
      auth: { getUser: vi.fn(() => Promise.resolve({ data: { user: { id: "user-1" } } })) },
    },
  };
});

import {
  EXPENSE_PAGE_SIZE, PHOTO_LINK_SECONDS,
  createExpense, deleteExpense, fetchExpensesForYear, getReceiptPhotoUrl, listExpenses, uploadReceiptPhoto,
} from "../../api/expenses";

beforeEach(() => {
  Object.assign(db, { rows: [], cap: 1000, error: null, calls: [], single: null, storage: [], storageError: null });
});

describe("Expenses", () => {

describe("api/expenses: reading", () => {
  it("reads one calendar year from the expenses table, Jan 1 up to the next Jan 1", async () => {
    db.rows = [{ id: "a" }];
    expect(await fetchExpensesForYear(2026)).toEqual([{ id: "a" }]);
    expect(db.calls[0].table).toBe("expenses");
    expect(db.calls[0].filters).toEqual([["gte", "date", "2026-01-01"], ["lt", "date", "2027-01-01"]]);
    expect(db.calls[0].orders).toEqual([["date", true], ["id", true]]);
  });

  it("keeps paging until every row has arrived, even past a lower row cap", async () => {
    db.rows = Array.from({ length: 2500 }, (_, i) => ({ id: String(i) }));
    db.cap = 400;
    const rows = await listExpenses();
    expect(rows).toHaveLength(2500);
    expect(new Set(rows.map((r) => r.id)).size).toBe(2500);
    expect(db.calls[0].range).toEqual([0, EXPENSE_PAGE_SIZE - 1]);
  });

  it("says plainly when the table isn't there yet (migration 027 not run)", async () => {
    db.error = { code: "PGRST205", message: "Could not find the table 'public.expenses'" };
    await expect(listExpenses()).rejects.toMatchObject({ reason: "not_ready", message: "Expenses aren't set up yet. Try again later." });
  });
});

describe("api/expenses: writing", () => {
  it("saves the row it is given, with no user id (the database fills it in)", async () => {
    await createExpense({ date: "2026-11-03", total: "41.11" });
    expect(db.calls[0].op).toBe("insert");
    expect(db.calls[0].values).toEqual({ date: "2026-11-03", total: "41.11" });
  });

  it("turns a row level security refusal into the Pro message", async () => {
    db.error = { code: "42501", message: "new row violates row-level security policy" };
    await expect(createExpense({ date: "2026-11-03", total: "1.00" })).rejects.toMatchObject({ reason: "pro_required" });
  });

  it("uploads the photo as {user_id}/{expense_id}.jpg, then records that path", async () => {
    db.single = { id: "exp-9", receipt_path: "user-1/exp-9.jpg" };
    const saved = await uploadReceiptPhoto("exp-9", new Blob(["x"], { type: "image/jpeg" }));
    expect(db.storage[0]).toEqual(["upload", "receipts", "user-1/exp-9.jpg", { upsert: true, contentType: "image/jpeg" }]);
    expect(db.calls[0]).toMatchObject({ op: "update", values: { receipt_path: "user-1/exp-9.jpg" }, filters: [["eq", "id", "exp-9"]] });
    expect(saved.receipt_path).toBe("user-1/exp-9.jpg");
  });

  it("deletes the row, then its photo, and reports a photo it couldn't remove", async () => {
    expect(await deleteExpense({ id: "exp-1", receipt_path: "user-1/exp-1.jpg" })).toEqual({ photoLeft: false });
    expect(db.calls[0]).toMatchObject({ op: "delete", filters: [["eq", "id", "exp-1"]] });
    expect(db.storage[0]).toEqual(["remove", "receipts", ["user-1/exp-1.jpg"]]);

    db.storageError = { message: "offline" };
    expect(await deleteExpense({ id: "exp-2", receipt_path: "user-1/exp-2.jpg" })).toEqual({ photoLeft: true });
  });

  it("doesn't touch storage when the expense has no photo", async () => {
    await deleteExpense({ id: "exp-3", receipt_path: null });
    expect(db.storage).toEqual([]);
  });
});

describe("api/expenses: viewing a photo", () => {
  it("asks for a short-lived signed link from the private receipts bucket", async () => {
    const url = await getReceiptPhotoUrl("user-1/exp-1.jpg");
    expect(url).toContain("user-1/exp-1.jpg");
    expect(db.storage[0]).toEqual(["sign", "receipts", "user-1/exp-1.jpg", PHOTO_LINK_SECONDS]);
    expect(PHOTO_LINK_SECONDS).toBeLessThanOrEqual(600);
  });
});

}); // Expenses
