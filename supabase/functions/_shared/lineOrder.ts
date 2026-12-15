// Line items in the order the person put them in.
//
// Each line is saved with its place in the invoice (position, migration 032),
// and read back sorted by it. Lines saved before 032 share position 0 and keep
// the order the database returns (the sort is stable).

type Positioned = { position?: number | null };

export function inLineOrder<T extends Positioned>(items: T[] | null | undefined): T[] {
  return [...(items ?? [])].sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
}

// Numbers the lines 0, 1, 2... in the order given.
export function withPositions<T extends object>(items: T[]): Array<T & { position: number }> {
  return items.map((item, position) => ({ ...item, position }));
}

type Inserter = {
  from: (table: string) => { insert: (rows: unknown[]) => PromiseLike<{ error: { message: string } | null }> };
};

/*
  Saves the lines with their position. If the position column is not there
  yet (the function deployed before migration 032 was run), the lines are
  saved without it rather than lost.
*/
export async function insertLines(
  supabase: Inserter,
  rows: Array<Record<string, unknown>>,
): Promise<{ error: { message: string } | null }> {
  const first = await supabase.from("line_items").insert(rows);
  if (first.error && /position/i.test(first.error.message)) {
    // deno-lint-ignore no-unused-vars
    return await supabase.from("line_items").insert(rows.map(({ position, ...rest }) => rest));
  }
  return first;
}
