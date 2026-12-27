-- Harden client-photos storage bucket and RLS policies (idempotent)
-- Requires owner approval before applying to production project ibialnlmhcdinleajkud

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'client-photos',
  'client-photos',
  false,
  10485760,
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif']
)
ON CONFLICT (id) DO UPDATE
SET public = false,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "public read client-photos" ON storage.objects;
DROP POLICY IF EXISTS "client_photos_owner_admin_select" ON storage.objects;
CREATE POLICY "client_photos_owner_admin_select" ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'client-photos'
    AND (
      (storage.foldername(name))[1] = auth.uid()::text
      OR public.is_studio_admin()
    )
  );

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
