-- Rollback for 20261228181500_add_booking_payment_ledger.sql
-- Removes the payment ledger check constraints and columns added to public.bookings.
-- Placed in supabase/rollbacks/ (NOT supabase/migrations/) so it is only run manually if needed.

alter table public.bookings
  drop constraint if exists bookings_payment_choice_check,
  drop constraint if exists bookings_amount_paid_check;

alter table public.bookings
  drop column if exists payment_choice,
  drop column if exists amount_paid;
