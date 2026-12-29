-- Defensive SQL verification script for 20261228180000_harden_bookings_insert.sql
-- Run against a staging Supabase/PostgreSQL database after applying the migration.
-- Wrapped in BEGIN ... ROLLBACK so zero test data persists.

begin;

do $$
declare
  v_admin_email text := 'synthetic-admin@example.test';
  v_raw_token text := repeat('a', 64);
  v_future_slot timestamptz := (
    ((now() at time zone 'America/Phoenix')::date + 7)::timestamp + time '10:00'
  ) at time zone 'America/Phoenix';
  v_valid_guest_id uuid := gen_random_uuid();
  v_admin_block_id uuid := gen_random_uuid();
  v_stored_hash text;
  v_failed boolean;
begin
  -- Seed a synthetic studio admin for the admin block test (rolled back at end).
  insert into public.studio_admins (email)
  values (v_admin_email)
  on conflict do nothing;

  -- Switch to anon role to test RLS + triggers as an unauthenticated caller.
  execute 'set local role anon';
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);

  -- 1. Reject forged proof_path.
  v_failed := false;
  begin
    insert into public.bookings (
      id, client_name, client_email, service_name, appointment_time,
      duration_minutes, deposit_amount, estimated_total, status, source,
      booking_access_token_hash, proof_path
    ) values (
      gen_random_uuid(), 'Synthetic Guest', 'guest@example.test', 'Retwist + Style', v_future_slot,
      120, 20, 70, 'pending_deposit', 'site_request', v_raw_token, 'forged/proof.png'
    );
  exception when others then v_failed := true;
  end;
  if not v_failed then raise exception 'FAIL: anon insert with forged proof_path should fail'; end if;

  -- 2. Reject forged proof_uploaded_at.
  v_failed := false;
  begin
    insert into public.bookings (
      id, client_name, client_email, service_name, appointment_time,
      duration_minutes, deposit_amount, estimated_total, status, source,
      booking_access_token_hash, proof_uploaded_at
    ) values (
      gen_random_uuid(), 'Synthetic Guest', 'guest@example.test', 'Retwist + Style', v_future_slot,
      120, 20, 70, 'pending_deposit', 'site_request', v_raw_token, now()
    );
  exception when others then v_failed := true;
  end;
  if not v_failed then raise exception 'FAIL: anon insert with forged proof_uploaded_at should fail'; end if;

  -- 3. Reject forged hair_photo_paths.
  v_failed := false;
  begin
    insert into public.bookings (
      id, client_name, client_email, service_name, appointment_time,
      duration_minutes, deposit_amount, estimated_total, status, source,
      booking_access_token_hash, hair_photo_paths
    ) values (
      gen_random_uuid(), 'Synthetic Guest', 'guest@example.test', 'Retwist + Style', v_future_slot,
      120, 20, 70, 'pending_deposit', 'site_request', v_raw_token, array['forged/hair.jpg']
    );
  exception when others then v_failed := true;
  end;
  if not v_failed then raise exception 'FAIL: anon insert with forged hair_photo_paths should fail'; end if;

  -- 4. Reject forged hair_photo_received_at.
  v_failed := false;
  begin
    insert into public.bookings (
      id, client_name, client_email, service_name, appointment_time,
      duration_minutes, deposit_amount, estimated_total, status, source,
      booking_access_token_hash, hair_photo_received_at
    ) values (
      gen_random_uuid(), 'Synthetic Guest', 'guest@example.test', 'Retwist + Style', v_future_slot,
      120, 20, 70, 'pending_deposit', 'site_request', v_raw_token, now()
    );
  exception when others then v_failed := true;
  end;
  if not v_failed then raise exception 'FAIL: anon insert with forged hair_photo_received_at should fail'; end if;

  -- 5. Reject forged client_change_request.
  v_failed := false;
  begin
    insert into public.bookings (
      id, client_name, client_email, service_name, appointment_time,
      duration_minutes, deposit_amount, estimated_total, status, source,
      booking_access_token_hash, client_change_request
    ) values (
      gen_random_uuid(), 'Synthetic Guest', 'guest@example.test', 'Retwist + Style', v_future_slot,
      120, 20, 70, 'pending_deposit', 'site_request', v_raw_token, 'Forged change request'
    );
  exception when others then v_failed := true;
  end;
  if not v_failed then raise exception 'FAIL: anon insert with forged client_change_request should fail'; end if;

  -- 6. Reject NULL appointment_time.
  v_failed := false;
  begin
    insert into public.bookings (
      id, client_name, client_email, service_name, appointment_time,
      duration_minutes, deposit_amount, estimated_total, status, source,
      booking_access_token_hash
    ) values (
      gen_random_uuid(), 'Synthetic Guest', 'guest@example.test', 'Retwist + Style', null,
      120, 20, 70, 'pending_deposit', 'site_request', v_raw_token
    );
  exception when others then v_failed := true;
  end;
  if not v_failed then raise exception 'FAIL: anon insert with NULL appointment_time should fail'; end if;

  -- 7. Reject deposit_amount <= 0.
  v_failed := false;
  begin
    insert into public.bookings (
      id, client_name, client_email, service_name, appointment_time,
      duration_minutes, deposit_amount, estimated_total, status, source,
      booking_access_token_hash
    ) values (
      gen_random_uuid(), 'Synthetic Guest', 'guest@example.test', 'Retwist + Style', v_future_slot,
      120, 0, 70, 'pending_deposit', 'site_request', v_raw_token
    );
  exception when others then v_failed := true;
  end;
  if not v_failed then raise exception 'FAIL: anon insert with deposit_amount = 0 should fail'; end if;

  -- 8. Reject duration_minutes outside 15..480.
  v_failed := false;
  begin
    insert into public.bookings (
      id, client_name, client_email, service_name, appointment_time,
      duration_minutes, deposit_amount, estimated_total, status, source,
      booking_access_token_hash
    ) values (
      gen_random_uuid(), 'Synthetic Guest', 'guest@example.test', 'Retwist + Style', v_future_slot,
      600, 20, 70, 'pending_deposit', 'site_request', v_raw_token
    );
  exception when others then v_failed := true;
  end;
  if not v_failed then raise exception 'FAIL: anon insert with duration_minutes = 600 should fail'; end if;

  -- 9. Reject estimated_total > 5000.
  v_failed := false;
  begin
    insert into public.bookings (
      id, client_name, client_email, service_name, appointment_time,
      duration_minutes, deposit_amount, estimated_total, status, source,
      booking_access_token_hash
    ) values (
      gen_random_uuid(), 'Synthetic Guest', 'guest@example.test', 'Retwist + Style', v_future_slot,
      120, 20, 9999, 'pending_deposit', 'site_request', v_raw_token
    );
  exception when others then v_failed := true;
  end;
  if not v_failed then raise exception 'FAIL: anon insert with estimated_total > 5000 should fail'; end if;

  -- 10. Reject tokenless guest insert (booking_access_token_hash IS NULL).
  v_failed := false;
  begin
    insert into public.bookings (
      id, client_name, client_email, service_name, appointment_time,
      duration_minutes, deposit_amount, estimated_total, status, source,
      booking_access_token_hash
    ) values (
      gen_random_uuid(), 'Synthetic Guest', 'guest@example.test', 'Retwist + Style', v_future_slot,
      120, 20, 70, 'pending_deposit', 'site_request', null
    );
  exception when others then v_failed := true;
  end;
  if not v_failed then raise exception 'FAIL: anon insert without booking_access_token_hash should fail'; end if;

  -- 11. Valid guest insert succeeds (including Loc Reattachments 1-5 locs where estimated_total < deposit_amount).
  insert into public.bookings (
    id, client_name, client_email, service_name, appointment_time,
    duration_minutes, deposit_amount, estimated_total, status, source,
    booking_access_token_hash
  ) values (
    v_valid_guest_id, 'Synthetic Guest', 'guest@example.test', 'Loc Reattachments · 1–5 locs', v_future_slot,
    240, 50, 10, 'pending_deposit', 'site_request', v_raw_token
  );

  -- 12. Admin user (public.is_studio_admin()) can still create a zero-deposit calendar block.
  execute 'reset role';
  execute 'set local role authenticated';
  perform set_config(
    'request.jwt.claims',
    json_build_object('role', 'authenticated', 'email', v_admin_email)::text,
    true
  );

  insert into public.bookings (
    id, client_name, client_email, service_name, appointment_time,
    appointment_label, duration_minutes, deposit_amount, estimated_total,
    status, source, notes, email_updates_opt_in
  ) values (
    v_admin_block_id, 'Blocked', v_admin_email, 'Blocked', v_future_slot,
    'Synthetic Block', 120, 0, 0, 'pending_deposit', 'manual_proof', 'Personal time', false
  );

  -- Verify the guest token was hashed by the BEFORE INSERT trigger.
  execute 'reset role';
  select booking_access_token_hash into v_stored_hash from public.bookings where id = v_valid_guest_id;
  if v_stored_hash is null or v_stored_hash = v_raw_token then
    raise exception 'FAIL: guest booking_access_token_hash was not hashed';
  end if;

  raise notice 'ALL BOOKINGS INSERT HARDENING SQL ASSERTIONS PASSED';
end;
$$;

rollback;
