// Totals for a new invoice or quote.
//
// The app sends subtotal, tax and total with every new invoice. Copies of the
// app from before 2026-12-14 left them out when a new invoice was closed
// without pressing Save (it is kept as a draft), so the draft showed $0.00
// while its lines added up to more. When a total is missing, it is worked out
// from the lines here. A total the app did send is always kept as sent.

const MAX_AMOUNT = 999_999_999;

// Same rule as the receipts function: a number from 0 to MAX_AMOUNT, else 0.
function amount(val: unknown): number {
  const n = parseFloat(String(val ?? 0));
  return isNaN(n) ? 0 : Math.min(Math.max(n, 0), MAX_AMOUNT);
}

function cents(n: number): number {
  return Math.round(n * 100) / 100;
}

function missing(val: unknown): boolean {
  return val === undefined || val === null || val === "";
}

export function receiptTotals(
  body: { subtotal?: unknown; tax?: unknown; total?: unknown },
  items: unknown[],
): { subtotal: number; tax: number; total: number } {
  const linesSum = cents(
    (Array.isArray(items) ? items : []).reduce(
      (sum: number, li) => sum + amount((li as { total?: unknown } | null)?.total),
      0,
    ),
  );
  const subtotal = missing(body.subtotal) ? amount(linesSum) : amount(body.subtotal);
  const tax = amount(body.tax);
  const total = missing(body.total) ? amount(cents(subtotal + tax)) : amount(body.total);
  return { subtotal, tax, total };
}
