// Signed Upload URL Edge Function for Loc'd In with Faith
// Security-hardened:
//   - Accepts `{ bookingId, bucket, filename, bookingAccessToken? }`
//   - Validates bucket (`deposit-proofs` or `hair-photos`), UUID bookingId, and strict image filename
//   - Loads the booking server-side with SUPABASE_SERVICE_ROLE_KEY
//   - Verifies caller ownership via Authorization JWT (signed-in owner or studio admin) or
//     SHA-256 bookingAccessToken (guest bookings) via ../_shared/booking-auth.ts
//   - Enforces allowed booking statuses before issuing a single-use signed upload URL

import { createClient } from "npm:@supabase/supabase-js@2.120.1";
import { extractBearerToken, isMissingTokenColumnError } from "../_shared/booking-auth.ts";
import {
  handleCreateBookingUploadUrl,
  type BookingUploadRecord,
  type CreateSignedUploadUrlPayload,
} from "../_shared/booking-upload-url.ts";
import { isVerifiedCrewOwnerUser, type StudioAuthUserLike } from "../_shared/ogid-session.ts";
import { checkSlidingWindowRateLimit, rateLimitResponse } from "../_shared/rate-limit.ts";

import { buildEdgeHeaders, handleCorsPreflight, jsonResponse } from "../_shared/security-headers.ts";
const UPLOAD_URL_RATE_LIMIT_MAX_REQUESTS = 20;
const UPLOAD_URL_RATE_LIMIT_WINDOW_SECONDS = 15 * 60;



Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return handleCorsPreflight(req);
  const json = (body: unknown, status = 200) => jsonResponse(req, body, status);
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  const adminClient = supabaseUrl && serviceKey
    ? createClient(supabaseUrl, serviceKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      })
    : null;

  const rateCheck = await checkSlidingWindowRateLimit({
    req,
    scope: "create_booking_upload_url",
    maxRequests: UPLOAD_URL_RATE_LIMIT_MAX_REQUESTS,
    windowSeconds: UPLOAD_URL_RATE_LIMIT_WINDOW_SECONDS,
    rpcClient: adminClient,
  });
  if (!rateCheck.allowed) {
    return rateLimitResponse(buildEdgeHeaders(req),
      rateCheck.retryAfterSeconds,
      "Too many upload requests. Please try again later.",
    );
  }

  let payload: CreateSignedUploadUrlPayload;
  try {
    payload = await req.json();
  } catch {
    return json({ error: "Invalid JSON body" }, 400);
  }

  if (!adminClient) {
    return json({ error: "Server configuration incomplete" }, 500);
  }

  let callerUserId: string | null = null;
  let callerConfirmedEmail: string | null = null;
  let callerUser: StudioAuthUserLike | null = null;
  const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
  const bearerJwt = extractBearerToken(req.headers.get("Authorization"));
  if (bearerJwt) {
    const { data: authData, error: authErr } = await adminClient.auth.getUser(bearerJwt);
    if (!authErr && authData?.user?.id) {
      callerUserId = authData.user.id;
      callerUser = authData.user as unknown as StudioAuthUserLike;
      if (authData.user.email && authData.user.email_confirmed_at) {
        callerConfirmedEmail = authData.user.email.trim().toLowerCase();
      }
    }
  }

  const result = await handleCreateBookingUploadUrl(payload, {
    callerUserId,
    loadBooking: async (bookingId) => {
      const baseColumns = "id, user_id, status";
      const fullColumns = `${baseColumns}, booking_access_token_hash, booking_access_token_expires_at`;

      let { data: booking, error: loadErr } = await adminClient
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
        booking = legacy.data
          ? { ...legacy.data, booking_access_token_hash: null, booking_access_token_expires_at: null }
          : null;
      }

      if (loadErr || !booking) {
        return { booking: null, error: loadErr?.message ?? "Booking not found" };
      }

      return { booking: booking as BookingUploadRecord };
    },
    isStudioAdmin: async () => {
      if (!bearerJwt || !callerUserId) return false;
      if (supabaseAnonKey) {
        const callerClient = createClient(supabaseUrl, supabaseAnonKey, {
          global: { headers: { Authorization: `Bearer ${bearerJwt}` } },
          auth: { persistSession: false, autoRefreshToken: false },
        });
        const { data: isAdmin, error: rpcErr } = await callerClient.rpc("is_studio_admin");
        if (!rpcErr && isAdmin === true) return true;
      }
      if (isVerifiedCrewOwnerUser(callerUser)) return true;
      if (!callerConfirmedEmail) return false;
      const { data, error } = await adminClient.from("studio_admins").select("email");
      if (error || !data) return false;
      return data.some(
        (row: { email?: string | null }) => String(row.email ?? "").trim().toLowerCase() === callerConfirmedEmail,
      );
    },
    createSignedUploadUrl: async (bucket, path) => {
      const { data, error } = await adminClient.storage.from(bucket).createSignedUploadUrl(path);
      if (error || !data) {
        console.error("Signed upload URL creation failed:", bucket, error?.message);
        return { data: null, error: error?.message ?? "Failed to create signed upload URL" };
      }
      return {
        data: {
          path: data.path ?? path,
          token: data.token,
          signedUrl: data.signedUrl,
        },
      };
    },
  });

  return json(result.body, result.status);
});
