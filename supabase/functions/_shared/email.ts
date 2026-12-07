// One place for every Resend send, so the CASL rules live in code instead of
// in someone's memory.
//
// Two kinds of email go out:
//   - Transactional (an invoice a user sends to their client). CASL s.6(6)
//     exempts these from consent, but the person who actually sent the invoice
//     still has to be identifiable, so we insist on a sender name.
//   - Commercial (anything promotional, like the referral broadcast). These
//     need express consent, sender identification, a mailing address and a
//     working unsubscribe link. sendCommercialEmail looks the consent up
//     itself so a caller can't skip the check by passing a flag.
//
// deno-lint-ignore-file no-explicit-any

const RESEND_URL = "https://api.resend.com/emails";

export const SENDER_LEGAL_NAME = "Christopher Britten";
// The registered business name (Nova Scotia RJSC), which CASL identification
// must use, with the product name people know.
export const SENDER_BUSINESS = "First Sip Solutions Web Development (InvoicePrepper)";
export const SUPPORT_EMAIL = "support@invoiceprepper.com";

export interface EmailAttachment {
  filename: string;
  content: string; // base64
}

export interface SendResult {
  ok: boolean;
  skipped?: "no_consent" | "misconfigured";
  error?: string;
  id?: string;
}

export function escapeHtml(str: unknown): string {
  if (str == null) return "";
  return String(str)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

// For values placed in email headers (From display name, Subject). HTML escaping
// is the wrong defense there: strip CR/LF and angle brackets so a crafted name
// cannot break or spoof a header, and cap length. Same rule as send-invoice.
export function headerSafe(str: unknown, maxLen = 200): string {
  return String(str ?? "").replace(/[\r\n<>]/g, " ").trim().slice(0, maxLen);
}

async function postToResend(payload: Record<string, unknown>): Promise<SendResult> {
  const key = Deno.env.get("RESEND_API_KEY");
  if (!key) return { ok: false, skipped: "misconfigured", error: "RESEND_API_KEY not set" };

  const res = await fetch(RESEND_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Authorization": `Bearer ${key}` },
    body: JSON.stringify(payload),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) return { ok: false, error: (body as any)?.message ?? `Resend HTTP ${res.status}` };
  return { ok: true, id: (body as any)?.id };
}

// ── Transactional ───────────────────────────────────────────────────────────

export interface TransactionalEmail {
  from: string;
  to: string;
  subject: string;
  html: string;
  // Who the recipient should understand this email is from (the vendor on an
  // invoice). Required: an invoice with no identifiable sender is exactly
  // what a phishing email looks like, and CASL's exemption assumes the
  // recipient knows who they're dealing with.
  senderName: string;
  replyTo?: string;
  bcc?: string;
  attachments?: EmailAttachment[];
}

export async function sendTransactionalEmail(msg: TransactionalEmail): Promise<SendResult> {
  const senderName = (msg.senderName ?? "").trim();
  if (!senderName) {
    return { ok: false, error: "Transactional email needs an identifiable sender" };
  }
  return postToResend({
    from: msg.from,
    to: msg.to,
    subject: msg.subject,
    html: msg.html,
    ...(msg.replyTo ? { reply_to: msg.replyTo } : {}),
    ...(msg.bcc ? { bcc: msg.bcc } : {}),
    ...(msg.attachments?.length ? { attachments: msg.attachments } : {}),
  });
}

// ── Consent ─────────────────────────────────────────────────────────────────

// Migration 022 adds profiles.marketing_consent. Legacy rows have it NULL and
// their email_marketing_ok came from a pre-checked box, which isn't valid CASL
// consent, so NULL counts as "no". We only fall back to email_marketing_ok
// when the column doesn't exist yet (022 not run), so this file can deploy
// before or after that migration.
export function hasMarketingConsent(profile: Record<string, unknown> | null | undefined): boolean {
  if (!profile) return false;
  if (Object.prototype.hasOwnProperty.call(profile, "marketing_consent")) {
    return profile.marketing_consent === true;
  }
  return profile.email_marketing_ok === true;
}

export async function lookupMarketingConsent(admin: any, userId: string): Promise<boolean> {
  // select("*") on purpose: naming marketing_consent explicitly would error
  // out on a database where 022 hasn't run yet.
  const { data, error } = await admin.from("profiles").select("*").eq("user_id", userId).maybeSingle();
  if (error) {
    console.error("[email] consent lookup failed, treating as no consent", error.message);
    return false;
  }
  return hasMarketingConsent(data);
}

// ── Unsubscribe tokens ──────────────────────────────────────────────────────
// token = base64url(userId) "." base64url(HMAC-SHA256(secret, "unsubscribe:" + userId))
// No expiry: CASL requires the link to keep working for at least 60 days and
// there's no harm in it working forever.

function b64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

// Uint8Array<ArrayBuffer> (not ArrayBufferLike) so crypto.subtle.verify
// accepts it under TypeScript 5.7+ lib types. No runtime difference.
function fromB64url(s: string): Uint8Array<ArrayBuffer> {
  const pad = s.length % 4 === 0 ? "" : "=".repeat(4 - (s.length % 4));
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + pad);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

async function hmacKey(secret: string): Promise<CryptoKey> {
  return await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

export async function createUnsubscribeToken(userId: string, secret: string): Promise<string> {
  const key = await hmacKey(secret);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`unsubscribe:${userId}`));
  return `${b64url(new TextEncoder().encode(userId))}.${b64url(new Uint8Array(sig))}`;
}

// Returns the user id if the token is genuine, otherwise null.
// crypto.subtle.verify compares in constant time, so no timing leak.
export async function verifyUnsubscribeToken(token: string, secret: string): Promise<string | null> {
  try {
    const [idPart, sigPart] = (token ?? "").split(".");
    if (!idPart || !sigPart) return null;
    const userId = new TextDecoder().decode(fromB64url(idPart));
    if (!/^[0-9a-f-]{36}$/i.test(userId)) return null;
    const key = await hmacKey(secret);
    const ok = await crypto.subtle.verify(
      "HMAC",
      key,
      fromB64url(sigPart),
      new TextEncoder().encode(`unsubscribe:${userId}`),
    );
    return ok ? userId : null;
  } catch {
    return null;
  }
}

// Two URLs on purpose:
//  - The page people click in the email body. It's a static page on our own
//    domain that only unsubscribes when the person presses the button, so a
//    corporate link scanner that GETs every link can't unsubscribe anyone,
//    and it renders properly (supabase.co can serve HTML as text/plain).
//  - The function endpoint for the List-Unsubscribe header. RFC 8058 has the
//    mail provider POST straight to the URI in that header, so it has to be
//    the endpoint that changes state, not the static page (which can't
//    accept a POST). GETs to the endpoint change nothing.
export function unsubscribePageUrl(token: string): string {
  const site = (Deno.env.get("SITE_URL") || "https://invoiceprepper.com").replace(/\/$/, "");
  return `${site}/unsubscribe?token=${encodeURIComponent(token)}`;
}

export function unsubscribeEndpointUrl(token: string): string {
  const base = (Deno.env.get("SUPABASE_URL") ?? "").replace(/\/$/, "");
  return `${base}/functions/v1/unsubscribe?token=${encodeURIComponent(token)}`;
}

// ── Commercial ──────────────────────────────────────────────────────────────

// CASL s.6(2) and the CRTC regs: name of the sender, a mailing address, a way
// to reach them, and an unsubscribe mechanism, on every commercial message.
export function commercialFooterHtml(unsubUrl: string, mailingAddress: string): string {
  return `
  <div style="max-width:560px;margin:0 auto;padding:16px 32px 28px;font-family:helvetica,arial,sans-serif;font-size:11px;line-height:1.6;color:#6b6862;">
    <p style="margin:0 0 6px;">Sent by ${escapeHtml(SENDER_LEGAL_NAME)}, ${escapeHtml(SENDER_BUSINESS)}, ${escapeHtml(mailingAddress)}.
    Contact: <a href="mailto:${SUPPORT_EMAIL}" style="color:#6b6862;">${SUPPORT_EMAIL}</a>.</p>
    <p style="margin:0;">You're getting this because you agreed to hear from InvoicePrepper by email.
    <a href="${escapeHtml(unsubUrl)}" style="color:#6b6862;">Unsubscribe</a>: one button, takes effect immediately.</p>
  </div>`;
}

export interface CommercialEmail {
  userId: string;
  to: string;
  subject: string;
  html: string;
  from?: string;
  replyTo?: string;
}

export async function sendCommercialEmail(admin: any, msg: CommercialEmail): Promise<SendResult> {
  const consented = await lookupMarketingConsent(admin, msg.userId);
  if (!consented) return { ok: false, skipped: "no_consent" };

  const secret = Deno.env.get("UNSUBSCRIBE_SECRET");
  const mailingAddress = (Deno.env.get("BUSINESS_MAILING_ADDRESS") ?? "").trim();
  // Refuse rather than send a non-compliant message. Better a failed campaign
  // than a CASL violation per recipient.
  if (!secret || !mailingAddress) {
    return { ok: false, skipped: "misconfigured", error: "UNSUBSCRIBE_SECRET and BUSINESS_MAILING_ADDRESS must be set" };
  }

  const token = await createUnsubscribeToken(msg.userId, secret);
  const pageUrl = unsubscribePageUrl(token);
  const endpointUrl = unsubscribeEndpointUrl(token);
  const footer = commercialFooterHtml(pageUrl, mailingAddress);

  let html = msg.html
    .replaceAll("{{UNSUBSCRIBE_URL}}", escapeHtml(pageUrl))
    .replaceAll("{{MAILING_ADDRESS}}", escapeHtml(mailingAddress));
  html = html.includes("</body>") ? html.replace("</body>", `${footer}</body>`) : html + footer;

  return postToResend({
    from: msg.from ?? `Chris from InvoicePrepper <noreply@invoiceprepper.com>`,
    to: msg.to,
    subject: msg.subject,
    html,
    reply_to: msg.replyTo ?? SUPPORT_EMAIL,
    // RFC 8058 one-click unsubscribe. Gmail and Yahoo require both headers
    // for bulk senders, and they give people an unsubscribe button that
    // doesn't depend on them finding the footer link.
    headers: {
      "List-Unsubscribe": `<${endpointUrl}>, <mailto:${SUPPORT_EMAIL}?subject=unsubscribe>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    },
  });
}
