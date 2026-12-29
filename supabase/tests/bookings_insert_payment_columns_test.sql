-- Defensive SQL verification script for 20261229200000_guard_bookings_insert_payment_columns.sql
-- Run against a staging Supabase/PostgreSQL database after applying the migration.
-- Wrapped in BEGIN ... ROLLBACK so zero test data persists.
-- Uses synthetic test data only.

begin;

do $$
declare
  v_admin_email text := 'synthetic-admin@example.test';
  v_client_email text := 'synthetic-client@example.test';
  v_guest_email text := 'synthetic-guest@example.test';
  v_client_uid uuid := gen_random_uuid();
  v_raw_token text := repeat('b', 64);
  v_future_slot timestamptz := (
    ((now() at time zone 'America/Phoenix')::date + 7)::timestamp + time '10:00'
  ) at time zone 'America/Phoenix';
  v_valid_guest_id uuid := gen_random_uuid();
  v_valid_client_id uuid := gen_random_uuid();
  v_admin_booking_id uuid := gen_random_uuid();
  v_stored_hash text;
  v_failed boolean;
begin
  -- Seed a synthetic studio admin for the admin insert check (rolled back at end).
  insert into public.studio_admins (email)
  values (v_admin_email)
  on conflict do nothing;

  -- ============================================================================
  -- Part A: Unauthenticated (anon) caller checks
  -- ============================================================================
  execute 'set local role anon';
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);

  -- A1. Reject forged paid_at.
  v_failed := false;
  begin
    insert into public.bookings (
      id, client_name, client_email, service_name, appointment_time,
      duration_minutes, deposit_amount, estimated_total, status, source,
      booking_access_token_hash, paid_at
    ) values (
      gen_random_uuid(), 'Synthetic Guest', v_guest_email, 'Retwist + Style', v_future_slot,
      120, 20, 70, 'pending_deposit', 'site_request', v_raw_token, now()
    );
  exception when others then v_failed := true;
  end;
  if not v_failed then raise exception 'FAIL: anon insert with forged paid_at should fail'; end if;

  -- A2. Reject forged amount_paid_cents (non-zero).
  v_failed := false;
  begin
    insert into public.bookings (
      id, client_name, client_email, service_name, appointment_time,
      duration_minutes, deposit_amount, estimated_total, status, source,
      booking_access_token_hash, amount_paid_cents
    ) values (
      gen_random_uuid(), 'Synthetic Guest', v_guest_email, 'Retwist + Style', v_future_slot,
      120, 20, 70, 'pending_deposit', 'site_request', v_raw_token, 2000
    );
  exception when others then v_failed := true;
  end;
  if not v_failed then raise exception 'FAIL: anon insert with forged amount_paid_cents should fail'; end if;

  -- A3. Reject forged amount_paid_cents (explicit zero).
  v_failed := false;
  begin
    insert into public.bookings (
      id, client_name, client_email, service_name, appointment_time,
      duration_minutes, deposit_amount, estimated_total, status, source,
      booking_access_token_hash, amount_paid_cents
    ) values (
      gen_random_uuid(), 'Synthetic Guest', v_guest_email, 'Retwist + Style', v_future_slot,
      120, 20, 70, 'pending_deposit', 'site_request', v_raw_token, 0
    );
  exception when others then v_failed := true;
  end;
  if not v_failed then raise exception 'FAIL: anon insert with explicit amount_paid_cents = 0 should fail'; end if;

  -- A4. Reject forged amount_paid.
  v_failed := false;
  begin
    insert into public.bookings (
      id, client_name, client_email, service_name, appointment_time,
      duration_minutes, deposit_amount, estimated_total, status, source,
      booking_access_token_hash, amount_paid
    ) values (
      gen_random_uuid(), 'Synthetic Guest', v_guest_email, 'Retwist + Style', v_future_slot,
      120, 20, 70, 'pending_deposit', 'site_request', v_raw_token, 70
    );
  exception when others then v_failed := true;
  end;
  if not v_failed then raise exception 'FAIL: anon insert with forged amount_paid should fail'; end if;

  -- A5. Reject forged stripe_checkout_session_id.
  v_failed := false;
  begin
    insert into public.bookings (
      id, client_name, client_email, service_name, appointment_time,
      duration_minutes, deposit_amount, estimated_total, status, source,
      booking_access_token_hash, stripe_checkout_session_id
    ) values (
      gen_random_uuid(), 'Synthetic Guest', v_guest_email, 'Retwist + Style', v_future_slot,
      120, 20, 70, 'pending_deposit', 'site_request', v_raw_token, 'cs_test_synthetic_forged_anon'
    );
  exception when others then v_failed := true;
  end;
  if not v_failed then raise exception 'FAIL: anon insert with forged stripe_checkout_session_id should fail'; end if;

  -- A6. Reject forged stripe_payment_intent_id.
  v_failed := false;
  begin
    insert into public.bookings (
      id, client_name, client_email, service_name, appointment_time,
      duration_minutes, deposit_amount, estimated_total, status, source,
      booking_access_token_hash, stripe_payment_intent_id
    ) values (
      gen_random_uuid(), 'Synthetic Guest', v_guest_email, 'Retwist + Style', v_future_slot,
      120, 20, 70, 'pending_deposit', 'site_request', v_raw_token, 'pi_synthetic_forged_anon'
    );
  exception when others then v_failed := true;
  end;
  if not v_failed then raise exception 'FAIL: anon insert with forged stripe_payment_intent_id should fail'; end if;

  -- A7. Reject forged payment_slot_conflict = true.
  v_failed := false;
  begin
    insert into public.bookings (
      id, client_name, client_email, service_name, appointment_time,
      duration_minutes, deposit_amount, estimated_total, status, source,
      booking_access_token_hash, payment_slot_conflict
    ) values (
      gen_random_uuid(), 'Synthetic Guest', v_guest_email, 'Retwist + Style', v_future_slot,
      120, 20, 70, 'pending_deposit', 'site_request', v_raw_token, true
    );
  exception when others then v_failed := true;
  end;
  if not v_failed then raise exception 'FAIL: anon insert with forged payment_slot_conflict should fail'; end if;

  -- A8. Valid guest insert omitting server-owned payment columns and choosing payment_choice = 'deposit' succeeds.
  insert into public.bookings (
    id, client_name, client_email, service_name, appointment_time,
    duration_minutes, deposit_amount, estimated_total, status, source,
    booking_access_token_hash, payment_choice
  ) values (
    v_valid_guest_id, 'Synthetic Guest', v_guest_email, 'Retwist + Style', v_future_slot,
    120, 20, 70, 'pending_deposit', 'site_request', v_raw_token, 'deposit'
  );

  -- ============================================================================
  -- Part B: Non-admin authenticated caller checks
  -- ============================================================================
  execute 'reset role';
  execute 'set local role authenticated';
  perform set_config(
    'request.jwt.claims',
    json_build_object(
      'role', 'authenticated',
      'sub', v_client_uid::text,
      'email', v_client_email
    )::text,
    true
  );

  -- B1. Reject forged paid_at.
  v_failed := false;
  begin
    insert into public.bookings (
      id, user_id, client_name, client_email, service_name, appointment_time,
      duration_minutes, deposit_amount, estimated_total, status, source, paid_at
    ) values (
      gen_random_uuid(), v_client_uid, 'Synthetic Client', v_client_email, 'Retwist + Style', v_future_slot,
      120, 20, 70, 'pending_deposit', 'site_request', now()
    );
  exception when others then v_failed := true;
  end;
  if not v_failed then raise exception 'FAIL: authenticated client insert with forged paid_at should fail'; end if;

  -- B2. Reject forged amount_paid_cents.
  v_failed := false;
  begin
    insert into public.bookings (
      id, user_id, client_name, client_email, service_name, appointment_time,
      duration_minutes, deposit_amount, estimated_total, status, source, amount_paid_cents
    ) values (
      gen_random_uuid(), v_client_uid, 'Synthetic Client', v_client_email, 'Retwist + Style', v_future_slot,
      120, 20, 70, 'pending_deposit', 'site_request', 7000
    );
  exception when others then v_failed := true;
  end;
  if not v_failed then raise exception 'FAIL: authenticated client insert with forged amount_paid_cents should fail'; end if;

  -- B3. Reject forged amount_paid.
  v_failed := false;
  begin
    insert into public.bookings (
      id, user_id, client_name, client_email, service_name, appointment_time,
      duration_minutes, deposit_amount, estimated_total, status, source, amount_paid
    ) values (
      gen_random_uuid(), v_client_uid, 'Synthetic Client', v_client_email, 'Retwist + Style', v_future_slot,
      120, 20, 70, 'pending_deposit', 'site_request', 70
    );
  exception when others then v_failed := true;
  end;
  if not v_failed then raise exception 'FAIL: authenticated client insert with forged amount_paid should fail'; end if;

  -- B4. Reject forged stripe_checkout_session_id.
  v_failed := false;
  begin
    insert into public.bookings (
      id, user_id, client_name, client_email, service_name, appointment_time,
      duration_minutes, deposit_amount, estimated_total, status, source, stripe_checkout_session_id
    ) values (
      gen_random_uuid(), v_client_uid, 'Synthetic Client', v_client_email, 'Retwist + Style', v_future_slot,
      120, 20, 70, 'pending_deposit', 'site_request', 'cs_test_synthetic_forged_client'
    );
  exception when others then v_failed := true;
  end;
  if not v_failed then raise exception 'FAIL: authenticated client insert with forged stripe_checkout_session_id should fail'; end if;

  -- B5. Reject forged stripe_payment_intent_id.
  v_failed := false;
  begin
    insert into public.bookings (
      id, user_id, client_name, client_email, service_name, appointment_time,
      duration_minutes, deposit_amount, estimated_total, status, source, stripe_payment_intent_id
    ) values (
      gen_random_uuid(), v_client_uid, 'Synthetic Client', v_client_email, 'Retwist + Style', v_future_slot,
      120, 20, 70, 'pending_deposit', 'site_request', 'pi_synthetic_forged_client'
    );
  exception when others then v_failed := true;
  end;
  if not v_failed then raise exception 'FAIL: authenticated client insert with forged stripe_payment_intent_id should fail'; end if;

  -- B6. Reject forged payment_slot_conflict = true.
  v_failed := false;
  begin
    insert into public.bookings (
      id, user_id, client_name, client_email, service_name, appointment_time,
      duration_minutes, deposit_amount, estimated_total, status, source, payment_slot_conflict
    ) values (
      gen_random_uuid(), v_client_uid, 'Synthetic Client', v_client_email, 'Retwist + Style', v_future_slot,
      120, 20, 70, 'pending_deposit', 'site_request', true
    );
  exception when others then v_failed := true;
  end;
  if not v_failed then raise exception 'FAIL: authenticated client insert with forged payment_slot_conflict should fail'; end if;

  -- B7. Valid signed-in client insert omitting server-owned payment columns and choosing payment_choice = 'full' succeeds.
  insert into public.bookings (
    id, user_id, client_name, client_email, service_name, appointment_time,
    duration_minutes, deposit_amount, estimated_total, status, source, payment_choice
  ) values (
    v_valid_client_id, v_client_uid, 'Synthetic Client', v_client_email, 'Retwist + Style', v_future_slot,
    120, 20, 70, 'pending_deposit', 'site_request', 'full'
  );

  -- ============================================================================
  -- Part C: Studio admin caller checks
  -- ============================================================================
  execute 'reset role';
  execute 'set local role authenticated';
  perform set_config(
    'request.jwt.claims',
    json_build_object(
      'role', 'authenticated',
      'email', v_admin_email
    )::text,
    true
  );

  -- C1. Studio admin insert (including calendar blocks or pre-recorded payment details) succeeds.
  insert into public.bookings (
    id, client_name, client_email, service_name, appointment_time,
    appointment_label, duration_minutes, deposit_amount, estimated_total,
    status, source, notes, email_updates_opt_in, paid_at, amount_paid_cents, amount_paid
  ) values (
    v_admin_booking_id, 'Synthetic Admin Entry', v_admin_email, 'Retwist + Style', v_future_slot,
    'Synthetic Admin Entry', 120, 20, 70,
    'confirmed', 'manual_proof', 'Synthetic admin test', false, now(), 2000, 20
  );

  -- Verify guest token hashing still ran alongside the new payment-column guard.
  execute 'reset role';
  select booking_access_token_hash into v_stored_hash from public.bookings where id = v_valid_guest_id;
  if v_stored_hash is null or v_stored_hash = v_raw_token then
    raise exception 'FAIL: guest booking_access_token_hash was not hashed';
  end if;

  raise notice 'ALL BOOKINGS INSERT PAYMENT COLUMNS GUARD SQL ASSERTIONS PASSED';
end;
$$;

rollback;
