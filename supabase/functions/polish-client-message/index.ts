// Retired Supabase Edge Function: polish-client-message
// External non-ZDR free-tier LiteLLM egress has been permanently disabled.
// All admin AI message polishing is consolidated onto the single ZDR-hardened
// Cloudflare Pages Function at POST /api/polish-message.

import { handleCorsPreflight, jsonResponse } from "../_shared/security-headers.ts";

Deno.serve((req: Request): Response => {
  if (req.method === "OPTIONS") {
    return handleCorsPreflight(req);
  }

  return jsonResponse(
    req,
    {
      error: "This endpoint has been retired. Use /api/polish-message instead.",
    },
    410,
  );
});
