-- Loc'd In with Faith (ibialnlmhcdinleajkud) cutover migration (idempotent)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bookings_status_check') THEN
    ALTER TABLE public.bookings DROP CONSTRAINT bookings_status_check;
  END IF;
  ALTER TABLE public.bookings
    ADD CONSTRAINT bookings_status_check
    CHECK (status IN ('pending_deposit', 'confirmed', 'completed', 'cancelled', 'no_show'));
END $$;

ALTER TABLE IF EXISTS public.studio_admins ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "studio_admins_select" ON public.studio_admins;
DROP POLICY IF EXISTS "studio_admins_insert" ON public.studio_admins;
DROP POLICY IF EXISTS "studio_admins_update" ON public.studio_admins;
DROP POLICY IF EXISTS "studio_admins_delete" ON public.studio_admins;
CREATE POLICY "studio_admins_select" ON public.studio_admins FOR SELECT USING (public.is_studio_admin());
CREATE POLICY "studio_admins_insert" ON public.studio_admins FOR INSERT WITH CHECK (public.is_studio_admin());
CREATE POLICY "studio_admins_update" ON public.studio_admins FOR UPDATE USING (public.is_studio_admin()) WITH CHECK (public.is_studio_admin());
CREATE POLICY "studio_admins_delete" ON public.studio_admins FOR DELETE USING (public.is_studio_admin());

ALTER TABLE IF EXISTS public.site_settings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "site_settings_public_read" ON public.site_settings;
CREATE POLICY "site_settings_public_read" ON public.site_settings
  FOR SELECT USING (
    key IN ('services_json','studio_hours_json','app_booking_rules_json','app_business_json','app_location_schedule_json','app_payment_methods_json','app_portfolio_json','app_review_meta_json','deposit_retwist','deposit_all3','deposit_reattach','deposit_mobile')
    OR public.is_studio_admin()
  );

UPDATE public.site_settings
SET value = (
  SELECT jsonb_agg(elem ORDER BY CASE WHEN elem->>'key' = 'all3' THEN 999 ELSE ord END)::text
  FROM jsonb_array_elements(value::jsonb) WITH ORDINALITY AS t(elem, ord)
), updated_at = now()
WHERE key = 'services_json' AND value IS NOT NULL AND jsonb_typeof(value::jsonb) = 'array';

CREATE TABLE IF NOT EXISTS public.client_photos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  storage_path text NOT NULL,
  caption text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.client_photos ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "client_photos_own_read" ON public.client_photos;
DROP POLICY IF EXISTS "client_photos_own_insert" ON public.client_photos;
DROP POLICY IF EXISTS "client_photos_admin_all" ON public.client_photos;
CREATE POLICY "client_photos_own_read" ON public.client_photos FOR SELECT USING (auth.uid() = user_id OR public.is_studio_admin());
CREATE POLICY "client_photos_own_insert" ON public.client_photos FOR INSERT WITH CHECK (auth.uid() = user_id);
CREATE POLICY "client_photos_admin_all" ON public.client_photos FOR ALL USING (public.is_studio_admin()) WITH CHECK (public.is_studio_admin());

INSERT INTO storage.buckets (id, name, public) VALUES ('client-photos', 'client-photos', false) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.client_verifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  booking_id text,
  provider text NOT NULL DEFAULT 'didit',
  status text NOT NULL DEFAULT 'pending',
  session_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.client_verifications ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "client_verifications_admin_all" ON public.client_verifications;
CREATE POLICY "client_verifications_admin_all" ON public.client_verifications FOR ALL USING (public.is_studio_admin()) WITH CHECK (public.is_studio_admin());
