// Pure handler logic for exchanging a verified Oilgate ID (OG-ID) access token
// for a one-time Supabase magiclink token_hash that establishes a real studio session.

export const DEFAULT_OGID_SUPABASE_URL = "https://qapbcjvcslablonfpuyd.supabase.co";
export const DEFAULT_OGID_ANON_KEY =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFhcGJjanZjc2xhYmxvbmZwdXlkIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYxNTAyNDIsImV4cCI6MjExMTcyNjI0Mn0.JStGdcXfiqTfa0hmxblTsRut-oS5k_9g8gCl8SxKAYc";

export interface OgIdSessionDeps {
  ogIdSupabaseUrl?: string;
  ogIdAnonKey?: string;
  fetchImpl?: typeof fetch;
  listAdminEmails: () => Promise<{ emails: string[]; error?: string | null }>;
  generateMagicLinkTokenHash: (email: string) => Promise<{ tokenHash?: string | null; error?: string | null }>;
}

export interface OgIdExchangeResult {
  status: number;
  body: Record<string, unknown>;
}

export function normalizeEmail(raw: unknown): string {
  return String(raw ?? "").trim().toLowerCase();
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

  const { emails, error: listError } = await deps.listAdminEmails();
  if (listError) {
    return {
      status: 500,
      body: { code: "admin_lookup_failed", error: "Could not verify studio admin access right now." },
    };
  }

  const allowed = emails.some((entry) => normalizeEmail(entry) === verified.email);
  if (!allowed) {
    return {
      status: 403,
      body: { code: "not_authorized", error: "Not authorized for Studio Admin." },
    };
  }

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
