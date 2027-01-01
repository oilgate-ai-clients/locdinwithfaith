import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";

import {
  handleOgIdAdminSessionExchange,
  isVerifiedCrewOwnerUser,
  OGID_STUDIO_SLUG,
} from "../../supabase/functions/_shared/ogid-session.ts";
import { handleRequest as handleUploadUrlRequest } from "../../supabase/functions/create-booking-upload-url/handler.ts";
import { handleRequest as handleNotificationRequest } from "../../supabase/functions/send-booking-notification/handler.ts";

const REPO_ROOT = path.resolve(import.meta.dirname, "..", "..");
const OGID_BASE = "https://qapbcjvcslablonfpuyd.supabase.co";

// Four synthetic verified owner emails (never real personal emails).
const SYNTHETIC_OWNER_EMAILS = [
  "owner-primary@example.test",
  "owner-secondary@example.test",
  "owner-studio@example.test",
  "owner-backup@example.test",
] as const;

function createOgIdFetchMock(options: {
  usersByToken: Record<string, { email: string; email_confirmed_at?: string | null }>;
  meByToken: Record<
    string,
    | { status: number; body: unknown }
    | { throwError: Error }
  >;
}) {
  const calls: Array<{ url: string; headers: Record<string, string> }> = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const headers = (init?.headers ?? {}) as Record<string, string>;
    calls.push({ url, headers });

    const authHeader = String(headers.Authorization ?? headers.authorization ?? "");
    const token = authHeader.replace(/^Bearer\s+/i, "");

    if (url.endsWith("/auth/v1/user")) {
      const user = options.usersByToken[token];
      if (!user) return new Response(JSON.stringify({ error: "invalid_token" }), { status: 401 });
      return new Response(JSON.stringify(user), { status: 200 });
    }

    if (url.endsWith("/functions/v1/oilgate-id/me")) {
      const me = options.meByToken[token];
      if (!me) return new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 });
      if ("throwError" in me) throw me.throwError;
      return new Response(
        typeof me.body === "string" ? me.body : JSON.stringify(me.body),
        { status: me.status },
      );
    }

    return new Response(JSON.stringify({ error: "not_found" }), { status: 404 });
  }) as typeof fetch;

  return { fetchImpl, calls };
}

describe("OG-ID live crew:owner membership verification", () => {
  test("authorizes all four verified OG-ID crew:owner emails without any studio_admins rows and syncs owner claims", async () => {
    const syncedClaims: Array<{
      email: string;
      userId?: string | null;
      isOwner: boolean;
      personId?: string | null;
    }> = [];

    for (let i = 0; i < SYNTHETIC_OWNER_EMAILS.length; i++) {
      const email = SYNTHETIC_OWNER_EMAILS[i];
      const token = `og-owner-token-${i + 1}`;
      const personId = `person-owner-${i + 1}`;
      const { fetchImpl, calls } = createOgIdFetchMock({
        usersByToken: {
          [token]: { email, email_confirmed_at: "2026-12-30T00:00:00Z" },
        },
        meByToken: {
          [token]: {
            status: 200,
            body: {
              person: { id: personId, name: `Synthetic Owner ${i + 1}` },
              emails: [...SYNTHETIC_OWNER_EMAILS],
              apps: [{ slug: "crew", level: "owner" }],
            },
          },
        },
      });

      const res = await handleOgIdAdminSessionExchange(
        { access_token: token },
        {
          ogIdSupabaseUrl: OGID_BASE,
          ogIdAnonKey: "test-ogid-anon",
          fetchImpl,
          // Empty studio_admins table: authorization must succeed purely via live OG-ID crew:owner.
          listAdminEmails: async () => ({ emails: [] }),
          generateMagicLinkTokenHash: async (targetEmail: string) => ({
            tokenHash: `hash:${targetEmail}`,
            userId: `uid-${i + 1}`,
          }),
          syncVerifiedOwnerClaim: async (claim) => {
            syncedClaims.push(claim);
            return { ok: true };
          },
        },
      );

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        token_hash: `hash:${email}`,
        type: "magiclink",
        email,
      });
      expect(calls.some((c) => c.url === `${OGID_BASE}/functions/v1/oilgate-id/me`)).toBe(true);
    }

    expect(syncedClaims).toHaveLength(4);
    for (let i = 0; i < SYNTHETIC_OWNER_EMAILS.length; i++) {
      expect(syncedClaims[i]).toEqual({
        email: SYNTHETIC_OWNER_EMAILS[i],
        userId: `uid-${i + 1}`,
        isOwner: true,
        personId: `person-owner-${i + 1}`,
      });
    }
  });

  test("rejects client-only, stranger, and non-owner crew:member accounts with HTTP 403 not_authorized and revokes stale claims", async () => {
    const cases = [
      {
        label: "client-only account (no apps)",
        token: "og-client-token",
        email: "client-only@example.test",
        apps: [],
      },
      {
        label: "stranger with non-owner crew:member grant",
        token: "og-member-token",
        email: "crew-member@example.test",
        apps: [{ slug: "crew", level: "member" }],
      },
      {
        label: "stranger with unrelated app owner grant",
        token: "og-other-app-token",
        email: "other-app@example.test",
        apps: [{ slug: "mindtherapy", level: "owner" }],
      },
      {
        label: "removed crew:owner (previously synced, now absent)",
        token: "og-revoked-owner-token",
        email: "former-owner@example.test",
        apps: [{ slug: "studio", level: "member" }],
      },
    ];

    for (const c of cases) {
      const revoked: Array<{ email: string; isOwner: boolean }> = [];
      let mintCalled = false;
      const { fetchImpl } = createOgIdFetchMock({
        usersByToken: {
          [c.token]: { email: c.email, email_confirmed_at: "2026-12-30T00:00:00Z" },
        },
        meByToken: {
          [c.token]: {
            status: 200,
            body: {
              person: { id: `person-${c.token}`, name: c.label },
              emails: [c.email],
              apps: c.apps,
            },
          },
        },
      });

      const res = await handleOgIdAdminSessionExchange(
        { access_token: c.token },
        {
          ogIdSupabaseUrl: OGID_BASE,
          ogIdAnonKey: "test-ogid-anon",
          fetchImpl,
          listAdminEmails: async () => ({ emails: [] }),
          generateMagicLinkTokenHash: async () => {
            mintCalled = true;
            return { tokenHash: "should-not-mint" };
          },
          syncVerifiedOwnerClaim: async (claim) => {
            revoked.push({ email: claim.email, isOwner: claim.isOwner });
            return { ok: true };
          },
        },
      );

      expect(res.status).toBe(403);
      expect(res.body.code).toBe("not_authorized");
      expect(mintCalled).toBe(false);
      expect(revoked).toEqual([{ email: c.email, isOwner: false }]);
    }
  });

  test("rejects crew:owner response when confirmed email is not in OG-ID person emails", async () => {
    const { fetchImpl } = createOgIdFetchMock({
      usersByToken: {
        "og-mismatch": { email: "spoofed@example.test", email_confirmed_at: "2026-12-30T00:00:00Z" },
      },
      meByToken: {
        "og-mismatch": {
          status: 200,
          body: {
            person: { id: "person-1", name: "Owner" },
            emails: ["owner-primary@example.test"],
            apps: [{ slug: "crew", level: "owner" }],
          },
        },
      },
    });

    const res = await handleOgIdAdminSessionExchange(
      { access_token: "og-mismatch" },
      {
        ogIdSupabaseUrl: OGID_BASE,
        ogIdAnonKey: "test-ogid-anon",
        fetchImpl,
        listAdminEmails: async () => ({ emails: [] }),
        generateMagicLinkTokenHash: async () => ({ tokenHash: "should-not-mint" }),
      },
    );

    expect(res.status).toBe(403);
    expect(res.body.code).toBe("not_authorized");
  });

  test("fails closed with HTTP 503 when OG-ID crew:owner lookup fails, times out, or returns invalid JSON", async () => {
    const failureModes = [
      { label: "network error", me: { throwError: new Error("ECONNRESET") } },
      { label: "timeout abort", me: { throwError: new DOMException("Timed out", "TimeoutError") } },
      { label: "upstream 500", me: { status: 500, body: { error: "internal" } } },
      { label: "upstream 503", me: { status: 503, body: { error: "unavailable" } } },
      { label: "malformed json", me: { status: 200, body: "not-json{{" } },
    ];

    for (const mode of failureModes) {
      let mintCalled = false;
      const { fetchImpl } = createOgIdFetchMock({
        usersByToken: {
          "og-owner-token": {
            email: SYNTHETIC_OWNER_EMAILS[0],
            email_confirmed_at: "2026-12-30T00:00:00Z",
          },
        },
        meByToken: {
          "og-owner-token": mode.me,
        },
      });

      const res = await handleOgIdAdminSessionExchange(
        { access_token: "og-owner-token" },
        {
          ogIdSupabaseUrl: OGID_BASE,
          ogIdAnonKey: "test-ogid-anon",
          fetchImpl,
          // Even if studio_admins had a row, an OG-ID lookup outage must fail closed.
          listAdminEmails: async () => ({ emails: [SYNTHETIC_OWNER_EMAILS[0]] }),
          generateMagicLinkTokenHash: async () => {
            mintCalled = true;
            return { tokenHash: "should-not-mint" };
          },
        },
      );

      expect(res.status).toBe(503);
      expect(res.body.code).toBe("ogid_membership_lookup_failed");
      expect(mintCalled).toBe(false);
    }
  });

  test("fails closed with HTTP 500 when syncing verified owner app_metadata fails", async () => {
    const { fetchImpl } = createOgIdFetchMock({
      usersByToken: {
        "og-owner-token": {
          email: SYNTHETIC_OWNER_EMAILS[0],
          email_confirmed_at: "2026-12-30T00:00:00Z",
        },
      },
      meByToken: {
        "og-owner-token": {
          status: 200,
          body: {
            person: { id: "person-1", name: "Owner" },
            emails: [SYNTHETIC_OWNER_EMAILS[0]],
            apps: [{ slug: "crew", level: "owner" }],
          },
        },
      },
    });

    const res = await handleOgIdAdminSessionExchange(
      { access_token: "og-owner-token" },
      {
        ogIdSupabaseUrl: OGID_BASE,
        ogIdAnonKey: "test-ogid-anon",
        fetchImpl,
        listAdminEmails: async () => ({ emails: [] }),
        generateMagicLinkTokenHash: async (email: string) => ({
          tokenHash: `hash:${email}`,
          userId: "uid-1",
        }),
        syncVerifiedOwnerClaim: async () => ({ ok: false, error: "auth admin error" }),
      },
    );

    expect(res.status).toBe(500);
    expect(res.body.code).toBe("owner_claim_sync_failed");
  });

  test("isVerifiedCrewOwnerUser validates server-controlled app_metadata and confirmed email", () => {
    expect(OGID_STUDIO_SLUG).toBe("locdinwithfaith");

    expect(
      isVerifiedCrewOwnerUser({
        email: SYNTHETIC_OWNER_EMAILS[0],
        email_confirmed_at: "2026-12-30T00:00:00Z",
        app_metadata: {
          ogid_crew_owner: true,
          ogid_studio_slug: "locdinwithfaith",
        },
      }),
    ).toBe(true);

    // Unconfirmed email fails closed
    expect(
      isVerifiedCrewOwnerUser({
        email: SYNTHETIC_OWNER_EMAILS[0],
        email_confirmed_at: null,
        app_metadata: {
          ogid_crew_owner: true,
          ogid_studio_slug: "locdinwithfaith",
        },
      }),
    ).toBe(false);

    // Revoked claim fails closed
    expect(
      isVerifiedCrewOwnerUser({
        email: SYNTHETIC_OWNER_EMAILS[0],
        email_confirmed_at: "2026-12-30T00:00:00Z",
        app_metadata: {
          ogid_crew_owner: false,
          ogid_studio_slug: "locdinwithfaith",
        },
      }),
    ).toBe(false);

    // Wrong studio slug fails closed
    expect(
      isVerifiedCrewOwnerUser({
        email: SYNTHETIC_OWNER_EMAILS[0],
        email_confirmed_at: "2026-12-30T00:00:00Z",
        app_metadata: {
          ogid_crew_owner: true,
          ogid_studio_slug: "other-studio",
        },
      }),
    ).toBe(false);
  });
});

describe("Unified owner checks in Edge Functions", () => {
  test("create-booking-upload-url authorizes verified crew:owner app_metadata without studio_admins row", async () => {
    const BOOKING_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
    const res = await handleUploadUrlRequest(
      new Request("https://example.supabase.co/functions/v1/create-booking-upload-url", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer jwt-crew-owner",
        },
        body: JSON.stringify({
          bookingId: BOOKING_ID,
          bucket: "hair-photos",
          fileExt: "jpg",
        }),
      }),
      {
        getEnv: (key: string) =>
          key === "SUPABASE_URL"
            ? "https://example.supabase.co"
            : key === "SUPABASE_SERVICE_ROLE_KEY"
              ? "service-key"
              : undefined,
        nowMs: () => Date.parse("2026-12-31T12:00:00Z"),
        randomId: () => "deadbeef1234",
        createAdminClient: () => ({
          auth: {
            async getUser(jwt: string) {
              if (jwt === "jwt-crew-owner") {
                return {
                  data: {
                    user: {
                      id: "owner-uid-1",
                      email: SYNTHETIC_OWNER_EMAILS[0],
                      email_confirmed_at: "2026-12-30T00:00:00Z",
                      app_metadata: {
                        ogid_crew_owner: true,
                        ogid_studio_slug: "locdinwithfaith",
                      },
                    },
                  },
                  error: null,
                };
              }
              return { data: { user: null }, error: { message: "Invalid JWT" } };
            },
          },
          from(table: string) {
            return {
              select() {
                return {
                  eq() {
                    return {
                      async maybeSingle() {
                        if (table === "bookings") {
                          return {
                            data: {
                              id: BOOKING_ID,
                              user_id: "client-uid-1",
                              status: "pending_deposit",
                              booking_access_token_hash: null,
                              booking_access_token_expires_at: null,
                            },
                            error: null,
                          };
                        }
                        // studio_admins is empty!
                        return { data: null, error: null };
                      },
                    };
                  },
                };
              },
            };
          },
          storage: {
            from(bucket: string) {
              return {
                async createSignedUploadUrl(objectPath: string) {
                  return {
                    data: {
                      path: objectPath,
                      token: "signed-tok",
                      signedUrl: `https://example.supabase.co/storage/${bucket}/${objectPath}`,
                    },
                    error: null,
                  };
                },
              };
            },
          },
        }),
      },
    );

    expect(res.status).toBe(200);
  });

  test("send-booking-notification fails closed when is_studio_admin RPC returns error or false", async () => {
    const BOOKING_ID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
    const res = await handleNotificationRequest(
      new Request("https://example.supabase.co/functions/v1/send-booking-notification", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer jwt-non-owner",
        },
        body: JSON.stringify({
          bookingId: BOOKING_ID,
          type: "booking_confirmed",
        }),
      }),
      {
        getEnv: (key: string) => {
          if (key === "SUPABASE_URL") return "https://example.supabase.co";
          if (key === "SUPABASE_ANON_KEY") return "anon-key";
          if (key === "SUPABASE_SERVICE_ROLE_KEY") return "service-key";
          return "";
        },
        createClient: () => ({
          async rpc(fn: string) {
            if (fn === "is_studio_admin") return { data: true, error: { message: "db error" } };
            return { data: null, error: null };
          },
          from() {
            throw new Error("should not query tables when is_studio_admin errors");
          },
        }),
      },
    );

    expect(res.status).toBe(403);
  });
});

describe("SQL migration, rollback, and Expo OG-ID sign-in wiring", () => {
  test("matching 14-digit forward and rollback migrations exist for ogid_crew_owner_access", () => {
    const migrations = fs.readdirSync(path.join(REPO_ROOT, "supabase/migrations"));
    const rollbacks = fs.readdirSync(path.join(REPO_ROOT, "supabase/rollbacks"));

    const forward = migrations.find((f) => /^\d{14}_ogid_crew_owner_access\.sql$/.test(f));
    expect(forward).toBeDefined();

    const ts = forward!.slice(0, 14);
    const matchingRollback = rollbacks.find(
      (f) => f === `${ts}_undo_ogid_crew_owner_access.sql` || f === `${ts}_ogid_crew_owner_access.sql`,
    );
    expect(matchingRollback).toBeDefined();

    const forwardSql = fs.readFileSync(
      path.join(REPO_ROOT, "supabase/migrations", forward!),
      "utf8",
    );
    expect(forwardSql).toContain("create or replace function public.is_studio_admin()");
    expect(forwardSql).toContain("ogid_crew_owner");
    expect(forwardSql).toContain("ogid_studio_slug");
    expect(forwardSql).toContain("locdinwithfaith");
    expect(forwardSql).toContain("email_confirmed_at is not null");
    expect(forwardSql).toContain("revoke all on function public.is_studio_admin() from public;");
    expect(forwardSql).toContain("revoke execute on function public.is_studio_admin() from anon;");
    expect(forwardSql).toContain("grant execute on function public.is_studio_admin() to authenticated;");

    const rollbackSql = fs.readFileSync(
      path.join(REPO_ROOT, "supabase/rollbacks", matchingRollback!),
      "utf8",
    );
    const rollbackBody = rollbackSql
      .split("\n")
      .filter((line) => !line.trim().startsWith("--"))
      .join("\n");
    expect(rollbackBody).toContain("create or replace function public.is_studio_admin()");
    expect(rollbackBody).toContain("from public.studio_admins");
    expect(rollbackBody).not.toContain("raw_app_meta_data");
    expect(rollbackBody).not.toContain("ogid_crew_owner");
  });

  test("expo/lib/ogid.ts OG-ID PKCE helpers follow Supabase GoTrue code-only contract", async () => {
    const { buildOgIdAuthorizeUrl, parseOgIdCallbackUrl } = await import("./ogid");

    const authUrl = new URL(
      buildOgIdAuthorizeUrl({
        redirectTo: "https://locdinwithfaith.oilgateai.com/sign-in",
        codeChallenge: "test-challenge-123",
      }),
    );
    expect(authUrl.pathname).toBe("/auth/v1/authorize");
    expect(authUrl.searchParams.get("code_challenge")).toBe("test-challenge-123");
    expect(authUrl.searchParams.get("code_challenge_method")).toBe("s256");

    // Real GoTrue code-only callback (?code=<uuid> with NO state param) succeeds.
    expect(
      parseOgIdCallbackUrl("https://locdinwithfaith.oilgateai.com/sign-in?code=abc-123-uuid", "expected-state"),
    ).toEqual({ ok: true, code: "abc-123-uuid" });

    // Present-but-empty state is rejected.
    expect(
      parseOgIdCallbackUrl("https://locdinwithfaith.oilgateai.com/sign-in?code=abc-123-uuid&state=", "expected-state"),
    ).toEqual({ ok: false, code: "state_mismatch" });

    // Mismatched state is rejected.
    expect(
      parseOgIdCallbackUrl("https://locdinwithfaith.oilgateai.com/sign-in?code=abc-123-uuid&state=wrong", "expected-state"),
    ).toEqual({ ok: false, code: "state_mismatch" });

    // Matching state succeeds.
    expect(
      parseOgIdCallbackUrl("https://locdinwithfaith.oilgateai.com/sign-in?code=abc-123-uuid&state=expected-state", "expected-state"),
    ).toEqual({ ok: true, code: "abc-123-uuid" });
  });

  test("expo/lib/auth.tsx and expo/lib/api.ts expose OG-ID crew:owner sign-in path", () => {
    const authSrc = fs.readFileSync(path.join(REPO_ROOT, "expo/lib/auth.tsx"), "utf8");
    const apiSrc = fs.readFileSync(path.join(REPO_ROOT, "expo/lib/api.ts"), "utf8");
    const ogidSrc = fs.readFileSync(path.join(REPO_ROOT, "expo/lib/ogid.ts"), "utf8");

    expect(authSrc).toContain("signInWithOgId");
    expect(authSrc).toContain("signInWithOgIdPassword");
    expect(apiSrc).toContain("ogid-admin-session");
    expect(ogidSrc).toContain("code_challenge_method");
    expect(ogidSrc).toContain("s256");
  });

  test("zero hardcoded personal emails or ADMIN_EMAIL env vars exist in modified auth files", () => {
    const files = [
      "supabase/functions/_shared/ogid-session.ts",
      "supabase/functions/ogid-admin-session/index.ts",
      "supabase/functions/create-booking-upload-url/index.ts",
      "supabase/functions/create-booking-upload-url/handler.ts",
      "supabase/functions/send-booking-notification/handler.ts",
      "expo/lib/auth.tsx",
      "expo/lib/api.ts",
      "expo/lib/ogid-crew-owner.test.ts",
    ];
    for (const rel of files) {
      const content = fs.readFileSync(path.join(REPO_ROOT, rel), "utf8");
      expect(content).not.toMatch(/@gmail\.com/i);
      expect(content).not.toMatch(/process\.env\.ADMIN_EMAIL|Deno\.env\.get\(["']ADMIN_EMAIL["']\)/);
    }
  });
});
