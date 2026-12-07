import { supabase } from "../lib/supabase";

/*
  Reads for reports (the GST/HST summary today).

  These read the receipts table directly instead of going through the
  receipts edge function. That function's list endpoint has no date filter
  and returns everything in one response, and Supabase caps any single
  response at the project's "max rows" setting (1000 by default). The main
  invoice list can live with that, but a tax report cannot: once a user has
  more than 1000 invoices, older ones would silently drop off and the totals
  would be short. Here the database filters by date and we page until every
  row in the range has arrived.

  Reading directly is safe: row level security (receipts_select, migration
  007) only ever returns the signed-in user's own rows. Migration 021 took
  away direct writes but kept reads for this kind of use, the same way the
  CSV export reads line_items.
*/

// Only what the tax summary needs: no client names, notes or line items.
const REPORT_COLUMNS = "id, document_type, status, date, currency, subtotal, tax, total, deleted_at";

// Rows to ask for per request. This matches Supabase's default cap. If the
// project's cap is set lower, paging still works, because each request
// starts after the rows actually received rather than after a full page.
export const REPORT_PAGE_SIZE = 1000;

/** Every receipt dated in the calendar year, all pages. */
export function fetchInvoicesForYear(year) {
  return fetchReceiptsDated(`${year}-01-01`, `${year + 1}-01-01`);
}

/*
  Every receipt not in the trash with a date from `from` (inclusive) up to
  `to` (exclusive), as YYYY-MM-DD. The end is exclusive so a year is simply
  Jan 1 to the next Jan 1, with no "last day of the month" to get wrong.

  Quotes, drafts and voided invoices still come back. taxSummary.js decides
  what counts, so that rule lives in one place with its tests.
*/
export async function fetchReceiptsDated(from, to) {
  const rows = [];
  // Only known once the first response arrives. Until then, keep going
  // until a page comes back empty.
  let expected = Infinity;

  for (;;) {
    const isFirstPage = rows.length === 0;
    const { data, error, count } = await supabase
      .from("receipts")
      // Ask for the total once, on the first page, so we know when to stop
      // without an extra request at the end.
      .select(REPORT_COLUMNS, isFirstPage ? { count: "exact" } : undefined)
      .is("deleted_at", null)
      .gte("date", from)
      .lt("date", to)
      // Paging by offset needs a fixed order. Without one, Postgres may
      // return rows in a different order on each request, so a page could
      // repeat some rows and skip others. id breaks ties within a day.
      .order("date", { ascending: true })
      .order("id", { ascending: true })
      .range(rows.length, rows.length + REPORT_PAGE_SIZE - 1);

    if (error) throw new Error(error.message);
    if (typeof count === "number") expected = count;
    const page = data ?? [];
    rows.push(...page);
    if (page.length === 0 || rows.length >= expected) return rows;
  }
}
