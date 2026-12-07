/*
  sentry.js

  Error reports should tell us what broke, never who it broke for or what
  they were invoicing. Sentry stores events in the US, and an error thrown
  while saving an invoice can easily carry the request body, a client name
  or an email address in its message. Everything below strips that before
  the event leaves the browser.

  Sentry only starts when VITE_SENTRY_DSN is set. The audit found the CSP
  may block the ingest host, but the scrubbing is applied regardless so it
  is already correct the day reports start flowing.

  Session replay is deliberately not enabled. If it ever is, it must use
  replayIntegration({ maskAllText: true, maskAllInputs: true, blockAllMedia: true }).
*/

import * as Sentry from "@sentry/react";

const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
// North American phone format and currency amounts. Kept narrow so dates
// and line numbers in stack messages survive.
const PHONE_RE = /\(?\b\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b/g;
const MONEY_RE = /[$\u20AC\u00A3]\s?\d[\d,]*(\.\d+)?/g;

// Field names that hold invoice, client or profile content anywhere in the
// app or edge function payloads. Anchored where a loose substring would also
// hit harmless Sentry context keys (browser "name", "contexts", and so on).
const SENSITIVE_KEY_RE = /email|customer|client_|vendor|business|address|phone|^notes?$|description|line_?items?|^items$|unit_?price|^price$|total|amount|^tax|transcript|^text$|^body$|payment|password|token|authorization|cookie|^bio$|website/i;

function isSensitiveKey(key) {
  return SENSITIVE_KEY_RE.test(String(key));
}

export function scrubString(str) {
  if (typeof str !== "string") return str;
  return str.replace(EMAIL_RE, "[email]").replace(PHONE_RE, "[phone]").replace(MONEY_RE, "[amount]");
}

function stripUrl(url) {
  if (typeof url !== "string") return url;
  const cut = url.search(/[?#]/);
  return cut === -1 ? url : url.slice(0, cut);
}

function scrubValue(value, depth = 0) {
  if (depth > 6) return "[Filtered]";
  if (typeof value === "string") return scrubString(value);
  if (Array.isArray(value)) return value.map((v) => scrubValue(v, depth + 1));
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = isSensitiveKey(k) ? "[Filtered]" : scrubValue(v, depth + 1);
    }
    return out;
  }
  return value;
}

export function scrubBreadcrumb(crumb) {
  if (!crumb) return crumb;
  // Keystrokes in invoice and profile fields are exactly what we must not send.
  if (crumb.category === "ui.input") return null;
  const next = { ...crumb, message: scrubString(crumb.message) };
  if (crumb.data) {
    const data = { ...crumb.data };
    if (data.url) data.url = stripUrl(data.url);
    if (data.from) data.from = stripUrl(data.from);
    if (data.to) data.to = stripUrl(data.to);
    // console breadcrumbs keep the raw logged objects, which may be invoices.
    delete data.arguments;
    delete data.request_body;
    delete data.response_body;
    next.data = scrubValue(data);
  }
  return next;
}

export function scrubEvent(event) {
  if (!event) return event;

  if (event.request) {
    delete event.request.data;
    delete event.request.cookies;
    delete event.request.headers;
    delete event.request.query_string;
    if (event.request.url) event.request.url = stripUrl(event.request.url);
  }

  if (event.user) {
    // Keep the opaque id if something sets it; drop anything identifying.
    event.user = event.user.id ? { id: event.user.id } : {};
  }

  if (event.message) event.message = scrubString(event.message);
  if (event.exception?.values) {
    event.exception.values = event.exception.values.map((ex) => ({
      ...ex,
      value: scrubString(ex.value),
    }));
  }
  if (event.extra) event.extra = scrubValue(event.extra);
  if (event.contexts) event.contexts = scrubValue(event.contexts);
  if (event.tags) event.tags = scrubValue(event.tags);
  if (Array.isArray(event.breadcrumbs)) {
    event.breadcrumbs = event.breadcrumbs.map(scrubBreadcrumb).filter(Boolean);
  }
  return event;
}

export function initSentry() {
  const dsn = import.meta.env.VITE_SENTRY_DSN;
  if (!dsn) return;
  Sentry.init({
    dsn,
    environment: import.meta.env.MODE,
    tracesSampleRate: 0,
    sendDefaultPii: false,
    beforeSend: scrubEvent,
    beforeBreadcrumb: scrubBreadcrumb,
  });
}
