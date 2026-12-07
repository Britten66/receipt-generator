/*
  ══════════════════════════════════════════════════════════════════════════════
  SECURITY TEST: Quote Mode: server-side rules for quotes vs invoices
  File: security/quotes.test.js
  ══════════════════════════════════════════════════════════════════════════════

  WHY THIS MATTERS (threat model):
  ─────────────────────────────────
  A quote is a receipts row with document_type = 'quote' (migration 020). It
  reuses the whole invoice pipeline, so the only things keeping a quote from
  behaving like a bill live in a few lines of the edge functions:

    1. Numbering: the DB trigger trigger_set_receipt_number (migration 020)
       has the final say. Invoices get a plain 6-digit number, quotes get
       "Q-" plus the next number from the SAME series, so a converted quote
       keeps its number (Q-001014 -> 001014) and can't collide with an
       invoice. receipts POST never creates a quote as "paid".

    2. receipts PATCH ?convert=1: the client accepted the quote. The row is
       flipped in place (no new row, so no second free-cap slot), reset to a
       draft dated today, and its "valid until" date is cleared. The update
       is scoped to document_type = 'quote' AND the caller's user_id, so it
       can't be used to touch an invoice or someone else's row.

    3. receipts generic PATCH: a quote can't be marked "paid" by sending
       { status: "paid" } directly; the query adds .neq("document_type",
       "quote"). document_type is deliberately NOT in ALLOWED_FIELDS, so a
       client can't flip an invoice into a quote (to hide it from revenue)
       or a quote into an invoice (skipping the convert rules).

    4. send-invoice: a quote must never show a Pay Now button, and the email
       subject and PDF filename must say Quote, not Invoice.

  These are edge functions (Deno), so we can't import them here. Instead we
  read the source text and assert the load-bearing lines are present. If one
  of these assertions fails, someone changed a rule above: check that the
  change was intentional before updating the test.

  WHAT WE VERIFY:
  ───────────────
  1.  Migration 020 adds document_type NOT NULL DEFAULT 'invoice'
  2.  Migration 020 adds a CHECK constraint limiting it to invoice/quote
  3.  POST validates document_type and defaults to "invoice"
  4.  POST uses a quote-only status set that excludes "paid"
  5.  Migration 020 numbering trigger: Q- for quotes, one series for both
  6.  POST writes document_type into the insert
  7.  Convert PATCH is scoped to the caller's user_id and document_type quote
  8.  Convert PATCH drops the Q- prefix, sets draft, a validated date (client
      local date, else today), due_by null, skips trashed/voided quotes, and
      reports a number clash as 409
  9.  Convert PATCH 404s when the row is not a quote
  10. Generic PATCH blocks status "paid" on quotes via .neq
  11. document_type is NOT in ALLOWED_FIELDS (whitelist cannot flip type)
  12. send-invoice hides Pay Now for quotes
  13. send-invoice subject and filename use the Quote label
  14. Migration 021 pins billing/entitlement profile columns for user tokens
      and removes direct receipts/line_items writes
  ══════════════════════════════════════════════════════════════════════════════
*/

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

describe("Security", () => {

// ── Source files under test (read as text, not executed) ─────────────────────
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const repoFile = (rel) => readFileSync(resolve(REPO_ROOT, rel), "utf8");

const RECEIPTS_FN    = repoFile("supabase/functions/receipts/index.ts");
const SEND_INVOICE   = repoFile("supabase/functions/send-invoice/index.ts");
const MIGRATION_020  = repoFile("supabase/migrations/020_quotes.sql");
const MIGRATION_021  = repoFile("supabase/migrations/021_lock_down_direct_writes.sql");

// Slices the convert handler out of the receipts function so assertions about
// it can't accidentally match code in another handler.
function convertHandler() {
  const start = RECEIPTS_FN.indexOf('url.searchParams.get("convert") === "1"');
  const end   = RECEIPTS_FN.indexOf("// PATCH: update fields", start);
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  return RECEIPTS_FN.slice(start, end);
}

// Mirrors set_receipt_number() in migration 020: next number across both
// formats, Q- prefix for quotes.
function nextReceiptNumber(existing, isQuote) {
  const nums = existing
    .filter((n) => /^(Q-)?[0-9]{6}$/.test(n))
    .map((n) => parseInt(n.replace(/^Q-/, ""), 10));
  const next = (nums.length ? Math.max(...nums) : 1000) + 1;
  return `${isQuote ? "Q-" : ""}${String(next).padStart(6, "0")}`;
}

// Mirrors the convert handler's number rewrite.
function convertNumber(n) {
  return String(n ?? "").replace(/^Q-/, "");
}
// ─────────────────────────────────────────────────────────────────────────────

describe("Quotes: migration 020 schema", () => {
  it("adds document_type as NOT NULL with default 'invoice' so existing rows stay invoices", () => {
    expect(MIGRATION_020).toMatch(/ADD COLUMN IF NOT EXISTS document_type TEXT NOT NULL DEFAULT 'invoice'/);
  });

  it("restricts document_type to 'invoice' or 'quote' with a CHECK constraint", () => {
    expect(MIGRATION_020).toMatch(/CHECK \(document_type IN \('invoice', 'quote'\)\)/);
  });

  it("guards the constraint so the migration can be re-run safely", () => {
    expect(MIGRATION_020).toMatch(/IF NOT EXISTS \(\s*SELECT 1 FROM pg_constraint WHERE conname = 'receipts_document_type_check'/);
  });
});

describe("Quotes: creating a quote (receipts POST)", () => {
  it("only accepts invoice or quote as document_type", () => {
    expect(RECEIPTS_FN).toContain('const VALID_DOCUMENT_TYPES = new Set(["invoice", "quote"]);');
  });

  it("defaults an unknown or missing document_type to invoice", () => {
    expect(RECEIPTS_FN).toContain(
      'const document_type = VALID_DOCUMENT_TYPES.has(body.document_type) ? body.document_type : "invoice";'
    );
  });

  it("uses a quote status set that has no 'paid'", () => {
    expect(RECEIPTS_FN).toContain('const VALID_QUOTE_STATUSES = new Set(["draft", "sent", "voided"]);');
    const line = RECEIPTS_FN.match(/const VALID_QUOTE_STATUSES = new Set\(\[([^\]]*)\]\)/);
    expect(line[1]).not.toContain("paid");
  });

  it("validates a quote's status against the quote set, falling back to draft", () => {
    expect(RECEIPTS_FN).toMatch(
      /\(isQuote \? VALID_QUOTE_STATUSES : VALID_STATUSES\)\.has\(body\.status\) \? body\.status : "draft"/
    );
  });

  it("numbering trigger prefixes quotes with Q- and counts both formats in one series", () => {
    expect(MIGRATION_020).toContain("CASE WHEN NEW.document_type = 'quote' THEN 'Q-' ELSE '' END");
    expect(MIGRATION_020).toContain("receipt_number ~ '^(Q-)?[0-9]{6}$'");
    expect(MIGRATION_020).toContain("regexp_replace(receipt_number, '^Q-', '')");
    expect(MIGRATION_020).toMatch(/CREATE TRIGGER trigger_set_receipt_number\s+BEFORE INSERT ON public\.receipts/);
  });

  it("never hands an invoice a number a quote already holds", () => {
    const existing = ["001012", "Q-001013"];
    const invoiceNum = nextReceiptNumber(existing, false);
    expect(invoiceNum).toBe("001014");
    // Converting Q-001013 later must not clash with the invoice just created
    expect(convertNumber("Q-001013")).not.toBe(invoiceNum);
    expect(nextReceiptNumber(["001012"], true)).toBe("Q-001013");
    expect(nextReceiptNumber([], false)).toBe("001001");
  });

  it("writes document_type into the inserted row", () => {
    const insert = RECEIPTS_FN.slice(RECEIPTS_FN.indexOf('from("receipts").insert({'));
    expect(insert.slice(0, 300)).toContain("document_type,");
  });
});

describe("Quotes: converting a quote to an invoice (PATCH ?convert=1)", () => {
  it("only matches the caller's own rows that are still quotes", () => {
    const handler = convertHandler();
    // Both the lookup and the update must carry all three filters
    const scoped = handler.match(/\.eq\("id", queryId\)\.eq\("user_id", user\.id\)\.eq\("document_type", "quote"\)/g);
    expect(scoped).toHaveLength(2);
  });

  it("returns 404 when the row is not a quote", () => {
    const handler = convertHandler();
    expect(handler).toContain('if (!quote) return new Response(JSON.stringify({ error: "Quote not found" }), { status: 404');
  });

  it("flips document_type to invoice and drops the Q- prefix", () => {
    const handler = convertHandler();
    expect(handler).toMatch(/document_type:\s+"invoice"/);
    expect(handler).toContain('.replace(/^Q-/, "")');
  });

  it("reports a receipt number clash as 409 instead of a misleading 404", () => {
    const handler = convertHandler();
    expect(handler).toContain('error?.code === "23505"');
    expect(handler).toContain("status: 409");
  });

  it("resets the converted invoice to a draft with no due date", () => {
    const handler = convertHandler();
    expect(handler).toMatch(/status:\s+"draft"/);
    expect(handler).toMatch(/due_by:\s+null/);
  });

  it("dates the invoice from a strictly validated YYYY-MM-DD, falling back to today", () => {
    const handler = convertHandler();
    expect(handler).toContain(String.raw`/^\d{4}-\d{2}-\d{2}$/.test(convertBody.date)`);
    expect(handler).toContain(': new Date().toISOString().split("T")[0];');
    expect(handler).toMatch(/date:\s+convertDate/);
  });

  it("refuses to convert a trashed or voided quote, in both the lookup and the update", () => {
    const handler = convertHandler();
    expect(handler.match(/\.is\("deleted_at", null\)\.neq\("status", "voided"\)/g)).toHaveLength(2);
  });

  it("does not insert a new row (conversion must not cost a free-cap slot)", () => {
    const handler = convertHandler();
    expect(handler).not.toContain(".insert(");
    expect(handler).not.toContain("increment_invoice_seq");
  });

  it("is handled before the generic PATCH so it can't fall through to the whitelist path", () => {
    expect(RECEIPTS_FN.indexOf('get("convert") === "1"')).toBeLessThan(RECEIPTS_FN.indexOf("// PATCH: update fields"));
  });

  it("only rewrites a leading Q- prefix", () => {
    expect(convertNumber("Q-001014")).toBe("001014");
    expect(convertNumber("001014")).toBe("001014");
    expect(convertNumber("XQ-001")).toBe("XQ-001");
    expect(convertNumber(null)).toBe("");
  });
});

describe("Quotes: editing a quote (generic PATCH)", () => {
  it("adds .neq document_type quote when the update sets status paid", () => {
    expect(RECEIPTS_FN).toContain(
      'if (updates.status === "paid") updateQuery = updateQuery.neq("document_type", "quote");'
    );
  });

  it("keeps the ownership filter on the update query", () => {
    expect(RECEIPTS_FN).toContain(
      'let updateQuery = supabase.from("receipts").update(updates).eq("id", id).eq("user_id", user.id);'
    );
  });

  it("does not allow document_type through ALLOWED_FIELDS", () => {
    const line = RECEIPTS_FN.match(/const ALLOWED_FIELDS\s*=\s*\[([^\]]*)\]/);
    expect(line).not.toBeNull();
    expect(line[1]).not.toContain("document_type");
  });

  it("does not allow receipt_number through ALLOWED_FIELDS either", () => {
    const line = RECEIPTS_FN.match(/const ALLOWED_FIELDS\s*=\s*\[([^\]]*)\]/);
    expect(line[1]).not.toContain("receipt_number");
  });
});

describe("Quotes: emailing a quote (send-invoice)", () => {
  it("detects a quote from the server-side receipt row, not the request body", () => {
    expect(SEND_INVOICE).toContain('const isQuote = receipt.document_type === "quote";');
  });

  it("never builds a Pay Now link for a quote", () => {
    expect(SEND_INVOICE).toMatch(/const safePaymentUrl = \(!isQuote && payment_url && /);
  });

  it("labels the subject Quote for quotes", () => {
    expect(SEND_INVOICE).toContain('const docLabel = isQuote ? "Quote" : "Invoice";');
    expect(SEND_INVOICE).toContain('`${docLabel} #${headerSafe(receipt_number)} from');
    expect(SEND_INVOICE).toContain('`Friendly reminder: ${docLabel} #${headerSafe(receipt_number)} from');
  });

  it("names the PDF attachment quote-... for quotes", () => {
    expect(SEND_INVOICE).toContain("filename: `${docLabel.toLowerCase()}-${safe.receipt_number}.pdf`");
  });

  it("tells the recipient a quote is not a request for payment", () => {
    expect(SEND_INVOICE).toContain("This is a quote, not a request for payment.");
  });
});

describe("Lockdown: migration 021 blocks direct REST writes", () => {
  it("pins tier, Stripe IDs, grants and the cap exemption for signed-in user tokens", () => {
    for (const col of ["tier", "stripe_customer_id", "stripe_subscription_id", "legacy_unlimited_invoices", "pro_grant_until", "referral_claimed", "invoice_seq"]) {
      expect(MIGRATION_021).toContain(`'${col}'`);
    }
    expect(MIGRATION_021).toContain("IF current_user NOT IN ('authenticated', 'anon') THEN");
    expect(MIGRATION_021).toMatch(/BEFORE INSERT OR UPDATE ON public\.profiles/);
  });

  it("forces a user-token profile insert to start as a free account", () => {
    expect(MIGRATION_021).toContain("'tier', 'free'");
    expect(MIGRATION_021).toContain("'legacy_unlimited_invoices', false");
  });

  it("removes direct insert, update and delete on receipts and line_items", () => {
    expect(MIGRATION_021).toContain("REVOKE INSERT, UPDATE, DELETE ON public.receipts   FROM anon, authenticated;");
    expect(MIGRATION_021).toContain("REVOKE INSERT, UPDATE, DELETE ON public.line_items FROM anon, authenticated;");
  });

  it("leaves reads alone (the CSV export reads line_items with the user token)", () => {
    expect(MIGRATION_021).not.toMatch(/REVOKE[^;]*SELECT/);
  });
});

}); // Security
