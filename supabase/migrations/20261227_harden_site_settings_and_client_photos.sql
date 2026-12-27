-- Loc'd In with Faith — Harden site_settings RLS & constrain client_photos.public_url (2026-12-27, idempotent)
-- Project: ibialnlmhcdinleajkud

ALTER TABLE IF EXISTS public.site_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "public read settings" ON public.site_settings;
DROP POLICY IF EXISTS "public read stripe payment links" ON public.site_settings;
DROP POLICY IF EXISTS "site_settings_public_read" ON public.site_settings;

CREATE POLICY "site_settings_public_read" ON public.site_settings
  FOR SELECT USING (
    key IN (
      'services_json',
      'studio_hours_json',
      'app_booking_rules_json',
      'app_business_json',
      'app_location_schedule_json',
      'app_payment_methods_json',
      'app_portfolio_json',
      'app_review_meta_json',
      'app_visibility_json',
      'active_logo',
      'brand_logo_key',
      'deposit_retwist',
      'deposit_all3',
      'deposit_reattach',
      'deposit_mobile'
    )
    OR public.is_studio_admin()
  );

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'client_photos'
      AND column_name = 'public_url'
  ) THEN
    UPDATE public.client_photos
    SET public_url = ''
    WHERE public_url <> ''
      AND public_url !~ '^https://ibialnlmhcdinleajkud\.supabase\.co/storage/v1/';

    ALTER TABLE public.client_photos
      DROP CONSTRAINT IF EXISTS client_photos_public_url_check;

    ALTER TABLE public.client_photos
      ADD CONSTRAINT client_photos_public_url_check
      CHECK (
        public_url = ''
        OR public_url ~ '^https://ibialnlmhcdinleajkud\.supabase\.co/storage/v1/'
      );
  END IF;
END $$;
