// Read-only booking payment status handler for Loc'd In with Faith.
// Authorizes callers via authorizeBookingCaller (signed-in user JWT or guest SHA-256 bookingAccessToken)
// and returns ONLY non-PII payment verification fields so /book?checkout=success never trusts raw URL params.

import {
  authorizeBookingCaller,
  extractBearerToken,
  type BookingAuthRecord,
} from "../_shared/booking-auth.ts";
import {
  checkSlidingWindowRateLimit,
  rateLimitResponse,
  type RateLimitRpcClient,
  type SlidingWindowStore,
} from "../_shared/rate-limit.ts";

const PAYMENT_STATUS_RATE_LIMIT_MAX_REQUESTS = 30;
const PAYMENT_STATUS_RATE_LIMIT_WINDOW_SECONDS = 15 * 60;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isMissingPaymentColumnError(
  err: { code?: string | null; message?: string | null } | null | undefined,
): boolean {
  if (!err) return false;
  if (err.code === "42703" || err.code === "PGRST204") return true;
  return /paid_at|payment_choice|amount_paid_cents|payment_slot_conflict/i.test(err.message ?? "");
}

export interface PaymentStatusBookingRow extends BookingAuthRecord {
  id: string;
  status: string;
  paid_at?: string | null;
  payment_choice?: "deposit" | "full" | null;
  amount_paid_cents?: number | null;
  payment_slot_conflict?: boolean | null;
}

export interface PaymentStatusAdminClient {
  auth: {
    getUser: (jwt: string) => Promise<{ data: { user?: { id?: string } | null } | null; error: { message?: string } | null }>;
  };
  from: (table: string) => {
    select: (columns: string) => {
      eq: (column: string, value: string) => {
        maybeSingle: () => Promise<{
          data: PaymentStatusBookingRow | null;
          error: { code?: string; message?: string } | null;
        }>;
      };
    };
  };
  rpc?: RateLimitRpcClient["rpc"];
}

export interface BookingPaymentStatusDeps {
  createClient: (url: string, key: string) => PaymentStatusAdminClient;
  getEnv?: (key: string) => string | undefined;
  nowMs?: () => number;
  rateLimitStore?: SlidingWindowStore;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function defaultGetEnv(key: string): string | undefined {
  const denoEnv = (globalThis as { Deno?: { env?: { get?: (k: string) => string | undefined } } }).Deno?.env;
  if (denoEnv?.get) return denoEnv.get(key);
  const procEnv = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
  return procEnv?.[key];
}

export async function handleBookingPaymentStatusRequest(
  req: Request,
  deps: BookingPaymentStatusDeps,
): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  let payload: { bookingId?: string; bookingAccessToken?: string };
  try {
    payload = await req.json();
  } catch {
    return json({ error: "Invalid JSON body" }, 400);
  }

  const bookingId = String(payload.bookingId ?? "").trim();
  if (!UUID_RE.test(bookingId)) {
    return json({ error: "Valid bookingId is required" }, 400);
  }

  const getEnv = deps.getEnv ?? defaultGetEnv;
  const supabaseUrl = (getEnv("SUPABASE_URL") ?? "").trim();
  const serviceKey = (getEnv("SUPABASE_SERVICE_ROLE_KEY") ?? "").trim();
  if (!supabaseUrl || !serviceKey) {
    return json({ error: "Server configuration incomplete" }, 500);
  }

  const adminClient = deps.createClient(supabaseUrl, serviceKey);

  const rateCheck = await checkSlidingWindowRateLimit({
    req,
    scope: "booking_payment_status",
    maxRequests: PAYMENT_STATUS_RATE_LIMIT_MAX_REQUESTS,
    windowSeconds: PAYMENT_STATUS_RATE_LIMIT_WINDOW_SECONDS,
    rpcClient: typeof adminClient.rpc === "function" ? (adminClient as RateLimitRpcClient) : null,
    fallbackStore: deps.rateLimitStore,
    nowMs: deps.nowMs ? deps.nowMs() : undefined,
  });
  if (!rateCheck.allowed) {
    return rateLimitResponse(
      corsHeaders,
      rateCheck.retryAfterSeconds,
      "Too many payment status requests. Please try again later.",
    );
  }

  const tokenColumns = "id, user_id, status, booking_access_token_hash, booking_access_token_expires_at";
  const fullColumns = `${tokenColumns}, paid_at, payment_choice, amount_paid_cents, payment_slot_conflict`;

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
      ? {
          ...withoutPayment.data,
          paid_at: null,
          payment_choice: null,
          amount_paid_cents: null,
          payment_slot_conflict: false,
        }
      : null;
  }

  if (loadErr) {
    console.error("Failed to load booking payment status:", loadErr.code, loadErr.message);
    return json({ error: "Unable to load booking" }, 500);
  }

  if (!booking) {
    return json({ error: "Booking not found" }, 404);
  }

  let callerUserId: string | null = null;
  const bearerJwt = extractBearerToken(req.headers.get("Authorization"));
  if (bearerJwt) {
    const { data: authData, error: authErr } = await adminClient.auth.getUser(bearerJwt);
    if (!authErr && authData?.user?.id) {
      callerUserId = authData.user.id;
    }
  }

  const authCheck = await authorizeBookingCaller({
    booking,
    callerUserId,
    accessToken: typeof payload.bookingAccessToken === "string" ? payload.bookingAccessToken : null,
    nowMs: deps.nowMs ? deps.nowMs() : undefined,
  });
  if (!authCheck.ok) {
    return json({ error: authCheck.error }, authCheck.status);
  }

  return json({
    bookingId: booking.id,
    status: booking.status,
    paid: Boolean(booking.paid_at) || booking.status === "confirmed",
    paymentChoice: booking.payment_choice ?? null,
    amountPaidCents: typeof booking.amount_paid_cents === "number" ? booking.amount_paid_cents : null,
    paidAt: booking.paid_at ?? null,
    slotConflict: Boolean(booking.payment_slot_conflict),
  });
}
