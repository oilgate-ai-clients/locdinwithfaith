-- Defensive SQL verification script for 20261227190500_harden_booking_ownership.sql,
-- 20261229164500_enforce_fail_closed_guest_tokens.sql,
-- 20261229170000_enforce_post_rollout_booking_guards.sql,
-- and 20261229183000_verify_guest_storage_upload_token.sql.
-- Run against a staging Supabase/PostgreSQL database after applying all four migrations.
-- Wrapped in BEGIN ... ROLLBACK so zero test data persists.

begin;

do $$
declare
  v_user_a uuid := '11111111-1111-4111-8111-111111111111';
  v_user_b uuid := '22222222-2222-4222-8222-222222222222';
  v_booking_a uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  v_booking_guest uuid := 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  v_booking_tokenless uuid := 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  v_booking_confirmed uuid := 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  v_booking_future_ts uuid := 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
  v_raw_token text := repeat('a', 64);
  v_wrong_token text := repeat('b', 64);
  v_stored_hash text;
  v_stored_expiry timestamptz;
  v_stored_created_at timestamptz;
  v_proof_path text;
  v_ok boolean;
  v_failed_as_expected boolean := false;
  v_status text;
begin
  -- Seed synthetic auth users and a synthetic studio admin if missing.
  insert into auth.users (id, email)
  values (v_user_a, 'user-a-test@example.com'),
         (v_user_b, 'user-b-test@example.com')
  on conflict (id) do nothing;

  insert into public.studio_admins (email)
  values ('admin-test@example.com')
  on conflict (email) do nothing;

  -- Seed User A's pending booking.
  insert into public.bookings (
    id, user_id, client_name, client_email, service_name,
    appointment_label, deposit_amount, status, source
  ) values (
    v_booking_a, v_user_a, 'Client A', 'user-a-test@example.com', 'Retwist + Style',
    'Test Slot A', 20, 'pending_deposit', 'site_request'
  );

  -- Seed User A's confirmed booking.
  insert into public.bookings (
    id, user_id, client_name, client_email, service_name,
    appointment_label, deposit_amount, status, source
  ) values (
    v_booking_confirmed, v_user_a, 'Client A', 'user-a-test@example.com', 'Retwist + Style',
    'Test Slot Confirmed', 20, 'confirmed', 'site_request'
  );

  -- 0a. Non-admin guest booking insert WITHOUT a token (NULL or blank) must be rejected.
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);

  v_failed_as_expected := false;
  begin
    insert into public.bookings (
      id, user_id, client_name, client_email, service_name,
      appointment_label, deposit_amount, status, source
    ) values (
      gen_random_uuid(), null, 'Tokenless Guest', 'tokenless-guest@example.com', 'Retwist + Style',
      'Test Slot Tokenless', 20, 'pending_deposit', 'site_request'
    );
  exception when others then
    v_failed_as_expected := true;
  end;
  if not v_failed_as_expected then
    raise exception 'FAIL: non-admin guest booking insert with NULL token hash should have been rejected';
  end if;

  v_failed_as_expected := false;
  begin
    insert into public.bookings (
      id, user_id, client_name, client_email, service_name,
      appointment_label, deposit_amount, status, source, booking_access_token_hash
    ) values (
      gen_random_uuid(), null, 'Blank Token Guest', 'blank-token-guest@example.com', 'Retwist + Style',
      'Test Slot Blank Token', 20, 'pending_deposit', 'site_request', '   '
    );
  exception when others then
    v_failed_as_expected := true;
  end;
  if not v_failed_as_expected then
    raise exception 'FAIL: non-admin guest booking insert with blank token hash should have been rejected';
  end if;

  -- 0a-admin. Studio admin (is_studio_admin()) may still insert a tokenless calendar block.
  perform set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'email', 'admin-test@example.com')::text, true);
  insert into public.bookings (
    id, user_id, client_name, client_email, service_name,
    appointment_label, deposit_amount, status, source
  ) values (
    v_booking_tokenless, null, 'Admin Block', 'admin-test@example.com', 'Retwist + Style',
    'Test Slot Admin Block', 20, 'pending_deposit', 'site_request'
  );

  select booking_access_token_hash, booking_access_token_expires_at
    into v_stored_hash, v_stored_expiry
    from public.bookings
   where id = v_booking_tokenless;

  if v_stored_hash is not null or v_stored_expiry is not null then
    raise exception 'FAIL: admin-created tokenless calendar block should keep NULL token hash and expiry';
  end if;

  -- Reset JWT claims to anon for subsequent guest insert tests.
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);

  -- 0a-ts. Non-admin insert with a future created_at must be overwritten to now().
  insert into public.bookings (
    id, user_id, client_name, client_email, service_name,
    appointment_label, deposit_amount, status, source, booking_access_token_hash, created_at
  ) values (
    v_booking_future_ts, null, 'Future Ts Guest', 'future-ts@example.com', 'Retwist + Style',
    'Test Slot Future Ts', 20, 'pending_deposit', 'site_request', v_raw_token, now() + interval '30 days'
  );

  select created_at into v_stored_created_at from public.bookings where id = v_booking_future_ts;
  if v_stored_created_at > now() + interval '1 minute' or v_stored_created_at < now() - interval '1 minute' then
    raise exception 'FAIL: non-admin future created_at was not overwritten to now() (got %)', v_stored_created_at;
  end if;

  -- 0b. Malformed non-empty guest token must still be rejected.
  v_failed_as_expected := false;
  begin
    insert into public.bookings (
      id, user_id, client_name, client_email, service_name,
      appointment_label, deposit_amount, status, source, booking_access_token_hash
    ) values (
      gen_random_uuid(), null, 'Bad Token Guest', 'bad-token@example.com', 'Retwist + Style',
      'Test Slot Bad', 20, 'pending_deposit', 'site_request', 'not-a-valid-64-hex-token'
    );
  exception when others then
    v_failed_as_expected := true;
  end;
  if not v_failed_as_expected then
    raise exception 'FAIL: malformed non-empty guest access token should have been rejected';
  end if;

  -- 0c. Seed valid guest booking with raw 64-char hex token; trigger must SHA-256 hash it and set >= 7-day expiry.
  insert into public.bookings (
    id, user_id, client_name, client_email, service_name,
    appointment_label, deposit_amount, status, source, booking_access_token_hash
  ) values (
    v_booking_guest, null, 'Guest Client', 'guest-test@example.com', 'Retwist + Style',
    'Test Slot Guest', 20, 'pending_deposit', 'site_request', v_raw_token
  );

  select booking_access_token_hash, booking_access_token_expires_at
    into v_stored_hash, v_stored_expiry
    from public.bookings
   where id = v_booking_guest;

  if v_stored_hash is null or v_stored_hash = v_raw_token then
    raise exception 'FAIL: guest token was not hashed by BEFORE INSERT trigger';
  end if;
  if v_stored_hash <> encode(extensions.digest(v_raw_token, 'sha256'), 'hex') then
    raise exception 'FAIL: guest token SHA-256 hash mismatch';
  end if;
  if v_stored_expiry is null or v_stored_expiry < now() + interval '6 days 23 hours 55 minutes' then
    raise exception 'FAIL: guest token expiry was not set to at least 7 days from now';
  end if;

  -- 1. Cross-user access test: switch JWT claims to User B and verify RPCs & storage check fail on User A's booking.
  perform set_config('request.jwt.claims', json_build_object('sub', v_user_b::text, 'role', 'authenticated', 'email', 'user-b-test@example.com')::text, true);

  v_ok := public.attach_deposit_proof(v_booking_a, v_booking_a::text || '/proof.png', null);
  if v_ok then
    raise exception 'FAIL: User B was allowed to call attach_deposit_proof on User A booking';
  end if;

  v_ok := public.attach_hair_photo(v_booking_a, v_booking_a::text || '/hair.jpg', null);
  if v_ok then
    raise exception 'FAIL: User B was allowed to call attach_hair_photo on User A booking';
  end if;

  v_ok := public.can_upload_to_booking(v_booking_a::text || '/hair.jpg', array['pending_deposit', 'confirmed']);
  if v_ok then
    raise exception 'FAIL: User B passed can_upload_to_booking on User A booking';
  end if;

  -- 2. Signed-in owner (User A) succeeds once on attach_deposit_proof, but cannot overwrite proof_path.
  perform set_config('request.jwt.claims', json_build_object('sub', v_user_a::text, 'role', 'authenticated', 'email', 'user-a-test@example.com')::text, true);

  v_ok := public.can_upload_to_booking(v_booking_a::text || '/proof-1.png', array['pending_deposit']);
  if not v_ok then
    raise exception 'FAIL: User A should be allowed to upload deposit proof to own pending booking';
  end if;

  v_ok := public.attach_deposit_proof(v_booking_a, v_booking_a::text || '/proof-1.png', null);
  if not v_ok then
    raise exception 'FAIL: User A first attach_deposit_proof should succeed';
  end if;

  v_ok := public.attach_deposit_proof(v_booking_a, v_booking_a::text || '/proof-2.png', null);
  if v_ok then
    raise exception 'FAIL: second attach_deposit_proof must fail when proof_path is already set';
  end if;

  select proof_path into v_proof_path from public.bookings where id = v_booking_a;
  if v_proof_path <> v_booking_a::text || '/proof-1.png' then
    raise exception 'FAIL: original proof_path was overwritten';
  end if;

  -- 2b. Confirmed bookings ALLOW hair photo uploads/attaches, while STILL rejecting deposit proofs.
  if not public.can_upload_to_booking(v_booking_confirmed::text || '/hair-after-confirm.jpg', array['pending_deposit', 'confirmed']) then
    raise exception 'FAIL: User A should be allowed to upload hair photo on confirmed booking';
  end if;

  if not public.attach_hair_photo(v_booking_confirmed, v_booking_confirmed::text || '/hair-after-confirm.jpg', null) then
    raise exception 'FAIL: User A should be allowed to attach hair photo on confirmed booking';
  end if;

  if public.can_upload_to_booking(v_booking_confirmed::text || '/proof.png', array['pending_deposit']) then
    raise exception 'FAIL: deposit-proof upload should be rejected on confirmed booking';
  end if;

  if public.attach_deposit_proof(v_booking_confirmed, v_booking_confirmed::text || '/proof.png', null) then
    raise exception 'FAIL: attach_deposit_proof should be rejected on confirmed booking';
  end if;

  -- 2c. Terminal statuses (completed, cancelled, no_show) reject both deposit proofs and hair photos.
  foreach v_status in array array['completed', 'cancelled', 'no_show'] loop
    update public.bookings set status = v_status, proof_path = null where id = v_booking_confirmed;

    if public.attach_deposit_proof(v_booking_confirmed, v_booking_confirmed::text || '/proof.png', null) then
      raise exception 'FAIL: attach_deposit_proof succeeded for status=%', v_status;
    end if;

    if public.attach_hair_photo(v_booking_confirmed, v_booking_confirmed::text || '/hair.jpg', null) then
      raise exception 'FAIL: attach_hair_photo succeeded for status=%', v_status;
    end if;

    if public.can_upload_to_booking(v_booking_confirmed::text || '/photo.png', array['pending_deposit', 'confirmed']) then
      raise exception 'FAIL: can_upload_to_booking succeeded for status=%', v_status;
    end if;
  end loop;

  -- 3. Fake-UUID and path-traversal upload test as anon.
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);

  if public.can_upload_to_booking('00000000-0000-0000-0000-000000000000/junk.png', array['pending_deposit', 'confirmed']) then
    raise exception 'FAIL: fake UUID upload was allowed';
  end if;

  if public.can_upload_to_booking(v_booking_a::text || '/../other.png', array['pending_deposit', 'confirmed']) then
    raise exception 'FAIL: path traversal upload was allowed';
  end if;

  if public.can_upload_to_booking(v_booking_guest::text || '/../other.png', array['pending_deposit', 'confirmed']) then
    raise exception 'FAIL: guest path traversal upload was allowed';
  end if;

  -- 4. Tokenless guest/admin-block bookings fail closed for unauthenticated callers.
  if public.can_upload_to_booking(v_booking_tokenless::text || '/proof.png', array['pending_deposit']) then
    raise exception 'FAIL: unauthenticated upload to tokenless booking should be rejected';
  end if;

  if public.attach_deposit_proof(v_booking_tokenless, v_booking_tokenless::text || '/proof.png') then
    raise exception 'FAIL: unauthenticated 2-arg attach_deposit_proof on tokenless booking should be rejected';
  end if;

  if public.attach_deposit_proof(v_booking_tokenless, v_booking_tokenless::text || '/proof.png', v_raw_token) then
    raise exception 'FAIL: unauthenticated 3-arg attach_deposit_proof on tokenless booking should be rejected';
  end if;

  if public.can_upload_to_booking(v_booking_tokenless::text || '/hair-1.jpg', array['pending_deposit', 'confirmed']) then
    raise exception 'FAIL: unauthenticated hair-photo upload to tokenless booking should be rejected';
  end if;

  if public.attach_hair_photo(v_booking_tokenless, v_booking_tokenless::text || '/hair-1.jpg') then
    raise exception 'FAIL: unauthenticated 2-arg attach_hair_photo on tokenless booking should be rejected';
  end if;

  if public.attach_hair_photo(v_booking_tokenless, v_booking_tokenless::text || '/hair-1.jpg', v_raw_token) then
    raise exception 'FAIL: unauthenticated 3-arg attach_hair_photo on tokenless booking should be rejected';
  end if;

  -- 4b. Studio admin retains access to tokenless bookings.
  perform set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'email', 'admin-test@example.com')::text, true);
  if not public.can_upload_to_booking(v_booking_tokenless::text || '/proof.png', array['pending_deposit']) then
    raise exception 'FAIL: studio admin should retain upload access on tokenless bookings';
  end if;
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);

  -- 5. Tokenized guest authorization test as anon.
  -- 5a. Storage upload helper MUST reject tokenized guest booking when x-booking-access-token header is missing, malformed, or wrong.
  perform set_config('request.headers', '{}', true);
  if public.can_upload_to_booking(v_booking_guest::text || '/hair-1.jpg', array['pending_deposit', 'confirmed']) then
    raise exception 'FAIL: tokenized guest can_upload_to_booking allowed without x-booking-access-token header';
  end if;

  if public.can_upload_to_booking(v_booking_guest::text || '/proof.png', array['pending_deposit']) then
    raise exception 'FAIL: tokenized guest deposit-proof upload allowed without x-booking-access-token header';
  end if;

  perform set_config('request.headers', json_build_object('x-booking-access-token', 'not-a-valid-hex-token')::text, true);
  if public.can_upload_to_booking(v_booking_guest::text || '/hair-1.jpg', array['pending_deposit', 'confirmed']) then
    raise exception 'FAIL: tokenized guest can_upload_to_booking allowed with malformed token header';
  end if;

  perform set_config('request.headers', json_build_object('x-booking-access-token', v_wrong_token)::text, true);
  if public.can_upload_to_booking(v_booking_guest::text || '/hair-1.jpg', array['pending_deposit', 'confirmed']) then
    raise exception 'FAIL: tokenized guest can_upload_to_booking allowed with wrong token header';
  end if;

  -- 5b. Storage upload helper MUST succeed with matching 64-hex token header (case-insensitive).
  perform set_config('request.headers', json_build_object('x-booking-access-token', v_raw_token)::text, true);
  if not public.can_upload_to_booking(v_booking_guest::text || '/hair-1.jpg', array['pending_deposit', 'confirmed']) then
    raise exception 'FAIL: valid pending guest booking upload with matching token header was rejected';
  end if;

  if not public.can_upload_to_booking(v_booking_guest::text || '/proof.png', array['pending_deposit']) then
    raise exception 'FAIL: valid pending guest deposit-proof upload with matching token header was rejected';
  end if;

  perform set_config('request.headers', json_build_object('x-booking-access-token', upper(v_raw_token))::text, true);
  if not public.can_upload_to_booking(v_booking_guest::text || '/hair-1.jpg', array['pending_deposit', 'confirmed']) then
    raise exception 'FAIL: uppercase matching guest token header was rejected';
  end if;

  -- Reset request.headers so RPC tests below remain independent.
  perform set_config('request.headers', '{}', true);

  if public.attach_hair_photo(v_booking_guest, v_booking_guest::text || '/hair-1.jpg', null) then
    raise exception 'FAIL: tokenized guest attach_hair_photo without token was allowed';
  end if;

  if public.attach_hair_photo(v_booking_guest, v_booking_guest::text || '/hair-1.jpg', v_wrong_token) then
    raise exception 'FAIL: tokenized guest attach_hair_photo with wrong token was allowed';
  end if;

  if not public.attach_hair_photo(v_booking_guest, v_booking_guest::text || '/hair-1.jpg', v_raw_token) then
    raise exception 'FAIL: tokenized guest attach_hair_photo with valid token failed';
  end if;

  if not public.attach_deposit_proof(v_booking_guest, v_booking_guest::text || '/proof.png', v_raw_token) then
    raise exception 'FAIL: tokenized guest attach_deposit_proof with valid token failed';
  end if;

  -- Tokenized guest can also attach a hair photo after the booking is confirmed.
  update public.bookings set status = 'confirmed' where id = v_booking_guest;
  if not public.attach_hair_photo(v_booking_guest, v_booking_guest::text || '/hair-confirmed.jpg', v_raw_token) then
    raise exception 'FAIL: tokenized guest attach_hair_photo on confirmed booking failed';
  end if;

  -- Expire the guest token and verify further uploads (even with matching header) and RPCs fail.
  update public.bookings
     set booking_access_token_expires_at = now() - interval '1 minute'
   where id = v_booking_guest;

  perform set_config('request.headers', json_build_object('x-booking-access-token', v_raw_token)::text, true);
  if public.can_upload_to_booking(v_booking_guest::text || '/hair-2.jpg', array['pending_deposit', 'confirmed']) then
    raise exception 'FAIL: expired guest booking upload was allowed';
  end if;
  perform set_config('request.headers', '{}', true);

  if public.attach_hair_photo(v_booking_guest, v_booking_guest::text || '/hair-2.jpg', v_raw_token) then
    raise exception 'FAIL: expired guest token attach_hair_photo was allowed';
  end if;

  raise notice 'ALL BOOKING OWNERSHIP SQL ASSERTIONS PASSED';
end;
$$;

rollback;
