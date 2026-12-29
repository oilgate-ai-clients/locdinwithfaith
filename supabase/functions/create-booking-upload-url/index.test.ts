// Integration tests for create-booking-upload-url Edge Function.
// Compatible with both `deno test` (via Deno.test) and `bun test`.

import { sha256Hex } from "../_shared/booking-auth.ts";
import { SECURITY_HEADERS } from "../_shared/security-headers.ts";
import { handleRequest, type UploadSupabaseClientLike } from "./handler.ts";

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

function makeDeps(opts: {
  booking?: StubBooking | null;
  usersByJwt?: Record<string, { id: string; email?: string }>;
  adminEmails?: string[];
  missingTokenColumns?: boolean;
  extraEnv?: Record<string, string>;
}) {
  const signedCalls: Array<{ bucket: string; path: string }> = [];
  const adminEmails = new Set((opts.adminEmails ?? []).map((e) => e.toLowerCase()));

  const client: UploadSupabaseClientLike = {
    auth: {
      async getUser(jwt: string) {
        const user = opts.usersByJwt?.[jwt] ?? null;
        return { data: { user }, error: user ? null : { message: "Invalid JWT" } };
      },
    },
    from(table: string) {
      return {
        select(columns: string) {
          return {
            eq(col: string, val: string) {
              return {
                async maybeSingle() {
                  if (table === "bookings") {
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
                  if (table === "studio_admins" && col === "email") {
                    return adminEmails.has(val.toLowerCase())
                      ? { data: { email: val.toLowerCase() }, error: null }
                      : { data: null, error: null };
                  }
                  return { data: null, error: null };
                },
              };
            },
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
  };

  return {
    signedCalls,
    deps: {
      createAdminClient: () => client,
      getEnv: (key: string) =>
        opts.extraEnv?.[key] ??
        (key === "SUPABASE_URL"
          ? "https://example.supabase.co"
          : key === "SUPABASE_SERVICE_ROLE_KEY"
            ? "service-role-test-key"
            : undefined),
      nowMs: () => NOW_MS,
      randomId: () => "abc123def456",
    },
  };
}

function postReq(body: unknown, authHeader?: string): Request {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (authHeader) headers.Authorization = authHeader;
  return new Request("https://example.supabase.co/functions/v1/create-booking-upload-url", {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
}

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

registerTest("tokenized guest upload succeeds with matching 64-hex token and enforces bucket status rules", async () => {
  const tokenHash = await sha256Hex(RAW_TOKEN);
  const pendingGuest: StubBooking = {
    id: BOOKING_ID,
    user_id: null,
    status: "pending_deposit",
    booking_access_token_hash: tokenHash,
    booking_access_token_expires_at: FUTURE_EXPIRY,
  };

  const { deps, signedCalls } = makeDeps({ booking: pendingGuest });
  const res = await handleRequest(
    postReq({ bookingId: BOOKING_ID, bucket: "hair-photos", fileExt: "PNG", bookingAccessToken: RAW_TOKEN.toUpperCase() }),
    deps,
  );
  assertEquals(res.status, 200);
  const data = (await res.json()) as { path: string; token: string; signedUrl: string };
  assertEquals(data.path, `${BOOKING_ID}/${NOW_MS}-abc123def456.png`);
  assertEquals(data.token, "signed-tok");
  assertEquals(signedCalls.length, 1);

  // Confirmed booking allows hair-photos, rejects deposit-proofs.
  const confirmedGuest: StubBooking = { ...pendingGuest, status: "confirmed" };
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

registerTest("signed-in booking allows owner and studio admin, rejects unauthenticated and other users", async () => {
  const userBooking: StubBooking = {
    id: BOOKING_ID,
    user_id: USER_A,
    status: "pending_deposit",
    booking_access_token_hash: null,
    booking_access_token_expires_at: null,
  };
  const usersByJwt = {
    "jwt-a": { id: USER_A, email: "client-a@example.com" },
    "jwt-b": { id: USER_B, email: "client-b@example.com" },
    "jwt-admin": { id: ADMIN_USER, email: "admin@example.com" },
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

registerTest("tokenless guest booking fails closed for anon while studio admin retains access", async () => {
  const tokenlessBooking: StubBooking = {
    id: BOOKING_ID,
    user_id: null,
    status: "pending_deposit",
    booking_access_token_hash: null,
    booking_access_token_expires_at: null,
  };
  const usersByJwt = {
    "jwt-admin": { id: ADMIN_USER, email: "admin@example.com" },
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

registerTest("missing token columns fail closed with 500 and do not issue a signed upload URL", async () => {
  const guestBooking: StubBooking = {
    id: BOOKING_ID,
    user_id: null,
    status: "pending_deposit",
    booking_access_token_hash: null,
    booking_access_token_expires_at: null,
  };

  const { deps, signedCalls } = makeDeps({ booking: guestBooking, missingTokenColumns: true });
  const res = await handleRequest(
    postReq({ bookingId: BOOKING_ID, bucket: "hair-photos", fileExt: "webp" }),
    deps,
  );
  assertEquals(res.status, 500);
  assertEquals(signedCalls.length, 0);
});

registerTest("rejects invalid bookingId, unsupported bucket, or disallowed file extension", async () => {
  const { deps, signedCalls } = makeDeps({ booking: null });

  assertEquals((await handleRequest(postReq({ bookingId: "not-a-uuid", bucket: "hair-photos", fileExt: "jpg" }), deps)).status, 400);
  assertEquals((await handleRequest(postReq({ bookingId: BOOKING_ID, bucket: "site-images", fileExt: "jpg" }), deps)).status, 400);
  assertEquals((await handleRequest(postReq({ bookingId: BOOKING_ID, bucket: "hair-photos", fileExt: "html" }), deps)).status, 400);
  assert(signedCalls.length === 0, "no signed URL should be issued for invalid requests");
});

function assertAllSecurityHeaders(headers: Headers, context: string): void {
  for (const [name, expected] of Object.entries(SECURITY_HEADERS)) {
    assertEquals(headers.get(name), expected, `${context}: header ${name}`);
  }
  assertEquals(headers.get("Vary"), "Origin", `${context}: header Vary`);
}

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
