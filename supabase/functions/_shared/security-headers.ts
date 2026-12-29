// Shared strict origin CORS and 6/6 security headers helper for Loc'd In with Faith Edge Functions.
// Enforces an explicit origin allowlist (never Access-Control-Allow-Origin: *) and attaches
// all six required security headers plus Cache-Control: no-store and Vary: Origin to every response.

export type EnvGetter = (key: string) => string;

export const DEFAULT_ALLOWED_ORIGINS: readonly string[] = [
  "https://locdinwithfaith.oilgateai.com",
  "https://locdinwithfaith.com",
  "https://www.locdinwithfaith.com",
  "https://oilgate-ai-clients.github.io",
];

export const DEFAULT_ALLOW_HEADERS = "authorization, x-client-info, apikey, content-type";
export const DEFAULT_ALLOW_METHODS = "POST, OPTIONS";

export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Cache-Control": "no-store",
};

export interface EdgeHeaderOptions {
  allowHeaders?: string;
  allowMethods?: string;
  getEnv?: EnvGetter;
  extraHeaders?: Record<string, string>;
}

function defaultGetEnv(key: string): string {
  const denoEnv = (globalThis as { Deno?: { env?: { get(k: string): string | undefined } } }).Deno?.env;
  return denoEnv?.get(key) ?? "";
}

function normalizeOrigin(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "*" || trimmed.toLowerCase() === "null") return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    if (!parsed.hostname) return null;
    return parsed.origin.toLowerCase();
  } catch {
    return null;
  }
}

function isLocalhostOrigin(normalizedOrigin: string): boolean {
  try {
    const parsed = new URL(normalizedOrigin);
    return (
      parsed.protocol === "http:" &&
      (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")
    );
  } catch {
    return false;
  }
}

function isTruthyFlag(value: string): boolean {
  const normalized = value.trim().toLowerCase();
  return normalized === "true" || normalized === "1";
}

export function resolveAllowedOrigins(getEnv: EnvGetter = defaultGetEnv): Set<string> {
  const configured = getEnv("ALLOWED_ORIGINS").trim();
  const allowed = new Set<string>();

  if (configured) {
    for (const part of configured.split(",")) {
      const normalized = normalizeOrigin(part);
      if (normalized) allowed.add(normalized);
    }
    return allowed;
  }

  for (const origin of DEFAULT_ALLOWED_ORIGINS) {
    const normalized = normalizeOrigin(origin);
    if (normalized) allowed.add(normalized);
  }

  const siteUrl = getEnv("SITE_URL").trim();
  if (siteUrl) {
    const normalizedSite = normalizeOrigin(siteUrl);
    if (normalizedSite) allowed.add(normalizedSite);
  }

  return allowed;
}

export function matchAllowedOrigin(
  originHeader: string | null,
  getEnv: EnvGetter = defaultGetEnv,
): string | null {
  if (!originHeader) return null;
  const normalized = normalizeOrigin(originHeader);
  if (!normalized) return null;

  const allowed = resolveAllowedOrigins(getEnv);
  if (allowed.has(normalized)) return normalized;

  if (isTruthyFlag(getEnv("ALLOW_LOCALHOST_CORS")) && isLocalhostOrigin(normalized)) {
    return normalized;
  }

  return null;
}

export function buildEdgeHeaders(req: Request, options: EdgeHeaderOptions = {}): Record<string, string> {
  const getEnv = options.getEnv ?? defaultGetEnv;
  const allowHeaders = options.allowHeaders ?? DEFAULT_ALLOW_HEADERS;
  const allowMethods = options.allowMethods ?? DEFAULT_ALLOW_METHODS;
  const matchedOrigin = matchAllowedOrigin(req.headers.get("Origin"), getEnv);

  const headers: Record<string, string> = {
    ...SECURITY_HEADERS,
    Vary: "Origin",
    "Access-Control-Allow-Headers": allowHeaders,
    "Access-Control-Allow-Methods": allowMethods,
  };

  if (matchedOrigin) {
    headers["Access-Control-Allow-Origin"] = matchedOrigin;
  }

  if (options.extraHeaders) {
    Object.assign(headers, options.extraHeaders);
  }

  return headers;
}

export function handleCorsPreflight(req: Request, options: EdgeHeaderOptions = {}): Response {
  const getEnv = options.getEnv ?? defaultGetEnv;
  const originHeader = req.headers.get("Origin");
  const matchedOrigin = matchAllowedOrigin(originHeader, getEnv);

  if (originHeader !== null && originHeader.trim() !== "" && !matchedOrigin) {
    return new Response(JSON.stringify({ error: "Origin not allowed" }), {
      status: 403,
      headers: {
        ...SECURITY_HEADERS,
        Vary: "Origin",
        "Content-Type": "application/json",
      },
    });
  }

  return new Response(null, {
    status: 204,
    headers: buildEdgeHeaders(req, options),
  });
}

export function jsonResponse(
  req: Request,
  body: unknown,
  status = 200,
  options: EdgeHeaderOptions = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: buildEdgeHeaders(req, {
      ...options,
      extraHeaders: {
        ...options.extraHeaders,
        "Content-Type": "application/json",
      },
    }),
  });
}
