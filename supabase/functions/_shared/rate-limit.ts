// Shared sliding-window HTTP 429 rate-limit helper for Supabase Edge Functions.
// - Extracts client IP safely from `cf-connecting-ip` or the rightmost `x-forwarded-for` hop
// - Hashes the IP with SHA-256 before persistence so raw IP addresses are never stored
// - Calls `public.consume_sliding_window_rate_limit` atomically via the service-role client
// - Falls back cleanly during site-first deploys if the new SQL RPC has not been applied yet

export interface RateLimitRpcClient {
  rpc(fn: string, params?: Record<string, unknown>): PromiseLike<{ data: unknown; error: unknown }>;
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
  ipHash: string;
}

export interface SlidingWindowCheckOptions {
  req: Request;
  scope: string;
  maxRequests: number;
  windowSeconds: number;
  rpcClient?: RateLimitRpcClient | null;
  legacyNotificationFallback?: boolean;
  fallbackStore?: SlidingWindowStore;
  nowMs?: number;
}

/**
 * Extracts client IP safely:
 * 1. `cf-connecting-ip` (Cloudflare edge-verified header)
 * 2. Rightmost non-empty hop in `x-forwarded-for` (prevents client-spoofed leftmost entries)
 * 3. `"unknown"` fallback
 */
export function extractClientIp(req: Request): string {
  const cfIp = req.headers.get("cf-connecting-ip")?.trim();
  if (cfIp) return cfIp;

  const xff = req.headers.get("x-forwarded-for");
  if (xff) {
    const hops = xff
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean);
    if (hops.length > 0) {
      return hops[hops.length - 1];
    }
  }

  return "unknown";
}

export async function sha256Hex(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export async function hashClientIp(req: Request): Promise<string> {
  return sha256Hex(extractClientIp(req));
}

export function isMissingRateLimitRpcError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const err = error as { code?: unknown; message?: unknown; details?: unknown };
  const code = String(err.code ?? "").toUpperCase();
  const message = `${String(err.message ?? "")} ${String(err.details ?? "")}`.toLowerCase();
  return (
    code === "42883" ||
    code === "PGRST202" ||
    message.includes("could not find the function") ||
    message.includes("does not exist") ||
    message.includes("unknown rpc")
  );
}

/**
 * In-memory sliding-window store used for offline tests and as a site-first deploy
 * fallback when `consume_sliding_window_rate_limit` has not been migrated yet.
 */
export class SlidingWindowStore {
  private readonly buckets = new Map<string, number[]>();
  private readonly maxKeys: number;

  constructor(maxKeys = 5000) {
    this.maxKeys = maxKeys;
  }

  consume(
    scope: string,
    keyHash: string,
    maxRequests: number,
    windowSeconds: number,
    nowMs = Date.now(),
  ): { allowed: boolean; remaining: number; retryAfterSeconds: number } {
    const safeMax = Math.max(1, Math.floor(maxRequests));
    const safeWindowSec = Math.max(1, Math.floor(windowSeconds));
    const windowMs = safeWindowSec * 1000;
    const cutoff = nowMs - windowMs;
    const mapKey = `${scope}:${keyHash}`;

    const existing = this.buckets.get(mapKey) ?? [];
    const active = existing.filter((ts) => ts > cutoff);

    if (active.length >= safeMax) {
      this.buckets.set(mapKey, active);
      const oldest = active[0] ?? nowMs;
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - nowMs) / 1000));
      return { allowed: false, remaining: 0, retryAfterSeconds };
    }

    active.push(nowMs);
    this.buckets.set(mapKey, active);

    // Opportunistically prune expired keys to keep memory bounded.
    if (this.buckets.size > this.maxKeys) {
      for (const [k, timestamps] of this.buckets.entries()) {
        const fresh = timestamps.filter((ts) => ts > cutoff);
        if (fresh.length === 0) {
          this.buckets.delete(k);
        } else {
          this.buckets.set(k, fresh);
        }
      }
    }

    return {
      allowed: true,
      remaining: Math.max(0, safeMax - active.length),
      retryAfterSeconds: 0,
    };
  }

  clear(): void {
    this.buckets.clear();
  }
}

export const defaultSlidingWindowStore = new SlidingWindowStore();

function parseSlidingWindowRpcData(
  data: unknown,
  windowSeconds: number,
): { allowed: boolean; remaining: number; retryAfterSeconds: number } | null {
  if (typeof data === "boolean") {
    return {
      allowed: data,
      remaining: data ? 1 : 0,
      retryAfterSeconds: data ? 0 : Math.max(1, Math.ceil(windowSeconds)),
    };
  }

  const row = Array.isArray(data) ? data[0] : data;
  if (!row || typeof row !== "object") return null;

  const rec = row as {
    allowed?: unknown;
    remaining?: unknown;
    retry_after_seconds?: unknown;
  };
  if (typeof rec.allowed !== "boolean") return null;

  const remaining = typeof rec.remaining === "number" && Number.isFinite(rec.remaining)
    ? Math.max(0, Math.floor(rec.remaining))
    : rec.allowed
      ? 1
      : 0;

  const retryAfterSeconds = rec.allowed
    ? 0
    : typeof rec.retry_after_seconds === "number" && Number.isFinite(rec.retry_after_seconds)
      ? Math.max(1, Math.ceil(rec.retry_after_seconds))
      : Math.max(1, Math.ceil(windowSeconds));

  return { allowed: rec.allowed, remaining, retryAfterSeconds };
}

export async function checkSlidingWindowRateLimit(
  options: SlidingWindowCheckOptions,
): Promise<RateLimitResult> {
  const {
    req,
    scope,
    maxRequests,
    windowSeconds,
    rpcClient,
    legacyNotificationFallback = false,
    fallbackStore = defaultSlidingWindowStore,
    nowMs,
  } = options;

  const ipHash = await hashClientIp(req);

  if (rpcClient) {
    const { data, error } = await rpcClient.rpc("consume_sliding_window_rate_limit", {
      p_scope: scope,
      p_key_hash: ipHash,
      p_max_requests: maxRequests,
      p_window_seconds: windowSeconds,
    });

    if (!error) {
      const parsed = parseSlidingWindowRpcData(data, windowSeconds);
      if (parsed) {
        return { ...parsed, ipHash };
      }
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds: Math.max(1, Math.ceil(windowSeconds)),
        ipHash,
      };
    }

    if (isMissingRateLimitRpcError(error)) {
      if (legacyNotificationFallback) {
        const windowMinutes = Math.max(1, Math.ceil(windowSeconds / 60));
        const legacy = await rpcClient.rpc("consume_notification_rate_limit", {
          p_ip_hash: ipHash,
          p_max_requests: maxRequests,
          p_window_minutes: windowMinutes,
        });
        if (!legacy.error && typeof legacy.data === "boolean") {
          return {
            allowed: legacy.data,
            remaining: legacy.data ? 1 : 0,
            retryAfterSeconds: legacy.data ? 0 : Math.max(1, Math.ceil(windowSeconds)),
            ipHash,
          };
        }
        if (legacy.error && !isMissingRateLimitRpcError(legacy.error)) {
          return {
            allowed: false,
            remaining: 0,
            retryAfterSeconds: Math.max(1, Math.ceil(windowSeconds)),
            ipHash,
          };
        }
      }

      const local = fallbackStore.consume(scope, ipHash, maxRequests, windowSeconds, nowMs);
      return { ...local, ipHash };
    }

    // Fail closed on unexpected database errors.
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.max(1, Math.ceil(windowSeconds)),
      ipHash,
    };
  }

  const local = fallbackStore.consume(scope, ipHash, maxRequests, windowSeconds, nowMs);
  return { ...local, ipHash };
}

export function rateLimitResponse(
  corsHeaders: Record<string, string>,
  retryAfterSeconds: number,
  message = "Too many requests. Please try again later.",
): Response {
  const retry = Math.max(1, Math.ceil(retryAfterSeconds));
  return new Response(
    JSON.stringify({
      error: message,
      code: "rate_limited",
      retryAfterSeconds: retry,
    }),
    {
      status: 429,
      headers: {
        ...corsHeaders,
        "Content-Type": "application/json",
        "Retry-After": String(retry),
      },
    },
  );
}
