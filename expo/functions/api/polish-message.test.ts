// Unit tests for Cloudflare Pages Function expo/functions/api/polish-message.ts
// Verifies strict origin CORS allowlist and 6/6 security headers + Cache-Control: no-store.

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { onRequestOptions, onRequestPost } from "./polish-message";

const REQUIRED_SECURITY_HEADERS: Record<string, string> = {
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Cache-Control": "no-store",
  Vary: "Origin",
};

function expectAllSecurityHeaders(headers: Headers) {
  for (const [name, expected] of Object.entries(REQUIRED_SECURITY_HEADERS)) {
    expect(headers.get(name)).toBe(expected);
  }
}

const dummyEnv = {
  AI: {
    run: async () => ({ response: "Polished message" }),
  },
};

describe("polish-message Cloudflare Pages Function CORS and security headers", () => {
  test("allowed production origin https://locdinwithfaith.com receives echoed ACAO and 6/6 security headers on OPTIONS and POST", async () => {
    const optReq = new Request("https://locdinwithfaith.com/api/polish-message", {
      method: "OPTIONS",
      headers: { Origin: "https://locdinwithfaith.com" },
    });
    const optRes = await onRequestOptions({ request: optReq, env: dummyEnv });
    expect(optRes.status).toBe(204);
    expect(optRes.headers.get("Access-Control-Allow-Origin")).toBe("https://locdinwithfaith.com");
    expectAllSecurityHeaders(optRes.headers);

    const postReq = new Request("https://locdinwithfaith.com/api/polish-message", {
      method: "POST",
      headers: { Origin: "https://locdinwithfaith.com" },
    });
    const postRes = await onRequestPost({ request: postReq, env: dummyEnv });
    expect(postRes.status).toBe(401);
    expect(postRes.headers.get("Access-Control-Allow-Origin")).toBe("https://locdinwithfaith.com");
    expectAllSecurityHeaders(postRes.headers);
  });

  test("untrusted origin https://evil.example receives 403 on OPTIONS and no ACAO header on POST", async () => {
    const optReq = new Request("https://locdinwithfaith.com/api/polish-message", {
      method: "OPTIONS",
      headers: { Origin: "https://evil.example" },
    });
    const optRes = await onRequestOptions({ request: optReq, env: dummyEnv });
    expect(optRes.status).toBe(403);
    expect(optRes.headers.get("Access-Control-Allow-Origin")).toBeNull();
    expectAllSecurityHeaders(optRes.headers);

    const postReq = new Request("https://locdinwithfaith.com/api/polish-message", {
      method: "POST",
      headers: { Origin: "https://evil.example" },
    });
    const postRes = await onRequestPost({ request: postReq, env: dummyEnv });
    expect(postRes.status).toBe(401);
    expect(postRes.headers.get("Access-Control-Allow-Origin")).toBeNull();
    expect(postRes.headers.get("Access-Control-Allow-Origin")).not.toBe("*");
    expectAllSecurityHeaders(postRes.headers);
  });

  test("requests without an Origin header succeed without failing and still emit 6/6 security headers", async () => {
    const optReq = new Request("https://locdinwithfaith.com/api/polish-message", { method: "OPTIONS" });
    const optRes = await onRequestOptions({ request: optReq, env: dummyEnv });
    expect(optRes.status).toBe(204);
    expect(optRes.headers.get("Access-Control-Allow-Origin")).toBeNull();
    expectAllSecurityHeaders(optRes.headers);

    const postReq = new Request("https://locdinwithfaith.com/api/polish-message", { method: "POST" });
    const postRes = await onRequestPost({ request: postReq, env: dummyEnv });
    expect(postRes.status).toBe(401);
    expect(postRes.headers.get("Access-Control-Allow-Origin")).toBeNull();
    expectAllSecurityHeaders(postRes.headers);
  });

  test("http://localhost:8081 is rejected unless ALLOW_LOCALHOST_CORS=true", async () => {
    const blockedReq = new Request("https://locdinwithfaith.com/api/polish-message", {
      method: "OPTIONS",
      headers: { Origin: "http://localhost:8081" },
    });
    const blockedRes = await onRequestOptions({ request: blockedReq, env: dummyEnv });
    expect(blockedRes.status).toBe(403);
    expect(blockedRes.headers.get("Access-Control-Allow-Origin")).toBeNull();

    const allowedRes = await onRequestOptions({
      request: blockedReq,
      env: { ...dummyEnv, ALLOW_LOCALHOST_CORS: "true" },
    });
    expect(allowedRes.status).toBe(204);
    expect(allowedRes.headers.get("Access-Control-Allow-Origin")).toBe("http://localhost:8081");
    expectAllSecurityHeaders(allowedRes.headers);
  });

  test("all edge handlers remove wildcard CORS and wire security headers", () => {
    const repoRoot = resolve(import.meta.dir, "../../..");
    const allHandlers = [
      "expo/functions/api/polish-message.ts",
      "supabase/functions/create-booking-checkout/index.ts",
      "supabase/functions/create-booking-upload-url/index.ts",
      "supabase/functions/create-booking-upload-url/handler.ts",
      "supabase/functions/booking-payment-status/handler.ts",
      "supabase/functions/stripe-checkout-webhook/handler.ts",
      "supabase/functions/ogid-admin-session/index.ts",
      "supabase/functions/polish-client-message/index.ts",
      "supabase/functions/send-booking-notification/handler.ts",
    ];

    for (const relPath of allHandlers) {
      const src = readFileSync(resolve(repoRoot, relPath), "utf8");
      expect(src).not.toMatch(/Access-Control-Allow-Origin["']?\s*:\s*["']\*["']/);
    }

    const supabaseHandlers = [
      "supabase/functions/create-booking-checkout/index.ts",
      "supabase/functions/create-booking-upload-url/index.ts",
      "supabase/functions/create-booking-upload-url/handler.ts",
      "supabase/functions/booking-payment-status/handler.ts",
      "supabase/functions/stripe-checkout-webhook/handler.ts",
      "supabase/functions/ogid-admin-session/index.ts",
      "supabase/functions/polish-client-message/index.ts",
      "supabase/functions/send-booking-notification/handler.ts",
    ];
    for (const relPath of supabaseHandlers) {
      const src = readFileSync(resolve(repoRoot, relPath), "utf8");
      expect(src).toContain("../_shared/security-headers.ts");
    }

    const supabaseEntrypoints = [
      "supabase/functions/create-booking-checkout/index.ts",
      "supabase/functions/create-booking-upload-url/index.ts",
      "supabase/functions/booking-payment-status/index.ts",
      "supabase/functions/stripe-checkout-webhook/index.ts",
      "supabase/functions/ogid-admin-session/index.ts",
      "supabase/functions/send-booking-notification/index.ts",
    ];
    for (const relPath of supabaseEntrypoints) {
      const src = readFileSync(resolve(repoRoot, relPath), "utf8");
      expect(src).toContain('npm:@supabase/supabase-js@2.120.1');
    }
  });

  test("non-object JSON bodies (null, array, primitives) return HTTP 400 with security and CORS headers", async () => {
    let aiCalls = 0;
    const trackedEnv = {
      AI: {
        run: async () => {
          aiCalls += 1;
          return { response: "Polished message" };
        },
      },
    };

    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response("true", {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })) as unknown as typeof fetch;

    try {
      for (const rawBody of ["null", "[]", '"string"', "123", "true"]) {
        const postReq = new Request("https://locdinwithfaith.com/api/polish-message", {
          method: "POST",
          headers: {
            Authorization: "Bearer synthetic-admin-token",
            "Content-Type": "application/json",
            Origin: "https://locdinwithfaith.com",
          },
          body: rawBody,
        });
        const postRes = await onRequestPost({ request: postReq, env: trackedEnv });
        expect(postRes.status).toBe(400);
        expect(await postRes.json()).toEqual({ error: "Invalid JSON body" });
        expect(postRes.headers.get("Access-Control-Allow-Origin")).toBe("https://locdinwithfaith.com");
        expectAllSecurityHeaders(postRes.headers);
      }
      expect(aiCalls).toBe(0);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
