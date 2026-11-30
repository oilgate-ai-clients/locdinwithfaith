-- Additive booking availability, duration snapshots and Stripe settings.
-- Existing booking/client RLS and all records remain intact.
alter table public.bookings add column if not exists duration_minutes integer not null default 240 check (duration_minutes between 15 and 720);
alter table public.bookings add column if not exists estimated_total numeric check (estimated_total >= 0);

do $$ begin
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='site_settings' and policyname='public read stripe payment links') then
    create policy "public read stripe payment links" on public.site_settings for select to anon, authenticated
      using (key in ('stripe_deposit_20_url','stripe_deposit_50_url'));
  end if;
end $$;

-- Only occupied intervals, never IDs, names, contact data, services or photos.
create or replace function public.booking_busy_intervals(p_month date)
returns table(starts_at timestamptz, ends_at timestamptz)
language sql stable security definer set search_path = public
as $$
  select appointment_time, appointment_time + make_interval(mins => duration_minutes)
  from public.bookings
  where status = 'confirmed'
    and p_month >= (date_trunc('month', now() at time zone 'America/Phoenix') - interval '1 month')::date
    and p_month < (date_trunc('month', now() at time zone 'America/Phoenix') + interval '24 months')::date
    and appointment_time < ((date_trunc('month', p_month) + interval '1 month') at time zone 'America/Phoenix')
    and appointment_time + make_interval(mins => duration_minutes) > (date_trunc('month', p_month) at time zone 'America/Phoenix');
$$;
revoke all on function public.booking_busy_intervals(date) from public;
grant execute on function public.booking_busy_intervals(date) to anon, authenticated;

-- Serialize schedule decisions so two confirmations cannot take the same time.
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
do $$ begin
  if not exists (select 1 from pg_trigger where tgname='booking_schedule_guard' and tgrelid='public.bookings'::regclass) then
    create trigger booking_schedule_guard before insert or update of appointment_time,duration_minutes,status
      on public.bookings for each row execute function public.validate_booking_schedule();
  end if;
end $$;
