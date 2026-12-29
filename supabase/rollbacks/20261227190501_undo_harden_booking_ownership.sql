-- Rollback for 20261227190500_harden_booking_ownership.sql
-- Restores the exact original attach_deposit_proof, attach_hair_photo, and storage INSERT policies
-- from main, and removes the trigger, helper functions, and token columns added by the migration.
-- Placed in supabase/rollbacks/ (NOT supabase/migrations/) so it is only run manually if needed.

-- 1. Restore exact original storage INSERT policies from main.
drop policy if exists "clients insert deposit-proofs" on storage.objects;
create policy "clients insert deposit-proofs" on storage.objects
  for insert to anon, authenticated
  with check (
    bucket_id = 'deposit-proofs'
    and name ~ '^[0-9a-f-]{36}/[A-Za-z0-9._-]{1,120}$'
  );

drop policy if exists "clients insert hair-photos" on storage.objects;
create policy "clients insert hair-photos" on storage.objects
  for insert to anon, authenticated
  with check (
    bucket_id = 'hair-photos'
    and name ~ '^[0-9a-f-]{36}/[A-Za-z0-9._-]{1,120}$'
  );

-- 2. Restore exact original attach_deposit_proof(uuid, text) from main (supabase/real-site.sql).
drop function if exists public.attach_deposit_proof(uuid, text, text);
create or replace function public.attach_deposit_proof(
  p_booking_id uuid,
  p_proof_path text
) returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_booking_id is null or p_proof_path is null or p_proof_path not like (p_booking_id::text || '/%') then
    return false;
  end if;
  update public.bookings
     set proof_path = p_proof_path,
         proof_uploaded_at = now()
   where id = p_booking_id
     and status = 'pending_deposit';
  return found;
end;
$$;

revoke all on function public.attach_deposit_proof(uuid, text) from public;
grant execute on function public.attach_deposit_proof(uuid, text) to anon, authenticated;

-- 3. Restore exact original attach_hair_photo(uuid, text) from main (supabase/round6-ux.sql).
drop function if exists public.attach_hair_photo(uuid, text, text);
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

-- 4. Drop trigger and helper functions added by the migration.
drop trigger if exists booking_access_token_hash_guard on public.bookings;
drop function if exists public.hash_booking_access_token();
drop function if exists public.verify_booking_owner_or_token(uuid, text, text[]);
drop function if exists public.verify_booking_owner_or_token(uuid, text);
drop function if exists public.can_upload_to_booking(text, text[]);
drop function if exists public.can_upload_to_booking(text);

-- 5. Drop token columns added to public.bookings.
alter table public.bookings
  drop column if exists booking_access_token_hash,
  drop column if exists booking_access_token_expires_at;
