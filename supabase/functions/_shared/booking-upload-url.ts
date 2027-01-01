// Shared signed upload URL handler for booking attachments (deposit-proofs & hair-photos).
// Pure Web Crypto / TypeScript (no Deno-only or Node-only imports) so it can be unit-tested directly.

import { authorizeBookingCaller, type BookingAuthRecord } from "./booking-auth.ts";

export type BookingUploadBucket = "deposit-proofs" | "hair-photos";

export interface BookingUploadRecord extends BookingAuthRecord {
  id: string;
  status: string;
}

export interface CreateSignedUploadUrlPayload {
  bookingId?: unknown;
  bucket?: unknown;
  filename?: unknown;
  fileExt?: unknown;
  bookingAccessToken?: unknown;
}

export interface SignedUploadUrlResult {
  path: string;
  token: string;
  signedUrl: string;
}

export interface CreateBookingUploadUrlDeps {
  loadBooking: (bookingId: string) => Promise<{ booking: BookingUploadRecord | null; error?: string | null }>;
  isStudioAdmin?: () => Promise<boolean>;
  createSignedUploadUrl: (
    bucket: BookingUploadBucket,
    path: string,
  ) => Promise<{ data: SignedUploadUrlResult | null; error?: string | null }>;
  callerUserId: string | null;
  nowMs?: number | (() => number);
  randomId?: () => string;
}

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const SAFE_FILENAME_RE = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,119}$/;
export const ALLOWED_IMAGE_EXT_RE = /\.(jpg|jpeg|png|webp|gif|heic|heif)$/i;
export const ALLOWED_IMAGE_EXTENSIONS: ReadonlySet<string> = new Set([
  "jpg",
  "jpeg",
  "png",
  "webp",
  "gif",
  "heic",
  "heif",
]);

export const ALLOWED_STATUSES_BY_BUCKET: Record<BookingUploadBucket, readonly string[]> = {
  "deposit-proofs": ["pending_deposit"],
  "hair-photos": ["pending_deposit", "confirmed"],
};

export function isAllowedBucket(value: unknown): value is BookingUploadBucket {
  return value === "deposit-proofs" || value === "hair-photos";
}

export function isValidUploadFilename(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (trimmed !== value) return false;
  if (!SAFE_FILENAME_RE.test(trimmed)) return false;
  if (trimmed.includes("..")) return false;
  if (!ALLOWED_IMAGE_EXT_RE.test(trimmed)) return false;
  return true;
}

export function normalizeUploadFileExt(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim().replace(/^\./, "").toLowerCase();
  if (!ALLOWED_IMAGE_EXTENSIONS.has(normalized)) return null;
  return normalized;
}

function defaultRandomId(): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function handleCreateBookingUploadUrl(
  payload: CreateSignedUploadUrlPayload | null | undefined,
  deps: CreateBookingUploadUrlDeps,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const bookingId = typeof payload?.bookingId === "string" ? payload.bookingId.trim() : "";
  if (!UUID_RE.test(bookingId)) {
    return { status: 400, body: { error: "Valid bookingId is required" } };
  }

  if (!isAllowedBucket(payload?.bucket)) {
    return { status: 400, body: { error: "Bucket must be deposit-proofs or hair-photos" } };
  }
  const bucket = payload.bucket;

  const currentNowMs = typeof deps.nowMs === "function" ? deps.nowMs() : (deps.nowMs ?? Date.now());
  let filename: string;
  if (payload?.filename !== undefined) {
    if (!isValidUploadFilename(payload.filename)) {
      return { status: 400, body: { error: "Valid image filename is required" } };
    }
    filename = payload.filename;
  } else if (payload?.fileExt !== undefined) {
    const ext = normalizeUploadFileExt(payload.fileExt);
    if (!ext) {
      return { status: 400, body: { error: "Valid image fileExt is required" } };
    }
    const randomPart = (deps.randomId ?? defaultRandomId)();
    const generated = `${currentNowMs}-${randomPart}.${ext}`;
    if (!isValidUploadFilename(generated)) {
      return { status: 400, body: { error: "Valid image filename is required" } };
    }
    filename = generated;
  } else {
    return { status: 400, body: { error: "Valid image filename or fileExt is required" } };
  }

  const { booking, error: loadErr } = await deps.loadBooking(bookingId);
  if (loadErr || !booking) {
    return { status: 404, body: { error: "Booking not found" } };
  }

  let authorized = false;
  const accessToken = typeof payload?.bookingAccessToken === "string" ? payload.bookingAccessToken : null;
  const authCheck = await authorizeBookingCaller({
    booking,
    callerUserId: deps.callerUserId,
    accessToken,
    nowMs: currentNowMs,
  });

  if (authCheck.ok) {
    authorized = true;
  } else if (deps.callerUserId && deps.isStudioAdmin) {
    authorized = await deps.isStudioAdmin();
  }

  if (!authorized) {
    const status = !authCheck.ok ? authCheck.status : 403;
    const error = !authCheck.ok ? authCheck.error : "Forbidden";
    return { status, body: { error } };
  }

  const allowedStatuses = ALLOWED_STATUSES_BY_BUCKET[bucket];
  if (!allowedStatuses.includes(booking.status)) {
    return { status: 409, body: { error: "Booking is not accepting uploads for this bucket" } };
  }

  const objectPath = `${booking.id}/${filename}`;
  const signed = await deps.createSignedUploadUrl(bucket, objectPath);
  if (signed.error || !signed.data?.token || !signed.data?.path) {
    return { status: 500, body: { error: "Unable to create signed upload URL" } };
  }

  return {
    status: 200,
    body: {
      path: signed.data.path,
      token: signed.data.token,
      signedUrl: signed.data.signedUrl,
    },
  };
}
