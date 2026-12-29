-- Rollback for 20261229170000_enforce_post_rollout_booking_guards.sql
-- Restores the exact hash_booking_access_token() definition from 20261229164500_enforce_fail_closed_guest_tokens.sql.
-- Placed in supabase/rollbacks/ (NOT supabase/migrations/) so it is only run manually if needed.
-- NOTE: Requires explicit studio owner approval before applying to production.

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
