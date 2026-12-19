import { expect, test } from "bun:test";

import { cleanCode, codeLooksComplete, emailLooksRight, readAuthLink } from "./auth-link";

test("a magic link or Google return carries the session after the #", () => {
  expect(readAuthLink("https://app.example/sign-in#access_token=aaa&refresh_token=bbb&type=magiclink")).toEqual({ kind: "tokens", accessToken: "aaa", refreshToken: "bbb" });
  expect(readAuthLink("myapp://sign-in#access_token=aaa&expires_in=3600&refresh_token=bbb")).toEqual({ kind: "tokens", accessToken: "aaa", refreshToken: "bbb" });
});

test("an access token without its refresh token is not a session", () => {
  expect(readAuthLink("https://app.example/sign-in#access_token=aaa")).toEqual({ kind: "none" });
});

test("an expired or refused link is reported as a problem, never as a sign-in", () => {
  expect(readAuthLink("https://app.example/sign-in#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid")).toEqual({ kind: "problem", code: "otp_expired" });
  expect(readAuthLink("https://app.example/sign-in?error=access_denied#access_token=aaa&refresh_token=bbb")).toEqual({ kind: "problem", code: "access_denied" });
});

test("a one-time code or a token hash in the address is recognised", () => {
  expect(readAuthLink("https://app.example/sign-in?code=abc-123")).toEqual({ kind: "code", code: "abc-123" });
  expect(readAuthLink("https://app.example/sign-in?token_hash=h4sh&type=magiclink")).toEqual({ kind: "hash", tokenHash: "h4sh", type: "magiclink" });
  expect(readAuthLink("https://app.example/sign-in?token_hash=h4sh&type=nonsense")).toEqual({ kind: "none" });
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
  expect(emailLooksRight(" oilgateai@gmail.com ")).toBe(true);
  expect(emailLooksRight("oilgateai")).toBe(false);
  expect(emailLooksRight("a@b")).toBe(false);
});
