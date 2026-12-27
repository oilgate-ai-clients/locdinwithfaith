-- Harden public.site_settings SELECT RLS policies (2026-12-27, idempotent)
-- Consolidates public read policies into a single policy that keeps all public
-- web site, Expo app, and Stripe deposit link settings readable by anon and
-- authenticated visitors while restricting private/admin-only keys (such as
-- app_decisions_json) to public.is_studio_admin().

ALTER TABLE IF EXISTS public.site_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "public read settings" ON public.site_settings;
DROP POLICY IF EXISTS "public read stripe payment links" ON public.site_settings;
DROP POLICY IF EXISTS "site_settings_public_read" ON public.site_settings;

CREATE POLICY "site_settings_public_read" ON public.site_settings
  FOR SELECT TO anon, authenticated USING (
    key IN (
      -- Expo app & shared public catalog/branding settings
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
      'deposit_mobile',
      -- Public Stripe deposit links & payment display configuration
      'stripe_deposit_20_url',
      'stripe_deposit_50_url',
      'stripe_publishable_key',
      'stripe_payment_intent_endpoint',
      'paypal_client_id',
      'universal_payments_wallets_json',
      'pay_cashapp',
      'pay_venmo',
      'pay_zelle',
      'pay_applepay',
      'pay_other',
      -- Public web site booking, media, and schema readiness settings
      'booking_settings_json',
      'cal_com_url',
      'cal_slug_retwist',
      'cal_slug_all3',
      'cal_slug_reattach',
      'cal_slug_mobile',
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
      'round3_schema_ready',
      'real_site_schema_ready',
      'round5_repair_schema_ready',
      'round6_ux_schema_ready'
    )
    OR key LIKE 'stripe_deposit_%'
    OR key LIKE 'stripe_payment_link%'
    OR public.is_studio_admin()
  );
