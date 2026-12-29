// Signed Upload URL Edge Function for Loc'd In with Faith
// Security-hardened:
//   - Accepts `{ bookingId, bucket, fileExt, bookingAccessToken }`
//   - Verifies caller ownership via Authorization JWT (signed-in owner or studio admin)
//     or SHA-256 bookingAccessToken (guest bookings) via ../_shared/booking-auth.ts
//   - Enforces allowed booking statuses per bucket (pending_deposit for deposit-proofs;
//     pending_deposit or confirmed for hair-photos)
//   - Issues a short-lived signed upload URL scoped to `<bookingId>/<timestamp>-<rand>.<ext>`

import { createClient } from "npm:@supabase/supabase-js@2.120.1";
import { handleRequest, type UploadSupabaseClientLike } from "./handler.ts";

Deno.serve((req: Request) =>
  handleRequest(req, {
    createAdminClient: (url, serviceKey) =>
      createClient(url, serviceKey) as unknown as UploadSupabaseClientLike,
    getEnv: (key) => Deno.env.get(key),
  }),
);
