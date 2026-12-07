/*
  Plain-English dates for the invoice list and the one-line money summary at
  the top of the dashboard: "12 days late", "Due in 9 days", "Clients owe you
  $5,050.75 across 2 invoices." Built on the Insights date helpers, so the
  list and Insights always agree on what "late" means.

  The app does not record the day an invoice was paid, so a paid invoice
  shows its invoice date, never a made-up paid date.
*/
import { daysBetween, daysLate, joinAnd, moneyText, countText, outstandingByCurrency, overdueInvoices, parseDay } from "../insights/insightsMath";
import { fmtDate } from "../../lib/constants";

const SOON_DAYS = 14;
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

// { text, tone } for one invoice or quote. tone: "late" | "soon" | "plain".
export function whenText(r, today) {
  const date = parseDay(r?.date);
  const dated = (label) => (date ? `${label} ${fmtDate(date)}` : label);
  if (r?.document_type === "quote") return { text: dated("Quote ·"), tone: "plain" };
  if (r?.status === "voided") return { text: "Voided", tone: "plain" };
  if (r?.status === "draft") return { text: dated("Draft ·"), tone: "plain" };
  if (r?.status === "paid") return { text: dated("Paid · invoiced"), tone: "plain" };

  const due = parseDay(r?.due_by);
  if (!due) return { text: dated("Sent"), tone: "plain" };
  const late = daysLate(r, today);
  if (late > 0) return { text: `${plural(late, "day")} late`, tone: "late" };
  const left = daysBetween(today, due);
  if (left === 0) return { text: "Due today", tone: "soon" };
  if (left === 1) return { text: "Due tomorrow", tone: "soon" };
  if (left <= SOON_DAYS) return { text: `Due in ${left} days`, tone: "soon" };
  return { text: `Due ${fmtDate(due)}`, tone: "plain" };
}

/*
  One or two short sentences about money owed, or null when there are no
  invoices at all. Currencies are never added together.
*/
export function moneySummary(receipts, today) {
  const invoices = (receipts || []).filter((r) => r?.document_type !== "quote");
  if (invoices.length === 0) return null;
  const groups = outstandingByCurrency(invoices, { today });
  if (groups.length === 0) return { owed: "Nobody owes you anything right now.", late: "" };

  const many = groups.length > 1;
  const parts = groups.map((g) => moneyText(g.outstandingCents, g.currency, { withCode: many }));
  const count = groups.reduce((n, g) => n + g.outstandingCount, 0);
  const owed = `Clients owe you ${joinAnd(parts)} across ${countText(count, "invoice", "invoices")}.`;

  const overdue = overdueInvoices(invoices, { today });
  let late = "";
  if (overdue.length === 1) {
    const o = overdue[0];
    late = `${o.customerName || "One client"} is ${plural(o.daysLate, "day")} late.`;
  } else if (overdue.length > 1) {
    late = `${overdue.length} invoices are late. The oldest is ${plural(overdue[0].daysLate, "day")} late.`;
  }
  return { owed, late };
}
