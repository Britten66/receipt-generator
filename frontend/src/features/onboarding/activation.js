/*
  activation.js: the three first-run steps a new account takes to a finished
  invoice, and the PostHog events that show where people stop.

    1. business   the business name is in the profile
    2. invoice    a first invoice (not a quote) exists
    3. pdf        an invoice was downloaded, previewed or shared as a PDF,
                  or sent (status sent or paid)

  Each step sends "activation step completed" once per account, so a funnel
  of business -> invoice -> pdf shows the drop-off. Kept in this browser
  (localStorage) so a step isn't sent again on every load.
*/
import posthog from "posthog-js";

const key = (userId, name) => `ip_activation_${name}_${userId || "anon"}`;

function once(userId, name, fn) {
  try {
    if (localStorage.getItem(key(userId, name))) return;
    localStorage.setItem(key(userId, name), "1");
  } catch {
    // Storage blocked: send it anyway; at worst it is counted twice.
  }
  fn();
}

// Call when a PDF is made from a saved invoice (download, preview, share).
export function markFirstPdf(userId) {
  try {
    localStorage.setItem(key(userId, "pdf_made"), "1");
  } catch {
    // Storage blocked: the step shows as done once the invoice is sent.
  }
}

export function activationSteps({ profile, receipts, userId }) {
  const invoices = (receipts || []).filter((r) => r.document_type !== "quote");
  let pdfMade = false;
  try {
    pdfMade = !!localStorage.getItem(key(userId, "pdf_made"));
  } catch {
    pdfMade = false;
  }
  return {
    business: !!profile?.business_name?.trim(),
    invoice: invoices.length > 0,
    pdf: pdfMade || invoices.some((r) => r.status === "sent" || r.status === "paid"),
  };
}

// Sends each newly finished step once, then "activation completed".
export function trackActivation(steps, userId) {
  for (const step of ["business", "invoice", "pdf"]) {
    if (steps[step]) once(userId, `step_${step}`, () => posthog.capture("activation step completed", { step }));
  }
  if (steps.business && steps.invoice && steps.pdf) once(userId, "completed", () => posthog.capture("activation completed"));
}

export function isChecklistHidden(userId) {
  try {
    return !!localStorage.getItem(key(userId, "checklist_hidden"));
  } catch {
    return false;
  }
}

export function hideChecklist(userId) {
  try {
    localStorage.setItem(key(userId, "checklist_hidden"), "1");
  } catch {
    // Storage blocked: it hides for this visit only.
  }
}

// "Start from a sample invoice": opens the new-invoice form filled with a
// made-up job to edit. Nothing is saved until the person saves it.
export const SAMPLE_INVOICE = {
  customer_name: "Sample Client Co.",
  notes: "This is a sample. Change anything before you save it.",
  currency: "CAD",
  taxLabel: "Tax",
  taxRate: "0",
  line_items: [
    { description: "Labour, 3 hours", quantity: "3", unit_price: "75", total: "225.00" },
    { description: "Materials", quantity: "1", unit_price: "120", total: "120.00" },
  ],
};
