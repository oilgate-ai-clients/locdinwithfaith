-- Loc'd In with Faith — Decisions Hub public read keys migration (2026-12-21, idempotent)
-- Project: ibialnlmhcdinleajkud

ALTER TABLE IF EXISTS public.site_settings ENABLE ROW LEVEL SECURITY;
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
