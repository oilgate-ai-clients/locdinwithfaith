-- Verification script for 20261229150000_fix_validate_booking_schedule.sql
-- Run against a staging Supabase/PostgreSQL database after applying the migration.
-- Wrapped in BEGIN ... ROLLBACK so zero test data persists.

begin;

do $$
declare
  v_past_pending uuid := '11111111-1111-4111-8111-000000000001';
  v_past_confirmed uuid := '11111111-1111-4111-8111-000000000002';
  v_past_overlap uuid := '11111111-1111-4111-8111-000000000003';
  v_midnight_ok uuid := '11111111-1111-4111-8111-000000000004';
  v_midnight_over uuid := '11111111-1111-4111-8111-000000000005';
  v_future_day date;
  v_dow integer;
  v_hours jsonb;
  v_failed boolean;
begin
  -- Pick a future day in Phoenix time and configure 08:00-24:00 hours for that day of week.
  v_future_day := ((now() at time zone 'America/Phoenix')::date + 7);
  v_dow := extract(dow from v_future_day)::integer;
  v_hours := jsonb_build_object(
    v_dow::text,
    jsonb_build_object('open', true, 'start', '08:00', 'end', '24:00')
  );

  insert into public.site_settings (key, value)
  values ('studio_hours_json', v_hours::text)
  on conflict (key) do update set value = excluded.value;

  -- 1. Seed a past pending_deposit row (bypassing trigger via initial cancelled status, then
  --    simulating a booking that was created in the future and whose start time has since passed).
  insert into public.bookings (
    id, client_name, client_email, service_name,
    appointment_time, appointment_label, duration_minutes,
    deposit_amount, status, source
  ) values (
    v_past_pending, 'Test Client A', 'client-a@example.com', 'Retwist + Style',
    now() - interval '30 minutes', 'Past Slot A', 120,
    20, 'cancelled', 'site_request'
  );
  update public.bookings set status = 'pending_deposit' where id = v_past_pending;

  -- Status-only confirmation of a past pending_deposit must succeed when no overlap exists.
  update public.bookings
     set status = 'confirmed', confirmed_by = 'faith@example.com', confirmed_at = now()
   where id = v_past_pending;

  -- 2. Confirming a second past pending_deposit overlapping the confirmed booking must fail.
  insert into public.bookings (
    id, client_name, client_email, service_name,
    appointment_time, appointment_label, duration_minutes,
    deposit_amount, status, source
  ) values (
    v_past_overlap, 'Test Client B', 'client-b@example.com', 'Retwist + Style',
    now() - interval '15 minutes', 'Past Slot B', 60,
    20, 'cancelled', 'site_request'
  );

  v_failed := false;
  begin
    update public.bookings set status = 'confirmed' where id = v_past_overlap;
  exception when others then
    if sqlerrm like '%This time is already confirmed%' then
      v_failed := true;
    else
      raise;
    end if;
  end;
  if not v_failed then
    raise exception 'FAIL: overlapping past-start confirmation should have been rejected';
  end if;

  -- 3. Inserting a future booking ending at 24:00 (22:00 + 120 min = 1440) must succeed.
  insert into public.bookings (
    id, client_name, client_email, service_name,
    appointment_time, appointment_label, duration_minutes,
    deposit_amount, status, source
  ) values (
    v_midnight_ok, 'Test Client C', 'client-c@example.com', 'Retwist + Style',
    (v_future_day::text || ' 22:00:00')::timestamp at time zone 'America/Phoenix',
    'Evening Slot', 120,
    20, 'pending_deposit', 'site_request'
  );

  -- 4. Inserting a future booking passing midnight (22:30 + 120 min = 1470 > 1440) must fail.
  v_failed := false;
  begin
    insert into public.bookings (
      id, client_name, client_email, service_name,
      appointment_time, appointment_label, duration_minutes,
      deposit_amount, status, source
    ) values (
      v_midnight_over, 'Test Client D', 'client-d@example.com', 'Retwist + Style',
      (v_future_day::text || ' 22:30:00')::timestamp at time zone 'America/Phoenix',
      'Past Midnight Slot', 120,
      20, 'pending_deposit', 'site_request'
    );
  exception when others then
    if sqlerrm like '%The full service must fit within studio hours%' then
      v_failed := true;
    else
      raise;
    end if;
  end;
  if not v_failed then
    raise exception 'FAIL: booking ending past 24:00 should have been rejected';
  end if;

  raise notice 'ALL VALIDATE_BOOKING_SCHEDULE SQL ASSERTIONS PASSED';
end;
$$;

rollback;
