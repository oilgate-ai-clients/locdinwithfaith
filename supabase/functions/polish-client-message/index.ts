// Retired Supabase Edge Function: polish-client-message
// External non-ZDR free-tier LiteLLM egress has been permanently disabled.
// All admin AI message polishing is consolidated onto the single ZDR-hardened
// Cloudflare Pages Function at POST /api/polish-message.

const ALLOWED_CORS_ORIGINS = new Set<string>([
  "https://locdinwithfaith.oilgateai.com",
]);

const BASE_CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  Vary: "Origin",
};

function buildCorsHeaders(origin: string | null): Record<string, string> {
  if (origin && ALLOWED_CORS_ORIGINS.has(origin)) {
    return {
      ...BASE_CORS_HEADERS,
      "Access-Control-Allow-Origin": origin,
    };
  }
  return { ...BASE_CORS_HEADERS };
}

Deno.serve((req: Request): Response => {
  const origin = req.headers.get("Origin");
  const corsHeaders = buildCorsHeaders(origin);

  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  return new Response(
    JSON.stringify({
      error: "This endpoint has been retired. Use /api/polish-message instead.",
    }),
    {
      status: 410,
      headers: {
        ...corsHeaders,
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      },
    },
  );
});
