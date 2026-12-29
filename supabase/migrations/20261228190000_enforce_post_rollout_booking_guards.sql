-- Enforce post-rollout booking ownership, insert guards, and 7-day legacy tokenless expiry (2026-12-28)
-- Apply ONLY AFTER:
--   1. 20261227190200_harden_booking_notifications.sql and 20261227190500_harden_booking_ownership.sql are live
--   2. Tokenized web and Expo clients are live in production
--   3. Updated Edge Functions (create-booking-checkout, send-booking-notification) are deployed
-- NOTE: Requires explicit studio owner approval before applying to production.

-- 1. Require a 64-char hex guest access token on non-admin guest inserts and
--    server-stamp created_at := now() for non-admin client inserts.
--    Studio admins (public.is_studio_admin()) and service_role / privileged DB sessions
--    may still insert rows with NULL user_id and NULL token (e.g. calendar blocks).
create or replace function public.hash_booking_access_token()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_token text;
  v_role text;
  v_is_privileged boolean;
begin
  v_role := coalesce(
    nullif(auth.role(), ''),
    nullif(current_setting('role', true), 'none'),
    ''
  );
  v_is_privileged := public.is_studio_admin()
    or v_role = 'service_role'
    or (v_role = '' and session_user in ('postgres', 'supabase_admin', 'service_role'));

  if not v_is_privileged then
    new.created_at := now();
  end if;

  if new.user_id is null then
    if new.booking_access_token_hash is null or trim(new.booking_access_token_hash) = '' then
      if v_is_privileged then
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

-- 2. Bound legacy NULL-token guest rows to a 7-day window in verify_booking_owner_or_token().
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

  select user_id, status, created_at, booking_access_token_hash, booking_access_token_expires_at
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
    return v_booking.created_at is not null
       and v_booking.created_at > now() - interval '7 days';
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

-- 3. Bound legacy NULL-token guest rows to a 7-day window in can_upload_to_booking().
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

  select user_id, status, created_at, booking_access_token_hash, booking_access_token_expires_at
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
    return v_booking.created_at is not null
       and v_booking.created_at > now() - interval '7 days';
  end if;

  return v_booking.booking_access_token_expires_at is not null
     and v_booking.booking_access_token_expires_at > now();
end;
$$;

revoke all on function public.can_upload_to_booking(text, text[]) from public;
grant execute on function public.can_upload_to_booking(text, text[]) to anon, authenticated;

-- 4. Lock down proof_path, proof_uploaded_at, hair_photo_paths, and hair_photo_received_at
--    on public pending booking inserts.
drop policy if exists "clients insert pending bookings" on public.bookings;
create policy "clients insert pending bookings" on public.bookings
  for insert to anon, authenticated
  with check (
    status = 'pending_deposit'
    and confirmed_by is null
    and confirmed_at is null
    and received_notification_sent_at is null
    and proof_path is null
    and proof_uploaded_at is null
    and hair_photo_paths = '{}'
    and hair_photo_received_at is null
    and (user_id is null or user_id = auth.uid())
  );
