-- Undo migration for 20261229200000_guard_bookings_insert_payment_columns.sql.
-- Drops the BEFORE INSERT payment-column guard trigger and function, and restores
-- "clients insert pending bookings" from 20261229190000_align_bookings_insert_rls.sql
-- while leaving "admin insert bookings" intact.
-- NOTE: Apply to production only after explicit studio owner approval. Do not run automatically.

drop trigger if exists booking_insert_payment_columns_guard on public.bookings;
drop function if exists public.guard_booking_insert_payment_columns();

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
