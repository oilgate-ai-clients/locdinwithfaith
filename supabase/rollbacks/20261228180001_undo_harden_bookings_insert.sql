-- Undo migration for 20261228180000_harden_bookings_insert.sql.
-- Restores the prior public.bookings INSERT RLS policy and validate_booking_schedule() trigger function.
-- NOTE: Apply to production only after explicit studio owner approval.

drop policy if exists "admin insert bookings" on public.bookings;

drop policy if exists "clients insert pending bookings" on public.bookings;
create policy "clients insert pending bookings" on public.bookings
  for insert to anon, authenticated
  with check (
    status = 'pending_deposit'
    and confirmed_by is null
    and confirmed_at is null
    and received_notification_sent_at is null
    and (user_id is null or user_id = auth.uid())
  );

create or replace function public.validate_booking_schedule()
returns trigger language plpgsql security definer set search_path = public as $$
declare local_start timestamp; local_end timestamp; hours jsonb; daily jsonb; opens time; closes time; dow integer;
begin
  if new.appointment_time is null or new.status not in ('pending_deposit','confirmed') then return new; end if;
  if TG_OP = 'UPDATE' and new.appointment_time is not distinct from old.appointment_time
     and new.duration_minutes = old.duration_minutes and new.status = old.status then return new; end if;
  perform pg_advisory_xact_lock(731030);
  if new.appointment_time <= now() then raise exception 'Choose a future appointment time.'; end if;
  local_start := new.appointment_time at time zone 'America/Phoenix';
  local_end := local_start + make_interval(mins => new.duration_minutes);
  dow := extract(dow from local_start);
  select value::jsonb into hours from public.site_settings where key = 'studio_hours_json' and value <> '';
  daily := hours -> dow::text;
  if coalesce((daily->>'open')::boolean,true) = false then raise exception 'Studio closed on this date.'; end if;
  opens := coalesce((daily->>'start')::time, case when dow = 2 then '23:00'::time else '08:00'::time end);
  closes := coalesce((daily->>'end')::time, case when dow = 4 then '23:45'::time else '23:30'::time end);
  if local_start::date <> local_end::date or local_start::time < opens or local_end::time > closes
     or extract(minute from local_start)::integer % 15 <> 0 or extract(second from local_start) <> 0 then
    raise exception 'The full service must fit within studio hours at an available start time.';
  end if;
  if exists (select 1 from public.bookings b where b.id <> new.id and b.status = 'confirmed'
      and b.appointment_time < new.appointment_time + make_interval(mins => new.duration_minutes)
      and b.appointment_time + make_interval(mins => b.duration_minutes) > new.appointment_time) then
    raise exception 'This time is already confirmed. Choose another slot.';
  end if;
  return new;
end $$;

revoke all on function public.validate_booking_schedule() from public, anon, authenticated;
