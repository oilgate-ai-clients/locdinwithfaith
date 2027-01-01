// Pure handler logic for exchanging a verified Oilgate ID (OG-ID) access token
// for a one-time Supabase magiclink token_hash that establishes a real studio session.
// Verifies OG-ID person email -> crew:owner membership live against OG-ID and syncs
// server-controlled verified owner claims in auth.users.app_metadata.

export const DEFAULT_OGID_SUPABASE_URL = "https://qapbcjvcslablonfpuyd.supabase.co";
export const DEFAULT_OGID_ANON_KEY =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFhcGJjanZjc2xhYmxvbmZwdXlkIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYxNTAyNDIsImV4cCI6MjExMTcyNjI0Mn0.JStGdcXfiqTfa0hmxblTsRut-oS5k_9g8gCl8SxKAYc";

export const OGID_STUDIO_SLUG = "locdinwithfaith";
export const OGID_CREW_APP_SLUG = "crew";
export const OGID_CREW_OWNER_LEVEL = "owner";
export const OGID_CREW_OWNER_LOOKUP_TIMEOUT_MS = 8000;

export interface VerifiedOwnerClaimSyncInput {
  email: string;
  userId?: string | null;
  isOwner: boolean;
  personId?: string | null;
}

export interface OgIdSessionDeps {
  ogIdSupabaseUrl?: string;
  ogIdAnonKey?: string;
  fetchImpl?: typeof fetch;
  lookupTimeoutMs?: number;
  listAdminEmails?: () => Promise<{ emails: string[]; error?: string | null }>;
  generateMagicLinkTokenHash: (
    email: string,
  ) => Promise<{ tokenHash?: string | null; userId?: string | null; error?: string | null }>;
  syncVerifiedOwnerClaim?: (
    input: VerifiedOwnerClaimSyncInput,
  ) => Promise<{ ok: boolean; error?: string | null }>;
}

export interface OgIdExchangeResult {
  status: number;
  body: Record<string, unknown>;
}

export interface StudioAuthUserLike {
  email?: unknown;
  email_confirmed_at?: unknown;
  app_metadata?: Record<string, unknown> | null;
}

export type CrewOwnerLookupResult =
  | { ok: true; isCrewOwner: boolean; personId: string | null }
  | { ok: false; status: number; code: string; error: string };

export function normalizeEmail(raw: unknown): string {
  return String(raw ?? "").trim().toLowerCase();
}

/**
 * Evaluates whether a studio auth user carries a server-controlled verified OG-ID crew:owner
 * claim for the locdinwithfaith studio along with a confirmed email address.
 */
export function isVerifiedCrewOwnerUser(user: StudioAuthUserLike | null | undefined): boolean {
  if (!user) return false;
  const email = normalizeEmail(user.email);
  if (!email || !email.includes("@")) return false;
  const emailConfirmed =
    typeof user.email_confirmed_at === "string" && user.email_confirmed_at.trim().length > 0;
  if (!emailConfirmed) return false;
  const appMeta = user.app_metadata;
  if (!appMeta || typeof appMeta !== "object") return false;
  if (appMeta.ogid_crew_owner !== true) return false;
  const studioSlug = String(appMeta.ogid_studio_slug ?? "").trim().toLowerCase();
  return studioSlug === OGID_STUDIO_SLUG;
}

export async function verifyOgIdAccessToken(
  accessToken: string,
  deps: Pick<OgIdSessionDeps, "ogIdSupabaseUrl" | "ogIdAnonKey" | "fetchImpl">,
): Promise<{ email: string; emailConfirmed: boolean } | null> {
  const token = String(accessToken ?? "").trim();
  if (!token) return null;

  const baseUrl = (deps.ogIdSupabaseUrl || DEFAULT_OGID_SUPABASE_URL).replace(/\/+$/, "");
  const anonKey = deps.ogIdAnonKey || DEFAULT_OGID_ANON_KEY;
  const doFetch = deps.fetchImpl ?? fetch;

  try {
    const res = await doFetch(`${baseUrl}/auth/v1/user`, {
      headers: {
        apikey: anonKey,
        Authorization: `Bearer ${token}`,
      },
    });
    if (!res.ok) return null;
    const user = (await res.json().catch(() => null)) as {
      email?: unknown;
      email_confirmed_at?: unknown;
      confirmed_at?: unknown;
    } | null;
    const email = normalizeEmail(user?.email);
    if (!email || !email.includes("@")) return null;
    const emailConfirmed =
      typeof user?.email_confirmed_at === "string" && user.email_confirmed_at.trim().length > 0;
    return { email, emailConfirmed };
  } catch {
    return null;
  }
}

/**
 * Verifies live against OG-ID `/functions/v1/oilgate-id/me` that the signed-in OG-ID person
 * holds `crew:owner` membership and owns the confirmed email address.
 * Fails closed with HTTP 503 if the membership lookup fails, times out, or returns invalid data.
 */
export async function verifyOgIdCrewOwnerMembership(
  accessToken: string,
  verifiedEmail: string,
  deps: Pick<OgIdSessionDeps, "ogIdSupabaseUrl" | "ogIdAnonKey" | "fetchImpl" | "lookupTimeoutMs">,
): Promise<CrewOwnerLookupResult> {
  const baseUrl = (deps.ogIdSupabaseUrl || DEFAULT_OGID_SUPABASE_URL).replace(/\/+$/, "");
  const anonKey = deps.ogIdAnonKey || DEFAULT_OGID_ANON_KEY;
  const doFetch = deps.fetchImpl ?? fetch;
  const timeoutMs = deps.lookupTimeoutMs ?? OGID_CREW_OWNER_LOOKUP_TIMEOUT_MS;

  const signal =
    typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
      ? AbortSignal.timeout(timeoutMs)
      : undefined;

  let res: Response;
  try {
    res = await doFetch(`${baseUrl}/functions/v1/oilgate-id/me`, {
      headers: {
        apikey: anonKey,
        Authorization: `Bearer ${accessToken}`,
      },
      ...(signal ? { signal } : {}),
    });
  } catch {
    return {
      ok: false,
      status: 503,
      code: "ogid_membership_lookup_failed",
      error: "Could not verify Oilgate ID crew:owner membership right now.",
    };
  }

  if (res.status === 401) {
    return {
      ok: false,
      status: 401,
      code: "ogid_session_expired",
      error: "Oilgate ID sign-in expired or is invalid. Please sign in again.",
    };
  }

  if (!res.ok) {
    return {
      ok: false,
      status: 503,
      code: "ogid_membership_lookup_failed",
      error: "Could not verify Oilgate ID crew:owner membership right now.",
    };
  }

  let profile: unknown;
  try {
    profile = await res.json();
  } catch {
    return {
      ok: false,
      status: 503,
      code: "ogid_membership_lookup_failed",
      error: "Could not verify Oilgate ID crew:owner membership right now.",
    };
  }

  if (!profile || typeof profile !== "object" || Array.isArray(profile)) {
    return {
      ok: false,
      status: 503,
      code: "ogid_membership_lookup_failed",
      error: "Could not verify Oilgate ID crew:owner membership right now.",
    };
  }

  const record = profile as {
    person?: { id?: unknown } | null;
    emails?: unknown;
    apps?: unknown;
  };

  const apps = Array.isArray(record.apps) ? record.apps : [];
  const hasCrewOwnerGrant = apps.some((entry) => {
    if (!entry || typeof entry !== "object") return false;
    const item = entry as { slug?: unknown; level?: unknown };
    return (
      String(item.slug ?? "").trim().toLowerCase() === OGID_CREW_APP_SLUG &&
      String(item.level ?? "").trim().toLowerCase() === OGID_CREW_OWNER_LEVEL
    );
  });

  const personEmails = Array.isArray(record.emails)
    ? record.emails
        .map((entry) => {
          if (typeof entry === "string") return normalizeEmail(entry);
          if (entry && typeof entry === "object") {
            return normalizeEmail((entry as { email?: unknown }).email);
          }
          return "";
        })
        .filter((email) => email.length > 0)
    : [];

  const emailMatchesPerson = personEmails.includes(verifiedEmail);
  const personId =
    record.person && typeof record.person.id === "string" && record.person.id.trim().length > 0
      ? record.person.id.trim()
      : null;

  return {
    ok: true,
    isCrewOwner: hasCrewOwnerGrant && emailMatchesPerson,
    personId,
  };
}

export async function handleOgIdAdminSessionExchange(
  payload: { access_token?: unknown } | null,
  deps: OgIdSessionDeps,
): Promise<OgIdExchangeResult> {
  const accessToken = typeof payload?.access_token === "string" ? payload.access_token.trim() : "";
  if (!accessToken) {
    return {
      status: 400,
      body: { code: "missing_access_token", error: "Oilgate ID access_token is required." },
    };
  }

  const verified = await verifyOgIdAccessToken(accessToken, deps);
  if (!verified) {
    return {
      status: 401,
      body: {
        code: "ogid_session_expired",
        error: "Oilgate ID sign-in expired or is invalid. Please sign in again.",
      },
    };
  }

  if (!verified.emailConfirmed) {
    return {
      status: 403,
      body: {
        code: "email_not_confirmed",
        error: "Oilgate ID email must be confirmed before signing in to Studio Admin.",
      },
    };
  }

  const membership = await verifyOgIdCrewOwnerMembership(accessToken, verified.email, deps);
  if (!membership.ok) {
    return {
      status: membership.status,
      body: { code: membership.code, error: membership.error },
    };
  }

  if (membership.isCrewOwner) {
    const { tokenHash, userId, error: linkError } = await deps.generateMagicLinkTokenHash(
      verified.email,
    );
    if (linkError || !tokenHash) {
      return {
        status: 500,
        body: { code: "session_mint_failed", error: "Could not create studio session." },
      };
    }

    if (deps.syncVerifiedOwnerClaim) {
      const syncResult = await deps.syncVerifiedOwnerClaim({
        email: verified.email,
        userId: userId ?? null,
        isOwner: true,
        personId: membership.personId,
      });
      if (!syncResult.ok) {
        return {
          status: 500,
          body: {
            code: "owner_claim_sync_failed",
            error: "Could not sync verified owner claims.",
          },
        };
      }
    }

    return {
      status: 200,
      body: {
        token_hash: tokenHash,
        type: "magiclink",
        email: verified.email,
      },
    };
  }

  // Crew owner membership is absent: revoke any previously synced owner claim immediately.
  if (deps.syncVerifiedOwnerClaim) {
    await deps
      .syncVerifiedOwnerClaim({
        email: verified.email,
        isOwner: false,
        personId: membership.personId,
      })
      .catch(() => ({ ok: false }));
  }

  // Preserve compatibility with any static public.studio_admins rows (e.g. non-crew studio admins).
  if (deps.listAdminEmails) {
    const { emails, error: listError } = await deps.listAdminEmails();
    if (listError) {
      return {
        status: 500,
        body: { code: "admin_lookup_failed", error: "Could not verify studio admin access right now." },
      };
    }

    const allowed = emails.some((entry) => normalizeEmail(entry) === verified.email);
    if (allowed) {
      const { tokenHash, error: linkError } = await deps.generateMagicLinkTokenHash(verified.email);
      if (linkError || !tokenHash) {
        return {
          status: 500,
          body: { code: "session_mint_failed", error: "Could not create studio session." },
        };
      }
      return {
        status: 200,
        body: {
          token_hash: tokenHash,
          type: "magiclink",
          email: verified.email,
        },
      };
    }
  }

  return {
    status: 403,
    body: { code: "not_authorized", error: "Not authorized for Studio Admin." },
  };
}
