import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";

import { evaluateCheckout, resolveServerAddOns } from "../../supabase/functions/_shared/checkout-guard";
import { deriveNotificationQuote } from "../../supabase/functions/_shared/notification-guard";
import { SERVER_MENU } from "../../supabase/functions/_shared/server-menu";

const REPO_ROOT = path.resolve(import.meta.dir, "..", "..");
const MIGRATION_PATH = path.join(REPO_ROOT, "supabase", "migrations", "20261228180000_harden_bookings_insert.sql");
const ROLLBACK_PATH = path.join(REPO_ROOT, "supabase", "rollbacks", "20261228180001_undo_harden_bookings_insert.sql");
const SQL_TEST_PATH = path.join(REPO_ROOT, "supabase", "tests", "bookings_insert_hardening_test.sql");
const STUDIO_JS_PATH = path.join(REPO_ROOT, "assets", "studio.js");
const EXPO_API_PATH = path.join(REPO_ROOT, "expo", "lib", "api.ts");

const GATE_OPEN = { approvePricing: true, connectStripe: true };

function extractFunctionSource(source: string, signature: string): string {
  const start = source.indexOf(signature);
  if (start === -1) throw new Error(`Could not find ${signature}`);
  const openBrace = source.indexOf("{", start);
  let depth = 0;
  for (let i = openBrace; i < source.length; i++) {
    if (source[i] === "{") depth++;
    else if (source[i] === "}") {
      depth--;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error(`Unbalanced braces for ${signature}`);
}

describe("Server add-on deduplication and mutual exclusivity", () => {
  test("evaluateCheckout rejects duplicate add-ons (e.g. Wash, Wash) and inflated totals", () => {
    const retwistDup = evaluateCheckout({
      booking: {
        service_name: "Retwist + Style with Wash, Wash",
        deposit_amount: 20,
        estimated_total: 100,
        status: "pending_deposit",
        notes: "",
      },
      paymentChoice: "full",
      gate: GATE_OPEN,
      menu: SERVER_MENU,
    });
    expect(retwistDup.ok).toBe(false);
    if (!retwistDup.ok) expect(retwistDup.reason).toBe("unknown_service");

    // Repeated add-ons cannot inflate Loc Reattachments 1-5 locs past the $50 deposit.
    const reattachInflated = evaluateCheckout({
      booking: {
        service_name: "Loc Reattachments · 1–5 locs with Wash, Wash, Wash",
        deposit_amount: 50,
        estimated_total: 55,
        status: "pending_deposit",
        notes: "",
      },
      paymentChoice: "deposit",
      gate: GATE_OPEN,
      menu: SERVER_MENU,
    });
    expect(reattachInflated.ok).toBe(false);
    if (!reattachInflated.ok) expect(reattachInflated.reason).toBe("unknown_service");
  });

  test("evaluateCheckout rejects mutually exclusive add-on pairs (Wash + Wash+Style, Style + Wash+Style) while allowing valid pairs", () => {
    for (const badLine of [
      "Loc Reattachments · 1–5 locs with Wash, Wash + Style",
      "Loc Reattachments · 1–5 locs with Style, Wash + Style",
      "Loc Reattachments · 1–5 locs with Wash + Style, Wash",
      "Loc Reattachments · 1–5 locs with Wash + Style, Style",
      "Loc Reattachments · 1–5 locs with Wash, Style, Wash + Style",
    ]) {
      const verdict = evaluateCheckout({
        booking: {
          service_name: badLine,
          deposit_amount: 50,
          estimated_total: 70,
          status: "pending_deposit",
          notes: "",
        },
        paymentChoice: "deposit",
        gate: GATE_OPEN,
        menu: SERVER_MENU,
      });
      expect(verdict.ok).toBe(false);
      if (!verdict.ok) expect(verdict.reason).toBe("unknown_service");
    }

    // Valid non-conflicting combinations remain accepted.
    const washAndStyle = evaluateCheckout({
      booking: {
        service_name: "Loc Reattachments · 11–20 locs with Wash, Style",
        deposit_amount: 50,
        estimated_total: 140,
        status: "pending_deposit",
        notes: "",
      },
      paymentChoice: "deposit",
      gate: GATE_OPEN,
      menu: SERVER_MENU,
    });
    expect(washAndStyle).toEqual({ ok: true, choice: "deposit", amountDollars: 50 });

    const bundleAndPrep = evaluateCheckout({
      booking: {
        service_name: "Loc Reattachments · 1–5 locs with Wash + Style, Preparation",
        deposit_amount: 50,
        estimated_total: 145,
        status: "pending_deposit",
        notes: "",
      },
      paymentChoice: "deposit",
      gate: GATE_OPEN,
      menu: SERVER_MENU,
    });
    expect(bundleAndPrep).toEqual({ ok: true, choice: "deposit", amountDollars: 50 });
  });

  test("deriveNotificationQuote rejects duplicate add-ons and mutually exclusive pairs", () => {
    for (const badLine of [
      "Retwist + Style with Wash, Wash",
      "Loc Reattachments · 1–5 locs with Wash, Wash + Style",
      "Loc Reattachments · 1–5 locs with Style, Wash + Style",
      "Loc Reattachments · 1–5 locs with Wash + Style, Wash",
    ]) {
      const received = deriveNotificationQuote({
        serviceName: badLine,
        notes: "",
        type: "booking_received",
        menu: SERVER_MENU,
      });
      expect(received.knownService).toBe(false);
      expect(received.depositDollars).toBeNull();
      expect(received.totalDollars).toBeNull();
      expect(received.amountLine).toBe("Final price and deposit will be confirmed by Faith.");

      const paid = deriveNotificationQuote({
        serviceName: badLine,
        notes: "",
        type: "paid_in_full",
        menu: SERVER_MENU,
      });
      expect(paid.knownService).toBe(false);
      expect(paid.depositDollars).toBeNull();
      expect(paid.totalDollars).toBeNull();
      expect(paid.amountLine).toBe("Paid in full");
    }

    const validReattach = deriveNotificationQuote({
      serviceName: "Loc Reattachments · 11–20 locs with Wash + Style",
      notes: "",
      type: "booking_received",
      menu: SERVER_MENU,
    });
    expect(validReattach.knownService).toBe(true);
    expect(validReattach.depositDollars).toBe(50);
    expect(validReattach.totalDollars).toBe(135);
  });

  test("resolveServerAddOns returns null on duplicates and conflicts, and returns matched add-ons otherwise", () => {
    const reattach = SERVER_MENU.find((s) => s.key === "reattach:1-5")!;
    expect(resolveServerAddOns(reattach, ["Wash", "Wash"])).toBeNull();
    expect(resolveServerAddOns(reattach, ["Wash", "Wash + Style"])).toBeNull();
    expect(resolveServerAddOns(reattach, ["Style", "Wash + Style"])).toBeNull();
    expect(resolveServerAddOns(reattach, ["Wash", "Style"])?.map((a) => a.name)).toEqual(["Wash", "Style"]);
    expect(resolveServerAddOns(reattach, ["Wash + Style", "Preparation"])?.map((a) => a.name)).toEqual([
      "Wash + Style",
      "Preparation",
    ]);
  });
});

describe("Client tokenless booking insert fallback removal", () => {
  test("assets/studio.js insertBookingRecord does not retry a tokenless insert on PGRST204, 42703, or token column error", async () => {
    const studioJs = readFileSync(STUDIO_JS_PATH, "utf8");
    expect(studioJs).not.toContain("delete tokenlessPayload.booking_access_token_hash");
    expect(studioJs).not.toContain("delete fallbackPayload.booking_access_token_hash");

    const fnSrc = extractFunctionSource(studioJs, "async function insertBookingRecord(record)");
    for (const simulatedError of [
      { code: "PGRST204", message: "Could not find the 'booking_access_token_hash' column of 'bookings'" },
      { code: "42703", message: "column bookings.booking_access_token_hash does not exist" },
      { code: "XX000", message: "booking_access_token_hash rejected" },
    ]) {
      const insertCalls: Array<Record<string, unknown>> = [];
      const sandbox = {
        session: null,
        round5SchemaReady: true,
        LOCAL_BOOKINGS_CACHE_PREFIX: "faith_bookings_",
        localStorage: { getItem: () => "[]", setItem: () => {} },
        generateBookingAccessToken: () => "a".repeat(64),
        ensureSupabaseClient: async () => ({
          from: () => ({
            insert: async (payload: Record<string, unknown>) => {
              insertCalls.push({ ...payload });
              return { error: simulatedError };
            },
          }),
        }),
      };
      const fn = vm.runInNewContext(`(${fnSrc})`, sandbox) as (record: Record<string, unknown>) => Promise<void>;

      await expect(
        fn({
          id: "11111111-1111-4111-8111-111111111111",
          client_name: "Synthetic Guest",
          client_email: "guest@example.test",
          client_phone: "5555550100",
          service_name: "Retwist + Style",
          duration_minutes: 120,
          estimated_total: 70,
          appointment_time: "2027-01-10T17:00:00.000Z",
          appointment_label: "Sun Jan 10 · 10:00 AM",
          deposit_amount: 20,
          notes: "",
          email_updates_opt_in: true,
        }),
      ).rejects.toThrow(simulatedError.message);

      expect(insertCalls.length).toBe(1);
      expect(insertCalls[0].booking_access_token_hash).toBe("a".repeat(64));
    }
  });

  test("expo/lib/api.ts createBooking does not retry a tokenless insert on schema error", () => {
    const apiTs = readFileSync(EXPO_API_PATH, "utf8");
    const createBookingSrc = extractFunctionSource(apiTs, "export async function createBooking(booking: NewBooking)");

    expect(createBookingSrc).not.toContain("booking_access_token_hash: _omit");
    expect(createBookingSrc).not.toContain("booking_access_token_hash");
    expect(createBookingSrc).not.toContain("legacyRow");
    expect(createBookingSrc).not.toContain("PGRST204");
    expect(createBookingSrc).not.toContain("42703");
    expect(createBookingSrc).toContain('await db().from("bookings").insert(');
  });
});

describe("SQL migration, rollback, and verification script static checks", () => {
  test("forward migration hardens INSERT RLS, adds admin insert policy, and hardens validate_booking_schedule()", () => {
    expect(existsSync(MIGRATION_PATH)).toBe(true);
    const sql = readFileSync(MIGRATION_PATH, "utf8").toLowerCase();

    expect(sql).toContain('drop policy if exists "clients insert pending bookings" on public.bookings;');
    expect(sql).toContain('create policy "clients insert pending bookings" on public.bookings');
    expect(sql).toContain("proof_path is null");
    expect(sql).toContain("proof_uploaded_at is null");
    expect(sql).toContain("coalesce(array_length(hair_photo_paths, 1), 0) = 0");
    expect(sql).toContain("hair_photo_received_at is null");
    expect(sql).toContain("coalesce(client_change_request, '') = ''");
    expect(sql).toContain("appointment_time is not null");
    expect(sql).toContain("duration_minutes between 15 and 480");
    expect(sql).toContain("deposit_amount > 0");
    expect(sql).toContain("estimated_total is null or (estimated_total >= 0 and estimated_total <= 5000)");
    expect(sql).toContain("(user_id is null and booking_access_token_hash is not null)");

    // Dedicated studio admin insert policy for zero-deposit calendar blocks.
    expect(sql).toContain('create policy "admin insert bookings" on public.bookings');
    expect(sql).toContain("for insert to authenticated");
    expect(sql).toContain("with check (public.is_studio_admin());");

    // Hardened validate_booking_schedule() rejects NULL appointment_time on non-admin pending_deposit INSERT.
    expect(sql).toContain("create or replace function public.validate_booking_schedule()");
    expect(sql).toContain("if new.appointment_time is null then");
    expect(sql).toContain("not public.is_studio_admin()");
    expect(sql).toContain("revoke all on function public.validate_booking_schedule() from public, anon, authenticated;");

    // Must not enforce estimated_total >= deposit_amount (breaks Loc Reattachments 1-5 locs).
    const sqlWithoutComments = sql.replace(/--.*$/gm, "");
    expect(sqlWithoutComments).not.toContain("estimated_total >= deposit_amount");
  });

  test("matching rollback lives in supabase/rollbacks/ and restores prior policy and trigger", () => {
    expect(existsSync(ROLLBACK_PATH)).toBe(true);
    const rollbackSql = readFileSync(ROLLBACK_PATH, "utf8").toLowerCase();

    expect(rollbackSql).toContain('drop policy if exists "admin insert bookings" on public.bookings;');
    expect(rollbackSql).toContain('drop policy if exists "clients insert pending bookings" on public.bookings;');
    expect(rollbackSql).toContain("received_notification_sent_at is null");
    expect(rollbackSql).toContain("and (user_id is null or user_id = auth.uid())");
    expect(rollbackSql).toContain("if new.appointment_time is null or new.status not in ('pending_deposit','confirmed') then return new; end if;");
    expect(rollbackSql).toContain("revoke all on function public.validate_booking_schedule() from public, anon, authenticated;");
  });

  test("staging SQL verification script exists and covers anon rejections and admin block allowance inside a rollback transaction", () => {
    expect(existsSync(SQL_TEST_PATH)).toBe(true);
    const sqlTest = readFileSync(SQL_TEST_PATH, "utf8").toLowerCase();

    expect(sqlTest).toContain("begin;");
    expect(sqlTest).toContain("rollback;");
    expect(sqlTest).toContain("forged proof_path");
    expect(sqlTest).toContain("forged proof_uploaded_at");
    expect(sqlTest).toContain("forged hair_photo_paths");
    expect(sqlTest).toContain("forged hair_photo_received_at");
    expect(sqlTest).toContain("forged client_change_request");
    expect(sqlTest).toContain("null appointment_time");
    expect(sqlTest).toContain("deposit_amount = 0");
    expect(sqlTest).toContain("duration_minutes = 600");
    expect(sqlTest).toContain("without booking_access_token_hash");
    expect(sqlTest).toContain("public.is_studio_admin()");
  });
});
