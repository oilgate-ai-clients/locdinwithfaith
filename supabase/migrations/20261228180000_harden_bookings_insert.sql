-- Harden public.bookings INSERT RLS policies and schedule trigger (2026-12-28)
-- Idempotent and additive. Preserves all existing legacy rows, admin calendar blocks, and the studio_admins roster.
-- NOTE: Requires explicit studio owner approval before applying to production.

-- 1. Replace "clients insert pending bookings" so non-admin inserts cannot forge proof, photo,
--    change-request, duration, deposit, total, appointment_time, or tokenless guest rows.
--    NOTE: hair_photo_paths defaults to '{}' (NOT NULL) and client_change_request defaults to '' (NOT NULL),
--    so empty-value checks block forged values while allowing normal inserts that omit those columns.
--    NOTE: Do not enforce estimated_total >= deposit_amount here because Loc Reattachments (1-5 locs)
--    starts at $10 with a $50 deposit until studio tier pricing is updated.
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
    and coalesce(array_length(hair_photo_paths, 1), 0) = 0
    and hair_photo_received_at is null
    and hair_photo_reminded_at is null
    and coalesce(client_change_request, '') = ''
    and client_change_requested_at is null
    and appointment_time is not null
    and duration_minutes between 15 and 480
    and deposit_amount > 0
    and (estimated_total is null or (estimated_total >= 0 and estimated_total <= 5000))
    and (
      (user_id is not null and user_id = auth.uid())
      or (user_id is null and booking_access_token_hash is not null)
    )
  );

-- 2. Dedicated insert policy for studio admins so calendar blocks (deposit_amount = 0, no guest token)
--    continue to work without weakening non-admin insert rules.
drop policy if exists "admin insert bookings" on public.bookings;
create policy "admin insert bookings" on public.bookings
  for insert to authenticated
  with check (public.is_studio_admin());

-- 3. Harden validate_booking_schedule() so non-admin pending_deposit inserts cannot bypass
--    studio hours, 15-minute alignment, or overlap checks by passing a NULL appointment_time.
create or replace function public.validate_booking_schedule()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  local_start timestamp;
  local_end timestamp;
  hours jsonb;
  daily jsonb;
  opens time;
  closes time;
  dow integer;
begin
  if new.status not in ('pending_deposit', 'confirmed') then
    return new;
  end if;
  if new.appointment_time is null then
    if TG_OP = 'INSERT'
       and new.status = 'pending_deposit'
       and not public.is_studio_admin()
       and coalesce(auth.role(), '') <> 'service_role' then
      raise exception 'Appointment time is required for booking requests.';
    end if;
    return new;
  end if;
  if TG_OP = 'UPDATE' and new.appointment_time is not distinct from old.appointment_time
     and new.duration_minutes = old.duration_minutes and new.status = old.status then
    return new;
  end if;
  perform pg_advisory_xact_lock(731030);
  if new.appointment_time <= now() then
    raise exception 'Choose a future appointment time.';
  end if;
  local_start := new.appointment_time at time zone 'America/Phoenix';
  local_end := local_start + make_interval(mins => new.duration_minutes);
  dow := extract(dow from local_start);
  select value::jsonb into hours from public.site_settings where key = 'studio_hours_json' and value <> '';
  daily := hours -> dow::text;
  if coalesce((daily->>'open')::boolean, true) = false then
    raise exception 'Studio closed on this date.';
  end if;
  opens := coalesce((daily->>'start')::time, case when dow = 2 then '23:00'::time else '08:00'::time end);
  closes := coalesce((daily->>'end')::time, case when dow = 4 then '23:45'::time else '23:30'::time end);
  if local_start::date <> local_end::date or local_start::time < opens or local_end::time > closes
     or extract(minute from local_start)::integer % 15 <> 0 or extract(second from local_start) <> 0 then
    raise exception 'The full service must fit within studio hours at an available start time.';
  end if;
  if exists (
    select 1 from public.bookings b
     where b.id <> new.id
       and b.status = 'confirmed'
       and b.appointment_time < new.appointment_time + make_interval(mins => new.duration_minutes)
       and b.appointment_time + make_interval(mins => b.duration_minutes) > new.appointment_time
  ) then
    raise exception 'This time is already confirmed. Choose another slot.';
  end if;
  return new;
end
$$;

revoke all on function public.validate_booking_schedule() from public, anon, authenticated;
