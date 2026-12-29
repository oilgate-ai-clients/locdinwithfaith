-- Enforce server-stamped created_at on non-admin booking inserts (2026-12-29)
-- Prerequisite: 20261229164500_enforce_fail_closed_guest_tokens.sql must already be applied.
-- Idempotent and non-destructive: preserves fail-closed guest tokens, hardened INSERT RLS from
-- 20261228180000_harden_bookings_insert.sql, and studio admin / service_role calendar blocks.
-- NOTE: Requires explicit studio owner approval before applying to production.

-- Update public.hash_booking_access_token() to force new.created_at := now() on non-admin inserts
-- so callers cannot supply a future created_at to bypass the 15-minute booking_received window,
-- while preserving fail-closed 64-char hex guest tokens and admin / service_role calendar blocks.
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
