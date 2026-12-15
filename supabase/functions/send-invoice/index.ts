import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { getCorsHeaders } from "../_shared/cors.ts";
import { captureWithConsent } from "../_shared/posthog.ts";
import { sendTransactionalEmail } from "../_shared/email.ts";
import { hasPaidFeatures } from "../_shared/entitlements.ts";
import { inLineOrder } from "../_shared/lineOrder.ts";
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_BODY_BYTES  = 3 * 1024 * 1024; // 3 MB (covers PDF attachment)
const MAX_PDF_BYTES   = 2 * 1024 * 1024; // 2 MB base64 ≈ ~1.5 MB PDF
const DAILY_EMAIL_LIMIT = 50; // per-user daily cap; protects Resend bill + domain reputation

function escapeHtml(str: unknown): string {
  if (str == null) return "";
  return String(str)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

// For values placed in email headers (From display name, Subject). HTML escaping
// is the wrong defense there: strip CR/LF and angle brackets so a crafted name
// cannot break or spoof a header, and cap length.
function headerSafe(str: unknown, maxLen = 200): string {
  return String(str ?? "").replace(/[\r\n<>]/g, " ").trim().slice(0, maxLen);
}

Deno.serve(async (req) => {
  const origin = req.headers.get("Origin");
  const corsHeaders = getCorsHeaders(origin);

  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return new Response(JSON.stringify({ error: "Method not allowed" }), { status: 405, headers: corsHeaders });

  const contentLength = parseInt(req.headers.get("content-length") ?? "0", 10);
  if (contentLength > MAX_BODY_BYTES) {
    return new Response(JSON.stringify({ error: "Payload too large" }), { status: 413, headers: corsHeaders });
  }

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_ANON_KEY")!,
    { global: { headers: { Authorization: req.headers.get("Authorization")! } } }
  );

  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: corsHeaders });

  // Fetch tier + sender identity + copy-me preference.
  // `email` is the user's preferred reply address; falls back to auth email.
  // `copy_on_send` is the user-facing "Email me a copy" toggle (default true).
  const { data: profile } = await supabase.from("profiles").select("tier, pro_grant_until, business_name, email, address, payment_url, copy_on_send").eq("user_id", user.id).single();
  const isPro = hasPaidFeatures(profile);
  const senderInbox = (profile?.email || user.email || "").trim();
  const wantsCopy = profile?.copy_on_send !== false; // null/undefined treated as true

  // Daily rate limit. Insert-then-count to bound concurrent abuse.
  // The prior check-then-insert pattern lets N parallel requests all read the
  // same pre-increment count and pass the check. Insert first, then count;
  // if the post-insert total exceeds the limit, abort before Resend. Bounds
  // the overshoot to roughly (limit + concurrency_window) instead of unlimited.
  const adminIds = (Deno.env.get("ADMIN_USER_IDS") ?? "").split(",").map(s => s.trim()).filter(Boolean);
  const isAdmin = adminIds.includes(user.id);

  // Email sending is a Pro feature. The app hides the Send button from free
  // users, but this function can be called directly with any signed-in user's
  // token, so the check has to live here too. It runs before the rate-limit
  // insert so a refused call does not use up a daily send slot.
  if (!isPro && !isAdmin) {
    return new Response(
      JSON.stringify({ error: "Sending invoices by email is a Pro feature." }),
      { status: 403, headers: corsHeaders }
    );
  }

  const today = new Date().toISOString().slice(0, 10);
  if (!isAdmin) {
    const { error: insertError } = await supabase.from("email_usage").insert({ user_id: user.id, date: today });
    if (insertError) {
      console.error("email_usage insert failed:", insertError);
      return new Response(JSON.stringify({ error: "Rate limit check failed" }), { status: 500, headers: corsHeaders });
    }
    const { count } = await supabase.from("email_usage").select("*", { count: "exact", head: true })
      .eq("user_id", user.id).eq("date", today);
    if ((count ?? 0) > DAILY_EMAIL_LIMIT) {
      return new Response(
        JSON.stringify({ error: "Daily email limit reached. Resets at midnight UTC." }),
        { status: 429, headers: corsHeaders }
      );
    }
  }

  const { to, receipt_id, pdf_base64, is_reminder } = await req.json();
  const tier = profile?.tier ?? "free"; // use server-verified tier, not client-supplied

  if (!to) return new Response(JSON.stringify({ error: "Recipient email is required" }), { status: 400, headers: corsHeaders });
  if (!EMAIL_RE.test(to)) return new Response(JSON.stringify({ error: "Invalid recipient email" }), { status: 400, headers: corsHeaders });
  if (pdf_base64 && pdf_base64.length > MAX_PDF_BYTES) {
    return new Response(JSON.stringify({ error: "PDF attachment too large" }), { status: 413, headers: corsHeaders });
  }
  if (!receipt_id) return new Response(JSON.stringify({ error: "Receipt ID is required" }), { status: 400, headers: corsHeaders });

  // Load the invoice content server-side, scoped to the caller's own receipt.
  // The email body must never be built from client-supplied vendor/customer/line-item
  // fields directly: without this, any authenticated user can email arbitrary
  // "invoice-shaped" content to any address using their own daily send quota.
  const { data: receipt, error: receiptError } = await supabase
    .from("receipts").select("*").eq("id", receipt_id).eq("user_id", user.id).single();
  if (receiptError || !receipt) {
    return new Response(JSON.stringify({ error: "Receipt not found" }), { status: 404, headers: corsHeaders });
  }
  const { data: dbLineItems } = await supabase.from("line_items").select("*").eq("receipt_id", receipt_id);

  const {
    vendor_name, customer_name, receipt_number, date,
    subtotal, tax, total, currency, notes, unit_label, billing_period, due_by,
  } = receipt;
  const isQuote = receipt.document_type === "quote";
  const docLabel = isQuote ? "Quote" : "Invoice";
  // In the order the person put the lines in, same as the PDF
  const line_items = inLineOrder(dbLineItems);
  const vendor_email   = profile?.email   || user.email || "";
  const vendor_address = profile?.address || "";
  const payment_url     = profile?.payment_url || null;

  const safe = {
    to:             escapeHtml(to),
    vendor_name:    escapeHtml(vendor_name || profile?.business_name),
    vendor_email:   escapeHtml(vendor_email),
    vendor_address: escapeHtml(vendor_address),
    customer_name:  escapeHtml(customer_name),
    receipt_number: escapeHtml(receipt_number),
    notes:          escapeHtml(notes),
    currency:       /^[A-Z]{3}$/.test(currency ?? "") ? currency : "CAD",
  };

  // A quote is not a request for payment, so never show Pay Now on one.
  const safePaymentUrl = (!isQuote && payment_url && /^https?:\/\//i.test(payment_url)) ? payment_url : null;
  // Same rule as the PDF (frontend ReceiptPDF.js fmtMoney): "$" for CAD/USD,
  // ISO code prefix otherwise, so a EUR quote never shows dollars.
  const moneyPrefix = (safe.currency === "CAD" || safe.currency === "USD") ? "$" : `${safe.currency} `;
  const fractionDigits = safe.currency === "JPY" ? 0 : 2;
  const fmt = (n: unknown) => moneyPrefix + parseFloat(String(n || 0)).toLocaleString("en-US", { minimumFractionDigits: fractionDigits, maximumFractionDigits: fractionDigits });
  // Parse as local midnight, not UTC midnight, so any timezone west of UTC does not drop a day.
  const dateStr = date ? new Date(date + "T00:00:00").toLocaleDateString("en-CA") : "";
  const validUntilStr = isQuote && due_by ? new Date(due_by + "T00:00:00").toLocaleDateString("en-CA") : "";
  // "Sent via InvoicePrepper" is free-tier branding. Paid senders get an email
  // that carries only their own business. Sending is Pro-only, so in practice
  // the line shows only when an admin sends from an account without Pro.
  const showBranding = !isPro;

  const itemRows = ((line_items as Array<{ description: string; quantity: number; unit_price: number; total: number }>) ?? [])
    .map((li) => `
      <tr>
        <td style="padding:8px 12px;border-bottom:1px solid #e8e6e1;">${escapeHtml(li.description)}</td>
        <td style="padding:8px 12px;border-bottom:1px solid #e8e6e1;text-align:right;">${escapeHtml(String(li.quantity))}</td>
        <td style="padding:8px 12px;border-bottom:1px solid #e8e6e1;text-align:right;">${fmt(li.unit_price)}</td>
        <td style="padding:8px 12px;border-bottom:1px solid #e8e6e1;text-align:right;">${fmt(li.total)}</td>
      </tr>`).join("");

  const html = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f5f4f0;font-family:helvetica,arial,sans-serif;">
  <div style="max-width:560px;margin:32px auto;background:#fff;border:1px solid #e0ddd6;">
    <div style="background:#1e1c18;padding:20px 28px;">
      <span style="color:#fff;font-size:13px;font-weight:700;letter-spacing:0.1em;">${isQuote ? "QUOTE" : "INVOICE"}</span>
      <span style="color:#b4afa5;font-size:11px;float:right;line-height:20px;">#${safe.receipt_number}</span>
    </div>
    <div style="padding:24px 28px 0;">
      <table width="100%" style="margin-bottom:20px;">
        <tr>
          <td style="vertical-align:top;">
            <div style="font-size:11px;color:#908e8a;margin-bottom:4px;">FROM</div>
            <div style="font-size:14px;font-weight:700;color:#1e1c18;">${safe.vendor_name}</div>
            ${safe.vendor_address ? `<div style="font-size:10px;color:#908e8a;margin-top:2px;">${safe.vendor_address}</div>` : ""}
            ${safe.vendor_email   ? `<div style="font-size:10px;color:#908e8a;">${safe.vendor_email}</div>` : ""}
          </td>
          <td style="vertical-align:top;text-align:right;">
            <div style="font-size:11px;color:#908e8a;margin-bottom:4px;">${isQuote ? "PREPARED FOR" : "ISSUED TO"}</div>
            <div style="font-size:14px;font-weight:700;color:#1e1c18;">${safe.customer_name}</div>
          </td>
        </tr>
      </table>
      <div style="font-size:11px;color:#908e8a;margin-bottom:${billing_period ? "6px" : "20px"};">${[dateStr && `Date: ${dateStr}`, validUntilStr && `Valid until: ${validUntilStr}`, `Currency: ${safe.currency}`].filter(Boolean).join(" · ")}</div>
      ${isQuote ? `<div style="font-size:11px;color:#6e6c68;font-style:italic;margin-bottom:20px;">This is a quote, not a request for payment. An invoice will follow once it is accepted.</div>` : ""}
      ${billing_period ? `<div style="font-size:11px;color:#908e8a;margin-bottom:20px;">Period: ${escapeHtml(billing_period)}</div>` : ""}
    </div>
    <table width="100%" style="border-collapse:collapse;">
      <thead>
        <tr style="background:#f0ede8;">
          <th style="padding:8px 12px;text-align:left;font-size:10px;color:#908e8a;font-weight:600;">DESCRIPTION</th>
          <th style="padding:8px 12px;text-align:right;font-size:10px;color:#908e8a;font-weight:600;">${escapeHtml(unit_label || "QTY")}</th>
          <th style="padding:8px 12px;text-align:right;font-size:10px;color:#908e8a;font-weight:600;">${(unit_label && unit_label !== "Qty") ? "RATE" : "PRICE"}</th>
          <th style="padding:8px 12px;text-align:right;font-size:10px;color:#908e8a;font-weight:600;">TOTAL</th>
        </tr>
      </thead>
      <tbody>${itemRows || `<tr><td colspan="4" style="padding:12px;color:#908e8a;font-size:12px;">No line items</td></tr>`}</tbody>
    </table>
    <div style="padding:20px 28px;">
      ${(unit_label && unit_label !== "Qty") ? (() => { const totalUnits = ((line_items as Array<{quantity:number}>) ?? []).reduce((s: number, i: {quantity:number}) => s + parseFloat(String(i.quantity || 0)), 0); const display = totalUnits % 1 === 0 ? String(totalUnits) : totalUnits.toFixed(2); return `<div style="display:flex;justify-content:space-between;font-size:12px;color:#908e8a;margin-bottom:6px;opacity:0.75;"><span>Total ${escapeHtml(unit_label)}</span><span>${display}</span></div>`; })() : ""}
      ${parseFloat(String(subtotal)) > 0 ? `<div style="display:flex;justify-content:space-between;font-size:12px;color:#908e8a;margin-bottom:6px;"><span>Subtotal</span><span>${fmt(subtotal)}</span></div>` : ""}
      ${parseFloat(String(tax)) > 0 ? `<div style="display:flex;justify-content:space-between;font-size:12px;color:#908e8a;margin-bottom:10px;"><span>Tax</span><span>${fmt(tax)}</span></div>` : ""}
      <div style="display:flex;justify-content:space-between;font-size:16px;font-weight:700;color:#1e1c18;border-top:1px solid #e8e6e1;padding-top:12px;">
        <span>Total</span><span>${fmt(total)}</span>
      </div>
      ${safe.notes ? `<div style="margin-top:20px;font-size:11px;color:#908e8a;border-top:1px solid #e8e6e1;padding-top:16px;"><strong>Note:</strong> ${safe.notes}</div>` : ""}
      ${safePaymentUrl ? `<div style="text-align:center;margin-top:24px;"><a href="${safePaymentUrl}" style="display:inline-block;background:#1e1c18;color:#fff;text-decoration:none;padding:12px 28px;font-size:13px;font-weight:600;letter-spacing:0.04em;">Pay Now</a></div>` : ""}
    </div>
    <div style="background:#f5f4f0;padding:10px 28px ${showBranding ? "6px" : "16px"};text-align:center;font-size:9px;color:#c4c0b8;">${isQuote ? `This is a quote, not a request for payment. Quote ID: #${safe.receipt_number}` : `This is an automatically generated invoice. Invoice ID: #${safe.receipt_number}`}</div>
    ${showBranding ? `<div style="background:#f5f4f0;padding:0 28px 16px;text-align:center;font-size:10px;color:#b4afa5;">Sent via <a href="https://invoiceprepper.com" style="color:#908e8a;text-decoration:none;font-weight:600;">InvoicePrepper</a></div>` : ""}
  </div>
</body></html>`;

  // The person the client should recognise as the sender. Free-tier invoices
  // go out under the InvoicePrepper display name, so the vendor has to be
  // identified somewhere else: the FROM block in the body and reply_to.
  const senderName = (vendor_name || profile?.business_name || senderInbox || "").trim();

  const sendResult = await sendTransactionalEmail({
    from: isPro && profile?.business_name ? `${headerSafe(profile.business_name)} <invoices@invoiceprepper.com>` : "InvoicePrepper <invoices@invoiceprepper.com>",
    to: safe.to,
    senderName,
    // Email-me-a-copy: BCC the sender if they have it turned on in profile.
    // Hidden from the client by design (BCC, not CC). Surfaces as "Email me
    // a copy" in the profile UI because BCC is jargon.
    ...(senderInbox && wantsCopy ? { bcc: senderInbox } : {}),
    subject: is_reminder
      ? `Reminder: ${docLabel} #${headerSafe(receipt_number)} from ${headerSafe(vendor_name) || "your vendor"}`
      : `${docLabel} #${headerSafe(receipt_number)} from ${headerSafe(vendor_name) || "your vendor"}`,
    html,
    // Replies go to the user who sent the invoice, not to support.
    // Falls back to support if the user has no email on file (should never happen).
    replyTo: senderInbox || "support@invoiceprepper.com",
    ...(pdf_base64 ? {
      attachments: [{
        filename: `${docLabel.toLowerCase()}-${safe.receipt_number}.pdf`,
        content: pdf_base64,
      }]
    } : {}),
  });

  if (!sendResult.ok) {
    console.error("Resend error:", sendResult.error);
    return new Response(JSON.stringify({ error: sendResult.error ?? `Failed to send ${docLabel.toLowerCase()}` }), { status: 500, headers: corsHeaders });
  }

  // Remember who this invoice went to: automatic reminders (send-reminders)
  // only ever go to this address, so only emailed invoices get them.
  //  - Service role, because users can't write receipts directly (migration
  //    021). Still scoped to the caller's own row.
  //  - Invoices only. If a quote's recipient were stored, converting the quote
  //    would hand that address to an invoice nobody ever emailed.
  //  - After the send, and a failure here is only logged: the email already
  //    went, and an error would make the user send it twice.
  if (!isQuote) {
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
      auth: { persistSession: false },
    });
    const { error: recordError } = await admin.from("receipts")
      .update({ last_sent_to: to })
      .eq("id", receipt_id).eq("user_id", user.id);
    if (recordError) console.error("send-invoice: could not record last_sent_to", recordError.message);
  }

  await captureWithConsent(supabase, user.id, {
    event: "invoice sent",
    // No invoice number or client details here: analytics only needs to know
    // that a send happened, not what was in it.
    properties: {
      document_type: isQuote ? "quote" : "invoice",
      is_reminder: !!is_reminder,
      has_pdf: !!pdf_base64,
      tier: profile?.tier ?? "free",
    },
  });

  return new Response(JSON.stringify({ ok: true }), { headers: corsHeaders });
});
