// Integration tests for create-booking-upload-url Edge Function handler.
// Run with `bun test supabase/functions/create-booking-upload-url/index.test.ts` or
// `deno test --config=supabase/functions/deno.json supabase/functions/create-booking-upload-url/index.test.ts`.

import { sha256Hex } from "../_shared/booking-auth.ts";
import { SlidingWindowStore } from "../_shared/rate-limit.ts";
import { SECURITY_HEADERS } from "../_shared/security-headers.ts";
import {
  createBookingUploadUrlHandler,
  handleRequest,
  type CreateBookingUploadUrlHandlerDeps,
  type UploadUrlAdminClient,
} from "./handler.ts";

const registerTest: (name: string, fn: () => void | Promise<void>) => void = (() => {
  const deno = (globalThis as { Deno?: { test?: (name: string, fn: () => void | Promise<void>) => void } }).Deno;
  if (deno?.test) return (name, fn) => deno.test!(name, fn);
  // deno-lint-ignore no-explicit-any
  const bun = (globalThis as any).Bun as { jest?: (path: string) => { test: (name: string, fn: () => void | Promise<void>) => void } } | undefined;
  if (bun?.jest) return bun.jest(new URL(import.meta.url).pathname).test;
  throw new Error("Unsupported test runner: expected Deno.test or bun:test");
})();

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`Assertion failed: ${message}`);
}

function assertEquals<T>(actual: T, expected: T, message?: string): void {
  if (actual !== expected) {
    throw new Error(`${message ? `${message}: ` : ""}expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

const BOOKING_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";
const ADMIN_USER = "33333333-3333-4333-8333-333333333333";
const UNCONFIRMED_ADMIN_USER = "44444444-4444-4444-8444-444444444444";
const RAW_TOKEN = "a".repeat(64);
const WRONG_TOKEN = "b".repeat(64);
const NOW_MS = Date.parse("2026-12-29T12:00:00.000Z");
const FUTURE_EXPIRY = new Date(NOW_MS + 7 * 24 * 60 * 60 * 1000).toISOString();
const PAST_EXPIRY = new Date(NOW_MS - 60_000).toISOString();

interface StubBooking {
  id: string;
  user_id: string | null;
  status: string;
  booking_access_token_hash: string | null;
  booking_access_token_expires_at: string | null;
}

interface StubUser {
  id: string;
  email?: string | null;
  email_confirmed_at?: string | null;
  app_metadata?: Record<string, unknown> | null;
}

function makeDeps(opts: {
  booking?: StubBooking | null;
  usersByJwt?: Record<string, StubUser>;
  adminEmails?: string[];
  missingTokenColumns?: boolean;
  rateLimitRpcResponse?: { data: unknown; error: unknown };
  omitRpc?: boolean;
  extraEnv?: Record<string, string>;
  randomId?: () => string;
}) {
  const signedCalls: Array<{ bucket: string; path: string }> = [];
  const adminRows = (opts.adminEmails ?? []).map((email) => ({ email }));
  const fallbackStore = new SlidingWindowStore();

  const client: UploadUrlAdminClient = {
    auth: {
      async getUser(jwt: string) {
        const user = opts.usersByJwt?.[jwt] ?? null;
        return { data: { user }, error: user ? null : { message: "Invalid JWT" } };
      },
    },
    from(table: string) {
      return {
        select(columns: string) {
          const tablePromise = Promise.resolve(
            table === "studio_admins"
              ? { data: adminRows, error: null }
              : { data: null, error: null },
          );
          return {
            eq(col: string, val: string) {
              return {
                async maybeSingle() {
                  if (table === "bookings" && col === "id") {
                    if (opts.missingTokenColumns && columns.includes("booking_access_token_hash")) {
                      return {
                        data: null,
                        error: { code: "42703", message: "column bookings.booking_access_token_hash does not exist" },
                      };
                    }
                    if (!opts.booking || opts.booking.id !== val) {
                      return { data: null, error: null };
                    }
                    if (opts.missingTokenColumns) {
                      return {
                        data: {
                          id: opts.booking.id,
                          user_id: opts.booking.user_id,
                          status: opts.booking.status,
                        },
                        error: null,
                      };
                    }
                    return { data: { ...opts.booking }, error: null };
                  }
                  return { data: null, error: null };
                },
              };
            },
            then: tablePromise.then.bind(tablePromise),
          };
        },
      };
    },
    storage: {
      from(bucket: string) {
        return {
          async createSignedUploadUrl(path: string) {
            signedCalls.push({ bucket, path });
            return {
              data: {
                signedUrl: `https://example.supabase.co/storage/v1/object/upload/sign/${bucket}/${path}?token=signed-tok`,
                token: "signed-tok",
                path,
              },
              error: null,
            };
          },
        };
      },
    },
    ...(opts.omitRpc
      ? {}
      : {
          async rpc(fn: string) {
            if (fn === "consume_sliding_window_rate_limit") {
              if (opts.rateLimitRpcResponse) {
                return opts.rateLimitRpcResponse;
              }
              return {
                data: { allowed: true, remaining: 19, retry_after_seconds: 0 },
                error: null,
              };
            }
            return { data: null, error: { code: "PGRST202", message: "Could not find the function" } };
          },
        }),
  };

  const deps: CreateBookingUploadUrlHandlerDeps = {
    createAdminClient: () => client,
    getEnv: (key: string) =>
      opts.extraEnv?.[key] ??
      (key === "SUPABASE_URL"
        ? "https://example.supabase.co"
        : key === "SUPABASE_SERVICE_ROLE_KEY"
          ? "service-role-test-key"
          : undefined),
    nowMs: () => NOW_MS,
    randomId: opts.randomId ?? (() => "abc123def456"),
    rateLimitFallbackStore: fallbackStore,
  };

  return { signedCalls, deps };
}

function postReq(body: unknown, authHeader?: string, extraHeaders: Record<string, string> = {}): Request {
  const headers: Record<string, string> = { "Content-Type": "application/json", ...extraHeaders };
  if (authHeader) headers.Authorization = authHeader;
  return new Request("https://example.supabase.co/functions/v1/create-booking-upload-url", {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
}

registerTest("Expo fileExt and legacy web filename payloads both return HTTP 200 signed upload URLs", async () => {
  const tokenHash = await sha256Hex(RAW_TOKEN);
  const pendingGuest: StubBooking = {
    id: BOOKING_ID,
    user_id: null,
    status: "pending_deposit",
    booking_access_token_hash: tokenHash,
    booking_access_token_expires_at: FUTURE_EXPIRY,
  };

  // Expo guest payload using fileExt (with default crypto.getRandomValues hex)
  const expoDefault = makeDeps({ booking: pendingGuest, randomId: undefined });
  const expoRes = await handleRequest(
    postReq({ bookingId: BOOKING_ID, bucket: "hair-photos", fileExt: "jpg", bookingAccessToken: RAW_TOKEN }),
    expoDefault.deps,
  );
  assertEquals(expoRes.status, 200);
  const expoData = (await expoRes.json()) as { path: string; token: string; signedUrl: string };
  assert(
    new RegExp(`^${BOOKING_ID}/${NOW_MS}-[0-9a-f]{12}\\.jpg$`).test(expoData.path),
    `expected generated hex path, got ${expoData.path}`,
  );
  assertEquals(expoData.token, "signed-tok");
  assert(expoData.signedUrl.includes(expoData.path), "signedUrl should reference generated path");
  assertEquals(expoDefault.signedCalls.length, 1);

  // Expo guest payload with uppercase + leading dot + whitespace fileExt
  const expoNorm = makeDeps({ booking: pendingGuest });
  const normRes = await handleRequest(
    postReq({ bookingId: BOOKING_ID, bucket: "hair-photos", fileExt: " .PNG ", bookingAccessToken: RAW_TOKEN.toUpperCase() }),
    expoNorm.deps,
  );
  assertEquals(normRes.status, 200);
  const normData = (await normRes.json()) as { path: string; token: string; signedUrl: string };
  assertEquals(normData.path, `${BOOKING_ID}/${NOW_MS}-abc123def456.png`);

  // Legacy web studio payload using filename
  const webLegacy = makeDeps({ booking: pendingGuest });
  const webRes = await handleRequest(
    postReq({ bookingId: BOOKING_ID, bucket: "deposit-proofs", filename: "proof.png", bookingAccessToken: RAW_TOKEN }),
    webLegacy.deps,
  );
  assertEquals(webRes.status, 200);
  const webData = (await webRes.json()) as { path: string; token: string; signedUrl: string };
  assertEquals(webData.path, `${BOOKING_ID}/proof.png`);
  assertEquals(webData.token, "signed-tok");
  assertEquals(webLegacy.signedCalls.length, 1);
  assertEquals(webLegacy.signedCalls[0].bucket, "deposit-proofs");
  assertEquals(webLegacy.signedCalls[0].path, `${BOOKING_ID}/proof.png`);
});

registerTest("tokenized guest upload is rejected when bookingAccessToken is missing, wrong, malformed, or expired", async () => {
  const tokenHash = await sha256Hex(RAW_TOKEN);
  const guestBooking: StubBooking = {
    id: BOOKING_ID,
    user_id: null,
    status: "pending_deposit",
    booking_access_token_hash: tokenHash,
    booking_access_token_expires_at: FUTURE_EXPIRY,
  };

  for (const token of [undefined, "", "not-a-hex-token", WRONG_TOKEN]) {
    const { deps, signedCalls } = makeDeps({ booking: guestBooking });
    const res = await handleRequest(
      postReq({ bookingId: BOOKING_ID, bucket: "hair-photos", fileExt: "jpg", bookingAccessToken: token }),
      deps,
    );
    assertEquals(res.status, 403, `expected 403 for token=${String(token)}`);
    assertEquals(signedCalls.length, 0, "signed upload URL must not be created for unauthorized caller");
  }

  const expired = makeDeps({
    booking: { ...guestBooking, booking_access_token_expires_at: PAST_EXPIRY },
  });
  const expiredRes = await handleRequest(
    postReq({ bookingId: BOOKING_ID, bucket: "hair-photos", fileExt: "jpg", bookingAccessToken: RAW_TOKEN }),
    expired.deps,
  );
  assertEquals(expiredRes.status, 403, "expected 403 for expired token");
  assertEquals(expired.signedCalls.length, 0, "signed upload URL must not be created for expired token");
});

registerTest("enforces bucket status rules after caller authorization", async () => {
  const tokenHash = await sha256Hex(RAW_TOKEN);
  const confirmedGuest: StubBooking = {
    id: BOOKING_ID,
    user_id: null,
    status: "confirmed",
    booking_access_token_hash: tokenHash,
    booking_access_token_expires_at: FUTURE_EXPIRY,
  };

  // Unauthorized caller on confirmed deposit-proofs gets 403 (auth checked before status 409).
  const unauthConfirmed = makeDeps({ booking: confirmedGuest });
  const unauthRes = await handleRequest(
    postReq({ bookingId: BOOKING_ID, bucket: "deposit-proofs", fileExt: "png", bookingAccessToken: WRONG_TOKEN }),
    unauthConfirmed.deps,
  );
  assertEquals(unauthRes.status, 403);
  assertEquals(unauthConfirmed.signedCalls.length, 0);

  // Confirmed booking allows hair-photos (200), rejects deposit-proofs (409).
  const confirmedHair = makeDeps({ booking: confirmedGuest });
  const hairRes = await handleRequest(
    postReq({ bookingId: BOOKING_ID, bucket: "hair-photos", fileExt: "jpg", bookingAccessToken: RAW_TOKEN }),
    confirmedHair.deps,
  );
  assertEquals(hairRes.status, 200);

  const confirmedProof = makeDeps({ booking: confirmedGuest });
  const proofRes = await handleRequest(
    postReq({ bookingId: BOOKING_ID, bucket: "deposit-proofs", fileExt: "png", bookingAccessToken: RAW_TOKEN }),
    confirmedProof.deps,
  );
  assertEquals(proofRes.status, 409);
  assertEquals(confirmedProof.signedCalls.length, 0);
});

registerTest("signed-in booking allows owner and confirmed studio admin, rejects unauthenticated, other users, and unconfirmed admin", async () => {
  const userBooking: StubBooking = {
    id: BOOKING_ID,
    user_id: USER_A,
    status: "pending_deposit",
    booking_access_token_hash: null,
    booking_access_token_expires_at: null,
  };
  const usersByJwt: Record<string, StubUser> = {
    "jwt-a": { id: USER_A, email: "client-a@example.com", email_confirmed_at: "2026-01-01T00:00:00Z" },
    "jwt-b": { id: USER_B, email: "client-b@example.com", email_confirmed_at: "2026-01-01T00:00:00Z" },
    "jwt-admin": { id: ADMIN_USER, email: "admin@example.com", email_confirmed_at: "2026-01-01T00:00:00Z" },
    "jwt-unconfirmed-admin": { id: UNCONFIRMED_ADMIN_USER, email: "admin@example.com", email_confirmed_at: null },
  };

  const unauth = makeDeps({ booking: userBooking, usersByJwt, adminEmails: ["admin@example.com"] });
  assertEquals(
    (await handleRequest(postReq({ bookingId: BOOKING_ID, bucket: "hair-photos", fileExt: "jpg" }), unauth.deps)).status,
    401,
  );
  assertEquals(unauth.signedCalls.length, 0);

  const wrongUser = makeDeps({ booking: userBooking, usersByJwt, adminEmails: ["admin@example.com"] });
  assertEquals(
    (
      await handleRequest(
        postReq({ bookingId: BOOKING_ID, bucket: "hair-photos", fileExt: "jpg" }, "Bearer jwt-b"),
        wrongUser.deps,
      )
    ).status,
    403,
  );
  assertEquals(wrongUser.signedCalls.length, 0);

  const unconfirmedAdmin = makeDeps({ booking: userBooking, usersByJwt, adminEmails: ["admin@example.com"] });
  assertEquals(
    (
      await handleRequest(
        postReq({ bookingId: BOOKING_ID, bucket: "deposit-proofs", fileExt: "png" }, "Bearer jwt-unconfirmed-admin"),
        unconfirmedAdmin.deps,
      )
    ).status,
    403,
  );
  assertEquals(unconfirmedAdmin.signedCalls.length, 0);

  const owner = makeDeps({ booking: userBooking, usersByJwt, adminEmails: ["admin@example.com"] });
  assertEquals(
    (
      await handleRequest(
        postReq({ bookingId: BOOKING_ID, bucket: "hair-photos", fileExt: "jpg" }, "Bearer jwt-a"),
        owner.deps,
      )
    ).status,
    200,
  );
  assertEquals(owner.signedCalls.length, 1);

  const admin = makeDeps({ booking: userBooking, usersByJwt, adminEmails: ["admin@example.com"] });
  assertEquals(
    (
      await handleRequest(
        postReq({ bookingId: BOOKING_ID, bucket: "deposit-proofs", fileExt: "png" }, "Bearer jwt-admin"),
        admin.deps,
      )
    ).status,
    200,
  );
  assertEquals(admin.signedCalls.length, 1);
});

registerTest("tokenless guest booking fails closed for anon while confirmed studio admin retains access", async () => {
  const tokenlessBooking: StubBooking = {
    id: BOOKING_ID,
    user_id: null,
    status: "pending_deposit",
    booking_access_token_hash: null,
    booking_access_token_expires_at: null,
  };
  const usersByJwt: Record<string, StubUser> = {
    "jwt-admin": { id: ADMIN_USER, email: "admin@example.com", email_confirmed_at: "2026-01-01T00:00:00Z" },
  };

  const anon = makeDeps({ booking: tokenlessBooking, usersByJwt, adminEmails: ["admin@example.com"] });
  const anonRes = await handleRequest(
    postReq({ bookingId: BOOKING_ID, bucket: "hair-photos", fileExt: "webp", bookingAccessToken: RAW_TOKEN }),
    anon.deps,
  );
  assertEquals(anonRes.status, 403);
  assertEquals(anon.signedCalls.length, 0);

  const admin = makeDeps({ booking: tokenlessBooking, usersByJwt, adminEmails: ["admin@example.com"] });
  const adminRes = await handleRequest(
    postReq({ bookingId: BOOKING_ID, bucket: "hair-photos", fileExt: "webp" }, "Bearer jwt-admin"),
    admin.deps,
  );
  assertEquals(adminRes.status, 200);
  assertEquals(admin.signedCalls.length, 1);
});

registerTest("missing token columns fail closed for guest callers (403) while signed-in owners still succeed", async () => {
  const guestBooking: StubBooking = {
    id: BOOKING_ID,
    user_id: null,
    status: "pending_deposit",
    booking_access_token_hash: null,
    booking_access_token_expires_at: null,
  };

  const guestRun = makeDeps({ booking: guestBooking, missingTokenColumns: true });
  const guestRes = await handleRequest(
    postReq({ bookingId: BOOKING_ID, bucket: "hair-photos", fileExt: "webp", bookingAccessToken: RAW_TOKEN }),
    guestRun.deps,
  );
  assertEquals(guestRes.status, 403);
  assertEquals(guestRun.signedCalls.length, 0);

  const ownerBooking: StubBooking = { ...guestBooking, user_id: USER_A };
  const ownerRun = makeDeps({
    booking: ownerBooking,
    missingTokenColumns: true,
    usersByJwt: { "jwt-a": { id: USER_A, email: "client-a@example.com", email_confirmed_at: "2026-01-01T00:00:00Z" } },
  });
  const ownerRes = await handleRequest(
    postReq({ bookingId: BOOKING_ID, bucket: "hair-photos", fileExt: "webp" }, "Bearer jwt-a"),
    ownerRun.deps,
  );
  assertEquals(ownerRes.status, 200);
  assertEquals(ownerRun.signedCalls.length, 1);
});

registerTest("rejects invalid bookingId, unsupported bucket, missing filename/fileExt, path traversal, and disallowed extensions", async () => {
  const { deps, signedCalls } = makeDeps({ booking: null });

  const invalidPayloads: unknown[] = [
    { bookingId: "not-a-uuid", bucket: "hair-photos", fileExt: "jpg" },
    { bookingId: BOOKING_ID, bucket: "site-images", fileExt: "jpg" },
    { bookingId: BOOKING_ID, bucket: "hair-photos" },
    { bookingId: BOOKING_ID, bucket: "hair-photos", fileExt: "html" },
    { bookingId: BOOKING_ID, bucket: "hair-photos", fileExt: "svg" },
    { bookingId: BOOKING_ID, bucket: "hair-photos", fileExt: "zip" },
    { bookingId: BOOKING_ID, bucket: "hair-photos", fileExt: "..jpg" },
    { bookingId: BOOKING_ID, bucket: "hair-photos", filename: "../escape.jpg" },
    { bookingId: BOOKING_ID, bucket: "hair-photos", filename: "../escape.jpg", fileExt: "jpg" },
    { bookingId: BOOKING_ID, bucket: "hair-photos", filename: "", fileExt: "jpg" },
  ];

  for (const payload of invalidPayloads) {
    const res = await handleRequest(postReq(payload), deps);
    assertEquals(res.status, 400, `expected 400 for payload=${JSON.stringify(payload)}`);
  }
  assert(signedCalls.length === 0, "no signed URL should be issued for invalid requests");
});

function assertAllSecurityHeaders(headers: Headers, context: string): void {
  for (const [name, expected] of Object.entries(SECURITY_HEADERS)) {
    assertEquals(headers.get(name), expected, `${context}: header ${name}`);
  }
  assertEquals(headers.get("Vary"), "Origin", `${context}: header Vary`);
}

registerTest("enforces sliding-window rate limiting with HTTP 429, Retry-After, and security headers", async () => {
  const { deps, signedCalls } = makeDeps({
    booking: null,
    rateLimitRpcResponse: {
      data: { allowed: false, remaining: 0, retry_after_seconds: 90 },
      error: null,
    },
  });

  const handler = createBookingUploadUrlHandler(deps);
  const res = await handler(
    postReq(
      { bookingId: BOOKING_ID, bucket: "hair-photos", fileExt: "jpg" },
      undefined,
      { Origin: "https://locdinwithfaith.com" },
    ),
  );
  assertEquals(res.status, 429);
  assertEquals(res.headers.get("Retry-After"), "90");
  assertEquals(res.headers.get("Access-Control-Allow-Origin"), "https://locdinwithfaith.com");
  assertAllSecurityHeaders(res.headers, "429 rate limited");
  assertEquals(signedCalls.length, 0);
});

registerTest("enforces strict origin CORS and 6/6 security headers + Cache-Control: no-store on OPTIONS and POST", async () => {
  const { deps } = makeDeps({ booking: null });

  // Allowed production origin on OPTIONS -> 204 + echoed ACAO + 6/6 security headers.
  const allowedOptRes = await handleRequest(
    new Request("https://example.supabase.co/functions/v1/create-booking-upload-url", {
      method: "OPTIONS",
      headers: { Origin: "https://locdinwithfaith.com" },
    }),
    deps,
  );
  assertEquals(allowedOptRes.status, 204);
  assertEquals(allowedOptRes.headers.get("Access-Control-Allow-Origin"), "https://locdinwithfaith.com");
  assertAllSecurityHeaders(allowedOptRes.headers, "OPTIONS allowed origin");

  // Allowed production origin on POST -> echoed ACAO + 6/6 security headers.
  const allowedPostRes = await handleRequest(
    new Request("https://example.supabase.co/functions/v1/create-booking-upload-url", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "https://locdinwithfaith.com" },
      body: JSON.stringify({ bookingId: "not-a-uuid", bucket: "hair-photos", fileExt: "jpg" }),
    }),
    deps,
  );
  assertEquals(allowedPostRes.status, 400);
  assertEquals(allowedPostRes.headers.get("Access-Control-Allow-Origin"), "https://locdinwithfaith.com");
  assertAllSecurityHeaders(allowedPostRes.headers, "POST allowed origin");

  // Untrusted origin on OPTIONS -> 403 + no ACAO + 6/6 security headers.
  const evilOptRes = await handleRequest(
    new Request("https://example.supabase.co/functions/v1/create-booking-upload-url", {
      method: "OPTIONS",
      headers: { Origin: "https://evil.example" },
    }),
    deps,
  );
  assertEquals(evilOptRes.status, 403);
  assertEquals(evilOptRes.headers.get("Access-Control-Allow-Origin"), null);
  assertAllSecurityHeaders(evilOptRes.headers, "OPTIONS evil origin");

  // Untrusted origin on POST -> omits ACAO (never "*") + 6/6 security headers.
  const evilPostRes = await handleRequest(
    new Request("https://example.supabase.co/functions/v1/create-booking-upload-url", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "https://evil.example" },
      body: JSON.stringify({ bookingId: "not-a-uuid", bucket: "hair-photos", fileExt: "jpg" }),
    }),
    deps,
  );
  assertEquals(evilPostRes.status, 400);
  assertEquals(evilPostRes.headers.get("Access-Control-Allow-Origin"), null);
  assertAllSecurityHeaders(evilPostRes.headers, "POST evil origin");

  // Non-browser request without Origin -> omits ACAO + preserves 6/6 security headers.
  const noOriginRes = await handleRequest(
    postReq({ bookingId: "not-a-uuid", bucket: "hair-photos", fileExt: "jpg" }),
    deps,
  );
  assertEquals(noOriginRes.status, 400);
  assertEquals(noOriginRes.headers.get("Access-Control-Allow-Origin"), null);
  assertAllSecurityHeaders(noOriginRes.headers, "POST no origin");

  // Localhost origin blocked by default, allowed when ALLOW_LOCALHOST_CORS=true.
  const localhostBlocked = await handleRequest(
    new Request("https://example.supabase.co/functions/v1/create-booking-upload-url", {
      method: "OPTIONS",
      headers: { Origin: "http://localhost:8081" },
    }),
    deps,
  );
  assertEquals(localhostBlocked.status, 403);
  assertEquals(localhostBlocked.headers.get("Access-Control-Allow-Origin"), null);

  const devDeps = makeDeps({ booking: null, extraEnv: { ALLOW_LOCALHOST_CORS: "true" } }).deps;
  const localhostAllowed = await handleRequest(
    new Request("https://example.supabase.co/functions/v1/create-booking-upload-url", {
      method: "OPTIONS",
      headers: { Origin: "http://localhost:8081" },
    }),
    devDeps,
  );
  assertEquals(localhostAllowed.status, 204);
  assertEquals(localhostAllowed.headers.get("Access-Control-Allow-Origin"), "http://localhost:8081");
  assertAllSecurityHeaders(localhostAllowed.headers, "OPTIONS localhost dev");
});

registerTest("authorizes verified OG-ID crew:owner app_metadata and caller-scoped is_studio_admin RPC without studio_admins row", async () => {
  const userBooking: StubBooking = {
    id: BOOKING_ID,
    user_id: USER_A,
    status: "pending_deposit",
    booking_access_token_hash: null,
    booking_access_token_expires_at: null,
  };
  const usersByJwt: Record<string, StubUser> = {
    "jwt-crew-owner": {
      id: ADMIN_USER,
      email: "owner@example.test",
      email_confirmed_at: "2026-12-30T00:00:00Z",
      app_metadata: {
        ogid_crew_owner: true,
        ogid_studio_slug: "locdinwithfaith",
      },
    },
    "jwt-revoked-owner": {
      id: UNCONFIRMED_ADMIN_USER,
      email: "former-owner@example.test",
      email_confirmed_at: "2026-12-30T00:00:00Z",
      app_metadata: {
        ogid_crew_owner: false,
        ogid_studio_slug: "locdinwithfaith",
      },
    },
  };

  // Verified crew:owner with empty studio_admins gets HTTP 200.
  const crewOwner = makeDeps({ booking: userBooking, usersByJwt, adminEmails: [] });
  const ownerRes = await handleRequest(
    postReq({ bookingId: BOOKING_ID, bucket: "hair-photos", fileExt: "jpg" }, "Bearer jwt-crew-owner"),
    crewOwner.deps,
  );
  assertEquals(ownerRes.status, 200);
  assertEquals(crewOwner.signedCalls.length, 1);

  // Revoked crew:owner with empty studio_admins gets HTTP 403.
  const revoked = makeDeps({ booking: userBooking, usersByJwt, adminEmails: [] });
  const revokedRes = await handleRequest(
    postReq({ bookingId: BOOKING_ID, bucket: "hair-photos", fileExt: "jpg" }, "Bearer jwt-revoked-owner"),
    revoked.deps,
  );
  assertEquals(revokedRes.status, 403);
  assertEquals(revoked.signedCalls.length, 0);

  // Caller-scoped is_studio_admin RPC returning true authorizes with empty studio_admins.
  const rpcRun = makeDeps({
    booking: userBooking,
    usersByJwt: {
      "jwt-rpc-admin": {
        id: ADMIN_USER,
        email: "rpc-owner@example.test",
        email_confirmed_at: "2026-12-30T00:00:00Z",
      },
    },
    adminEmails: [],
    extraEnv: { SUPABASE_ANON_KEY: "test-anon-key" },
  });
  rpcRun.deps.createCallerClient = () => ({
    async rpc(fn: string) {
      if (fn === "is_studio_admin") return { data: true, error: null };
      return { data: null, error: { message: "unknown" } };
    },
  });
  const rpcRes = await handleRequest(
    postReq({ bookingId: BOOKING_ID, bucket: "hair-photos", fileExt: "jpg" }, "Bearer jwt-rpc-admin"),
    rpcRun.deps,
  );
  assertEquals(rpcRes.status, 200);
  assertEquals(rpcRun.signedCalls.length, 1);
});

registerTest("omitting createAdminClient returns HTTP 500 Server configuration incomplete without hitting Supabase", async () => {
  const res = await handleRequest(
    postReq({ bookingId: BOOKING_ID, bucket: "hair-photos", fileExt: "jpg" }),
    {
      getEnv: (key: string) =>
        key === "SUPABASE_URL"
          ? "https://example.supabase.co"
          : key === "SUPABASE_SERVICE_ROLE_KEY"
            ? "service-role-test-key"
            : undefined,
      rateLimitFallbackStore: new SlidingWindowStore(),
      nowMs: () => NOW_MS,
    },
  );
  assertEquals(res.status, 500);
  const body = (await res.json()) as { error?: string };
  assertEquals(body.error, "Server configuration incomplete");
});
