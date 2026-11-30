-- Loc'd In with Faith — Round 6 UX Overhaul Migration (2026-11-29)
-- Project: ibialnlmhcdinleajkud (https://ibialnlmhcdinleajkud.supabase.co)
-- Idempotent and additive. Preserves all existing rows, policies, and the studio_admins roster.
-- Adds: private pre-appointment hair photos tied to bookings, services/hair-photo/brand-icon public settings keys.

-- 1. Booking hair-photo status columns
alter table public.bookings
  add column if not exists hair_photo_paths text[] not null default '{}',
  add column if not exists hair_photo_received_at timestamptz,
  add column if not exists hair_photo_reminded_at timestamptz;

-- 2. PRIVATE storage bucket for "how my hair looks before" photos
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'hair-photos',
  'hair-photos',
  false,
  10485760,
  array['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif']
)
on conflict (id) do update
  set public = false,
      file_size_limit = 10485760,
      allowed_mime_types = excluded.allowed_mime_types;

-- Clients (signed in or not) may only INSERT into a <booking-uuid>/<file> path. No list/update.
drop policy if exists "clients insert hair-photos" on storage.objects;
create policy "clients insert hair-photos" on storage.objects
  for insert to anon, authenticated
  with check (
    bucket_id = 'hair-photos'
    and name ~ '^[0-9a-f-]{36}/[A-Za-z0-9._-]{1,120}$'
  );

-- Studio admins read everything in the bucket (signed URLs).
drop policy if exists "admin read hair-photos" on storage.objects;
create policy "admin read hair-photos" on storage.objects
  for select to authenticated
  using (bucket_id = 'hair-photos' and public.is_studio_admin());

-- Signed-in clients read only photos attached to their OWN bookings.
drop policy if exists "client read own hair-photos" on storage.objects;
create policy "client read own hair-photos" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'hair-photos'
    and exists (
      select 1
        from public.bookings b
       where b.user_id = auth.uid()
         and b.id::text = (storage.foldername(name))[1]
    )
  );

drop policy if exists "admin delete hair-photos" on storage.objects;
create policy "admin delete hair-photos" on storage.objects
  for delete to authenticated
  using (bucket_id = 'hair-photos' and public.is_studio_admin());

-- 3. Narrow RPC to attach an uploaded hair photo path to its booking (mirrors attach_deposit_proof)
create or replace function public.attach_hair_photo(
  p_booking_id uuid,
  p_path text
) returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_booking_id is null or p_path is null or p_path not like (p_booking_id::text || '/%') then
    return false;
  end if;
  update public.bookings
     set hair_photo_paths = array_append(coalesce(hair_photo_paths, '{}'), p_path),
         hair_photo_received_at = now()
   where id = p_booking_id
     and coalesce(array_length(hair_photo_paths, 1), 0) < 6
     and not (p_path = any(coalesce(hair_photo_paths, '{}')));
  return found;
end;
$$;

revoke all on function public.attach_hair_photo(uuid, text) from public;
grant execute on function public.attach_hair_photo(uuid, text) to anon, authenticated;

-- 4. Public-readable site_settings keys (adds services_json, hair_photo_policy, brand_icon_urls, round6 flag)
drop policy if exists "public read settings" on public.site_settings;
create policy "public read settings" on public.site_settings
  for select using (key in (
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

insert into public.site_settings (key, value) values
  ('round6_ux_schema_ready', 'true')
on conflict (key) do nothing;

update public.site_settings
   set value = 'true',
       updated_at = now()
 where key = 'round6_ux_schema_ready';
