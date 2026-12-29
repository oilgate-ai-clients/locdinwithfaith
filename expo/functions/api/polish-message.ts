// Cloudflare Pages Function: POST /api/polish-message
// REAL live AI rewrite endpoint powered by Cloudflare Workers AI (env.AI).
// Admin-only: verifies the caller's Supabase JWT against ibialnlmhcdinleajkud rpc/is_studio_admin.

interface Env {
  AI: {
    run: (model: string, input: Record<string, unknown>) => Promise<{ response?: string; result?: { response?: string } }>;
  };
  SUPABASE_URL?: string;
  SUPABASE_ANON_KEY?: string;
  AI_MODEL?: string;
  ALLOWED_ORIGINS?: string;
  ALLOW_LOCALHOST_CORS?: string;
  SITE_URL?: string;
}

const DEFAULT_SUPABASE_URL = "https://ibialnlmhcdinleajkud.supabase.co";
const DEFAULT_SUPABASE_ANON_KEY = "sb_publishable_Uu6KTW2t7ptj-xUihW2YnQ_PpdlOSzF";
const DEFAULT_MODEL = "@cf/meta/llama-3.1-8b-instruct";

const VOICE_GUIDE: Record<string, string> = {
  bubbly_warm: "Bubbly, warm, celebratory, fun, and welcoming like a favorite neighborhood loc stylist.",
  luxury_chic: "Refined, calm, elevated, editorial salon luxury — warm without being overly casual.",
  friendly_direct: "Friendly, clear, upbeat, and concise — gets right to the point with kindness.",
  custom: "Follow the custom voice instructions closely.",
};

const EMOJI_GUIDE: Record<string, string> = {
  none: "Use zero emojis.",
  light: "Use 1 to 2 tasteful, warm emojis.",
  fun: "Use 3 to 4 fun, celebratory emojis naturally placed.",
};

const DEFAULT_ALLOWED_ORIGINS: readonly string[] = [
  "https://locdinwithfaith.oilgateai.com",
  "https://locdinwithfaith.com",
  "https://www.locdinwithfaith.com",
  "https://oilgate-ai-clients.github.io",
];

const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Cache-Control": "no-store",
};

const CORS_ALLOW_HEADERS = "authorization, content-type";
const CORS_ALLOW_METHODS = "POST, OPTIONS";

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

function isTruthyFlag(value?: string): boolean {
  const normalized = String(value ?? "").trim().toLowerCase();
  return normalized === "true" || normalized === "1";
}

function matchAllowedOrigin(originHeader: string | null, env?: Partial<Env>): string | null {
  if (!originHeader) return null;
  const normalized = normalizeOrigin(originHeader);
  if (!normalized) return null;

  const allowed = new Set<string>();
  const configured = String(env?.ALLOWED_ORIGINS ?? "").trim();
  if (configured) {
    for (const part of configured.split(",")) {
      const candidate = normalizeOrigin(part);
      if (candidate) allowed.add(candidate);
    }
  } else {
    for (const origin of DEFAULT_ALLOWED_ORIGINS) {
      const candidate = normalizeOrigin(origin);
      if (candidate) allowed.add(candidate);
    }
    const siteUrl = String(env?.SITE_URL ?? "").trim();
    if (siteUrl) {
      const candidate = normalizeOrigin(siteUrl);
      if (candidate) allowed.add(candidate);
    }
  }

  if (allowed.has(normalized)) return normalized;
  if (isTruthyFlag(env?.ALLOW_LOCALHOST_CORS) && isLocalhostOrigin(normalized)) {
    return normalized;
  }
  return null;
}

function buildResponseHeaders(request?: Request, env?: Partial<Env>): Record<string, string> {
  const matchedOrigin = matchAllowedOrigin(request?.headers.get("Origin") ?? null, env);
  const headers: Record<string, string> = {
    ...SECURITY_HEADERS,
    Vary: "Origin",
    "Access-Control-Allow-Headers": CORS_ALLOW_HEADERS,
    "Access-Control-Allow-Methods": CORS_ALLOW_METHODS,
  };
  if (matchedOrigin) {
    headers["Access-Control-Allow-Origin"] = matchedOrigin;
  }
  return headers;
}

function json(request: Request, env: Partial<Env>, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...buildResponseHeaders(request, env),
      "Content-Type": "application/json",
    },
  });
}

function extractPlaceholders(text: string): string[] {
  const matches = text.match(/\{\{[a-z0-9_]+\}\}/gi) ?? [];
  return [...new Set(matches)];
}

export async function onRequestOptions(context?: { request?: Request; env?: Partial<Env> }): Promise<Response> {
  const request = context?.request;
  const env = context?.env;
  const originHeader = request?.headers.get("Origin") ?? null;
  const matchedOrigin = matchAllowedOrigin(originHeader, env);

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

  return new Response(null, { status: 204, headers: buildResponseHeaders(request, env) });
}

export async function onRequestPost(context: { request: Request; env: Env }): Promise<Response> {
  const { request, env } = context;
  const respond = (body: unknown, status = 200) => json(request, env, body, status);

  const authHeader = request.headers.get("Authorization") ?? "";
  if (!authHeader.startsWith("Bearer ")) {
    return respond({ error: "Authentication required" }, 401);
  }

  const supabaseUrl = (env.SUPABASE_URL || DEFAULT_SUPABASE_URL).replace(/\/+$/, "");
  const supabaseKey = env.SUPABASE_ANON_KEY || DEFAULT_SUPABASE_ANON_KEY;

  // Verify the caller is an authenticated Faith studio admin via Supabase RPC.
  let isAdmin = false;
  try {
    const rpcRes = await fetch(`${supabaseUrl}/rest/v1/rpc/is_studio_admin`, {
      method: "POST",
      headers: {
        apikey: supabaseKey,
        Authorization: authHeader,
        "Content-Type": "application/json",
      },
      body: "{}",
    });
    if (rpcRes.status === 401) return respond({ error: "Invalid or expired session" }, 401);
    if (!rpcRes.ok) return respond({ error: `Admin check failed (HTTP ${rpcRes.status})` }, 403);
    const val = await rpcRes.json();
    isAdmin = val === true;
  } catch {
    return respond({ error: "Could not verify studio admin session" }, 502);
  }

  if (!isAdmin) {
    return respond({ error: "Studio admin access required" }, 403);
  }

  if (!env.AI || typeof env.AI.run !== "function") {
    return respond({ error: "Workers AI binding (AI) is not configured on this Pages project" }, 503);
  }

  let payload: {
    templateKey?: string;
    channel?: string;
    message?: string;
    voicePreset?: string;
    voiceInstructions?: string;
    emojiLevel?: string;
    includeTipReview?: boolean;
    includeReschedule?: boolean;
    signOff?: string;
    variationSeed?: string | number;
    toneHint?: string;
  };
  try {
    payload = await request.json();
  } catch {
    return respond({ error: "Invalid JSON body" }, 400);
  }

  const draft = String(payload.message ?? "").trim();
  if (!draft) return respond({ error: "Message text is required" }, 400);
  if (draft.length > 2000) return respond({ error: "Message too long (max 2000 chars)" }, 400);

  const channel = payload.channel === "sms" ? "sms" : "email";
  const templateKey = String(payload.templateKey ?? "").trim().slice(0, 60);
  const voicePreset = String(payload.voicePreset ?? "bubbly_warm").trim();
  const voiceInstructions = String(payload.voiceInstructions ?? payload.toneHint ?? "").trim().slice(0, 400);
  const emojiLevel = payload.emojiLevel === "none" || payload.emojiLevel === "fun" ? payload.emojiLevel : "light";
  const includeTipReview = payload.includeTipReview === true;
  const includeReschedule = payload.includeReschedule === true;
  const signOff = String(payload.signOff ?? "").trim().slice(0, 80);
  const variationSeed = String(payload.variationSeed ?? Date.now()).slice(0, 40);

  const requiredTokens = extractPlaceholders(draft);
  if (includeTipReview) {
    if (!requiredTokens.includes("{{review_link}}")) requiredTokens.push("{{review_link}}");
    if (!requiredTokens.includes("{{tip_link}}")) requiredTokens.push("{{tip_link}}");
  }

  const systemPrompt = [
    "You are the real-time studio copywriter for Loc'd In with Faith, a Central Phoenix loc studio run by Faith Cordero.",
    "Rewrite the client message draft with FRESH, genuinely original wording every time — do not copy the draft verbatim.",
    `Voice style: ${VOICE_GUIDE[voicePreset] || VOICE_GUIDE.bubbly_warm}`,
    voiceInstructions ? `Extra voice direction: ${voiceInstructions}` : "",
    `Emoji rule: ${EMOJI_GUIDE[emojiLevel]}`,
    includeTipReview ? "Naturally invite a quick review ({{review_link}}) or tip ({{tip_link}})." : "",
    includeReschedule ? "Include a warm note that they can reply or reschedule anytime if plans change." : "",
    signOff ? `Close naturally using this sign-off name: ${signOff}` : "",
    channel === "sms" ? "Channel: SMS — keep concise (under 290 characters)." : "Channel: Email — warm, scannable, 2 to 4 crisp sentences.",
    "Hard rules:",
    "1. Keep EVERY placeholder token EXACTLY verbatim (e.g., {{client_name}}, {{service_name}}, {{date}}, {{time}}, {{deposit}}, {{total}}, {{address}}, {{tip_link}}, {{review_link}}).",
    "2. Do not invent prices, discounts, or policies not mentioned in the draft.",
    "3. Output ONLY the rewritten message text. No quotes, no labels, no preamble.",
  ]
    .filter(Boolean)
    .join("\n");

  const userPrompt = [
    `Fresh rewrite request #${variationSeed} for template "${templateKey || "general"}" (${channel.toUpperCase()}).`,
    requiredTokens.length ? `Must include verbatim tokens: ${requiredTokens.join(", ")}` : "",
    "",
    "Draft to rewrite freshly:",
    draft,
  ]
    .filter(Boolean)
    .join("\n");

  const model = env.AI_MODEL || DEFAULT_MODEL;
  try {
    const result = await env.AI.run(model, {
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
      temperature: 0.9,
      max_tokens: channel === "sms" ? 200 : 420,
    });

    let polished = String(result?.response ?? result?.result?.response ?? "").trim();
    if (!polished) return respond({ error: "Workers AI returned an empty response" }, 502);

    if ((polished.startsWith('"') && polished.endsWith('"')) || (polished.startsWith("'") && polished.endsWith("'"))) {
      polished = polished.slice(1, -1).trim();
    }

    const missing = requiredTokens.filter((tok) => !polished.includes(tok));
    if (missing.length) {
      polished = `${polished} ${missing.join(" ")}`.trim();
    }

    return respond({
      polished,
      model,
      source: "cloudflare_workers_ai",
      preservedPlaceholders: requiredTokens.length,
    });
  } catch (err) {
    return respond({ error: err instanceof Error ? err.message : "Workers AI request failed" }, 502);
  }
}