-- Loc'd In with Faith — Harden booking RPCs, storage policies, and guest ownership checks (2026-12-27)
-- Idempotent and additive. Preserves all existing rows, policies, and the studio_admins roster.
-- NOTE: Requires explicit studio owner approval before applying to production.

-- Requires pgcrypto for digest.
create extension if not exists pgcrypto with schema extensions;

-- 1. Add short-lived hashed guest access token columns to public.bookings.
alter table public.bookings
  add column if not exists booking_access_token_hash text,
  add column if not exists booking_access_token_expires_at timestamptz;

-- 2. Hash client-supplied guest tokens on INSERT.
-- Guest clients pass a 64-char hex random token in booking_access_token_hash on insert,
-- and this trigger replaces it with its SHA-256 hash and a 2-hour expiry.
-- Studio admins creating internal calendar blocks (user_id is null, no token) are allowed.
create or replace function public.hash_booking_access_token()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_token text;
begin
  if new.user_id is null then
    if new.booking_access_token_hash is null and public.is_studio_admin() then
      new.booking_access_token_expires_at := null;
      return new;
    end if;

    v_token := lower(trim(coalesce(new.booking_access_token_hash, '')));
    if v_token !~ '^[0-9a-f]{64}$' then
      raise exception 'Guest bookings require a 64-char hex access token.';
    end if;

    new.booking_access_token_hash := encode(
      extensions.digest(v_token, 'sha256'),
      'hex'
    );
    new.booking_access_token_expires_at := now() + interval '2 hours';
  else
    new.booking_access_token_hash := null;
    new.booking_access_token_expires_at := null;
  end if;
  return new;
end;
$$;

revoke all on function public.hash_booking_access_token() from public, anon, authenticated;

drop trigger if exists booking_access_token_hash_guard on public.bookings;
create trigger booking_access_token_hash_guard
  before insert on public.bookings
  for each row execute function public.hash_booking_access_token();

-- 3. Helper to verify caller ownership or valid unexpired guest token.
create or replace function public.verify_booking_owner_or_token(
  p_booking_id uuid,
  p_access_token text default null
) returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_booking record;
  v_uid uuid := auth.uid();
  v_token text;
  v_hash text;
begin
  if p_booking_id is null then
    return false;
  end if;

  select user_id, status, booking_access_token_hash, booking_access_token_expires_at
    into v_booking
    from public.bookings
   where id = p_booking_id;

  if not found or v_booking.status <> 'pending_deposit' then
    return false;
  end if;

  if public.is_studio_admin() then
    return true;
  end if;

  if v_booking.user_id is not null then
    return v_uid is not null and v_uid = v_booking.user_id;
  end if;

  v_token := lower(trim(coalesce(p_access_token, '')));
  if v_token !~ '^[0-9a-f]{64}$' then
    return false;
  end if;

  v_hash := encode(extensions.digest(v_token, 'sha256'), 'hex');
  return v_booking.booking_access_token_hash is not null
     and v_booking.booking_access_token_hash = v_hash
     and v_booking.booking_access_token_expires_at is not null
     and v_booking.booking_access_token_expires_at > now();
end;
$$;

revoke all on function public.verify_booking_owner_or_token(uuid, text) from public, anon, authenticated;

-- 4. Helper for storage INSERT policies (verifies real pending booking and strict filename).
create or replace function public.can_upload_to_booking(
  p_object_name text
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
     or p_object_name ~ '\.\.'
     or p_object_name !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[A-Za-z0-9_-][A-Za-z0-9._-]{0,119}$' then
    return false;
  end if;

  v_booking_id := split_part(p_object_name, '/', 1)::uuid;

  select user_id, status, booking_access_token_expires_at
    into v_booking
    from public.bookings
   where id = v_booking_id;

  if not found or v_booking.status <> 'pending_deposit' then
    return false;
  end if;

  if public.is_studio_admin() then
    return true;
  end if;

  if v_booking.user_id is not null then
    return v_uid is not null and v_uid = v_booking.user_id;
  end if;

  return v_booking.booking_access_token_expires_at is not null
     and v_booking.booking_access_token_expires_at > now();
end;
$$;

revoke all on function public.can_upload_to_booking(text) from public;
grant execute on function public.can_upload_to_booking(text) to anon, authenticated;

-- 5. Replace storage INSERT policies to require a real pending booking.
drop policy if exists "clients insert deposit-proofs" on storage.objects;
create policy "clients insert deposit-proofs" on storage.objects
  for insert to anon, authenticated
  with check (
    bucket_id = 'deposit-proofs'
    and public.can_upload_to_booking(name)
  );

drop policy if exists "clients insert hair-photos" on storage.objects;
create policy "clients insert hair-photos" on storage.objects
  for insert to anon, authenticated
  with check (
    bucket_id = 'hair-photos'
    and public.can_upload_to_booking(name)
  );

-- 6. Harden attach_deposit_proof (ownership, no overwrite, strict filename regex).
drop function if exists public.attach_deposit_proof(uuid, text);
create or replace function public.attach_deposit_proof(
  p_booking_id uuid,
  p_proof_path text,
  p_access_token text default null
) returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_booking_id is null or p_proof_path is null then
    return false;
  end if;
  if p_proof_path ~ '\.\.'
     or p_proof_path !~ ('^' || p_booking_id::text || '/[A-Za-z0-9_-][A-Za-z0-9._-]{0,119}$') then
    return false;
  end if;
  if not public.verify_booking_owner_or_token(p_booking_id, p_access_token) then
    return false;
  end if;

  update public.bookings
     set proof_path = p_proof_path,
         proof_uploaded_at = now()
   where id = p_booking_id
     and status = 'pending_deposit'
     and proof_path is null;

  return found;
end;
$$;

revoke all on function public.attach_deposit_proof(uuid, text, text) from public;
grant execute on function public.attach_deposit_proof(uuid, text, text) to anon, authenticated;

-- 7. Harden attach_hair_photo (ownership, pending_deposit status, strict filename regex).
drop function if exists public.attach_hair_photo(uuid, text);
create or replace function public.attach_hair_photo(
  p_booking_id uuid,
  p_path text,
  p_access_token text default null
) returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_booking_id is null or p_path is null then
    return false;
  end if;
  if p_path ~ '\.\.'
     or p_path !~ ('^' || p_booking_id::text || '/[A-Za-z0-9_-][A-Za-z0-9._-]{0,119}$') then
    return false;
  end if;
  if not public.verify_booking_owner_or_token(p_booking_id, p_access_token) then
    return false;
  end if;

  update public.bookings
     set hair_photo_paths = array_append(coalesce(hair_photo_paths, '{}'), p_path),
         hair_photo_received_at = now()
   where id = p_booking_id
     and status = 'pending_deposit'
     and coalesce(array_length(hair_photo_paths, 1), 0) < 6
     and not (p_path = any(coalesce(hair_photo_paths, '{}')));

  return found;
end;
$$;

revoke all on function public.attach_hair_photo(uuid, text, text) from public;
grant execute on function public.attach_hair_photo(uuid, text, text) to anon, authenticated;
