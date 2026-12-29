-- Enforce atomic sliding-window rate limiting across Loc'd In endpoints.
-- Replaces fixed 15-minute bucket truncation in consume_notification_rate_limit
-- with a shared event-log sliding window so 2x boundary bursts are impossible.
-- NOTE: Apply to production only after explicit studio owner approval.

create table if not exists public.rate_limit_events (
  id bigserial primary key,
  scope text not null,
  key_hash text not null,
  created_at timestamptz not null default now()
);

create index if not exists rate_limit_events_scope_key_created_idx
  on public.rate_limit_events (scope, key_hash, created_at desc);

create index if not exists rate_limit_events_created_at_idx
  on public.rate_limit_events (created_at);

alter table public.rate_limit_events enable row level security;

revoke all on table public.rate_limit_events from public, anon, authenticated;

create or replace function public.consume_sliding_window_rate_limit(
  p_scope text,
  p_key_hash text,
  p_max_requests integer default 10,
  p_window_seconds integer default 900
) returns table (
  allowed boolean,
  remaining integer,
  retry_after_seconds integer
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := now();
  v_window_seconds integer := greatest(1, coalesce(p_window_seconds, 900));
  v_max_requests integer := greatest(1, coalesce(p_max_requests, 10));
  v_cutoff timestamptz := v_now - make_interval(secs => v_window_seconds);
  v_count integer;
  v_oldest timestamptz;
  v_retry integer;
begin
  if p_scope is null or length(trim(p_scope)) = 0 or p_key_hash is null or length(trim(p_key_hash)) = 0 then
    return query select false, 0, v_window_seconds;
    return;
  end if;

  -- Serialize concurrent checks for the same (scope, key_hash) atomically.
  perform pg_advisory_xact_lock(hashtext(p_scope), hashtext(p_key_hash));

  -- Clean up expired events for this key and stale rows older than 2 hours to prevent unbounded growth.
  delete from public.rate_limit_events
   where (scope = p_scope and key_hash = p_key_hash and created_at <= v_cutoff)
      or created_at < v_now - interval '2 hours';

  -- Count events strictly within now() - make_interval(secs => p_window_seconds).
  select count(*)::integer, min(created_at)
    into v_count, v_oldest
    from public.rate_limit_events
   where scope = p_scope
     and key_hash = p_key_hash
     and created_at > v_cutoff;

  if v_count >= v_max_requests then
    v_retry := greatest(
      1,
      ceil(extract(epoch from ((coalesce(v_oldest, v_now) + make_interval(secs => v_window_seconds)) - v_now)))::integer
    );
    return query select false, 0, v_retry;
    return;
  end if;

  insert into public.rate_limit_events (scope, key_hash, created_at)
  values (p_scope, p_key_hash, v_now);

  return query select true, greatest(0, v_max_requests - (v_count + 1)), 0;
end;
$$;

revoke all on function public.consume_sliding_window_rate_limit(text, text, integer, integer) from public, anon, authenticated;
grant execute on function public.consume_sliding_window_rate_limit(text, text, integer, integer) to service_role;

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
  v_allowed boolean := false;
  v_window_seconds integer := greatest(1, coalesce(p_window_minutes, 15)) * 60;
begin
  select r.allowed
    into v_allowed
    from public.consume_sliding_window_rate_limit(
      'send_booking_notification',
      p_ip_hash,
      p_max_requests,
      v_window_seconds
    ) as r;

  return coalesce(v_allowed, false);
end;
$$;

revoke all on function public.consume_notification_rate_limit(text, integer, integer) from public, anon, authenticated;
grant execute on function public.consume_notification_rate_limit(text, integer, integer) to service_role;
