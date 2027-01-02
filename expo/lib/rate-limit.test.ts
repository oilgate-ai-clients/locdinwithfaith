import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  checkSlidingWindowRateLimit,
  extractClientIp,
  hashClientIp,
  rateLimitResponse,
  sha256Hex,
  SlidingWindowStore,
} from "../../supabase/functions/_shared/rate-limit";
import {
  handleBookingPaymentStatusRequest,
  type PaymentStatusAdminClient,
} from "../../supabase/functions/booking-payment-status/handler";
import { handleRequest, type SupabaseClientLike } from "../../supabase/functions/send-booking-notification/handler";
import {
  onRequestPost,
  POLISH_MESSAGE_RATE_LIMIT,
  resetPolishMessageRateLimitStore,
} from "../functions/api/polish-message";

const REPO_ROOT = resolve(import.meta.dir, "../..");

afterEach(() => {
  resetPolishMessageRateLimitStore();
});

describe("extractClientIp and SHA-256 IP hashing", () => {
  test("prefers cf-connecting-ip over x-forwarded-for", () => {
    const req = new Request("https://example.com/api", {
      headers: {
        "cf-connecting-ip": " 203.0.113.42 ",
        "x-forwarded-for": "198.51.100.1, 198.51.100.2",
      },
    });
    expect(extractClientIp(req)).toBe("203.0.113.42");
  });

  test("extracts the rightmost trusted hop from x-forwarded-for to prevent leftmost spoofing", () => {
    const req = new Request("https://example.com/api", {
      headers: {
        "x-forwarded-for": "198.51.100.1, 198.51.100.2, 203.0.113.99 ",
      },
    });
    expect(extractClientIp(req)).toBe("203.0.113.99");
  });

  test("falls back to unknown when no IP header is present", () => {
    const req = new Request("https://example.com/api");
    expect(extractClientIp(req)).toBe("unknown");
  });

  test("hashes client IP with SHA-256 so raw IP is never stored", async () => {
    const rawIp = "203.0.113.77";
    const req = new Request("https://example.com/api", {
      headers: { "cf-connecting-ip": rawIp },
    });
    const hashed = await hashClientIp(req);
    expect(hashed).toMatch(/^[0-9a-f]{64}$/);
    expect(hashed).toBe(await sha256Hex(rawIp));
    expect(hashed).not.toContain(rawIp);
  });
});

describe("sliding-window boundary enforcement (zero 2x boundary bursts)", () => {
  test("5 requests at 12:14:59 + 1 request at 12:15:01 rejects the 6th with HTTP 429 and Retry-After", async () => {
    const store = new SlidingWindowStore();
    const tBeforeBoundary = Date.parse("2026-12-29T12:14:59.000Z");
    const tAfterBoundary = Date.parse("2026-12-29T12:15:01.000Z");
    const tAfterExpiry = Date.parse("2026-12-29T12:29:59.000Z");

    const req = new Request("https://example.com/api", {
      headers: { "cf-connecting-ip": "203.0.113.55" },
    });

    for (let i = 0; i < 5; i += 1) {
      const check = await checkSlidingWindowRateLimit({
        req,
        scope: "send_booking_notification",
        maxRequests: 5,
        windowSeconds: 900,
        fallbackStore: store,
        nowMs: tBeforeBoundary,
      });
      expect(check.allowed).toBe(true);
      expect(check.remaining).toBe(4 - i);
    }

    // 2 seconds later across the 12:15:00 boundary: fixed buckets would allow a 2x burst,
    // but the sliding window MUST reject the 6th request with Retry-After: 898.
    const sixth = await checkSlidingWindowRateLimit({
      req,
      scope: "send_booking_notification",
      maxRequests: 5,
      windowSeconds: 900,
      fallbackStore: store,
      nowMs: tAfterBoundary,
    });
    expect(sixth.allowed).toBe(false);
    expect(sixth.remaining).toBe(0);
    expect(sixth.retryAfterSeconds).toBe(898);

    const res = rateLimitResponse({ "Access-Control-Allow-Origin": "*" }, sixth.retryAfterSeconds);
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("898");

    // Once the 15-minute sliding window expires at 12:29:59, the next request succeeds.
    const afterExpiry = await checkSlidingWindowRateLimit({
      req,
      scope: "send_booking_notification",
      maxRequests: 5,
      windowSeconds: 900,
      fallbackStore: store,
      nowMs: tAfterExpiry,
    });
    expect(afterExpiry.allowed).toBe(true);
  });

  test("calls consume_sliding_window_rate_limit RPC with hashed IP and fails closed on unexpected DB errors", async () => {
    const rpcCalls: Array<{ fn: string; params?: Record<string, unknown> }> = [];
    const rawIp = "198.51.100.88";
    const req = new Request("https://example.com/api", {
      headers: { "x-forwarded-for": `192.0.2.1, ${rawIp}` },
    });

    const allowedClient = {
      async rpc(fn: string, params?: Record<string, unknown>) {
        rpcCalls.push({ fn, params });
        return {
          data: [{ allowed: false, remaining: 0, retry_after_seconds: 42 }],
          error: null,
        };
      },
    };

    const limited = await checkSlidingWindowRateLimit({
      req,
      scope: "create_booking_checkout",
      maxRequests: 10,
      windowSeconds: 900,
      rpcClient: allowedClient,
    });
    expect(limited.allowed).toBe(false);
    expect(limited.retryAfterSeconds).toBe(42);
    expect(rpcCalls.length).toBe(1);
    expect(rpcCalls[0].fn).toBe("consume_sliding_window_rate_limit");
    expect(rpcCalls[0].params?.p_scope).toBe("create_booking_checkout");
    expect(rpcCalls[0].params?.p_max_requests).toBe(10);
    expect(rpcCalls[0].params?.p_window_seconds).toBe(900);
    expect(String(rpcCalls[0].params?.p_key_hash)).toBe(await sha256Hex(rawIp));
    expect(String(rpcCalls[0].params?.p_key_hash)).not.toContain(rawIp);

    // Unexpected DB error fails closed with 429 retry window.
    const failingClient = {
      async rpc() {
        return { data: null, error: { code: "08006", message: "connection failure" } };
      },
    };
    const failed = await checkSlidingWindowRateLimit({
      req,
      scope: "ogid_admin_session",
      maxRequests: 10,
      windowSeconds: 900,
      rpcClient: failingClient,
    });
    expect(failed.allowed).toBe(false);
    expect(failed.retryAfterSeconds).toBe(900);
  });

  test("falls back to local sliding window on missing RPC (PGRST202 / 42883) for site-first deploys", async () => {
    const store = new SlidingWindowStore();
    const req = new Request("https://example.com/api", {
      headers: { "cf-connecting-ip": "203.0.113.66" },
    });
    const unmigratedClient = {
      async rpc() {
        return {
          data: null,
          error: { code: "PGRST202", message: "Could not find the function public.consume_sliding_window_rate_limit" },
        };
      },
    };

    const r1 = await checkSlidingWindowRateLimit({
      req,
      scope: "polish_client_message",
      maxRequests: 1,
      windowSeconds: 60,
      rpcClient: unmigratedClient,
      fallbackStore: store,
      nowMs: 1_700_000_000_000,
    });
    expect(r1.allowed).toBe(true);

    const r2 = await checkSlidingWindowRateLimit({
      req,
      scope: "polish_client_message",
      maxRequests: 1,
      windowSeconds: 60,
      rpcClient: unmigratedClient,
      fallbackStore: store,
      nowMs: 1_700_000_010_000,
    });
    expect(r2.allowed).toBe(false);
    expect(r2.retryAfterSeconds).toBe(50);
  });
});

describe("endpoint HTTP 429 enforcement before upstream calls", () => {
  test("expo/functions/api/polish-message returns HTTP 429 with Retry-After and skips Workers AI on flood", async () => {
    let aiCalls = 0;
    const origFetch = globalThis.fetch;
    let adminRpcCalls = 0;

    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/rest/v1/rpc/is_studio_admin")) {
        adminRpcCalls += 1;
        return new Response("true", { status: 200, headers: { "Content-Type": "application/json" } });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    }) as typeof fetch;

    try {
      const env = {
        AI: {
          async run() {
            aiCalls += 1;
            return { response: "Polished message for {{client_name}}!" };
          },
        },
        SUPABASE_URL: "https://ibialnlmhcdinleajkud.supabase.co",
        SUPABASE_ANON_KEY: "anon-key",
      };

      const makeReq = () =>
        new Request("https://locdinwithfaith.oilgateai.com/api/polish-message", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer admin-jwt",
            "cf-connecting-ip": "203.0.113.120",
          },
          body: JSON.stringify({ message: "Hi {{client_name}}, see you soon!" }),
        });

      for (let i = 0; i < POLISH_MESSAGE_RATE_LIMIT.maxRequests; i += 1) {
        const res = await onRequestPost({ request: makeReq(), env });
        expect(res.status).toBe(200);
      }
      expect(aiCalls).toBe(POLISH_MESSAGE_RATE_LIMIT.maxRequests);
      expect(adminRpcCalls).toBe(POLISH_MESSAGE_RATE_LIMIT.maxRequests);

      // Next request exceeds sliding-window quota: MUST return 429 + Retry-After without calling Supabase or Workers AI.
      const limited = await onRequestPost({ request: makeReq(), env });
      expect(limited.status).toBe(429);
      const retryAfter = Number(limited.headers.get("Retry-After"));
      expect(Number.isFinite(retryAfter) && retryAfter >= 1).toBe(true);
      expect(aiCalls).toBe(POLISH_MESSAGE_RATE_LIMIT.maxRequests);
      expect(adminRpcCalls).toBe(POLISH_MESSAGE_RATE_LIMIT.maxRequests);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  test("expo/functions/api/polish-message uses consume_sliding_window_rate_limit RPC when service key is configured", async () => {
    let aiCalls = 0;
    let capturedBody: Record<string, unknown> | null = null;
    const origFetch = globalThis.fetch;

    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/rest/v1/rpc/consume_sliding_window_rate_limit")) {
        capturedBody = JSON.parse(String(init?.body ?? "{}"));
        return new Response(JSON.stringify([{ allowed: false, remaining: 0, retry_after_seconds: 898 }]), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    }) as typeof fetch;

    try {
      const res = await onRequestPost({
        request: new Request("https://locdinwithfaith.oilgateai.com/api/polish-message", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer admin-jwt",
            "x-forwarded-for": "198.51.100.1, 203.0.113.200",
          },
          body: JSON.stringify({ message: "Hi {{client_name}}" }),
        }),
        env: {
          AI: {
            async run() {
              aiCalls += 1;
              return { response: "Should not run" };
            },
          },
          SUPABASE_URL: "https://ibialnlmhcdinleajkud.supabase.co",
          SUPABASE_ANON_KEY: "anon-key",
          SUPABASE_SERVICE_ROLE_KEY: "service-role-key",
        },
      });

      expect(res.status).toBe(429);
      expect(res.headers.get("Retry-After")).toBe("898");
      expect(aiCalls).toBe(0);
      expect(capturedBody?.p_scope).toBe("cf_polish_message");
      expect(capturedBody?.p_key_hash).toBe(await sha256Hex("203.0.113.200"));
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  test("send-booking-notification rejects 6th request across 12:14:59 / 12:15:01 boundary with HTTP 429 and Retry-After", async () => {
    const store = new SlidingWindowStore();
    let currentNow = Date.parse("2026-12-29T12:14:59.000Z");
    let resendCalls = 0;
    const seenHashes: string[] = [];
    const guestAccessToken = "c".repeat(64);
    const guestAccessTokenHash = await sha256Hex(guestAccessToken);
    const guestAccessTokenExpiresAt = new Date(currentNow + 7 * 24 * 60 * 60 * 1000).toISOString();

    const client: SupabaseClientLike = {
      async rpc(fn: string, params?: Record<string, unknown>) {
        if (fn === "consume_sliding_window_rate_limit") {
          const scope = String(params?.p_scope ?? "");
          const keyHash = String(params?.p_key_hash ?? "");
          seenHashes.push(keyHash);
          const result = store.consume(
            scope,
            keyHash,
            Number(params?.p_max_requests ?? 5),
            Number(params?.p_window_seconds ?? 900),
            currentNow,
          );
          return {
            data: [{ allowed: result.allowed, remaining: result.remaining, retry_after_seconds: result.retryAfterSeconds }],
            error: null,
          };
        }
        return { data: null, error: { message: `Unknown rpc: ${fn}` } };
      },
      from(table: string) {
        if (table === "site_settings") {
          return {
            select: () => ({ in: async () => ({ data: [], error: null }) }),
          };
        }
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: {
                  id: "11111111-1111-4111-8111-111111111111",
                  user_id: null,
                  booking_access_token_hash: guestAccessTokenHash,
                  booking_access_token_expires_at: guestAccessTokenExpiresAt,
                  client_name: "Guest Client",
                  client_email: "guest@example.com",
                  client_phone: "(555) 555-0100",
                  service_name: "Retwist + Style",
                  appointment_label: "Tue, Dec 29 at 2:00 PM",
                  deposit_amount: 20,
                  estimated_total: 70,
                  status: "pending_deposit",
                  notes: "",
                  created_at: new Date(currentNow - 30_000).toISOString(),
                  received_notification_sent_at: null,
                  email_updates_opt_in: true,
                  sms_updates_opt_in: false,
                },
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
                      maybeSingle: async () => ({
                        data: { id: "11111111-1111-4111-8111-111111111111" },
                        error: null,
                      }),
                    }),
                  }),
                }),
              }),
            }),
          }),
        };
      },
    };

    const getEnv = (key: string) =>
      ({
        SUPABASE_URL: "https://example.supabase.co",
        SUPABASE_ANON_KEY: "anon-key",
        SUPABASE_SERVICE_ROLE_KEY: "service-key",
        RESEND_API_KEY: "re_test",
        ALLOW_UNVERIFIED_TURNSTILE: "true",
      })[key] ?? "";

    const fetchFn = (async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("api.resend.com")) {
        resendCalls += 1;
        return new Response(JSON.stringify({ id: "email_ok" }), { status: 200 });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    }) as typeof fetch;

    const makeReq = () =>
      new Request("https://example.supabase.co/functions/v1/send-booking-notification", {
        method: "POST",
        headers: { "Content-Type": "application/json", "cf-connecting-ip": "203.0.113.150" },
        body: JSON.stringify({
          bookingId: "11111111-1111-4111-8111-111111111111",
          type: "booking_received",
          bookingAccessToken: guestAccessToken,
        }),
      });

    for (let i = 0; i < 5; i += 1) {
      const res = await handleRequest(makeReq(), { createClient: () => client, getEnv, fetchFn, now: () => currentNow });
      expect(res.status).toBe(200);
    }
    expect(resendCalls).toBe(5);

    // 2 seconds later across the 12:15:00 boundary: must return HTTP 429 with Retry-After: 898 and skip Resend.
    currentNow = Date.parse("2026-12-29T12:15:01.000Z");
    const sixthRes = await handleRequest(makeReq(), { createClient: () => client, getEnv, fetchFn, now: () => currentNow });
    expect(sixthRes.status).toBe(429);
    expect(sixthRes.headers.get("Retry-After")).toBe("898");
    expect(resendCalls).toBe(5);
    expect(seenHashes.every((h) => /^[0-9a-f]{64}$/.test(h) && !h.includes("203.0.113.150"))).toBe(true);
  });

  test("booking-payment-status returns HTTP 429 with Retry-After before booking lookup and keeps PaymentStatusAdminClient compatible without rpc", async () => {
    let bookingQueries = 0;
    const rpcClient: PaymentStatusAdminClient = {
      auth: {
        async getUser() {
          return { data: { user: null }, error: null };
        },
      },
      from() {
        bookingQueries += 1;
        return {
          select() {
            return {
              eq() {
                return {
                  async maybeSingle() {
                    return { data: null, error: null };
                  },
                };
              },
            };
          },
        };
      },
      async rpc(fn: string, params?: Record<string, unknown>) {
        expect(fn).toBe("consume_sliding_window_rate_limit");
        expect(params?.p_scope).toBe("booking_payment_status");
        return {
          data: [{ allowed: false, remaining: 0, retry_after_seconds: 120 }],
          error: null,
        };
      },
    };

    const limitedRes = await handleBookingPaymentStatusRequest(
      new Request("https://example.supabase.co/functions/v1/booking-payment-status", {
        method: "POST",
        headers: { "Content-Type": "application/json", "cf-connecting-ip": "203.0.113.210" },
        body: JSON.stringify({ bookingId: "11111111-1111-4111-8111-111111111111" }),
      }),
      {
        createClient: () => rpcClient,
        getEnv: (k: string) =>
          ({ SUPABASE_URL: "https://example.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "service-key" })[k],
      },
    );
    expect(limitedRes.status).toBe(429);
    expect(limitedRes.headers.get("Retry-After")).toBe("120");
    expect(bookingQueries).toBe(0);

    // Legacy test stubs omitting `rpc` still conform to PaymentStatusAdminClient and fall back cleanly.
    const legacyClientWithoutRpc: PaymentStatusAdminClient = {
      auth: {
        async getUser() {
          return { data: { user: null }, error: null };
        },
      },
      from() {
        bookingQueries += 1;
        return {
          select() {
            return {
              eq() {
                return {
                  async maybeSingle() {
                    return { data: null, error: null };
                  },
                };
              },
            };
          },
        };
      },
    };
    const fallbackStore = new SlidingWindowStore();
    const okRes = await handleBookingPaymentStatusRequest(
      new Request("https://example.supabase.co/functions/v1/booking-payment-status", {
        method: "POST",
        headers: { "Content-Type": "application/json", "cf-connecting-ip": "203.0.113.211" },
        body: JSON.stringify({ bookingId: "11111111-1111-4111-8111-111111111111" }),
      }),
      {
        createClient: () => legacyClientWithoutRpc,
        getEnv: (k: string) =>
          ({ SUPABASE_URL: "https://example.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "service-key" })[k],
        rateLimitStore: fallbackStore,
      },
    );
    expect(okRes.status).toBe(404);
    expect(bookingQueries).toBe(1);
  });

  test("all active Supabase Edge Functions enforce sliding-window rate limits before upstream calls and preserve direct npm:@supabase/supabase-js@2.120.1 imports", () => {
    const checks: Array<{ path: string; entryPath?: string; upstreamNeedle: string }> = [
      {
        path: "supabase/functions/ogid-admin-session/index.ts",
        upstreamNeedle: "handleOgIdAdminSessionExchange(",
      },
      {
        path: "supabase/functions/create-booking-checkout/index.ts",
        upstreamNeedle: "https://api.stripe.com/v1/checkout/sessions",
      },
      {
        path: "supabase/functions/create-booking-upload-url/handler.ts",
        entryPath: "supabase/functions/create-booking-upload-url/index.ts",
        upstreamNeedle: "handleCreateBookingUploadUrl(",
      },
      {
        path: "supabase/functions/booking-payment-status/handler.ts",
        entryPath: "supabase/functions/booking-payment-status/index.ts",
        upstreamNeedle: '.from("bookings")',
      },
      {
        path: "supabase/functions/send-booking-notification/handler.ts",
        entryPath: "supabase/functions/send-booking-notification/index.ts",
        upstreamNeedle: "https://api.resend.com/emails",
      },
    ];

    for (const item of checks) {
      const src = readFileSync(resolve(REPO_ROOT, item.path), "utf8");
      const entrySrc = readFileSync(resolve(REPO_ROOT, item.entryPath ?? item.path), "utf8");
      expect(entrySrc).toContain('import { createClient } from "npm:@supabase/supabase-js@2.120.1";');
      expect(entrySrc).not.toContain("esm.sh");

      const rateIdx = src.indexOf("checkSlidingWindowRateLimit(");
      const responseIdx = src.indexOf("rateLimitResponse(");
      const upstreamIdx = src.indexOf(item.upstreamNeedle);
      expect(rateIdx).toBeGreaterThan(-1);
      expect(responseIdx).toBeGreaterThan(rateIdx);
      expect(upstreamIdx).toBeGreaterThan(responseIdx);
    }

    // Retired polish-client-message endpoint returns HTTP 410 Gone instead of rate-limit wiring.
    const retiredSrc = readFileSync(resolve(REPO_ROOT, "supabase/functions/polish-client-message/index.ts"), "utf8");
    expect(retiredSrc).toContain("410");
    expect(retiredSrc).not.toContain("checkSlidingWindowRateLimit(");
    expect(retiredSrc).not.toContain("chat/completions");
  });
});

describe("sliding-window SQL migration and rollback static validation", () => {
  const migrationPath = resolve(REPO_ROOT, "supabase/migrations/20261229165000_sliding_window_rate_limits.sql");
  const rollbackPath = resolve(REPO_ROOT, "supabase/rollbacks/20261229165001_undo_sliding_window_rate_limits.sql");
  const rollbackWrongDir = resolve(REPO_ROOT, "supabase/migrations/20261229165001_undo_sliding_window_rate_limits.sql");
  const prevNotifMigrationPath = resolve(REPO_ROOT, "supabase/migrations/20261227190200_harden_booking_notifications.sql");

  test("forward migration has 14-digit timestamp, atomic sliding-window RPC, cleanup, and service_role-only grants", () => {
    expect(existsSync(migrationPath)).toBe(true);
    expect(existsSync(rollbackWrongDir)).toBe(false);

    const sql = readFileSync(migrationPath, "utf8").toLowerCase();
    expect(sql).toContain("create table if not exists public.rate_limit_events");
    expect(sql).toContain("alter table public.rate_limit_events enable row level security;");
    expect(sql).toContain("revoke all on table public.rate_limit_events from public, anon, authenticated;");
    expect(sql).toContain("create or replace function public.consume_sliding_window_rate_limit(");
    expect(sql).toContain("pg_advisory_xact_lock(hashtext(p_scope), hashtext(p_key_hash))");
    expect(sql).toContain("make_interval(secs => v_window_seconds)");
    expect(sql).toContain("delete from public.rate_limit_events");
    expect(sql).toContain("revoke all on function public.consume_sliding_window_rate_limit(text, text, integer, integer) from public, anon, authenticated;");
    expect(sql).toContain("grant execute on function public.consume_sliding_window_rate_limit(text, text, integer, integer) to service_role;");
    expect(sql).toContain("create or replace function public.consume_notification_rate_limit(");
    expect(sql).toContain("from public.consume_sliding_window_rate_limit(");
    expect(sql).toContain("revoke all on function public.consume_notification_rate_limit(text, integer, integer) from public, anon, authenticated;");
    expect(sql).toContain("grant execute on function public.consume_notification_rate_limit(text, integer, integer) to service_role;");
  });

  test("rollback script lives in supabase/rollbacks/ and restores exact main consume_notification_rate_limit definition", () => {
    expect(existsSync(rollbackPath)).toBe(true);

    const rollbackSql = readFileSync(rollbackPath, "utf8");
    const prevSql = readFileSync(prevNotifMigrationPath, "utf8");

    const origFnMatch = prevSql.match(/create or replace function public\.consume_notification_rate_limit[\s\S]*?grant execute on function public\.consume_notification_rate_limit\(text, integer, integer\) to service_role;/i);
    expect(origFnMatch).not.toBeNull();
    expect(rollbackSql).toContain(origFnMatch![0]);
    expect(rollbackSql.toLowerCase()).toContain("drop function if exists public.consume_sliding_window_rate_limit(text, text, integer, integer);");
    expect(rollbackSql.toLowerCase()).toContain("drop table if exists public.rate_limit_events;");
  });
});
