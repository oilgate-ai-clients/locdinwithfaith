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

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

function extractPlaceholders(text: string): string[] {
  const matches = text.match(/\{\{[a-z0-9_]+\}\}/gi) ?? [];
  return [...new Set(matches)];
}

export async function onRequestOptions(): Promise<Response> {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function onRequestPost(context: { request: Request; env: Env }): Promise<Response> {
  const { request, env } = context;

  const authHeader = request.headers.get("Authorization") ?? "";
  if (!authHeader.startsWith("Bearer ")) {
    return json({ error: "Authentication required" }, 401);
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
    if (rpcRes.status === 401) return json({ error: "Invalid or expired session" }, 401);
    if (!rpcRes.ok) return json({ error: `Admin check failed (HTTP ${rpcRes.status})` }, 403);
    const val = await rpcRes.json();
    isAdmin = val === true;
  } catch {
    return json({ error: "Could not verify studio admin session" }, 502);
  }

  if (!isAdmin) {
    return json({ error: "Studio admin access required" }, 403);
  }

  if (!env.AI || typeof env.AI.run !== "function") {
    return json({ error: "Workers AI binding (AI) is not configured on this Pages project" }, 503);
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
    return json({ error: "Invalid JSON body" }, 400);
  }

  const draft = String(payload.message ?? "").trim();
  if (!draft) return json({ error: "Message text is required" }, 400);
  if (draft.length > 2000) return json({ error: "Message too long (max 2000 chars)" }, 400);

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
    if (!polished) return json({ error: "Workers AI returned an empty response" }, 502);

    if ((polished.startsWith('"') && polished.endsWith('"')) || (polished.startsWith("'") && polished.endsWith("'"))) {
      polished = polished.slice(1, -1).trim();
    }

    const missing = requiredTokens.filter((tok) => !polished.includes(tok));
    if (missing.length) {
      polished = `${polished} ${missing.join(" ")}`.trim();
    }

    return json({
      polished,
      model,
      source: "cloudflare_workers_ai",
      preservedPlaceholders: requiredTokens.length,
    });
  } catch (err) {
    return json({ error: err instanceof Error ? err.message : "Workers AI request failed" }, 502);
  }
}