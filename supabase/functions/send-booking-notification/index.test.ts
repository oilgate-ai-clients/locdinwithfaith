// Integration tests for send-booking-notification Edge Function.
// Compatible with both `deno test` (via Deno.test) and `bun test`.

import { handleRequest, type SupabaseClientLike } from "./handler.ts";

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
  client_name: string;
  client_email: string;
  client_phone: string;
  service_name: string;
  appointment_label: string;
  deposit_amount: number;
  estimated_total: number;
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
  rateLimitMax?: number;
  onClaimAttempt?: () => void;
}

function createStubSupabase(config: StubConfig): {
  createClient: () => SupabaseClientLike;
  rateLimitCounts: Map<string, number>;
} {
  const rateLimitCounts = new Map<string, number>();
  const settings = config.settings ?? {};
  const isAdmin = config.isAdmin ?? false;
  const maxReqs = config.rateLimitMax ?? 5;

  const client: SupabaseClientLike = {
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
          select() {
            const filters: Array<(row: BookingRecord) => boolean> = [];
            const builder = {
              eq(col: keyof BookingRecord, val: unknown) {
                filters.push((r) => r[col] === val);
                return builder;
              },
              async maybeSingle() {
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

function baseEnv(overrides: Record<string, string> = {}): (key: string) => string {
  const map: Record<string, string> = {
    SUPABASE_URL: "https://example.supabase.co",
    SUPABASE_ANON_KEY: "anon-key",
    SUPABASE_SERVICE_ROLE_KEY: "service-role-key",
    RESEND_API_KEY: "re_test_123",
    TWILIO_ACCOUNT_SID: "AC123",
    TWILIO_AUTH_TOKEN: "auth_123",
    TWILIO_FROM_NUMBER: "+14805550100",
    ...overrides,
  };
  return (key: string) => map[key] ?? "";
}

function makeBooking(overrides: Partial<BookingRecord> = {}): BookingRecord {
  return {
    id: BOOKING_ID,
    client_name: "Maya",
    client_email: "maya@example.test",
    client_phone: "(480) 806-7675",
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
      body: JSON.stringify({ bookingId: BOOKING_ID, type: "booking_received" }),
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

registerTest("3. Guest SMS disabled: valid booking_received with sms_updates_opt_in=true and US phone skips Twilio with skipped_unverified_guest", async () => {
  const booking = makeBooking({
    client_phone: "(480) 806-7675",
    sms_updates_opt_in: true,
    email_updates_opt_in: true,
  });
  const stub = createStubSupabase({
    bookings: [booking],
    settings: { sms_notifications_live: "true" },
  });

  let twilioCalls = 0;
  let resendCalls = 0;
  const fetchFn: typeof fetch = async (input) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes("api.resend.com")) {
      resendCalls += 1;
      return new Response(JSON.stringify({ id: "email_1" }), { status: 200 });
    }
    if (url.includes("api.twilio.com")) {
      twilioCalls += 1;
      return new Response("{}", { status: 201 });
    }
    throw new Error(`Unexpected fetch to ${url}`);
  };

  const req = new Request("https://example.supabase.co/functions/v1/send-booking-notification", {
    method: "POST",
    headers: { "Content-Type": "application/json", "cf-connecting-ip": "203.0.113.11" },
    body: JSON.stringify({ bookingId: BOOKING_ID, type: "booking_received" }),
  });

  const res = await handleRequest(req, { createClient: stub.createClient, getEnv: baseEnv(), fetchFn, now: () => BASE_NOW });
  assertEquals(res.status, 200);
  const body = (await res.json()) as { email: string; sms: string };
  assertEquals(body.email, "sent");
  assertEquals(body.sms, "skipped_unverified_guest");
  assertEquals(resendCalls, 1);
  assertEquals(twilioCalls, 0, "Twilio must never be invoked on unauthenticated booking_received");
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
    body: JSON.stringify({ bookingId: BOOKING_ID, type: "booking_received" }),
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
    body: JSON.stringify({ bookingId: BOOKING_ID, type: "booking_received", turnstileToken: "valid-token" }),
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
    body: JSON.stringify({ bookingId: BOOKING_ID, type: "booking_received", turnstileToken: "valid-token" }),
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
    client_phone: "(480) 806-7675",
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

  // Admin JWT with valid NANP phone and sms_notifications_live="true" -> sends email (escaped) + SMS (+14808067675)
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
  assertEquals(twilioTo, "+14808067675");
  assert(!capturedHtml.includes("<script>"), "HTML must escape script tags");
  assert(capturedHtml.includes("&lt;script&gt;alert(1)&lt;/script&gt;"), "HTML should contain escaped client_name");
});
