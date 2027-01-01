// Integration tests for send-booking-notification Edge Function.
// Compatible with both `deno test` (via Deno.test) and `bun test`.

import { sha256Hex } from "../_shared/booking-auth.ts";
import { SECURITY_HEADERS } from "../_shared/security-headers.ts";
import { extractClientIp, handleRequest, type SupabaseClientLike } from "./handler.ts";

// Cross-runtime test registration: uses built-in Deno.test under Deno, or Bun.jest under Bun.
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

interface BookingRecord {
  id: string;
  user_id?: string | null;
  booking_access_token_hash?: string | null;
  booking_access_token_expires_at?: string | null;
  client_name: string;
  client_email: string;
  client_phone: string;
  service_name: string;
  appointment_label: string;
  deposit_amount: number | null;
  estimated_total: number | null;
  status: string;
  notes: string;
  created_at: string;
  received_notification_sent_at: string | null;
  email_updates_opt_in: boolean;
  sms_updates_opt_in: boolean;
}

interface StubConfig {
  bookings: BookingRecord[];
  settings?: Record<string, string>;
  isAdmin?: boolean;
  authUsers?: Record<string, string>;
  missingTokenColumns?: boolean;
  rateLimitMax?: number;
  onClaimAttempt?: () => void;
}

function createStubSupabase(config: StubConfig): {
  createClient: (url?: string, key?: string, options?: { global?: { headers?: Record<string, string> } }) => SupabaseClientLike;
  rateLimitCounts: Map<string, number>;
} {
  const rateLimitCounts = new Map<string, number>();
  const settings = config.settings ?? {};
  const isAdmin = config.isAdmin ?? false;
  const authUsers = config.authUsers ?? {};
  const maxReqs = config.rateLimitMax ?? 5;

  const client: SupabaseClientLike = {
    auth: {
      async getUser(jwt: string) {
        const id = authUsers[jwt];
        if (!id) return { data: { user: null }, error: { message: "Invalid JWT" } };
        return { data: { user: { id } }, error: null };
      },
    },

    async rpc(fn: string, params?: Record<string, unknown>) {
      if (fn === "is_studio_admin") {
        return { data: isAdmin, error: null };
      }
      if (fn === "consume_notification_rate_limit") {
        const key = String(params?.p_ip_hash ?? "");
        const limit = typeof params?.p_max_requests === "number" ? Math.min(params.p_max_requests, maxReqs) : maxReqs;
        const next = (rateLimitCounts.get(key) ?? 0) + 1;
        rateLimitCounts.set(key, next);
        return { data: next <= limit, error: null };
      }
      return { data: null, error: { message: `Unknown rpc: ${fn}` } };
    },

    from(table: string) {
      if (table === "site_settings") {
        return {
          select() {
            return {
              async in(_col: string, keys: string[]) {
                const rows = keys.filter((k) => k in settings).map((key) => ({ key, value: settings[key] }));
                return { data: rows, error: null };
              },
            };
          },
        };
      }

      if (table === "bookings") {
        return {
          select(columns?: string) {
            const filters: Array<(row: BookingRecord) => boolean> = [];
            const builder = {
              eq(col: keyof BookingRecord, val: unknown) {
                filters.push((r) => r[col] === val);
                return builder;
              },
              async maybeSingle() {
                if (config.missingTokenColumns && typeof columns === "string" && /booking_access_token_(hash|expires_at)/i.test(columns)) {
                  return {
                    data: null,
                    error: { code: "42703", message: "column bookings.booking_access_token_hash does not exist" },
                  };
                }
                const found = config.bookings.find((b) => filters.every((f) => f(b))) ?? null;
                return { data: found ? { ...found } : null, error: null };
              },
            };
            return builder;
          },

          update(patch: Partial<BookingRecord>) {
            const filters: Array<(row: BookingRecord) => boolean> = [];
            const builder = {
              eq(col: keyof BookingRecord, val: unknown) {
                filters.push((r) => r[col] === val);
                return builder;
              },
              is(col: keyof BookingRecord, val: null) {
                filters.push((r) => r[col] === val);
                return builder;
              },
              gte(col: keyof BookingRecord, isoVal: string) {
                filters.push((r) => Date.parse(String(r[col] ?? "")) >= Date.parse(isoVal));
                return builder;
              },
              select() {
                return {
                  async maybeSingle() {
                    config.onClaimAttempt?.();
                    // Synchronous check-and-mutate models Postgres row-level atomic UPDATE ... WHERE.
                    const target = config.bookings.find((b) => filters.every((f) => f(b)));
                    if (!target) return { data: null, error: null };
                    Object.assign(target, patch);
                    return { data: { id: target.id }, error: null };
                  },
                };
              },
            };
            return builder;
          },
        };
      }

      throw new Error(`Unexpected table: ${table}`);
    },
  };

  return {
    createClient: () => client,
    rateLimitCounts,
  };
}

const BOOKING_ID = "11111111-1111-4111-8111-111111111111";
const BASE_NOW = Date.parse("2026-12-27T17:00:00.000Z");
const DEFAULT_GUEST_TOKEN = "c".repeat(64);
const DEFAULT_GUEST_TOKEN_HASH = await sha256Hex(DEFAULT_GUEST_TOKEN);
const DEFAULT_GUEST_TOKEN_EXPIRES_AT = new Date(BASE_NOW + 7 * 24 * 60 * 60 * 1000).toISOString();

function baseEnv(overrides: Record<string, string> = {}): (key: string) => string {
  const map: Record<string, string> = {
    SUPABASE_URL: "https://example.supabase.co",
    SUPABASE_ANON_KEY: "anon-key",
    SUPABASE_SERVICE_ROLE_KEY: "service-role-key",
    RESEND_API_KEY: "re_test_123",
    TWILIO_ACCOUNT_SID: "AC123",
    TWILIO_AUTH_TOKEN: "auth_123",
    TWILIO_FROM_NUMBER: "+15555550199",
    ALLOW_UNVERIFIED_TURNSTILE: "true",
    ...overrides,
  };
  return (key: string) => map[key] ?? "";
}

function makeBooking(overrides: Partial<BookingRecord> = {}): BookingRecord {
  return {
    id: BOOKING_ID,
    user_id: null,
    booking_access_token_hash: DEFAULT_GUEST_TOKEN_HASH,
    booking_access_token_expires_at: DEFAULT_GUEST_TOKEN_EXPIRES_AT,
    client_name: "Guest Client",
    client_email: "guest@example.com",
    client_phone: "(555) 555-0100",
    service_name: "Retwist + Style",
    appointment_label: "Mon, Dec 28 at 10:00 AM",
    deposit_amount: 20,
    estimated_total: 70,
    status: "pending_deposit",
    notes: "",
    created_at: new Date(BASE_NOW - 60_000).toISOString(),
    received_notification_sent_at: null,
    email_updates_opt_in: true,
    sms_updates_opt_in: false,
    ...overrides,
  };
}

registerTest("1. Replay rejection: concurrent booking_received requests succeed once (200) and reject duplicate (409) with single Resend call", async () => {
  const booking = makeBooking();
  const stub = createStubSupabase({ bookings: [booking] });
  const resendCalls: Array<{ url: string; body: unknown }> = [];

  const fetchFn: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes("api.resend.com")) {
      resendCalls.push({ url, body: JSON.parse(String(init?.body ?? "{}")) });
      return new Response(JSON.stringify({ id: "email_1" }), { status: 200 });
    }
    throw new Error(`Unexpected fetch to ${url}`);
  };

  const makeReq = () =>
    new Request("https://example.supabase.co/functions/v1/send-booking-notification", {
      method: "POST",
      headers: { "Content-Type": "application/json", "cf-connecting-ip": "203.0.113.10" },
      body: JSON.stringify({ bookingId: BOOKING_ID, type: "booking_received", bookingAccessToken: DEFAULT_GUEST_TOKEN }),
    });

  const [r1, r2] = await Promise.all([
    handleRequest(makeReq(), { createClient: stub.createClient, getEnv: baseEnv(), fetchFn, now: () => BASE_NOW }),
    handleRequest(makeReq(), { createClient: stub.createClient, getEnv: baseEnv(), fetchFn, now: () => BASE_NOW }),
  ]);

  const statuses = [r1.status, r2.status].sort((a, b) => a - b);
  assertEquals(statuses[0], 200, "one request should succeed");
  assertEquals(statuses[1], 409, "duplicate concurrent request should return 409");
  assertEquals(resendCalls.length, 1, "Resend must be called exactly once");
  assert(booking.received_notification_sent_at !== null, "booking should be stamped as claimed");
});

registerTest("2. International SMS blocking: admin booking_confirmed with +447700900123 never calls Twilio and returns skipped_invalid_region", async () => {
  const booking = makeBooking({
    status: "confirmed",
    client_phone: "+447700900123",
    sms_updates_opt_in: true,
    email_updates_opt_in: false,
  });
  const stub = createStubSupabase({
    bookings: [booking],
    isAdmin: true,
    settings: { sms_notifications_live: "true" },
  });

  let twilioCalls = 0;
  const fetchFn: typeof fetch = async (input) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes("api.twilio.com")) {
      twilioCalls += 1;
      return new Response("{}", { status: 201 });
    }
    throw new Error(`Unexpected fetch to ${url}`);
  };

  const req = new Request("https://example.supabase.co/functions/v1/send-booking-notification", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer admin-jwt" },
    body: JSON.stringify({ bookingId: BOOKING_ID, type: "booking_confirmed" }),
  });

  const res = await handleRequest(req, { createClient: stub.createClient, getEnv: baseEnv(), fetchFn, now: () => BASE_NOW });
  assertEquals(res.status, 200);
  const body = (await res.json()) as { email: string; sms: string };
  assertEquals(body.sms, "skipped_invalid_region");
  assertEquals(twilioCalls, 0, "Twilio must never be invoked for international numbers");
});

registerTest("3. Guest first SMS and email: missing sms_notifications_live is treated as ON, international blocked, and explicit false disables SMS", async () => {
  // Missing sms_notifications_live setting (no row in site_settings) -> treated as ON
  const booking = makeBooking({
    client_phone: "(555) 555-0100",
    sms_updates_opt_in: true,
    email_updates_opt_in: true,
  });
  const stub = createStubSupabase({
    bookings: [booking],
    settings: {},
  });

  let twilioCalls = 0;
  let twilioTo = "";
  let resendCalls = 0;
  const fetchFn: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes("api.resend.com")) {
      resendCalls += 1;
      return new Response(JSON.stringify({ id: "email_1" }), { status: 200 });
    }
    if (url.includes("api.twilio.com")) {
      twilioCalls += 1;
      const form = new URLSearchParams(String(init?.body ?? ""));
      twilioTo = form.get("To") ?? "";
      return new Response("{}", { status: 201 });
    }
    throw new Error(`Unexpected fetch to ${url}`);
  };

  const req = new Request("https://example.supabase.co/functions/v1/send-booking-notification", {
    method: "POST",
    headers: { "Content-Type": "application/json", "cf-connecting-ip": "203.0.113.11" },
    body: JSON.stringify({ bookingId: BOOKING_ID, type: "booking_received", bookingAccessToken: DEFAULT_GUEST_TOKEN }),
  });

  const res = await handleRequest(req, { createClient: stub.createClient, getEnv: baseEnv(), fetchFn, now: () => BASE_NOW });
  assertEquals(res.status, 200);
  const body = (await res.json()) as { email: string; sms: string };
  assertEquals(body.email, "sent");
  assertEquals(body.sms, "sent");
  assertEquals(resendCalls, 1);
  assertEquals(twilioCalls, 1, "Twilio must be invoked when sms_notifications_live is missing");
  assertEquals(twilioTo, "+15555550100");

  // Empty string sms_notifications_live is also treated as ON
  const emptySettingBooking = makeBooking({
    id: "44444444-4444-4444-8444-444444444444",
    client_phone: "(555) 555-0100",
    sms_updates_opt_in: true,
    email_updates_opt_in: true,
  });
  const emptySettingStub = createStubSupabase({
    bookings: [emptySettingBooking],
    settings: { sms_notifications_live: "" },
  });
  const emptySettingRes = await handleRequest(
    new Request("https://example.supabase.co/functions/v1/send-booking-notification", {
      method: "POST",
      headers: { "Content-Type": "application/json", "cf-connecting-ip": "203.0.113.14" },
      body: JSON.stringify({ bookingId: emptySettingBooking.id, type: "booking_received", bookingAccessToken: DEFAULT_GUEST_TOKEN }),
    }),
    { createClient: emptySettingStub.createClient, getEnv: baseEnv(), fetchFn, now: () => BASE_NOW },
  );
  assertEquals(emptySettingRes.status, 200);
  const emptySettingBody = (await emptySettingRes.json()) as { email: string; sms: string };
  assertEquals(emptySettingBody.email, "sent");
  assertEquals(emptySettingBody.sms, "sent");
  assertEquals(twilioCalls, 2, "Twilio must be invoked when sms_notifications_live is empty string");

  // International phone on booking_received is still blocked without calling Twilio
  const intlBooking = makeBooking({
    id: "22222222-2222-4222-8222-222222222222",
    client_phone: "+447700900123",
    sms_updates_opt_in: true,
    email_updates_opt_in: true,
  });
  const intlStub = createStubSupabase({
    bookings: [intlBooking],
    settings: { sms_notifications_live: "true" },
  });
  const intlRes = await handleRequest(
    new Request("https://example.supabase.co/functions/v1/send-booking-notification", {
      method: "POST",
      headers: { "Content-Type": "application/json", "cf-connecting-ip": "203.0.113.15" },
      body: JSON.stringify({ bookingId: intlBooking.id, type: "booking_received", bookingAccessToken: DEFAULT_GUEST_TOKEN }),
    }),
    { createClient: intlStub.createClient, getEnv: baseEnv(), fetchFn, now: () => BASE_NOW },
  );
  assertEquals(intlRes.status, 200);
  const intlBody = (await intlRes.json()) as { email: string; sms: string };
  assertEquals(intlBody.email, "sent");
  assertEquals(intlBody.sms, "skipped_invalid_region");
  assertEquals(twilioCalls, 2, "Twilio must not be invoked for international guest numbers");

  // When sms_notifications_live is explicitly "false" (case-insensitive), SMS returns skipped_unconfigured while email still sends
  for (const [idx, flagVal] of ["false", "FALSE", " False "].entries()) {
    const unliveBooking = makeBooking({
      id: `33333333-3333-4333-8333-33333333333${idx}`,
      client_phone: "(555) 555-0100",
      sms_updates_opt_in: true,
      email_updates_opt_in: true,
    });
    const unliveStub = createStubSupabase({
      bookings: [unliveBooking],
      settings: { sms_notifications_live: flagVal },
    });
    const unliveRes = await handleRequest(
      new Request("https://example.supabase.co/functions/v1/send-booking-notification", {
        method: "POST",
        headers: { "Content-Type": "application/json", "cf-connecting-ip": `203.0.113.${16 + idx}` },
        body: JSON.stringify({ bookingId: unliveBooking.id, type: "booking_received", bookingAccessToken: DEFAULT_GUEST_TOKEN }),
      }),
      { createClient: unliveStub.createClient, getEnv: baseEnv(), fetchFn, now: () => BASE_NOW },
    );
    assertEquals(unliveRes.status, 200);
    const unliveBody = (await unliveRes.json()) as { email: string; sms: string };
    assertEquals(unliveBody.email, "sent");
    assertEquals(unliveBody.sms, "skipped_unconfigured");
    assertEquals(twilioCalls, 2, `Twilio must not be invoked when sms_notifications_live is ${JSON.stringify(flagVal)}`);
  }
});

registerTest("4. Server-derived quote rendering: forged deposit_amount=0 and estimated_total=1 render SERVER_MENU pricing in email HTML", async () => {
  const booking = makeBooking({
    service_name: "Retwist + Style",
    deposit_amount: 0,
    estimated_total: 1,
    email_updates_opt_in: true,
    sms_updates_opt_in: false,
  });
  const stub = createStubSupabase({ bookings: [booking] });

  let capturedHtml = "";
  const fetchFn: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes("api.resend.com")) {
      const payload = JSON.parse(String(init?.body ?? "{}")) as { html?: string };
      capturedHtml = payload.html ?? "";
      return new Response(JSON.stringify({ id: "email_1" }), { status: 200 });
    }
    throw new Error(`Unexpected fetch to ${url}`);
  };

  const req = new Request("https://example.supabase.co/functions/v1/send-booking-notification", {
    method: "POST",
    headers: { "Content-Type": "application/json", "cf-connecting-ip": "203.0.113.12" },
    body: JSON.stringify({ bookingId: BOOKING_ID, type: "booking_received", bookingAccessToken: DEFAULT_GUEST_TOKEN }),
  });

  const res = await handleRequest(req, { createClient: stub.createClient, getEnv: baseEnv(), fetchFn, now: () => BASE_NOW });
  assertEquals(res.status, 200);
  assert(capturedHtml.includes("Deposit: $20 toward $70 estimated total"), `Expected server-derived quote in HTML, got: ${capturedHtml}`);
  assert(!capturedHtml.includes("$1"), "Forged $1 total must never appear in email HTML");
});

registerTest("5. Turnstile and IP rate limit reject before database claim or provider calls", async () => {
  let claimAttempts = 0;
  let providerCalls = 0;
  const booking = makeBooking();
  const stub = createStubSupabase({
    bookings: [booking],
    rateLimitMax: 1,
    onClaimAttempt: () => {
      claimAttempts += 1;
    },
  });

  const fetchFn: typeof fetch = async (input) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes("challenges.cloudflare.com/turnstile/v0/siteverify")) {
      return new Response(JSON.stringify({ success: true }), { status: 200 });
    }
    providerCalls += 1;
    return new Response(JSON.stringify({ id: "email_1" }), { status: 200 });
  };

  // Missing Turnstile token -> 403 before DB claim or provider calls
  const missingTokenReq = new Request("https://example.supabase.co/functions/v1/send-booking-notification", {
    method: "POST",
    headers: { "Content-Type": "application/json", "cf-connecting-ip": "203.0.113.99" },
    body: JSON.stringify({ bookingId: BOOKING_ID, type: "booking_received" }),
  });
  const missingRes = await handleRequest(missingTokenReq, {
    createClient: stub.createClient,
    getEnv: baseEnv({ TURNSTILE_SECRET_KEY: "secret_turnstile" }),
    fetchFn,
    now: () => BASE_NOW,
  });
  assertEquals(missingRes.status, 403, "missing Turnstile token must return 403");
  assertEquals(claimAttempts, 0, "must not attempt DB claim on Turnstile failure");
  assertEquals(providerCalls, 0, "must not call providers on Turnstile failure");

  // First valid request consumes the 1 allowed slot
  const validReq1 = new Request("https://example.supabase.co/functions/v1/send-booking-notification", {
    method: "POST",
    headers: { "Content-Type": "application/json", "cf-connecting-ip": "203.0.113.99" },
    body: JSON.stringify({ bookingId: BOOKING_ID, type: "booking_received", turnstileToken: "valid-token", bookingAccessToken: DEFAULT_GUEST_TOKEN }),
  });
  const okRes = await handleRequest(validReq1, {
    createClient: stub.createClient,
    getEnv: baseEnv({ TURNSTILE_SECRET_KEY: "secret_turnstile" }),
    fetchFn,
    now: () => BASE_NOW,
  });
  assertEquals(okRes.status, 200);
  assertEquals(claimAttempts, 1);
  assertEquals(providerCalls, 1);

  // Second request from same IP hits rate limit -> 429 before DB claim or provider calls
  const validReq2 = new Request("https://example.supabase.co/functions/v1/send-booking-notification", {
    method: "POST",
    headers: { "Content-Type": "application/json", "cf-connecting-ip": "203.0.113.99" },
    body: JSON.stringify({ bookingId: BOOKING_ID, type: "booking_received", turnstileToken: "valid-token", bookingAccessToken: DEFAULT_GUEST_TOKEN }),
  });
  const limitedRes = await handleRequest(validReq2, {
    createClient: stub.createClient,
    getEnv: baseEnv({ TURNSTILE_SECRET_KEY: "secret_turnstile" }),
    fetchFn,
    now: () => BASE_NOW,
  });
  assertEquals(limitedRes.status, 429, "rate-limited IP must return 429");
  assertEquals(claimAttempts, 1, "must not attempt DB claim when rate limited");
  assertEquals(providerCalls, 1, "must not call providers when rate limited");
});

registerTest("6. Admin auth guard, valid NANP admin SMS, and HTML escaping are preserved", async () => {
  const booking = makeBooking({
    status: "confirmed",
    client_name: "<script>alert(1)</script>",
    client_phone: "(555) 555-0100",
    email_updates_opt_in: true,
    sms_updates_opt_in: true,
  });

  // Missing Authorization header -> 401
  const stubNonAdmin = createStubSupabase({ bookings: [booking], isAdmin: false });
  const unauthReq = new Request("https://example.supabase.co/functions/v1/send-booking-notification", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ bookingId: BOOKING_ID, type: "booking_confirmed" }),
  });
  const unauthRes = await handleRequest(unauthReq, { createClient: stubNonAdmin.createClient, getEnv: baseEnv(), now: () => BASE_NOW });
  assertEquals(unauthRes.status, 401);

  // Non-admin JWT -> 403
  const nonAdminReq = new Request("https://example.supabase.co/functions/v1/send-booking-notification", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer user-jwt" },
    body: JSON.stringify({ bookingId: BOOKING_ID, type: "booking_confirmed" }),
  });
  const nonAdminRes = await handleRequest(nonAdminReq, { createClient: stubNonAdmin.createClient, getEnv: baseEnv(), now: () => BASE_NOW });
  assertEquals(nonAdminRes.status, 403);

  // Admin JWT with valid NANP phone and sms_notifications_live="true" -> sends email (escaped) + SMS (+15555550100)
  const stubAdmin = createStubSupabase({
    bookings: [booking],
    isAdmin: true,
    settings: { sms_notifications_live: "true" },
  });
  let capturedHtml = "";
  let twilioTo = "";
  const fetchFn: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes("api.resend.com")) {
      capturedHtml = (JSON.parse(String(init?.body ?? "{}")) as { html?: string }).html ?? "";
      return new Response(JSON.stringify({ id: "email_2" }), { status: 200 });
    }
    if (url.includes("api.twilio.com")) {
      const form = new URLSearchParams(String(init?.body ?? ""));
      twilioTo = form.get("To") ?? "";
      return new Response(JSON.stringify({ sid: "SM123" }), { status: 201 });
    }
    throw new Error(`Unexpected fetch to ${url}`);
  };

  const adminReq = new Request("https://example.supabase.co/functions/v1/send-booking-notification", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer admin-jwt" },
    body: JSON.stringify({ bookingId: BOOKING_ID, type: "booking_confirmed" }),
  });
  const adminRes = await handleRequest(adminReq, { createClient: stubAdmin.createClient, getEnv: baseEnv(), fetchFn, now: () => BASE_NOW });
  assertEquals(adminRes.status, 200);
  const body = (await adminRes.json()) as { email: string; sms: string };
  assertEquals(body.email, "sent");
  assertEquals(body.sms, "sent");
  assertEquals(twilioTo, "+15555550100");
  assert(!capturedHtml.includes("<script>"), "HTML must escape script tags");
  assert(capturedHtml.includes("&lt;script&gt;alert(1)&lt;/script&gt;"), "HTML should contain escaped client_name");
});

registerTest("7. Paid-in-full email with no exact saved price (0 or null) renders Paid in full cleanly without $0", async () => {
  for (const [serviceName, savedTotal] of [
    ["Full-Head Reattachment", 0],
    ["Custom Consultation", null],
  ] as const) {
    const booking = makeBooking({
      status: "confirmed",
      service_name: serviceName,
      deposit_amount: 0,
      estimated_total: savedTotal,
      email_updates_opt_in: true,
      sms_updates_opt_in: false,
    });
    const stub = createStubSupabase({ bookings: [booking], isAdmin: true });

    let capturedHtml = "";
    const fetchFn: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("api.resend.com")) {
        capturedHtml = (JSON.parse(String(init?.body ?? "{}")) as { html?: string }).html ?? "";
        return new Response(JSON.stringify({ id: "email_paid" }), { status: 200 });
      }
      throw new Error(`Unexpected fetch to ${url}`);
    };

    const req = new Request("https://example.supabase.co/functions/v1/send-booking-notification", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer admin-jwt" },
      body: JSON.stringify({ bookingId: BOOKING_ID, type: "paid_in_full" }),
    });
    const res = await handleRequest(req, { createClient: stub.createClient, getEnv: baseEnv(), fetchFn, now: () => BASE_NOW });
    assertEquals(res.status, 200, `paid_in_full should succeed for ${serviceName}`);
    assert(capturedHtml.includes(">Paid in full<"), `amountLine should render Paid in full for ${serviceName}`);
    assert(capturedHtml.includes("is paid in full. Just pull up and relax!"), `body should say paid in full without dollar amount for ${serviceName}`);
    assert(!capturedHtml.includes("$0"), `paid_in_full must never render $0 for ${serviceName}`);
  }
});

registerTest("8. Studio-sent emails use saved booking amounts (including custom/adjusted prices)", async () => {
  const studioTypes = ["booking_confirmed", "paid_in_full", "tip_and_review", "reschedule"] as const;
  for (const type of studioTypes) {
    // Custom adjusted booking amounts that differ from SERVER_MENU ("Retwist + Style" is $20 / $70 in SERVER_MENU)
    const booking = makeBooking({
      status: "confirmed",
      service_name: "Retwist + Style",
      deposit_amount: 45,
      estimated_total: 185,
      email_updates_opt_in: true,
      sms_updates_opt_in: false,
    });
    const stub = createStubSupabase({
      bookings: [booking],
      isAdmin: true,
      settings: {
        app_booking_outcomes_json: JSON.stringify({ [BOOKING_ID]: { outcome: "completed" } }),
      },
    });

    let capturedHtml = "";
    const fetchFn: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("api.resend.com")) {
        capturedHtml = (JSON.parse(String(init?.body ?? "{}")) as { html?: string }).html ?? "";
        return new Response(JSON.stringify({ id: `email_${type}` }), { status: 200 });
      }
      throw new Error(`Unexpected fetch to ${url}`);
    };

    const req = new Request("https://example.supabase.co/functions/v1/send-booking-notification", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer admin-jwt" },
      body: JSON.stringify({ bookingId: BOOKING_ID, type }),
    });
    const res = await handleRequest(req, { createClient: stub.createClient, getEnv: baseEnv(), fetchFn, now: () => BASE_NOW });
    assertEquals(res.status, 200, `${type} should return 200`);
    if (type === "paid_in_full") {
      assert(capturedHtml.includes("Total: $185 (paid in full)"), `paid_in_full should render saved $185 total, got: ${capturedHtml}`);
      assert(capturedHtml.includes("is paid in full ($185)."), `paid_in_full body should include saved $185 total`);
    } else {
      assert(
        capturedHtml.includes("Deposit: $45 toward $185 estimated total"),
        `${type} should render saved $45 deposit and $185 total, got: ${capturedHtml}`,
      );
    }
    assert(!capturedHtml.includes("$70"), `${type} must not overwrite saved booking amount with SERVER_MENU $70`);
  }
});

registerTest("9. All existing guest email types still send without regression", async () => {
  const emailTypes = ["booking_received", "booking_confirmed", "paid_in_full", "tip_and_review", "reschedule"] as const;
  for (const type of emailTypes) {
    const booking = makeBooking({
      status: type === "booking_received" ? "pending_deposit" : "confirmed",
      email_updates_opt_in: true,
      sms_updates_opt_in: false,
    });
    const stub = createStubSupabase({
      bookings: [booking],
      isAdmin: type !== "booking_received",
      settings: {
        app_booking_outcomes_json: JSON.stringify({ [BOOKING_ID]: { outcome: "completed" } }),
      },
    });
    let sentEmailCount = 0;
    const fetchFn: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("api.resend.com")) {
        sentEmailCount += 1;
        return new Response(JSON.stringify({ id: `email_${type}` }), { status: 200 });
      }
      throw new Error(`Unexpected fetch to ${url}`);
    };

    const headers: Record<string, string> = { "Content-Type": "application/json", "cf-connecting-ip": `203.0.113.${emailTypes.indexOf(type) + 20}` };
    if (type !== "booking_received") headers.Authorization = "Bearer admin-jwt";
    const req = new Request("https://example.supabase.co/functions/v1/send-booking-notification", {
      method: "POST",
      headers,
      body: JSON.stringify({
        bookingId: BOOKING_ID,
        type,
        ...(type === "booking_received" ? { bookingAccessToken: DEFAULT_GUEST_TOKEN } : {}),
      }),
    });
    const res = await handleRequest(req, { createClient: stub.createClient, getEnv: baseEnv(), fetchFn, now: () => BASE_NOW });
    assertEquals(res.status, 200, `${type} should return 200`);
    const body = (await res.json()) as { email: string; sms: string };
    assertEquals(body.email, "sent", `${type} should send email`);
    assertEquals(sentEmailCount, 1, `${type} should invoke Resend once`);
  }
});

registerTest("10. booking_received merges site_settings.services_json for edited prices, deposits, and custom services", async () => {
  const servicesJson = JSON.stringify([
    { key: "retwist", name: "Signature Retwist", price: "$95", deposit: 30, active: true },
    { key: "custom-abc1", name: "Loc Detox Spa", price: "$120", deposit: 35, active: true },
  ]);

  for (const scenario of [
    {
      serviceName: "Signature Retwist with Wash",
      expectedLine: "Deposit: $30 toward $110 estimated total",
      ip: "203.0.113.41",
    },
    {
      serviceName: "Loc Detox Spa",
      expectedLine: "Deposit: $35 toward $120 estimated total",
      ip: "203.0.113.42",
    },
  ]) {
    const booking = makeBooking({
      service_name: scenario.serviceName,
      deposit_amount: 1,
      estimated_total: 2,
      email_updates_opt_in: true,
      sms_updates_opt_in: false,
    });
    const stub = createStubSupabase({
      bookings: [booking],
      settings: {
        services_json: servicesJson,
        deposit_retwist: "20",
      },
    });
    let capturedHtml = "";
    const fetchFn: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("api.resend.com")) {
        const payload = JSON.parse(String(init?.body ?? "{}")) as { html?: string };
        capturedHtml = payload.html ?? "";
        return new Response(JSON.stringify({ id: "email_services_json" }), { status: 200 });
      }
      throw new Error(`Unexpected fetch to ${url}`);
    };

    const req = new Request("https://example.supabase.co/functions/v1/send-booking-notification", {
      method: "POST",
      headers: { "Content-Type": "application/json", "cf-connecting-ip": scenario.ip },
      body: JSON.stringify({ bookingId: BOOKING_ID, type: "booking_received", bookingAccessToken: DEFAULT_GUEST_TOKEN }),
    });
    const res = await handleRequest(req, { createClient: stub.createClient, getEnv: baseEnv(), fetchFn, now: () => BASE_NOW });
    assertEquals(res.status, 200);
    assert(capturedHtml.includes(scenario.expectedLine), `Expected ${scenario.expectedLine} in HTML, got: ${capturedHtml}`);
  }
});

registerTest("11. Fail-closed Turnstile: unauthenticated booking_received with TURNSTILE_SECRET_KEY unset returns 503 without claiming or calling providers", async () => {
  let claimAttempts = 0;
  let providerCalls = 0;
  const booking = makeBooking();
  const stub = createStubSupabase({
    bookings: [booking],
    onClaimAttempt: () => {
      claimAttempts += 1;
    },
  });
  const fetchFn: typeof fetch = async () => {
    providerCalls += 1;
    return new Response(JSON.stringify({ id: "email_1" }), { status: 200 });
  };

  // Production-like env: TURNSTILE_SECRET_KEY unset and no ALLOW_UNVERIFIED_TURNSTILE opt-out.
  const prodEnv = baseEnv({ TURNSTILE_SECRET_KEY: "", ALLOW_UNVERIFIED_TURNSTILE: "" });
  const unauthReq = new Request("https://stub.supabase.local/functions/v1/send-booking-notification", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ bookingId: BOOKING_ID, type: "booking_received", bookingAccessToken: DEFAULT_GUEST_TOKEN }),
  });

  const unauthRes = await handleRequest(unauthReq, {
    createClient: stub.createClient,
    getEnv: prodEnv,
    fetchFn,
    now: () => BASE_NOW,
  });

  assertEquals(unauthRes.status, 503, "missing TURNSTILE_SECRET_KEY must fail closed with 503");
  assertEquals(booking.received_notification_sent_at, null, "booking must not be claimed when Turnstile is unconfigured");
  assertEquals(claimAttempts, 0, "must not attempt DB claim when failing closed");
  assertEquals(providerCalls, 0, "must not call Resend or Twilio when failing closed");
});

registerTest("12. Booking ownership on booking_received: enforces owner JWT, guest bookingAccessToken, or studio admin before claim/providers", async () => {
  const USER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const USER_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const VALID_TOKEN = "a".repeat(64);
  const WRONG_TOKEN = "b".repeat(64);
  const TOKEN_HASH = await sha256Hex(VALID_TOKEN);
  const FUTURE_EXPIRY = new Date(BASE_NOW + 7 * 24 * 60 * 60 * 1000).toISOString();
  const PAST_EXPIRY = new Date(BASE_NOW - 1000).toISOString();

  let claimAttempts = 0;
  let providerCalls = 0;
  const fetchFn: typeof fetch = async (input) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes("challenges.cloudflare.com/turnstile/v0/siteverify")) {
      return new Response(JSON.stringify({ success: true }), { status: 200 });
    }
    providerCalls += 1;
    return new Response(JSON.stringify({ id: "email_1" }), { status: 200 });
  };

  // A) Signed-in booking owned by USER_A
  const ownedBooking = makeBooking({ user_id: USER_A, booking_access_token_hash: null, booking_access_token_expires_at: null });
  const ownedStub = createStubSupabase({
    bookings: [ownedBooking],
    authUsers: { "jwt-user-a": USER_A, "jwt-user-b": USER_B },
    onClaimAttempt: () => {
      claimAttempts += 1;
    },
  });

  // Unauthenticated caller (even with valid Turnstile) -> 401
  const noJwtRes = await handleRequest(
    new Request("https://example.supabase.co/functions/v1/send-booking-notification", {
      method: "POST",
      headers: { "Content-Type": "application/json", "cf-connecting-ip": "203.0.113.30" },
      body: JSON.stringify({ bookingId: BOOKING_ID, type: "booking_received", turnstileToken: "valid-token" }),
    }),
    { createClient: ownedStub.createClient, getEnv: baseEnv({ TURNSTILE_SECRET_KEY: "secret_turnstile" }), fetchFn, now: () => BASE_NOW },
  );
  assertEquals(noJwtRes.status, 401, "unauthenticated caller on signed-in booking must receive 401");
  assertEquals(ownedBooking.received_notification_sent_at, null);
  assertEquals(claimAttempts, 0);
  assertEquals(providerCalls, 0);

  // Wrong signed-in user (USER_B) -> 403
  const wrongUserRes = await handleRequest(
    new Request("https://example.supabase.co/functions/v1/send-booking-notification", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer jwt-user-b",
        "cf-connecting-ip": "203.0.113.31",
      },
      body: JSON.stringify({ bookingId: BOOKING_ID, type: "booking_received" }),
    }),
    { createClient: ownedStub.createClient, getEnv: baseEnv({ TURNSTILE_SECRET_KEY: "", ALLOW_UNVERIFIED_TURNSTILE: "" }), fetchFn, now: () => BASE_NOW },
  );
  assertEquals(wrongUserRes.status, 403, "wrong user JWT must receive 403");
  assertEquals(ownedBooking.received_notification_sent_at, null);
  assertEquals(claimAttempts, 0);
  assertEquals(providerCalls, 0);

  // Matching owner JWT (USER_A) -> 200 even when TURNSTILE_SECRET_KEY is unset
  const ownerRes = await handleRequest(
    new Request("https://example.supabase.co/functions/v1/send-booking-notification", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer jwt-user-a",
        "cf-connecting-ip": "203.0.113.32",
      },
      body: JSON.stringify({ bookingId: BOOKING_ID, type: "booking_received" }),
    }),
    { createClient: ownedStub.createClient, getEnv: baseEnv({ TURNSTILE_SECRET_KEY: "", ALLOW_UNVERIFIED_TURNSTILE: "" }), fetchFn, now: () => BASE_NOW },
  );
  assertEquals(ownerRes.status, 200, "matching booking owner JWT must succeed");
  assert(ownedBooking.received_notification_sent_at !== null);
  assertEquals(claimAttempts, 1);
  assertEquals(providerCalls, 1);

  // B) Tokenized guest booking
  const guestBookingId = "55555555-5555-4555-8555-555555555555";
  const guestBooking = makeBooking({
    id: guestBookingId,
    user_id: null,
    booking_access_token_hash: TOKEN_HASH,
    booking_access_token_expires_at: FUTURE_EXPIRY,
  });
  const guestStub = createStubSupabase({
    bookings: [guestBooking],
    onClaimAttempt: () => {
      claimAttempts += 1;
    },
  });

  // Missing or wrong bookingAccessToken -> 403
  for (const [idx, badToken] of [undefined, "", WRONG_TOKEN].entries()) {
    const res = await handleRequest(
      new Request("https://example.supabase.co/functions/v1/send-booking-notification", {
        method: "POST",
        headers: { "Content-Type": "application/json", "cf-connecting-ip": `203.0.113.${40 + idx}` },
        body: JSON.stringify({
          bookingId: guestBookingId,
          type: "booking_received",
          turnstileToken: "valid-token",
          ...(badToken !== undefined ? { bookingAccessToken: badToken } : {}),
        }),
      }),
      { createClient: guestStub.createClient, getEnv: baseEnv({ TURNSTILE_SECRET_KEY: "secret_turnstile" }), fetchFn, now: () => BASE_NOW },
    );
    assertEquals(res.status, 403, `bad guest token ${JSON.stringify(badToken)} must return 403`);
    assertEquals(guestBooking.received_notification_sent_at, null);
    assertEquals(claimAttempts, 1);
    assertEquals(providerCalls, 1);
  }

  // Expired guest token -> 403
  guestBooking.booking_access_token_expires_at = PAST_EXPIRY;
  const expiredRes = await handleRequest(
    new Request("https://example.supabase.co/functions/v1/send-booking-notification", {
      method: "POST",
      headers: { "Content-Type": "application/json", "cf-connecting-ip": "203.0.113.45" },
      body: JSON.stringify({
        bookingId: guestBookingId,
        type: "booking_received",
        turnstileToken: "valid-token",
        bookingAccessToken: VALID_TOKEN,
      }),
    }),
    { createClient: guestStub.createClient, getEnv: baseEnv({ TURNSTILE_SECRET_KEY: "secret_turnstile" }), fetchFn, now: () => BASE_NOW },
  );
  assertEquals(expiredRes.status, 403, "expired bookingAccessToken must return 403");
  assertEquals(guestBooking.received_notification_sent_at, null);

  // Valid unexpired guest token + valid Turnstile -> 200
  guestBooking.booking_access_token_expires_at = FUTURE_EXPIRY;
  const validGuestRes = await handleRequest(
    new Request("https://example.supabase.co/functions/v1/send-booking-notification", {
      method: "POST",
      headers: { "Content-Type": "application/json", "cf-connecting-ip": "203.0.113.46" },
      body: JSON.stringify({
        bookingId: guestBookingId,
        type: "booking_received",
        turnstileToken: "valid-token",
        bookingAccessToken: VALID_TOKEN,
      }),
    }),
    { createClient: guestStub.createClient, getEnv: baseEnv({ TURNSTILE_SECRET_KEY: "secret_turnstile" }), fetchFn, now: () => BASE_NOW },
  );
  assertEquals(validGuestRes.status, 200, "valid guest bookingAccessToken must succeed");
  assert(guestBooking.received_notification_sent_at !== null);
  assertEquals(claimAttempts, 2);
  assertEquals(providerCalls, 2);

  // Tokenless guest booking fails closed with 403
  const tokenlessGuestId = "56666666-6666-4666-8666-666666666666";
  const tokenlessGuest = makeBooking({
    id: tokenlessGuestId,
    user_id: null,
    booking_access_token_hash: null,
    booking_access_token_expires_at: null,
  });
  const tokenlessStub = createStubSupabase({
    bookings: [tokenlessGuest],
    onClaimAttempt: () => {
      claimAttempts += 1;
    },
  });
  const tokenlessRes = await handleRequest(
    new Request("https://example.supabase.co/functions/v1/send-booking-notification", {
      method: "POST",
      headers: { "Content-Type": "application/json", "cf-connecting-ip": "203.0.113.47" },
      body: JSON.stringify({
        bookingId: tokenlessGuestId,
        type: "booking_received",
        turnstileToken: "valid-token",
      }),
    }),
    { createClient: tokenlessStub.createClient, getEnv: baseEnv({ TURNSTILE_SECRET_KEY: "secret_turnstile" }), fetchFn, now: () => BASE_NOW },
  );
  assertEquals(tokenlessRes.status, 403, "tokenless guest booking must fail closed with 403");
  assertEquals(tokenlessGuest.received_notification_sent_at, null);
  assertEquals(claimAttempts, 2);
  assertEquals(providerCalls, 2);

  // C) Verified studio admin JWT can trigger booking_received on any booking without Turnstile or guest token
  const adminTargetId = "66666666-6666-4666-8666-666666666666";
  const adminTarget = makeBooking({
    id: adminTargetId,
    user_id: USER_A,
    booking_access_token_hash: TOKEN_HASH,
    booking_access_token_expires_at: FUTURE_EXPIRY,
  });
  const adminStub = createStubSupabase({ bookings: [adminTarget], isAdmin: true });
  const adminRes = await handleRequest(
    new Request("https://example.supabase.co/functions/v1/send-booking-notification", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer admin-jwt" },
      body: JSON.stringify({ bookingId: adminTargetId, type: "booking_received" }),
    }),
    { createClient: adminStub.createClient, getEnv: baseEnv({ TURNSTILE_SECRET_KEY: "", ALLOW_UNVERIFIED_TURNSTILE: "" }), fetchFn, now: () => BASE_NOW },
  );
  assertEquals(adminRes.status, 200, "verified studio admin must be allowed to trigger booking_received");
  assert(adminTarget.received_notification_sent_at !== null);
});

registerTest("13. Legacy DB fallback: retries without token columns on 42703 and preserves signed-in ownership check", async () => {
  const USER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const booking = makeBooking({ user_id: USER_A, booking_access_token_hash: null, booking_access_token_expires_at: null });
  const stub = createStubSupabase({
    bookings: [booking],
    authUsers: { "jwt-user-a": USER_A },
    missingTokenColumns: true,
  });

  const fetchFn: typeof fetch = async () => new Response(JSON.stringify({ id: "email_legacy" }), { status: 200 });
  const req = new Request("https://example.supabase.co/functions/v1/send-booking-notification", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer jwt-user-a", "cf-connecting-ip": "203.0.113.49" },
    body: JSON.stringify({ bookingId: BOOKING_ID, type: "booking_received" }),
  });

  const res = await handleRequest(req, {
    createClient: stub.createClient,
    getEnv: baseEnv({ TURNSTILE_SECRET_KEY: "", ALLOW_UNVERIFIED_TURNSTILE: "" }),
    fetchFn,
    now: () => BASE_NOW,
  });
  assertEquals(res.status, 200, "legacy DB without token columns should fall back cleanly");
});

registerTest("14. Trusted IP extraction: spoofing leftmost X-Forwarded-For with constant rightmost proxy IP hits 429 on request 6", async () => {
  // Direct unit checks for extractClientIp
  assertEquals(
    extractClientIp(new Request("https://example.com", { headers: { "x-forwarded-for": "198.51.100.1, 203.0.113.50" } })),
    "203.0.113.50",
    "extractClientIp must select the rightmost X-Forwarded-For IP",
  );
  assertEquals(
    extractClientIp(new Request("https://example.com", { headers: { "x-forwarded-for": "198.51.100.1, 203.0.113.50, " } })),
    "203.0.113.50",
    "extractClientIp must ignore trailing empty segments in X-Forwarded-For",
  );
  assertEquals(
    extractClientIp(new Request("https://example.com", { headers: { "cf-connecting-ip": "203.0.113.99", "x-forwarded-for": "198.51.100.1, 203.0.113.50" } })),
    "203.0.113.99",
    "cf-connecting-ip takes precedence over X-Forwarded-For",
  );

  let claimAttempts = 0;
  let providerCalls = 0;
  const bookings = Array.from({ length: 6 }, (_, i) =>
    makeBooking({ id: `77777777-7777-4777-8777-77777777777${i}` }),
  );
  const stub = createStubSupabase({
    bookings,
    rateLimitMax: 5,
    onClaimAttempt: () => {
      claimAttempts += 1;
    },
  });

  const fetchFn: typeof fetch = async (input) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes("challenges.cloudflare.com/turnstile/v0/siteverify")) {
      return new Response(JSON.stringify({ success: true }), { status: 200 });
    }
    providerCalls += 1;
    return new Response(JSON.stringify({ id: "email_ok" }), { status: 200 });
  };

  const statuses: number[] = [];
  for (let i = 0; i < 6; i++) {
    const req = new Request("https://stub.supabase.local/functions/v1/send-booking-notification", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-forwarded-for": `198.51.100.${i + 1}, 203.0.113.50`,
      },
      body: JSON.stringify({
        bookingId: bookings[i].id,
        type: "booking_received",
        turnstileToken: "valid-token",
        bookingAccessToken: DEFAULT_GUEST_TOKEN,
      }),
    });
    const res = await handleRequest(req, {
      createClient: stub.createClient,
      getEnv: baseEnv({ TURNSTILE_SECRET_KEY: "secret_turnstile" }),
      fetchFn,
      now: () => BASE_NOW,
    });
    statuses.push(res.status);
  }

  assertEquals(stub.rateLimitCounts.size, 1, "all 6 requests must hash the same rightmost proxy IP");
  assertEquals(statuses.slice(0, 5).every((s) => s === 200), true, `first 5 requests should succeed, got ${JSON.stringify(statuses)}`);
  assertEquals(statuses[5], 429, "6th request with rotated leftmost XFF IP must return 429");
  assertEquals(claimAttempts, 5, "6th rate-limited request must not attempt DB claim");
  assertEquals(providerCalls, 5, "6th rate-limited request must not call providers");
});

registerTest("15. Proxy IP extraction prefers cf-connecting-ip and uses rightmost x-forwarded-for hop for rate limiting", async () => {
  // Prefers cf-connecting-ip even when x-forwarded-for is present
  const cfReq = new Request("https://example.supabase.co/functions/v1/send-booking-notification", {
    method: "POST",
    headers: {
      "cf-connecting-ip": " 203.0.113.50 ",
      "x-forwarded-for": "198.51.100.1, 198.51.100.2",
    },
  });
  assertEquals(extractClientIp(cfReq), "203.0.113.50", "cf-connecting-ip must take precedence");

  // Falls back to rightmost non-empty x-forwarded-for hop when cf-connecting-ip is absent
  const xffReq = new Request("https://example.supabase.co/functions/v1/send-booking-notification", {
    method: "POST",
    headers: {
      "x-forwarded-for": "1.2.3.4, 5.6.7.8, 198.51.100.77 , , ",
    },
  });
  assertEquals(extractClientIp(xffReq), "198.51.100.77", "must pick rightmost non-empty x-forwarded-for hop");

  // Empty/blank proxy headers fall back to "unknown"
  const emptyReq = new Request("https://example.supabase.co/functions/v1/send-booking-notification", {
    method: "POST",
    headers: { "x-forwarded-for": " , , " },
  });
  assertEquals(extractClientIp(emptyReq), "unknown", "blank x-forwarded-for should fall back to unknown");

  // Spoofed leading x-forwarded-for IPs share the same rate-limit bucket (rightmost trusted proxy hop)
  const booking1 = makeBooking({ id: "55555555-5555-4555-8555-555555555551" });
  const booking2 = makeBooking({ id: "55555555-5555-4555-8555-555555555552" });
  const stub = createStubSupabase({ bookings: [booking1, booking2], rateLimitMax: 1 });
  let resendCalls = 0;
  const fetchFn: typeof fetch = async (input) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes("api.resend.com")) {
      resendCalls += 1;
      return new Response(JSON.stringify({ id: "email_xff" }), { status: 200 });
    }
    throw new Error(`Unexpected fetch to ${url}`);
  };

  const req1 = new Request("https://example.supabase.co/functions/v1/send-booking-notification", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-forwarded-for": "10.0.0.1, 198.51.100.77" },
    body: JSON.stringify({ bookingId: booking1.id, type: "booking_received", bookingAccessToken: DEFAULT_GUEST_TOKEN }),
  });
  const res1 = await handleRequest(req1, { createClient: stub.createClient, getEnv: baseEnv(), fetchFn, now: () => BASE_NOW });
  assertEquals(res1.status, 200, "first request from rightmost hop should succeed");

  const req2 = new Request("https://example.supabase.co/functions/v1/send-booking-notification", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-forwarded-for": "10.0.0.2, 198.51.100.77" },
    body: JSON.stringify({ bookingId: booking2.id, type: "booking_received", bookingAccessToken: DEFAULT_GUEST_TOKEN }),
  });
  const res2 = await handleRequest(req2, { createClient: stub.createClient, getEnv: baseEnv(), fetchFn, now: () => BASE_NOW });
  assertEquals(res2.status, 429, "spoofed leading x-forwarded-for IP must hit the same rate-limit bucket");
  assertEquals(stub.rateLimitCounts.size, 1, "both requests must map to a single IP hash bucket");
  assertEquals(resendCalls, 1, "provider must not be called for rate-limited spoofed request");
});

registerTest("16. Non-object JSON bodies (null, array, primitives) return HTTP 400 with full security and CORS headers", async () => {
  const stub = createStubSupabase({ bookings: [] });

  for (const rawBody of ["null", "[]", '"string"', "123", "true"]) {
    const req = new Request("https://example.supabase.co/functions/v1/send-booking-notification", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://locdinwithfaith.com",
      },
      body: rawBody,
    });
    const res = await handleRequest(req, {
      createClient: stub.createClient,
      getEnv: baseEnv(),
      now: () => BASE_NOW,
    });
    assertEquals(res.status, 400, `Expected 400 for body ${rawBody}`);
    const data = (await res.json()) as { error?: string };
    assertEquals(data.error, "Invalid JSON body", `Expected Invalid JSON body for ${rawBody}`);
    assertEquals(res.headers.get("Access-Control-Allow-Origin"), "https://locdinwithfaith.com");
    assertEquals(res.headers.get("Vary"), "Origin");
    for (const [name, expected] of Object.entries(SECURITY_HEADERS)) {
      assertEquals(res.headers.get(name), expected, `Header ${name} mismatch for body ${rawBody}`);
    }
  }
});
