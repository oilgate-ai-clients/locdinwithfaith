import { expect, mock, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  authorizeBookingCaller,
  constantTimeEqual,
  extractBearerToken,
  GUEST_ACCESS_TOKEN_TTL_DAYS,
  GUEST_ACCESS_TOKEN_TTL_MS,
  isMissingTokenColumnError,
  sha256Hex,
  type BookingAuthRecord,
} from "../../supabase/functions/_shared/booking-auth";
import { evaluateCheckout } from "../../supabase/functions/_shared/checkout-guard";
import { SERVER_MENU } from "../../supabase/functions/_shared/server-menu";

const REPO_ROOT = resolve(import.meta.dir, "../..");
const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";
const VALID_TOKEN = "a".repeat(64);
const WRONG_TOKEN = "b".repeat(64);
const NOW_MS = Date.parse("2026-12-27T18:00:00.000Z");

test("Cross-user access: signed-in User B gets 403 and unauthenticated caller gets 401 on User A's booking", async () => {
  const booking: BookingAuthRecord = {
    user_id: USER_A,
    booking_access_token_hash: null,
    booking_access_token_expires_at: null,
  };

  const unauth = await authorizeBookingCaller({
    booking,
    callerUserId: null,
    accessToken: null,
    nowMs: NOW_MS,
  });
  expect(unauth.ok).toBe(false);
  if (!unauth.ok) expect(unauth.status).toBe(401);

  const crossUser = await authorizeBookingCaller({
    booking,
    callerUserId: USER_B,
    accessToken: null,
    nowMs: NOW_MS,
  });
  expect(crossUser.ok).toBe(false);
  if (!crossUser.ok) expect(crossUser.status).toBe(403);

  // Even supplying a syntactically valid guest token cannot bypass a signed-in user's ownership check.
  const crossUserWithToken = await authorizeBookingCaller({
    booking,
    callerUserId: USER_B,
    accessToken: VALID_TOKEN,
    nowMs: NOW_MS,
  });
  expect(crossUserWithToken.ok).toBe(false);
  if (!crossUserWithToken.ok) expect(crossUserWithToken.status).toBe(403);

  const owner = await authorizeBookingCaller({
    booking,
    callerUserId: USER_A,
    accessToken: null,
    nowMs: NOW_MS,
  });
  expect(owner).toEqual({ ok: true });
});

test("Tokenized guest checkout: valid for at least 7 days; missing, malformed, wrong, or expired token is rejected with 403", async () => {
  expect(GUEST_ACCESS_TOKEN_TTL_DAYS).toBeGreaterThanOrEqual(7);
  expect(GUEST_ACCESS_TOKEN_TTL_MS).toBeGreaterThanOrEqual(7 * 24 * 60 * 60 * 1000);

  const tokenHash = await sha256Hex(VALID_TOKEN);
  const sevenDayExpiry = new Date(NOW_MS + GUEST_ACCESS_TOKEN_TTL_MS).toISOString();
  const sixDays23HoursLater = NOW_MS + (7 * 24 - 1) * 60 * 60 * 1000;
  const pastExpiry = new Date(NOW_MS - 1000).toISOString();

  const guestBooking: BookingAuthRecord = {
    user_id: null,
    booking_access_token_hash: tokenHash,
    booking_access_token_expires_at: sevenDayExpiry,
  };

  for (const badToken of [null, "", "short", "z".repeat(64), WRONG_TOKEN]) {
    const res = await authorizeBookingCaller({
      booking: guestBooking,
      callerUserId: null,
      accessToken: badToken,
      nowMs: NOW_MS,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.status).toBe(403);
  }

  // Still valid 6 days 23 hours after booking creation (within 7-day window).
  const okNearEndOfWeek = await authorizeBookingCaller({
    booking: guestBooking,
    callerUserId: null,
    accessToken: VALID_TOKEN,
    nowMs: sixDays23HoursLater,
  });
  expect(okNearEndOfWeek).toEqual({ ok: true });

  // Expired token is rejected even when the hash matches.
  const expired = await authorizeBookingCaller({
    booking: { ...guestBooking, booking_access_token_expires_at: pastExpiry },
    callerUserId: null,
    accessToken: VALID_TOKEN,
    nowMs: NOW_MS,
  });
  expect(expired.ok).toBe(false);
  if (!expired.ok) expect(expired.status).toBe(403);

  // Exact expiry boundary (expiresAtMs <= nowMs) is also rejected.
  const exactBoundary = await authorizeBookingCaller({
    booking: guestBooking,
    callerUserId: null,
    accessToken: VALID_TOKEN,
    nowMs: NOW_MS + GUEST_ACCESS_TOKEN_TTL_MS,
  });
  expect(exactBoundary.ok).toBe(false);
  if (!exactBoundary.ok) expect(exactBoundary.status).toBe(403);

  // Matching unexpired token succeeds (case-insensitive hex).
  const okLower = await authorizeBookingCaller({
    booking: guestBooking,
    callerUserId: null,
    accessToken: VALID_TOKEN,
    nowMs: NOW_MS,
  });
  expect(okLower).toEqual({ ok: true });

  const okUpper = await authorizeBookingCaller({
    booking: guestBooking,
    callerUserId: null,
    accessToken: VALID_TOKEN.toUpperCase(),
    nowMs: NOW_MS,
  });
  expect(okUpper).toEqual({ ok: true });
});

test("Tokenless guest bookings fail closed with 403 whether or not a client token is supplied", async () => {
  for (const emptyHash of [null, "", "   "]) {
    const tokenlessGuestBooking: BookingAuthRecord = {
      user_id: null,
      booking_access_token_hash: emptyHash,
      booking_access_token_expires_at: null,
    };

    const withoutToken = await authorizeBookingCaller({
      booking: tokenlessGuestBooking,
      callerUserId: null,
      accessToken: null,
      nowMs: NOW_MS,
    });
    expect(withoutToken).toEqual({
      ok: false,
      status: 403,
      error: "Valid booking access token required",
    });

    const withClientToken = await authorizeBookingCaller({
      booking: tokenlessGuestBooking,
      callerUserId: null,
      accessToken: VALID_TOKEN,
      nowMs: NOW_MS,
    });
    expect(withClientToken).toEqual({
      ok: false,
      status: 403,
      error: "Valid booking access token required",
    });
  }
});

test("Bearer token extraction, constant-time comparison, and missing-column detection handle edge cases safely", async () => {
  expect(extractBearerToken(null)).toBeNull();
  expect(extractBearerToken("")).toBeNull();
  expect(extractBearerToken("Basic abc")).toBeNull();
  expect(extractBearerToken("Bearer   ")).toBeNull();
  expect(extractBearerToken("Bearer jwt.token.here")).toBe("jwt.token.here");
  expect(extractBearerToken("bearer  jwt.token.here  ")).toBe("jwt.token.here");

  expect(constantTimeEqual("abc", "abc")).toBe(true);
  expect(constantTimeEqual("abc", "abd")).toBe(false);
  expect(constantTimeEqual("abc", "abcd")).toBe(false);

  expect(isMissingTokenColumnError(null)).toBe(false);
  expect(isMissingTokenColumnError({ code: "42703", message: "column bookings.booking_access_token_hash does not exist" })).toBe(true);
  expect(isMissingTokenColumnError({ code: "PGRST204", message: "Could not find the 'booking_access_token_hash' column" })).toBe(true);
  expect(isMissingTokenColumnError({ code: "XX000", message: "missing booking_access_token_expires_at" })).toBe(true);
  expect(isMissingTokenColumnError({ code: "23505", message: "duplicate key value violates unique constraint" })).toBe(false);

  // SHA-256 of known empty string and 64-hex token produces 64 lowercase hex chars.
  expect(await sha256Hex("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  expect(await sha256Hex(VALID_TOKEN)).toMatch(/^[0-9a-f]{64}$/);
});

test("create-booking-checkout enforces authorizeBookingCaller BEFORE evaluateCheckout and Stripe, and fails closed on schema errors", async () => {
  const edgeFnPath = resolve(REPO_ROOT, "supabase/functions/create-booking-checkout/index.ts");
  const source = readFileSync(edgeFnPath, "utf8");

  const authIdx = source.indexOf("authorizeBookingCaller(");
  const evalIdx = source.indexOf("evaluateCheckout(");
  const stripeIdx = source.indexOf("https://api.stripe.com/v1/checkout/sessions");
  const emailIdx = source.indexOf('params.set("customer_email"');

  expect(authIdx).toBeGreaterThan(-1);
  expect(evalIdx).toBeGreaterThan(authIdx);
  expect(emailIdx).toBeGreaterThan(evalIdx);
  expect(stripeIdx).toBeGreaterThan(emailIdx);

  // Fail closed on missing token columns instead of substituting null hashes, and keep pinned supabase-js import.
  expect(source).toContain('import { createClient } from "npm:@supabase/supabase-js@2.120.1";');
  expect(source).not.toContain("isMissingTokenColumnError");
  expect(source).not.toContain("booking_access_token_hash: null");

  // Simulate the exact server guard sequence for an unauthorized caller: Stripe is never called.
  let stripeCalled = false;
  let leakedEmail: string | null = null;
  const booking = {
    user_id: USER_A,
    booking_access_token_hash: null,
    booking_access_token_expires_at: null,
    service_name: "Retwist + Style",
    client_email: "private-client@example.com",
    deposit_amount: 20,
    estimated_total: 70,
    status: "pending_deposit",
    notes: "",
  };

  async function runCheckoutGuard(callerUserId: string | null, accessToken: string | null) {
    const auth = await authorizeBookingCaller({ booking, callerUserId, accessToken, nowMs: NOW_MS });
    if (!auth.ok) return { status: auth.status, error: auth.error };

    const verdict = evaluateCheckout({
      booking,
      paymentChoice: "deposit",
      gate: { approvePricing: true, connectStripe: true },
      menu: SERVER_MENU,
    });
    if (!verdict.ok) return { status: 200, mode: "pending_setup" };

    stripeCalled = true;
    leakedEmail = booking.client_email;
    return { status: 200, mode: "stripe_redirect" };
  }

  const deniedUnauth = await runCheckoutGuard(null, null);
  expect(deniedUnauth.status).toBe(401);
  expect(stripeCalled).toBe(false);
  expect(leakedEmail).toBeNull();

  const deniedWrongUser = await runCheckoutGuard(USER_B, null);
  expect(deniedWrongUser.status).toBe(403);
  expect(stripeCalled).toBe(false);
  expect(leakedEmail).toBeNull();

  const allowedOwner = await runCheckoutGuard(USER_A, null);
  expect(allowedOwner.status).toBe(200);
  expect(stripeCalled).toBe(true);
  expect(leakedEmail).toBe("private-client@example.com");
});

test("Hardened clients never fall back to tokenless booking inserts, while keeping 2-arg attach_hair_photo fallback", () => {
  const studioJs = readFileSync(resolve(REPO_ROOT, "assets/studio.js"), "utf8");
  const expoApiTs = readFileSync(resolve(REPO_ROOT, "expo/lib/api.ts"), "utf8");

  // Neither web nor Expo clients may strip booking_access_token_hash and retry a tokenless insert.
  expect(studioJs).not.toContain("delete tokenlessPayload.booking_access_token_hash;");
  expect(studioJs).not.toContain("delete fallbackPayload.booking_access_token_hash;");
  expect(expoApiTs).not.toContain("booking_access_token_hash: _omit, ...legacyRow");

  // Web client still falls back to 2-arg attach_hair_photo when p_access_token is not yet deployed.
  expect(studioJs).toContain("['PGRST202', '42883'].includes(rpc.error.code)");
  expect(studioJs).toContain("client.rpc('attach_hair_photo', { p_booking_id: bookingId, p_path: path })");
});

test("Migration SQL uses 14-digit timestamp, allows tokenless bookings, gives guests 7 days, and allows hair photos after confirmation", () => {
  const oldMigrationPath = resolve(REPO_ROOT, "supabase/migrations/20261227_harden_booking_ownership.sql");
  const migrationPath = resolve(REPO_ROOT, "supabase/migrations/20261227190500_harden_booking_ownership.sql");

  expect(existsSync(oldMigrationPath)).toBe(false);
  expect(existsSync(migrationPath)).toBe(true);

  const sql = readFileSync(migrationPath, "utf8");

  // 1. Tokenless guest bookings go through cleanly in trigger, verifier, and storage helper.
  expect(sql).toContain("if new.booking_access_token_hash is null or trim(new.booking_access_token_hash) = '' then");
  expect(sql).not.toContain("Guest bookings require a 64-char hex access token.");
  expect(sql).toContain("if v_booking.booking_access_token_hash is null then\n    return true;\n  end if;");

  // 2. Guest access token window is at least 7 days (not 2 hours).
  expect(sql).toContain("interval '7 days'");
  expect(sql).not.toContain("interval '2 hours'");

  // 3. Hair photos are allowed on pending_deposit AND confirmed; deposit proofs stay pending_deposit only.
  expect(sql).toContain("public.can_upload_to_booking(name, array['pending_deposit'])");
  expect(sql).toContain("public.can_upload_to_booking(name, array['pending_deposit', 'confirmed'])");
  expect(sql).toContain("public.verify_booking_owner_or_token(p_booking_id, p_proof_path".replace("p_proof_path", "p_access_token, array['pending_deposit'])"));
  expect(sql).toContain("public.verify_booking_owner_or_token(p_booking_id, p_access_token, array['pending_deposit', 'confirmed'])");
  expect(sql).toContain("and status in ('pending_deposit', 'confirmed')");
});

test("Rollback SQL lives in supabase/rollbacks/ with 14-digit timestamp and restores exact main definitions", () => {
  const rollbackInMigrations = resolve(REPO_ROOT, "supabase/migrations/20261227190501_undo_harden_booking_ownership.sql");
  const rollbackPath = resolve(REPO_ROOT, "supabase/rollbacks/20261227190501_undo_harden_booking_ownership.sql");

  expect(existsSync(rollbackInMigrations)).toBe(false);
  expect(existsSync(rollbackPath)).toBe(true);

  const rollbackSql = readFileSync(rollbackPath, "utf8");
  const realSiteSql = readFileSync(resolve(REPO_ROOT, "supabase/real-site.sql"), "utf8");
  const round6Sql = readFileSync(resolve(REPO_ROOT, "supabase/round6-ux.sql"), "utf8");

  // Restores exact original storage policies from main.
  const depositPolicySnippet = `create policy "clients insert deposit-proofs" on storage.objects
  for insert to anon, authenticated
  with check (
    bucket_id = 'deposit-proofs'
    and name ~ '^[0-9a-f-]{36}/[A-Za-z0-9._-]{1,120}$'
  );`;
  const hairPolicySnippet = `create policy "clients insert hair-photos" on storage.objects
  for insert to anon, authenticated
  with check (
    bucket_id = 'hair-photos'
    and name ~ '^[0-9a-f-]{36}/[A-Za-z0-9._-]{1,120}$'
  );`;
  expect(realSiteSql).toContain(depositPolicySnippet);
  expect(round6Sql).toContain(hairPolicySnippet);
  expect(rollbackSql).toContain(depositPolicySnippet);
  expect(rollbackSql).toContain(hairPolicySnippet);

  // Restores exact original attach_deposit_proof(uuid, text) and attach_hair_photo(uuid, text) from main.
  const origAttachDeposit = `create or replace function public.attach_deposit_proof(
  p_booking_id uuid,
  p_proof_path text
) returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_booking_id is null or p_proof_path is null or p_proof_path not like (p_booking_id::text || '/%') then
    return false;
  end if;
  update public.bookings
     set proof_path = p_proof_path,
         proof_uploaded_at = now()
   where id = p_booking_id
     and status = 'pending_deposit';
  return found;
end;
$$;`;
  const origAttachHair = `create or replace function public.attach_hair_photo(
  p_booking_id uuid,
  p_path text
) returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_booking_id is null or p_path is null or p_path not like (p_booking_id::text || '/%') then
    return false;
  end if;
  update public.bookings
     set hair_photo_paths = array_append(coalesce(hair_photo_paths, '{}'), p_path),
         hair_photo_received_at = now()
   where id = p_booking_id
     and coalesce(array_length(hair_photo_paths, 1), 0) < 6
     and not (p_path = any(coalesce(hair_photo_paths, '{}')));
  return found;
end;
$$;`;

  expect(realSiteSql).toContain(origAttachDeposit);
  expect(round6Sql).toContain(origAttachHair);
  expect(rollbackSql).toContain(origAttachDeposit);
  expect(rollbackSql).toContain(origAttachHair);

  // Drops new trigger, helper functions, 3-arg RPCs, and token columns.
  expect(rollbackSql).toContain("drop function if exists public.attach_deposit_proof(uuid, text, text);");
  expect(rollbackSql).toContain("drop function if exists public.attach_hair_photo(uuid, text, text);");
  expect(rollbackSql).toContain("drop trigger if exists booking_access_token_hash_guard on public.bookings;");
  expect(rollbackSql).toContain("drop function if exists public.hash_booking_access_token();");
  expect(rollbackSql).toContain("drop function if exists public.verify_booking_owner_or_token(uuid, text, text[]);");
  expect(rollbackSql).toContain("drop function if exists public.can_upload_to_booking(text, text[]);");
  expect(rollbackSql).toContain("drop column if exists booking_access_token_hash");
  expect(rollbackSql).toContain("drop column if exists booking_access_token_expires_at");
});

test("create-booking-upload-url Edge Function pins @supabase/supabase-js directly, verifies caller, and signs uploads", () => {
  const edgeFnPath = resolve(REPO_ROOT, "supabase/functions/create-booking-upload-url/index.ts");
  const handlerPath = resolve(REPO_ROOT, "supabase/functions/create-booking-upload-url/handler.ts");
  expect(existsSync(edgeFnPath)).toBe(true);
  expect(existsSync(handlerPath)).toBe(true);
  const entrySource = readFileSync(edgeFnPath, "utf8");
  const handlerSource = readFileSync(handlerPath, "utf8");

  expect(entrySource).toContain('from "npm:@supabase/supabase-js@2.120.1"');
  expect(entrySource).not.toContain('from "@supabase/supabase-js"');
  expect(entrySource).not.toContain("esm.sh");
  expect(entrySource).toContain('from "./handler.ts"');
  expect(handlerSource).toContain("isMissingTokenColumnError(loadErr)");
  expect(handlerSource).toContain("handleCreateBookingUploadUrl(");
  expect(handlerSource).toContain(".createSignedUploadUrl(path)");
});

test("assets/studio.js routes booking uploads through create-booking-upload-url and uploadToSignedUrl", () => {
  const studioJs = readFileSync(resolve(REPO_ROOT, "assets/studio.js"), "utf8");

  expect(studioJs).toContain("client.functions.invoke('create-booking-upload-url', { body })");
  expect(studioJs).toContain(".uploadToSignedUrl(signedPath, signedToken, file,");
  expect(studioJs).not.toContain("client.storage.from('hair-photos').upload(");
});

test("restrict_guest_storage_uploads migration removes anon direct storage uploads and matching rollback restores prior policies", () => {
  const migrationPath = resolve(REPO_ROOT, "supabase/migrations/20261229170500_restrict_guest_storage_uploads.sql");
  const rollbackPath = resolve(REPO_ROOT, "supabase/rollbacks/20261229170501_undo_restrict_guest_storage_uploads.sql");
  const priorMigrationPath = resolve(REPO_ROOT, "supabase/migrations/20261229164500_enforce_fail_closed_guest_tokens.sql");
  const sqlTestPath = resolve(REPO_ROOT, "supabase/tests/booking_ownership_test.sql");

  expect(existsSync(migrationPath)).toBe(true);
  expect(existsSync(rollbackPath)).toBe(true);

  const migrationSql = readFileSync(migrationPath, "utf8");
  const rollbackSql = readFileSync(rollbackPath, "utf8");
  const priorMigrationSql = readFileSync(priorMigrationPath, "utf8");
  const sqlTest = readFileSync(sqlTestPath, "utf8");

  // Forward migration rejects anon in can_upload_to_booking and removes anon from both storage INSERT policies.
  expect(migrationSql).toContain("if v_uid is null then\n    return false;\n  end if;");
  expect(migrationSql).toContain("revoke all on function public.can_upload_to_booking(text, text[]) from public, anon;");
  expect(migrationSql).toContain("grant execute on function public.can_upload_to_booking(text, text[]) to authenticated;");
  expect(migrationSql).toContain('create policy "clients insert deposit-proofs" on storage.objects\n  for insert to authenticated');
  expect(migrationSql).toContain('create policy "clients insert hair-photos" on storage.objects\n  for insert to authenticated');
  expect(migrationSql).not.toContain("for insert to anon");

  // Rollback restores exact prior can_upload_to_booking body (from 20261229164500) and both anon+authenticated storage INSERT policies.
  const priorStart = priorMigrationSql.indexOf("create or replace function public.can_upload_to_booking(");
  const priorFnEnd = priorMigrationSql.indexOf("grant execute on function public.can_upload_to_booking(text, text[]) to anon, authenticated;");
  expect(priorStart).toBeGreaterThan(-1);
  expect(priorFnEnd).toBeGreaterThan(priorStart);
  const priorFnBlock = priorMigrationSql.slice(
    priorStart,
    priorFnEnd + "grant execute on function public.can_upload_to_booking(text, text[]) to anon, authenticated;".length,
  );
  expect(rollbackSql).toContain(priorFnBlock);
  expect(rollbackSql).toContain('create policy "clients insert deposit-proofs" on storage.objects\n  for insert to anon, authenticated');
  expect(rollbackSql).toContain('create policy "clients insert hair-photos" on storage.objects\n  for insert to anon, authenticated');

  // SQL verification test asserts anon calls to can_upload_to_booking return false (not true).
  expect(sqlTest).toContain("if public.can_upload_to_booking(v_booking_guest::text || '/probe.png', array['pending_deposit']) then");
  expect(sqlTest).toContain("if public.can_upload_to_booking(v_booking_guest::text || '/hair-1.jpg', array['pending_deposit', 'confirmed']) then");
  expect(sqlTest).not.toContain("if not public.can_upload_to_booking(v_booking_guest::text");
});

test("Fail-closed guest token migration uses 14-digit timestamp, allows admin-only null inserts, and rejects null hashes in SQL helpers", () => {
  const migrationPath = resolve(REPO_ROOT, "supabase/migrations/20261229164500_enforce_fail_closed_guest_tokens.sql");
  const rollbackInMigrations = resolve(REPO_ROOT, "supabase/migrations/20261229164501_undo_enforce_fail_closed_guest_tokens.sql");
  const rollbackPath = resolve(REPO_ROOT, "supabase/rollbacks/20261229164501_undo_enforce_fail_closed_guest_tokens.sql");

  expect(existsSync(migrationPath)).toBe(true);
  expect(existsSync(rollbackInMigrations)).toBe(false);
  expect(existsSync(rollbackPath)).toBe(true);

  const sql = readFileSync(migrationPath, "utf8");
  const rollbackSql = readFileSync(rollbackPath, "utf8");
  const priorMigrationSql = readFileSync(
    resolve(REPO_ROOT, "supabase/migrations/20261227190500_harden_booking_ownership.sql"),
    "utf8",
  );

  // Trigger allows null/blank token hash ONLY for studio admins and raises for non-admin guest inserts.
  expect(sql).toContain("if public.is_studio_admin() then");
  expect(sql).toContain("raise exception 'Guest bookings require a 64-char hex access token.';");

  // Both verify_booking_owner_or_token and can_upload_to_booking fail closed when booking_access_token_hash is null/blank.
  const failClosedMatches = sql.match(
    /if v_booking\.booking_access_token_hash is null or trim\(v_booking\.booking_access_token_hash\) = '' then\n\s+return false;\n\s+end if;/g,
  );
  expect(failClosedMatches?.length).toBe(2);
  expect(sql).not.toContain("if v_booking.booking_access_token_hash is null then\n    return true;\n  end if;");

  // Rollback restores exact prior definitions from 20261227190500_harden_booking_ownership.sql.
  const priorHashFn = priorMigrationSql.slice(
    priorMigrationSql.indexOf("create or replace function public.hash_booking_access_token()"),
    priorMigrationSql.indexOf("drop trigger if exists booking_access_token_hash_guard"),
  ).trim();
  const priorVerifyFn = priorMigrationSql.slice(
    priorMigrationSql.indexOf("create or replace function public.verify_booking_owner_or_token("),
    priorMigrationSql.indexOf("-- 4. Helper for storage INSERT policies"),
  ).trim();
  const priorUploadFn = priorMigrationSql.slice(
    priorMigrationSql.indexOf("create or replace function public.can_upload_to_booking("),
    priorMigrationSql.indexOf("-- 5. Replace storage INSERT policies"),
  ).trim();

  expect(rollbackSql).toContain(priorHashFn);
  expect(rollbackSql).toContain(priorVerifyFn);
  expect(rollbackSql).toContain(priorUploadFn);
});

// Helper that loads the real supabase/functions/create-booking-checkout/index.ts Deno.serve handler
// with mocked Deno.env and npm:@supabase/supabase-js@2.120.1 so we verify actual runtime behavior.
async function loadCheckoutHandler() {
  type BookingRow = {
    id: string;
    user_id: string | null;
    service_name: string;
    client_email: string;
    deposit_amount: number;
    estimated_total: number;
    status: string;
    notes: string;
    booking_access_token_hash: string | null;
    booking_access_token_expires_at: string | null;
  };

  const state = {
    env: {
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SERVICE_ROLE_KEY: "service-role-test-key",
      STRIPE_SECRET_KEY: "",
    } as Record<string, string>,
    bookings: new Map<string, BookingRow>(),
    validJwtToUserId: new Map<string, string>(),
    simulateMissingTokenColumns: false,
    bookingQueriesCount: 0,
    getUserCallsCount: 0,
  };

  mock.module("npm:@supabase/supabase-js@2.120.1", () => ({
    createClient: () => ({
      auth: {
        async getUser(jwt: string) {
          state.getUserCallsCount += 1;
          const uid = state.validJwtToUserId.get(jwt);
          if (!uid) return { data: { user: null }, error: { message: "Invalid JWT" } };
          return { data: { user: { id: uid } }, error: null };
        },
      },
      from(table: string) {
        if (table === "bookings") {
          return {
            select(columns: string) {
              return {
                eq(_col: string, id: string) {
                  return {
                    async maybeSingle() {
                      state.bookingQueriesCount += 1;
                      if (state.simulateMissingTokenColumns && columns.includes("booking_access_token_hash")) {
                        return {
                          data: null,
                          error: { code: "42703", message: "column bookings.booking_access_token_hash does not exist" },
                        };
                      }
                      const row = state.bookings.get(id) ?? null;
                      if (!row) return { data: null, error: null };
                      if (!columns.includes("booking_access_token_hash")) {
                        const {
                          booking_access_token_hash: _h,
                          booking_access_token_expires_at: _e,
                          ...baseRow
                        } = row;
                        return { data: baseRow, error: null };
                      }
                      return { data: row, error: null };
                    },
                  };
                },
              };
            },
          };
        }
        return {
          select() {
            return {
              async in() {
                return { data: [], error: null };
              },
            };
          },
        };
      },
    }),
  }));

  let capturedHandler: ((req: Request) => Promise<Response> | Response) | null = null;
  const g = globalThis as unknown as {
    Deno?: {
      serve: (fn: (req: Request) => Promise<Response> | Response) => void;
      env: { get: (key: string) => string | undefined };
    };
  };
  const prevDeno = g.Deno;
  g.Deno = {
    serve(fn) {
      capturedHandler = fn;
    },
    env: {
      get(key: string) {
        return state.env[key];
      },
    },
  };

  try {
    const modUrl = new URL("../../supabase/functions/create-booking-checkout/index.ts", import.meta.url);
    modUrl.searchParams.set("t", `${Date.now()}-${Math.random()}`);
    await import(modUrl.href);
  } finally {
    if (!capturedHandler) {
      if (prevDeno === undefined) delete g.Deno;
      else g.Deno = prevDeno;
    }
  }

  if (!capturedHandler) {
    throw new Error("create-booking-checkout did not register a Deno.serve handler");
  }

  return {
    state,
    handler: capturedHandler as (req: Request) => Promise<Response>,
    cleanup() {
      if (prevDeno === undefined) delete g.Deno;
      else g.Deno = prevDeno;
    },
  };
}

test("create-booking-checkout fails closed with 401 when STRIPE_SECRET_KEY is unset and executes 0 DB queries without credentials", async () => {
  const { state, handler, cleanup } = await loadCheckoutHandler();
  try {
    const missingId = "00000000-0000-4000-8000-000000000000";
    const userBookingId = "11111111-1111-4000-8000-111111111111";
    const guestBookingId = "22222222-2222-4000-8000-222222222222";
    const guestHash = await sha256Hex(VALID_TOKEN);
    const futureExpiry = new Date(Date.now() + GUEST_ACCESS_TOKEN_TTL_MS).toISOString();

    state.bookings.set(userBookingId, {
      id: userBookingId,
      user_id: USER_A,
      service_name: "Retwist + Style",
      client_email: "test-user@example.com",
      deposit_amount: 20,
      estimated_total: 70,
      status: "pending_deposit",
      notes: "",
      booking_access_token_hash: null,
      booking_access_token_expires_at: null,
    });
    state.bookings.set(guestBookingId, {
      id: guestBookingId,
      user_id: null,
      service_name: "Retwist + Style",
      client_email: "test-guest@example.com",
      deposit_amount: 20,
      estimated_total: 70,
      status: "pending_deposit",
      notes: "",
      booking_access_token_hash: guestHash,
      booking_access_token_expires_at: futureExpiry,
    });
    state.validJwtToUserId.set("valid-user-a-jwt", USER_A);
    state.validJwtToUserId.set("valid-user-b-jwt", USER_B);

    // Case 1: STRIPE_SECRET_KEY="" -> unauthenticated POST must return 401 (never 200 pending_setup) and run 0 DB queries.
    state.env.STRIPE_SECRET_KEY = "";
    state.bookingQueriesCount = 0;
    const unauthRes = await handler(
      new Request("https://example.supabase.co/functions/v1/create-booking-checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bookingId: missingId }),
      }),
    );
    expect(unauthRes.status).toBe(401);
    expect(state.bookingQueriesCount).toBe(0);

    // Malformed bookingAccessToken with no Authorization header also fails closed with 401 and 0 DB queries.
    const malformedTokenRes = await handler(
      new Request("https://example.supabase.co/functions/v1/create-booking-checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bookingId: guestBookingId, bookingAccessToken: "not-64-hex" }),
      }),
    );
    expect(malformedTokenRes.status).toBe(401);
    expect(state.bookingQueriesCount).toBe(0);

    // Expired/invalid Bearer JWT without a 64-char hex guest token fails closed with 401 and 0 DB queries.
    const expiredJwtRes = await handler(
      new Request("https://example.supabase.co/functions/v1/create-booking-checkout", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer expired-or-anon-jwt",
        },
        body: JSON.stringify({ bookingId: userBookingId }),
      }),
    );
    expect(expiredJwtRes.status).toBe(401);
    expect(state.bookingQueriesCount).toBe(0);

    // Case 2: STRIPE_SECRET_KEY set -> unauthenticated POST for missing, user-owned, and guest UUIDs
    // must execute 0 service_role booking queries and return uniform 401 (no 404/401/403 oracle).
    state.env.STRIPE_SECRET_KEY = "sk_test_local_dummy";
    state.bookingQueriesCount = 0;
    for (const id of [missingId, userBookingId, guestBookingId]) {
      const res = await handler(
        new Request("https://example.supabase.co/functions/v1/create-booking-checkout", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ bookingId: id }),
        }),
      );
      expect(res.status).toBe(401);
    }
    expect(state.bookingQueriesCount).toBe(0);

    // Case 3: Authenticated cross-user (User B) probing missing, User A's, and guest UUIDs
    // must receive indistinguishable 403 { error: "Forbidden" } responses.
    const userBStatuses: number[] = [];
    const userBBodies: unknown[] = [];
    for (const id of [missingId, userBookingId, guestBookingId]) {
      const res = await handler(
        new Request("https://example.supabase.co/functions/v1/create-booking-checkout", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer valid-user-b-jwt",
          },
          body: JSON.stringify({ bookingId: id }),
        }),
      );
      userBStatuses.push(res.status);
      userBBodies.push(await res.json());
    }
    expect(userBStatuses).toEqual([403, 403, 403]);
    expect(userBBodies).toEqual([
      { error: "Forbidden" },
      { error: "Forbidden" },
      { error: "Forbidden" },
    ]);

    // Case 4: Guest caller with a wrong 64-char hex token probing missing, User A's, and guest UUIDs
    // must also receive indistinguishable 403 { error: "Forbidden" } responses.
    const wrongTokenStatuses: number[] = [];
    const wrongTokenBodies: unknown[] = [];
    for (const id of [missingId, userBookingId, guestBookingId]) {
      const res = await handler(
        new Request("https://example.supabase.co/functions/v1/create-booking-checkout", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer supabase-anon-key-jwt",
          },
          body: JSON.stringify({ bookingId: id, bookingAccessToken: WRONG_TOKEN }),
        }),
      );
      wrongTokenStatuses.push(res.status);
      wrongTokenBodies.push(await res.json());
    }
    expect(wrongTokenStatuses).toEqual([403, 403, 403]);
    expect(wrongTokenBodies).toEqual([
      { error: "Forbidden" },
      { error: "Forbidden" },
      { error: "Forbidden" },
    ]);

    // Case 5: Authorized callers still receive 200 { mode: "pending_setup" } when STRIPE_SECRET_KEY is unset.
    state.env.STRIPE_SECRET_KEY = "";
    const ownerRes = await handler(
      new Request("https://example.supabase.co/functions/v1/create-booking-checkout", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer valid-user-a-jwt",
        },
        body: JSON.stringify({ bookingId: userBookingId }),
      }),
    );
    expect(ownerRes.status).toBe(200);
    expect((await ownerRes.json()).mode).toBe("pending_setup");

    // Guest checkout (including supabase.functions.invoke sending anon key in Authorization) succeeds with valid token.
    const guestRes = await handler(
      new Request("https://example.supabase.co/functions/v1/create-booking-checkout", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer supabase-anon-key-jwt",
        },
        body: JSON.stringify({ bookingId: guestBookingId, bookingAccessToken: VALID_TOKEN }),
      }),
    );
    expect(guestRes.status).toBe(200);
    expect((await guestRes.json()).mode).toBe("pending_setup");

    // Fail-closed schema error: when token columns are missing, checkout returns 500 instead of falling back to null hashes.
    state.simulateMissingTokenColumns = true;
    const missingSchemaRes = await handler(
      new Request("https://example.supabase.co/functions/v1/create-booking-checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bookingId: guestBookingId, bookingAccessToken: VALID_TOKEN }),
      }),
    );
    expect(missingSchemaRes.status).toBe(500);
    expect(await missingSchemaRes.json()).toEqual({ error: "Unable to load booking" });
  } finally {
    cleanup();
  }
});

test("create-booking-checkout source checks credentials and authorizeBookingCaller before STRIPE_SECRET_KEY", () => {
  const edgeFnPath = resolve(REPO_ROOT, "supabase/functions/create-booking-checkout/index.ts");
  const source = readFileSync(edgeFnPath, "utf8");

  const bearerIdx = source.indexOf("extractBearerToken(");
  const getUserIdx = source.indexOf("adminClient.auth.getUser(");
  const selectBookingIdx = source.indexOf('.from("bookings")');
  const authIdx = source.indexOf("authorizeBookingCaller(");
  const stripeKeyIdx = source.indexOf('Deno.env.get("STRIPE_SECRET_KEY")');

  expect(bearerIdx).toBeGreaterThan(-1);
  expect(getUserIdx).toBeGreaterThan(bearerIdx);
  expect(selectBookingIdx).toBeGreaterThan(getUserIdx);
  expect(authIdx).toBeGreaterThan(selectBookingIdx);
  expect(stripeKeyIdx).toBeGreaterThan(authIdx);
});

test("Post-rollout server created_at migration enforces now() on non-admin inserts without weakening fail-closed guards", () => {
  const migrationPath = resolve(REPO_ROOT, "supabase/migrations/20261229170000_enforce_post_rollout_booking_guards.sql");
  const rollbackInMigrations = resolve(REPO_ROOT, "supabase/migrations/20261229170001_undo_enforce_post_rollout_booking_guards.sql");
  const rollbackPath = resolve(REPO_ROOT, "supabase/rollbacks/20261229170001_undo_enforce_post_rollout_booking_guards.sql");

  expect(existsSync(migrationPath)).toBe(true);
  expect(existsSync(rollbackInMigrations)).toBe(false);
  expect(existsSync(rollbackPath)).toBe(true);

  const migrationSql = readFileSync(migrationPath, "utf8");
  const rollbackSql = readFileSync(rollbackPath, "utf8");
  const prevFailClosedSql = readFileSync(
    resolve(REPO_ROOT, "supabase/migrations/20261229164500_enforce_fail_closed_guest_tokens.sql"),
    "utf8",
  );

  // Enforces server-stamped created_at on non-privileged inserts while preserving fail-closed guest tokens.
  expect(migrationSql).toContain("public.is_studio_admin()");
  expect(migrationSql).toContain("new.created_at := now();");
  expect(migrationSql).toContain("raise exception 'Guest bookings require a 64-char hex access token.';");

  // Does not overwrite hardened INSERT RLS or fail-closed helper functions from earlier migrations.
  expect(migrationSql).not.toContain('create policy "clients insert pending bookings"');
  expect(migrationSql).not.toContain("create or replace function public.verify_booking_owner_or_token");
  expect(migrationSql).not.toContain("create or replace function public.can_upload_to_booking");

  // Matching rollback restores exact hash_booking_access_token() from 20261229164500.
  const prevHashFn = prevFailClosedSql.slice(
    prevFailClosedSql.indexOf("create or replace function public.hash_booking_access_token()"),
    prevFailClosedSql.indexOf("revoke all on function public.hash_booking_access_token()"),
  ).trim();
  expect(rollbackSql).toContain(prevHashFn);
});
