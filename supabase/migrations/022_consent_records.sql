-- ============================================================
-- Migration 022: keep a provable record of what each user agreed to
--
-- Run this in the Supabase SQL Editor (Dashboard > SQL Editor) before
-- deploying the frontend and the updated profile edge function. It can run
-- before or after 021; the two triggers touch different columns.
--
-- Why: 006 stored only a timestamp (terms_agreed_at) and a yes/no
-- (email_marketing_ok). Under CASL the sender has to prove express
-- consent, which means knowing the exact wording the person saw, when,
-- and where. And a Terms acceptance means little without knowing which
-- version of the Terms it was. These columns hold that record, and the
-- trigger below stops users from editing it after the fact.
--
-- Existing rows are left NULL on purpose. Nobody is backfilled as having
-- seen wording or versions they never saw. Users who accepted under 006
-- keep terms_agreed_at and are not re-prompted until the policy version
-- changes (see frontend/src/features/consent/legalVersions.js).
--
-- email_marketing_ok on rows created before this migration came from a
-- pre-checked box, which CASL does not treat as express consent. Marketing
-- sends should key off marketing_consent = true, not email_marketing_ok.
-- ============================================================

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS terms_version                  text        DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS privacy_version                text        DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS terms_accepted_at              timestamptz DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS age_attested_at                timestamptz DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS marketing_consent              boolean     DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS marketing_consent_at           timestamptz DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS marketing_consent_wording      text        DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS marketing_consent_source       text        DEFAULT NULL,
  -- Set when a user withdraws. Kept separate from marketing_consent_at so
  -- the original opt-in record survives a later withdrawal.
  ADD COLUMN IF NOT EXISTS marketing_consent_withdrawn_at timestamptz DEFAULT NULL,
  -- Mirrors the cookie banner's analytics choice for signed-in users, so
  -- server-side PostHog events are only sent when this is true. Off by
  -- default for everyone, matching the banner (Quebec Law 25 s.8.1).
  ADD COLUMN IF NOT EXISTS analytics_consent              boolean     NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS analytics_consent_at           timestamptz DEFAULT NULL;


-- ------------------------------------------------------------
-- Consent integrity trigger
--
-- RLS lets users update their own profile row, and anyone with the public
-- anon key plus their own JWT can do that straight through PostgREST,
-- skipping the profile edge function's checks. Consent records are only
-- worth something if users cannot backdate or erase them that way, so for
-- the 'authenticated' and 'anon' roles this trigger:
--   - stamps every consent timestamp with the database clock, ignoring
--     whatever time the client sent
--   - stamps terms_accepted_at only when the accepted terms or privacy
--     version actually changes, and never lets a version be cleared
--   - stamps age_attested_at only when a new attestation is sent, and
--     never lets it be cleared
--   - lets marketing_consent_at, _wording and _source change only together
--     with marketing_consent itself, requires wording for a yes, and on a
--     withdrawal (yes to no) keeps the original opt-in record and sets
--     marketing_consent_withdrawn_at instead
--   - stamps analytics_consent_at only when analytics_consent changes
--
-- service_role (edge functions using the service key, such as unsubscribe)
-- and postgres (the SQL Editor) are not those roles, so they are not
-- affected. The function must stay SECURITY INVOKER: as SECURITY DEFINER,
-- current_user would be the owner and the check would never fire.
--
-- Named trg_profiles_consent_integrity so it cannot clash with 021's
-- trg_protect_profile_columns. Postgres runs BEFORE triggers in name order;
-- the two cover separate columns, so the order does not matter.
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.profiles_consent_integrity()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  o_terms_version   text;
  o_privacy_version text;
  o_terms_accepted  timestamptz;
  o_terms_agreed    timestamptz;
  o_age             timestamptz;
  o_mc              boolean;
  o_mc_at           timestamptz;
  o_mc_wording      text;
  o_mc_source       text;
  o_mc_withdrawn    timestamptz;
  -- A new row starts with analytics off (the column default), so an insert
  -- carrying false is not a change worth stamping.
  o_ac              boolean := false;
  o_ac_at           timestamptz;
BEGIN
  IF current_user NOT IN ('authenticated', 'anon') THEN
    RETURN NEW;
  END IF;

  -- On INSERT there is no previous record, so everything compares to NULL.
  IF TG_OP = 'UPDATE' THEN
    o_terms_version   := OLD.terms_version;
    o_privacy_version := OLD.privacy_version;
    o_terms_accepted  := OLD.terms_accepted_at;
    o_terms_agreed    := OLD.terms_agreed_at;
    o_age             := OLD.age_attested_at;
    o_mc              := OLD.marketing_consent;
    o_mc_at           := OLD.marketing_consent_at;
    o_mc_wording      := OLD.marketing_consent_wording;
    o_mc_source       := OLD.marketing_consent_source;
    o_mc_withdrawn    := OLD.marketing_consent_withdrawn_at;
    o_ac              := OLD.analytics_consent;
    o_ac_at           := OLD.analytics_consent_at;
  END IF;

  -- Terms and privacy acceptance
  NEW.terms_version   := COALESCE(NEW.terms_version, o_terms_version);
  NEW.privacy_version := COALESCE(NEW.privacy_version, o_privacy_version);

  IF NEW.terms_version IS DISTINCT FROM o_terms_version
     OR NEW.privacy_version IS DISTINCT FROM o_privacy_version THEN
    NEW.terms_accepted_at := pg_catalog.now();
    NEW.terms_agreed_at   := pg_catalog.now();
  ELSE
    NEW.terms_accepted_at := o_terms_accepted;
    -- The pre-022 flow sets terms_agreed_at with no version. Allow that
    -- once, at server time, and freeze it afterwards.
    IF o_terms_agreed IS NULL AND NEW.terms_agreed_at IS NOT NULL THEN
      NEW.terms_agreed_at := pg_catalog.now();
    ELSE
      NEW.terms_agreed_at := o_terms_agreed;
    END IF;
  END IF;

  -- Age and business-use attestation
  IF NEW.age_attested_at IS NOT NULL AND NEW.age_attested_at IS DISTINCT FROM o_age THEN
    NEW.age_attested_at := pg_catalog.now();
  ELSE
    NEW.age_attested_at := o_age;
  END IF;

  -- Marketing consent
  IF NEW.marketing_consent IS NOT NULL AND NEW.marketing_consent IS DISTINCT FROM o_mc THEN
    IF o_mc IS TRUE AND NEW.marketing_consent IS FALSE THEN
      -- Withdrawal: keep the opt-in evidence, record when it ended.
      NEW.marketing_consent_at           := o_mc_at;
      NEW.marketing_consent_wording      := o_mc_wording;
      NEW.marketing_consent_source       := o_mc_source;
      NEW.marketing_consent_withdrawn_at := pg_catalog.now();
    ELSE
      IF NEW.marketing_consent IS TRUE AND NEW.marketing_consent_wording IS NULL THEN
        RAISE EXCEPTION 'marketing_consent_wording is required when marketing_consent is true';
      END IF;
      IF pg_catalog.length(NEW.marketing_consent_wording) > 500 THEN
        RAISE EXCEPTION 'marketing_consent_wording is too long';
      END IF;
      IF NEW.marketing_consent_source IS NOT NULL
         AND NEW.marketing_consent_source NOT IN ('signup', 'reprompt', 'settings', 'unsubscribe') THEN
        RAISE EXCEPTION 'invalid marketing_consent_source';
      END IF;
      NEW.marketing_consent_at           := pg_catalog.now();
      NEW.marketing_consent_withdrawn_at := o_mc_withdrawn;
    END IF;
  ELSE
    NEW.marketing_consent              := o_mc;
    NEW.marketing_consent_at           := o_mc_at;
    NEW.marketing_consent_wording      := o_mc_wording;
    NEW.marketing_consent_source       := o_mc_source;
    NEW.marketing_consent_withdrawn_at := o_mc_withdrawn;
  END IF;

  -- Analytics consent
  NEW.analytics_consent := COALESCE(NEW.analytics_consent, o_ac);
  IF NEW.analytics_consent IS DISTINCT FROM o_ac THEN
    NEW.analytics_consent_at := pg_catalog.now();
  ELSE
    NEW.analytics_consent_at := o_ac_at;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_profiles_consent_integrity ON public.profiles;
CREATE TRIGGER trg_profiles_consent_integrity
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.profiles_consent_integrity();
