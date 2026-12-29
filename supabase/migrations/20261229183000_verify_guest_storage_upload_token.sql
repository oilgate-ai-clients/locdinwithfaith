-- Verify guest booking access token in public.can_upload_to_booking() (2026-12-29)
-- Idempotent and additive. Preserves all existing rows, policies, and the studio_admins roster.
-- Deploy client signed-URL upload support (create-booking-upload-url Edge Function + client update)
-- BEFORE applying this migration so in-flight guest browsers do not fail uploads.
-- NOTE: Requires explicit studio owner approval before applying to production.

-- Ensure pgcrypto is available for extensions.digest().
create extension if not exists pgcrypto with schema extensions;

-- Replace public.can_upload_to_booking() so tokenized guest bookings require
-- cryptographic verification of the 64-hex x-booking-access-token request header
-- against booking_access_token_hash in addition to booking_access_token_expires_at > now().
-- Signed-in owner (auth.uid() = user_id) and studio admin (public.is_studio_admin())
-- remain unchanged, and tokenless guest bookings fail closed as in 20261229164500.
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
  v_headers_raw text;
  v_headers jsonb;
  v_token text;
  v_hash text;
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

  v_headers_raw := current_setting('request.headers', true);
  if v_headers_raw is null or trim(v_headers_raw) = '' then
    return false;
  end if;

  begin
    v_headers := v_headers_raw::jsonb;
  exception when others then
    return false;
  end;

  v_token := lower(trim(coalesce(v_headers ->> 'x-booking-access-token', '')));
  if v_token !~ '^[0-9a-f]{64}$' then
    return false;
  end if;

  v_hash := encode(extensions.digest(v_token, 'sha256'), 'hex');
  return v_booking.booking_access_token_hash = v_hash
     and v_booking.booking_access_token_expires_at is not null
     and v_booking.booking_access_token_expires_at > now();
end;
$$;

revoke all on function public.can_upload_to_booking(text, text[]) from public;
grant execute on function public.can_upload_to_booking(text, text[]) to anon, authenticated;
