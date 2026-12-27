-- Undo: restore client-photos storage bucket and RLS policies to the pre-migration state on main (supabase/round3.sql)
-- Manual rollback script only — kept in supabase/rollbacks/ so it is not auto-applied on push.

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'client-photos',
  'client-photos',
  true,
  NULL,
  NULL
)
ON CONFLICT (id) DO UPDATE
SET public = true,
    file_size_limit = NULL,
    allowed_mime_types = NULL;

DROP POLICY IF EXISTS "client_photos_owner_admin_select" ON storage.objects;

DROP POLICY IF EXISTS "public read client-photos" ON storage.objects;
CREATE POLICY "public read client-photos" ON storage.objects
  FOR SELECT
  USING (bucket_id = 'client-photos');

DROP POLICY IF EXISTS "client upload own client-photos" ON storage.objects;
CREATE POLICY "client upload own client-photos" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'client-photos'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS "client delete own client-photos" ON storage.objects;
CREATE POLICY "client delete own client-photos" ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'client-photos'
    AND (
      (storage.foldername(name))[1] = auth.uid()::text
      OR public.is_studio_admin()
    )
  );
