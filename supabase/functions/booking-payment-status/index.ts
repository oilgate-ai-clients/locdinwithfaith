// Read-only Booking Payment Status Edge Function for Loc'd In with Faith.
// Verifies caller ownership via authorizeBookingCaller (JWT or guest SHA-256 bookingAccessToken)
// and returns only non-PII payment verification state.

import { createClient } from "npm:@supabase/supabase-js@2.120.1";
import { handleBookingPaymentStatusRequest, type PaymentStatusAdminClient } from "./handler.ts";

export {
  handleBookingPaymentStatusRequest,
  type BookingPaymentStatusDeps,
  type PaymentStatusAdminClient,
} from "./handler.ts";

Deno.serve((req: Request) =>
  handleBookingPaymentStatusRequest(req, {
    createClient: (url, key) => createClient(url, key) as unknown as PaymentStatusAdminClient,
  }),
);
