-- Guard server-owned payment columns on public.bookings INSERTs (2026-12-29)
-- Idempotent and additive. Preserves all existing anti-forgery predicates,
-- 15-720 minute duration cap, scoped $0 quote-first reattachment rules,
-- payment_choice client selection, legacy rows, and "admin insert bookings".
-- NOTE: Requires explicit studio owner approval before applying to production. Do not run automatically.

-- 1. Replace "clients insert pending bookings" so unauthenticated (anon) and non-admin
--    authenticated callers cannot forge paid_at, amount_paid_cents, amount_paid,
--    stripe_checkout_session_id, stripe_payment_intent_id, or payment_slot_conflict.
--    NOTE: amount_paid defaults to 0 (NOT NULL) and payment_slot_conflict defaults to false (NOT NULL),
--    so coalesce(...) checks block forged values while allowing normal inserts that omit those columns.
--    NOTE: payment_choice remains allowed on client inserts (constrained by bookings_payment_choice_check).
drop policy if exists "clients insert pending bookings" on public.bookings;
create policy "clients insert pending bookings" on public.bookings
  for insert to anon, authenticated
  with check (
    status = 'pending_deposit'
    and confirmed_by is null
    and confirmed_at is null
    and received_notification_sent_at is null
    and proof_path is null
    and proof_uploaded_at is null
    and coalesce(array_length(hair_photo_paths, 1), 0) = 0
    and hair_photo_received_at is null
    and hair_photo_reminded_at is null
    and coalesce(client_change_request, '') = ''
    and client_change_requested_at is null
    and paid_at is null
    and amount_paid_cents is null
    and coalesce(amount_paid, 0) = 0
    and stripe_checkout_session_id is null
    and stripe_payment_intent_id is null
    and coalesce(payment_slot_conflict, false) = false
    and appointment_time is not null
    and duration_minutes between 15 and 720
    and (
      (deposit_amount > 0 and deposit_amount <= 5000)
      or (
        deposit_amount = 0
        and service_name ~* '^(mobile visit\s*·\s*)?loc reattachments\s*·\s*(1[–-]5|6[–-]10)\s+locs($|[^a-z0-9])'
        and estimated_total is not null
        and estimated_total between 10 and 85
      )
    )
    and (estimated_total is null or (estimated_total >= 0 and estimated_total <= 5000))
    and (
      (user_id is not null and user_id = auth.uid())
      or (user_id is null and booking_access_token_hash is not null)
    )
  );

-- 2. Defense-in-depth BEFORE INSERT trigger that rejects forged server-owned payment columns
--    for non-admin, non-service_role inserts. Raises an exception rather than silently resetting
--    values because BEFORE INSERT triggers run before RLS WITH CHECK evaluation.
create or replace function public.guard_booking_insert_payment_columns()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.is_studio_admin()
     or coalesce(auth.role(), '') = 'service_role' then
    return new;
  end if;

  if new.paid_at is not null
     or new.amount_paid_cents is not null
     or coalesce(new.amount_paid, 0) <> 0
     or new.stripe_checkout_session_id is not null
     or new.stripe_payment_intent_id is not null
     or coalesce(new.payment_slot_conflict, false) <> false then
    raise exception 'Payment confirmation fields cannot be set on client booking requests.';
  end if;

  return new;
end;
$$;

revoke all on function public.guard_booking_insert_payment_columns() from public, anon, authenticated;

drop trigger if exists booking_insert_payment_columns_guard on public.bookings;
create trigger booking_insert_payment_columns_guard
  before insert on public.bookings
  for each row execute function public.guard_booking_insert_payment_columns();
