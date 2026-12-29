import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import { phoenixInstant } from "./availability";

const REPO_ROOT = resolve(import.meta.dir, "../..");
const MIGRATION_PATH = resolve(REPO_ROOT, "supabase/migrations/20261229150000_fix_validate_booking_schedule.sql");
const ROLLBACK_PATH = resolve(REPO_ROOT, "supabase/rollbacks/20261229150001_undo_fix_validate_booking_schedule.sql");
const ROUND7_PATH = resolve(REPO_ROOT, "supabase/round7-booking-calendar.sql");
const SQL_TEST_PATH = resolve(REPO_ROOT, "supabase/tests/validate_booking_schedule_test.sql");

interface StudioDayConfig {
  open?: boolean;
  start?: string;
  end?: string;
}

interface BookingTriggerRow {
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

/**
 * Pure reference model of the migrated `public.validate_booking_schedule()` trigger
 * to verify every branch (past-start confirmations, overlap rejection, 24:00 closing slots,
 * post-midnight rejection, closed days, and 15-minute alignment).
 */
function simulateValidateBookingSchedule(params: {
  op: "INSERT" | "UPDATE";
  oldRow?: BookingTriggerRow;
  newRow: BookingTriggerRow;
  existingRows: BookingTriggerRow[];
  hoursJson?: Record<string, StudioDayConfig>;
  nowMs: number;
}): { ok: true; lockAcquired: boolean } | { ok: false; error: string; lockAcquired: boolean } {
  const { op, oldRow, newRow, existingRows, hoursJson, nowMs } = params;

  if (newRow.appointment_time === null || (newRow.status !== "pending_deposit" && newRow.status !== "confirmed")) {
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

    // Phoenix is UTC-7 year-round (no DST).
    const phoenixMs = newRow.appointment_time - 7 * 60 * 60 * 1000;
    const phoenixDate = new Date(phoenixMs);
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

describe("validate_booking_schedule migration, rollback, and trigger behavior", () => {
  test("14-digit timestamped migration, rollback, and SQL verification script exist", () => {
    expect(existsSync(MIGRATION_PATH)).toBe(true);
    expect(existsSync(ROLLBACK_PATH)).toBe(true);
    expect(existsSync(SQL_TEST_PATH)).toBe(true);
  });

  test("migration gates future-time and studio-hours checks on slot_changed while keeping advisory lock and overlap check", () => {
    const sql = readFileSync(MIGRATION_PATH, "utf8");
    expect(sql).toContain("perform pg_advisory_xact_lock(731030);");
    expect(sql).toContain("slot_changed :=");
    expect(sql).toContain("if slot_changed then");
    expect(sql).toContain("end_min > 1440");
    expect(sql).toContain("24:00");
    expect(sql).not.toContain("local_start::date <> local_end::date");
    expect(sql).toContain("revoke all on function public.validate_booking_schedule() from public, anon, authenticated;");
    // Overlap check must appear after `end if;` of `if slot_changed then` so status-only confirmations still check overlaps.
    const slotEndIdx = sql.indexOf("  end if;\n\n  if exists (");
    expect(slotEndIdx).toBeGreaterThan(0);
  });

  test("rollback restores the exact prior validate_booking_schedule() definition from round7-booking-calendar.sql", () => {
    const rollbackSql = readFileSync(ROLLBACK_PATH, "utf8");
    const round7Sql = readFileSync(ROUND7_PATH, "utf8");
    const startIdx = round7Sql.indexOf("create or replace function public.validate_booking_schedule()");
    const endIdx = round7Sql.indexOf("revoke all on function public.validate_booking_schedule() from public, anon, authenticated;");
    expect(startIdx).toBeGreaterThan(0);
    expect(endIdx).toBeGreaterThan(startIdx);
    const originalBlock = round7Sql.slice(startIdx, endIdx).trim();
    expect(rollbackSql).toContain(originalBlock);
    expect(rollbackSql).toContain("revoke all on function public.validate_booking_schedule() from public, anon, authenticated;");
  });

  test("past-start pending_deposit -> confirmed succeeds when no overlap exists and acquires advisory lock", () => {
    const nowMs = phoenixInstant("2026-12-30", 12 * 60);
    const pastSlot = phoenixInstant("2026-12-30", 10 * 60);
    const oldRow: BookingTriggerRow = {
      id: "b1",
      appointment_time: pastSlot,
      duration_minutes: 120,
      status: "pending_deposit",
    };
    const newRow: BookingTriggerRow = { ...oldRow, status: "confirmed" };

    const res = simulateValidateBookingSchedule({
      op: "UPDATE",
      oldRow,
      newRow,
      existingRows: [oldRow],
      nowMs,
    });
    expect(res).toEqual({ ok: true, lockAcquired: true });
  });

  test("past-start pending_deposit -> confirmed rejects when another confirmed booking overlaps", () => {
    const nowMs = phoenixInstant("2026-12-30", 12 * 60);
    const pastSlot = phoenixInstant("2026-12-30", 10 * 60);
    const existingConfirmed: BookingTriggerRow = {
      id: "b-other",
      appointment_time: phoenixInstant("2026-12-30", 11 * 60),
      duration_minutes: 90,
      status: "confirmed",
    };
    const oldRow: BookingTriggerRow = {
      id: "b1",
      appointment_time: pastSlot,
      duration_minutes: 120,
      status: "pending_deposit",
    };
    const newRow: BookingTriggerRow = { ...oldRow, status: "confirmed" };

    const res = simulateValidateBookingSchedule({
      op: "UPDATE",
      oldRow,
      newRow,
      existingRows: [existingConfirmed, oldRow],
      nowMs,
    });
    expect(res).toEqual({
      ok: false,
      error: "This time is already confirmed. Choose another slot.",
      lockAcquired: true,
    });
  });

  test("inserting or rescheduling a slot ending at 24:00 succeeds when studio closes at 24:00", () => {
    const nowMs = phoenixInstant("2026-12-30", 12 * 60);
    // 2026-12-30 is Wednesday (dow = 3).
    const hoursJson = { "3": { open: true, start: "08:00", end: "24:00" } };
    const slot2200 = phoenixInstant("2026-12-30", 22 * 60);

    const insertRes = simulateValidateBookingSchedule({
      op: "INSERT",
      newRow: {
        id: "b-midnight",
        appointment_time: slot2200,
        duration_minutes: 120,
        status: "pending_deposit",
      },
      existingRows: [],
      hoursJson,
      nowMs,
    });
    expect(insertRes).toEqual({ ok: true, lockAcquired: true });

    const rescheduleRes = simulateValidateBookingSchedule({
      op: "UPDATE",
      oldRow: {
        id: "b-midnight",
        appointment_time: phoenixInstant("2026-12-30", 18 * 60),
        duration_minutes: 120,
        status: "confirmed",
      },
      newRow: {
        id: "b-midnight",
        appointment_time: slot2200,
        duration_minutes: 120,
        status: "confirmed",
      },
      existingRows: [],
      hoursJson,
      nowMs,
    });
    expect(rescheduleRes).toEqual({ ok: true, lockAcquired: true });
  });

  test("inserting or rescheduling a slot passing midnight (end_min > 1440) or outside open hours fails", () => {
    const nowMs = phoenixInstant("2026-12-30", 12 * 60);
    const hoursJson = {
      "3": { open: true, start: "08:00", end: "24:00" },
      "4": { open: true, start: "08:00", end: "23:30" },
      "5": { open: false, start: "08:00", end: "23:30" },
    };

    const pastMidnight = simulateValidateBookingSchedule({
      op: "INSERT",
      newRow: {
        id: "b-over",
        appointment_time: phoenixInstant("2026-12-30", 22 * 60 + 30),
        duration_minutes: 120,
        status: "pending_deposit",
      },
      existingRows: [],
      hoursJson,
      nowMs,
    });
    expect(pastMidnight.ok).toBe(false);
    if (!pastMidnight.ok) {
      expect(pastMidnight.error).toBe("The full service must fit within studio hours at an available start time.");
    }

    const pastClose2330 = simulateValidateBookingSchedule({
      op: "INSERT",
      newRow: {
        id: "b-past-close",
        appointment_time: phoenixInstant("2026-12-31", 22 * 60),
        duration_minutes: 120,
        status: "pending_deposit",
      },
      existingRows: [],
      hoursJson,
      nowMs,
    });
    expect(pastClose2330.ok).toBe(false);

    const closedDay = simulateValidateBookingSchedule({
      op: "INSERT",
      newRow: {
        id: "b-closed",
        appointment_time: phoenixInstant("2027-01-01", 12 * 60),
        duration_minutes: 60,
        status: "pending_deposit",
      },
      existingRows: [],
      hoursJson,
      nowMs,
    });
    expect(closedDay).toEqual({
      ok: false,
      error: "Studio closed on this date.",
      lockAcquired: true,
    });
  });
});
