// Signed Upload URL Edge Function for Loc'd In with Faith
// Security-hardened:
//   - Accepts `{ bookingId, bucket, filename | fileExt, bookingAccessToken? }`
//   - Validates bucket (`deposit-proofs` or `hair-photos`), UUID bookingId, and strict image filename or fileExt
//   - Loads the booking server-side with SUPABASE_SERVICE_ROLE_KEY
//   - Verifies caller ownership via Authorization JWT (signed-in owner or confirmed studio admin) or
//     SHA-256 bookingAccessToken (guest bookings) via ../_shared/booking-auth.ts
//   - Enforces allowed booking statuses before issuing a single-use signed upload URL

import { createClient } from "npm:@supabase/supabase-js@2.120.1";
import {
  createBookingUploadUrlHandler as createPureBookingUploadUrlHandler,
  type CreateBookingUploadUrlHandlerDeps,
  type UploadUrlAdminClient,
  type UploadUrlCallerClient,
} from "./handler.ts";

export type {
  CreateBookingUploadUrlHandlerDeps,
  UploadUrlAdminClient,
  UploadUrlCallerClient,
} from "./handler.ts";

function defaultCreateAdminClient(url: string, serviceKey: string): UploadUrlAdminClient {
  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  }) as unknown as UploadUrlAdminClient;
}

function defaultCreateCallerClient(url: string, anonKey: string, jwt: string): UploadUrlCallerClient {
  return createClient(url, anonKey, {
    global: { headers: { Authorization: `Bearer ${jwt}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  }) as unknown as UploadUrlCallerClient;
}

export function createBookingUploadUrlHandler(
  deps: CreateBookingUploadUrlHandlerDeps = {},
): (req: Request) => Promise<Response> {
  return createPureBookingUploadUrlHandler({
    createAdminClient: defaultCreateAdminClient,
    createCallerClient: defaultCreateCallerClient,
    ...deps,
  });
}

export function handleRequest(
  req: Request,
  deps: CreateBookingUploadUrlHandlerDeps = {},
): Promise<Response> {
  return createBookingUploadUrlHandler(deps)(req);
}

if (import.meta.main) {
  Deno.serve(createBookingUploadUrlHandler());
}
