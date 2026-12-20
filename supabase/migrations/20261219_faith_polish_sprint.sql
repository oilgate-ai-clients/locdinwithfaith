-- Loc'd In with Faith — Full Polish & Feature Sprint migration (2026-12-19, idempotent)
-- Project: ibialnlmhcdinleajkud

-- 1. Extend public-readable site_settings keys to include active_logo and public visibility toggles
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
      'active_logo',
      'deposit_retwist',
      'deposit_all3',
      'deposit_reattach',
      'deposit_mobile'
    )
    OR public.is_studio_admin()
  );

-- 2. Allow studio admins to update client notification preferences on client_profiles
ALTER TABLE IF EXISTS public.client_profiles ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "client_profiles_admin_update" ON public.client_profiles;
CREATE POLICY "client_profiles_admin_update" ON public.client_profiles
  FOR UPDATE TO authenticated
  USING (public.is_studio_admin())
  WITH CHECK (public.is_studio_admin());

-- 3. Safely pin All 3 (Best Value) last in services_json (idempotent, null-safe, malformed-JSON safe)
DO $$
DECLARE
  v_raw text;
  v_parsed jsonb;
  v_sorted jsonb;
BEGIN
  SELECT value INTO v_raw FROM public.site_settings WHERE key = 'services_json';
  IF v_raw IS NULL OR v_raw = '' THEN
    RETURN;
  END IF;
  BEGIN
    v_parsed := v_raw::jsonb;
  EXCEPTION WHEN others THEN
    RETURN;
  END;
  IF jsonb_typeof(v_parsed) <> 'array' OR jsonb_array_length(v_parsed) = 0 THEN
    RETURN;
  END IF;
  SELECT COALESCE(jsonb_agg(elem ORDER BY CASE WHEN elem->>'key' = 'all3' THEN 999 ELSE ord END), '[]'::jsonb)
    INTO v_sorted
  FROM jsonb_array_elements(v_parsed) WITH ORDINALITY AS t(elem, ord);

  IF v_sorted IS DISTINCT FROM v_parsed THEN
    UPDATE public.site_settings
       SET value = v_sorted::text,
           updated_at = now()
     WHERE key = 'services_json';
  END IF;
END $$;
