import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  authorizeBookingCaller,
  constantTimeEqual,
  extractBearerToken,
  sha256Hex,
  type BookingAuthRecord,
} from "../../supabase/functions/_shared/booking-auth";
import { evaluateCheckout } from "../../supabase/functions/_shared/checkout-guard";
import { SERVER_MENU } from "../../supabase/functions/_shared/server-menu";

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

test("Unowned guest checkout creation: missing, malformed, wrong, or expired token is rejected with 403; matching unexpired token succeeds", async () => {
  const tokenHash = await sha256Hex(VALID_TOKEN);
  const futureExpiry = new Date(NOW_MS + 2 * 60 * 60 * 1000).toISOString();
  const pastExpiry = new Date(NOW_MS - 1000).toISOString();

  const guestBooking: BookingAuthRecord = {
    user_id: null,
    booking_access_token_hash: tokenHash,
    booking_access_token_expires_at: futureExpiry,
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
    booking: { ...guestBooking, booking_access_token_expires_at: new Date(NOW_MS).toISOString() },
    callerUserId: null,
    accessToken: VALID_TOKEN,
    nowMs: NOW_MS,
  });
  expect(exactBoundary.ok).toBe(false);
  if (!exactBoundary.ok) expect(exactBoundary.status).toBe(403);

  // Missing stored hash is rejected.
  const missingHash = await authorizeBookingCaller({
    booking: { ...guestBooking, booking_access_token_hash: null },
    callerUserId: null,
    accessToken: VALID_TOKEN,
    nowMs: NOW_MS,
  });
  expect(missingHash.ok).toBe(false);
  if (!missingHash.ok) expect(missingHash.status).toBe(403);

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

test("Bearer token extraction and constant-time comparison handle edge cases safely", async () => {
  expect(extractBearerToken(null)).toBeNull();
  expect(extractBearerToken("")).toBeNull();
  expect(extractBearerToken("Basic abc")).toBeNull();
  expect(extractBearerToken("Bearer   ")).toBeNull();
  expect(extractBearerToken("Bearer jwt.token.here")).toBe("jwt.token.here");
  expect(extractBearerToken("bearer  jwt.token.here  ")).toBe("jwt.token.here");

  expect(constantTimeEqual("abc", "abc")).toBe(true);
  expect(constantTimeEqual("abc", "abd")).toBe(false);
  expect(constantTimeEqual("abc", "abcd")).toBe(false);

  // SHA-256 of known empty string and 64-hex token produces 64 lowercase hex chars.
  expect(await sha256Hex("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  expect(await sha256Hex(VALID_TOKEN)).toMatch(/^[0-9a-f]{64}$/);
});

test("create-booking-checkout enforces authorizeBookingCaller BEFORE evaluateCheckout and Stripe so client_email never leaks", async () => {
  const edgeFnPath = resolve(import.meta.dir, "../../supabase/functions/create-booking-checkout/index.ts");
  const source = readFileSync(edgeFnPath, "utf8");

  const authIdx = source.indexOf("authorizeBookingCaller(");
  const evalIdx = source.indexOf("evaluateCheckout(");
  const stripeIdx = source.indexOf("https://api.stripe.com/v1/checkout/sessions");
  const emailIdx = source.indexOf('params.set("customer_email"');

  expect(authIdx).toBeGreaterThan(-1);
  expect(evalIdx).toBeGreaterThan(authIdx);
  expect(emailIdx).toBeGreaterThan(evalIdx);
  expect(stripeIdx).toBeGreaterThan(emailIdx);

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
