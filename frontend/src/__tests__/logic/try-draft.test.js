/*
  /try: an invoice made without an account is kept in this browser for a
  day, so it opens in the app after sign-up (features/try/tryDraft.js).
*/
import { describe, it, expect, beforeEach } from "vitest";
import {
  TRY_DRAFT_KEY, clearTryDraft, isTryPage, localToday, num, readTryDraft, saveTryDraft, tryTotals,
} from "../../features/try/tryDraft";

const DAY = 24 * 60 * 60 * 1000;
beforeEach(() => localStorage.clear());

describe("Invoices", () => {
describe("Try without an account: the saved draft", () => {
  it("is read back within a day", () => {
    const now = Date.now();
    saveTryDraft({ customer_name: "Sample Client Co." }, now);
    expect(readTryDraft(now + DAY - 1000)).toEqual({ customer_name: "Sample Client Co." });
  });

  it("is dropped after a day, and removed", () => {
    const now = Date.now();
    saveTryDraft({ customer_name: "Sample Client Co." }, now);
    expect(readTryDraft(now + DAY)).toBeNull();
    expect(localStorage.getItem(TRY_DRAFT_KEY)).toBeNull();
  });

  it("ignores junk and can be cleared", () => {
    localStorage.setItem(TRY_DRAFT_KEY, "{not json");
    expect(readTryDraft()).toBeNull();
    localStorage.setItem(TRY_DRAFT_KEY, JSON.stringify({ draft: "text", at: Date.now() }));
    expect(readTryDraft()).toBeNull();
    saveTryDraft({ a: 1 });
    clearTryDraft();
    expect(localStorage.getItem(TRY_DRAFT_KEY)).toBeNull();
  });

  it("knows the /try page", () => {
    expect(isTryPage("/try")).toBe(true);
    expect(isTryPage("/try/")).toBe(true);
    expect(isTryPage("/")).toBe(false);
    expect(isTryPage("/tryhard")).toBe(false);
  });
});

describe("Try without an account: totals", () => {
  it("adds lines and tax in whole cents", () => {
    const t = tryTotals([{ quantity: "6", unit_price: "85" }, { quantity: "1", unit_price: "240" }], "15");
    expect(t).toEqual({ lines: [51000, 24000], subtotal: 75000, tax: 11250, total: 86250 });
  });

  it("rounds each line and the tax to the cent", () => {
    const t = tryTotals([{ quantity: "3", unit_price: "0.333" }], "13");
    expect(t.lines).toEqual([100]);
    expect(t.tax).toBe(13);
  });

  it("treats blanks, commas and negatives sensibly", () => {
    expect(num("1,250.50")).toBe(1250.5);
    expect(num("")).toBe(0);
    expect(num("abc")).toBe(0);
    expect(tryTotals([{ quantity: "", unit_price: "" }], "-5")).toEqual({ lines: [0], subtotal: 0, tax: 0, total: 0 });
  });

  it("uses the local date, not the UTC one", () => {
    // 9 pm on Dec 10 in the local zone is Dec 10, whatever UTC says.
    expect(localToday(new Date(2026, 11, 10, 21, 0))).toBe("2026-12-10");
  });
});
});
