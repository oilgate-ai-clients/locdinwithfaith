// Portable AI Message Polish Edge Function for Loc'd In with Faith
// Admin-only (`is_studio_admin()`).
// OWNER REQUIREMENT (2026-12-19): Wired STRICTLY to the FREE LiteLLM model/endpoint — NEVER the paid key.
// Required env vars (configured via Supabase Secrets, NO paid fallback aliases):
//   LITELLM_FREE_BASE_URL  (required — base URL ending before /chat/completions)
//   LITELLM_FREE_API_KEY   (required — free-tier LiteLLM key ONLY)
//   LITELLM_FREE_MODEL     (optional — defaults to gemini-3.8-flash-free; MUST match *-free allowlist)

import { createClient } from "npm:@supabase/supabase-js@2.120.1";
import { checkSlidingWindowRateLimit, rateLimitResponse } from "../_shared/rate-limit.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const POLISH_RATE_LIMIT_MAX_REQUESTS = 20;
const POLISH_RATE_LIMIT_WINDOW_SECONDS = 15 * 60;

const DEFAULT_FREE_MODEL = "gemini-3.8-flash-free";
const ALLOWED_FREE_MODELS = new Set([
  "gemini-3.8-flash-free",
  "gemini-3.5-flash-free",
  "cloudflare-gemma-4-26b-a4b-free",
  "cloudflare-glm-4.7-flash-free",
  "cloudflare-nemotron-3-120b-a12b-free",
  "groq-qwen3.8-27b-free",
  "groq-gpt-oss-120b-free",
  "groq-gpt-oss-20b-free",
  "openrouter-nemotron-3-ultra-free",
  "openrouter-nemotron-3.5-lightning-free",
]);

const SYSTEM_PROMPT = [
  "You are the friendly studio copywriter for Loc'd In with Faith, a Central Phoenix loc studio run by Faith Cordero.",
  "Rewrite the provided client message template in a bubbly, warm, fun, welcoming, and polished customer-service voice.",
  "Rules:",
  "1. Preserve EVERY placeholder token verbatim (for example: {{client_name}}, {{service_name}}, {{date}}, {{time}}, {{deposit}}, {{total}}, {{balance}}, {{address}}, {{tip_link}}, {{review_link}}). Do not remove, rename, or break any {{...}} token.",
  "2. Keep it concise, clear, and easy to read. For SMS channel, keep under 300 characters.",
  "3. Do not invent discounts, policies, or prices that are not in the draft.",
  "4. Return ONLY the rewritten message text with no quotes or preamble.",
].join("\n");

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function extractPlaceholders(text: string): string[] {
  const matches = text.match(/\{\{[a-z0-9_]+\}\}/gi) ?? [];
  return [...new Set(matches)];
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  const rateLimitClient = supabaseUrl && serviceKey
    ? createClient(supabaseUrl, serviceKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      })
    : null;

  const rateCheck = await checkSlidingWindowRateLimit({
    req,
    scope: "polish_client_message",
    maxRequests: POLISH_RATE_LIMIT_MAX_REQUESTS,
    windowSeconds: POLISH_RATE_LIMIT_WINDOW_SECONDS,
    rpcClient: rateLimitClient,
  });
  if (!rateCheck.allowed) {
    return rateLimitResponse(
      corsHeaders,
      rateCheck.retryAfterSeconds,
      "Too many AI polish requests. Please try again later.",
    );
  }

  const authHeader = req.headers.get("Authorization") ?? "";
  if (!authHeader.startsWith("Bearer ")) {
    return json({ error: "Authentication required" }, 401);
  }

  if (!supabaseUrl || !supabaseAnonKey) {
    return json({ error: "Supabase environment not configured" }, 500);
  }

  const supabase = createClient(supabaseUrl, supabaseAnonKey, {
    global: { headers: { Authorization: authHeader } },
  });

  const { data: isAdmin, error: adminErr } = await supabase.rpc("is_studio_admin");
  if (adminErr || !isAdmin) {
    return json({ error: "Studio admin access required" }, 403);
  }

  let payload: { templateKey?: string; channel?: string; message?: string; toneHint?: string };
  try {
    payload = await req.json();
  } catch {
    return json({ error: "Invalid JSON body" }, 400);
  }

  const draft = (payload.message ?? "").trim();
  if (!draft) return json({ error: "Message text is required" }, 400);
  if (draft.length > 2000) return json({ error: "Message too long (max 2000 chars)" }, 400);

  const templateKey = String(payload.templateKey ?? "").trim().slice(0, 60);
  const toneHint = String(payload.toneHint ?? "").trim().slice(0, 200);
  const channel = payload.channel === "sms" ? "sms" : "email";
  const placeholders = extractPlaceholders(draft);

  // FREE LiteLLM endpoint ONLY — no fallback aliases, never a paid key.
  const baseUrl = (Deno.env.get("LITELLM_FREE_BASE_URL") ?? "").replace(/\/+$/, "");
  const apiKey = Deno.env.get("LITELLM_FREE_API_KEY") ?? "";
  const configuredModel = (Deno.env.get("LITELLM_FREE_MODEL") ?? DEFAULT_FREE_MODEL).trim();

  if (!baseUrl || !apiKey) {
    return json({ error: "Free AI polish endpoint is not configured yet" }, 503);
  }

  if (!ALLOWED_FREE_MODELS.has(configuredModel) && !/-free$/i.test(configuredModel)) {
    return json({ error: "Configured model is not on the approved free-tier allowlist" }, 400);
  }

  const userPrompt = [
    `Channel: ${channel.toUpperCase()}`,
    templateKey ? `Template: ${templateKey}` : "",
    toneHint ? `Tone note: ${toneHint}` : "",
    placeholders.length ? `Required placeholders to preserve verbatim: ${placeholders.join(", ")}` : "",
    "",
    "Draft message:",
    draft,
  ]
    .filter(Boolean)
    .join("\n");

  try {
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: configuredModel,
        temperature: 0.7,
        max_tokens: channel === "sms" ? 180 : 420,
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: userPrompt },
        ],
      }),
    });

    if (!res.ok) {
      return json({ error: `AI polish provider returned HTTP ${res.status}` }, 502);
    }

    const data = (await res.json()) as {
      choices?: { message?: { content?: string } }[];
    };
    let polished = (data.choices?.[0]?.message?.content ?? "").trim();
    if (!polished) return json({ error: "Empty AI polish response" }, 502);

    if ((polished.startsWith('"') && polished.endsWith('"')) || (polished.startsWith("'") && polished.endsWith("'"))) {
      polished = polished.slice(1, -1).trim();
    }

    const missing = placeholders.filter((token) => !polished.includes(token));
    if (missing.length) {
      polished = `${polished}\n\n${missing.join(" · ")}`.trim();
    }

    return json({ polished, model: configuredModel, source: "ai", preservedPlaceholders: placeholders.length });
  } catch (err) {
    return json({ error: err instanceof Error ? err.message : "AI polish request failed" }, 502);
  }
});
