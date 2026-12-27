-- Undo migration for 20261227190200_harden_booking_notifications.sql.
-- Restores the exact public.bookings RLS policy and schema from main.
-- NOTE: Apply to production only after explicit studio owner approval.

drop function if exists public.consume_notification_rate_limit(text, integer, integer);

drop table if exists public.notification_rate_limits;

drop policy if exists "clients insert pending bookings" on public.bookings;
create policy "clients insert pending bookings" on public.bookings
  for insert to anon, authenticated
  with check (
    status = 'pending_deposit'
    and confirmed_by is null
    and confirmed_at is null
    and (user_id is null or user_id = auth.uid())
  );

alter table public.bookings
  drop column if exists received_notification_sent_at;
