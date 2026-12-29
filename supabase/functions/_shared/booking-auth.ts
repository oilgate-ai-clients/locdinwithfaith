// Shared booking ownership and guest access token verification for Edge Functions and unit tests.
// Pure Web Crypto API (no Deno-only or Node-only imports).

export const GUEST_ACCESS_TOKEN_TTL_DAYS = 7;
export const GUEST_ACCESS_TOKEN_TTL_MS = GUEST_ACCESS_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000;

export interface BookingAuthRecord {
  user_id: string | null;
  booking_access_token_hash: string | null;
  booking_access_token_expires_at: string | null;
  created_at?: string | null;
}

export function isMissingTokenColumnError(
  err: { code?: string | null; message?: string | null } | null | undefined,
): boolean {
  if (!err) return false;
  if (err.code === "42703" || err.code === "PGRST204") return true;
  return /booking_access_token_(hash|expires_at)/i.test(err.message ?? "");
}

export function extractBearerToken(authHeader: string | null | undefined): string | null {
  if (!authHeader) return null;
  const match = authHeader.trim().match(/^Bearer\s+(.+)$/i);
  const token = match?.[1]?.trim() ?? "";
  return token.length > 0 ? token : null;
}

export async function sha256Hex(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function authorizeBookingCaller(input: {
  booking: BookingAuthRecord;
  callerUserId: string | null;
  accessToken: string | null;
  nowMs?: number;
}): Promise<{ ok: true } | { ok: false; status: 401 | 403; error: string }> {
  const { booking, callerUserId, accessToken } = input;
  const nowMs = input.nowMs ?? Date.now();

  if (booking.user_id) {
    if (!callerUserId) return { ok: false, status: 401, error: "Sign in required for this booking" };
    if (callerUserId !== booking.user_id) return { ok: false, status: 403, error: "Forbidden" };
    return { ok: true };
  }

  // Legacy/tokenless guest bookings (created before site rollout or before DB migration)
  // are bounded to the 7-day guest access window so expired or undated rows cannot be reused.
  if (!booking.booking_access_token_hash) {
    const createdAtMs = Date.parse(booking.created_at ?? "");
    if (!Number.isFinite(createdAtMs) || nowMs - createdAtMs >= GUEST_ACCESS_TOKEN_TTL_MS) {
      return { ok: false, status: 403, error: "Booking access token required or expired" };
    }
    return { ok: true };
  }

  const token = (accessToken ?? "").trim();
  if (!/^[0-9a-f]{64}$/i.test(token)) {
    return { ok: false, status: 403, error: "Valid booking access token required" };
  }
  const expiresAtMs = Date.parse(booking.booking_access_token_expires_at ?? "");
  if (!Number.isFinite(expiresAtMs) || expiresAtMs <= nowMs) {
    return { ok: false, status: 403, error: "Booking access token expired" };
  }
  const providedHash = await sha256Hex(token.toLowerCase());
  if (!constantTimeEqual(providedHash, booking.booking_access_token_hash.toLowerCase())) {
    return { ok: false, status: 403, error: "Invalid booking access token" };
  }
  return { ok: true };
}
