// Oilgate ID (OG-ID) Admin Session Exchange Edge Function
// Verifies an OG-ID access token and live OG-ID crew:owner membership against OG-ID,
// syncs or revokes server-controlled verified owner claims in auth.users.app_metadata,
// and issues a one-time magiclink token_hash so the client establishes a real authenticated
// studio Supabase session (verified via public.is_studio_admin()).

import { createClient } from "npm:@supabase/supabase-js@2.120.1";
import {
  DEFAULT_OGID_ANON_KEY,
  DEFAULT_OGID_SUPABASE_URL,
  handleOgIdAdminSessionExchange,
  normalizeEmail,
  OGID_STUDIO_SLUG,
} from "../_shared/ogid-session.ts";
import { checkSlidingWindowRateLimit, rateLimitResponse } from "../_shared/rate-limit.ts";
import { buildEdgeHeaders, handleCorsPreflight, jsonResponse } from "../_shared/security-headers.ts";

const OGID_RATE_LIMIT_MAX_REQUESTS = 10;
const OGID_RATE_LIMIT_WINDOW_SECONDS = 15 * 60;
const MAX_USER_LOOKUP_PAGES = 10;
const USER_LOOKUP_PAGE_SIZE = 200;

interface AdminUserLookupClient {
  auth: {
    admin: {
      listUsers: (params: { page?: number; perPage?: number }) => Promise<{
        data: { users: Array<{ id: string; email?: string | null; app_metadata?: Record<string, unknown> | null }> } | null;
        error: { message?: string } | null;
      }>;
    };
  };
}

async function findStudioUserByEmail(
  adminClient: AdminUserLookupClient,
  email: string,
): Promise<{ id: string; app_metadata?: Record<string, unknown> | null } | null> {
  const target = normalizeEmail(email);
  if (!target) return null;
  for (let page = 1; page <= MAX_USER_LOOKUP_PAGES; page++) {
    const { data, error } = await adminClient.auth.admin.listUsers({
      page,
      perPage: USER_LOOKUP_PAGE_SIZE,
    });
    if (error || !data?.users) return null;
    const match = data.users.find((u) => normalizeEmail(u.email) === target);
    if (match) {
      return {
        id: match.id,
        app_metadata: (match.app_metadata ?? null) as Record<string, unknown> | null,
      };
    }
    if (data.users.length < USER_LOOKUP_PAGE_SIZE) break;
  }
  return null;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return handleCorsPreflight(req);
  const json = (body: unknown, status = 200) => jsonResponse(req, body, status);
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
      buildEdgeHeaders(req),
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

  let lastGeneratedUserMeta: Record<string, unknown> | null = null;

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
      if (error) return { tokenHash: null, userId: null, error: error.message };
      lastGeneratedUserMeta = (data?.user?.app_metadata ?? null) as Record<string, unknown> | null;
      return {
        tokenHash: data?.properties?.hashed_token ?? null,
        userId: data?.user?.id ?? null,
      };
    },
    syncVerifiedOwnerClaim: async ({ email, userId, isOwner, personId }) => {
      const nowIso = new Date().toISOString();
      if (isOwner) {
        let targetUserId = userId ?? null;
        let existingMeta = lastGeneratedUserMeta;
        if (!targetUserId) {
          const found = await findStudioUserByEmail(adminClient, email);
          targetUserId = found?.id ?? null;
          existingMeta = found?.app_metadata ?? null;
        }
        if (!targetUserId) {
          return { ok: false, error: "Studio user record not found for owner claim sync." };
        }
        const { error } = await adminClient.auth.admin.updateUserById(targetUserId, {
          app_metadata: {
            ...(existingMeta ?? {}),
            ogid_crew_owner: true,
            ogid_studio_slug: OGID_STUDIO_SLUG,
            ogid_person_id: personId ?? null,
            ogid_owner_verified_at: nowIso,
            ogid_owner_revoked_at: null,
          },
        });
        if (error) return { ok: false, error: error.message };
        return { ok: true };
      }

      // Revocation path: clear any previously granted ogid_crew_owner claim for this email.
      const existing = await findStudioUserByEmail(adminClient, email);
      if (!existing || existing.app_metadata?.ogid_crew_owner !== true) {
        return { ok: true };
      }
      const { error } = await adminClient.auth.admin.updateUserById(existing.id, {
        app_metadata: {
          ...(existing.app_metadata ?? {}),
          ogid_crew_owner: false,
          ogid_studio_slug: null,
          ogid_owner_verified_at: null,
          ogid_owner_revoked_at: nowIso,
        },
      });
      if (error) return { ok: false, error: error.message };
      return { ok: true };
    },
  });

  return json(result.body, result.status);
});
