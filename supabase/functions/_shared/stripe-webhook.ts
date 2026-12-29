// Pure Stripe webhook signature verification and Checkout Session validation.
// Uses Web Crypto API only (no Deno-only or Node-only imports) so Edge Functions and unit tests share it.

import { constantTimeEqual } from "./booking-auth.ts";
import { evaluateCheckout, type CheckoutBooking, type ServerService } from "./checkout-guard.ts";

export const DEFAULT_STRIPE_TOLERANCE_SECONDS = 300;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ParsedStripeSignature {
  timestamp: number;
  v1Signatures: string[];
}

export function parseStripeSignatureHeader(header: string | null | undefined): ParsedStripeSignature | null {
  if (!header) return null;
  let timestamp: number | null = null;
  const v1Signatures: string[] = [];

  for (const part of header.split(",")) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    if (!val) continue;
    if (key === "t") {
      if (!/^\d+$/.test(val)) return null;
      timestamp = Number(val);
    } else if (key === "v1") {
      if (/^[0-9a-f]{64}$/i.test(val)) {
        v1Signatures.push(val.toLowerCase());
      }
    }
  }

  if (timestamp === null || !Number.isFinite(timestamp) || v1Signatures.length === 0) {
    return null;
  }
  return { timestamp, v1Signatures };
}

export async function computeStripeHmacHex(secret: string, signedPayload: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(signedPayload));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export async function verifyStripeSignature(input: {
  rawBody: string;
  signatureHeader: string | null | undefined;
  webhookSecret: string;
  nowSec?: number;
  toleranceSec?: number;
}): Promise<{ ok: true; timestamp: number } | { ok: false; error: string }> {
  const { rawBody, signatureHeader, webhookSecret } = input;
  if (!webhookSecret) {
    return { ok: false, error: "Webhook secret is not configured" };
  }
  const parsed = parseStripeSignatureHeader(signatureHeader);
  if (!parsed) {
    return { ok: false, error: "Missing or malformed Stripe-Signature header" };
  }

  const nowSec = input.nowSec ?? Math.floor(Date.now() / 1000);
  const toleranceSec = input.toleranceSec ?? DEFAULT_STRIPE_TOLERANCE_SECONDS;
  if (Math.abs(nowSec - parsed.timestamp) > toleranceSec) {
    return { ok: false, error: "Stripe webhook timestamp outside tolerance window" };
  }

  const expected = await computeStripeHmacHex(webhookSecret, `${parsed.timestamp}.${rawBody}`);
  const matched = parsed.v1Signatures.some((sig) => constantTimeEqual(sig, expected));
  if (!matched) {
    return { ok: false, error: "Invalid Stripe webhook signature" };
  }
  return { ok: true, timestamp: parsed.timestamp };
}

export interface StripeCheckoutSessionObject {
  id?: unknown;
  payment_status?: unknown;
  amount_total?: unknown;
  currency?: unknown;
  payment_intent?: unknown;
  metadata?: {
    booking_id?: unknown;
    payment_choice?: unknown;
  } | null;
}

export interface ParsedCompletedSession {
  sessionId: string;
  paymentIntentId: string | null;
  bookingId: string;
  paymentChoice: "deposit" | "full";
  amountTotalCents: number;
  currency: string;
}

export function extractCompletedCheckoutSession(
  session: StripeCheckoutSessionObject | null | undefined,
):
  | { ok: true; session: ParsedCompletedSession }
  | { ok: false; ignore?: boolean; status: 200 | 400; error: string } {
  if (!session || typeof session !== "object") {
    return { ok: false, status: 400, error: "Missing Checkout Session payload" };
  }

  const sessionId = typeof session.id === "string" ? session.id.trim() : "";
  if (!sessionId) {
    return { ok: false, status: 400, error: "Missing Checkout Session id" };
  }

  if (session.payment_status !== "paid") {
    return { ok: false, ignore: true, status: 200, error: "Checkout session payment_status is not paid" };
  }

  const bookingId = typeof session.metadata?.booking_id === "string" ? session.metadata.booking_id.trim() : "";
  if (!UUID_RE.test(bookingId)) {
    return { ok: false, status: 400, error: "Missing or invalid metadata.booking_id" };
  }

  const rawChoice = session.metadata?.payment_choice;
  if (rawChoice !== "deposit" && rawChoice !== "full") {
    return { ok: false, status: 400, error: "Missing or invalid metadata.payment_choice" };
  }

  const amountTotalCents = typeof session.amount_total === "number" ? session.amount_total : NaN;
  if (!Number.isInteger(amountTotalCents) || amountTotalCents <= 0) {
    return { ok: false, status: 400, error: "Missing or invalid amount_total" };
  }

  const currency = typeof session.currency === "string" ? session.currency.trim().toLowerCase() : "";
  if (currency !== "usd") {
    return { ok: false, status: 400, error: "Unsupported currency" };
  }

  let paymentIntentId: string | null = null;
  if (typeof session.payment_intent === "string" && session.payment_intent.trim()) {
    paymentIntentId = session.payment_intent.trim();
  } else if (
    session.payment_intent &&
    typeof session.payment_intent === "object" &&
    typeof (session.payment_intent as { id?: unknown }).id === "string"
  ) {
    paymentIntentId = ((session.payment_intent as { id: string }).id).trim() || null;
  }

  return {
    ok: true,
    session: {
      sessionId,
      paymentIntentId,
      bookingId,
      paymentChoice: rawChoice,
      amountTotalCents,
      currency,
    },
  };
}

/** Verifies that Stripe's amount_total matches the server-derived charge for this booking and paymentChoice. */
export function verifyExpectedChargeCents(input: {
  booking: CheckoutBooking;
  paymentChoice: "deposit" | "full";
  amountTotalCents: number;
  menu: ServerService[];
  settings?: Record<string, string>;
}): { ok: true; expectedCents: number } | { ok: false; expectedCents: number | null; error: string } {
  const verdict = evaluateCheckout({
    booking: {
      ...input.booking,
      // Re-derive the expected charge independent of current status/paid_at.
      status: "pending_deposit",
      paid_at: null,
    },
    paymentChoice: input.paymentChoice,
    // Stripe already collected the payment; validate price/deposit math directly.
    gate: { approvePricing: true, connectStripe: true },
    menu: input.menu,
    settings: input.settings,
  });

  if (!verdict.ok) {
    return { ok: false, expectedCents: null, error: `Unable to verify expected charge (${verdict.reason})` };
  }

  const expectedCents = Math.round(verdict.amountDollars * 100);
  if (input.amountTotalCents !== expectedCents) {
    return {
      ok: false,
      expectedCents,
      error: `Amount mismatch: expected ${expectedCents} cents, received ${input.amountTotalCents} cents`,
    };
  }

  return { ok: true, expectedCents };
}
