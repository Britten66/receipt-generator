import { supabase } from "../lib/supabase";
import { buildExpensesCsv, localToday, monthlyExpenseTotals } from "../features/expenses/expenseMath";

/*
  Expenses (migration 027): reads and writes go straight to the expenses
  table and the private "receipts" storage bucket with the user's own
  token. The database enforces the rules, so nothing here is trusted:
    - row level security only ever returns or deletes the caller's own rows
    - saving or editing needs paid features (caller_has_paid_features())
    - photos live at {user_id}/{expense_id}.jpg, readable only by their
      owner through signed links that expire after a few minutes

  Also exports monthlyExpenseTotals (from features/expenses/expenseMath.js),
  the per-month totals of expenses and GST/HST paid, for the Insights view.
*/

export { monthlyExpenseTotals };

const TABLE = "expenses";
const BUCKET = "receipts";
const COLUMNS = "id, date, vendor, category, description, subtotal, gst_hst, other_tax, total, currency, receipt_path, created_at, updated_at";

// Rows per request. Matches Supabase's default cap; paging keeps going
// until every row has arrived, as in api/reports.js.
export const EXPENSE_PAGE_SIZE = 1000;
// How long a link to a receipt photo works.
export const PHOTO_LINK_SECONDS = 300;

export class ExpenseError extends Error {
  constructor(message, reason) {
    super(message);
    this.reason = reason;
  }
}

// A plain message for whatever Supabase or Storage sent back.
function explain(error, doing) {
  const code = error?.code ?? error?.statusCode;
  const text = String(error?.message ?? "");
  if (code === "42P01" || code === "PGRST205") {
    return new ExpenseError("Expenses aren't set up yet. Try again later.", "not_ready");
  }
  if (code === "42501" || /row-level security|violates row level/i.test(text)) {
    return new ExpenseError("Saving expenses and receipt photos is part of Pro.", "pro_required");
  }
  if (code === "23514" || code === "22003") {
    return new ExpenseError("One of the amounts or fields can't be saved. Check them and try again.", "invalid");
  }
  return new ExpenseError(`Could not ${doing}. Check your connection and try again.`, "failed");
}

/*
  Every expense with a date from `from` (inclusive) up to `to` (exclusive),
  both YYYY-MM-DD and both optional, oldest first. All pages.
*/
export async function listExpenses({ from, to } = {}) {
  const rows = [];
  let expected = Infinity;
  for (;;) {
    const isFirstPage = rows.length === 0;
    let query = supabase
      .from(TABLE)
      .select(COLUMNS, isFirstPage ? { count: "exact" } : undefined);
    if (from) query = query.gte("date", from);
    if (to) query = query.lt("date", to);
    const { data, error, count } = await query
      // A fixed order so offset paging never repeats or skips a row.
      .order("date", { ascending: true })
      .order("id", { ascending: true })
      .range(rows.length, rows.length + EXPENSE_PAGE_SIZE - 1);

    if (error) throw explain(error, "load your expenses");
    if (typeof count === "number") expected = count;
    const page = data ?? [];
    rows.push(...page);
    if (page.length === 0 || rows.length >= expected) return rows;
  }
}

/** Every expense dated in the calendar year. */
export function fetchExpensesForYear(year) {
  return listExpenses({ from: `${year}-01-01`, to: `${year + 1}-01-01` });
}

/** Saves a new expense. values: the row from validateExpenseForm(). */
export async function createExpense(values) {
  const { data, error } = await supabase.from(TABLE).insert(values).select(COLUMNS).single();
  if (error) throw explain(error, "save the expense");
  return data;
}

export async function updateExpense(id, values) {
  const { data, error } = await supabase.from(TABLE).update(values).eq("id", id).select(COLUMNS).single();
  if (error) throw explain(error, "save the expense");
  return data;
}

/*
  Deletes the expense, then its photo. Returns { photoLeft: true } if the
  row is gone but the photo could not be removed: it stays private in the
  person's own folder and is removed with the account.
*/
export async function deleteExpense(expense) {
  const { error } = await supabase.from(TABLE).delete().eq("id", expense.id);
  if (error) throw explain(error, "delete the expense");
  if (!expense.receipt_path) return { photoLeft: false };
  const { error: storageError } = await supabase.storage.from(BUCKET).remove([expense.receipt_path]);
  return { photoLeft: !!storageError };
}

/*
  Uploads the photo for a saved expense and records where it is. The path
  is always {user_id}/{expense_id}.jpg (the storage policy and a check in
  migration 027 allow nothing else), so a new photo replaces the old one.
  Returns the updated expense.
*/
export async function uploadReceiptPhoto(expenseId, blob) {
  const { data: { user } = {} } = await supabase.auth.getUser();
  if (!user?.id) throw new ExpenseError("Your session has ended. Sign in again to add the photo.", "signed_out");
  const path = `${user.id}/${expenseId}.jpg`;
  const { error } = await supabase.storage.from(BUCKET).upload(path, blob, { upsert: true, contentType: "image/jpeg" });
  if (error) throw explain(error, "upload the photo");
  return updateExpense(expenseId, { receipt_path: path });
}

/** Detaches the photo from the expense, then deletes the file. */
export async function removeReceiptPhoto(expense) {
  const updated = await updateExpense(expense.id, { receipt_path: null });
  if (expense.receipt_path) await supabase.storage.from(BUCKET).remove([expense.receipt_path]);
  return updated;
}

/** A short-lived link to view a stored photo. */
export async function getReceiptPhotoUrl(path) {
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(path, PHOTO_LINK_SECONDS);
  if (error || !data?.signedUrl) throw explain(error, "open the photo");
  return data.signedUrl;
}

/*
  Downloads every expense the person has, on any plan, as a CSV file.
  Returns how many rows it holds.
*/
export async function downloadExpensesCsv() {
  const rows = await listExpenses();
  const blob = new Blob([buildExpensesCsv(rows)], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `invoiceprepper-expenses-${localToday()}.csv`;
  a.click();
  URL.revokeObjectURL(url);
  return rows.length;
}
