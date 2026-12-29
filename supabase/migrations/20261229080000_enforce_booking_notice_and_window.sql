-- Enforce booking notice hours and booking window days in SQL (2026-12-29, idempotent)
-- 1. Updates public.validate_booking_schedule() to read booking_settings_json from
--    public.site_settings, clamp noticeHours (1..72, default 4) and windowDays
--    (7..180, default 60), and reject out-of-range appointment times on INSERT or
--    when appointment_time changes on UPDATE (so confirming pending_deposit rows later
--    continues to work). All date comparisons use America/Phoenix time.
-- 2. Adds 'booking_settings_json' to public.site_settings policy "site_settings_public_read"
--    so public visitors receive saved booking rules instead of defaults, while keeping
--    app_decisions_json and all private/admin keys restricted to public.is_studio_admin().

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
  booking_cfg_raw text;
  booking_cfg jsonb;
  notice_hours integer := 4;
  window_days integer := 60;
  parsed_num numeric;
  phoenix_today date;
begin
  if new.appointment_time is null or new.status not in ('pending_deposit', 'confirmed') then
    return new;
  end if;
  if TG_OP = 'UPDATE'
     and new.appointment_time is not distinct from old.appointment_time
     and new.duration_minutes = old.duration_minutes
     and new.status = old.status then
    return new;
  end if;

  perform pg_advisory_xact_lock(731030);

  if new.appointment_time <= now() then
    raise exception 'Choose a future appointment time.';
  end if;

  local_start := new.appointment_time at time zone 'America/Phoenix';
  local_end := local_start + make_interval(mins => new.duration_minutes);

  if TG_OP = 'INSERT' or new.appointment_time is distinct from old.appointment_time then
    select value into booking_cfg_raw
    from public.site_settings
    where key = 'booking_settings_json'
    limit 1;

    if booking_cfg_raw is not null and btrim(booking_cfg_raw) <> '' then
      begin
        booking_cfg := booking_cfg_raw::jsonb;
        if jsonb_typeof(booking_cfg) = 'object' then
          if booking_cfg ? 'noticeHours' and nullif(btrim(booking_cfg->>'noticeHours'), '') is not null then
            begin
              parsed_num := (booking_cfg->>'noticeHours')::numeric;
              if parsed_num > 0 and parsed_num <> 'NaN'::numeric and parsed_num <> 'Infinity'::numeric then
                notice_hours := greatest(1, least(72, floor(parsed_num)::integer));
              end if;
            exception when others then
              notice_hours := 4;
            end;
          end if;
          if booking_cfg ? 'windowDays' and nullif(btrim(booking_cfg->>'windowDays'), '') is not null then
            begin
              parsed_num := (booking_cfg->>'windowDays')::numeric;
              if parsed_num > 0 and parsed_num <> 'NaN'::numeric and parsed_num <> 'Infinity'::numeric then
                window_days := greatest(7, least(180, floor(parsed_num)::integer));
              end if;
            exception when others then
              window_days := 60;
            end;
          end if;
        end if;
      exception when others then
        notice_hours := 4;
        window_days := 60;
      end;
    end if;

    phoenix_today := (now() at time zone 'America/Phoenix')::date;

    if new.appointment_time < now() + make_interval(hours => notice_hours) then
      raise exception 'Appointments require at least % % notice.',
        notice_hours,
        case when notice_hours = 1 then 'hour' else 'hours' end;
    end if;

    if local_start::date > phoenix_today + window_days then
      raise exception 'Appointments can be booked up to % days ahead.', window_days;
    end if;
  end if;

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
    where b.id <> new.id and b.status = 'confirmed'
      and b.appointment_time < new.appointment_time + make_interval(mins => new.duration_minutes)
      and b.appointment_time + make_interval(mins => b.duration_minutes) > new.appointment_time
  ) then
    raise exception 'This time is already confirmed. Choose another slot.';
  end if;
  return new;
end $$;

revoke all on function public.validate_booking_schedule() from public, anon, authenticated;

ALTER TABLE IF EXISTS public.site_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "public read settings" ON public.site_settings;
DROP POLICY IF EXISTS "public read stripe payment links" ON public.site_settings;
DROP POLICY IF EXISTS "site_settings_public_read" ON public.site_settings;

CREATE POLICY "site_settings_public_read" ON public.site_settings
  FOR SELECT TO anon, authenticated USING (
    key IN (
      'active_logo',
      'cal_com_url',
      'cal_slug_retwist',
      'cal_slug_all3',
      'cal_slug_reattach',
      'cal_slug_mobile',
      'pay_cashapp',
      'pay_venmo',
      'pay_zelle',
      'pay_applepay',
      'pay_other',
      'deposit_retwist',
      'deposit_all3',
      'deposit_reattach',
      'deposit_mobile',
      'round3_schema_ready',
      'real_site_schema_ready',
      'round5_repair_schema_ready',
      'round6_ux_schema_ready',
      'studio_hours_json',
      'services_json',
      'booking_settings_json',
      'hair_photo_policy',
      'brand_icon_urls',
      'reel_url_1',
      'reel_url_2',
      'reel_url_3',
      'reel_url_4',
      'personal_url_1',
      'personal_url_2',
      'personal_url_3',
      'personal_url_4',
      'sms_notifications_live',
      'stripe_deposit_20_url',
      'stripe_deposit_50_url',
      'app_booking_rules_json',
      'app_business_json',
      'app_location_schedule_json',
      'app_payment_methods_json',
      'app_portfolio_json',
      'app_review_meta_json',
      'app_visibility_json',
      'brand_logo_key'
    )
    OR public.is_studio_admin()
  );
