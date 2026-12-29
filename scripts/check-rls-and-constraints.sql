-- Verification script for 20261227190600_harden_site_settings_rls.sql
-- Safe to run against a staging/local Postgres database: all mutations are rolled back.

BEGIN;

-- 1. Confirm pg_policies has ONLY "site_settings_public_read" for SELECT on public.site_settings
DO $$
DECLARE
  v_select_policies text[];
  v_qual text;
BEGIN
  SELECT array_agg(policyname ORDER BY policyname)
    INTO v_select_policies
  FROM pg_policies
  WHERE schemaname = 'public'
    AND tablename = 'site_settings'
    AND cmd = 'SELECT';

  IF v_select_policies IS DISTINCT FROM ARRAY['site_settings_public_read'] THEN
    RAISE EXCEPTION 'Expected only ["site_settings_public_read"] SELECT policy on public.site_settings, found: %', v_select_policies;
  END IF;

  SELECT qual
    INTO v_qual
  FROM pg_policies
  WHERE schemaname = 'public'
    AND tablename = 'site_settings'
    AND policyname = 'site_settings_public_read';

  IF position('app_decisions_json' IN COALESCE(v_qual, '')) > 0 THEN
    RAISE EXCEPTION 'site_settings_public_read must NOT expose app_decisions_json to anonymous readers';
  END IF;

  IF position('stripe_publishable_key' IN COALESCE(v_qual, '')) > 0
     OR position('stripe_payment_intent_endpoint' IN COALESCE(v_qual, '')) > 0
     OR position('paypal_client_id' IN COALESCE(v_qual, '')) > 0
     OR position('universal_payments_wallets_json' IN COALESCE(v_qual, '')) > 0
     OR position('booking_settings_json' IN COALESCE(v_qual, '')) > 0 THEN
    RAISE EXCEPTION 'site_settings_public_read must NOT expose keys that main keeps private';
  END IF;

  IF position('stripe_deposit_20_url' IN COALESCE(v_qual, '')) = 0
     OR position('stripe_deposit_50_url' IN COALESCE(v_qual, '')) = 0 THEN
    RAISE EXCEPTION 'site_settings_public_read must keep Stripe deposit links readable';
  END IF;
END $$;

-- 2. Seed test rows for private and public keys (rolled back at end of transaction)
INSERT INTO public.site_settings (key, value)
VALUES
  ('app_decisions_json', '{"notes":"internal admin test"}'),
  ('stripe_publishable_key', 'pk_test_private_check'),
  ('stripe_payment_intent_endpoint', 'https://example.invalid/payment-intent'),
  ('paypal_client_id', 'paypal_test_private_check'),
  ('universal_payments_wallets_json', '{}'),
  ('stripe_deposit_20_url', 'https://buy.stripe.com/test_20'),
  ('stripe_deposit_50_url', 'https://buy.stripe.com/test_50'),
  ('services_json', '[]'),
  ('studio_hours_json', '{}')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;

-- 3. Confirm anon cannot read app_decisions_json or private payment/wallet keys, while public keys remain readable
SET LOCAL ROLE anon;
DO $$
DECLARE
  v_private_count integer;
  v_public_count integer;
BEGIN
  SELECT count(*) INTO v_private_count
  FROM public.site_settings
  WHERE key IN (
    'app_decisions_json',
    'stripe_publishable_key',
    'stripe_payment_intent_endpoint',
    'paypal_client_id',
    'universal_payments_wallets_json'
  );

  IF v_private_count <> 0 THEN
    RAISE EXCEPTION 'Expected anon to read 0 rows for private keys, got %', v_private_count;
  END IF;

  SELECT count(*) INTO v_public_count
  FROM public.site_settings
  WHERE key IN (
    'stripe_deposit_20_url',
    'stripe_deposit_50_url',
    'services_json',
    'studio_hours_json'
  );

  IF v_public_count <> 4 THEN
    RAISE EXCEPTION 'Expected anon to read all 4 public test keys (including Stripe deposit links), got %', v_public_count;
  END IF;
END $$;
RESET ROLE;

ROLLBACK;
