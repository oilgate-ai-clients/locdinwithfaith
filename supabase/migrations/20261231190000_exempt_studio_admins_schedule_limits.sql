-- Exempt studio admins and service_role from client notice_hours and window_days checks (2026-12-31, idempotent)
-- Updates public.validate_booking_schedule() so studio admins (public.is_studio_admin())
-- and service_role callers can create same-day calendar blocks at 0-hour notice and
-- reschedule bookings up to the full Admin calendar window (120 days) without hitting
-- client notice_hours or window_days rejections.
--
-- Keeps all other schedule guards active for every caller including admins:
-- 1. Future-time check (new.appointment_time <= now()).
-- 2. America/Phoenix studio-hours check with 0..1440 closing cap and 15-minute alignment.
-- 3. Advisory lock pg_advisory_xact_lock(731030) and confirmed-overlap check.
-- 4. Non-admin NULL appointment_time guard on pending_deposit INSERTs.
-- 5. Function execution privileges revoked from public, anon, authenticated.
--
-- Deploy order: apply Supabase migrations after explicit studio owner approval.
-- No Expo app update is required for this change.
-- NOTE: Requires explicit studio owner approval before applying to production. Do not run automatically.

create or replace function public.validate_booking_schedule()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  local_start timestamp;
  hours jsonb;
  daily jsonb;
  dow integer;
  slot_changed boolean;
  start_str text;
  end_str text;
  open_min integer;
  close_min integer;
  start_min integer;
  end_min integer;
  booking_cfg_raw text;
  booking_cfg jsonb;
  notice_hours integer := 4;
  window_days integer := 60;
  parsed_num numeric;
  phoenix_today date;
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

  if TG_OP = 'UPDATE'
     and new.appointment_time is not distinct from old.appointment_time
     and new.duration_minutes is not distinct from old.duration_minutes
     and new.status = old.status then
    return new;
  end if;

  perform pg_advisory_xact_lock(731030);

  slot_changed := (TG_OP = 'INSERT')
    or (new.appointment_time is distinct from old.appointment_time)
    or (new.duration_minutes is distinct from old.duration_minutes);

  if slot_changed then
    if new.appointment_time <= now() then
      raise exception 'Choose a future appointment time.';
    end if;

    local_start := new.appointment_time at time zone 'America/Phoenix';

    if (TG_OP = 'INSERT' or new.appointment_time is distinct from old.appointment_time)
       and not public.is_studio_admin()
       and coalesce(auth.role(), '') <> 'service_role' then
      booking_cfg := null;

      select value into booking_cfg_raw
        from public.site_settings
       where key = 'app_booking_rules_json'
         and nullif(btrim(value), '') is not null
       limit 1;

      if booking_cfg_raw is not null then
        begin
          booking_cfg := booking_cfg_raw::jsonb;
          if jsonb_typeof(booking_cfg) <> 'object' then
            booking_cfg := null;
          end if;
        exception when others then
          booking_cfg := null;
        end;
      end if;

      if booking_cfg is null then
        select value into booking_cfg_raw
          from public.site_settings
         where key = 'booking_settings_json'
           and nullif(btrim(value), '') is not null
         limit 1;

        if booking_cfg_raw is not null then
          begin
            booking_cfg := booking_cfg_raw::jsonb;
            if jsonb_typeof(booking_cfg) <> 'object' then
              booking_cfg := null;
            end if;
          exception when others then
            booking_cfg := null;
          end;
        end if;
      end if;

      if booking_cfg is not null then
        if booking_cfg ? 'noticeHours' and nullif(btrim(booking_cfg->>'noticeHours'), '') is not null then
          begin
            parsed_num := (booking_cfg->>'noticeHours')::numeric;
            if parsed_num >= 0
               and parsed_num <= 168
               and parsed_num <> 'NaN'::numeric
               and parsed_num <> 'Infinity'::numeric
               and parsed_num <> '-Infinity'::numeric then
              notice_hours := floor(parsed_num)::integer;
            end if;
          exception when others then
            notice_hours := 4;
          end;
        end if;

        if booking_cfg ? 'windowDays' and nullif(btrim(booking_cfg->>'windowDays'), '') is not null then
          begin
            parsed_num := (booking_cfg->>'windowDays')::numeric;
            if parsed_num >= 1
               and parsed_num <= 365
               and parsed_num <> 'NaN'::numeric
               and parsed_num <> 'Infinity'::numeric
               and parsed_num <> '-Infinity'::numeric then
              window_days := floor(parsed_num)::integer;
            end if;
          exception when others then
            window_days := 60;
          end;
        end if;
      end if;

      phoenix_today := (now() at time zone 'America/Phoenix')::date;

      if notice_hours > 0 and new.appointment_time < now() + make_interval(hours => notice_hours) then
        raise exception 'Appointments require at least % % notice.',
          notice_hours,
          case when notice_hours = 1 then 'hour' else 'hours' end;
      end if;

      if local_start::date > phoenix_today + window_days then
        raise exception 'Appointments can be booked up to % % ahead.',
          window_days,
          case when window_days = 1 then 'day' else 'days' end;
      end if;
    end if;

    dow := extract(dow from local_start)::integer;

    select value::jsonb into hours
      from public.site_settings
     where key = 'studio_hours_json'
       and value <> '';
    daily := hours -> dow::text;

    if coalesce((daily->>'open')::boolean, true) = false then
      raise exception 'Studio closed on this date.';
    end if;

    start_str := nullif(trim(coalesce(daily->>'start', '')), '');
    end_str := nullif(trim(coalesce(daily->>'end', '')), '');

    if start_str is null then
      open_min := case when dow = 2 then 23 * 60 else 8 * 60 end;
    elsif start_str ~ '^(24:00(:00)?|([01]?[0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9])?)$' then
      open_min := split_part(start_str, ':', 1)::integer * 60 + split_part(start_str, ':', 2)::integer;
    else
      open_min := case when dow = 2 then 23 * 60 else 8 * 60 end;
    end if;

    if end_str is null then
      close_min := case when dow = 4 then 23 * 60 + 45 else 23 * 60 + 30 end;
    elsif end_str ~ '^(24:00(:00)?|([01]?[0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9])?)$' then
      close_min := split_part(end_str, ':', 1)::integer * 60 + split_part(end_str, ':', 2)::integer;
    else
      close_min := case when dow = 4 then 23 * 60 + 45 else 23 * 60 + 30 end;
    end if;

    start_min := extract(hour from local_start)::integer * 60 + extract(minute from local_start)::integer;
    end_min := start_min + new.duration_minutes;

    if open_min < 0
       or open_min > 1440
       or close_min < 0
       or close_min > 1440
       or open_min >= close_min
       or start_min < open_min
       or end_min > close_min
       or end_min > 1440
       or extract(minute from local_start)::integer % 15 <> 0
       or extract(second from local_start) <> 0 then
      raise exception 'The full service must fit within studio hours at an available start time.';
    end if;
  end if;

  if exists (
    select 1
      from public.bookings b
     where b.id <> new.id
       and b.status = 'confirmed'
       and b.appointment_time < new.appointment_time + make_interval(mins => new.duration_minutes)
       and b.appointment_time + make_interval(mins => b.duration_minutes) > new.appointment_time
  ) then
    raise exception 'This time is already confirmed. Choose another slot.';
  end if;

  return new;
end;
$$;

revoke all on function public.validate_booking_schedule() from public, anon, authenticated;

do $$ begin
  if not exists (
    select 1 from pg_trigger
     where tgname = 'booking_schedule_guard'
       and tgrelid = 'public.bookings'::regclass
  ) then
    create trigger booking_schedule_guard
      before insert or update of appointment_time, duration_minutes, status
      on public.bookings
      for each row execute function public.validate_booking_schedule();
  end if;
end $$;
