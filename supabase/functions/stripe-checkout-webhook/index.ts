// Stripe Checkout Webhook Edge Function for Loc'd In with Faith.
// Security-hardened:
//   - Verifies Stripe-Signature HMAC-SHA256 with STRIPE_WEBHOOK_SECRET on the raw request body before parsing JSON
//   - Validates checkout.session.completed payment_status === "paid", metadata.booking_id, and expected amount_total
//   - Processes duplicate deliveries idempotently and confirms bookings atomically under pg_advisory_xact_lock(731030)

import { createClient } from "npm:@supabase/supabase-js@2.120.1";
import { handleStripeWebhookRequest, type WebhookAdminClient } from "./handler.ts";

export { handleStripeWebhookRequest, type StripeWebhookDeps, type WebhookAdminClient } from "./handler.ts";

Deno.serve((req: Request) =>
  handleStripeWebhookRequest(req, {
    createClient: (url, key) => createClient(url, key) as unknown as WebhookAdminClient,
  }),
);
