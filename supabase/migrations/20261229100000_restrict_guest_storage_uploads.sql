-- Restrict direct storage.objects INSERT access on deposit-proofs and hair-photos (2026-12-29)
-- Removes anon from direct storage INSERT policies and updates public.can_upload_to_booking
-- to reject unauthenticated calls. Guest bookings upload via signed upload URLs minted by the
-- create-booking-upload-url Edge Function after verifying the SHA-256 guest access token.
-- DEPLOY ORDER: Deploy the create-booking-upload-url Edge Function and site update BEFORE
-- applying this migration so guest uploads continue working without interruption.
-- NOTE: Requires explicit studio owner approval before applying to production.

-- 1. Restrict public.can_upload_to_booking to authenticated booking owners and studio admins.
create or replace function public.can_upload_to_booking(
  p_object_name text,
  p_allowed_statuses text[] default array['pending_deposit']
) returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_booking_id uuid;
  v_booking record;
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    return false;
  end if;

  if p_object_name is null
     or p_allowed_statuses is null
     or p_object_name ~ '\.\.'
     or p_object_name !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[A-Za-z0-9_-][A-Za-z0-9._-]{0,119}$' then
    return false;
  end if;

  v_booking_id := split_part(p_object_name, '/', 1)::uuid;

  select user_id, status
    into v_booking
    from public.bookings
   where id = v_booking_id;

  if not found or not (v_booking.status = any(p_allowed_statuses)) then
    return false;
  end if;

  if public.is_studio_admin() then
    return true;
  end if;

  return v_booking.user_id is not null and v_uid = v_booking.user_id;
end;
$$;

revoke all on function public.can_upload_to_booking(text, text[]) from public, anon;
grant execute on function public.can_upload_to_booking(text, text[]) to authenticated;

-- 2. Restrict storage.objects INSERT policies to authenticated callers only (remove anon).
drop policy if exists "clients insert deposit-proofs" on storage.objects;
create policy "clients insert deposit-proofs" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'deposit-proofs'
    and public.can_upload_to_booking(name, array['pending_deposit'])
  );

drop policy if exists "clients insert hair-photos" on storage.objects;
create policy "clients insert hair-photos" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'hair-photos'
    and public.can_upload_to_booking(name, array['pending_deposit', 'confirmed'])
  );
