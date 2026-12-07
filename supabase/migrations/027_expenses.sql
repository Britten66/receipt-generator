-- ============================================================
-- Migration 027: expenses and receipt photos (Pro)
-- Run in Supabase Dashboard > SQL Editor
--
-- Run this ENTIRE file, after 025. It does not use anything from 026.
-- Safe to run again: every step checks before it changes anything.
--
-- What it adds:
--   public.expenses       one row per business expense: date, vendor,
--                         category, description, subtotal, GST/HST paid,
--                         other tax (PST, QST and the like), total,
--                         currency, and where the receipt photo is stored.
--   public.caller_has_paid_features()
--                         true when the signed-in caller has paid features.
--                         The same rule as hasPaidFeatures() in
--                         supabase/functions/_shared/entitlements.ts: tier
--                         'pro' or 'voice', or pro_grant_until still in the
--                         future (referral reward 012, trial 024).
--   Storage bucket "receipts": private, 5 MB per file, JPEG, PNG or WebP.
--
-- Who can do what:
--   expenses SELECT, DELETE    own rows, always. People keep the right to
--                              see, export and remove their own data after
--                              a plan ends.
--   expenses INSERT, UPDATE    own rows, only with paid features. The app
--                              writes this table with the user's own token
--                              (no edge function), so the Pro check has to
--                              live here: calling the REST API directly
--                              unlocks nothing.
--   receipts bucket read, delete     own {user_id}/ folder, always.
--   receipts bucket upload, replace  own folder, paid features only, and
--                              only as {user_id}/{expense_id}.jpg for an
--                              expense the caller owns.
--   anon gets nothing.
--
-- Column privileges keep user_id, id, created_at and updated_at out of
-- reach: user_id comes from auth.uid() by default, and a trigger keeps the
-- row's identity fixed on update. receipt_path can only ever name the
-- row's own file ({user_id}/{id}.jpg), so a row can't point at someone
-- else's photo.
--
-- Account deletion: delete-account removes the rows and every file in the
-- user's receipts folder (and the rows also cascade from auth.users).
-- ============================================================


-- ------------------------------------------------------------
-- 1. Paid features check, for the policies below
--
-- SECURITY DEFINER so it can read the caller's profile row whatever the
-- profiles policies say. It takes no arguments and only ever looks at
-- auth.uid(), so nobody can use it to ask about another account.
-- profiles.user_id is text (002), hence the cast.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.caller_has_paid_features()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.profiles p
     WHERE p.user_id = auth.uid()::text
       AND (
             COALESCE(p.tier, 'free') IN ('pro', 'voice')
          OR (p.pro_grant_until IS NOT NULL AND p.pro_grant_until > now())
       )
  );
$$;

-- Policies run as the caller, so authenticated needs EXECUTE. Supabase
-- grants new public functions to anon by default, so revoke it by name.
REVOKE EXECUTE ON FUNCTION public.caller_has_paid_features() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.caller_has_paid_features() FROM anon;
GRANT  EXECUTE ON FUNCTION public.caller_has_paid_features() TO authenticated, service_role;


-- ------------------------------------------------------------
-- 2. The expenses table
--
-- Amounts are numeric(12,2), the same as the money on an invoice. The
-- limits are sanity checks, not business rules: no negative amounts,
-- nothing at or above ten million, and text short enough to show in a list.
-- gst_hst is the GST/HST paid; other_tax is PST, QST, RST and the like,
-- kept apart because only GST/HST goes into the GST/HST summary.
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.expenses (
  id           uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid          NOT NULL DEFAULT auth.uid() REFERENCES auth.users (id) ON DELETE CASCADE,
  date         date          NOT NULL,
  vendor       text,
  category     text,
  description  text,
  subtotal     numeric(12,2),
  gst_hst      numeric(12,2) NOT NULL DEFAULT 0,
  other_tax    numeric(12,2) NOT NULL DEFAULT 0,
  total        numeric(12,2) NOT NULL,
  currency     text          NOT NULL DEFAULT 'CAD',
  receipt_path text,
  created_at   timestamptz   NOT NULL DEFAULT now(),
  updated_at   timestamptz   NOT NULL DEFAULT now(),

  CONSTRAINT expenses_date_range
    CHECK (date BETWEEN DATE '2000-01-01' AND DATE '2099-12-31'),
  CONSTRAINT expenses_subtotal_range
    CHECK (subtotal IS NULL OR (subtotal >= 0 AND subtotal < 10000000)),
  CONSTRAINT expenses_gst_hst_range
    CHECK (gst_hst >= 0 AND gst_hst < 10000000),
  CONSTRAINT expenses_other_tax_range
    CHECK (other_tax >= 0 AND other_tax < 10000000),
  CONSTRAINT expenses_total_range
    CHECK (total >= 0 AND total < 10000000),
  CONSTRAINT expenses_vendor_length
    CHECK (vendor IS NULL OR char_length(vendor) <= 120),
  CONSTRAINT expenses_category_length
    CHECK (category IS NULL OR char_length(category) <= 60),
  CONSTRAINT expenses_description_length
    CHECK (description IS NULL OR char_length(description) <= 1000),
  CONSTRAINT expenses_currency_code
    CHECK (currency ~ '^[A-Z]{3}$'),
  CONSTRAINT expenses_receipt_path_own
    CHECK (receipt_path IS NULL OR receipt_path = user_id::text || '/' || id::text || '.jpg')
);

-- The app lists one user's expenses by date range.
CREATE INDEX IF NOT EXISTS expenses_user_date_idx
  ON public.expenses (user_id, date, id);


-- ------------------------------------------------------------
-- 3. Keep each row's identity fixed and updated_at current
--
-- Column privileges (step 5) already stop users changing id, user_id and
-- created_at. The trigger holds them for every caller anyway, so a row can
-- never move to another account or rename the photo it points at.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.expenses_before_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.id         := OLD.id;
  NEW.user_id    := OLD.user_id;
  NEW.created_at := OLD.created_at;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_expenses_before_update ON public.expenses;
CREATE TRIGGER trg_expenses_before_update
  BEFORE UPDATE ON public.expenses
  FOR EACH ROW
  EXECUTE FUNCTION public.expenses_before_update();


-- ------------------------------------------------------------
-- 4. Row level security
--
-- (SELECT auth.uid()) rather than auth.uid() lets Postgres work it out once
-- per query instead of once per row.
-- ------------------------------------------------------------
ALTER TABLE public.expenses ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS expenses_select_own ON public.expenses;
CREATE POLICY expenses_select_own ON public.expenses
  FOR SELECT
  TO authenticated
  USING (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS expenses_delete_own ON public.expenses;
CREATE POLICY expenses_delete_own ON public.expenses
  FOR DELETE
  TO authenticated
  USING (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS expenses_insert_own_paid ON public.expenses;
CREATE POLICY expenses_insert_own_paid ON public.expenses
  FOR INSERT
  TO authenticated
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND (SELECT public.caller_has_paid_features())
  );

DROP POLICY IF EXISTS expenses_update_own_paid ON public.expenses;
CREATE POLICY expenses_update_own_paid ON public.expenses
  FOR UPDATE
  TO authenticated
  USING (
    user_id = (SELECT auth.uid())
    AND (SELECT public.caller_has_paid_features())
  )
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND (SELECT public.caller_has_paid_features())
  );


-- ------------------------------------------------------------
-- 5. Grants
--
-- Supabase gives anon and authenticated every privilege on new tables by
-- default. Take them all back, then give authenticated only what the app
-- uses. INSERT leaves out receipt_path because the id (and so the photo
-- path) only exists once the row does: the app saves the row, uploads the
-- photo, then sets receipt_path with an UPDATE.
-- ------------------------------------------------------------
REVOKE ALL ON public.expenses FROM PUBLIC, anon, authenticated;
GRANT SELECT, DELETE ON public.expenses TO authenticated;
GRANT INSERT (date, vendor, category, description, subtotal, gst_hst, other_tax, total, currency)
  ON public.expenses TO authenticated;
GRANT UPDATE (date, vendor, category, description, subtotal, gst_hst, other_tax, total, currency, receipt_path)
  ON public.expenses TO authenticated;
GRANT ALL ON public.expenses TO service_role;


-- ------------------------------------------------------------
-- 6. Storage bucket for receipt photos
--
-- Private: photos are shown through short-lived signed URLs, never a
-- public link. The app shrinks each photo on the device and uploads a
-- JPEG, well under the 5 MB limit; PNG and WebP are allowed so a future
-- change of format doesn't need a migration.
-- ------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('receipts', 'receipts', false, 5242880, ARRAY['image/jpeg', 'image/png', 'image/webp'])
ON CONFLICT (id) DO UPDATE
  SET public             = false,
      file_size_limit    = EXCLUDED.file_size_limit,
      allowed_mime_types = EXCLUDED.allowed_mime_types;


-- ------------------------------------------------------------
-- 7. Storage policies, keyed by user id as in 023
--
-- Reading and deleting: anything in your own folder, with or without Pro.
-- Uploading and replacing (upload with upsert needs INSERT, UPDATE and
-- SELECT): Pro only, and only {your id}/{id of one of your expenses}.jpg.
-- ------------------------------------------------------------
DROP POLICY IF EXISTS "receipts_select_own_uid_folder" ON storage.objects;
DROP POLICY IF EXISTS "receipts_delete_own_uid_folder" ON storage.objects;
DROP POLICY IF EXISTS "receipts_insert_own_uid_folder" ON storage.objects;
DROP POLICY IF EXISTS "receipts_update_own_uid_folder" ON storage.objects;

CREATE POLICY "receipts_select_own_uid_folder"
  ON storage.objects FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'receipts'
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
  );

CREATE POLICY "receipts_delete_own_uid_folder"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'receipts'
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
  );

CREATE POLICY "receipts_insert_own_uid_folder"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'receipts'
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
    AND name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.jpg$'
    AND EXISTS (
      SELECT 1 FROM public.expenses e
       WHERE e.user_id = (SELECT auth.uid())
         AND e.id::text || '.jpg' = storage.filename(name)
    )
    AND (SELECT public.caller_has_paid_features())
  );

CREATE POLICY "receipts_update_own_uid_folder"
  ON storage.objects FOR UPDATE
  TO authenticated
  USING (
    bucket_id = 'receipts'
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
  )
  WITH CHECK (
    bucket_id = 'receipts'
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
    AND name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.jpg$'
    AND EXISTS (
      SELECT 1 FROM public.expenses e
       WHERE e.user_id = (SELECT auth.uid())
         AND e.id::text || '.jpg' = storage.filename(name)
    )
    AND (SELECT public.caller_has_paid_features())
  );
