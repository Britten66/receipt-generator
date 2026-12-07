-- ============================================================
-- Migration 025: automatic invoice reminders and the trial-ending notice
--
-- Run this ENTIRE file in Supabase Dashboard -> SQL Editor, after 024.
-- Safe to run again: every step checks before it changes anything.
--
-- What it adds:
--   receipts.last_sent_to           who the invoice was last emailed to.
--                                   Reminders only ever go to this address,
--                                   so only invoices emailed from the app
--                                   get them. Written by send-invoice.
--   receipts.auto_reminder_count    automatic reminders sent so far (max 3).
--   receipts.last_auto_reminder_at  when the last one went out.
--   profiles.auto_reminders_enabled the user's on/off switch. Off by default.
--   public.trial_notices            one row per account that has been told
--                                   its Pro trial is ending, so it's told once.
--   A daily pg_cron job at 14:00 UTC that calls the send-reminders function.
--
-- ------------------------------------------------------------
-- ONE-TIME SETUP (before or after running this file)
--
-- This repo is public, so the project URL and the cron secret are never
-- written in SQL. The job reads both from Supabase Vault when it runs.
--
-- 1. Make a long random secret, for example: openssl rand -hex 32
--
-- 2. In the SQL Editor, store the project URL and that secret in Vault.
--    Type the real values in the editor only; never save them to a file:
--
--      select vault.create_secret('https://YOUR-PROJECT-REF.supabase.co', 'project_url');
--      select vault.create_secret('THE-RANDOM-SECRET', 'cron_secret');
--
--    To change one later: select vault.update_secret(id, 'new value')
--    using the id from vault.secrets.
--
-- 3. Give the function the same secret:
--    Dashboard -> Edge Functions -> Secrets -> add CRON_SECRET.
--
-- 4. If "create extension" below fails with a permissions error, enable
--    pg_cron (Integrations -> Cron) and pg_net (Database -> Extensions) in
--    the Dashboard instead, then run this file again.
--
-- To check it ran:   select * from cron.job_run_details order by start_time desc limit 5;
-- And the response:  select * from net._http_response order by created desc limit 5;
-- ============================================================


-- ------------------------------------------------------------
-- 1. Receipt columns
--
-- Users can't write receipts directly (migration 021 revoked it); only the
-- edge functions can, with the service role. The receipts function's
-- ALLOWED_FIELDS whitelist does not include these columns, so a user can't
-- point reminders at a new address or reset the count through the app either.
-- ------------------------------------------------------------
ALTER TABLE public.receipts
  ADD COLUMN IF NOT EXISTS last_sent_to          text,
  ADD COLUMN IF NOT EXISTS auto_reminder_count   int NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_auto_reminder_at timestamptz;

-- The daily job only ever looks at sent, emailed, untrashed invoices, so a
-- partial index keeps the scan small no matter how many drafts and paid
-- invoices pile up.
CREATE INDEX IF NOT EXISTS idx_receipts_auto_reminder_candidates
  ON public.receipts (user_id, due_by)
  WHERE document_type = 'invoice'
    AND status = 'sent'
    AND deleted_at IS NULL
    AND last_sent_to IS NOT NULL;


-- ------------------------------------------------------------
-- 2. Profile switch
--
-- A plain user preference, so it is deliberately NOT in the protected list
-- of protect_profile_columns() (migration 021). Turning it on doesn't grant
-- anything: send-reminders checks paid access every time it runs, so a free
-- user who flips it through the REST API still gets no reminders.
-- ------------------------------------------------------------
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS auto_reminders_enabled boolean NOT NULL DEFAULT false;


-- ------------------------------------------------------------
-- 3. Trial notices
--
-- Service role only: RLS is on and there are no policies, so signed-in users
-- can neither read nor write it. The REVOKE also takes away the default
-- table grants, so it doesn't even show up in the public API.
-- ON DELETE CASCADE: deleting an account (delete-account removes the
-- profile) removes its notice record too.
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.trial_notices (
  user_id     text PRIMARY KEY REFERENCES public.profiles (user_id) ON DELETE CASCADE,
  notified_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.trial_notices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.trial_notices FROM anon, authenticated;


-- ------------------------------------------------------------
-- 4. Daily schedule
--
-- Follows Supabase's documented pattern for calling an Edge Function on a
-- schedule (pg_cron runs the job, pg_net makes the HTTP call, Vault holds
-- the URL and the secret).
--
-- 14:00 UTC is 6 a.m. to 11:30 a.m. across Canadian time zones, so reminders
-- land in the morning, and the UTC date is everyone's local date at that time
-- (send-reminders relies on that when it compares due dates).
--
-- The secret goes in the x-cron-secret header and send-reminders compares it
-- in constant time. Supabase notes that pg_net keeps queued request headers
-- in net.http_request_queue until the request is sent, so only give database
-- logins to people you'd trust with this secret.
--
-- timeout_milliseconds: pg_net gives up after 2 seconds by default, and a run
-- that sends emails takes longer. send-reminders stops starting new sends
-- after 100 seconds, so 150 seconds covers it.
-- ------------------------------------------------------------
CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;
CREATE EXTENSION IF NOT EXISTS pg_net  WITH SCHEMA extensions;

GRANT USAGE ON SCHEMA cron TO postgres;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA cron TO postgres;

-- Re-running this file replaces the job instead of adding a second one.
SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname = 'send-reminders-daily';

SELECT cron.schedule(
  'send-reminders-daily',
  '0 14 * * *',
  $$
  SELECT net.http_post(
    url := (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'project_url') || '/functions/v1/send-reminders',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'cron_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 150000
  ) AS request_id;
  $$
);
