import { expect, test } from "bun:test";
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

test("Tokenless guest bookings are allowed within 7 days of created_at and rejected with 403 when missing or expired", async () => {
  const recentCreatedAt = new Date(NOW_MS - 6 * 24 * 60 * 60 * 1000).toISOString();
  const exactSevenDaysAgo = new Date(NOW_MS - GUEST_ACCESS_TOKEN_TTL_MS).toISOString();
  const expiredCreatedAt = new Date(NOW_MS - GUEST_ACCESS_TOKEN_TTL_MS - 60_000).toISOString();

  const recentTokenlessGuest: BookingAuthRecord = {
    user_id: null,
    booking_access_token_hash: null,
    booking_access_token_expires_at: null,
    created_at: recentCreatedAt,
  };

  const withoutToken = await authorizeBookingCaller({
    booking: recentTokenlessGuest,
    callerUserId: null,
    accessToken: null,
    nowMs: NOW_MS,
  });
  expect(withoutToken).toEqual({ ok: true });

  const withClientToken = await authorizeBookingCaller({
    booking: recentTokenlessGuest,
    callerUserId: null,
    accessToken: VALID_TOKEN,
    nowMs: NOW_MS,
  });
  expect(withClientToken).toEqual({ ok: true });

  for (const badCreatedAt of [undefined, null, "", "not-a-date", exactSevenDaysAgo, expiredCreatedAt]) {
    const rejected = await authorizeBookingCaller({
      booking: {
        user_id: null,
        booking_access_token_hash: null,
        booking_access_token_expires_at: null,
        created_at: badCreatedAt,
      },
      callerUserId: null,
      accessToken: null,
      nowMs: NOW_MS,
    });
    expect(rejected.ok).toBe(false);
    if (!rejected.ok) expect(rejected.status).toBe(403);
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

test("create-booking-checkout enforces authorizeBookingCaller BEFORE evaluateCheckout and Stripe, and falls back when token columns are not yet migrated", async () => {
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

  // Site-first deploy order: Edge Function falls back to selecting base columns (including created_at) when token columns do not exist yet.
  expect(source).toContain('const baseColumns = "id, user_id, service_name, client_email, deposit_amount, estimated_total, status, notes, created_at";');
  expect(source).toContain("isMissingTokenColumnError(loadErr)");
  expect(source).toContain("booking_access_token_hash: null, booking_access_token_expires_at: null");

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

test("Site-first deploy order: web and Expo clients gracefully fall back when new DB columns or p_access_token do not exist yet", () => {
  const studioJs = readFileSync(resolve(REPO_ROOT, "assets/studio.js"), "utf8");
  const expoApiTs = readFileSync(resolve(REPO_ROOT, "expo/lib/api.ts"), "utf8");

  // Web client strips only booking_access_token_hash first so user_id is preserved on site-first deploys.
  expect(studioJs).toContain("delete tokenlessPayload.booking_access_token_hash;");
  // Web client falls back to 2-arg attach_hair_photo when p_access_token is not yet deployed.
  expect(studioJs).toContain("['PGRST202', '42883'].includes(rpc.error.code)");
  expect(studioJs).toContain("client.rpc('attach_hair_photo', { p_booking_id: bookingId, p_path: path })");

  // Expo client falls back to inserting without booking_access_token_hash when column is not yet migrated.
  expect(expoApiTs).toContain("booking_access_token_hash: _omit, ...legacyRow");
  expect(expoApiTs).toContain('res.error.code === "PGRST204"');
  expect(expoApiTs).toContain('res.error.code === "42703"');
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

test("Post-rollout migration enforces non-null guest tokens, server created_at, 7-day legacy expiry, and insert guards with matching rollback", () => {
  const migrationPath = resolve(REPO_ROOT, "supabase/migrations/20261228190000_enforce_post_rollout_booking_guards.sql");
  const rollbackInMigrations = resolve(REPO_ROOT, "supabase/migrations/20261228190001_undo_enforce_post_rollout_booking_guards.sql");
  const rollbackPath = resolve(REPO_ROOT, "supabase/rollbacks/20261228190001_undo_enforce_post_rollout_booking_guards.sql");

  expect(existsSync(migrationPath)).toBe(true);
  expect(existsSync(rollbackInMigrations)).toBe(false);
  expect(existsSync(rollbackPath)).toBe(true);

  const migrationSql = readFileSync(migrationPath, "utf8");
  const rollbackSql = readFileSync(rollbackPath, "utf8");
  const prevNotifSql = readFileSync(resolve(REPO_ROOT, "supabase/migrations/20261227190200_harden_booking_notifications.sql"), "utf8");
  const prevOwnSql = readFileSync(resolve(REPO_ROOT, "supabase/migrations/20261227190500_harden_booking_ownership.sql"), "utf8");

  // Forward migration enforces non-admin guest token, server created_at, 7-day legacy cutoff, and tightened INSERT RLS.
  expect(migrationSql).toContain("public.is_studio_admin()");
  expect(migrationSql).toContain("new.created_at := now();");
  expect(migrationSql).toContain("raise exception 'Guest bookings require a 64-char hex access token.';");
  expect(migrationSql).toContain("select user_id, status, created_at, booking_access_token_hash, booking_access_token_expires_at");
  expect(migrationSql).toContain("v_booking.created_at > now() - interval '7 days'");
  expect(migrationSql).toContain("and proof_path is null");
  expect(migrationSql).toContain("and proof_uploaded_at is null");
  expect(migrationSql).toContain("and hair_photo_paths = '{}'");
  expect(migrationSql).toContain("and hair_photo_received_at is null");

  // Matching rollback restores exact definitions from 20261227190200 and 20261227190500.
  const prevInsertPolicy = `drop policy if exists "clients insert pending bookings" on public.bookings;
create policy "clients insert pending bookings" on public.bookings
  for insert to anon, authenticated
  with check (
    status = 'pending_deposit'
    and confirmed_by is null
    and confirmed_at is null
    and received_notification_sent_at is null
    and (user_id is null or user_id = auth.uid())
  );`;
  expect(prevNotifSql).toContain(prevInsertPolicy);
  expect(rollbackSql).toContain(prevInsertPolicy);

  const prevHashFnStart = prevOwnSql.indexOf("create or replace function public.hash_booking_access_token()");
  const prevHashFnEnd = prevOwnSql.indexOf("revoke all on function public.hash_booking_access_token()");
  const prevHashFn = prevOwnSql.slice(prevHashFnStart, prevHashFnEnd).trim();
  expect(rollbackSql).toContain(prevHashFn);

  const prevVerifyFnStart = prevOwnSql.indexOf("create or replace function public.verify_booking_owner_or_token(");
  const prevVerifyFnEnd = prevOwnSql.indexOf("revoke all on function public.verify_booking_owner_or_token(");
  const prevVerifyFn = prevOwnSql.slice(prevVerifyFnStart, prevVerifyFnEnd).trim();
  expect(rollbackSql).toContain(prevVerifyFn);

  const prevUploadFnStart = prevOwnSql.indexOf("create or replace function public.can_upload_to_booking(");
  const prevUploadFnEnd = prevOwnSql.indexOf("revoke all on function public.can_upload_to_booking(");
  const prevUploadFn = prevOwnSql.slice(prevUploadFnStart, prevUploadFnEnd).trim();
  expect(rollbackSql).toContain(prevUploadFn);
});
