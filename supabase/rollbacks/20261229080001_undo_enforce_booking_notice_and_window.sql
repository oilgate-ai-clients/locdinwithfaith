-- Rollback for 20261229080000_enforce_booking_notice_and_window.sql (idempotent)
-- Restores public.validate_booking_schedule() to its round7-booking-calendar.sql
-- definition and restores public.site_settings policy "site_settings_public_read"
-- to its 20261227190600_harden_site_settings_rls.sql definition (without booking_settings_json).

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

ALTER TABLE IF EXISTS public.site_settings ENABLE ROW LEVEL SECURITY;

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
