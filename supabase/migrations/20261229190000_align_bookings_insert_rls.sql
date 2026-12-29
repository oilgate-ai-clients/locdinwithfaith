-- Align public.bookings INSERT RLS policy for small quote-first reattachments and 9-12 hour durations (2026-12-29)
-- Idempotent and additive. Preserves all existing anti-forgery predicates, legacy rows,
-- and the separate "admin insert bookings" policy from 20261228180000_harden_bookings_insert.sql.
-- NOTE: Requires explicit studio owner approval before applying to production. Do not run automatically.

-- Replace "clients insert pending bookings" so:
-- 1. duration_minutes matches the table check constraint (between 15 and 720) and Expo Admin limits.
-- 2. Standard bookings require deposit_amount > 0 and deposit_amount <= 5000.
-- 3. deposit_amount = 0 is allowed strictly for quote-first small Loc Reattachments (1-5 or 6-10 locs,
--    studio or mobile) where the service deposit covers the minimum estimate (estimated_total between 10 and 85),
--    so fixed-price services and larger reattachment tiers still cannot submit zero-deposit rows.
-- 4. "admin insert bookings" remains untouched so studio admins can still create calendar blocks.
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
