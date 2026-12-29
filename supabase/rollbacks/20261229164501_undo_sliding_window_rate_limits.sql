-- Undo migration for 20261229164500_sliding_window_rate_limits.sql.
-- Restores the exact public.consume_notification_rate_limit definition from
-- 20261227190200_harden_booking_notifications.sql and drops the shared sliding-window table/RPC.
-- NOTE: Apply to production only after explicit studio owner approval.

create or replace function public.consume_notification_rate_limit(
  p_ip_hash text,
  p_max_requests integer default 5,
  p_window_minutes integer default 15
) returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_bucket timestamptz := date_trunc('minute', now())
    - ((extract(minute from now())::integer % p_window_minutes) * interval '1 minute');
  v_count integer;
begin
  insert into public.notification_rate_limits (ip_hash, window_start, request_count)
  values (p_ip_hash, v_bucket, 1)
  on conflict (ip_hash, window_start)
  do update set request_count = public.notification_rate_limits.request_count + 1
  returning request_count into v_count;

  delete from public.notification_rate_limits
   where window_start < now() - interval '2 hours';

  return v_count <= p_max_requests;
end;
$$;

revoke all on function public.consume_notification_rate_limit(text, integer, integer) from public, anon, authenticated;
grant execute on function public.consume_notification_rate_limit(text, integer, integer) to service_role;

drop function if exists public.consume_sliding_window_rate_limit(text, text, integer, integer);

drop table if exists public.rate_limit_events;
