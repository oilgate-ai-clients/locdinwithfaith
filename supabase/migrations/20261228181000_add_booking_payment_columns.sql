-- Add Stripe payment verification columns and atomic payment confirmation RPC (2026-12-28)
-- Idempotent and additive. Preserves all existing rows, policies, and triggers.
-- Safe to deploy either before or after the site/Edge Function rollout.
-- NOTE: Requires LaVante's explicit approval before applying to production. Never run directly against live data.

-- 1. Add Stripe payment tracking columns to public.bookings.
alter table public.bookings
  add column if not exists stripe_checkout_session_id text,
  add column if not exists stripe_payment_intent_id text,
  add column if not exists payment_choice text check (payment_choice is null or payment_choice in ('deposit', 'full')),
  add column if not exists amount_paid_cents integer check (amount_paid_cents is null or amount_paid_cents >= 0),
  add column if not exists paid_at timestamptz,
  add column if not exists payment_slot_conflict boolean not null default false;

-- Unique partial index so each Stripe Checkout Session maps to at most one booking row.
create unique index if not exists idx_bookings_stripe_checkout_session_id
  on public.bookings (stripe_checkout_session_id)
  where stripe_checkout_session_id is not null;

-- 2. Atomic payment confirmation serialized under pg_advisory_xact_lock(731030)
--    (matching public.validate_booking_schedule in supabase/round7-booking-calendar.sql).
--    If another booking already confirmed the same slot, records the Stripe payment details and
--    sets payment_slot_conflict = true instead of dropping the payment record.
create or replace function public.confirm_booking_payment(
  p_booking_id uuid,
  p_checkout_session_id text,
  p_payment_intent_id text,
  p_payment_choice text,
  p_amount_paid_cents integer,
  p_paid_at timestamptz default now()
)
returns table(
  outcome text,
  booking_status text,
  slot_conflict boolean
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_booking public.bookings%rowtype;
  v_paid_at timestamptz := coalesce(p_paid_at, now());
  v_has_overlap boolean := false;
begin
  if p_booking_id is null
     or p_checkout_session_id is null
     or trim(p_checkout_session_id) = ''
     or p_payment_choice not in ('deposit', 'full')
     or p_amount_paid_cents is null
     or p_amount_paid_cents < 0 then
    raise exception 'Invalid payment confirmation arguments.';
  end if;

  -- Serialize with validate_booking_schedule and concurrent webhook deliveries.
  perform pg_advisory_xact_lock(731030);

  select *
    into v_booking
    from public.bookings
   where id = p_booking_id
   for update;

  if not found then
    return query select 'not_found'::text, null::text, false;
    return;
  end if;

  -- Idempotent replay: already paid (by this session or earlier verified payment).
  if v_booking.paid_at is not null then
    return query select 'already_paid'::text, v_booking.status, coalesce(v_booking.payment_slot_conflict, false);
    return;
  end if;

  -- Booking was already manually confirmed by the studio: record Stripe payment details.
  if v_booking.status = 'confirmed' then
    update public.bookings
       set stripe_checkout_session_id = p_checkout_session_id,
           stripe_payment_intent_id = coalesce(nullif(trim(p_payment_intent_id), ''), stripe_payment_intent_id),
           payment_choice = p_payment_choice,
           amount_paid_cents = p_amount_paid_cents,
           paid_at = v_paid_at,
           payment_slot_conflict = false
     where id = p_booking_id;

    return query select 'confirmed'::text, 'confirmed'::text, false;
    return;
  end if;

  -- Booking is no longer pending_deposit (e.g. cancelled/no_show/completed): preserve payment and flag conflict.
  if v_booking.status <> 'pending_deposit' then
    update public.bookings
       set stripe_checkout_session_id = p_checkout_session_id,
           stripe_payment_intent_id = coalesce(nullif(trim(p_payment_intent_id), ''), stripe_payment_intent_id),
           payment_choice = p_payment_choice,
           amount_paid_cents = p_amount_paid_cents,
           paid_at = v_paid_at,
           payment_slot_conflict = true
     where id = p_booking_id;

    return query select 'slot_conflict'::text, v_booking.status, true;
    return;
  end if;

  -- Check for any already-confirmed booking overlapping this slot.
  if v_booking.appointment_time is not null then
    select exists (
      select 1
        from public.bookings b
       where b.id <> v_booking.id
         and b.status = 'confirmed'
         and b.appointment_time is not null
         and b.appointment_time < v_booking.appointment_time + make_interval(mins => v_booking.duration_minutes)
         and b.appointment_time + make_interval(mins => b.duration_minutes) > v_booking.appointment_time
    ) into v_has_overlap;
  end if;

  if v_has_overlap then
    update public.bookings
       set stripe_checkout_session_id = p_checkout_session_id,
           stripe_payment_intent_id = coalesce(nullif(trim(p_payment_intent_id), ''), stripe_payment_intent_id),
           payment_choice = p_payment_choice,
           amount_paid_cents = p_amount_paid_cents,
           paid_at = v_paid_at,
           payment_slot_conflict = true
     where id = p_booking_id;

    return query select 'slot_conflict'::text, v_booking.status, true;
    return;
  end if;

  begin
    update public.bookings
       set status = 'confirmed',
           confirmed_by = coalesce(confirmed_by, 'stripe_webhook'),
           confirmed_at = coalesce(confirmed_at, v_paid_at),
           stripe_checkout_session_id = p_checkout_session_id,
           stripe_payment_intent_id = coalesce(nullif(trim(p_payment_intent_id), ''), stripe_payment_intent_id),
           payment_choice = p_payment_choice,
           amount_paid_cents = p_amount_paid_cents,
           paid_at = v_paid_at,
           payment_slot_conflict = false
     where id = p_booking_id;

    return query select 'confirmed'::text, 'confirmed'::text, false;
    return;
  exception when raise_exception then
    -- If validate_booking_schedule rejected confirmation (e.g. slot overlap or schedule boundary),
    -- never drop the verified Stripe payment record: preserve payment fields and flag the conflict.
    update public.bookings
       set stripe_checkout_session_id = p_checkout_session_id,
           stripe_payment_intent_id = coalesce(nullif(trim(p_payment_intent_id), ''), stripe_payment_intent_id),
           payment_choice = p_payment_choice,
           amount_paid_cents = p_amount_paid_cents,
           paid_at = v_paid_at,
           payment_slot_conflict = true
     where id = p_booking_id;

    return query select 'slot_conflict'::text, v_booking.status, true;
    return;
  end;
end;
$$;

revoke all on function public.confirm_booking_payment(uuid, text, text, text, integer, timestamptz)
  from public, anon, authenticated;
grant execute on function public.confirm_booking_payment(uuid, text, text, text, integer, timestamptz)
  to service_role;
