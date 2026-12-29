-- Add payment ledger columns to public.bookings (2026-12-28)
-- Idempotent and additive. Preserves all existing rows, policies, and constraints.
-- Safe to deploy either before or after the site/app update.
-- NOTE: Requires explicit studio owner approval before applying to production.

alter table public.bookings
  add column if not exists payment_choice text not null default 'deposit',
  add column if not exists amount_paid numeric(10, 2) not null default 0;

do $$
begin
  if not exists (
    select 1
      from pg_constraint
     where conname = 'bookings_payment_choice_check'
       and conrelid = 'public.bookings'::regclass
  ) then
    alter table public.bookings
      add constraint bookings_payment_choice_check
      check (payment_choice in ('deposit', 'full'));
  end if;

  if not exists (
    select 1
      from pg_constraint
     where conname = 'bookings_amount_paid_check'
       and conrelid = 'public.bookings'::regclass
  ) then
    alter table public.bookings
      add constraint bookings_amount_paid_check
      check (amount_paid >= 0);
  end if;
end $$;
