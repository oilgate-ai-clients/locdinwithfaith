// Unit tests for supabase/functions/_shared/security-headers.ts and edge function wiring.
// Compatible with both `deno test` (via Deno.test) and `bun test`.

import {
  DEFAULT_ALLOWED_ORIGINS,
  SECURITY_HEADERS,
  buildEdgeHeaders,
  handleCorsPreflight,
  jsonResponse,
  matchAllowedOrigin,
  resolveAllowedOrigins,
} from "./security-headers.ts";
import {
  handleBookingPaymentStatusRequest,
  type PaymentStatusAdminClient,
} from "../booking-payment-status/handler.ts";
import {
  handleStripeWebhookRequest,
  type WebhookAdminClient,
} from "../stripe-checkout-webhook/handler.ts";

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

function makeEnv(map: Record<string, string> = {}): (key: string) => string {
  return (key: string) => map[key] ?? "";
}

function assertAllSecurityHeaders(headers: Headers, context: string): void {
  for (const [name, expected] of Object.entries(SECURITY_HEADERS)) {
    assertEquals(headers.get(name), expected, `${context}: header ${name}`);
  }
  assertEquals(headers.get("Vary"), "Origin", `${context}: header Vary`);
}

registerTest("1. Default allowlist includes production and GitHub Pages origins and echoes exact origin", () => {
  const env = makeEnv();
  for (const origin of [
    "https://locdinwithfaith.com",
    "https://www.locdinwithfaith.com",
    "https://locdinwithfaith.oilgateai.com",
    "https://oilgate-ai-clients.github.io",
  ]) {
    assert(DEFAULT_ALLOWED_ORIGINS.includes(origin), `default list should contain ${origin}`);
    const req = new Request("https://example.supabase.co/functions/v1/test", {
      method: "POST",
      headers: { Origin: origin },
    });
    const res = jsonResponse(req, { ok: true }, 200, { getEnv: env });
    assertEquals(res.status, 200);
    assertEquals(res.headers.get("Access-Control-Allow-Origin"), origin, `should echo ${origin}`);
    assertAllSecurityHeaders(res.headers, `POST ${origin}`);
  }
});

registerTest("2. Untrusted origin https://evil.example receives no ACAO header on JSON and 403 on OPTIONS", async () => {
  const env = makeEnv();
  const postReq = new Request("https://example.supabase.co/functions/v1/test", {
    method: "POST",
    headers: { Origin: "https://evil.example" },
  });
  const postRes = jsonResponse(postReq, { ok: true }, 200, { getEnv: env });
  assertEquals(postRes.headers.get("Access-Control-Allow-Origin"), null, "must omit ACAO for evil.example");
  assert(postRes.headers.get("Access-Control-Allow-Origin") !== "*", "must never emit wildcard ACAO");
  assertAllSecurityHeaders(postRes.headers, "POST evil.example");

  const optReq = new Request("https://example.supabase.co/functions/v1/test", {
    method: "OPTIONS",
    headers: { Origin: "https://evil.example" },
  });
  const optRes = handleCorsPreflight(optReq, { getEnv: env });
  assertEquals(optRes.status, 403, "untrusted preflight must return HTTP 403");
  assertEquals(optRes.headers.get("Access-Control-Allow-Origin"), null, "untrusted preflight must omit ACAO");
  assertAllSecurityHeaders(optRes.headers, "OPTIONS evil.example");
});

registerTest("3. Allowed origin OPTIONS preflight returns 204 with echoed origin and 6/6 security headers", () => {
  const env = makeEnv();
  const optReq = new Request("https://example.supabase.co/functions/v1/test", {
    method: "OPTIONS",
    headers: { Origin: "https://locdinwithfaith.com" },
  });
  const optRes = handleCorsPreflight(optReq, { getEnv: env });
  assertEquals(optRes.status, 204);
  assertEquals(optRes.headers.get("Access-Control-Allow-Origin"), "https://locdinwithfaith.com");
  assertAllSecurityHeaders(optRes.headers, "OPTIONS locdinwithfaith.com");
});

registerTest("4. Requests with no Origin header (server-to-server / native mobile) succeed with 6/6 security headers and no ACAO", () => {
  const env = makeEnv();
  const postReq = new Request("https://example.supabase.co/functions/v1/test", { method: "POST" });
  const postRes = jsonResponse(postReq, { ok: true }, 200, { getEnv: env });
  assertEquals(postRes.status, 200);
  assertEquals(postRes.headers.get("Access-Control-Allow-Origin"), null);
  assertAllSecurityHeaders(postRes.headers, "POST no-origin");

  const optReq = new Request("https://example.supabase.co/functions/v1/test", { method: "OPTIONS" });
  const optRes = handleCorsPreflight(optReq, { getEnv: env });
  assertEquals(optRes.status, 204);
  assertEquals(optRes.headers.get("Access-Control-Allow-Origin"), null);
  assertAllSecurityHeaders(optRes.headers, "OPTIONS no-origin");
});

registerTest("5. Localhost origins are blocked by default and allowed only when ALLOW_LOCALHOST_CORS=true", () => {
  assertEquals(matchAllowedOrigin("http://localhost:8081", makeEnv()), null);
  assertEquals(matchAllowedOrigin("http://127.0.0.1:3000", makeEnv({ ALLOW_LOCALHOST_CORS: "false" })), null);

  const devEnv = makeEnv({ ALLOW_LOCALHOST_CORS: "true" });
  assertEquals(matchAllowedOrigin("http://localhost:8081", devEnv), "http://localhost:8081");
  assertEquals(matchAllowedOrigin("http://127.0.0.1:3000", devEnv), "http://127.0.0.1:3000");
  assertEquals(matchAllowedOrigin("https://evil.example", devEnv), null);
});

registerTest("6. ALLOWED_ORIGINS overrides defaults and ignores wildcard * or malformed entries", () => {
  const env = makeEnv({
    ALLOWED_ORIGINS: " *, null, not-a-url, https://staging.locdinwithfaith.com/path ",
  });
  const allowed = resolveAllowedOrigins(env);
  assertEquals(allowed.size, 1);
  assert(allowed.has("https://staging.locdinwithfaith.com"), "should include normalized staging origin");

  const headers = buildEdgeHeaders(
    new Request("https://example.supabase.co/functions/v1/test", {
      headers: { Origin: "https://staging.locdinwithfaith.com" },
    }),
    { getEnv: env },
  );
  assertEquals(headers["Access-Control-Allow-Origin"], "https://staging.locdinwithfaith.com");
  assertEquals(matchAllowedOrigin("https://locdinwithfaith.com", env), null);
});

registerTest("7. booking-payment-status handler enforces strict origin CORS and 6/6 security headers", async () => {
  const noopClient: PaymentStatusAdminClient = {
    auth: {
      async getUser() {
        return { data: { user: null }, error: { message: "Invalid JWT" } };
      },
    },
    from() {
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

  const deps = {
    createClient: () => noopClient,
    getEnv: (key: string) =>
      ({
        SUPABASE_URL: "https://example.supabase.co",
        SUPABASE_SERVICE_ROLE_KEY: "synthetic-key",
      })[key],
  };

  const allowedOpt = await handleBookingPaymentStatusRequest(
    new Request("https://example.supabase.co/functions/v1/booking-payment-status", {
      method: "OPTIONS",
      headers: { Origin: "https://locdinwithfaith.com" },
    }),
    deps,
  );
  assertEquals(allowedOpt.status, 204);
  assertEquals(allowedOpt.headers.get("Access-Control-Allow-Origin"), "https://locdinwithfaith.com");
  assertAllSecurityHeaders(allowedOpt.headers, "booking-payment-status OPTIONS allowed");

  const evilOpt = await handleBookingPaymentStatusRequest(
    new Request("https://example.supabase.co/functions/v1/booking-payment-status", {
      method: "OPTIONS",
      headers: { Origin: "https://evil.example" },
    }),
    deps,
  );
  assertEquals(evilOpt.status, 403);
  assertEquals(evilOpt.headers.get("Access-Control-Allow-Origin"), null);
  assertAllSecurityHeaders(evilOpt.headers, "booking-payment-status OPTIONS evil");

  const allowedPost = await handleBookingPaymentStatusRequest(
    new Request("https://example.supabase.co/functions/v1/booking-payment-status", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "https://locdinwithfaith.com" },
      body: JSON.stringify({ bookingId: "not-a-uuid" }),
    }),
    deps,
  );
  assertEquals(allowedPost.status, 400);
  assertEquals(allowedPost.headers.get("Access-Control-Allow-Origin"), "https://locdinwithfaith.com");
  assertAllSecurityHeaders(allowedPost.headers, "booking-payment-status POST allowed");

  const noOriginPost = await handleBookingPaymentStatusRequest(
    new Request("https://example.supabase.co/functions/v1/booking-payment-status", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bookingId: "not-a-uuid" }),
    }),
    deps,
  );
  assertEquals(noOriginPost.status, 400);
  assertEquals(noOriginPost.headers.get("Access-Control-Allow-Origin"), null);
  assertAllSecurityHeaders(noOriginPost.headers, "booking-payment-status POST no-origin");
});

registerTest("8. stripe-checkout-webhook handler emits 6/6 security headers + Cache-Control: no-store without CORS", async () => {
  const noopClient: WebhookAdminClient = {
    from() {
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
            async in() {
              return { data: [], error: null };
            },
          };
        },
      };
    },
    async rpc() {
      return { data: null, error: null };
    },
  };

  const deps = {
    createClient: () => noopClient,
    getEnv: (key: string) =>
      ({
        STRIPE_WEBHOOK_SECRET: "whsec_test_synthetic_fixture_only",
        SUPABASE_URL: "https://example.supabase.co",
        SUPABASE_SERVICE_ROLE_KEY: "synthetic-key",
      })[key],
  };

  const postRes = await handleStripeWebhookRequest(
    new Request("https://example.supabase.co/functions/v1/stripe-checkout-webhook", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "https://locdinwithfaith.com" },
      body: "{}",
    }),
    deps,
  );
  assertEquals(postRes.status, 400);
  assertEquals(postRes.headers.get("Access-Control-Allow-Origin"), null);
  for (const [name, expected] of Object.entries(SECURITY_HEADERS)) {
    assertEquals(postRes.headers.get(name), expected, `stripe-checkout-webhook POST: header ${name}`);
  }

  const getRes = await handleStripeWebhookRequest(
    new Request("https://example.supabase.co/functions/v1/stripe-checkout-webhook", {
      method: "GET",
      headers: { Origin: "https://evil.example" },
    }),
    deps,
  );
  assertEquals(getRes.status, 405);
  assertEquals(getRes.headers.get("Access-Control-Allow-Origin"), null);
  for (const [name, expected] of Object.entries(SECURITY_HEADERS)) {
    assertEquals(getRes.headers.get(name), expected, `stripe-checkout-webhook GET: header ${name}`);
  }
});
