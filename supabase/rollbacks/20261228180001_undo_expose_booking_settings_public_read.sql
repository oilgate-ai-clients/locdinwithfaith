-- Rollback for 20261228180000_expose_booking_settings_public_read.sql (idempotent)
-- Restores site_settings_public_read to the exact 42-key policy from
-- 20261227190600_harden_site_settings_rls.sql (excluding booking_settings_json).

ALTER TABLE IF EXISTS public.site_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "site_settings_public_read" ON public.site_settings;

CREATE POLICY "site_settings_public_read" ON public.site_settings
  FOR SELECT TO anon, authenticated USING (
    key IN (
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
      'sms_notifications_live',
      'stripe_deposit_20_url',
      'stripe_deposit_50_url',
      'app_booking_rules_json',
      'app_business_json',
      'app_location_schedule_json',
      'app_payment_methods_json',
      'app_portfolio_json',
      'app_review_meta_json',
      'app_visibility_json',
      'brand_logo_key'
    )
    OR public.is_studio_admin()
  );
