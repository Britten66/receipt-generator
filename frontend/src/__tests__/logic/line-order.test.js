/*
  Line items keep the order the person put them in.

  Lines can be moved up and down in the invoice form (useRowReorder.js). The
  order has to survive saving: each line is saved with its position
  (migration 032) and read back sorted by it, in the app, the PDF, the email
  and the CSV export.
*/

import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { inLineOrder, withPositions, insertLines } from "../../../../supabase/functions/_shared/lineOrder.ts";
import { moveItem } from "../../features/invoices/useRowReorder";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const read = (p) => readFileSync(resolve(ROOT, p), "utf8");

describe("moveItem", () => {
  const list = ["a", "b", "c", "d"];
  it("moves an entry down", () => expect(moveItem(list, 0, 2)).toEqual(["b", "c", "a", "d"]));
  it("moves an entry up", () => expect(moveItem(list, 3, 1)).toEqual(["a", "d", "b", "c"]));
  it("leaves the list alone for no move or a place out of range", () => {
    expect(moveItem(list, 1, 1)).toBe(list);
    expect(moveItem(list, 0, 9)).toBe(list);
    expect(moveItem(list, -1, 0)).toBe(list);
  });
  it("never changes the list it was given", () => {
    const copy = [...list];
    moveItem(list, 0, 3);
    expect(list).toEqual(copy);
  });
});

describe("lineOrder: saving and reading the order", () => {
  it("numbers lines from 0 in the order given", () => {
    expect(withPositions([{ d: "x" }, { d: "y" }])).toEqual([{ d: "x", position: 0 }, { d: "y", position: 1 }]);
  });

  it("reads lines back by position", () => {
    const rows = [{ d: "c", position: 2 }, { d: "a", position: 0 }, { d: "b", position: 1 }];
    expect(inLineOrder(rows).map((r) => r.d)).toEqual(["a", "b", "c"]);
  });

  it("keeps the database order for lines saved before positions existed", () => {
    const rows = [{ d: "first" }, { d: "second" }, { d: "third", position: 0 }];
    expect(inLineOrder(rows).map((r) => r.d)).toEqual(["first", "second", "third"]);
  });

  it("copes with no lines", () => {
    expect(inLineOrder(null)).toEqual([]);
    expect(inLineOrder(undefined)).toEqual([]);
  });

  it("saves with positions when the column exists", async () => {
    const insert = vi.fn().mockResolvedValue({ error: null });
    const result = await insertLines({ from: () => ({ insert }) }, [{ d: "x", position: 0 }]);
    expect(insert).toHaveBeenCalledTimes(1);
    expect(insert.mock.calls[0][0]).toEqual([{ d: "x", position: 0 }]);
    expect(result.error).toBeNull();
  });

  it("still saves the lines if migration 032 has not been run yet", async () => {
    const insert = vi.fn()
      .mockResolvedValueOnce({ error: { message: 'column "position" of relation "line_items" does not exist' } })
      .mockResolvedValueOnce({ error: null });
    const result = await insertLines({ from: () => ({ insert }) }, [{ d: "x", position: 0 }, { d: "y", position: 1 }]);
    expect(insert).toHaveBeenCalledTimes(2);
    expect(insert.mock.calls[1][0]).toEqual([{ d: "x" }, { d: "y" }]);
    expect(result.error).toBeNull();
  });

  it("does not retry other errors", async () => {
    const insert = vi.fn().mockResolvedValue({ error: { message: "permission denied" } });
    const result = await insertLines({ from: () => ({ insert }) }, [{ d: "x", position: 0 }]);
    expect(insert).toHaveBeenCalledTimes(1);
    expect(result.error.message).toBe("permission denied");
  });
});

describe("every place that saves or reads lines keeps the order", () => {
  const receipts = read("supabase/functions/receipts/index.ts");
  const sendInvoice = read("supabase/functions/send-invoice/index.ts");
  const csv = read("frontend/src/services/csvExport.js");

  it("the receipts function saves new and edited invoices with positions", () => {
    expect(receipts.match(/await insertLines\(supabase, withPositions\(items\)\)/g)).toHaveLength(2);
    expect(receipts).not.toMatch(/from\("line_items"\)\.insert\(/);
  });

  it("the receipts function returns an invoice's lines in order", () => {
    expect(receipts).toMatch(/line_items: inLineOrder\(items\)/);
  });

  it("the email lists the lines in order", () => {
    expect(sendInvoice).toMatch(/const line_items = inLineOrder\(dbLineItems\)/);
  });

  it("the CSV export lists the lines in order", () => {
    expect(csv).toMatch(/\.sort\(\(a, b\) => \(a\.position \?\? 0\) - \(b\.position \?\? 0\)\)/);
  });
});

describe("migration 032", () => {
  const sql = read("supabase/migrations/032_line_item_position.sql");

  it("adds position safely, so it can run more than once", () => {
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS position integer NOT NULL DEFAULT 0/);
    expect(sql).toMatch(/CREATE INDEX IF NOT EXISTS line_items_receipt_position_idx/);
  });

  it("numbers existing lines in today's order, per invoice", () => {
    expect(sql).toMatch(/row_number\(\) OVER \(PARTITION BY receipt_id ORDER BY position, created_at, ctid\) - 1/);
  });

  it("says to run it by hand, not with db push", () => {
    expect(sql).toMatch(/npx supabase db query --remote --file supabase\/migrations\/032_line_item_position\.sql/);
  });
});
