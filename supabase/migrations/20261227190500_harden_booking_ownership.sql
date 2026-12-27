-- Harden booking RPCs, storage policies, and guest ownership checks (2026-12-27)
-- Idempotent and additive. Preserves all existing rows, policies, and the studio_admins roster.
-- Safe to deploy either before or after the site/app update.
-- NOTE: Requires explicit studio owner approval before applying to production.

-- Requires pgcrypto for digest.
create extension if not exists pgcrypto with schema extensions;

-- 1. Add hashed guest access token columns to public.bookings.
alter table public.bookings
  add column if not exists booking_access_token_hash text,
  add column if not exists booking_access_token_expires_at timestamptz;

-- 2. Hash client-supplied guest tokens on INSERT.
-- Guest clients may pass a 64-char hex random token in booking_access_token_hash on insert;
-- this trigger replaces it with its SHA-256 hash and a 7-day expiry.
-- Guest bookings without a token (NULL or omitted, e.g. from older clients or admin blocks)
-- are allowed cleanly with NULL token columns so DB-first deploys never break booking inserts.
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
    if new.booking_access_token_hash is null or trim(new.booking_access_token_hash) = '' then
      new.booking_access_token_hash := null;
      new.booking_access_token_expires_at := null;
      return new;
    end if;

    v_token := lower(trim(new.booking_access_token_hash));
    if v_token !~ '^[0-9a-f]{64}$' then
      raise exception 'Guest booking access token must be a 64-char hex string when provided.';
    end if;

    new.booking_access_token_hash := encode(
      extensions.digest(v_token, 'sha256'),
      'hex'
    );
    new.booking_access_token_expires_at := now() + interval '7 days';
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
-- Supports configurable allowed statuses (e.g. pending_deposit for deposit proofs,
-- pending_deposit + confirmed for hair photos).
-- Legacy/tokenless guest bookings (user_id is null and booking_access_token_hash is null)
-- remain compatible with older clients when the DB step deploys before the site.
drop function if exists public.verify_booking_owner_or_token(uuid, text);
create or replace function public.verify_booking_owner_or_token(
  p_booking_id uuid,
  p_access_token text default null,
  p_allowed_statuses text[] default array['pending_deposit']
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
  if p_booking_id is null or p_allowed_statuses is null then
    return false;
  end if;

  select user_id, status, booking_access_token_hash, booking_access_token_expires_at
    into v_booking
    from public.bookings
   where id = p_booking_id;

  if not found or not (v_booking.status = any(p_allowed_statuses)) then
    return false;
  end if;

  if public.is_studio_admin() then
    return true;
  end if;

  if v_booking.user_id is not null then
    return v_uid is not null and v_uid = v_booking.user_id;
  end if;

  if v_booking.booking_access_token_hash is null then
    return true;
  end if;

  v_token := lower(trim(coalesce(p_access_token, '')));
  if v_token !~ '^[0-9a-f]{64}$' then
    return false;
  end if;

  v_hash := encode(extensions.digest(v_token, 'sha256'), 'hex');
  return v_booking.booking_access_token_hash = v_hash
     and v_booking.booking_access_token_expires_at is not null
     and v_booking.booking_access_token_expires_at > now();
end;
$$;

revoke all on function public.verify_booking_owner_or_token(uuid, text, text[]) from public, anon, authenticated;

-- 4. Helper for storage INSERT policies (verifies real booking, allowed status, and strict filename).
-- Drop storage policies first so re-running after any earlier 1-arg signature is idempotent.
drop policy if exists "clients insert deposit-proofs" on storage.objects;
drop policy if exists "clients insert hair-photos" on storage.objects;
drop function if exists public.can_upload_to_booking(text);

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

  if v_booking.booking_access_token_hash is null then
    return true;
  end if;

  return v_booking.booking_access_token_expires_at is not null
     and v_booking.booking_access_token_expires_at > now();
end;
$$;

revoke all on function public.can_upload_to_booking(text, text[]) from public;
grant execute on function public.can_upload_to_booking(text, text[]) to anon, authenticated;

-- 5. Replace storage INSERT policies.
-- Deposit proofs require a pending_deposit booking; hair photos allow pending_deposit or confirmed.
create policy "clients insert deposit-proofs" on storage.objects
  for insert to anon, authenticated
  with check (
    bucket_id = 'deposit-proofs'
    and public.can_upload_to_booking(name, array['pending_deposit'])
  );

create policy "clients insert hair-photos" on storage.objects
  for insert to anon, authenticated
  with check (
    bucket_id = 'hair-photos'
    and public.can_upload_to_booking(name, array['pending_deposit', 'confirmed'])
  );

-- 6. Harden attach_deposit_proof (ownership, no overwrite, pending_deposit status, strict filename regex).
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
  if not public.verify_booking_owner_or_token(p_booking_id, p_access_token, array['pending_deposit']) then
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

-- 7. Harden attach_hair_photo (ownership, pending_deposit or confirmed status, strict filename regex).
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
  if not public.verify_booking_owner_or_token(p_booking_id, p_access_token, array['pending_deposit', 'confirmed']) then
    return false;
  end if;

  update public.bookings
     set hair_photo_paths = array_append(coalesce(hair_photo_paths, '{}'), p_path),
         hair_photo_received_at = now()
   where id = p_booking_id
     and status in ('pending_deposit', 'confirmed')
     and coalesce(array_length(hair_photo_paths, 1), 0) < 6
     and not (p_path = any(coalesce(hair_photo_paths, '{}')));

  return found;
end;
$$;

revoke all on function public.attach_hair_photo(uuid, text, text) from public;
grant execute on function public.attach_hair_photo(uuid, text, text) to anon, authenticated;
