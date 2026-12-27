-- Verification script for 20261227_harden_site_settings_and_client_photos.sql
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
END $$;

-- 2. Confirm anon cannot read app_decisions_json even when a row exists
INSERT INTO public.site_settings (key, value)
VALUES ('app_decisions_json', '{"notes":"internal admin handoff test"}')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;

SET LOCAL ROLE anon;
DO $$
DECLARE
  v_count integer;
BEGIN
  SELECT count(*) INTO v_count
  FROM public.site_settings
  WHERE key = 'app_decisions_json';

  IF v_count <> 0 THEN
    RAISE EXCEPTION 'Expected anon to read 0 rows for app_decisions_json, got %', v_count;
  END IF;
END $$;
RESET ROLE;

-- 3. Confirm client_photos_public_url_check rejects untrusted URLs and allows '' or project storage URLs
DO $$
DECLARE
  v_has_public_url boolean;
  v_user_id uuid;
  v_rejected boolean := false;
BEGIN
  SELECT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'client_photos'
      AND column_name = 'public_url'
  ) INTO v_has_public_url;

  IF NOT v_has_public_url THEN
    RAISE NOTICE 'public.client_photos.public_url column not present; skipping CHECK constraint insert tests';
    RETURN;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND t.relname = 'client_photos'
      AND c.conname = 'client_photos_public_url_check'
  ) THEN
    RAISE EXCEPTION 'Missing CHECK constraint client_photos_public_url_check on public.client_photos';
  END IF;

  SELECT id INTO v_user_id FROM auth.users LIMIT 1;
  IF v_user_id IS NULL THEN
    v_user_id := gen_random_uuid();
  END IF;

  -- Untrusted URL must raise check_violation (23514)
  BEGIN
    INSERT INTO public.client_photos (user_id, storage_path, public_url)
    VALUES (v_user_id, 'test/evil.jpg', 'https://evil.example/tracker.png');
  EXCEPTION WHEN check_violation THEN
    v_rejected := true;
  END;

  IF NOT v_rejected THEN
    RAISE EXCEPTION 'Expected untrusted client_photos.public_url to fail client_photos_public_url_check';
  END IF;

  -- Empty string '' must satisfy client_photos_public_url_check
  BEGIN
    INSERT INTO public.client_photos (user_id, storage_path, public_url)
    VALUES (v_user_id, 'test/empty-ok.jpg', '');
  EXCEPTION
    WHEN check_violation THEN
      RAISE EXCEPTION 'Expected empty string public_url to pass client_photos_public_url_check';
    WHEN foreign_key_violation THEN
      -- Acceptable when auth.users is empty in an isolated test DB; CHECK passed before FK ran.
      NULL;
  END;

  -- Project Supabase storage URL must satisfy client_photos_public_url_check
  BEGIN
    INSERT INTO public.client_photos (user_id, storage_path, public_url)
    VALUES (
      v_user_id,
      'test/storage-ok.jpg',
      'https://ibialnlmhcdinleajkud.supabase.co/storage/v1/object/sign/client-photos/test.jpg'
    );
  EXCEPTION
    WHEN check_violation THEN
      RAISE EXCEPTION 'Expected project storage URL to pass client_photos_public_url_check';
    WHEN foreign_key_violation THEN
      NULL;
  END;
END $$;

ROLLBACK;
