// Unit tests for Stripe checkout error log redaction in create-booking-checkout.
// Compatible with both `deno test` (via Deno.test) and `bun test`.
// Uses synthetic fixtures only — no real PII, no network, no Stripe calls.

import { evaluateCheckout } from "../_shared/checkout-guard.ts";
import {
  buildStripeExceptionLog,
  buildStripeFailureLog,
  MAX_LOG_MESSAGE_LENGTH,
  redactLogText,
  summarizeErrorForLog,
} from "../_shared/log-redact.ts";
import { SECURITY_HEADERS } from "../_shared/security-headers.ts";
import { SERVER_MENU } from "../_shared/server-menu.ts";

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

async function readTextFile(url: URL): Promise<string> {
  const deno = (globalThis as { Deno?: { readTextFile?: (path: URL) => Promise<string> } }).Deno;
  if (deno?.readTextFile) return await deno.readTextFile(url);
  // deno-lint-ignore no-explicit-any
  const bun = (globalThis as any).Bun as { file?: (path: URL) => { text: () => Promise<string> } } | undefined;
  if (bun?.file) return await bun.file(url).text();
  throw new Error("Unsupported runtime: cannot read file");
}

const SYNTHETIC_SK = "sk_test_51SyntheticKeyValue987654321";
const SYNTHETIC_SK_MASKED = "sk_live_51Synth****9999";
const SYNTHETIC_RK = "rk_live_51RestrictedSyntheticKey1234";
const SYNTHETIC_WHSEC = "whsec_SyntheticWebhookSecret987654";
const SYNTHETIC_JWT = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIwMDAwMDAwMC0wMDAwLTAwMDAtMDAwMC0wMDAwMDAwMDAwMDEifQ.syntheticSignatureValue12345";
const SYNTHETIC_EMAIL = "client@example.com";
const SYNTHETIC_PHONE_FMT = "(555) 555-0100";
const SYNTHETIC_PHONE_E164 = "+15555550100";
const SYNTHETIC_UUID = "00000000-0000-0000-0000-000000000001";

registerTest("redactLogText masks Stripe keys (sk_, rk_, whsec_), Bearer tokens, JWTs, emails, and phones", () => {
  const raw = [
    `Invalid API Key provided: ${SYNTHETIC_SK}`,
    `partial=${SYNTHETIC_SK_MASKED}`,
    `restricted=${SYNTHETIC_RK}`,
    `webhook=${SYNTHETIC_WHSEC}`,
    `Authorization: Bearer ${SYNTHETIC_JWT}`,
    `standalone=${SYNTHETIC_JWT}`,
    `customer_email=${SYNTHETIC_EMAIL}`,
    `phone=${SYNTHETIC_PHONE_FMT}`,
    `e164=${SYNTHETIC_PHONE_E164}`,
  ].join(" ");

  const scrubbed = redactLogText(raw, 1000);

  for (const sensitive of [
    SYNTHETIC_SK,
    SYNTHETIC_SK_MASKED,
    SYNTHETIC_RK,
    SYNTHETIC_WHSEC,
    SYNTHETIC_JWT,
    SYNTHETIC_EMAIL,
    SYNTHETIC_PHONE_FMT,
    SYNTHETIC_PHONE_E164,
  ]) {
    assert(!scrubbed.includes(sensitive), `Expected sensitive value to be redacted: ${sensitive}`);
  }

  assert(scrubbed.includes("[REDACTED_STRIPE_KEY]"), "Expected Stripe key redaction marker");
  assert(scrubbed.includes("Bearer [REDACTED_TOKEN]"), "Expected Bearer token redaction marker");
  assert(scrubbed.includes("[REDACTED_JWT]"), "Expected JWT redaction marker");
  assert(scrubbed.includes("[REDACTED_EMAIL]"), "Expected email redaction marker");
  assert(scrubbed.includes("[REDACTED_PHONE]"), "Expected phone redaction marker");
});

registerTest("redactLogText preserves non-PII diagnostic fields like UUIDs, status codes, and bounds output length", () => {
  const diagnostic = `Checkout failed with status 402 for booking ${SYNTHETIC_UUID} on 2026-12-29`;
  assertEquals(redactLogText(diagnostic), diagnostic);

  const huge = `prefix ${SYNTHETIC_SK} ${"x".repeat(600)}`;
  const bounded = redactLogText(huge);
  assert(bounded.length <= MAX_LOG_MESSAGE_LENGTH, `Expected length <= ${MAX_LOG_MESSAGE_LENGTH}, got ${bounded.length}`);
  assert(!bounded.includes(SYNTHETIC_SK), "Expected Stripe key to be redacted before truncation");
  assert(bounded.endsWith("..."), "Expected truncated message to end with ellipsis");
});

registerTest("buildStripeFailureLog returns structured status/type/code and redacts secrets and PII in error bodies", () => {
  const entry = buildStripeFailureLog({
    status: 400,
    error: {
      type: "invalid_request_error",
      code: "email_invalid",
      message: `Invalid customer_email ${SYNTHETIC_EMAIL} for key ${SYNTHETIC_SK} (phone ${SYNTHETIC_PHONE_FMT})`,
    },
  });

  assertEquals(entry.status, 400);
  assertEquals(entry.type, "invalid_request_error");
  assertEquals(entry.code, "email_invalid");
  assert(!entry.message.includes(SYNTHETIC_EMAIL), "Email must not leak in Stripe failure log");
  assert(!entry.message.includes(SYNTHETIC_SK), "Stripe key must not leak in Stripe failure log");
  assert(!entry.message.includes(SYNTHETIC_PHONE_FMT), "Phone must not leak in Stripe failure log");
  assert(entry.message.includes("[REDACTED_EMAIL]"), "Expected redacted email placeholder");
  assert(entry.message.includes("[REDACTED_STRIPE_KEY]"), "Expected redacted Stripe key placeholder");
  assert(entry.message.includes("[REDACTED_PHONE]"), "Expected redacted phone placeholder");

  const fallback = buildStripeFailureLog({ status: 502, error: null });
  assertEquals(fallback.status, 502);
  assertEquals(fallback.type, null);
  assertEquals(fallback.code, null);
  assertEquals(fallback.message, "Stripe did not return a checkout session URL");
});

registerTest("buildStripeExceptionLog and summarizeErrorForLog scrub Error instances and safely handle non-Error thrown values", () => {
  const err = new TypeError(`Fetch failed with Bearer ${SYNTHETIC_JWT} for ${SYNTHETIC_EMAIL}`);
  const summary = buildStripeExceptionLog(err);
  assertEquals(summary.name, "TypeError");
  assert(!summary.message.includes(SYNTHETIC_JWT), "Bearer token must not leak from Error");
  assert(!summary.message.includes(SYNTHETIC_EMAIL), "Email must not leak from Error");
  assert(summary.message.includes("Bearer [REDACTED_TOKEN]"), "Expected Bearer token placeholder");
  assert(summary.message.includes("[REDACTED_EMAIL]"), "Expected email placeholder");

  // Thrown string
  const fromString = summarizeErrorForLog(`Upstream rejected ${SYNTHETIC_RK}`);
  assertEquals(fromString.name, "UnknownError");
  assert(!fromString.message.includes(SYNTHETIC_RK), "Restricted key must not leak from thrown string");

  // Plain object with sensitive properties but no message (e.g. raw request/response object)
  const rawPayload = { headers: { Authorization: `Bearer ${SYNTHETIC_SK}` }, customer_email: SYNTHETIC_EMAIL };
  const fromPlain = summarizeErrorForLog(rawPayload);
  assertEquals(fromPlain.name, "UnknownError");
  assertEquals(fromPlain.message, "[non-error object]");
  assert(!JSON.stringify(fromPlain).includes(SYNTHETIC_SK), "Raw object fields must not leak");
  assert(!JSON.stringify(fromPlain).includes(SYNTHETIC_EMAIL), "Raw object email must not leak");

  // Circular object must never throw
  const circular: Record<string, unknown> = { tag: "circular" };
  circular.self = circular;
  const fromCircular = summarizeErrorForLog(circular);
  assertEquals(fromCircular.name, "UnknownError");
  assertEquals(fromCircular.message, "[non-error object]");

  // Object with throwing getters must never throw
  const hostile = Object.defineProperty({}, "message", {
    get() {
      throw new Error("boom");
    },
  });
  const fromHostile = summarizeErrorForLog(hostile);
  assertEquals(fromHostile.name, "UnknownError");
  assertEquals(fromHostile.message, "[non-error object]");

  // Null and undefined
  assertEquals(summarizeErrorForLog(null).message, "[empty error]");
  assertEquals(summarizeErrorForLog(undefined).message, "[empty error]");
});

registerTest("console.error receives only redacted structured payloads for Stripe failure bodies and thrown errors", () => {
  const captured: unknown[][] = [];
  const origError = console.error;
  console.error = (...args: unknown[]) => {
    captured.push(args);
  };
  try {
    console.error(
      "Stripe checkout creation failed:",
      buildStripeFailureLog({
        status: 401,
        error: {
          type: "authentication_error",
          code: "api_key_invalid",
          message: `Invalid API Key provided: ${SYNTHETIC_SK} for customer ${SYNTHETIC_EMAIL} (${SYNTHETIC_PHONE_FMT})`,
        },
      }),
    );
    console.error(
      "Stripe checkout exception:",
      buildStripeExceptionLog(new Error(`Request failed with Authorization: Bearer ${SYNTHETIC_JWT} for ${SYNTHETIC_EMAIL}`)),
    );
  } finally {
    console.error = origError;
  }

  assertEquals(captured.length, 2);
  const serialized = JSON.stringify(captured);
  for (const sensitive of [SYNTHETIC_SK, SYNTHETIC_JWT, SYNTHETIC_EMAIL, SYNTHETIC_PHONE_FMT]) {
    assert(!serialized.includes(sensitive), `console.error output must not contain ${sensitive}`);
  }
  assert(serialized.includes('"status":401'), "Expected status code in console.error output");
  assert(serialized.includes('"type":"authentication_error"'), "Expected Stripe error type in console.error output");
  assert(serialized.includes('"code":"api_key_invalid"'), "Expected Stripe error code in console.error output");
  assert(serialized.includes('"name":"Error"'), "Expected error name in console.error output");
});

registerTest("create-booking-checkout/index.ts routes all console.error calls through log-redact helpers", async () => {
  const source = await readTextFile(new URL("./index.ts", import.meta.url));

  assert(
    source.includes('from "../_shared/log-redact.ts"'),
    "create-booking-checkout/index.ts must import redaction helpers from ../_shared/log-redact.ts",
  );
  assert(
    source.includes("buildStripeFailureLog("),
    "create-booking-checkout/index.ts must log Stripe failures with buildStripeFailureLog",
  );
  assert(
    source.includes("buildStripeExceptionLog("),
    "create-booking-checkout/index.ts must log Stripe exceptions with buildStripeExceptionLog",
  );
  assert(
    !source.includes('console.error("Stripe checkout creation failed:", res.status, session.error?.message)'),
    "create-booking-checkout/index.ts must not log raw session.error?.message",
  );
  assert(
    !source.includes('console.error("Stripe checkout exception:", err)'),
    "create-booking-checkout/index.ts must not log raw err object",
  );
});

async function loadCheckoutRequestHandler(): Promise<(req: Request) => Promise<Response>> {
  const deno = (globalThis as { Deno?: unknown }).Deno;
  if (!deno) {
    const bunTest = await import("bun:test");
    bunTest.mock.module("npm:@supabase/supabase-js@2.120.1", () => ({
      createClient: () => {
        throw new Error("Supabase client must not be constructed for non-object JSON bodies");
      },
    }));
  }
  const modUrl = new URL("./index.ts", import.meta.url);
  modUrl.searchParams.set("t", `${Date.now()}-${Math.random()}`);
  const mod = (await import(modUrl.href)) as {
    handleCreateBookingCheckoutRequest: (req: Request) => Promise<Response>;
  };
  return mod.handleCreateBookingCheckoutRequest;
}

registerTest("create-booking-checkout rejects non-object JSON bodies (null, array, primitives) with HTTP 400 and security/CORS headers", async () => {
  const handler = await loadCheckoutRequestHandler();

  for (const rawBody of ["null", "[]", '"string"', "123", "true"]) {
    const res = await handler(
      new Request("https://example.supabase.co/functions/v1/create-booking-checkout", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://locdinwithfaith.com",
        },
        body: rawBody,
      }),
    );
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

registerTest("evaluateCheckout rejects pending_deposit booking with positive amount_paid as already_paid", () => {
  const gate = { approvePricing: true, connectStripe: true };
  for (const amountPaid of [20, 70, "20.00", "70"]) {
    const verdict = evaluateCheckout({
      booking: {
        id: SYNTHETIC_UUID,
        service_name: "Retwist + Style",
        deposit_amount: 20,
        estimated_total: 70,
        status: "pending_deposit",
        notes: "",
        paid_at: null,
        amount_paid: amountPaid,
      },
      paymentChoice: "deposit",
      gate,
      menu: SERVER_MENU,
    });
    assertEquals(verdict.ok, false, `Expected refusal for amount_paid=${JSON.stringify(amountPaid)}`);
    if (!verdict.ok) {
      assertEquals(verdict.reason, "already_paid");
    }
  }

  for (const unpaid of [0, "0", "0.00", null, undefined]) {
    const verdict = evaluateCheckout({
      booking: {
        id: SYNTHETIC_UUID,
        service_name: "Retwist + Style",
        deposit_amount: 20,
        estimated_total: 70,
        status: "pending_deposit",
        notes: "",
        paid_at: null,
        amount_paid: unpaid,
      },
      paymentChoice: "deposit",
      gate,
      menu: SERVER_MENU,
    });
    assertEquals(verdict.ok, true, `Expected checkout allowed for amount_paid=${JSON.stringify(unpaid)}`);
  }
});

registerTest("create-booking-checkout/index.ts selects amount_paid, matches it in PAYMENT_COLUMN_RE, and defaults it in legacy fallback", async () => {
  const source = await readTextFile(new URL("./index.ts", import.meta.url));
  assert(
    /PAYMENT_COLUMN_RE\s*=\s*\/[^/]*\bamount_paid\b[^/]*\/i/.test(source),
    "PAYMENT_COLUMN_RE must match amount_paid",
  );
  assert(
    /fullColumns\s*=\s*`\$\{tokenColumns\},\s*paid_at,\s*stripe_checkout_session_id,\s*amount_paid`/.test(source),
    "fullColumns must select amount_paid",
  );
  assert(
    source.includes("paid_at: null, stripe_checkout_session_id: null, amount_paid: null"),
    "Legacy missing-column fallback must default amount_paid: null",
  );
});
