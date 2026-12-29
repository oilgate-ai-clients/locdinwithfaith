// Core request handler for create-booking-upload-url Edge Function.
// Pure Web Standard APIs so it can be tested directly under both Deno and Bun.

import {
  authorizeBookingCaller,
  extractBearerToken,
  isMissingTokenColumnError,
  type BookingAuthRecord,
} from "../_shared/booking-auth.ts";

export const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ALLOWED_BUCKETS = new Set(["hair-photos", "deposit-proofs"]);
const ALLOWED_EXTENSIONS = new Set(["jpg", "jpeg", "png", "webp", "gif", "heic", "heif"]);

const ALLOWED_STATUSES_BY_BUCKET: Record<string, string[]> = {
  "deposit-proofs": ["pending_deposit"],
  "hair-photos": ["pending_deposit", "confirmed"],
};

interface BookingUploadRow extends BookingAuthRecord {
  id: string;
  status: string;
}

export interface UploadSupabaseClientLike {
  auth: {
    getUser: (jwt: string) => Promise<{
      data: { user: { id: string; email?: string | null } | null };
      error: { message?: string } | null;
    }>;
  };
  from: (table: string) => {
    select: (columns: string) => {
      eq: (col: string, val: string) => {
        maybeSingle: () => Promise<{
          data: Record<string, unknown> | null;
          error: { code?: string | null; message?: string | null } | null;
        }>;
      };
    };
  };
  storage: {
    from: (bucket: string) => {
      createSignedUploadUrl: (path: string) => Promise<{
        data: { signedUrl: string; token: string; path: string } | null;
        error: { message?: string } | null;
      }>;
    };
  };
}

export interface HandlerDeps {
  createAdminClient: (url: string, serviceKey: string) => UploadSupabaseClientLike;
  getEnv: (key: string) => string | undefined;
  nowMs?: () => number;
  randomId?: () => string;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function defaultRandomId(): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function handleRequest(req: Request, deps: HandlerDeps): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  let payload: {
    bookingId?: string;
    bucket?: string;
    fileExt?: string;
    bookingAccessToken?: string;
  };
  try {
    payload = await req.json();
  } catch {
    return json({ error: "Invalid JSON body" }, 400);
  }

  const bookingId = String(payload.bookingId ?? "").trim().toLowerCase();
  if (!UUID_RE.test(bookingId)) {
    return json({ error: "Valid bookingId is required" }, 400);
  }

  const bucket = String(payload.bucket ?? "").trim();
  if (!ALLOWED_BUCKETS.has(bucket)) {
    return json({ error: "Unsupported upload bucket" }, 400);
  }

  const rawExt = String(payload.fileExt ?? "jpg").trim().toLowerCase().replace(/^\./, "");
  if (!ALLOWED_EXTENSIONS.has(rawExt)) {
    return json({ error: "Unsupported image file type" }, 400);
  }

  const supabaseUrl = deps.getEnv("SUPABASE_URL") ?? "";
  const serviceKey = deps.getEnv("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!supabaseUrl || !serviceKey) {
    return json({ error: "Server configuration incomplete" }, 500);
  }

  const adminClient = deps.createAdminClient(supabaseUrl, serviceKey);
  const baseColumns = "id, user_id, status";
  const fullColumns = `${baseColumns}, booking_access_token_hash, booking_access_token_expires_at`;

  let { data: bookingRaw, error: loadErr } = await adminClient
    .from("bookings")
    .select(fullColumns)
    .eq("id", bookingId)
    .maybeSingle();

  if (loadErr && isMissingTokenColumnError(loadErr)) {
    const legacy = await adminClient
      .from("bookings")
      .select(baseColumns)
      .eq("id", bookingId)
      .maybeSingle();
    loadErr = legacy.error;
    bookingRaw = legacy.data
      ? { ...legacy.data, booking_access_token_hash: null, booking_access_token_expires_at: null }
      : null;
  }

  if (loadErr || !bookingRaw) {
    return json({ error: "Booking not found" }, 404);
  }

  const booking = bookingRaw as unknown as BookingUploadRow;
  const allowedStatuses = ALLOWED_STATUSES_BY_BUCKET[bucket] ?? [];
  if (!allowedStatuses.includes(booking.status)) {
    return json({ error: "Booking status does not allow this upload" }, 409);
  }

  let callerUserId: string | null = null;
  let callerEmail: string | null = null;
  const bearerJwt = extractBearerToken(req.headers.get("Authorization"));
  if (bearerJwt) {
    const { data: authData, error: authErr } = await adminClient.auth.getUser(bearerJwt);
    if (!authErr && authData?.user?.id) {
      callerUserId = authData.user.id;
      callerEmail = typeof authData.user.email === "string" ? authData.user.email.trim().toLowerCase() : null;
    }
  }

  const nowMs = deps.nowMs ? deps.nowMs() : Date.now();
  const authCheck = await authorizeBookingCaller({
    booking,
    callerUserId,
    accessToken: typeof payload.bookingAccessToken === "string" ? payload.bookingAccessToken : null,
    nowMs,
  });

  if (!authCheck.ok) {
    let isAdmin = false;
    if (callerEmail) {
      const adminLookup = await adminClient
        .from("studio_admins")
        .select("email")
        .eq("email", callerEmail)
        .maybeSingle();
      isAdmin = Boolean(!adminLookup.error && adminLookup.data?.email);
    }
    if (!isAdmin) {
      return json({ error: authCheck.error }, authCheck.status);
    }
  }

  const randomPart = (deps.randomId ?? defaultRandomId)();
  const objectPath = `${bookingId}/${nowMs}-${randomPart}.${rawExt}`;

  const { data: signed, error: signErr } = await adminClient.storage
    .from(bucket)
    .createSignedUploadUrl(objectPath);

  if (signErr || !signed?.token || !signed?.path) {
    return json({ error: "Unable to create upload URL" }, 502);
  }

  return json({
    path: signed.path,
    token: signed.token,
    signedUrl: signed.signedUrl,
  });
}
