-- Rollback for 20261229170000_restrict_guest_storage_uploads.sql
-- Restores the exact prior public.can_upload_to_booking function (from
-- supabase/migrations/20261229164500_enforce_fail_closed_guest_tokens.sql) and both
-- storage.objects INSERT policies from supabase/migrations/20261227190500_harden_booking_ownership.sql.
-- Placed in supabase/rollbacks/ (NOT supabase/migrations/) so it is only run manually if needed.

-- 1. Restore prior public.can_upload_to_booking(text, text[]) from 20261229164500_enforce_fail_closed_guest_tokens.sql.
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
  if p_object_name is null
     or p_allowed_statuses is null
     or p_object_name ~ '\.\.'
     or p_object_name !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[A-Za-z0-9_-][A-Za-z0-9._-]{0,119}$' then
    return false;
  end if;

  v_booking_id := split_part(p_object_name, '/', 1)::uuid;

  select user_id, status, booking_access_token_hash, booking_access_token_expires_at
    into v_booking
    from public.bookings
   where id = v_booking_id;

  if not found or not (v_booking.status = any(p_allowed_statuses)) then
    return false;
  end if;

  if public.is_studio_admin() then
    return true;
  end if;

  if v_booking.user_id is not null then
    return v_uid is not null and v_uid = v_booking.user_id;
  end if;

  if v_booking.booking_access_token_hash is null or trim(v_booking.booking_access_token_hash) = '' then
    return false;
  end if;

  return v_booking.booking_access_token_expires_at is not null
     and v_booking.booking_access_token_expires_at > now();
end;
$$;

revoke all on function public.can_upload_to_booking(text, text[]) from public;
grant execute on function public.can_upload_to_booking(text, text[]) to anon, authenticated;

-- 2. Restore prior storage INSERT policies (anon + authenticated).
drop policy if exists "clients insert deposit-proofs" on storage.objects;
create policy "clients insert deposit-proofs" on storage.objects
  for insert to anon, authenticated
  with check (
    bucket_id = 'deposit-proofs'
    and public.can_upload_to_booking(name, array['pending_deposit'])
  );

drop policy if exists "clients insert hair-photos" on storage.objects;
create policy "clients insert hair-photos" on storage.objects
  for insert to anon, authenticated
  with check (
    bucket_id = 'hair-photos'
    and public.can_upload_to_booking(name, array['pending_deposit', 'confirmed'])
  );
