import { describe, expect, test } from "bun:test";
import { sha256Hex } from "../../supabase/functions/_shared/booking-auth";
import {
  handleCreateBookingUploadUrl,
  isValidUploadFilename,
  normalizeUploadFileExt,
  type BookingUploadBucket,
  type BookingUploadRecord,
} from "../../supabase/functions/_shared/booking-upload-url";

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";
const ADMIN_USER = "33333333-3333-4333-8333-333333333333";
const BOOKING_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const VALID_TOKEN = "a".repeat(64);
const WRONG_TOKEN = "b".repeat(64);
const NOW_MS = Date.parse("2026-12-29T12:00:00.000Z");
const FUTURE_EXPIRY = new Date(NOW_MS + 7 * 24 * 60 * 60 * 1000).toISOString();
const PAST_EXPIRY = new Date(NOW_MS - 60 * 1000).toISOString();

function makeDeps(
  booking: BookingUploadRecord | null,
  overrides: Partial<{
    callerUserId: string | null;
    isStudioAdmin: () => Promise<boolean>;
    signError: string | null;
    onSign: (bucket: BookingUploadBucket, path: string) => void;
    randomId: () => string;
  }> = {},
) {
  return {
    callerUserId: overrides.callerUserId ?? null,
    nowMs: NOW_MS,
    randomId: overrides.randomId,
    loadBooking: async () => ({ booking }),
    isStudioAdmin: overrides.isStudioAdmin,
    createSignedUploadUrl: async (bucket: BookingUploadBucket, path: string) => {
      overrides.onSign?.(bucket, path);
      if (overrides.signError) {
        return { data: null, error: overrides.signError };
      }
      return {
        data: {
          path,
          token: "signed-upload-token-123",
          signedUrl: `https://example.supabase.co/storage/v1/upload/sign/${bucket}/${path}?token=signed-upload-token-123`,
        },
      };
    },
  };
}

describe("create-booking-upload-url handler", () => {
  test("validates bookingId, bucket, and strict image filename (rejects path traversal and non-image extensions)", async () => {
    const booking: BookingUploadRecord = {
      id: BOOKING_ID,
      user_id: USER_A,
      status: "pending_deposit",
      booking_access_token_hash: null,
      booking_access_token_expires_at: null,
    };

    let signedCalled = false;
    const deps = makeDeps(booking, {
      callerUserId: USER_A,
      onSign: () => {
        signedCalled = true;
      },
    });

    // Invalid bookingId
    const badId = await handleCreateBookingUploadUrl(
      { bookingId: "not-a-uuid", bucket: "hair-photos", filename: "photo.jpg" },
      deps,
    );
    expect(badId.status).toBe(400);

    // Invalid bucket
    const badBucket = await handleCreateBookingUploadUrl(
      { bookingId: BOOKING_ID, bucket: "client-photos", filename: "photo.jpg" },
      deps,
    );
    expect(badBucket.status).toBe(400);

    // Path traversal, nested path, hidden dotfile, and disallowed extensions
    for (const badName of [
      "",
      "../escape.jpg",
      "sub/photo.jpg",
      "photo..jpg",
      ".hidden.jpg",
      "script.svg",
      "payload.html",
      "archive.zip",
      "photo.jpg ",
      "a".repeat(120) + ".jpg",
    ]) {
      expect(isValidUploadFilename(badName)).toBe(false);
      const res = await handleCreateBookingUploadUrl(
        { bookingId: BOOKING_ID, bucket: "hair-photos", filename: badName },
        deps,
      );
      expect(res.status).toBe(400);
    }

    expect(signedCalled).toBe(false);
  });

  test("accepts normalized fileExt payloads and rejects missing or disallowed fileExt and invalid filename alongside fileExt", async () => {
    const tokenHash = await sha256Hex(VALID_TOKEN);
    const guestBooking: BookingUploadRecord = {
      id: BOOKING_ID,
      user_id: null,
      status: "pending_deposit",
      booking_access_token_hash: tokenHash,
      booking_access_token_expires_at: FUTURE_EXPIRY,
    };

    // Valid extensions including uppercase, whitespace, and optional single leading dot
    for (const [rawExt, expectedExt] of [
      ["jpg", "jpg"],
      ["JPEG", "jpeg"],
      [" .png ", "png"],
      [".WebP", "webp"],
      ["gif", "gif"],
      ["HEIC", "heic"],
      [" .heif", "heif"],
    ] as const) {
      expect(normalizeUploadFileExt(rawExt)).toBe(expectedExt);
      let signedPath: string | null = null;
      const res = await handleCreateBookingUploadUrl(
        {
          bookingId: BOOKING_ID,
          bucket: "hair-photos",
          fileExt: rawExt,
          bookingAccessToken: VALID_TOKEN,
        },
        makeDeps(guestBooking, {
          randomId: () => "deadbeef1234",
          onSign: (_bucket, path) => {
            signedPath = path;
          },
        }),
      );
      expect(res.status).toBe(200);
      expect(signedPath).toBe(`${BOOKING_ID}/${NOW_MS}-deadbeef1234.${expectedExt}`);
      expect(res.body.path).toBe(`${BOOKING_ID}/${NOW_MS}-deadbeef1234.${expectedExt}`);
    }

    // Default crypto.getRandomValues hex randomId
    const defaultRandRes = await handleCreateBookingUploadUrl(
      {
        bookingId: BOOKING_ID,
        bucket: "deposit-proofs",
        fileExt: "jpg",
        bookingAccessToken: VALID_TOKEN,
      },
      makeDeps(guestBooking),
    );
    expect(defaultRandRes.status).toBe(200);
    expect(String(defaultRandRes.body.path)).toMatch(new RegExp(`^${BOOKING_ID}/${NOW_MS}-[0-9a-f]{12}\\.jpg$`));

    // Disallowed extensions, double leading dot, missing both fields, and invalid filename alongside valid fileExt
    let signedCalled = false;
    const rejectingDeps = makeDeps(guestBooking, {
      onSign: () => {
        signedCalled = true;
      },
    });

    for (const badExt of ["", ".", "..jpg", "html", "svg", "zip", "pdf", "jpg/../../x", 123, null]) {
      expect(normalizeUploadFileExt(badExt)).toBeNull();
      const res = await handleCreateBookingUploadUrl(
        {
          bookingId: BOOKING_ID,
          bucket: "hair-photos",
          fileExt: badExt,
          bookingAccessToken: VALID_TOKEN,
        },
        rejectingDeps,
      );
      expect(res.status).toBe(400);
    }

    const missingBoth = await handleCreateBookingUploadUrl(
      { bookingId: BOOKING_ID, bucket: "hair-photos", bookingAccessToken: VALID_TOKEN },
      rejectingDeps,
    );
    expect(missingBoth.status).toBe(400);

    const badFilenameWithGoodExt = await handleCreateBookingUploadUrl(
      {
        bookingId: BOOKING_ID,
        bucket: "hair-photos",
        filename: "../escape.jpg",
        fileExt: "jpg",
        bookingAccessToken: VALID_TOKEN,
      },
      rejectingDeps,
    );
    expect(badFilenameWithGoodExt.status).toBe(400);
    expect(signedCalled).toBe(false);
  });

  test("returns 404 when booking does not exist", async () => {
    const res = await handleCreateBookingUploadUrl(
      { bookingId: BOOKING_ID, bucket: "hair-photos", filename: "hair-1.jpg" },
      makeDeps(null, { callerUserId: USER_A }),
    );
    expect(res.status).toBe(404);
  });

  test("tokenized guest booking: returns 403 on missing, malformed, wrong, or expired token and 200 on valid token", async () => {
    const tokenHash = await sha256Hex(VALID_TOKEN);
    const guestBooking: BookingUploadRecord = {
      id: BOOKING_ID,
      user_id: null,
      status: "pending_deposit",
      booking_access_token_hash: tokenHash,
      booking_access_token_expires_at: FUTURE_EXPIRY,
    };

    let signedCalled = false;
    for (const badToken of [undefined, "", "short", "z".repeat(64), WRONG_TOKEN]) {
      const res = await handleCreateBookingUploadUrl(
        {
          bookingId: BOOKING_ID,
          bucket: "deposit-proofs",
          filename: "proof.png",
          bookingAccessToken: badToken,
        },
        makeDeps(guestBooking, {
          onSign: () => {
            signedCalled = true;
          },
        }),
      );
      expect(res.status).toBe(403);
    }

    // Expired guest token
    const expiredRes = await handleCreateBookingUploadUrl(
      {
        bookingId: BOOKING_ID,
        bucket: "deposit-proofs",
        filename: "proof.png",
        bookingAccessToken: VALID_TOKEN,
      },
      makeDeps(
        { ...guestBooking, booking_access_token_expires_at: PAST_EXPIRY },
        {
          onSign: () => {
            signedCalled = true;
          },
        },
      ),
    );
    expect(expiredRes.status).toBe(403);
    expect(signedCalled).toBe(false);

    // Valid unexpired guest token
    let signedBucket: BookingUploadBucket | null = null;
    let signedPath: string | null = null;
    const okRes = await handleCreateBookingUploadUrl(
      {
        bookingId: BOOKING_ID,
        bucket: "deposit-proofs",
        filename: "proof.png",
        bookingAccessToken: VALID_TOKEN,
      },
      makeDeps(guestBooking, {
        onSign: (bucket, path) => {
          signedBucket = bucket;
          signedPath = path;
        },
      }),
    );
    expect(okRes.status).toBe(200);
    expect(signedBucket).toBe("deposit-proofs");
    expect(signedPath).toBe(`${BOOKING_ID}/proof.png`);
    expect(okRes.body.path).toBe(`${BOOKING_ID}/proof.png`);
    expect(okRes.body.token).toBe("signed-upload-token-123");
  });

  test("signed-in booking: returns 401 unauthenticated, 403 cross-user, 200 owner, and 200 studio admin", async () => {
    const ownedBooking: BookingUploadRecord = {
      id: BOOKING_ID,
      user_id: USER_A,
      status: "confirmed",
      booking_access_token_hash: null,
      booking_access_token_expires_at: null,
    };

    const unauth = await handleCreateBookingUploadUrl(
      { bookingId: BOOKING_ID, bucket: "hair-photos", filename: "hair.webp" },
      makeDeps(ownedBooking, { callerUserId: null }),
    );
    expect(unauth.status).toBe(401);

    const wrongUser = await handleCreateBookingUploadUrl(
      { bookingId: BOOKING_ID, bucket: "hair-photos", filename: "hair.webp" },
      makeDeps(ownedBooking, { callerUserId: USER_B, isStudioAdmin: async () => false }),
    );
    expect(wrongUser.status).toBe(403);

    const ownerOk = await handleCreateBookingUploadUrl(
      { bookingId: BOOKING_ID, bucket: "hair-photos", filename: "hair.webp" },
      makeDeps(ownedBooking, { callerUserId: USER_A }),
    );
    expect(ownerOk.status).toBe(200);
    expect(ownerOk.body.path).toBe(`${BOOKING_ID}/hair.webp`);

    const adminOk = await handleCreateBookingUploadUrl(
      { bookingId: BOOKING_ID, bucket: "hair-photos", filename: "hair.webp" },
      makeDeps(ownedBooking, { callerUserId: ADMIN_USER, isStudioAdmin: async () => true }),
    );
    expect(adminOk.status).toBe(200);
  });

  test("enforces allowed booking statuses per bucket and fails closed on tokenless guest bookings", async () => {
    const tokenlessGuest: BookingUploadRecord = {
      id: BOOKING_ID,
      user_id: null,
      status: "pending_deposit",
      booking_access_token_hash: null,
      booking_access_token_expires_at: null,
    };

    // Unauthenticated tokenless guest booking fails closed with 403
    const unauthTokenless = await handleCreateBookingUploadUrl(
      { bookingId: BOOKING_ID, bucket: "deposit-proofs", filename: "legacy-proof.jpg" },
      makeDeps(tokenlessGuest),
    );
    expect(unauthTokenless.status).toBe(403);

    // Studio admin retains access on tokenless bookings
    const adminTokenless = await handleCreateBookingUploadUrl(
      { bookingId: BOOKING_ID, bucket: "deposit-proofs", filename: "legacy-proof.jpg" },
      makeDeps(tokenlessGuest, { callerUserId: ADMIN_USER, isStudioAdmin: async () => true }),
    );
    expect(adminTokenless.status).toBe(200);

    // Confirmed booking rejects deposit-proofs (409) but allows hair-photos (200)
    const confirmedBooking: BookingUploadRecord = {
      ...tokenlessGuest,
      user_id: USER_A,
      status: "confirmed",
    };
    const depositOnConfirmed = await handleCreateBookingUploadUrl(
      { bookingId: BOOKING_ID, bucket: "deposit-proofs", filename: "proof.png" },
      makeDeps(confirmedBooking, { callerUserId: USER_A }),
    );
    expect(depositOnConfirmed.status).toBe(409);

    const hairOnConfirmed = await handleCreateBookingUploadUrl(
      { bookingId: BOOKING_ID, bucket: "hair-photos", filename: "hair.heic" },
      makeDeps(confirmedBooking, { callerUserId: USER_A }),
    );
    expect(hairOnConfirmed.status).toBe(200);

    // Terminal statuses reject both buckets with 409
    for (const terminalStatus of ["completed", "cancelled", "no_show"]) {
      const terminalBooking: BookingUploadRecord = {
        ...confirmedBooking,
        status: terminalStatus,
      };
      const resDeposit = await handleCreateBookingUploadUrl(
        { bookingId: BOOKING_ID, bucket: "deposit-proofs", filename: "proof.png" },
        makeDeps(terminalBooking, { callerUserId: USER_A }),
      );
      expect(resDeposit.status).toBe(409);

      const resHair = await handleCreateBookingUploadUrl(
        { bookingId: BOOKING_ID, bucket: "hair-photos", filename: "hair.jpg" },
        makeDeps(terminalBooking, { callerUserId: USER_A }),
      );
      expect(resHair.status).toBe(409);
    }
  });

  test("returns generic 500 when storage signing fails", async () => {
    const ownedBooking: BookingUploadRecord = {
      id: BOOKING_ID,
      user_id: USER_A,
      status: "pending_deposit",
      booking_access_token_hash: null,
      booking_access_token_expires_at: null,
    };

    const res = await handleCreateBookingUploadUrl(
      { bookingId: BOOKING_ID, bucket: "hair-photos", filename: "hair.jpg" },
      makeDeps(ownedBooking, { callerUserId: USER_A, signError: "internal storage error" }),
    );
    expect(res.status).toBe(500);
    expect(res.body.error).toBe("Unable to create signed upload URL");
  });

  test("assets/studio.js uploadHairPhoto calls create-booking-upload-url, uploadToSignedUrl, and attach_hair_photo", async () => {
    const { readFileSync } = await import("node:fs");
    const { resolve } = await import("node:path");
    const studioJs = readFileSync(resolve(import.meta.dir, "../../assets/studio.js"), "utf8");

    const startIdx = studioJs.indexOf("async function uploadBookingFile(");
    const endIdx = studioJs.indexOf("function renderHairStep(");
    expect(startIdx).toBeGreaterThan(-1);
    expect(endIdx).toBeGreaterThan(startIdx);
    const fnSource = studioJs.slice(startIdx, endIdx);

    const calls: { invoke?: unknown; upload?: unknown; rpc?: unknown[] } = { rpc: [] };
    const mockClient = {
      functions: {
        invoke: async (name: string, opts: { body: Record<string, unknown> }) => {
          calls.invoke = { name, body: opts.body };
          return {
            data: {
              path: `${opts.body.bookingId}/${opts.body.filename}`,
              token: "signed-token-abc",
              signedUrl: "https://example.supabase.co/storage/v1/upload/sign/hair-photos/ok",
            },
            error: null,
          };
        },
      },
      storage: {
        from: (bucket: string) => ({
          uploadToSignedUrl: async (path: string, token: string, file: unknown, opts: unknown) => {
            calls.upload = { bucket, path, token, file, opts };
            return { data: { path }, error: null };
          },
        }),
      },
      rpc: async (name: string, args: Record<string, unknown>) => {
        calls.rpc!.push({ name, args });
        return { data: true, error: null };
      },
    };

    const factory = new Function(
      "MAX_CLIENT_PHOTO_BYTES",
      "isImageFile",
      "safeFileExt",
      "ensureSupabaseClient",
      `${fnSource}\nreturn { uploadBookingFile, uploadHairPhoto };`,
    );
    const { uploadHairPhoto } = factory(
      10 * 1024 * 1024,
      () => true,
      () => "jpg",
      async () => mockClient,
    );

    const fakeFile = { name: "hair.jpg", type: "image/jpeg", size: 1024 };
    const uploadedPath = await uploadHairPhoto(BOOKING_ID, fakeFile, VALID_TOKEN);

    expect(uploadedPath).toMatch(new RegExp(`^${BOOKING_ID}/[A-Za-z0-9_-]+\\.jpg$`));
    expect((calls.invoke as { name: string }).name).toBe("create-booking-upload-url");
    expect((calls.invoke as { body: Record<string, unknown> }).body.bookingAccessToken).toBe(VALID_TOKEN);
    expect((calls.invoke as { body: Record<string, unknown> }).body.bucket).toBe("hair-photos");
    expect((calls.upload as { bucket: string; token: string }).bucket).toBe("hair-photos");
    expect((calls.upload as { token: string }).token).toBe("signed-token-abc");
    expect(calls.rpc).toEqual([
      {
        name: "attach_hair_photo",
        args: { p_booking_id: BOOKING_ID, p_path: uploadedPath, p_access_token: VALID_TOKEN },
      },
    ]);
  });
});
