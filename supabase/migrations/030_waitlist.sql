-- ============================================================
-- Migration 030: waitlist for features that are not out yet
--
-- Run this ENTIRE file in Supabase Dashboard -> SQL Editor, after 029.
-- Safe to run again: every step checks before it changes anything.
--
-- What it adds:
--   public.waitlist_signups   one row per email per feature. The first
--                             feature is "voice" (filling in an invoice by
--                             speaking), from the form on /voice-invoicing.
--
--   Each row keeps the consent evidence CASL asks for: the exact words the
--   person agreed to (consent_text), when (consent_at) and on which page
--   (source_page). The email is stored lowercase. Signing up again for the
--   same feature updates the consent time instead of adding a row.
--
-- Who can do what:
--   Nobody from the browser. RLS is on with no policies, and the browser
--   roles have no table rights. Only the waitlist edge function writes here,
--   with the service role. Read it in the dashboard when the feature ships,
--   and include an unsubscribe link in that one announcement email.
-- ============================================================

create table if not exists public.waitlist_signups (
  id           uuid primary key default gen_random_uuid(),
  email        text not null check (char_length(email) between 3 and 254),
  topic        text not null check (topic in ('voice')),
  consent_text text not null check (char_length(consent_text) <= 500),
  consent_at   timestamptz not null default now(),
  source_page  text check (source_page is null or char_length(source_page) <= 200),
  created_at   timestamptz not null default now(),
  unique (email, topic)
);

alter table public.waitlist_signups enable row level security;
revoke all on public.waitlist_signups from anon, authenticated;

-- The function's spam check counts recent rows.
create index if not exists waitlist_signups_created_at_idx on public.waitlist_signups (created_at);
