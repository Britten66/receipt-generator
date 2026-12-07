-- ============================================================
-- Migration 020: Quotes
--
-- A quote is a receipts row with document_type = 'quote'. It reuses the
-- whole invoice pipeline (line items, PDF, email, trash) instead of a
-- parallel table, so "accept the quote" is a single in-place UPDATE that
-- flips document_type to 'invoice' and swaps the Q- prefix to INV-. No new
-- row is created on conversion, which means:
--   - the free monthly cap (018) counts a quote once, and converting it
--     does not cost a second slot
--   - the quote and its invoice share one number (Q-001014 -> 001014)
--
-- Numbering: the BEFORE INSERT trigger trigger_set_receipt_number (001, last
-- redefined in 004) assigns every row a plain 6-digit number and overrides
-- whatever the edge function sent. It is redefined below so quotes get a Q-
-- prefix and so the next number is computed across BOTH formats. Without
-- that, a quote Q-001014 and a later invoice 001014 would collide on the
-- UNIQUE (user_id, receipt_number) constraint the moment the quote converts.
--
-- For quotes, due_by is shown as "Valid until" rather than "Due". It is
-- cleared on conversion, since a quote's expiry is not an invoice due date.
--
-- Existing rows default to 'invoice', so nothing changes for them.
--
-- Run this ENTIRE file in Supabase Dashboard -> SQL Editor.
-- ============================================================

ALTER TABLE public.receipts
  ADD COLUMN IF NOT EXISTS document_type TEXT NOT NULL DEFAULT 'invoice';

CREATE OR REPLACE FUNCTION public.set_receipt_number()
RETURNS TRIGGER AS $$
DECLARE
  next_num INTEGER;
BEGIN
  SELECT COALESCE(MAX(CAST(regexp_replace(receipt_number, '^Q-', '') AS INTEGER)), 1000) + 1
    INTO next_num
    FROM receipts
   WHERE user_id = NEW.user_id
     AND receipt_number ~ '^(Q-)?[0-9]{6}$';

  NEW.receipt_number = CASE WHEN NEW.document_type = 'quote' THEN 'Q-' ELSE '' END
                       || LPAD(next_num::TEXT, 6, '0');
  RETURN NEW;
END;
$$ LANGUAGE plpgsql
   SECURITY DEFINER
   SET search_path = public;

REVOKE EXECUTE ON FUNCTION public.set_receipt_number() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.set_receipt_number() FROM anon;
REVOKE EXECUTE ON FUNCTION public.set_receipt_number() FROM authenticated;

DROP TRIGGER IF EXISTS trigger_set_receipt_number ON public.receipts;
CREATE TRIGGER trigger_set_receipt_number
  BEFORE INSERT ON public.receipts
  FOR EACH ROW
  EXECUTE FUNCTION public.set_receipt_number();

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'receipts_document_type_check'
  ) THEN
    ALTER TABLE public.receipts
      ADD CONSTRAINT receipts_document_type_check
      CHECK (document_type IN ('invoice', 'quote'));
  END IF;
END $$;
