-- Undo migration for 20261229190000_align_bookings_insert_rls.sql.
-- Restores the prior "clients insert pending bookings" INSERT RLS policy from
-- 20261228180000_harden_bookings_insert.sql while keeping "admin insert bookings" intact.
-- NOTE: Apply to production only after explicit studio owner approval.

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
    and duration_minutes between 15 and 480
    and deposit_amount > 0
    and (estimated_total is null or (estimated_total >= 0 and estimated_total <= 5000))
    and (
      (user_id is not null and user_id = auth.uid())
      or (user_id is null and booking_access_token_hash is not null)
    )
  );
