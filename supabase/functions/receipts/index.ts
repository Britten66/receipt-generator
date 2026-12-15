import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { getCorsHeaders } from "../_shared/cors.ts";
import { captureWithConsent } from "../_shared/posthog.ts";
import { isSubjectToFreeLimit, startOfCurrentMonthISO } from "../_shared/freeLimit.ts";
import { receiptTotals } from "../_shared/receiptTotals.ts";
import { inLineOrder, insertLines, withPositions } from "../_shared/lineOrder.ts";

const ALLOWED_FIELDS  = ["vendor_name", "customer_name", "status", "date", "subtotal", "tax", "total", "notes", "currency", "logo_url", "logo_corner", "reminder_at", "due_by", "unit_label", "billing_period"];
const VALID_STATUSES  = new Set(["draft", "sent", "paid", "voided"]);
// A quote is never "paid": the client accepts it, and it becomes an invoice.
const VALID_QUOTE_STATUSES = new Set(["draft", "sent", "voided"]);
const VALID_DOCUMENT_TYPES = new Set(["invoice", "quote"]);
const VALID_CORNERS   = new Set(["top-left", "top-right", "bottom-left", "bottom-right"]);
const VALID_UNIT_LABELS = new Set(["Qty", "Hrs", "Days"]);
const VALID_CURRENCIES = new Set(["CAD", "USD", "EUR", "GBP", "AUD", "NZD", "CHF", "JPY", "MXN", "SGD", "HKD", "INR"]);
const MAX_BODY_BYTES  = 64 * 1024; // 64 KB
const MAX_LINE_ITEMS  = 100;
// Per calendar month, resets on the 1st. Mirrored client-side in
// frontend/src/lib/constants.js (FREE_INVOICE_LIMIT) - keep in sync.
const FREE_INVOICE_LIMIT = 3;

// Trims and caps a string field. Returns null if the value is not a string.
function str(val: unknown, maxLen: number): string | null {
  if (typeof val !== "string") return null;
  return val.trim().slice(0, maxLen) || null;
}

// Clamps a numeric field to a safe range (no negative totals, no absurd values).
function num(val: unknown): number {
  const n = parseFloat(String(val ?? 0));
  return isNaN(n) ? 0 : Math.min(Math.max(n, 0), 999_999_999);
}

Deno.serve(async (req) => {
  const origin = req.headers.get("Origin");
  const corsHeaders = getCorsHeaders(origin);

  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  const contentLength = parseInt(req.headers.get("content-length") ?? "0", 10);
  if (contentLength > MAX_BODY_BYTES) {
    return new Response(JSON.stringify({ error: "Payload too large" }), { status: 413, headers: corsHeaders });
  }

  // Auth client: anon key + user JWT so auth.getUser() works correctly
  const authClient = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_ANON_KEY")!,
    { global: { headers: { Authorization: req.headers.get("Authorization")! } } }
  );

  const { data: { user }, error: authError } = await authClient.auth.getUser();
  if (authError || !user) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: corsHeaders });
  }

  // DB client: service role key bypasses RLS; ownership enforced by explicit .eq("user_id", user.id) on every query
  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
  );

  const url = new URL(req.url);
  const queryId = url.searchParams.get("id");

  // GET: list all or fetch one by id
  if (req.method === "GET") {
    if (queryId) {
      const { data: receipt, error } = await supabase
        .from("receipts").select("*").eq("id", queryId).eq("user_id", user.id).single();
      if (error || !receipt) return new Response(JSON.stringify({ error: "Not found" }), { status: 404, headers: corsHeaders });

      const { data: items } = await supabase.from("line_items").select("*").eq("receipt_id", queryId);
      // In the order the person put the lines in (migration 032)
      return new Response(JSON.stringify({ ...receipt, line_items: inLineOrder(items) }), { headers: corsHeaders });
    }

    // ?trash=1 returns soft-deleted invoices; default returns active ones
    const trashView = url.searchParams.get("trash") === "1";
    let listQuery = supabase.from("receipts").select("*").eq("user_id", user.id);
    if (trashView) {
      listQuery = listQuery.not("deleted_at", "is", null).order("deleted_at", { ascending: false });
    } else {
      listQuery = listQuery.is("deleted_at", null).order("created_at", { ascending: false });
    }
    const { data, error } = await listQuery;
    if (error) return new Response(JSON.stringify({ error: error.message }), { status: 500, headers: corsHeaders });
    return new Response(JSON.stringify(data), { headers: corsHeaders });
  }

  // POST: create receipt + line items
  if (req.method === "POST") {
    // Free tier: monthly cap, resets on the 1st of each month - deleting an
    // invoice must not free up a slot within the same month, or a free user
    // could delete-and-recreate forever and never actually be capped. Client
    // already blocks this in the UI, but that check is racy across tabs and
    // skippable by calling this endpoint directly.
    // Fail open on error (e.g. migration 018 hasn't run yet and the column doesn't
    // exist): the DB trigger from that same migration is the real backstop, so a
    // missing/errored read here must never fall through to "treat everyone as free
    // tier" - that would block paying Pro users from creating invoices too.
    const { data: limitProfile, error: limitProfileError } = await supabase
      .from("profiles").select("tier, legacy_unlimited_invoices, pro_grant_until").eq("user_id", user.id).single();
    if (limitProfileError) console.error("receipts: limit profile lookup failed", limitProfileError.message);
    if (!limitProfileError && isSubjectToFreeLimit(limitProfile)) {
      const { count } = await supabase.from("receipts").select("*", { count: "exact", head: true })
        .eq("user_id", user.id).gte("created_at", startOfCurrentMonthISO());
      if ((count ?? 0) >= FREE_INVOICE_LIMIT) {
        return new Response(JSON.stringify({
          error: "Free plan is limited to 3 invoices per month. Upgrade to Pro for unlimited invoices.",
          code: "FREE_LIMIT_REACHED",
        }), { status: 403, headers: corsHeaders });
      }
    }

    const body = await req.json();
    const vendor_name   = str(body.vendor_name,   200);
    const customer_name = str(body.customer_name, 200);
    const notes         = str(body.notes,         2000);
    const document_type = VALID_DOCUMENT_TYPES.has(body.document_type) ? body.document_type : "invoice";
    const isQuote       = document_type === "quote";
    const status        = (isQuote ? VALID_QUOTE_STATUSES : VALID_STATUSES).has(body.status) ? body.status : "draft";
    const currency      = VALID_CURRENCIES.has(body.currency) ? body.currency : "CAD";
    const logo_corner   = VALID_CORNERS.has(body.logo_corner) ? body.logo_corner : null;
    const logo_url      = str(body.logo_url, 500);
    const date          = typeof body.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.date) ? body.date : new Date().toISOString().split("T")[0];
    const due_by        = typeof body.due_by === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.due_by) ? body.due_by : null;
    const unit_label    = VALID_UNIT_LABELS.has(body.unit_label) ? body.unit_label : "Qty";
    const billing_period = str(body.billing_period, 100);

    if (!vendor_name || !customer_name) {
      return new Response(JSON.stringify({ error: "Vendor name and customer name are required" }), { status: 400, headers: corsHeaders });
    }

    const raw_items = Array.isArray(body.line_items) ? body.line_items.slice(0, MAX_LINE_ITEMS) : [];
    // Missing totals are worked out from the lines, so a draft never shows $0.00.
    const { subtotal, tax, total } = receiptTotals(body, raw_items);

    // Per-user atomic invoice sequence: each user's invoices count independently.
    // Floor of 1000 means first invoice = INV-001001, never revealing account age.
    // Note: the BEFORE INSERT trigger trigger_set_receipt_number (020_quotes.sql)
    // overrides this with the final number (6 digits, "Q-" prefix for quotes).
    const { data: seqData } = await supabase.rpc("increment_invoice_seq", { uid: user.id });
    const receipt_number = `${isQuote ? "Q" : "INV"}-${String((seqData ?? 1) + 1000).padStart(6, "0")}`;

    const { data: receipt, error } = await supabase.from("receipts").insert({
      vendor_name, customer_name,
      receipt_number,
      document_type,
      status,
      date,
      due_by,
      unit_label,
      billing_period,
      subtotal,
      tax,
      total,
      notes,
      currency,
      logo_url,
      logo_corner,
      user_id: user.id,
    }).select().single();

    if (error) {
      // Belt-and-suspenders: the app-level check above should catch this first, but
      // if the DB trigger (018_free_invoice_limit.sql) fires instead - e.g. a race
      // between concurrent requests - surface the same friendly, machine-readable error.
      if (error.message.includes("FREE_LIMIT_REACHED")) {
        return new Response(JSON.stringify({
          error: "Free plan is limited to 3 invoices per month. Upgrade to Pro for unlimited invoices.",
          code: "FREE_LIMIT_REACHED",
        }), { status: 403, headers: corsHeaders });
      }
      return new Response(JSON.stringify({ error: error.message }), { status: 500, headers: corsHeaders });
    }

    if (raw_items.length) {
      const items = raw_items.map((li: { description: string; quantity: number; unit_price: number; total: number }) => ({
        receipt_id:  receipt.id,
        description: str(li.description, 500) ?? "",
        quantity:    num(li.quantity),
        unit_price:  num(li.unit_price),
        total:       num(li.total),
      }));
      await insertLines(supabase, withPositions(items));
    }

    await captureWithConsent(supabase, user.id, {
      event: "invoice created",
      // Numbers and enums only. The total is kept as a plain number for
      // revenue-style charts; the invoice number, client name and line item
      // text never go to analytics.
      properties: {
        invoice_id: receipt.id,
        document_type: receipt.document_type,
        status: receipt.status,
        currency: receipt.currency,
        total: receipt.total,
        line_item_count: raw_items.length,
      },
    });

    return new Response(JSON.stringify(receipt), { status: 201, headers: corsHeaders });
  }

  // PATCH ?restore=1: move invoice out of trash
  // No free-tier cap check needed here: the cap counts every row created this
  // month regardless of deleted_at (see the POST handler above and
  // 018_free_invoice_limit.sql), and restoring doesn't create a new row - the
  // invoice was already counted against its month when it was first created.
  if (req.method === "PATCH" && queryId && url.searchParams.get("restore") === "1") {
    const { error } = await supabase.from("receipts")
      .update({ deleted_at: null })
      .eq("id", queryId).eq("user_id", user.id);
    if (error) return new Response(JSON.stringify({ error: "Not found" }), { status: 404, headers: corsHeaders });
    return new Response(JSON.stringify({ message: "Restored" }), { headers: corsHeaders });
  }

  // PATCH ?convert=1: client accepted a quote, turn it into an invoice in place.
  // Same row, so no free-cap check (see 020_quotes.sql). The .eq on
  // document_type makes this a no-op 404 for anything that isn't a quote.
  if (req.method === "PATCH" && queryId && url.searchParams.get("convert") === "1") {
    const { data: quote } = await supabase.from("receipts").select("receipt_number")
      .eq("id", queryId).eq("user_id", user.id).eq("document_type", "quote")
      .is("deleted_at", null).neq("status", "voided").single();
    if (!quote) return new Response(JSON.stringify({ error: "Quote not found" }), { status: 404, headers: corsHeaders });

    // Client sends its local date: a UTC date would stamp evening conversions in
    // North America with tomorrow's date.
    const convertBody = await req.json().catch(() => ({}));
    const convertDate = typeof convertBody?.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(convertBody.date)
      ? convertBody.date
      : new Date().toISOString().split("T")[0];

    const { data, error } = await supabase.from("receipts").update({
      document_type:  "invoice",
      // The DB numbering trigger (020_quotes.sql) gives quotes "Q-" + the same
      // 6-digit series invoices use, so dropping the prefix yields the invoice
      // number.
      receipt_number: String(quote.receipt_number ?? "").replace(/^Q-/, ""),
      status:         "draft",
      date:           convertDate,
      due_by:         null,
    }).eq("id", queryId).eq("user_id", user.id).eq("document_type", "quote")
      .is("deleted_at", null).neq("status", "voided").select().single();
    if (error?.code === "23505") {
      return new Response(JSON.stringify({ error: "An invoice with this number already exists." }), { status: 409, headers: corsHeaders });
    }
    if (error || !data) return new Response(JSON.stringify({ error: "Quote not found" }), { status: 404, headers: corsHeaders });

    await captureWithConsent(supabase, user.id, {
      event: "quote converted",
      properties: { invoice_id: queryId, total: data.total },
    });

    return new Response(JSON.stringify(data), { headers: corsHeaders });
  }

  // PATCH: update fields (whitelist enforced) + replace line items
  if (req.method === "PATCH" && queryId) {
    const body = await req.json();
    const id = queryId;

    const updates: Record<string, unknown> = {};
    for (const key of ALLOWED_FIELDS) {
      if (!(key in body)) continue;
      // Sanitize each field type appropriately
      if (key === "vendor_name" || key === "customer_name") updates[key] = str(body[key], 200);
      else if (key === "notes")          updates[key] = str(body[key], 2000);
      else if (key === "billing_period") updates[key] = str(body[key], 100);
      else if (key === "logo_url")       updates[key] = str(body[key], 500);
      else if (key === "status")      updates[key] = VALID_STATUSES.has(body[key])    ? body[key] : undefined;
      else if (key === "currency")    updates[key] = VALID_CURRENCIES.has(body[key])  ? body[key] : undefined;
      else if (key === "logo_corner") updates[key] = VALID_CORNERS.has(body[key])     ? body[key] : null;
      else if (key === "date")        updates[key] = /^\d{4}-\d{2}-\d{2}$/.test(body[key] ?? "") ? body[key] : undefined;
      else if (key === "due_by") {
        if (body[key] === null || body[key] === "") updates[key] = null;
        else if (typeof body[key] === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body[key])) updates[key] = body[key];
        else updates[key] = undefined;
      }
      else if (key === "reminder_at") {
        // null clears the reminder; otherwise must parse to a valid future-tolerant timestamp
        if (body[key] === null) updates[key] = null;
        else if (typeof body[key] === "string" && !isNaN(Date.parse(body[key]))) updates[key] = body[key];
        else updates[key] = undefined;
      }
      else if (key === "unit_label") updates[key] = VALID_UNIT_LABELS.has(body[key]) ? body[key] : undefined;
      else if (["subtotal","tax","total"].includes(key)) updates[key] = num(body[key]);
      else updates[key] = body[key];
      // Drop undefined values (invalid enum entries above)
      if (updates[key] === undefined) delete updates[key];
    }
    if (!Object.keys(updates).length) {
      return new Response(JSON.stringify({ error: "No valid fields to update" }), { status: 400, headers: corsHeaders });
    }

    // Explicit user_id filter ensures ownership regardless of RLS UPDATE policy setup.
    // A quote can't be marked paid; it has to be converted to an invoice first.
    let updateQuery = supabase.from("receipts").update(updates).eq("id", id).eq("user_id", user.id);
    if (updates.status === "paid") updateQuery = updateQuery.neq("document_type", "quote");
    const { data, error } = await updateQuery.select().single();
    if (error || !data) return new Response(JSON.stringify({ error: "Not found" }), { status: 404, headers: corsHeaders });

    // Replace line items if provided: delete old rows then insert fresh ones
    if (Array.isArray(body.line_items)) {
      await supabase.from("line_items").delete().eq("receipt_id", id);
      const raw_patch_items = body.line_items.slice(0, MAX_LINE_ITEMS);
      if (raw_patch_items.length > 0) {
        const items = (raw_patch_items as Array<{ description: string; quantity: number; unit_price: number; total: number }>)
          .map((li) => ({
            receipt_id:  id,
            description: str(li.description, 500) ?? "",
            quantity:    num(li.quantity),
            unit_price:  num(li.unit_price),
            total:       num(li.total),
          }));
        // Saved with their place, so lines moved up or down stay where they were put
        await insertLines(supabase, withPositions(items));
      }
    }

    await captureWithConsent(supabase, user.id, {
      event: "invoice updated",
      properties: {
        invoice_id: id,
        updated_fields: Object.keys(updates),
        line_items_replaced: Array.isArray(body.line_items),
      },
    });

    return new Response(JSON.stringify(data), { headers: corsHeaders });
  }

  // DELETE: soft delete by default; ?purge=1 for permanent hard delete
  if (req.method === "DELETE" && queryId) {
    const id = queryId;
    const purge = url.searchParams.get("purge") === "1";

    if (purge) {
      const { error } = await supabase.from("receipts").delete().eq("id", id).eq("user_id", user.id);
      if (error) return new Response(JSON.stringify({ error: "Not found" }), { status: 404, headers: corsHeaders });
    } else {
      const { error } = await supabase.from("receipts")
        .update({ deleted_at: new Date().toISOString() })
        .eq("id", id).eq("user_id", user.id);
      if (error) return new Response(JSON.stringify({ error: "Not found" }), { status: 404, headers: corsHeaders });
    }

    await captureWithConsent(supabase, user.id, {
      event: purge ? "invoice purged" : "invoice deleted",
      properties: { invoice_id: id },
    });

    return new Response(JSON.stringify({ message: purge ? "Purged" : "Deleted" }), { headers: corsHeaders });
  }

  return new Response(JSON.stringify({ error: "Method not allowed" }), { status: 405, headers: corsHeaders });
});
