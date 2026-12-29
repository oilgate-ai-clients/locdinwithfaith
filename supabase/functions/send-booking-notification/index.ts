// Security-Hardened Email & SMS Notification Edge Function for Loc'd In with Faith
// - Accepts ONLY `{ bookingId, type, turnstileToken }` (never trusts client recipient email/phone/opt-ins or amounts!)
// - Loads booking & studio templates SERVER-SIDE via SUPABASE_SERVICE_ROLE_KEY
// - `booking_received` verifies Turnstile (when configured), enforces per-IP rate limits, and atomically claims once
//   Production setup: set `TURNSTILE_SECRET_KEY` in Supabase Edge Function secrets and `EXPO_PUBLIC_TURNSTILE_SITE_KEY` in production client builds.
// - All other types require `is_studio_admin()` JWT
// - Uses Resend (RESEND_API_KEY, FROM_EMAIL) and Twilio (TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM_NUMBER)

import { createClient } from "npm:@supabase/supabase-js@2.120.1";
import { handleRequest } from "./handler.ts";

export { handleRequest, type NotificationDeps, type SupabaseClientLike } from "./handler.ts";

Deno.serve((req: Request) => handleRequest(req, { createClient }));
