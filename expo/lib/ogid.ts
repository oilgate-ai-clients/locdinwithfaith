// Pure Oilgate ID (OG-ID) OAuth PKCE & password helpers (no React Native dependencies).

export const DEFAULT_OGID_SUPABASE_URL = "https://qapbcjvcslablonfpuyd.supabase.co";
export const DEFAULT_OGID_ANON_KEY =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFhcGJjanZjc2xhYmxvbmZwdXlkIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYxNTAyNDIsImV4cCI6MjExMTcyNjI0Mn0.JStGdcXfiqTfa0hmxblTsRut-oS5k_9g8gCl8SxKAYc";

export function ogIdConfig(): { url: string; anonKey: string } {
  const url = (process.env.EXPO_PUBLIC_OGID_SUPABASE_URL || DEFAULT_OGID_SUPABASE_URL).replace(/\/+$/, "");
  const anonKey = process.env.EXPO_PUBLIC_OGID_ANON_KEY || DEFAULT_OGID_ANON_KEY;
  return { url, anonKey };
}

/** Builds the OG-ID Supabase GoTrue OAuth PKCE authorize URL (lowercase code_challenge_method=s256). */
export function buildOgIdAuthorizeUrl(input: {
  redirectTo: string;
  codeChallenge: string;
  ogIdUrl?: string;
}): string {
  const baseUrl = (input.ogIdUrl || ogIdConfig().url).replace(/\/+$/, "");
  const authorizeUrl = new URL(`${baseUrl}/auth/v1/authorize`);
  authorizeUrl.searchParams.set("provider", "google");
  authorizeUrl.searchParams.set("redirect_to", input.redirectTo);
  authorizeUrl.searchParams.set("code_challenge", input.codeChallenge);
  authorizeUrl.searchParams.set("code_challenge_method", "s256");
  return authorizeUrl.toString();
}

/**
 * Parses an OG-ID GoTrue PKCE OAuth callback URL.
 * Per Supabase GoTrue contract, `?code=<uuid>` may arrive without `&state=`; state is checked
 * only when present in the callback URL (rejecting present-but-empty or mismatched state).
 */
export function parseOgIdCallbackUrl(
  callbackUrl: string,
  expectedState?: string,
): { ok: true; code: string } | { ok: false; code: string } {
  let parsed: URL;
  try {
    parsed = new URL(callbackUrl);
  } catch {
    return { ok: false, code: "invalid_callback_url" };
  }

  const errorCode = parsed.searchParams.get("error_code") || parsed.searchParams.get("error");
  if (errorCode) return { ok: false, code: errorCode };

  if (parsed.searchParams.has("state")) {
    const returnedState = parsed.searchParams.get("state") ?? "";
    if (!returnedState || (expectedState && returnedState !== expectedState)) {
      return { ok: false, code: "state_mismatch" };
    }
  }

  const code = (parsed.searchParams.get("code") ?? "").trim();
  if (!code) return { ok: false, code: "missing_code" };
  return { ok: true, code };
}

/** Exchanges an OG-ID PKCE authorization code for an OG-ID access token. */
export async function exchangeOgIdPkceCode(
  code: string,
  codeVerifier: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const { url, anonKey } = ogIdConfig();
  const res = await fetchImpl(`${url}/auth/v1/token?grant_type=pkce`, {
    method: "POST",
    headers: { apikey: anonKey, "Content-Type": "application/json" },
    body: JSON.stringify({ auth_code: code, code_verifier: codeVerifier }),
  });
  const data = (await res.json().catch(() => ({}))) as { access_token?: string; error_description?: string; msg?: string };
  if (!res.ok || !data.access_token) {
    throw new Error(data.error_description || data.msg || "Oilgate ID sign-in failed.");
  }
  return data.access_token;
}

/** Signs in against OG-ID with email and password and returns an OG-ID access token. */
export async function signInOgIdWithPassword(
  email: string,
  password: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const { url, anonKey } = ogIdConfig();
  const res = await fetchImpl(`${url}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: { apikey: anonKey, "Content-Type": "application/json" },
    body: JSON.stringify({ email: email.trim(), password }),
  });
  const data = (await res.json().catch(() => ({}))) as { access_token?: string; error_description?: string; msg?: string };
  if (!res.ok || !data.access_token) {
    throw new Error(data.error_description || data.msg || "Oilgate ID sign-in failed.");
  }
  return data.access_token;
}
