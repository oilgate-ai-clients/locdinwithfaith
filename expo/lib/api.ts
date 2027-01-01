import type { Json } from "@/integrations/supabase/types";
import type { Busy } from "./availability";
import { phoenixDayKey } from "./availability";
import { BLOCK_NAME } from "./bookings";
import { BOOKING_STATUS_MIRROR_WARNING, type CheckoutSessionResult, resolveCheckoutInvokeResult } from "./checkout";
import { db, type BookingRow, type ClientPhotoRow, type ProfileRow, type ReviewRow, type SiteImageRow } from "./db";

export { BOOKING_STATUS_MIRROR_WARNING, type CheckoutSessionResult, resolveCheckoutInvokeResult };

// Every read and write the app makes against Faith's studio database, in one place.

function unwrap<T>(res: { data: T | null; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message);
  return res.data as T;
}

function check(res: { error: { message: string } | null }) {
  if (res.error) throw new Error(res.error.message);
}

/** The schedule guard's own refusals are already in plain words; anything else gets a plain line. */
export function plainError(error: unknown, fallback = "That could not be saved. Check your connection and try again."): string {
  const message = error instanceof Error ? error.message : "";
  const known = [
    "Appointment time is required for booking requests.",
    "Choose a future appointment time.",
    "Studio closed on this date.",
    "The full service must fit within studio hours at an available start time.",
    "This time is already confirmed. Choose another slot.",
    BOOKING_STATUS_MIRROR_WARNING,
  ];
  const exact = known.find((k) => message.includes(k));
  if (exact) return exact;
  const dynamic = [
    /Appointments require at least \d+ hours? notice\./,
    /Appointments can be booked up to \d+ days? ahead\./,
  ];
  for (const pattern of dynamic) {
    const match = message.match(pattern);
    if (match) return match[0];
  }
  return fallback;
}

/** Formats a phone string cleanly into E.164 for `tel:` / `sms:` dialing. */
export function dialNumber(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  if (!digits) return "";
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith("1")) return `+${digits}`;
  return `+${digits}`;
}

// ---- Anyone ------------------------------------------------------------------------------------------------------

/** Every setting this person may read: the public ones for visitors, all of them for a studio admin. */
export async function readSettings(): Promise<Record<string, string>> {
  const rows = unwrap(await db().from("site_settings").select("key,value"));
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}

/** Confirmed time on Faith's calendar for this month and the next two, which covers the booking window. */
export async function readBusy(now: number): Promise<Busy[]> {
  const [year, month] = phoenixDayKey(now).split("-").map(Number);
  const months = [0, 1, 2].map((i) => new Date(Date.UTC(year, month - 1 + i, 1)).toISOString().slice(0, 10));
  const results = await Promise.all(months.map((m) => db().rpc("booking_busy_intervals", { p_month: m })));
  const seen = new Set<string>();
  const busy: Busy[] = [];
  for (const res of results) {
    for (const row of unwrap(res)) {
      const id = `${row.starts_at}|${row.ends_at}`;
      if (seen.has(id)) continue;
      seen.add(id);
      busy.push({ start: Date.parse(row.starts_at), end: Date.parse(row.ends_at) });
    }
  }
  return busy;
}

export async function readApprovedReviews(): Promise<ReviewRow[]> {
  return unwrap(await db().from("reviews").select("*").eq("status", "approved").order("created_at", { ascending: false }).limit(50));
}

export async function readSiteImages(): Promise<SiteImageRow[]> {
  return unwrap(await db().from("site_images").select("*").order("updated_at", { ascending: true }));
}

const BOOKING_CLIENT_COLUMNS_LEGACY =
  "id,client_name,client_email,client_phone,service_name,duration_minutes,estimated_total,appointment_time,appointment_label,deposit_amount,status,source,notes,proof_path,proof_uploaded_at,confirmed_by,confirmed_at,created_at,cal_booking_uid,user_id,email_updates_opt_in,sms_updates_opt_in,sms_consent_at,client_change_request,client_change_requested_at,hair_photo_paths,hair_photo_received_at,hair_photo_reminded_at";

const BOOKING_CLIENT_COLUMNS = `${BOOKING_CLIENT_COLUMNS_LEGACY},payment_choice,amount_paid`;

function isMissingColumnError(error: { code?: string; message?: string } | null | undefined, columnPattern: RegExp): boolean {
  if (!error) return false;
  return error.code === "PGRST204" || error.code === "42703" || columnPattern.test(error.message ?? "");
}

/** Generates a 64-character lowercase hex access token for guest booking ownership verification. */
export function generateBookingAccessToken(): string {
  const bytes = new Uint8Array(32);
  const webCrypto = (globalThis as { crypto?: { getRandomValues?: (arr: Uint8Array) => Uint8Array } }).crypto;
  if (!webCrypto?.getRandomValues) {
    throw new Error("Secure random generator is unavailable.");
  }
  webCrypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export interface NewBooking {
  id: string;
  client_name: string;
  client_email: string;
  client_phone: string;
  service_name: string;
  duration_minutes: number;
  estimated_total: number;
  appointment_time: string;
  appointment_label: string;
  deposit_amount: number;
  payment_choice?: "deposit" | "full";
  amount_paid?: number;
  notes: string;
  email_updates_opt_in: boolean;
  sms_updates_opt_in: boolean;
  user_id?: string;
  booking_access_token_hash?: string | null;
}

/** A booking request, saved awaiting Faith's confirmation and deposit, the same way her website saves one. */
export async function createBooking(booking: NewBooking): Promise<void> {
  const row: Record<string, unknown> = {
    ...booking,
    status: "pending_deposit",
    source: "site_request",
    sms_consent_at: booking.sms_updates_opt_in ? new Date().toISOString() : null,
  };
  let res = await db().from("bookings").insert(row as never);
  if (
    res.error &&
    (row.payment_choice !== undefined || row.amount_paid !== undefined) &&
    isMissingColumnError(res.error, /payment_choice|amount_paid/i)
  ) {
    const { payment_choice: _pc, amount_paid: _ap, ...withoutPaymentLedger } = row;
    res = await db().from("bookings").insert(withoutPaymentLedger as never);
  }
  check(res);
}

/** Starts a real Stripe Checkout Session via Edge Function; degrades gracefully if live Stripe secret isn't set yet. */
export async function startBookingCheckout(input: {
  bookingId: string;
  paymentChoice: "deposit" | "full";
  saveCardOnFile: boolean;
  bookingAccessToken?: string;
}): Promise<CheckoutSessionResult> {
  try {
    const { data, error } = await db().functions.invoke("create-booking-checkout", { body: input });
    return await resolveCheckoutInvokeResult(data, error);
  } catch {
    return { mode: "error", message: "Unable to reach online card checkout right now. Your booking request is saved with Faith - no card was charged." };
  }
}

export interface BookingPaymentStatus {
  bookingId: string;
  status: string;
  paid: boolean;
  paymentChoice: "deposit" | "full" | null;
  amountPaidCents: number | null;
  paidAt: string | null;
  slotConflict: boolean;
}

/** Read-only server verification of booking payment status (authorized via signed-in JWT or guest bookingAccessToken). */
export async function checkBookingPaymentStatus(input: {
  bookingId: string;
  bookingAccessToken?: string;
}): Promise<BookingPaymentStatus | null> {
  try {
    const { data, error } = await db().functions.invoke("booking-payment-status", { body: input });
    if (error || !data) return null;
    const res = data as Partial<BookingPaymentStatus>;
    if (typeof res.bookingId !== "string" || typeof res.status !== "string") return null;
    return {
      bookingId: res.bookingId,
      status: res.status,
      paid: Boolean(res.paid),
      paymentChoice: res.paymentChoice === "deposit" || res.paymentChoice === "full" ? res.paymentChoice : null,
      amountPaidCents: typeof res.amountPaidCents === "number" ? res.amountPaidCents : null,
      paidAt: typeof res.paidAt === "string" ? res.paidAt : null,
      slotConflict: Boolean(res.slotConflict),
    };
  } catch {
    return null;
  }
}

export interface SignedBookingUpload {
  path: string;
  token: string;
  signedUrl: string;
}

/** Requests a short-lived signed upload URL for a booking photo or proof after verifying owner JWT or guest bookingAccessToken. */
export async function requestBookingUploadUrl(input: {
  bookingId: string;
  bucket: "hair-photos" | "deposit-proofs";
  fileExt: string;
  bookingAccessToken?: string;
}): Promise<SignedBookingUpload> {
  const { data, error } = await db().functions.invoke("create-booking-upload-url", { body: input });
  if (error || !data || typeof (data as Partial<SignedBookingUpload>).path !== "string" || typeof (data as Partial<SignedBookingUpload>).token !== "string") {
    throw new Error(error?.message || "Upload authorization could not be verified.");
  }
  return data as SignedBookingUpload;
}

/** Uploads a booking photo or proof using a signed upload URL (for guest bookings) or direct storage upload (for signed-in owners). */
export async function uploadBookingFile(input: {
  bookingId: string;
  bucket: "hair-photos" | "deposit-proofs";
  body: ArrayBuffer;
  contentType: string;
  fileExt?: string;
  bookingAccessToken?: string;
}): Promise<string> {
  const ext = (input.fileExt || (input.contentType.includes("png") ? "png" : input.contentType.includes("webp") ? "webp" : "jpg"))
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

  if (input.bookingAccessToken) {
    const signed = await requestBookingUploadUrl({
      bookingId: input.bookingId,
      bucket: input.bucket,
      fileExt: ext || "jpg",
      bookingAccessToken: input.bookingAccessToken,
    });
    check(
      await db()
        .storage.from(input.bucket)
        .uploadToSignedUrl(signed.path, signed.token, input.body, { contentType: input.contentType, upsert: false }),
    );
    return signed.path;
  }

  const storagePath = `${input.bookingId}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext || "jpg"}`;
  check(await db().storage.from(input.bucket).upload(storagePath, input.body, { contentType: input.contentType, upsert: false }));
  return storagePath;
}

export interface NotificationResult {
  email: "sent" | "skipped_unconfigured" | "skipped_opt_out" | "error";
  sms: "sent" | "skipped_unconfigured" | "skipped_opt_out" | "skipped_invalid_region" | "error";
}

/** Best-effort confirmation email/SMS trigger via Edge Function. Sends bookingId, type, optional Turnstile token, and optional guest bookingAccessToken; server reads recipient & opt-ins. */
export async function sendBookingNotification(input: {
  bookingId: string;
  type: "booking_received" | "booking_confirmed" | "paid_in_full" | "tip_and_review" | "reschedule";
  turnstileToken?: string;
  bookingAccessToken?: string;
}): Promise<NotificationResult> {
  try {
    const { data, error } = await db().functions.invoke("send-booking-notification", { body: input });
    if (error || !data) return { email: "skipped_unconfigured", sms: "skipped_unconfigured" };
    return data as NotificationResult;
  } catch {
    return { email: "skipped_unconfigured", sms: "skipped_unconfigured" };
  }
}

// ---- A signed-in client ------------------------------------------------------------------------------------------

export async function readMyBookings(userId: string): Promise<BookingRow[]> {
  const res = await db().from("bookings").select(BOOKING_CLIENT_COLUMNS).eq("user_id", userId).order("created_at", { ascending: false }).limit(200);
  if (res.error && isMissingColumnError(res.error, /payment_choice|amount_paid/i)) {
    const legacy = await db().from("bookings").select(BOOKING_CLIENT_COLUMNS_LEGACY).eq("user_id", userId).order("created_at", { ascending: false }).limit(200);
    return unwrap(legacy as { data: BookingRow[] | null; error: { message: string } | null });
  }
  return unwrap(res as { data: BookingRow[] | null; error: { message: string } | null });
}

export async function readMyProfile(userId: string): Promise<ProfileRow | null> {
  return unwrap(await db().from("client_profiles").select("*").eq("user_id", userId).maybeSingle());
}

export async function saveMyProfile(profile: Pick<ProfileRow, "user_id" | "full_name" | "phone" | "preferred_service" | "email_updates_opt_in" | "sms_updates_opt_in" | "sms_consent_at">): Promise<void> {
  check(await db().from("client_profiles").upsert({ ...profile, updated_at: new Date().toISOString() }, { onConflict: "user_id" }));
}

export async function requestChange(bookingId: string, note: string): Promise<boolean> {
  return Boolean(unwrap(await db().rpc("request_client_booking_change", { p_booking_id: bookingId, p_note: note })));
}

export async function readMyClientPhotos(userId: string): Promise<ClientPhotoRow[]> {
  return unwrap(await db().from("client_photos").select("*").eq("user_id", userId).order("created_at", { ascending: false }).limit(50));
}

export async function uploadClientPhoto(input: { userId: string; userEmail?: string; uri: string; contentType: string; caption?: string }): Promise<ClientPhotoRow> {
  const ext = input.contentType.includes("png") ? "png" : input.contentType.includes("webp") ? "webp" : "jpg";
  const storagePath = `${input.userId}/${Date.now()}.${ext}`;
  const body = await (await fetch(input.uri)).arrayBuffer();
  check(await db().storage.from("client-photos").upload(storagePath, body, { contentType: input.contentType, upsert: false }));
  return unwrap(
    await db()
      .from("client_photos")
      .insert({
        user_id: input.userId,
        user_email: input.userEmail ?? "",
        storage_path: storagePath,
        public_url: "",
        caption: (input.caption ?? "").trim().slice(0, 200),
      })
      .select("*")
      .single(),
  );
}

export async function clientPhotoSignedUrl(path: string): Promise<string> {
  return unwrap(await db().storage.from("client-photos").createSignedUrl(path, 300)).signedUrl;
}

// ---- Sign-in ------------------------------------------------------------------------------------------------------

export {
  buildOgIdAuthorizeUrl,
  DEFAULT_OGID_ANON_KEY,
  DEFAULT_OGID_SUPABASE_URL,
  exchangeOgIdPkceCode,
  parseOgIdCallbackUrl,
  signInOgIdWithPassword,
} from "./ogid";

export interface OgIdStudioExchange {
  tokenHash: string;
  type: "magiclink";
  email: string;
}

/**
 * Exchanges a verified OG-ID access token via `ogid-admin-session`, which checks live OG-ID
 * `crew:owner` membership, syncs verified owner claims, and returns a one-time magiclink token_hash.
 */
export async function exchangeOgIdTokenForStudioSession(ogIdAccessToken: string): Promise<OgIdStudioExchange> {
  const token = ogIdAccessToken.trim();
  if (!token) throw new Error("Oilgate ID sign-in expired or is missing.");
  const { data, error } = await db().functions.invoke("ogid-admin-session", {
    body: { access_token: token },
  });
  if (error) {
    const context = (error as { context?: { json?: () => Promise<unknown> } }).context;
    const payload =
      typeof context?.json === "function"
        ? ((await context.json().catch(() => null)) as { code?: string; error?: string } | null)
        : null;
    throw new Error(payload?.error || payload?.code || error.message || "Not authorized for Studio Admin.");
  }
  const body = data as { token_hash?: string; type?: string; email?: string; error?: string } | null;
  if (!body?.token_hash || !body?.email) {
    throw new Error(body?.error || "Could not create studio session.");
  }
  return {
    tokenHash: body.token_hash,
    type: "magiclink",
    email: body.email,
  };
}

let googleOn: boolean | undefined;

/** Whether the studio's Supabase project has Google sign-in switched on. Asked from its public auth settings. */
export async function readGoogleSignInOn(): Promise<boolean> {
  if (googleOn) return true;
  const url = process.env.EXPO_PUBLIC_SUPABASE_URL || "https://ibialnlmhcdinleajkud.supabase.co";
  const key = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY || "sb_publishable_Uu6KTW2t7ptj-xUihW2YnQ_PpdlOSzF";
  if (!url || !key) return false;
  const response = await fetch(`${url}/auth/v1/settings`, { headers: { apikey: key } });
  if (!response.ok) throw new Error("The sign-in settings could not be read.");
  const settings = (await response.json()) as { external?: { google?: boolean } };
  googleOn = settings.external?.google === true;
  return googleOn;
}

// ---- A studio admin ----------------------------------------------------------------------------------------------

export async function readIsAdmin(): Promise<boolean> {
  return Boolean(unwrap(await db().rpc("is_studio_admin")));
}

export async function readAdminEmailAllowed(email: string): Promise<boolean> {
  return Boolean(unwrap(await db().rpc("admin_email_allowed", { p_email: email })));
}

export async function readAllBookings(): Promise<BookingRow[]> {
  const res = await db().from("bookings").select(BOOKING_CLIENT_COLUMNS).order("created_at", { ascending: false }).limit(1000);
  if (res.error && isMissingColumnError(res.error, /payment_choice|amount_paid/i)) {
    const legacy = await db().from("bookings").select(BOOKING_CLIENT_COLUMNS_LEGACY).order("created_at", { ascending: false }).limit(1000);
    return unwrap(legacy as { data: BookingRow[] | null; error: { message: string } | null });
  }
  return unwrap(res as { data: BookingRow[] | null; error: { message: string } | null });
}

export async function updateBooking(
  id: string,
  patch: Partial<Pick<BookingRow, "status" | "confirmed_by" | "confirmed_at" | "appointment_time" | "appointment_label" | "notes" | "payment_choice" | "amount_paid">>,
): Promise<void> {
  let res = await db().from("bookings").update(patch).eq("id", id);
  if (
    res.error &&
    (patch.payment_choice !== undefined || patch.amount_paid !== undefined) &&
    isMissingColumnError(res.error, /payment_choice|amount_paid/i)
  ) {
    const { payment_choice: _pc, amount_paid: _ap, ...legacyPatch } = patch;
    res = await db().from("bookings").update(legacyPatch).eq("id", id);
  }
  check(res);
}

export async function deleteBooking(id: string): Promise<void> {
  check(await db().from("bookings").delete().eq("id", id));
}

/**
 * Time Faith is not available. It is saved as a confirmed entry on her calendar, so the website and the app both
 * leave it out of the times clients can pick. A new entry has to start as a request, then be confirmed.
 */
export async function createBlock(block: { id: string; adminEmail: string; start: number; label: string; minutes: number; reason: string }): Promise<void> {
  check(
    await db().from("bookings").insert({
      id: block.id,
      client_name: BLOCK_NAME,
      client_email: block.adminEmail,
      service_name: BLOCK_NAME,
      appointment_time: new Date(block.start).toISOString(),
      appointment_label: block.label,
      duration_minutes: block.minutes,
      deposit_amount: 0,
      estimated_total: 0,
      status: "pending_deposit",
      source: "manual_proof",
      notes: block.reason.slice(0, 500),
      email_updates_opt_in: false,
    }),
  );
  try {
    await updateBooking(block.id, { status: "confirmed", confirmed_by: block.adminEmail, confirmed_at: new Date().toISOString() });
  } catch (error) {
    // An unconfirmed block would sit in the request list as a client: take it back out.
    await deleteBooking(block.id).catch(() => undefined);
    throw error;
  }
}

export async function readProfiles(): Promise<ProfileRow[]> {
  return unwrap(await db().from("client_profiles").select("*").limit(1000));
}

export async function saveClientProfileAdmin(userId: string, patch: Partial<Pick<ProfileRow, "email_updates_opt_in" | "sms_updates_opt_in" | "sms_consent_at">>): Promise<void> {
  check(await db().from("client_profiles").update({ ...patch, updated_at: new Date().toISOString() }).eq("user_id", userId));
}

export async function readClientPhotos(): Promise<ClientPhotoRow[]> {
  return unwrap(await db().from("client_photos").select("*").order("created_at", { ascending: false }).limit(500));
}

export async function deleteClientPhoto(photo: Pick<ClientPhotoRow, "id" | "storage_path">): Promise<void> {
  check(await db().from("client_photos").delete().eq("id", photo.id));
  await db().storage.from("client-photos").remove([photo.storage_path]);
}

export async function readAllReviews(): Promise<ReviewRow[]> {
  return unwrap(await db().from("reviews").select("*").order("created_at", { ascending: false }).limit(500));
}

export async function setReviewStatus(id: string, status: "approved" | "rejected" | "pending", adminEmail: string): Promise<void> {
  check(await db().from("reviews").update({ status, reviewed_by: adminEmail, reviewed_at: new Date().toISOString() }).eq("id", id));
}

export async function saveSettings(values: Record<string, string>): Promise<void> {
  const now = new Date().toISOString();
  check(await db().from("site_settings").upsert(Object.entries(values).map(([key, value]) => ({ key, value, updated_at: now })), { onConflict: "key" }));
}

export async function readDecisionAnswers(): Promise<Record<string, unknown>> {
  const rows = unwrap(await db().from("decision_answers").select("question_key,answer"));
  return Object.fromEntries(rows.map((r) => [r.question_key, r.answer]));
}

export async function saveDecisionAnswer(questionKey: string, answer: NonNullable<Json>, updatedBy: string): Promise<void> {
  check(
    await db()
      .from("decision_answers")
      .upsert({ question_key: questionKey, answer, updated_by: updatedBy, updated_at: new Date().toISOString() }, { onConflict: "question_key" }),
  );
}

/** Uploads a picked photo to the studio's public photo storage and returns its address. */
export async function uploadSitePhoto(path: string, uri: string, contentType: string): Promise<string> {
  const body = await (await fetch(uri)).arrayBuffer();
  check(await db().storage.from("site-images").upload(path, body, { contentType, upsert: true }));
  return db().storage.from("site-images").getPublicUrl(path).data.publicUrl;
}

export async function saveSiteImage(slot: string, url: string): Promise<void> {
  check(await db().from("site_images").upsert({ slot, url, updated_at: new Date().toISOString() }, { onConflict: "slot" }));
}

export async function deleteSiteImage(slot: string): Promise<void> {
  check(await db().from("site_images").delete().eq("slot", slot));
}

export type CommVoicePreset = "bubbly_warm" | "luxury_chic" | "friendly_direct" | "custom";
export type CommEmojiLevel = "none" | "light" | "fun";

export interface PolishMessageInput {
  templateKey: string;
  channel: "email" | "sms";
  message: string;
  voicePreset?: CommVoicePreset;
  voiceInstructions?: string;
  emojiLevel?: CommEmojiLevel;
  includeTipReview?: boolean;
  includeReschedule?: boolean;
  signOff?: string;
  variationSeed?: string | number;
  toneHint?: string;
}

export interface PolishMessageResult {
  polished: string;
  source: "cloudflare_workers_ai" | "ai";
  model?: string;
  preservedPlaceholders?: number;
}

/**
 * Calls Faith's REAL live AI rewrite endpoint (/api/polish-message on Cloudflare Pages Functions + Workers AI).
 * Never falls back to fake hardcoded strings.
 */
export async function polishClientMessage(input: PolishMessageInput): Promise<PolishMessageResult> {
  const { data: sessionData } = await db().auth.getSession();
  const token = sessionData.session?.access_token;
  if (!token) {
    throw new Error("Please sign in as a studio admin to use live AI polish.");
  }

  const endpoint =
    typeof (globalThis as { location?: { origin?: string } }).location?.origin === "string"
      ? `${(globalThis as { location?: { origin?: string } }).location!.origin}/api/polish-message`
      : "https://locdinwithfaith.oilgateai.com/api/polish-message";

  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      ...input,
      variationSeed: input.variationSeed ?? `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    }),
  });

  const data = (await response.json().catch(() => ({}))) as {
    polished?: string;
    model?: string;
    source?: string;
    error?: string;
    preservedPlaceholders?: number;
  };

  if (!response.ok || typeof data.polished !== "string" || !data.polished.trim()) {
    throw new Error(data.error || `Live AI endpoint returned HTTP ${response.status}`);
  }

  return {
    polished: data.polished,
    source: data.source === "cloudflare_workers_ai" ? "cloudflare_workers_ai" : "ai",
    model: data.model,
    preservedPlaceholders: data.preservedPlaceholders,
  };
}
