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
    TWILIO_FROM_NUMBER: "+15555550199",
    ...overrides,
  };
  return (key: string) => map[key] ?? "";
}

function makeBooking(overrides: Partial<BookingRecord> = {}): BookingRecord {
  return {
    id: BOOKING_ID,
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
    body: JSON.stringify({ bookingId: BOOKING_ID, type: "booking_received" }),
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
      body: JSON.stringify({ bookingId: emptySettingBooking.id, type: "booking_received" }),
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
      body: JSON.stringify({ bookingId: intlBooking.id, type: "booking_received" }),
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
        body: JSON.stringify({ bookingId: unliveBooking.id, type: "booking_received" }),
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
      body: JSON.stringify({ bookingId: BOOKING_ID, type }),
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
      body: JSON.stringify({ bookingId: BOOKING_ID, type: "booking_received" }),
    });
    const res = await handleRequest(req, { createClient: stub.createClient, getEnv: baseEnv(), fetchFn, now: () => BASE_NOW });
    assertEquals(res.status, 200);
    assert(capturedHtml.includes(scenario.expectedLine), `Expected ${scenario.expectedLine} in HTML, got: ${capturedHtml}`);
  }
});

registerTest("11. Sliding-window rate limit returns HTTP 429 with Retry-After across 12:14:59 / 12:15:01 boundary", async () => {
  const eventsByKey = new Map<string, number[]>();
  let currentNow = Date.parse("2026-12-29T12:14:59.000Z");
  let resendCalls = 0;

  const client: SupabaseClientLike = {
    async rpc(fn: string, params?: Record<string, unknown>) {
      if (fn === "consume_sliding_window_rate_limit") {
        const key = `${String(params?.p_scope ?? "")}:${String(params?.p_key_hash ?? "")}`;
        const maxReqs = Number(params?.p_max_requests ?? 5);
        const windowMs = Number(params?.p_window_seconds ?? 900) * 1000;
        const cutoff = currentNow - windowMs;
        const active = (eventsByKey.get(key) ?? []).filter((ts) => ts > cutoff);
        if (active.length >= maxReqs) {
          eventsByKey.set(key, active);
          const retry = Math.max(1, Math.ceil((active[0] + windowMs - currentNow) / 1000));
          return { data: [{ allowed: false, remaining: 0, retry_after_seconds: retry }], error: null };
        }
        active.push(currentNow);
        eventsByKey.set(key, active);
        return { data: [{ allowed: true, remaining: maxReqs - active.length, retry_after_seconds: 0 }], error: null };
      }
      return { data: null, error: { message: `Unknown rpc: ${fn}` } };
    },
    from(table: string) {
      if (table === "site_settings") {
        return { select: () => ({ in: async () => ({ data: [], error: null }) }) };
      }
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data: makeBooking({ created_at: new Date(currentNow - 30_000).toISOString() }),
              error: null,
            }),
          }),
        }),
        update: () => ({
          eq: () => ({
            eq: () => ({
              is: () => ({
                gte: () => ({
                  select: () => ({
                    maybeSingle: async () => ({ data: { id: BOOKING_ID }, error: null }),
                  }),
                }),
              }),
            }),
          }),
        }),
      };
    },
  };

  const fetchFn: typeof fetch = async (input) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes("api.resend.com")) {
      resendCalls += 1;
      return new Response(JSON.stringify({ id: "email_sw" }), { status: 200 });
    }
    throw new Error(`Unexpected fetch to ${url}`);
  };

  const makeReq = () =>
    new Request("https://example.supabase.co/functions/v1/send-booking-notification", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-forwarded-for": "198.51.100.1, 203.0.113.88" },
      body: JSON.stringify({ bookingId: BOOKING_ID, type: "booking_received" }),
    });

  for (let i = 0; i < 5; i += 1) {
    const res = await handleRequest(makeReq(), { createClient: () => client, getEnv: baseEnv(), fetchFn, now: () => currentNow });
    assertEquals(res.status, 200, `request ${i + 1} at 12:14:59 should succeed`);
  }
  assertEquals(resendCalls, 5, "Resend should be called 5 times");

  currentNow = Date.parse("2026-12-29T12:15:01.000Z");
  const sixth = await handleRequest(makeReq(), { createClient: () => client, getEnv: baseEnv(), fetchFn, now: () => currentNow });
  assertEquals(sixth.status, 429, "6th request at 12:15:01 must return 429");
  assertEquals(sixth.headers.get("Retry-After"), "898", "Retry-After should reflect remaining sliding window");
  assertEquals(resendCalls, 5, "Resend must not be called when rate limited");
});
