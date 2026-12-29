-- Rollback for 20261228181000_add_booking_payment_columns.sql
-- Drops the atomic payment confirmation RPC, unique session index, and payment columns added to public.bookings.
-- Placed in supabase/rollbacks/ (NOT supabase/migrations/) so it is only run manually if needed.

-- 1. Drop atomic confirmation RPC.
drop function if exists public.confirm_booking_payment(uuid, text, text, text, integer, timestamptz);

-- 2. Drop unique partial index on stripe_checkout_session_id.
drop index if exists public.idx_bookings_stripe_checkout_session_id;

-- 3. Drop Stripe payment columns added to public.bookings.
alter table public.bookings
  drop column if exists payment_slot_conflict,
  drop column if exists paid_at,
  drop column if exists amount_paid_cents,
  drop column if exists payment_choice,
  drop column if exists stripe_payment_intent_id,
  drop column if exists stripe_checkout_session_id;
