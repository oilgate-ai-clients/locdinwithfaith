import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { cleanCode, codeLooksComplete, emailLooksRight, readAuthLink, stripAuthCallbackParams } from "./auth-link";

test("raw session tokens in a link hash or query string are rejected", () => {
  expect(readAuthLink("https://app.example/sign-in#access_token=inert-test-access-token&refresh_token=inert-test-refresh-token&type=magiclink")).toEqual({ kind: "none" });
  expect(readAuthLink("https://app.example/sign-in?access_token=inert-test-access-token-q&refresh_token=inert-test-refresh-token-q")).toEqual({ kind: "none" });
  expect(readAuthLink("myapp://sign-in#access_token=inert-a&expires_in=3600&refresh_token=inert-b")).toEqual({ kind: "none" });
  expect(readAuthLink("https://app.example/sign-in#access_token=inert-a")).toEqual({ kind: "none" });
});

test("an expired or refused link is reported as a problem, never as a sign-in", () => {
  expect(readAuthLink("https://app.example/sign-in#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid")).toEqual({ kind: "problem", code: "otp_expired" });
  expect(readAuthLink("https://app.example/sign-in?error=access_denied#access_token=inert-a&refresh_token=inert-b")).toEqual({ kind: "problem", code: "access_denied" });
});

test("a PKCE code or a token hash in the address is recognised", () => {
  expect(readAuthLink("https://app.example/sign-in?code=abc-123")).toEqual({ kind: "code", code: "abc-123" });
  expect(readAuthLink("https://app.example/sign-in?code=abc-123", { expectedState: "expected-nonce" })).toEqual({ kind: "code", code: "abc-123" });
  expect(readAuthLink("https://app.example/sign-in?token_hash=h4sh&type=magiclink")).toEqual({ kind: "hash", tokenHash: "h4sh", type: "magiclink" });
  expect(readAuthLink("https://app.example/sign-in?token_hash=h4sh&type=nonsense")).toEqual({ kind: "none" });
});

test("present-but-empty or mismatched state on a code callback is rejected as invalid_state", () => {
  expect(readAuthLink("https://app.example/sign-in?code=test&state=")).toEqual({ kind: "problem", code: "invalid_state" });
  expect(readAuthLink("https://app.example/sign-in?code=test&state")).toEqual({ kind: "problem", code: "invalid_state" });
  expect(readAuthLink("https://app.example/sign-in?code=test&state=%20%20")).toEqual({ kind: "problem", code: "invalid_state" });
  expect(readAuthLink("https://app.example/sign-in#code=test&state=")).toEqual({ kind: "problem", code: "invalid_state" });
  expect(readAuthLink("https://app.example/sign-in?code=test&state=wrong", { expectedState: "right" })).toEqual({ kind: "problem", code: "invalid_state" });
  expect(readAuthLink("https://app.example/sign-in?code=test&state=right", { expectedState: "right" })).toEqual({ kind: "code", code: "test" });
});

test("stripAuthCallbackParams clears sensitive callback params while keeping unrelated params", () => {
  expect(stripAuthCallbackParams("https://app.example/sign-in#access_token=inert-a&refresh_token=inert-b")).toBe("https://app.example/sign-in");
  expect(stripAuthCallbackParams("https://app.example/sign-in?access_token=inert-a&refresh_token=inert-b")).toBe("https://app.example/sign-in");
  expect(stripAuthCallbackParams("https://app.example/sign-in?code=abc-123&mode=up")).toBe("https://app.example/sign-in?mode=up");
  expect(stripAuthCallbackParams("https://app.example/sign-in?mode=up#error=access_denied&error_code=otp_expired")).toBe("https://app.example/sign-in?mode=up");
  expect(stripAuthCallbackParams("https://app.example/sign-in?mode=up#access_token=inert-a&section=top")).toBe("https://app.example/sign-in?mode=up#section=top");
  expect(stripAuthCallbackParams("https://app.example/sign-in?code=abc-123&mode=up#error=access_denied&section=top")).toBe("https://app.example/sign-in?mode=up#section=top");
  expect(stripAuthCallbackParams("https://app.example/sign-in?code=abc-123#section=top")).toBe("https://app.example/sign-in#section=top");
  expect(stripAuthCallbackParams("https://app.example/sign-in?mode=up#section=top")).toBe("https://app.example/sign-in?mode=up#section=top");
  expect(stripAuthCallbackParams("https://app.example/sign-in?mode=up")).toBe("https://app.example/sign-in?mode=up");
});

test("Supabase client enforces PKCE with detectSessionInUrl disabled and auth.tsx never calls auth.setSession", () => {
  const clientSource = readFileSync(join(import.meta.dir, "..", "integrations", "supabase", "client.ts"), "utf8");
  expect(clientSource).toContain('flowType: "pkce"');
  expect(clientSource).toContain("detectSessionInUrl: false");
  const authSource = readFileSync(join(import.meta.dir, "auth.tsx"), "utf8");
  expect(authSource).not.toContain("auth.setSession");
});

test("an ordinary address carries no sign-in", () => {
  expect(readAuthLink("https://app.example/sign-in")).toEqual({ kind: "none" });
  expect(readAuthLink("https://app.example/book?service=retwist")).toEqual({ kind: "none" });
});

test("a pasted code keeps only its digits and needs at least 6 of them", () => {
  expect(cleanCode(" 123 456 ")).toBe("123456");
  expect(codeLooksComplete("12345")).toBe(false);
  expect(codeLooksComplete("123-456")).toBe(true);
  expect(codeLooksComplete("12345678901")).toBe(false);
});

test("an email needs a name, an @ and a domain", () => {
  expect(emailLooksRight(" stylist@example.com ")).toBe(true);
  expect(emailLooksRight("stylist")).toBe(false);
  expect(emailLooksRight("a@b")).toBe(false);
});
