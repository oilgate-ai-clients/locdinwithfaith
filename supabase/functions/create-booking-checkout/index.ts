// Stripe Checkout Session Edge Function for Loc'd In with Faith
// Security-hardened:
//   - Accepts ONLY `{ bookingId, paymentChoice, saveCardOnFile, bookingAccessToken }`
//   - Verifies caller ownership via Authorization JWT (for signed-in bookings) or SHA-256 bookingAccessToken (for guest bookings)
//     BEFORE evaluating checkout or calling Stripe so booking.client_email never leaks to unauthorized callers
//   - Loads the booking SERVER-SIDE via SUPABASE_SERVICE_ROLE_KEY, then re-derives the chargeable amount with
//     ../_shared/checkout-guard.ts (launch gate, exact-price check, deposit check). The booking row's own
//     estimated_total / deposit_amount are client-written claims and are never charged as-is.
//   - Strictly allowlists redirect origin against SITE_URL env var
//   - Returns `{ mode: "pending_setup" }` (HTTP 200) if STRIPE_SECRET_KEY is not configured yet
//   - Returns `{ mode: "error" }` with generic message on Stripe API error (logs detail server-side only)

import { createClient } from "npm:@supabase/supabase-js@2.120.1";
import { authorizeBookingCaller, extractBearerToken } from "../_shared/booking-auth.ts";
import { buildCheckoutIdempotencyKey, evaluateCheckout, launchGateFrom } from "../_shared/checkout-guard.ts";
import { buildStripeExceptionLog, buildStripeFailureLog } from "../_shared/log-redact.ts";
import { checkSlidingWindowRateLimit, rateLimitResponse } from "../_shared/rate-limit.ts";
import { buildEffectiveServerMenu, SERVER_MENU } from "../_shared/server-menu.ts";
import { buildEdgeHeaders, handleCorsPreflight, jsonResponse } from "../_shared/security-headers.ts";
const PAYMENT_COLUMN_RE = /stripe_checkout_session_id|paid_at|payment_choice|amount_paid_cents|amount_paid|payment_slot_conflict/i;

function isMissingPaymentColumnError(
  err: { code?: string | null; message?: string | null } | null | undefined,
): boolean {
  if (!err) return false;
  const msg = err.message ?? "";
  if (PAYMENT_COLUMN_RE.test(msg)) return true;
  if ((err.code === "42703" || err.code === "PGRST204") && !/booking_access_token/i.test(msg)) {
    return true;
  }
  return false;
}

const CHECKOUT_RATE_LIMIT_MAX_REQUESTS = 10;
const CHECKOUT_RATE_LIMIT_WINDOW_SECONDS = 15 * 60;



const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ACCESS_TOKEN_RE = /^[0-9a-f]{64}$/i;

export async function handleCreateBookingCheckoutRequest(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return handleCorsPreflight(req);
  const json = (body: unknown, status = 200) => jsonResponse(req, body, status);
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  let payload: {
    bookingId?: string;
    paymentChoice?: "deposit" | "full";
    saveCardOnFile?: boolean;
    bookingAccessToken?: string;
  };
  try {
    payload = await req.json();
  } catch {
    return json({ error: "Invalid JSON body" }, 400);
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return json({ error: "Invalid JSON body" }, 400);
  }

  const bookingId = String(payload.bookingId ?? "").trim();
  if (!UUID_RE.test(bookingId)) {
    return json({ error: "Valid bookingId is required" }, 400);
  }

  const bearerJwt = extractBearerToken(req.headers.get("Authorization"));
  const rawAccessToken = typeof payload.bookingAccessToken === "string" ? payload.bookingAccessToken.trim() : "";
  const hasValidAccessTokenFormat = ACCESS_TOKEN_RE.test(rawAccessToken);
  if (!bearerJwt && !hasValidAccessTokenFormat) {
    return json({ error: "Authentication required" }, 401);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!supabaseUrl || !serviceKey) {
    return json({ error: "Server configuration incomplete" }, 500);
  }

  const adminClient = createClient(supabaseUrl, serviceKey);

  const rateCheck = await checkSlidingWindowRateLimit({
    req,
    scope: "create_booking_checkout",
    maxRequests: CHECKOUT_RATE_LIMIT_MAX_REQUESTS,
    windowSeconds: CHECKOUT_RATE_LIMIT_WINDOW_SECONDS,
    rpcClient: typeof adminClient.rpc === "function" ? adminClient : null,
  });
  if (!rateCheck.allowed) {
    return rateLimitResponse(buildEdgeHeaders(req),
      rateCheck.retryAfterSeconds,
      "Too many checkout requests. Please try again later.",
    );
  }

  let callerUserId: string | null = null;
  if (bearerJwt) {
    const { data: authData, error: authErr } = await adminClient.auth.getUser(bearerJwt);
    if (!authErr && authData?.user?.id) {
      callerUserId = authData.user.id;
    } else if (!hasValidAccessTokenFormat) {
      return json({ error: "Invalid or expired session" }, 401);
    }
  }

  const tokenColumns =
    "id, user_id, service_name, client_email, deposit_amount, estimated_total, status, notes, booking_access_token_hash, booking_access_token_expires_at";
  const fullColumns = `${tokenColumns}, paid_at, stripe_checkout_session_id, amount_paid`;

  let { data: booking, error: loadErr } = await adminClient
    .from("bookings")
    .select(fullColumns)
    .eq("id", bookingId)
    .maybeSingle();

  if (loadErr && isMissingPaymentColumnError(loadErr)) {
    const withoutPayment = await adminClient
      .from("bookings")
      .select(tokenColumns)
      .eq("id", bookingId)
      .maybeSingle();
    loadErr = withoutPayment.error;
    booking = withoutPayment.data
      ? { ...withoutPayment.data, paid_at: null, stripe_checkout_session_id: null, amount_paid: null }
      : null;
  }

  if (loadErr) {
    console.error("Failed to load booking:", loadErr.code, loadErr.message);
    return json({ error: "Unable to load booking" }, 500);
  }

  if (!booking) {
    return json({ error: "Forbidden" }, 403);
  }

  const authCheck = await authorizeBookingCaller({
    booking,
    callerUserId,
    accessToken: hasValidAccessTokenFormat ? rawAccessToken : null,
  });
  if (!authCheck.ok) {
    return json({ error: "Forbidden" }, 403);
  }

  const stripeKey = Deno.env.get("STRIPE_SECRET_KEY") ?? "";
  if (!stripeKey) {
    return json({
      mode: "pending_setup",
      message: "Your booking request is saved! Online card checkout activates once the studio connects its Stripe account. No card was charged.",
    });
  }

  // Launch gate, booking outcomes, services_json overrides, and legacy deposit fallbacks come from site_settings via service role.
  const { data: settingRows } = await adminClient
    .from("site_settings")
    .select("key, value")
    .in("key", [
      "app_decisions_json",
      "app_booking_outcomes_json",
      "services_json",
      "deposit_retwist",
      "deposit_all3",
      "deposit_reattach",
      "deposit_mobile",
    ]);
  const settings = Object.fromEntries((settingRows ?? []).map((r: { key: string; value: string }) => [r.key, r.value]));

  const verdict = evaluateCheckout({
    booking,
    paymentChoice: payload.paymentChoice,
    gate: launchGateFrom(settings.app_decisions_json),
    menu: buildEffectiveServerMenu(SERVER_MENU, settings),
    settings,
    outcomesJson: settings.app_booking_outcomes_json,
  });
  if (!verdict.ok) {
    // No Stripe call, no session, no payment intent. The request stays saved for Faith to confirm.
    if (verdict.reason === "already_paid") return json({ error: "Booking has already been paid" }, 409);
    if (verdict.reason === "not_awaiting_payment") return json({ error: "Booking is not awaiting payment" }, 409);
    return json({ mode: "pending_setup", reason: verdict.reason, message: verdict.message });
  }

  const isFull = verdict.choice === "full";
  const amountCents = Math.round(verdict.amountDollars * 100);

  // Strictly allowlist redirect origin from server env (no open redirect).
  const siteUrl = (Deno.env.get("SITE_URL") ?? "https://locdinwithfaith.oilgateai.com").replace(/\/+$/, "");
  const returnUrl = `${siteUrl}/book`;
  const saveCard = !isFull && Boolean(payload.saveCardOnFile);
  const label = isFull ? `Full payment - ${booking.service_name || "Appointment"}` : `Chair deposit - ${booking.service_name || "Appointment"}`;

  const params = new URLSearchParams();
  params.set("mode", "payment");
  params.set("success_url", `${returnUrl}?checkout=success&booking=${encodeURIComponent(bookingId)}`);
  params.set("cancel_url", `${returnUrl}?checkout=cancelled&booking=${encodeURIComponent(bookingId)}`);
  if (booking.client_email) params.set("customer_email", booking.client_email);
  params.set("line_items[0][price_data][currency]", "usd");
  params.set("line_items[0][price_data][product_data][name]", label.slice(0, 120));
  params.set("line_items[0][price_data][unit_amount]", String(amountCents));
  params.set("line_items[0][quantity]", "1");
  params.set("metadata[booking_id]", bookingId);
  params.set("metadata[payment_choice]", isFull ? "full" : "deposit");
  params.set("metadata[save_card]", saveCard ? "true" : "false");

  if (saveCard) {
    params.set("payment_intent_data[setup_future_usage]", "off_session");
    params.set("customer_creation", "always");
  }

  const idempotencyKey = buildCheckoutIdempotencyKey({
    bookingId,
    paymentChoice: verdict.choice,
    amountCents,
    saveCard,
  });

  try {
    const res = await fetch("https://api.stripe.com/v1/checkout/sessions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${stripeKey}`,
        "Content-Type": "application/x-www-form-urlencoded",
        "Idempotency-Key": idempotencyKey,
      },
      body: params.toString(),
    });
    const session = (await res.json()) as {
      id?: string;
      url?: string;
      error?: { message?: string; type?: string; code?: string };
    };
    if (!res.ok || !session.url) {
      console.error(
        "Stripe checkout creation failed:",
        buildStripeFailureLog({ status: res.status, error: session.error }),
      );
      return json(
        {
          mode: "error",
          message: "Unable to open card checkout right now. Your booking request is saved with Faith - no card was charged.",
        },
        502,
      );
    }

    if (session.id) {
      const { error: saveErr } = await adminClient
        .from("bookings")
        .update({ stripe_checkout_session_id: session.id })
        .eq("id", bookingId);
      if (saveErr && !isMissingPaymentColumnError(saveErr)) {
        console.error("Failed to record stripe_checkout_session_id:", saveErr.message);
      }
    }

    return json({ mode: "stripe_redirect", sessionId: session.id, url: session.url });
  } catch (err) {
    console.error("Stripe checkout exception:", buildStripeExceptionLog(err));
    return json(
      {
        mode: "error",
        message: "Unable to reach card checkout right now. Your booking request is saved with Faith - no card was charged.",
      },
      502,
    );
  }
}

if (
  typeof Deno !== "undefined" &&
  typeof Deno.serve === "function" &&
  (import.meta.main || typeof Deno.test !== "function")
) {
  Deno.serve(handleCreateBookingCheckoutRequest);
}
