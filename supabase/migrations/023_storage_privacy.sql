-- ============================================================
-- Migration 023: storage privacy and deletion follow-up
-- Run in Supabase Dashboard > SQL Editor
--
-- 1. deletion_failures: where delete-account records a step that
--    failed at a third party (Stripe, Storage, PostHog), so it can
--    be finished by hand. Stores user_id, step, the exact leftover
--    (target: Stripe customer/subscription id, storage path, PostHog
--    distinct id) and the error text. Once the profile is deleted the
--    target exists nowhere else, so it has to be kept here. Delete a
--    row once the step is done; there is no reason to keep it after.
--
-- 1b. deletion_list_storage_objects(bucket, folder): lets
--    delete-account see who owns each file before removing it. The
--    Storage list API doesn't return the owner, and the legacy email
--    folders can collide (a.b@x.com and a_b@x.com both sanitise to
--    a_b_x_com), so ownership is checked against owner_id. Service
--    role only.
--
-- 2. logos bucket policies keyed by user id. New uploads go to
--    {user_id}/logo and {user_id}/avatar instead of a folder named
--    after the user's email. The old dashboard-made policies may
--    only allow the email folder, so these add (policies are OR'd)
--    the id folder. Each user can only touch their own folder.
--
-- The logos bucket stays PUBLIC on purpose: logo URLs are embedded
-- in invoice PDFs and emails that the user's clients open without
-- an InvoicePrepper login. Migration 007 already removed the broad
-- SELECT policy, so the bucket can't be listed; files are reachable
-- only by exact URL.
-- ============================================================

-- 1. deletion_failures
CREATE TABLE IF NOT EXISTS public.deletion_failures (
  id          bigserial PRIMARY KEY,
  user_id     text        NOT NULL,
  step        text        NOT NULL,
  target      text,
  error       text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz
);

CREATE INDEX IF NOT EXISTS deletion_failures_unresolved_idx
  ON public.deletion_failures (created_at) WHERE resolved_at IS NULL;

-- RLS on with no policies: only the service role (delete-account and
-- the dashboard) can read or write it.
ALTER TABLE public.deletion_failures ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.deletion_failures FROM anon, authenticated;

-- In case an earlier draft of this table was created without target.
ALTER TABLE public.deletion_failures ADD COLUMN IF NOT EXISTS target text;

-- 1b. Ownership-aware file listing for delete-account.
CREATE OR REPLACE FUNCTION public.deletion_list_storage_objects(p_bucket text, p_folder text)
RETURNS TABLE (name text, owner_id text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = storage, pg_temp
AS $$
  SELECT o.name, COALESCE(o.owner_id, o.owner::text) AS owner_id
  FROM storage.objects o
  WHERE o.bucket_id = p_bucket
    AND COALESCE(p_folder, '') <> ''   -- never the bucket root
    AND (storage.foldername(o.name))[1] = p_folder;
$$;

REVOKE ALL ON FUNCTION public.deletion_list_storage_objects(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.deletion_list_storage_objects(text, text) TO service_role;

-- 2. logos: own-folder policies by auth.uid()
DROP POLICY IF EXISTS "logos_insert_own_uid_folder" ON storage.objects;
DROP POLICY IF EXISTS "logos_update_own_uid_folder" ON storage.objects;
DROP POLICY IF EXISTS "logos_delete_own_uid_folder" ON storage.objects;
DROP POLICY IF EXISTS "logos_select_own_uid_folder" ON storage.objects;

CREATE POLICY "logos_insert_own_uid_folder"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'logos'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

CREATE POLICY "logos_update_own_uid_folder"
  ON storage.objects FOR UPDATE
  TO authenticated
  USING (
    bucket_id = 'logos'
    AND (storage.foldername(name))[1] = auth.uid()::text
  )
  WITH CHECK (
    bucket_id = 'logos'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

CREATE POLICY "logos_delete_own_uid_folder"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'logos'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

-- upload(..., { upsert: true }) needs to read the existing object to
-- overwrite it. Scoped to the user's own folder, so this does not bring
-- back the bucket-wide listing that 007 removed.
CREATE POLICY "logos_select_own_uid_folder"
  ON storage.objects FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'logos'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );
