-- 032: line items keep the order they were put in.
--
-- Lines are moved up and down by their handle in the invoice form (2026-12-14).
-- line_items had no order of its own: ids are random and every line of an
-- invoice is saved in one go, so they share created_at too. Reads came back
-- in whatever order the database stored them, which after edits and cleanup
-- is not always the order they were entered in.
--
-- position is the line's place in its invoice, from 0. Existing lines are
-- numbered in the order the database returns them today, so nothing an
-- invoice shows changes.
--
-- Safe to run more than once. Applied by hand like 010 to 031 (the migration
-- history stops at 009, so `supabase db push` would try to re-run those):
--   npx supabase db query --remote --file supabase/migrations/032_line_item_position.sql

ALTER TABLE public.line_items
  ADD COLUMN IF NOT EXISTS position integer NOT NULL DEFAULT 0;

UPDATE public.line_items li
SET position = numbered.n
FROM (
  SELECT id, (row_number() OVER (PARTITION BY receipt_id ORDER BY position, created_at, ctid) - 1)::integer AS n
  FROM public.line_items
) numbered
WHERE li.id = numbered.id
  AND li.position IS DISTINCT FROM numbered.n;

CREATE INDEX IF NOT EXISTS line_items_receipt_position_idx
  ON public.line_items (receipt_id, position);
