-- ============================================================
-- Migration 029: GST/HST number and default payment terms on the profile
--
-- Run this ENTIRE file in Supabase Dashboard -> SQL Editor, after 028.
-- Safe to run again: every step checks before it changes anything.
--
-- What it adds:
--   profiles.tax_number          the business's GST/HST (or other tax)
--                                registration number. Printed on every
--                                invoice and quote PDF under the business
--                                details. Empty means nothing is printed.
--   profiles.payment_terms_days  default payment terms in days (0 = due on
--                                receipt, 14 = Net 14...). A new invoice
--                                starts with its due date this many days
--                                after the invoice date, and the PDF prints
--                                the terms. Empty (null) means no default,
--                                which is how every existing account starts,
--                                so nobody's invoices change until they
--                                choose terms in their profile.
--
-- Who can do what: unchanged. Profiles are written only by the profile edge
-- function (service role), which checks both values before saving.
--
-- Order: run this before deploying the updated profile function. The
-- function also copes if it runs first: it saves everything else and logs
-- that this migration is missing.
-- ============================================================

alter table public.profiles add column if not exists tax_number text;
alter table public.profiles add column if not exists payment_terms_days integer;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'profiles_tax_number_length'
  ) then
    alter table public.profiles
      add constraint profiles_tax_number_length check (tax_number is null or char_length(tax_number) <= 40);
  end if;
  if not exists (
    select 1 from pg_constraint where conname = 'profiles_payment_terms_days_range'
  ) then
    alter table public.profiles
      add constraint profiles_payment_terms_days_range check (payment_terms_days is null or payment_terms_days between 0 and 365);
  end if;
end $$;
