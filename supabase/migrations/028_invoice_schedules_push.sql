-- ============================================================================
-- 028: "Remind me to invoice" schedules and phone notifications (Web Push)
-- ============================================================================
--
-- invoice_schedules: "remind me to invoice <client> on the <day> of every
--   month, <lead_days> days ahead". The daily send-reminders run reads them
--   and sends the person a phone notification (or an email when they have
--   none). Nothing here ever sends an invoice: the person always makes and
--   sends it themselves.
--
-- push_subscriptions: one row per phone or browser that turned on
--   notifications. endpoint, p256dh and auth come from the browser's
--   PushManager; a push service answering 404 or 410 means the phone
--   unsubscribed, and send-reminders deletes the row.
--
-- Access: like receipts after migration 021, the browser never reads or
-- writes these tables directly. The invoice-schedules and push-subscriptions
-- edge functions check who is asking and use the service role, so RLS is on
-- with no policies (nothing gets through except the service role).
--
-- Both tables hang off auth.users with ON DELETE CASCADE, so deleting an
-- account removes its schedules and phones too.
--
-- Safe to run more than once.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.invoice_schedules (
  id                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            uuid        NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  client_name        text        NOT NULL,
  day_of_month       smallint    NOT NULL,
  lead_days          smallint    NOT NULL DEFAULT 5,
  timezone           text        NOT NULL DEFAULT 'UTC',
  active             boolean     NOT NULL DEFAULT true,
  last_lead_sent_on  date,
  last_due_sent_on   date,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT invoice_schedules_client_name_len CHECK (char_length(client_name) BETWEEN 1 AND 120),
  CONSTRAINT invoice_schedules_day_range       CHECK (day_of_month BETWEEN 1 AND 31),
  CONSTRAINT invoice_schedules_lead_range      CHECK (lead_days BETWEEN 0 AND 14),
  CONSTRAINT invoice_schedules_timezone_len    CHECK (char_length(timezone) BETWEEN 1 AND 64)
);

CREATE INDEX IF NOT EXISTS invoice_schedules_user_idx   ON public.invoice_schedules (user_id);
CREATE INDEX IF NOT EXISTS invoice_schedules_active_idx ON public.invoice_schedules (active) WHERE active;

CREATE TABLE IF NOT EXISTS public.push_subscriptions (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid        NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  endpoint     text        NOT NULL,
  p256dh       text        NOT NULL,
  auth         text        NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  CONSTRAINT push_subscriptions_endpoint_https CHECK (endpoint LIKE 'https://%' AND char_length(endpoint) < 1000),
  CONSTRAINT push_subscriptions_keys_len       CHECK (char_length(p256dh) < 200 AND char_length(auth) < 100)
);

-- One row per phone: subscribing again (or after a sign-in as someone else
-- on the same phone) updates the row instead of adding a second one.
CREATE UNIQUE INDEX IF NOT EXISTS push_subscriptions_endpoint_key ON public.push_subscriptions (endpoint);
CREATE INDEX IF NOT EXISTS push_subscriptions_user_idx ON public.push_subscriptions (user_id);

ALTER TABLE public.invoice_schedules  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.invoice_schedules  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.push_subscriptions FROM PUBLIC, anon, authenticated;
GRANT  ALL ON public.invoice_schedules  TO service_role;
GRANT  ALL ON public.push_subscriptions TO service_role;
