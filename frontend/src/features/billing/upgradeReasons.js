/*
  upgradeReasons.js: what the plans screen says when it opens because the
  person just tried something Pro does. The key is the `source` each locked
  control sends (billing/ProLock.jsx and the callers of promptUpgrade in
  App.jsx); "invoice_limit" is the free monthly limit.

  The plans screen shows the title (and the line under it, if any) above the
  two cards, so the person sees why it opened, then the Pro price, the first
  month free terms and one gold button.
*/
import { FREE_INVOICE_LIMIT } from "../../lib/constants";

export const UPGRADE_REASONS = {
  invoice_limit: {
    title: `You've used your ${FREE_INVOICE_LIMIT} free invoices this month`,
    body: "Pro has no monthly limit. On Free you can make more on the 1st of next month.",
  },
  send_invoice_locked: {
    title: "Emailing invoices to clients is part of Pro",
    body: "Pro sends the PDF to your client from the app, with your logo on it.",
  },
  logo_gate_form: { title: "Your logo on invoices is part of Pro" },
  logo_gate_profile: { title: "Your logo on invoices is part of Pro" },
  reminders_toggle: {
    title: "Automatic payment reminders are part of Pro",
    body: "When an invoice you emailed from the app is past due, your client gets an email reminder.",
  },
  expenses: { title: "Expenses and receipt photos are part of Pro" },
  "tax summary": { title: "The GST/HST summary is part of Pro" },
  insights: { title: "Insights are part of Pro" },
  themes_locked: { title: "Colour themes are part of Pro" },
};

// The reason for a source, or null for "just opened the plans".
export function upgradeReason(source) {
  return (typeof source === "string" && UPGRADE_REASONS[source]) || null;
}
