import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import { sha256Hex } from "../../supabase/functions/_shared/booking-auth";
import { buildCheckoutIdempotencyKey, evaluateCheckout } from "../../supabase/functions/_shared/checkout-guard";
import { SECURITY_HEADERS } from "../../supabase/functions/_shared/security-headers";
import { SERVER_MENU } from "../../supabase/functions/_shared/server-menu";
import { computeStripeHmacHex, verifyStripeSignature } from "../../supabase/functions/_shared/stripe-webhook";
import {
  handleBookingPaymentStatusRequest,
  type PaymentStatusAdminClient,
  type PaymentStatusBookingRow,
} from "../../supabase/functions/booking-payment-status/handler";
import {
  handleStripeWebhookRequest,
  type ConfirmBookingPaymentRow,
  type WebhookAdminClient,
  type WebhookBookingRow,
} from "../../supabase/functions/stripe-checkout-webhook/handler";
import {
  clearGuestBookingToken,
  pollCheckoutReturn,
  readGuestBookingToken,
  saveGuestBookingToken,
  type CheckoutReturnState,
  type PaymentStatusResponse,
  type StorageLike,
} from "./checkout-return";

const REPO_ROOT = resolve(import.meta.dir, "../..");
const SYNTHETIC_WEBHOOK_SECRET = "whsec_test_synthetic_fixture_only_000000000000";
const BOOKING_A = "11111111-1111-4111-8111-111111111111";
const BOOKING_B = "22222222-2222-4222-8222-222222222222";
const USER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const USER_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const GUEST_TOKEN = "c".repeat(64);
const NOW_MS = Date.parse("2026-12-28T18:00:00.000Z");
const NOW_SEC = Math.floor(NOW_MS / 1000);

async function signWebhookBody(rawBody: string, secret = SYNTHETIC_WEBHOOK_SECRET, timestamp = NOW_SEC): Promise<string> {
  const sig = await computeStripeHmacHex(secret, `${timestamp}.${rawBody}`);
  return `t=${timestamp},v1=${sig}`;
}

function makeCompletedEvent(overrides?: {
  sessionId?: string;
  paymentIntentId?: string;
  bookingId?: string;
  paymentChoice?: string;
  amountTotal?: number;
  currency?: string;
  paymentStatus?: string;
  eventType?: string;
}): string {
  return JSON.stringify({
    id: "evt_test_synthetic_001",
    type: overrides?.eventType ?? "checkout.session.completed",
    data: {
      object: {
        id: overrides?.sessionId ?? "cs_test_synthetic_001",
        payment_intent: overrides?.paymentIntentId ?? "pi_test_synthetic_001",
        payment_status: overrides?.paymentStatus ?? "paid",
        amount_total: overrides?.amountTotal ?? 2000,
        currency: overrides?.currency ?? "usd",
        metadata: {
          booking_id: overrides?.bookingId ?? BOOKING_A,
          payment_choice: overrides?.paymentChoice ?? "deposit",
        },
      },
    },
  });
}

interface SyntheticBookingStoreRow extends WebhookBookingRow {
  appointment_time: string;
  duration_minutes: number;
  stripe_payment_intent_id?: string | null;
  payment_choice?: "deposit" | "full" | null;
  amount_paid_cents?: number | null;
  confirmed_by?: string | null;
  confirmed_at?: string | null;
}

function createFakeWebhookEnv(initialRows: SyntheticBookingStoreRow[]) {
  const rows = new Map<string, SyntheticBookingStoreRow>(initialRows.map((r) => [r.id, { ...r }]));
  let dbReadCount = 0;
  let rpcCallCount = 0;

  const client: WebhookAdminClient = {
    from(table: string) {
      return {
        select(_columns: string) {
          return {
            eq(_col: string, val: string) {
              return {
                async maybeSingle() {
                  dbReadCount++;
                  if (table !== "bookings") return { data: null, error: null };
                  const row = rows.get(val) ?? null;
                  return { data: row ? { ...row } : null, error: null };
                },
              };
            },
            async in(_col: string, _values: string[]) {
              dbReadCount++;
              return {
                data: [
                  { key: "deposit_retwist", value: "20" },
                  { key: "deposit_all3", value: "20" },
                  { key: "deposit_reattach", value: "50" },
                  { key: "deposit_mobile", value: "20" },
                ],
                error: null,
              };
            },
          };
        },
      };
    },
    async rpc(fn: string, args: Record<string, unknown>) {
      rpcCallCount++;
      if (fn !== "confirm_booking_payment") {
        return { data: null, error: { message: `Unexpected RPC: ${fn}` } };
      }
      const id = String(args.p_booking_id);
      const row = rows.get(id);
      if (!row) {
        return {
          data: [{ outcome: "not_found", booking_status: null, slot_conflict: false } satisfies ConfirmBookingPaymentRow],
          error: null,
        };
      }
      if (row.paid_at) {
        return {
          data: [
            {
              outcome: "already_paid",
              booking_status: row.status,
              slot_conflict: Boolean(row.payment_slot_conflict),
            } satisfies ConfirmBookingPaymentRow,
          ],
          error: null,
        };
      }

      const start = Date.parse(row.appointment_time);
      const end = start + row.duration_minutes * 60_000;
      const overlapsConfirmed = Array.from(rows.values()).some((other) => {
        if (other.id === row.id || other.status !== "confirmed") return false;
        const oStart = Date.parse(other.appointment_time);
        const oEnd = oStart + other.duration_minutes * 60_000;
        return oStart < end && oEnd > start;
      });

      row.stripe_checkout_session_id = String(args.p_checkout_session_id);
      row.stripe_payment_intent_id = args.p_payment_intent_id ? String(args.p_payment_intent_id) : null;
      row.payment_choice = args.p_payment_choice as "deposit" | "full";
      row.amount_paid_cents = Number(args.p_amount_paid_cents);
      row.paid_at = String(args.p_paid_at);

      if (overlapsConfirmed) {
        row.payment_slot_conflict = true;
        return {
          data: [{ outcome: "slot_conflict", booking_status: row.status, slot_conflict: true } satisfies ConfirmBookingPaymentRow],
          error: null,
        };
      }

      row.status = "confirmed";
      row.confirmed_by = "stripe_webhook";
      row.confirmed_at = row.paid_at;
      row.payment_slot_conflict = false;
      return {
        data: [{ outcome: "confirmed", booking_status: "confirmed", slot_conflict: false } satisfies ConfirmBookingPaymentRow],
        error: null,
      };
    },
  };

  const env: Record<string, string> = {
    STRIPE_WEBHOOK_SECRET: SYNTHETIC_WEBHOOK_SECRET,
    SUPABASE_URL: "https://example.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "synthetic-service-role-key",
  };

  return {
    rows,
    client,
    deps: {
      createClient: () => client,
      getEnv: (k: string) => env[k],
      nowMs: () => NOW_MS,
    },
    stats: () => ({ dbReadCount, rpcCallCount }),
  };
}

function makeMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
}

test("Webhook signature verification: rejects missing, tampered, wrong-secret, and stale signatures with HTTP 400 and zero DB calls", async () => {
  const rawBody = makeCompletedEvent();
  const validSig = await signWebhookBody(rawBody);
  const wrongSecretSig = await signWebhookBody(rawBody, "whsec_wrong_synthetic_secret");
  const staleSig = await signWebhookBody(rawBody, SYNTHETIC_WEBHOOK_SECRET, NOW_SEC - 301);

  expect(
    (await verifyStripeSignature({ rawBody, signatureHeader: validSig, webhookSecret: SYNTHETIC_WEBHOOK_SECRET, nowSec: NOW_SEC })).ok,
  ).toBe(true);
  expect(
    (await verifyStripeSignature({ rawBody: `${rawBody} `, signatureHeader: validSig, webhookSecret: SYNTHETIC_WEBHOOK_SECRET, nowSec: NOW_SEC })).ok,
  ).toBe(false);
  expect(
    (await verifyStripeSignature({ rawBody, signatureHeader: wrongSecretSig, webhookSecret: SYNTHETIC_WEBHOOK_SECRET, nowSec: NOW_SEC })).ok,
  ).toBe(false);
  expect(
    (await verifyStripeSignature({ rawBody, signatureHeader: staleSig, webhookSecret: SYNTHETIC_WEBHOOK_SECRET, nowSec: NOW_SEC })).ok,
  ).toBe(false);

  const env = createFakeWebhookEnv([
    {
      id: BOOKING_A,
      service_name: "Retwist + Style",
      deposit_amount: 20,
      estimated_total: 70,
      status: "pending_deposit",
      notes: "",
      appointment_time: "2026-12-30T17:00:00.000Z",
      duration_minutes: 120,
    },
  ]);

  for (const [label, sig, body] of [
    ["missing signature", null, rawBody],
    ["invalid signature", wrongSecretSig, rawBody],
    ["tampered body", validSig, rawBody.replace("2000", "2001")],
    ["stale timestamp", staleSig, rawBody],
  ] as const) {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (sig) headers["Stripe-Signature"] = sig;
    const req = new Request("https://example.supabase.co/functions/v1/stripe-checkout-webhook", {
      method: "POST",
      headers,
      body,
    });
    const res = await handleStripeWebhookRequest(req, env.deps);
    expect([label, res.status]).toEqual([label, 400]);
  }

  // Zero DB queries or RPCs were executed for invalid signatures.
  expect(env.stats()).toEqual({ dbReadCount: 0, rpcCallCount: 0 });
  expect(env.rows.get(BOOKING_A)?.status).toBe("pending_deposit");
});

test("Signed checkout.session.completed confirms booking, populates Stripe payment columns, and replays idempotently", async () => {
  const env = createFakeWebhookEnv([
    {
      id: BOOKING_A,
      service_name: "Retwist + Style",
      deposit_amount: 20,
      estimated_total: 70,
      status: "pending_deposit",
      notes: "",
      appointment_time: "2026-12-30T17:00:00.000Z",
      duration_minutes: 120,
    },
  ]);

  const rawBody = makeCompletedEvent({
    sessionId: "cs_test_confirm_001",
    paymentIntentId: "pi_test_confirm_001",
    bookingId: BOOKING_A,
    paymentChoice: "deposit",
    amountTotal: 2000,
  });
  const sig = await signWebhookBody(rawBody);

  const firstRes = await handleStripeWebhookRequest(
    new Request("https://example.supabase.co/functions/v1/stripe-checkout-webhook", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Stripe-Signature": sig },
      body: rawBody,
    }),
    env.deps,
  );
  expect(firstRes.status).toBe(200);
  const firstJson = (await firstRes.json()) as Record<string, unknown>;
  expect(firstJson).toEqual({
    received: true,
    idempotent: false,
    outcome: "confirmed",
    bookingId: BOOKING_A,
    status: "confirmed",
    slotConflict: false,
  });

  const saved = env.rows.get(BOOKING_A)!;
  expect(saved.status).toBe("confirmed");
  expect(saved.stripe_checkout_session_id).toBe("cs_test_confirm_001");
  expect(saved.stripe_payment_intent_id).toBe("pi_test_confirm_001");
  expect(saved.payment_choice).toBe("deposit");
  expect(saved.amount_paid_cents).toBe(2000);
  expect(saved.paid_at).toBe(new Date(NOW_MS).toISOString());
  expect(env.stats().rpcCallCount).toBe(1);

  // Replaying the exact same webhook returns HTTP 200 idempotently with zero additional RPC mutations.
  const replayRes = await handleStripeWebhookRequest(
    new Request("https://example.supabase.co/functions/v1/stripe-checkout-webhook", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Stripe-Signature": sig },
      body: rawBody,
    }),
    env.deps,
  );
  expect(replayRes.status).toBe(200);
  const replayJson = (await replayRes.json()) as Record<string, unknown>;
  expect(replayJson).toEqual({
    received: true,
    idempotent: true,
    outcome: "already_paid",
    bookingId: BOOKING_A,
    status: "confirmed",
    slotConflict: false,
  });
  expect(env.stats().rpcCallCount).toBe(1);
});

test("Webhook rejects amount_total mismatch and ignores unpaid sessions without confirming", async () => {
  const env = createFakeWebhookEnv([
    {
      id: BOOKING_A,
      service_name: "Retwist + Style",
      deposit_amount: 20,
      estimated_total: 70,
      status: "pending_deposit",
      notes: "",
      appointment_time: "2026-12-30T17:00:00.000Z",
      duration_minutes: 120,
    },
  ]);

  // Wrong amount: $15 (1500 cents) instead of expected $20 (2000 cents).
  const mismatchBody = makeCompletedEvent({ amountTotal: 1500, paymentChoice: "deposit" });
  const mismatchRes = await handleStripeWebhookRequest(
    new Request("https://example.supabase.co/functions/v1/stripe-checkout-webhook", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Stripe-Signature": await signWebhookBody(mismatchBody) },
      body: mismatchBody,
    }),
    env.deps,
  );
  expect(mismatchRes.status).toBe(400);
  expect(env.stats().rpcCallCount).toBe(0);
  expect(env.rows.get(BOOKING_A)?.status).toBe("pending_deposit");

  // Unpaid session is ignored (HTTP 200) without confirming.
  const unpaidBody = makeCompletedEvent({ paymentStatus: "unpaid" });
  const unpaidRes = await handleStripeWebhookRequest(
    new Request("https://example.supabase.co/functions/v1/stripe-checkout-webhook", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Stripe-Signature": await signWebhookBody(unpaidBody) },
      body: unpaidBody,
    }),
    env.deps,
  );
  expect(unpaidRes.status).toBe(200);
  expect(env.stats().rpcCallCount).toBe(0);
  expect(env.rows.get(BOOKING_A)?.status).toBe("pending_deposit");
});

test("Concurrent slot race: first payment confirms slot, second preserves Stripe payment fields and flags slot conflict", async () => {
  const env = createFakeWebhookEnv([
    {
      id: BOOKING_A,
      service_name: "Retwist + Style",
      deposit_amount: 20,
      estimated_total: 70,
      status: "pending_deposit",
      notes: "",
      appointment_time: "2026-12-30T17:00:00.000Z",
      duration_minutes: 120,
    },
    {
      id: BOOKING_B,
      service_name: "Retwist + Style",
      deposit_amount: 20,
      estimated_total: 70,
      status: "pending_deposit",
      notes: "",
      appointment_time: "2026-12-30T17:30:00.000Z",
      duration_minutes: 120,
    },
  ]);

  const bodyA = makeCompletedEvent({
    sessionId: "cs_test_race_A",
    paymentIntentId: "pi_test_race_A",
    bookingId: BOOKING_A,
    paymentChoice: "deposit",
    amountTotal: 2000,
  });
  const resA = await handleStripeWebhookRequest(
    new Request("https://example.supabase.co/functions/v1/stripe-checkout-webhook", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Stripe-Signature": await signWebhookBody(bodyA) },
      body: bodyA,
    }),
    env.deps,
  );
  expect(resA.status).toBe(200);
  expect(env.rows.get(BOOKING_A)?.status).toBe("confirmed");

  const bodyB = makeCompletedEvent({
    sessionId: "cs_test_race_B",
    paymentIntentId: "pi_test_race_B",
    bookingId: BOOKING_B,
    paymentChoice: "full",
    amountTotal: 7000,
  });
  const resB = await handleStripeWebhookRequest(
    new Request("https://example.supabase.co/functions/v1/stripe-checkout-webhook", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Stripe-Signature": await signWebhookBody(bodyB) },
      body: bodyB,
    }),
    env.deps,
  );
  expect(resB.status).toBe(200);
  const jsonB = (await resB.json()) as Record<string, unknown>;
  expect(jsonB).toEqual({
    received: true,
    idempotent: false,
    outcome: "slot_conflict",
    bookingId: BOOKING_B,
    status: "pending_deposit",
    slotConflict: true,
  });

  // Payment record on Booking B is preserved and flagged instead of dropped.
  const rowB = env.rows.get(BOOKING_B)!;
  expect(rowB.status).toBe("pending_deposit");
  expect(rowB.payment_slot_conflict).toBe(true);
  expect(rowB.stripe_checkout_session_id).toBe("cs_test_race_B");
  expect(rowB.stripe_payment_intent_id).toBe("pi_test_race_B");
  expect(rowB.payment_choice).toBe("full");
  expect(rowB.amount_paid_cents).toBe(7000);
  expect(rowB.paid_at).toBe(new Date(NOW_MS).toISOString());

  // Checkout guard blocks repeat checkout on Booking B even though status stayed pending_deposit.
  const repeatVerdict = evaluateCheckout({
    booking: rowB,
    paymentChoice: "deposit",
    gate: { approvePricing: true, connectStripe: true },
    menu: SERVER_MENU,
  });
  expect(repeatVerdict.ok).toBe(false);
  if (!repeatVerdict.ok) expect(repeatVerdict.reason).toBe("already_paid");
});

test("Checkout guard refuses paid bookings and deterministic Idempotency-Key matches across retries", () => {
  const baseBooking = {
    service_name: "Retwist + Style",
    deposit_amount: 20,
    estimated_total: 70,
    status: "pending_deposit",
    notes: "",
    paid_at: null as string | null,
  };
  const gate = { approvePricing: true, connectStripe: true };

  // Unpaid pending_deposit booking is allowed.
  expect(evaluateCheckout({ booking: baseBooking, paymentChoice: "deposit", gate, menu: SERVER_MENU }).ok).toBe(true);

  // Paid booking is refused even if status is still pending_deposit.
  const paidRefusal = evaluateCheckout({
    booking: { ...baseBooking, paid_at: "2026-12-28T18:00:00.000Z" },
    paymentChoice: "deposit",
    gate,
    menu: SERVER_MENU,
  });
  expect(paidRefusal.ok).toBe(false);
  if (!paidRefusal.ok) expect(paidRefusal.reason).toBe("already_paid");

  // Confirmed booking is refused even if paid_at is null.
  const confirmedRefusal = evaluateCheckout({
    booking: { ...baseBooking, status: "confirmed" },
    paymentChoice: "deposit",
    gate,
    menu: SERVER_MENU,
  });
  expect(confirmedRefusal.ok).toBe(false);
  if (!confirmedRefusal.ok) expect(confirmedRefusal.reason).toBe("not_awaiting_payment");

  // Deterministic Idempotency-Key for repeated calls.
  const key1 = buildCheckoutIdempotencyKey({ bookingId: BOOKING_A, paymentChoice: "deposit", amountCents: 2000, saveCard: false });
  const key2 = buildCheckoutIdempotencyKey({ bookingId: BOOKING_A.toUpperCase(), paymentChoice: "deposit", amountCents: 2000, saveCard: false });
  const keyFull = buildCheckoutIdempotencyKey({ bookingId: BOOKING_A, paymentChoice: "full", amountCents: 7000, saveCard: false });
  expect(key1).toBe(key2);
  expect(key1).not.toBe(keyFull);
});

test("booking-payment-status enforces authorizeBookingCaller and returns only non-PII payment status fields", async () => {
  const tokenHash = await sha256Hex(GUEST_TOKEN);
  const bookings = new Map<string, PaymentStatusBookingRow>([
    [
      BOOKING_A,
      {
        id: BOOKING_A,
        user_id: USER_A,
        status: "confirmed",
        booking_access_token_hash: null,
        booking_access_token_expires_at: null,
        paid_at: "2026-12-28T18:00:00.000Z",
        payment_choice: "deposit",
        amount_paid_cents: 2000,
        payment_slot_conflict: false,
      },
    ],
    [
      BOOKING_B,
      {
        id: BOOKING_B,
        user_id: null,
        status: "pending_deposit",
        booking_access_token_hash: tokenHash,
        booking_access_token_expires_at: new Date(NOW_MS + 7 * 86_400_000).toISOString(),
        paid_at: null,
        payment_choice: null,
        amount_paid_cents: null,
        payment_slot_conflict: false,
      },
    ],
  ]);

  const adminClient: PaymentStatusAdminClient = {
    auth: {
      async getUser(jwt: string) {
        if (jwt === "jwt-user-a") return { data: { user: { id: USER_A } }, error: null };
        if (jwt === "jwt-user-b") return { data: { user: { id: USER_B } }, error: null };
        return { data: { user: null }, error: { message: "Invalid JWT" } };
      },
    },
    from() {
      return {
        select() {
          return {
            eq(_col: string, val: string) {
              return {
                async maybeSingle() {
                  return { data: bookings.get(val) ?? null, error: null };
                },
              };
            },
          };
        },
      };
    },
  };

  const deps = {
    createClient: () => adminClient,
    getEnv: (k: string) =>
      ({ SUPABASE_URL: "https://example.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "synthetic-key" })[k],
    nowMs: () => NOW_MS,
  };

  // Unauthenticated caller on User A's booking -> 401.
  const unauthRes = await handleBookingPaymentStatusRequest(
    new Request("https://example.supabase.co/functions/v1/booking-payment-status", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bookingId: BOOKING_A }),
    }),
    deps,
  );
  expect(unauthRes.status).toBe(401);

  // Cross-user caller -> 403.
  const crossUserRes = await handleBookingPaymentStatusRequest(
    new Request("https://example.supabase.co/functions/v1/booking-payment-status", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer jwt-user-b" },
      body: JSON.stringify({ bookingId: BOOKING_A }),
    }),
    deps,
  );
  expect(crossUserRes.status).toBe(403);

  // Signed-in owner -> 200 with payment status and zero PII.
  const ownerRes = await handleBookingPaymentStatusRequest(
    new Request("https://example.supabase.co/functions/v1/booking-payment-status", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer jwt-user-a" },
      body: JSON.stringify({ bookingId: BOOKING_A }),
    }),
    deps,
  );
  expect(ownerRes.status).toBe(200);
  const ownerJson = (await ownerRes.json()) as Record<string, unknown>;
  expect(ownerJson).toEqual({
    bookingId: BOOKING_A,
    status: "confirmed",
    paid: true,
    paymentChoice: "deposit",
    amountPaidCents: 2000,
    paidAt: "2026-12-28T18:00:00.000Z",
    slotConflict: false,
  });
  expect("client_email" in ownerJson).toBe(false);
  expect("client_phone" in ownerJson).toBe(false);
  expect("client_name" in ownerJson).toBe(false);

  // Guest without token -> 403; guest with valid token -> 200.
  const guestDenied = await handleBookingPaymentStatusRequest(
    new Request("https://example.supabase.co/functions/v1/booking-payment-status", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bookingId: BOOKING_B }),
    }),
    deps,
  );
  expect(guestDenied.status).toBe(403);

  const guestAllowed = await handleBookingPaymentStatusRequest(
    new Request("https://example.supabase.co/functions/v1/booking-payment-status", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bookingId: BOOKING_B, bookingAccessToken: GUEST_TOKEN }),
    }),
    deps,
  );
  expect(guestAllowed.status).toBe(200);
  expect(await guestAllowed.json()).toEqual({
    bookingId: BOOKING_B,
    status: "pending_deposit",
    paid: false,
    paymentChoice: null,
    amountPaidCents: null,
    paidAt: null,
    slotConflict: false,
  });
});

test("Return screen states and guest sessionStorage token persistence never confirm unverified visits", async () => {
  const storage = makeMemoryStorage();
  saveGuestBookingToken(storage, BOOKING_A, GUEST_TOKEN);
  expect(readGuestBookingToken(storage, BOOKING_A)).toBe(GUEST_TOKEN);
  clearGuestBookingToken(storage, BOOKING_A);
  expect(readGuestBookingToken(storage, BOOKING_A)).toBeUndefined();

  // 1. Direct visit to /book?checkout=success without booking param -> immediately unverified, zero server calls.
  let fetchCalls = 0;
  const directStates: CheckoutReturnState[] = [];
  const directFinal = await pollCheckoutReturn({
    bookingId: undefined,
    fetchStatus: async () => {
      fetchCalls++;
      return null;
    },
    onState: (s) => directStates.push(s),
    sleep: async () => undefined,
  });
  expect(directFinal).toBe("unverified");
  expect(directStates).toEqual(["unverified"]);
  expect(fetchCalls).toBe(0);

  // 2. Webhook arrives on second poll -> checking then confirmed.
  let pollAttempt = 0;
  const confirmedStates: CheckoutReturnState[] = [];
  const confirmedFinal = await pollCheckoutReturn({
    bookingId: BOOKING_A,
    bookingAccessToken: GUEST_TOKEN,
    maxAttempts: 4,
    intervalMs: 1,
    sleep: async () => undefined,
    fetchStatus: async (): Promise<PaymentStatusResponse> => {
      pollAttempt++;
      return {
        bookingId: BOOKING_A,
        status: pollAttempt >= 2 ? "confirmed" : "pending_deposit",
        paid: pollAttempt >= 2,
        paymentChoice: pollAttempt >= 2 ? "deposit" : null,
        amountPaidCents: pollAttempt >= 2 ? 2000 : null,
        paidAt: pollAttempt >= 2 ? "2026-12-28T18:00:00.000Z" : null,
        slotConflict: false,
      };
    },
    onState: (s) => confirmedStates.push(s),
  });
  expect(confirmedFinal).toBe("confirmed");
  expect(confirmedStates).toEqual(["checking", "confirmed"]);
  expect(pollAttempt).toBe(2);

  // 3. Slot conflict -> checking then slot_conflict (never confirmed).
  const conflictStates: CheckoutReturnState[] = [];
  const conflictFinal = await pollCheckoutReturn({
    bookingId: BOOKING_B,
    maxAttempts: 3,
    sleep: async () => undefined,
    fetchStatus: async (): Promise<PaymentStatusResponse> => ({
      bookingId: BOOKING_B,
      status: "pending_deposit",
      paid: true,
      paymentChoice: "deposit",
      amountPaidCents: 2000,
      paidAt: "2026-12-28T18:00:00.000Z",
      slotConflict: true,
    }),
    onState: (s) => conflictStates.push(s),
  });
  expect(conflictFinal).toBe("slot_conflict");
  expect(conflictStates).toEqual(["checking", "slot_conflict"]);

  // 4. Unpaid booking times out -> unverified (never confirmed).
  const timeoutStates: CheckoutReturnState[] = [];
  const timeoutFinal = await pollCheckoutReturn({
    bookingId: BOOKING_B,
    maxAttempts: 2,
    intervalMs: 1,
    sleep: async () => undefined,
    fetchStatus: async (): Promise<PaymentStatusResponse> => ({
      bookingId: BOOKING_B,
      status: "pending_deposit",
      paid: false,
      paymentChoice: null,
      amountPaidCents: null,
      paidAt: null,
      slotConflict: false,
    }),
    onState: (s) => timeoutStates.push(s),
  });
  expect(timeoutFinal).toBe("unverified");
  expect(timeoutStates).toEqual(["checking", "unverified"]);
});

test("Migration, rollback, Edge Function imports, and book.tsx wiring satisfy all guardrails", () => {
  const migrationPath = resolve(REPO_ROOT, "supabase/migrations/20261228181000_add_booking_payment_columns.sql");
  const rollbackPath = resolve(REPO_ROOT, "supabase/rollbacks/20261228181001_undo_add_booking_payment_columns.sql");
  expect(existsSync(migrationPath)).toBe(true);
  expect(existsSync(rollbackPath)).toBe(true);

  const migrationSql = readFileSync(migrationPath, "utf8");
  const rollbackSql = readFileSync(rollbackPath, "utf8");

  // Forward migration adds all required columns, unique index, advisory lock, and service_role-only grants.
  for (const col of [
    "stripe_checkout_session_id",
    "stripe_payment_intent_id",
    "payment_choice",
    "amount_paid_cents",
    "paid_at",
    "payment_slot_conflict",
  ]) {
    expect(migrationSql).toContain(col);
    expect(rollbackSql).toContain(col);
  }
  expect(migrationSql).toContain("pg_advisory_xact_lock(731030)");
  expect(migrationSql).toContain("from public, anon, authenticated;");
  expect(migrationSql).toContain("to service_role;");
  expect(rollbackSql).toContain("drop function if exists public.confirm_booking_payment");
  expect(rollbackSql).toContain("drop index if exists public.idx_bookings_stripe_checkout_session_id");

  // All new and edited Edge Functions import npm:@supabase/supabase-js@2.120.1 directly.
  for (const rel of [
    "supabase/functions/create-booking-checkout/index.ts",
    "supabase/functions/stripe-checkout-webhook/index.ts",
    "supabase/functions/booking-payment-status/index.ts",
  ]) {
    const src = readFileSync(resolve(REPO_ROOT, rel), "utf8");
    expect(src).toContain('from "npm:@supabase/supabase-js@2.120.1"');
  }

  // create-booking-checkout sends Idempotency-Key and persists stripe_checkout_session_id.
  const checkoutSrc = readFileSync(resolve(REPO_ROOT, "supabase/functions/create-booking-checkout/index.ts"), "utf8");
  expect(checkoutSrc).toContain('"Idempotency-Key": idempotencyKey');
  expect(checkoutSrc).toContain("stripe_checkout_session_id: session.id");

  // book.tsx reads params.booking, saves guest token via web sessionStorage before redirect, and gates confirmed banner on checkoutReturnState === "confirmed".
  const bookSrc = readFileSync(resolve(REPO_ROOT, "expo/app/book.tsx"), "utf8");
  const webStorageSrc = readFileSync(resolve(REPO_ROOT, "expo/lib/guest-token-storage.web.ts"), "utf8");
  expect(webStorageSrc).toContain("window.sessionStorage");
  expect(bookSrc).toContain("booking?: string");
  expect(bookSrc).toContain("saveGuestBookingToken(getGuestTokenStorage(), bookingId, bookingAccessToken)");
  expect(bookSrc).toContain('params.checkout === "success" && checkoutReturnState === "confirmed"');
});

test("booking-payment-status enforces strict CORS and 6/6 security headers, and stripe-checkout-webhook emits 6/6 security headers with no CORS", async () => {
  const expectAllSecurityHeaders = (headers: Headers) => {
    for (const [name, expected] of Object.entries(SECURITY_HEADERS)) {
      expect(headers.get(name)).toBe(expected);
    }
  };

  const noopStatusClient: PaymentStatusAdminClient = {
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

  const statusDeps = {
    createClient: () => noopStatusClient,
    getEnv: (k: string) =>
      ({ SUPABASE_URL: "https://example.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "synthetic-key" })[k],
  };

  // Allowed origin OPTIONS -> 204 + echoed ACAO + 6/6 security headers + Vary: Origin.
  const allowedOpt = await handleBookingPaymentStatusRequest(
    new Request("https://example.supabase.co/functions/v1/booking-payment-status", {
      method: "OPTIONS",
      headers: { Origin: "https://locdinwithfaith.com" },
    }),
    statusDeps,
  );
  expect(allowedOpt.status).toBe(204);
  expect(allowedOpt.headers.get("Access-Control-Allow-Origin")).toBe("https://locdinwithfaith.com");
  expect(allowedOpt.headers.get("Vary")).toBe("Origin");
  expectAllSecurityHeaders(allowedOpt.headers);

  // Untrusted origin OPTIONS -> 403 + no ACAO + 6/6 security headers.
  const evilOpt = await handleBookingPaymentStatusRequest(
    new Request("https://example.supabase.co/functions/v1/booking-payment-status", {
      method: "OPTIONS",
      headers: { Origin: "https://evil.example" },
    }),
    statusDeps,
  );
  expect(evilOpt.status).toBe(403);
  expect(evilOpt.headers.get("Access-Control-Allow-Origin")).toBeNull();
  expect(evilOpt.headers.get("Vary")).toBe("Origin");
  expectAllSecurityHeaders(evilOpt.headers);

  // POST without Origin -> omits ACAO + preserves 6/6 security headers.
  const noOriginPost = await handleBookingPaymentStatusRequest(
    new Request("https://example.supabase.co/functions/v1/booking-payment-status", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bookingId: "not-a-uuid" }),
    }),
    statusDeps,
  );
  expect(noOriginPost.status).toBe(400);
  expect(noOriginPost.headers.get("Access-Control-Allow-Origin")).toBeNull();
  expectAllSecurityHeaders(noOriginPost.headers);

  // Server-to-server Stripe webhook emits 6/6 security headers + Cache-Control: no-store and NO Access-Control-Allow-Origin.
  const webhookEnv = createFakeWebhookEnv([]);
  const webhookRes = await handleStripeWebhookRequest(
    new Request("https://example.supabase.co/functions/v1/stripe-checkout-webhook", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "https://locdinwithfaith.com" },
      body: "{}",
    }),
    webhookEnv.deps,
  );
  expect(webhookRes.status).toBe(400);
  expect(webhookRes.headers.get("Access-Control-Allow-Origin")).toBeNull();
  expectAllSecurityHeaders(webhookRes.headers);
});

test("booking-payment-status rejects non-object JSON bodies (null, array, primitives) with HTTP 400 and security/CORS headers", async () => {
  const noopStatusClient: PaymentStatusAdminClient = {
    auth: {
      async getUser() {
        return { data: { user: null }, error: { message: "Invalid JWT" } };
      },
    },
    from() {
      throw new Error("DB must not be queried for non-object JSON bodies");
    },
  };

  const statusDeps = {
    createClient: () => noopStatusClient,
    getEnv: (k: string) =>
      ({ SUPABASE_URL: "https://example.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "synthetic-key" })[k],
  };

  for (const rawBody of ["null", "[]", '"string"', "123", "true"]) {
    const res = await handleBookingPaymentStatusRequest(
      new Request("https://example.supabase.co/functions/v1/booking-payment-status", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://locdinwithfaith.com",
        },
        body: rawBody,
      }),
      statusDeps,
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Invalid JSON body" });
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("https://locdinwithfaith.com");
    expect(res.headers.get("Vary")).toBe("Origin");
    for (const [name, expected] of Object.entries(SECURITY_HEADERS)) {
      expect(res.headers.get(name)).toBe(expected);
    }
  }
});
