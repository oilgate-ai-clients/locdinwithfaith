-- Enforce fail-closed guest access tokens after rollout (2026-12-29)
-- Idempotent and non-destructive: preserves all existing rows, storage policies, and studio admin access.
-- Prerequisite: 20261227190500_harden_booking_ownership.sql and tokenized web/Expo clients
-- (assets/studio.js and expo/app/book.tsx) must already be live before applying this migration.
-- NOTE: Requires explicit studio owner approval before applying to production.

-- 1. Require a 64-char hex guest access token on non-admin guest inserts.
-- Studio admins (public.is_studio_admin()) may still insert tokenless calendar blocks.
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
      if public.is_studio_admin() then
        new.booking_access_token_hash := null;
        new.booking_access_token_expires_at := null;
        return new;
      end if;
      raise exception 'Guest bookings require a 64-char hex access token.';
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

-- 2. Fail closed in verify_booking_owner_or_token when booking_access_token_hash is NULL or blank.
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

  if v_booking.booking_access_token_hash is null or trim(v_booking.booking_access_token_hash) = '' then
    return false;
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

-- 3. Fail closed in can_upload_to_booking when booking_access_token_hash is NULL or blank.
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
