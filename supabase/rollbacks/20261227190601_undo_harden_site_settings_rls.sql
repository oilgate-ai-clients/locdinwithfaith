-- Rollback for 20261227190600_harden_site_settings_rls.sql (idempotent)
-- Restores the exact public.site_settings SELECT policies present on main:
--   1. "public read settings" (from supabase/round6-ux.sql)
--   2. "public read stripe payment links" (from supabase/round7-booking-calendar.sql)
--   3. "site_settings_public_read" (from supabase/migrations/20261221_faith_decisions_hub.sql)

ALTER TABLE IF EXISTS public.site_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "site_settings_public_read" ON public.site_settings;
DROP POLICY IF EXISTS "public read settings" ON public.site_settings;
DROP POLICY IF EXISTS "public read stripe payment links" ON public.site_settings;

CREATE POLICY "public read settings" ON public.site_settings
  FOR SELECT USING (key IN (
    'active_logo',
    'cal_com_url',
    'cal_slug_retwist',
    'cal_slug_all3',
    'cal_slug_reattach',
    'cal_slug_mobile',
    'pay_cashapp',
    'pay_venmo',
    'pay_zelle',
    'pay_applepay',
    'pay_other',
    'deposit_retwist',
    'deposit_all3',
    'deposit_reattach',
    'deposit_mobile',
    'round3_schema_ready',
    'real_site_schema_ready',
    'round5_repair_schema_ready',
    'round6_ux_schema_ready',
    'studio_hours_json',
    'services_json',
    'hair_photo_policy',
    'brand_icon_urls',
    'reel_url_1',
    'reel_url_2',
    'reel_url_3',
    'reel_url_4',
    'personal_url_1',
    'personal_url_2',
    'personal_url_3',
    'personal_url_4',
    'sms_notifications_live'
  ));

CREATE POLICY "public read stripe payment links" ON public.site_settings
  FOR SELECT TO anon, authenticated
  USING (key IN ('stripe_deposit_20_url', 'stripe_deposit_50_url'));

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
      'app_decisions_json',
      'active_logo',
      'brand_logo_key',
      'deposit_retwist',
      'deposit_all3',
      'deposit_reattach',
      'deposit_mobile'
    )
    OR public.is_studio_admin()
  );
