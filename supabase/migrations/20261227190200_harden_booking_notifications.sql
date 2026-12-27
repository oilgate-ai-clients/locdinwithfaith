-- Add atomic once-only notification claim column and IP rate-limit table.
-- NOTE: Apply to production only after explicit studio owner approval.
alter table public.bookings
  add column if not exists received_notification_sent_at timestamptz;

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

create table if not exists public.notification_rate_limits (
  ip_hash text not null,
  window_start timestamptz not null,
  request_count integer not null default 1,
  primary key (ip_hash, window_start)
);

alter table public.notification_rate_limits enable row level security;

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
