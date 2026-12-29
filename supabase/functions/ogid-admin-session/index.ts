// Oilgate ID (OG-ID) Admin Session Exchange Edge Function
// Verifies an OG-ID access token against the OG-ID auth server, checks public.studio_admins
// server-side using SUPABASE_SERVICE_ROLE_KEY, and issues a one-time magiclink token_hash
// so the client establishes a real authenticated studio Supabase session (verified via is_studio_admin()).

import { createClient } from "npm:@supabase/supabase-js@2.120.1";
import {
  DEFAULT_OGID_ANON_KEY,
  DEFAULT_OGID_SUPABASE_URL,
  handleOgIdAdminSessionExchange,
} from "../_shared/ogid-session.ts";
import { checkSlidingWindowRateLimit, rateLimitResponse } from "../_shared/rate-limit.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const OGID_RATE_LIMIT_MAX_REQUESTS = 10;
const OGID_RATE_LIMIT_WINDOW_SECONDS = 15 * 60;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!supabaseUrl || !serviceKey) {
    return json({ error: "Server configuration incomplete" }, 500);
  }

  const adminClient = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const rateCheck = await checkSlidingWindowRateLimit({
    req,
    scope: "ogid_admin_session",
    maxRequests: OGID_RATE_LIMIT_MAX_REQUESTS,
    windowSeconds: OGID_RATE_LIMIT_WINDOW_SECONDS,
    rpcClient: adminClient,
  });
  if (!rateCheck.allowed) {
    return rateLimitResponse(
      corsHeaders,
      rateCheck.retryAfterSeconds,
      "Too many sign-in attempts. Please try again later.",
    );
  }

  let payload: { access_token?: unknown } | null = null;
  try {
    payload = await req.json();
  } catch {
    return json({ error: "Invalid JSON body" }, 400);
  }

  const result = await handleOgIdAdminSessionExchange(payload, {
    ogIdSupabaseUrl: Deno.env.get("OGID_SUPABASE_URL") ?? DEFAULT_OGID_SUPABASE_URL,
    ogIdAnonKey: Deno.env.get("OGID_ANON_KEY") ?? DEFAULT_OGID_ANON_KEY,
    listAdminEmails: async () => {
      const { data, error } = await adminClient.from("studio_admins").select("email");
      if (error) return { emails: [], error: error.message };
      return {
        emails: (data ?? []).map((row: { email?: string | null }) => String(row.email ?? "")),
      };
    },
    generateMagicLinkTokenHash: async (email: string) => {
      const { data, error } = await adminClient.auth.admin.generateLink({
        type: "magiclink",
        email,
      });
      if (error) return { tokenHash: null, error: error.message };
      return { tokenHash: data?.properties?.hashed_token ?? null };
    },
  });

  return json(result.body, result.status);
});
