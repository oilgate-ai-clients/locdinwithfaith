// Stripe Checkout Webhook handler for Loc'd In with Faith.
// Verifies Stripe-Signature HMAC-SHA256 on the raw request body BEFORE parsing JSON,
// validates payment_status === "paid", metadata.booking_id, and expected amount_total,
// handles duplicate deliveries idempotently, and confirms atomically via Postgres RPC
// confirm_booking_payment under pg_advisory_xact_lock(731030).

import { SECURITY_HEADERS } from "../_shared/security-headers.ts";
import { buildEffectiveServerMenu, SERVER_MENU } from "../_shared/server-menu.ts";
import {
  extractCompletedCheckoutSession,
  verifyExpectedChargeCents,
  verifyStripeSignature,
  type StripeCheckoutSessionObject,
} from "../_shared/stripe-webhook.ts";

export interface WebhookBookingRow {
  id: string;
  service_name: string;
  deposit_amount: number | string | null;
  estimated_total: number | string | null;
  status: string;
  notes: string | null;
  paid_at?: string | null;
  stripe_checkout_session_id?: string | null;
  payment_slot_conflict?: boolean | null;
}

export interface ConfirmBookingPaymentRow {
  outcome: "confirmed" | "already_paid" | "slot_conflict" | "not_found";
  booking_status: string | null;
  slot_conflict: boolean;
}

export interface WebhookAdminClient {
  from: (table: string) => {
    select: (columns: string) => {
      eq: (column: string, value: string) => {
        maybeSingle: () => Promise<{ data: WebhookBookingRow | null; error: { code?: string; message?: string } | null }>;
      };
      in: (column: string, values: string[]) => Promise<{
        data: Array<{ key: string; value: string }> | null;
        error: { code?: string; message?: string } | null;
      }>;
    };
  };
  rpc: (
    fn: string,
    args: Record<string, unknown>,
  ) => Promise<{ data: ConfirmBookingPaymentRow[] | ConfirmBookingPaymentRow | null; error: { code?: string; message?: string } | null }>;
}

export interface StripeWebhookDeps {
  createClient: (url: string, key: string) => WebhookAdminClient;
  getEnv?: (key: string) => string | undefined;
  nowMs?: () => number;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...SECURITY_HEADERS, "Content-Type": "application/json" },
  });
}

function defaultGetEnv(key: string): string | undefined {
  const denoEnv = (globalThis as { Deno?: { env?: { get?: (k: string) => string | undefined } } }).Deno?.env;
  if (denoEnv?.get) return denoEnv.get(key);
  const procEnv = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
  return procEnv?.[key];
}

export async function handleStripeWebhookRequest(req: Request, deps: StripeWebhookDeps): Promise<Response> {
  if (req.method !== "POST") {
    return json({ error: "Method not allowed" }, 405);
  }

  const getEnv = deps.getEnv ?? defaultGetEnv;
  const nowMs = deps.nowMs ?? (() => Date.now());
  const webhookSecret = (getEnv("STRIPE_WEBHOOK_SECRET") ?? "").trim();
  if (!webhookSecret) {
    return json({ error: "Webhook secret is not configured" }, 500);
  }

  // Read raw body BEFORE parsing JSON so Stripe-Signature verification uses the exact bytes signed by Stripe.
  const rawBody = await req.text();
  const signatureHeader = req.headers.get("Stripe-Signature") ?? req.headers.get("stripe-signature");

  const sigCheck = await verifyStripeSignature({
    rawBody,
    signatureHeader,
    webhookSecret,
    nowSec: Math.floor(nowMs() / 1000),
  });
  if (!sigCheck.ok) {
    return json({ error: sigCheck.error }, 400);
  }

  let event: { id?: unknown; type?: unknown; data?: { object?: StripeCheckoutSessionObject } };
  try {
    event = JSON.parse(rawBody);
  } catch {
    return json({ error: "Invalid JSON payload" }, 400);
  }

  if (event?.type !== "checkout.session.completed") {
    return json({ received: true, ignored: true, type: typeof event?.type === "string" ? event.type : "unknown" }, 200);
  }

  const extracted = extractCompletedCheckoutSession(event.data?.object);
  if (!extracted.ok) {
    if (extracted.ignore) {
      return json({ received: true, ignored: true, reason: extracted.error }, 200);
    }
    return json({ error: extracted.error }, extracted.status);
  }

  const supabaseUrl = (getEnv("SUPABASE_URL") ?? "").trim();
  const serviceKey = (getEnv("SUPABASE_SERVICE_ROLE_KEY") ?? "").trim();
  if (!supabaseUrl || !serviceKey) {
    return json({ error: "Server configuration incomplete" }, 500);
  }

  const adminClient = deps.createClient(supabaseUrl, serviceKey);
  const { session } = extracted;

  const { data: booking, error: loadErr } = await adminClient
    .from("bookings")
    .select(
      "id, service_name, deposit_amount, estimated_total, status, notes, paid_at, stripe_checkout_session_id, payment_slot_conflict",
    )
    .eq("id", session.bookingId)
    .maybeSingle();

  if (loadErr) {
    console.error("Failed to load booking for Stripe webhook:", loadErr.message);
    return json({ error: "Unable to load booking" }, 500);
  }
  if (!booking) {
    return json({ error: "Booking not found" }, 404);
  }

  // Idempotent replay check before doing any writes or side effects.
  if (booking.paid_at || (booking.stripe_checkout_session_id === session.sessionId && booking.paid_at)) {
    return json(
      {
        received: true,
        idempotent: true,
        outcome: "already_paid",
        bookingId: booking.id,
        status: booking.status,
        slotConflict: Boolean(booking.payment_slot_conflict),
      },
      200,
    );
  }

  const { data: settingRows } = await adminClient
    .from("site_settings")
    .select("key, value")
    .in("key", ["services_json", "deposit_retwist", "deposit_all3", "deposit_reattach", "deposit_mobile"]);
  const settings = Object.fromEntries((settingRows ?? []).map((r) => [r.key, r.value]));

  const amountCheck = verifyExpectedChargeCents({
    booking,
    paymentChoice: session.paymentChoice,
    amountTotalCents: session.amountTotalCents,
    menu: buildEffectiveServerMenu(SERVER_MENU, settings),
    settings,
  });
  if (!amountCheck.ok) {
    console.error("Stripe webhook amount verification failed:", booking.id, amountCheck.error);
    return json({ error: amountCheck.error }, 400);
  }

  const paidAtIso = new Date(nowMs()).toISOString();
  const { data: rpcData, error: rpcErr } = await adminClient.rpc("confirm_booking_payment", {
    p_booking_id: session.bookingId,
    p_checkout_session_id: session.sessionId,
    p_payment_intent_id: session.paymentIntentId,
    p_payment_choice: session.paymentChoice,
    p_amount_paid_cents: session.amountTotalCents,
    p_paid_at: paidAtIso,
  });

  if (rpcErr) {
    console.error("confirm_booking_payment RPC failed:", rpcErr.message);
    return json({ error: "Unable to confirm booking payment" }, 500);
  }

  const row = Array.isArray(rpcData) ? rpcData[0] : rpcData;
  if (!row || row.outcome === "not_found") {
    return json({ error: "Booking not found" }, 404);
  }

  if (row.outcome === "already_paid") {
    return json(
      {
        received: true,
        idempotent: true,
        outcome: "already_paid",
        bookingId: session.bookingId,
        status: row.booking_status,
        slotConflict: Boolean(row.slot_conflict),
      },
      200,
    );
  }

  return json(
    {
      received: true,
      idempotent: false,
      outcome: row.outcome,
      bookingId: session.bookingId,
      status: row.booking_status,
      slotConflict: Boolean(row.slot_conflict),
    },
    200,
  );
}
