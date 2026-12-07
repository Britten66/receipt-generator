import { describe, it, expect, vi, beforeEach } from "vitest";

/*
  Tests for src/api/reports.js: the paged read behind the GST/HST summary.

  Why: Supabase caps each response at the project's "max rows" (1000 by
  default). A tax report that stopped at the first page would quietly leave
  out invoices once a user has more than that, and the totals would be short.

  Strategy: mock the Supabase client with a fake query builder that serves
  rows from an in-memory table, honours .range(), and can cap each response
  like a real project would. Then check that every row comes back.
*/

const db = vi.hoisted(() => ({ rows: [], cap: 1000, sendCount: true, error: null, queries: [] }));

vi.mock("../../lib/supabase", () => {
  function query() {
    const q = { filters: [], orders: [] };
    const builder = {
      select(columns, options) { q.columns = columns; q.options = options; return builder; },
      is(col, val) { q.filters.push(["is", col, val]); return builder; },
      gte(col, val) { q.filters.push(["gte", col, val]); return builder; },
      lt(col, val) { q.filters.push(["lt", col, val]); return builder; },
      order(col, opts) { q.orders.push([col, opts?.ascending]); return builder; },
      range(from, to) {
        q.range = [from, to];
        db.queries.push(q);
        if (db.error) return Promise.resolve({ data: null, error: { message: db.error }, count: null });
        const end = Math.min(to + 1, from + db.cap);
        return Promise.resolve({
          data: db.rows.slice(from, end),
          error: null,
          count: db.sendCount && q.options?.count === "exact" ? db.rows.length : null,
        });
      },
    };
    return builder;
  }
  return { supabase: { from: vi.fn((table) => { db.table = table; return query(); }) } };
});

const { fetchInvoicesForYear, REPORT_PAGE_SIZE } = await import("../../api/reports.js");

function seed(n) {
  db.rows = Array.from({ length: n }, (_, i) => ({ id: `r${i}`, date: "2026-05-01" }));
}

beforeEach(() => {
  Object.assign(db, { rows: [], cap: 1000, sendCount: true, error: null, queries: [] });
});

describe("API", () => {

describe("fetchInvoicesForYear: paging", () => {
  it("returns every row of a 2,500 invoice year, not just the first page", async () => {
    seed(2500);
    const rows = await fetchInvoicesForYear(2026);
    expect(rows).toHaveLength(2500);
    expect(new Set(rows.map((r) => r.id)).size).toBe(2500);
    expect(db.queries.map((q) => q.range)).toEqual([[0, 999], [1000, 1999], [2000, 2999]]);
  });

  it("asks for the total only on the first request", async () => {
    seed(1500);
    await fetchInvoicesForYear(2026);
    expect(db.queries.map((q) => q.options?.count)).toEqual(["exact", undefined]);
  });

  it("makes one request when the first page holds everything", async () => {
    seed(40);
    expect(await fetchInvoicesForYear(2026)).toHaveLength(40);
    expect(db.queries).toHaveLength(1);
  });

  it("still gets every row when the server caps pages below the page size", async () => {
    db.cap = 400;
    seed(2500);
    const rows = await fetchInvoicesForYear(2026);
    expect(rows).toHaveLength(2500);
    // Each request starts after the rows actually received, so none are skipped.
    expect(db.queries.map((q) => q.range[0])).toEqual([0, 400, 800, 1200, 1600, 2000, 2400]);
  });

  it("keeps going until an empty page when no total comes back", async () => {
    db.sendCount = false;
    seed(REPORT_PAGE_SIZE + 5);
    expect(await fetchInvoicesForYear(2026)).toHaveLength(REPORT_PAGE_SIZE + 5);
    expect(db.queries).toHaveLength(3);
  });

  it("throws when Supabase returns an error, so the report never shows partial totals", async () => {
    db.error = "permission denied";
    await expect(fetchInvoicesForYear(2026)).rejects.toThrow("permission denied");
  });
});

describe("fetchInvoicesForYear: query", () => {
  it("asks the database for the year's non-deleted receipts in a fixed order", async () => {
    seed(1);
    await fetchInvoicesForYear(2026);
    const [q] = db.queries;
    expect(db.table).toBe("receipts");
    expect(q.filters).toEqual([
      ["is", "deleted_at", null],
      ["gte", "date", "2026-01-01"],
      ["lt", "date", "2027-01-01"],
    ]);
    // A stable order is what makes offset paging safe.
    expect(q.orders).toEqual([["date", true], ["id", true]]);
  });

  it("reads only the columns the summary needs, no client names or notes", async () => {
    seed(1);
    await fetchInvoicesForYear(2026);
    const columns = db.queries[0].columns.split(",").map((c) => c.trim());
    expect(columns).toEqual(["id", "document_type", "status", "date", "currency", "subtotal", "tax", "total", "deleted_at"]);
  });
});

}); // API
