import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";

import {
  exchangeOgIdForStudioSession,
  submitAdminMagicLink,
  submitAdminOgIdPassword,
  submitAdminPassword,
  verifyAdminAccess,
} from "../../assets/admin-auth.js";
import { handleOgIdAdminSessionExchange } from "../../supabase/functions/_shared/ogid-session.ts";

const REPO_ROOT = path.resolve(import.meta.dirname, "..", "..");

function createMockSupabase({
  adminEmails = ["admin@example.com"],
  dbMigrated = false,
}: {
  adminEmails?: string[];
  dbMigrated?: boolean;
}) {
  const rpcCalls: Array<{ name: string; args?: Record<string, unknown>; hasSession: boolean }> = [];
  let activeSession: { access_token: string; user: { email: string } } | null = null;

  const isListed = (email: string) =>
    adminEmails.some((e) => e.trim().toLowerCase() === email.trim().toLowerCase());

  const sb = {
    rpcCalls,
    getSessionState: () => activeSession,
    setSessionState: (next: { access_token: string; user: { email: string } } | null) => {
      activeSession = next;
    },
    auth: {
      async signInWithOtp({ email }: { email: string }) {
        return { data: { user: null, session: null, email }, error: null };
      },
      async signInWithPassword({ email }: { email: string; password: string }) {
        activeSession = { access_token: `sb-jwt-${email}`, user: { email } };
        return { data: { session: activeSession }, error: null };
      },
      async verifyOtp({ token_hash }: { token_hash: string; type: string }) {
        const email = token_hash.replace(/^hash:/, "");
        activeSession = { access_token: `sb-jwt-${email}`, user: { email } };
        return { data: { session: activeSession }, error: null };
      },
      async getSession() {
        return { data: { session: activeSession }, error: null };
      },
    },
    async rpc(name: string, args?: Record<string, unknown>) {
      const hasSession = Boolean(activeSession);
      rpcCalls.push({ name, args, hasSession });

      if (name === "is_studio_admin") {
        if (!activeSession) return { data: false, error: null };
        return { data: isListed(activeSession.user.email), error: null };
      }

      if (name === "admin_email_allowed") {
        if (dbMigrated && !activeSession) {
          return {
            data: null,
            error: { message: "permission denied for function admin_email_allowed" },
          };
        }
        const target = String(args?.p_email ?? "");
        if (dbMigrated) {
          const callerAllowed = activeSession ? isListed(activeSession.user.email) : false;
          return { data: callerAllowed && isListed(target), error: null };
        }
        return { data: isListed(target), error: null };
      }

      return { data: null, error: { message: `Unknown RPC: ${name}` } };
    },
  };

  return sb;
}

function createExchangeFetch({
  ogUsersByToken,
  adminEmails,
}: {
  ogUsersByToken: Record<string, { email: string }>;
  adminEmails: string[];
}) {
  return async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/functions/v1/ogid-admin-session")) {
      const body = JSON.parse(String(init?.body ?? "{}"));
      const result = await handleOgIdAdminSessionExchange(body, {
        fetchImpl: (async (_ogUrl: string | URL | Request, ogInit?: RequestInit) => {
          const authHeader = String((ogInit?.headers as Record<string, string>)?.Authorization ?? "");
          const token = authHeader.replace(/^Bearer\s+/i, "");
          const user = ogUsersByToken[token];
          if (!user) return new Response(JSON.stringify({ error: "invalid_token" }), { status: 401 });
          return new Response(JSON.stringify(user), { status: 200 });
        }) as typeof fetch,
        listAdminEmails: async () => ({ emails: adminEmails }),
        generateMagicLinkTokenHash: async (email: string) => ({ tokenHash: `hash:${email}` }),
      });
      return new Response(JSON.stringify(result.body), { status: result.status });
    }
    return new Response(JSON.stringify({ error: "not_found" }), { status: 404 });
  };
}

describe("ogid-admin-session server exchange handler", () => {
  test("rejects missing access_token with 400", async () => {
    const res = await handleOgIdAdminSessionExchange({}, {
      listAdminEmails: async () => ({ emails: ["admin@example.com"] }),
      generateMagicLinkTokenHash: async () => ({ tokenHash: "hash:admin@example.com" }),
    });
    expect(res.status).toBe(400);
  });

  test("rejects invalid OG-ID access token with 401", async () => {
    const res = await handleOgIdAdminSessionExchange(
      { access_token: "bad-token" },
      {
        fetchImpl: (async () => new Response("unauthorized", { status: 401 })) as typeof fetch,
        listAdminEmails: async () => ({ emails: ["admin@example.com"] }),
        generateMagicLinkTokenHash: async () => ({ tokenHash: "hash:admin@example.com" }),
      },
    );
    expect(res.status).toBe(401);
  });

  test("rejects verified OG-ID user not on studio_admins with 403", async () => {
    const res = await handleOgIdAdminSessionExchange(
      { access_token: "og-visitor-token" },
      {
        fetchImpl: (async () =>
          new Response(JSON.stringify({ email: "visitor@example.com" }), { status: 200 })) as typeof fetch,
        listAdminEmails: async () => ({ emails: ["admin@example.com"] }),
        generateMagicLinkTokenHash: async () => ({ tokenHash: "should-not-run" }),
      },
    );
    expect(res.status).toBe(403);
  });

  test("mints a magiclink token_hash for an allowlisted OG-ID admin (case-insensitive)", async () => {
    const res = await handleOgIdAdminSessionExchange(
      { access_token: "og-admin-token" },
      {
        fetchImpl: (async () =>
          new Response(JSON.stringify({ email: "  Admin@Example.com " }), { status: 200 })) as typeof fetch,
        listAdminEmails: async () => ({ emails: ["admin@example.com"] }),
        generateMagicLinkTokenHash: async (email) => ({ tokenHash: `hash:${email}` }),
      },
    );
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      token_hash: "hash:admin@example.com",
      type: "magiclink",
      email: "admin@example.com",
    });
  });
});

describe("all three admin sign-in flows work in both deploy orders", () => {
  for (const [label, dbMigrated] of [
    ["site deployed BEFORE DB migration (old DB)", false],
    ["DB migration applied BEFORE or AFTER site deploys (new DB, anon revoked)", true],
  ] as const) {
    describe(label, () => {
      test("1. Magic link sign-in (#signin-form) succeeds without anon admin_email_allowed calls", async () => {
        const sb = createMockSupabase({ adminEmails: ["stylist@example.com"], dbMigrated });

        const otpRes = await submitAdminMagicLink({
          sb,
          email: "stylist@example.com",
          redirectTo: "https://studio.example.com/admin/",
        });
        expect(otpRes.ok).toBe(true);
        expect(otpRes.message).toContain("If stylist@example.com is authorized");

        // Simulate clicking the emailed link which establishes a real Supabase session.
        const verifyRes = await sb.auth.verifyOtp({
          token_hash: "hash:stylist@example.com",
          type: "magiclink",
        });
        const access = await verifyAdminAccess({
          sb,
          session: verifyRes.data.session,
          ogIdSession: null,
        });
        expect(access.allowed).toBe(true);
        expect(access.via).toBe("supabase_session");
        expect(sb.rpcCalls.some((c) => c.name === "admin_email_allowed")).toBe(false);
        expect(sb.rpcCalls.some((c) => c.name === "is_studio_admin" && c.hasSession)).toBe(true);
      });

      test("2. Email/password sign-in (#admin-password-form) succeeds without anon admin_email_allowed calls", async () => {
        const sb = createMockSupabase({ adminEmails: ["stylist@example.com"], dbMigrated });

        const pwRes = await submitAdminPassword({
          sb,
          email: "stylist@example.com",
          password: "synthetic-password-123",
        });
        expect(pwRes.ok).toBe(true);
        expect(pwRes.session?.user?.email).toBe("stylist@example.com");

        const access = await verifyAdminAccess({
          sb,
          session: pwRes.session,
          ogIdSession: null,
        });
        expect(access.allowed).toBe(true);
        expect(access.via).toBe("supabase_session");
        expect(sb.rpcCalls.some((c) => c.name === "admin_email_allowed")).toBe(false);
        expect(sb.rpcCalls.some((c) => c.name === "is_studio_admin" && c.hasSession)).toBe(true);
      });

      test("3. Oilgate ID sign-in (#admin-ogid-pw-form & OAuth) establishes a real Supabase session and uses is_studio_admin()", async () => {
        const sb = createMockSupabase({ adminEmails: ["stylist@example.com"], dbMigrated });
        const fetchImpl = createExchangeFetch({
          ogUsersByToken: { "og-valid-token": { email: "stylist@example.com" } },
          adminEmails: ["stylist@example.com"],
        });

        let savedSession: { access_token: string; user: { email: string } } | null = null;
        let clearedOgId = false;

        const ogRes = await submitAdminOgIdPassword({
          email: "stylist@example.com",
          password: "synthetic-ogid-password",
          signInOgIdPassword: async () => ({
            session: { access_token: "og-valid-token", user: { email: "stylist@example.com" } },
          }),
          exchangeOgId: (token: string) =>
            exchangeOgIdForStudioSession({
              sb,
              ogIdAccessToken: token,
              supabaseUrl: "https://studio.supabase.co",
              supabaseAnonKey: "anon-key",
              fetchImpl: fetchImpl as typeof fetch,
            }),
          clearOgIdSession: () => {
            clearedOgId = true;
          },
          setSession: (next: { access_token: string; user: { email: string } }) => {
            savedSession = next;
          },
          sb,
        });

        expect(ogRes.ok).toBe(true);
        expect(ogRes.via).toBe("supabase_session");
        expect(savedSession?.access_token).toBe("sb-jwt-stylist@example.com");
        expect(clearedOgId).toBe(true);

        const access = await verifyAdminAccess({
          sb,
          session: savedSession,
          ogIdSession: null,
        });
        expect(access.allowed).toBe(true);
        expect(access.via).toBe("supabase_session");
        expect(sb.rpcCalls.some((c) => c.name === "admin_email_allowed")).toBe(false);
        expect(sb.rpcCalls.some((c) => c.name === "is_studio_admin" && c.hasSession)).toBe(true);
      });

      test("Oilgate ID rejects non-admin email (fails closed with no session)", async () => {
        const sb = createMockSupabase({ adminEmails: ["stylist@example.com"], dbMigrated });
        const fetchImpl = createExchangeFetch({
          ogUsersByToken: { "og-visitor-token": { email: "visitor@example.com" } },
          adminEmails: ["stylist@example.com"],
        });

        const ogRes = await submitAdminOgIdPassword({
          email: "visitor@example.com",
          password: "synthetic-password",
          signInOgIdPassword: async () => ({
            session: { access_token: "og-visitor-token", user: { email: "visitor@example.com" } },
          }),
          exchangeOgId: (token: string) =>
            exchangeOgIdForStudioSession({
              sb,
              ogIdAccessToken: token,
              supabaseUrl: "https://studio.supabase.co",
              supabaseAnonKey: "anon-key",
              fetchImpl: fetchImpl as typeof fetch,
            }),
          sb,
        });

        expect(ogRes.ok).toBe(false);
        expect(ogRes.unauthorized).toBe(true);
        expect(sb.getSessionState()).toBeNull();
      });

      test("Existing persisted OG-ID session automatically upgrades to a real Supabase session in verifyAdminAccess", async () => {
        const sb = createMockSupabase({ adminEmails: ["stylist@example.com"], dbMigrated });
        const fetchImpl = createExchangeFetch({
          ogUsersByToken: { "og-persisted-token": { email: "stylist@example.com" } },
          adminEmails: ["stylist@example.com"],
        });

        let upgradedSession: { access_token: string; user: { email: string } } | null = null;
        let cleared = false;

        const access = await verifyAdminAccess({
          sb,
          session: null,
          ogIdSession: { access_token: "og-persisted-token", user: { email: "stylist@example.com" } },
          exchangeOgId: (token: string) =>
            exchangeOgIdForStudioSession({
              sb,
              ogIdAccessToken: token,
              supabaseUrl: "https://studio.supabase.co",
              supabaseAnonKey: "anon-key",
              fetchImpl: fetchImpl as typeof fetch,
            }),
          clearOgIdSession: () => {
            cleared = true;
          },
          setSession: (next: { access_token: string; user: { email: string } }) => {
            upgradedSession = next;
          },
        });

        expect(access.allowed).toBe(true);
        expect(access.via).toBe("supabase_session");
        expect(upgradedSession?.access_token).toBe("sb-jwt-stylist@example.com");
        expect(cleared).toBe(true);
        expect(sb.rpcCalls.some((c) => c.name === "admin_email_allowed")).toBe(false);
      });
    });
  }
});

describe("migration, rollback SQL, and hardcoded email sanitization", () => {
  const oldMigrationPath = path.join(REPO_ROOT, "supabase/migrations/20261227_restrict_admin_email_allowed.sql");
  const forwardMigrationPath = path.join(
    REPO_ROOT,
    "supabase/migrations/20261227190400_restrict_admin_email_allowed.sql",
  );
  const rollbackPath = path.join(
    REPO_ROOT,
    "supabase/rollbacks/20261227190401_undo_restrict_admin_email_allowed.sql",
  );
  const builderAccessPath = path.join(REPO_ROOT, "supabase/builder-access.sql");

  test("forward migration has full 14-digit timestamp and old short-timestamp file is removed", () => {
    expect(fs.existsSync(oldMigrationPath)).toBe(false);
    expect(fs.existsSync(forwardMigrationPath)).toBe(true);

    const sql = fs.readFileSync(forwardMigrationPath, "utf8");
    expect(sql).toContain("create or replace function public.admin_email_allowed(p_email text)");
    expect(sql).toContain("public.is_studio_admin()");
    expect(sql).toContain("revoke all on function public.admin_email_allowed(text) from public;");
    expect(sql).toContain("revoke execute on function public.admin_email_allowed(text) from anon;");
    expect(sql).toContain("grant execute on function public.admin_email_allowed(text) to authenticated;");
    expect(sql).toContain("grant execute on function public.is_studio_admin() to authenticated;");
  });

  test("undo SQL file lives in supabase/rollbacks/ with 14-digit timestamp and restores exact main state", () => {
    expect(fs.existsSync(rollbackPath)).toBe(true);
    expect(
      fs.existsSync(
        path.join(REPO_ROOT, "supabase/migrations/20261227190401_undo_restrict_admin_email_allowed.sql"),
      ),
    ).toBe(false);

    const undoSql = fs.readFileSync(rollbackPath, "utf8");
    expect(undoSql).toContain("create or replace function public.admin_email_allowed(p_email text)");
    expect(undoSql).not.toContain("public.is_studio_admin()\n    and exists");
    expect(undoSql).toContain("where lower(email) = lower(trim(p_email))");
    expect(undoSql).toContain("revoke all on function public.admin_email_allowed(text) from public;");
    expect(undoSql).toContain("grant execute on function public.admin_email_allowed(text) to anon, authenticated;");
    expect(undoSql).toContain("grant execute on function public.is_studio_admin() to authenticated;");
  });

  test("no hardcoded personal emails remain in SQL, auth helpers, or auth tests", () => {
    const filesToCheck = [
      builderAccessPath,
      forwardMigrationPath,
      rollbackPath,
      path.join(REPO_ROOT, "expo/lib/auth-link.test.ts"),
      path.join(REPO_ROOT, "expo/lib/admin-auth.test.ts"),
      path.join(REPO_ROOT, "assets/admin-auth.js"),
      path.join(REPO_ROOT, "supabase/functions/_shared/ogid-session.ts"),
      path.join(REPO_ROOT, "supabase/functions/ogid-admin-session/index.ts"),
    ];
    for (const file of filesToCheck) {
      const text = fs.readFileSync(file, "utf8");
      expect(text).not.toMatch(/@gmail\.com/i);
    }
    const builderSql = fs.readFileSync(builderAccessPath, "utf8");
    expect(builderSql).toContain("BUILDER_ADMIN_EMAIL_HERE");
  });
});
