-- ============================================================
-- Migration 031: delete waitlist signups after 12 months
--
-- Run this ENTIRE file in Supabase Dashboard -> SQL Editor, after 030.
-- Safe to run again: re-running replaces the job instead of adding a
-- second one.
--
-- Why: the privacy policy (section 11) promises a waitlist signup is kept
-- only until the one email about that feature goes out, and never more
-- than 12 months after the person last joined. PIPEDA expects personal
-- information to be kept only as long as its purpose needs. Deleting the
-- list after the email is sent is a manual step when the feature ships;
-- this job makes the 12 month limit hold even if that step is missed.
--
-- What it adds:
--   A daily pg_cron job at 14:30 UTC (half an hour after send-reminders)
--   that deletes rows in public.waitlist_signups whose consent_at is more
--   than 12 months old. consent_at moves forward when someone joins again,
--   so the 12 months count from the last time they asked.
--
-- It runs plain SQL as the database owner: no Vault secrets, no network
-- call, nothing for the browser to reach.
--
-- To check it ran:  select * from cron.job_run_details
--                   where jobid = (select jobid from cron.job where jobname = 'waitlist-retention-daily')
--                   order by start_time desc limit 5;
-- ============================================================

-- pg_cron is already on from migration 025; this is a no-op if so.
CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;

SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname = 'waitlist-retention-daily';

SELECT cron.schedule(
  'waitlist-retention-daily',
  '30 14 * * *',
  $$ DELETE FROM public.waitlist_signups WHERE consent_at < now() - interval '12 months' $$
);
