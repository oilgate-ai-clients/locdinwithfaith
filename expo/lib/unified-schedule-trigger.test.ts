import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import vm from "node:vm";

import { phoenixInstant } from "./availability";
import { BOOKING_STATUS_MIRROR_WARNING } from "./checkout";

const REPO_ROOT = resolve(import.meta.dir, "../..");
const MIGRATIONS_DIR = resolve(REPO_ROOT, "supabase/migrations");
const ROLLBACKS_DIR = resolve(REPO_ROOT, "supabase/rollbacks");
const UNIFIED_MIGRATION = resolve(MIGRATIONS_DIR, "20261229190500_unify_validate_booking_schedule.sql");
const UNIFIED_ROLLBACK = resolve(ROLLBACKS_DIR, "20261229190501_undo_unify_validate_booking_schedule.sql");
const PRIOR_MIGRATION = resolve(MIGRATIONS_DIR, "20261229150000_fix_validate_booking_schedule.sql");
const ADMIN_EXEMPTION_MIGRATION = resolve(MIGRATIONS_DIR, "20261231190000_exempt_studio_admins_schedule_limits.sql");
const ADMIN_EXEMPTION_ROLLBACK = resolve(ROLLBACKS_DIR, "20261231190001_undo_exempt_studio_admins_schedule_limits.sql");
const API_TS_PATH = resolve(REPO_ROOT, "expo/lib/api.ts");

function loadPlainError(): (error: unknown, fallback?: string) => string {
  const src = readFileSync(API_TS_PATH, "utf8");
  const start = src.indexOf("export function plainError(");
  if (start < 0) throw new Error("plainError() not found in expo/lib/api.ts");
  const openBrace = src.indexOf("{", start);
  let depth = 0;
  let end = -1;
  for (let i = openBrace; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}") {
      depth--;
      if (depth === 0) {
        end = i + 1;
        break;
      }
    }
  }
  const body = src.slice(openBrace, end);
  return vm.runInNewContext(
    `const BOOKING_STATUS_MIRROR_WARNING = ${JSON.stringify(BOOKING_STATUS_MIRROR_WARNING)};
     function plainError(error, fallback = "That could not be saved. Check your connection and try again.") ${body}
     plainError;`,
    { Error },
  );
}

const plainError = loadPlainError();

interface StudioDayConfig {
  open?: boolean;
  start?: string;
  end?: string;
}

interface BookingRow {
  id: string;
  appointment_time: number | null;
  duration_minutes: number;
  status: string;
}

const HHMM_RE = /^(24:00(:00)?|([01]?[0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9])?)$/;

function parseMinutesOrDefault(raw: string | undefined, fallback: number): number {
  const trimmed = (raw ?? "").trim();
  if (!trimmed || !HHMM_RE.test(trimmed)) return fallback;
  const [h, m] = trimmed.split(":");
  return Number(h) * 60 + Number(m);
}

function phoenixDateString(ms: number): string {
  const d = new Date(ms - 7 * 60 * 60 * 1000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function addDaysUtc(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

/**
 * Pure reference model of the unified `public.validate_booking_schedule()` trigger
 * in 20261229190000_unify_validate_booking_schedule.sql.
 */
function simulateUnifiedScheduleTrigger(params: {
  op: "INSERT" | "UPDATE";
  oldRow?: BookingRow;
  newRow: BookingRow;
  existingRows: BookingRow[];
  isAdmin?: boolean;
  authRole?: string;
  siteSettings?: Record<string, string>;
  hoursJson?: Record<string, StudioDayConfig>;
  nowMs: number;
}): { ok: true; lockAcquired: boolean } | { ok: false; error: string; lockAcquired: boolean } {
  const { op, oldRow, newRow, existingRows, isAdmin = false, authRole = "anon", siteSettings = {}, hoursJson, nowMs } = params;

  if (newRow.status !== "pending_deposit" && newRow.status !== "confirmed") {
    return { ok: true, lockAcquired: false };
  }

  if (newRow.appointment_time === null) {
    if (op === "INSERT" && newRow.status === "pending_deposit" && !isAdmin && authRole !== "service_role") {
      return { ok: false, error: "Appointment time is required for booking requests.", lockAcquired: false };
    }
    return { ok: true, lockAcquired: false };
  }

  if (
    op === "UPDATE" &&
    oldRow &&
    newRow.appointment_time === oldRow.appointment_time &&
    newRow.duration_minutes === oldRow.duration_minutes &&
    newRow.status === oldRow.status
  ) {
    return { ok: true, lockAcquired: false };
  }

  const lockAcquired = true;
  const slotChanged =
    op === "INSERT" ||
    !oldRow ||
    newRow.appointment_time !== oldRow.appointment_time ||
    newRow.duration_minutes !== oldRow.duration_minutes;

  if (slotChanged) {
    if (newRow.appointment_time <= nowMs) {
      return { ok: false, error: "Choose a future appointment time.", lockAcquired };
    }

    const phoenixMs = newRow.appointment_time - 7 * 60 * 60 * 1000;
    const phoenixDate = new Date(phoenixMs);

    if (
      (op === "INSERT" || !oldRow || newRow.appointment_time !== oldRow.appointment_time) &&
      !isAdmin &&
      authRole !== "service_role"
    ) {
      let noticeHours = 4;
      let windowDays = 60;
      let cfg: Record<string, unknown> | null = null;

      for (const key of ["app_booking_rules_json", "booking_settings_json"]) {
        const raw = (siteSettings[key] ?? "").trim();
        if (!raw) continue;
        try {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            cfg = parsed as Record<string, unknown>;
            break;
          }
        } catch {
          cfg = null;
        }
      }

      if (cfg) {
        if ("noticeHours" in cfg && String(cfg.noticeHours ?? "").trim() !== "") {
          const n = Number(cfg.noticeHours);
          if (Number.isFinite(n) && n >= 0 && n <= 168) {
            noticeHours = Math.floor(n);
          }
        }
        if ("windowDays" in cfg && String(cfg.windowDays ?? "").trim() !== "") {
          const n = Number(cfg.windowDays);
          if (Number.isFinite(n) && n >= 1 && n <= 365) {
            windowDays = Math.floor(n);
          }
        }
      }

      if (noticeHours > 0 && newRow.appointment_time < nowMs + noticeHours * 3600_000) {
        return {
          ok: false,
          error: `Appointments require at least ${noticeHours} ${noticeHours === 1 ? "hour" : "hours"} notice.`,
          lockAcquired,
        };
      }

      const phoenixToday = phoenixDateString(nowMs);
      const maxDate = addDaysUtc(phoenixToday, windowDays);
      if (phoenixDateString(newRow.appointment_time) > maxDate) {
        return {
          ok: false,
          error: `Appointments can be booked up to ${windowDays} ${windowDays === 1 ? "day" : "days"} ahead.`,
          lockAcquired,
        };
      }
    }

    const dow = phoenixDate.getUTCDay();
    const daily = hoursJson?.[String(dow)];
    if (daily?.open === false) {
      return { ok: false, error: "Studio closed on this date.", lockAcquired };
    }

    const openMin = parseMinutesOrDefault(daily?.start, dow === 2 ? 23 * 60 : 8 * 60);
    const closeMin = parseMinutesOrDefault(daily?.end, dow === 4 ? 23 * 60 + 45 : 23 * 60 + 30);
    const startMin = phoenixDate.getUTCHours() * 60 + phoenixDate.getUTCMinutes();
    const endMin = startMin + newRow.duration_minutes;
    const seconds = phoenixDate.getUTCSeconds() + phoenixDate.getUTCMilliseconds() / 1000;

    if (
      openMin < 0 ||
      openMin > 1440 ||
      closeMin < 0 ||
      closeMin > 1440 ||
      openMin >= closeMin ||
      startMin < openMin ||
      endMin > closeMin ||
      endMin > 1440 ||
      phoenixDate.getUTCMinutes() % 15 !== 0 ||
      seconds !== 0
    ) {
      return {
        ok: false,
        error: "The full service must fit within studio hours at an available start time.",
        lockAcquired,
      };
    }
  }

  const newEnd = newRow.appointment_time + newRow.duration_minutes * 60_000;
  const hasOverlap = existingRows.some(
    (b) =>
      b.id !== newRow.id &&
      b.status === "confirmed" &&
      b.appointment_time !== null &&
      b.appointment_time < newEnd &&
      b.appointment_time + b.duration_minutes * 60_000 > newRow.appointment_time!,
  );
  if (hasOverlap) {
    return { ok: false, error: "This time is already confirmed. Choose another slot.", lockAcquired };
  }

  return { ok: true, lockAcquired };
}

describe("unified validate_booking_schedule migration, rollback, and plainError()", () => {
  test("migration and rollback files exist and have unique prefixes across directories", () => {
    expect(existsSync(UNIFIED_MIGRATION)).toBe(true);
    expect(existsSync(UNIFIED_ROLLBACK)).toBe(true);
    expect(existsSync(ADMIN_EXEMPTION_MIGRATION)).toBe(true);
    expect(existsSync(ADMIN_EXEMPTION_ROLLBACK)).toBe(true);

    const migPrefixes = readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith(".sql"))
      .map((f) => f.split("_")[0]);
    expect(new Set(migPrefixes).size).toBe(migPrefixes.length);

    const rbPrefixes = readdirSync(ROLLBACKS_DIR)
      .filter((f) => f.endsWith(".sql"))
      .map((f) => f.split("_")[0]);
    expect(new Set(rbPrefixes).size).toBe(rbPrefixes.length);

    const priorSql = readFileSync(PRIOR_MIGRATION, "utf8");
    const rbSql = readFileSync(UNIFIED_ROLLBACK, "utf8");
    const startIdx = priorSql.indexOf("create or replace function public.validate_booking_schedule()");
    const endMarker = "revoke all on function public.validate_booking_schedule() from public, anon, authenticated;";
    const endIdx = priorSql.indexOf(endMarker);
    expect(rbSql).toContain(priorSql.slice(startIdx, endIdx + endMarker.length).trim());

    const unifiedSql = readFileSync(UNIFIED_MIGRATION, "utf8");
    const adminRbSql = readFileSync(ADMIN_EXEMPTION_ROLLBACK, "utf8");
    const uStart = unifiedSql.indexOf("create or replace function public.validate_booking_schedule()");
    const uEnd = unifiedSql.indexOf(endMarker);
    expect(adminRbSql).toContain(unifiedSql.slice(uStart, uEnd + endMarker.length).trim());
  });

  test("exempts studio admins and service_role from notice_hours and window_days while keeping past, hours, and overlap guards active", () => {
    const nowMs = phoenixInstant("2026-12-30", 10 * 60);
    const twoHoursAhead = phoenixInstant("2026-12-30", 12 * 60);
    const ninetyDaysAhead = phoenixInstant("2027-03-31", 12 * 60); // Wednesday (within default 08:00-23:30 hours), 91 days ahead
    const rules = {
      app_booking_rules_json: JSON.stringify({ noticeHours: 4, windowDays: 60 }),
    };

    // Studio admin can insert a same-day block 2 hours ahead (within 4h client notice).
    expect(
      simulateUnifiedScheduleTrigger({
        op: "INSERT",
        newRow: { id: "admin-block-1", appointment_time: twoHoursAhead, duration_minutes: 60, status: "pending_deposit" },
        existingRows: [],
        isAdmin: true,
        authRole: "authenticated",
        siteSettings: rules,
        nowMs,
      }),
    ).toEqual({ ok: true, lockAcquired: true });

    // Studio admin can reschedule a booking 90 days ahead (beyond 60d client window).
    const existingRow: BookingRow = {
      id: "admin-resched-1",
      appointment_time: phoenixInstant("2027-01-05", 12 * 60),
      duration_minutes: 90,
      status: "confirmed",
    };
    expect(
      simulateUnifiedScheduleTrigger({
        op: "UPDATE",
        oldRow: existingRow,
        newRow: { ...existingRow, appointment_time: ninetyDaysAhead },
        existingRows: [existingRow],
        isAdmin: true,
        authRole: "authenticated",
        siteSettings: rules,
        nowMs,
      }),
    ).toEqual({ ok: true, lockAcquired: true });

    // service_role is also exempt from notice_hours and window_days.
    expect(
      simulateUnifiedScheduleTrigger({
        op: "INSERT",
        newRow: { id: "svc-1", appointment_time: twoHoursAhead, duration_minutes: 60, status: "pending_deposit" },
        existingRows: [],
        isAdmin: false,
        authRole: "service_role",
        siteSettings: rules,
        nowMs,
      }),
    ).toEqual({ ok: true, lockAcquired: true });

    // Non-admin callers remain blocked by both notice_hours and window_days.
    expect(
      simulateUnifiedScheduleTrigger({
        op: "INSERT",
        newRow: { id: "client-1", appointment_time: twoHoursAhead, duration_minutes: 60, status: "pending_deposit" },
        existingRows: [],
        isAdmin: false,
        authRole: "authenticated",
        siteSettings: rules,
        nowMs,
      }),
    ).toEqual({
      ok: false,
      error: "Appointments require at least 4 hours notice.",
      lockAcquired: true,
    });
    expect(
      simulateUnifiedScheduleTrigger({
        op: "INSERT",
        newRow: { id: "client-2", appointment_time: ninetyDaysAhead, duration_minutes: 60, status: "pending_deposit" },
        existingRows: [],
        isAdmin: false,
        authRole: "anon",
        siteSettings: rules,
        nowMs,
      }),
    ).toEqual({
      ok: false,
      error: "Appointments can be booked up to 60 days ahead.",
      lockAcquired: true,
    });

    // Admins are STILL rejected for past times, out-of-hours/non-15-min starts, and confirmed overlaps.
    expect(
      simulateUnifiedScheduleTrigger({
        op: "INSERT",
        newRow: { id: "admin-past", appointment_time: phoenixInstant("2026-12-30", 9 * 60), duration_minutes: 60, status: "pending_deposit" },
        existingRows: [],
        isAdmin: true,
        authRole: "authenticated",
        siteSettings: rules,
        nowMs,
      }),
    ).toEqual({
      ok: false,
      error: "Choose a future appointment time.",
      lockAcquired: true,
    });
    expect(
      simulateUnifiedScheduleTrigger({
        op: "INSERT",
        newRow: { id: "admin-bad-min", appointment_time: phoenixInstant("2026-12-30", 12 * 60 + 10), duration_minutes: 60, status: "pending_deposit" },
        existingRows: [],
        isAdmin: true,
        authRole: "authenticated",
        siteSettings: rules,
        nowMs,
      }),
    ).toEqual({
      ok: false,
      error: "The full service must fit within studio hours at an available start time.",
      lockAcquired: true,
    });
    expect(
      simulateUnifiedScheduleTrigger({
        op: "INSERT",
        newRow: { id: "admin-overlap", appointment_time: twoHoursAhead, duration_minutes: 60, status: "pending_deposit" },
        existingRows: [{ id: "existing-confirmed", appointment_time: twoHoursAhead, duration_minutes: 60, status: "confirmed" }],
        isAdmin: true,
        authRole: "authenticated",
        siteSettings: rules,
        nowMs,
      }),
    ).toEqual({
      ok: false,
      error: "This time is already confirmed. Choose another slot.",
      lockAcquired: true,
    });
  });

  test("rejects NULL appointment_time on non-admin pending_deposit INSERT while allowing admin and service_role", () => {
    const nowMs = phoenixInstant("2026-12-30", 10 * 60);
    const row: BookingRow = { id: "demo-1", appointment_time: null, duration_minutes: 90, status: "pending_deposit" };

    expect(simulateUnifiedScheduleTrigger({ op: "INSERT", newRow: row, existingRows: [], nowMs })).toEqual({
      ok: false,
      error: "Appointment time is required for booking requests.",
      lockAcquired: false,
    });
    expect(simulateUnifiedScheduleTrigger({ op: "INSERT", newRow: row, existingRows: [], isAdmin: true, nowMs })).toEqual({
      ok: true,
      lockAcquired: false,
    });
    expect(simulateUnifiedScheduleTrigger({ op: "INSERT", newRow: row, existingRows: [], authRole: "service_role", nowMs })).toEqual({
      ok: true,
      lockAcquired: false,
    });
  });

  test("reads app_booking_rules_json first, supports 0 noticeHours, and falls back to booking_settings_json", () => {
    const nowMs = phoenixInstant("2026-12-30", 10 * 60);
    const soonSlot = phoenixInstant("2026-12-30", 11 * 60); // 1 hour ahead

    // app_booking_rules_json with noticeHours = 0 allows booking 1 hour ahead even when booking_settings_json has 4.
    const zeroNotice = simulateUnifiedScheduleTrigger({
      op: "INSERT",
      newRow: { id: "demo-2", appointment_time: soonSlot, duration_minutes: 60, status: "pending_deposit" },
      existingRows: [],
      siteSettings: {
        app_booking_rules_json: JSON.stringify({ noticeHours: 0, windowDays: 30 }),
        booking_settings_json: JSON.stringify({ noticeHours: 4, windowDays: 60 }),
      },
      nowMs,
    });
    expect(zeroNotice).toEqual({ ok: true, lockAcquired: true });

    // Falls back to booking_settings_json when app_booking_rules_json is absent.
    const fallbackNotice = simulateUnifiedScheduleTrigger({
      op: "INSERT",
      newRow: { id: "demo-3", appointment_time: soonSlot, duration_minutes: 60, status: "pending_deposit" },
      existingRows: [],
      siteSettings: {
        booking_settings_json: JSON.stringify({ noticeHours: 6, windowDays: 14 }),
      },
      nowMs,
    });
    expect(fallbackNotice).toEqual({
      ok: false,
      error: "Appointments require at least 6 hours notice.",
      lockAcquired: true,
    });

    // Rejects booking beyond windowDays.
    const farSlot = phoenixInstant("2027-01-20", 12 * 60); // 21 days ahead > 14
    const beyondWindow = simulateUnifiedScheduleTrigger({
      op: "INSERT",
      newRow: { id: "demo-4", appointment_time: farSlot, duration_minutes: 60, status: "pending_deposit" },
      existingRows: [],
      siteSettings: {
        app_booking_rules_json: JSON.stringify({ noticeHours: 1, windowDays: 14 }),
      },
      nowMs,
    });
    expect(beyondWindow).toEqual({
      ok: false,
      error: "Appointments can be booked up to 14 days ahead.",
      lockAcquired: true,
    });
  });

  test("status-only updates bypass notice/window/hours checks while still enforcing confirmed overlap and 24:00 closing cap works", () => {
    const nowMs = phoenixInstant("2026-12-30", 12 * 60);
    const pastSlot = phoenixInstant("2026-12-30", 10 * 60);
    const oldRow: BookingRow = { id: "demo-5", appointment_time: pastSlot, duration_minutes: 120, status: "pending_deposit" };

    expect(
      simulateUnifiedScheduleTrigger({
        op: "UPDATE",
        oldRow,
        newRow: { ...oldRow, status: "confirmed" },
        existingRows: [oldRow],
        siteSettings: { app_booking_rules_json: JSON.stringify({ noticeHours: 24, windowDays: 7 }) },
        nowMs,
      }),
    ).toEqual({ ok: true, lockAcquired: true });

    const overlap = simulateUnifiedScheduleTrigger({
      op: "UPDATE",
      oldRow,
      newRow: { ...oldRow, status: "confirmed" },
      existingRows: [oldRow, { id: "demo-other", appointment_time: phoenixInstant("2026-12-30", 11 * 60), duration_minutes: 60, status: "confirmed" }],
      nowMs,
    });
    expect(overlap).toEqual({
      ok: false,
      error: "This time is already confirmed. Choose another slot.",
      lockAcquired: true,
    });

    // 24:00 closing cap permits 22:00 + 120m = 24:00 when notice/window are satisfied.
    const midnightRes = simulateUnifiedScheduleTrigger({
      op: "INSERT",
      newRow: { id: "demo-6", appointment_time: phoenixInstant("2026-12-30", 22 * 60), duration_minutes: 120, status: "pending_deposit" },
      existingRows: [],
      hoursJson: { "3": { open: true, start: "08:00", end: "24:00" } },
      siteSettings: { app_booking_rules_json: JSON.stringify({ noticeHours: 4, windowDays: 60 }) },
      nowMs,
    });
    expect(midnightRes).toEqual({ ok: true, lockAcquired: true });
  });

  test("plainError() exposes all schedule guard refusals without falling back to the generic message", () => {
    const fallback = "Fallback connection error.";

    expect(plainError(new Error("Appointment time is required for booking requests."), fallback)).toBe(
      "Appointment time is required for booking requests.",
    );
    expect(plainError(new Error("Appointments require at least 1 hour notice."), fallback)).toBe(
      "Appointments require at least 1 hour notice.",
    );
    expect(plainError(new Error("Appointments require at least 4 hours notice."), fallback)).toBe(
      "Appointments require at least 4 hours notice.",
    );
    expect(plainError(new Error("Appointments can be booked up to 1 day ahead."), fallback)).toBe(
      "Appointments can be booked up to 1 day ahead.",
    );
    expect(plainError(new Error("Appointments can be booked up to 60 days ahead."), fallback)).toBe(
      "Appointments can be booked up to 60 days ahead.",
    );
    expect(plainError(new Error("Choose a future appointment time."), fallback)).toBe("Choose a future appointment time.");
    expect(plainError(new Error("Studio closed on this date."), fallback)).toBe("Studio closed on this date.");
    expect(plainError(new Error("The full service must fit within studio hours at an available start time."), fallback)).toBe(
      "The full service must fit within studio hours at an available start time.",
    );
    expect(plainError(new Error("This time is already confirmed. Choose another slot."), fallback)).toBe(
      "This time is already confirmed. Choose another slot.",
    );
    expect(plainError(new Error(BOOKING_STATUS_MIRROR_WARNING), fallback)).toBe(BOOKING_STATUS_MIRROR_WARNING);
    expect(plainError(new Error("ERROR: relation bookings violates constraint"), fallback)).toBe(fallback);
  });
});
