import { expect, test } from "bun:test";

import {
  availableSlotsForDay,
  phoenixDayKey,
  phoenixInstant,
  reconcileSlot,
  resolveDayAvailability,
  slotsForDay,
  timeLabel,
} from "./availability";

// Monday 14 Dec 2026, 06:00 in Phoenix.
const now = phoenixInstant("2026-12-14", 360);

test("Phoenix time is UTC-7 all year", () => {
  expect(new Date(phoenixInstant("2026-07-01", 480)).toISOString()).toBe("2026-07-01T15:00:00.000Z");
  expect(phoenixDayKey(Date.parse("2026-12-15T06:30:00Z"))).toBe("2026-12-14");
});

test("A 2 hour service on Wednesday runs every 30 minutes from 8 AM and must end by 11:30 PM", () => {
  const slots = slotsForDay("2026-12-16", 120, now);
  expect(timeLabel(slots[0])).toBe("8:00 AM");
  expect(timeLabel(slots[1])).toBe("8:30 AM");
  expect(timeLabel(slots[slots.length - 1])).toBe("9:30 PM");
});

test("Thursday closes at 11:45 PM", () => {
  const slots = slotsForDay("2026-12-17", 135, now);
  expect(timeLabel(slots[slots.length - 1])).toBe("9:30 PM");
  expect(slotsForDay("2026-12-16", 135, now).map(timeLabel).at(-1)).toBe("9:00 PM");
});

test("Tuesday's 11 PM–11:30 PM window only fits a service of 30 minutes or less", () => {
  expect(slotsForDay("2026-12-15", 120, now)).toEqual([]);
  expect(slotsForDay("2026-12-15", 15, now).map(timeLabel)).toEqual(["11:00 PM"]);
});

test("Services of 3 hours or more start on the hour", () => {
  const slots = slotsForDay("2026-12-16", 240, now);
  expect(slots.slice(0, 2).map(timeLabel)).toEqual(["8:00 AM", "9:00 AM"]);
  expect(timeLabel(slots[slots.length - 1])).toBe("7:00 PM");
});

test("Four hours' notice and a 60 day window", () => {
  expect(timeLabel(slotsForDay("2026-12-14", 120, now)[0])).toBe("10:00 AM");
  expect(slotsForDay("2027-02-20", 120, now)).toEqual([]);
});

test("A start time that overlaps a booked interval is not offered", () => {
  const busy = [{ start: phoenixInstant("2026-12-16", 600), end: phoenixInstant("2026-12-16", 720) }];
  const slots = slotsForDay("2026-12-16", 120, now, busy).map(timeLabel);
  expect(slots).toContain("8:00 AM");
  expect(slots).not.toContain("8:30 AM");
  expect(slots).not.toContain("11:30 AM");
  expect(slots).toContain("12:00 PM");
});

test("8:30 picked at 2 hr 45, made unavailable at 3 hr, stays cleared when All 3 (2 hr 15) is chosen; cadence unchanged", () => {
  const wed = "2026-12-16";
  const at = (minutes: number) => slotsForDay(wed, minutes, now);
  const eightThirty = 510;
  // Cadence itself is unchanged: 30-minute starts under 3 hours, hourly from 3 hours.
  expect(at(165).includes(eightThirty)).toBe(true);
  expect(at(180).includes(eightThirty)).toBe(false);
  expect(at(135).includes(eightThirty)).toBe(true);

  let selected = reconcileSlot(eightThirty, 165, at(165));
  expect(selected).toBe(eightThirty); // still valid at 2 hr 45: kept
  selected = reconcileSlot(selected, 180, at(180));
  expect(selected).toBe(undefined); // invalid at 3 hr: cleared
  selected = reconcileSlot(selected, 135, at(135));
  expect(selected).toBe(undefined); // shorter All 3 offers 8:30 again, but never re-selects it
});

test("A start time that still fits is retained, and an unknown length leaves the selection alone", () => {
  const wed = "2026-12-16";
  // 9:00 AM fits both the 30-minute and the hourly cadence.
  expect(reconcileSlot(540, 180, slotsForDay(wed, 180, now))).toBe(540);
  expect(reconcileSlot(540, 135, slotsForDay(wed, 135, now))).toBe(540);
  expect(reconcileSlot(510, 0, [])).toBe(510);
  expect(reconcileSlot(undefined, 135, slotsForDay(wed, 135, now))).toBe(undefined);
});

test("slotsForDay rejects durations outside PostgreSQL's 15–720 minute bounds", () => {
  const wed = "2026-12-16";
  expect(slotsForDay(wed, 0, now)).toEqual([]);
  expect(slotsForDay(wed, 10, now)).toEqual([]);
  expect(slotsForDay(wed, 14, now)).toEqual([]);
  expect(slotsForDay(wed, 721, now)).toEqual([]);
  expect(slotsForDay(wed, 780, now)).toEqual([]);
  expect(slotsForDay(wed, Number.NaN, now)).toEqual([]);
  // Boundary values 15 and 720 minutes remain valid.
  expect(slotsForDay(wed, 15, now).length).toBeGreaterThan(0);
  expect(slotsForDay(wed, 720, now).length).toBeGreaterThan(0);
});

test("loading and error availability states block slot selection instead of falling back to empty busy", () => {
  const wed = "2026-12-16";
  const eightAm = 480;
  const tenAm = 600;
  const bookedEightAm = [{ start: phoenixInstant(wed, eightAm), end: phoenixInstant(wed, tenAm) }];

  // Initial loading state hides slots and blocks selection.
  const loading = resolveDayAvailability({ status: "loading", busy: [] }, wed, 120, now, undefined);
  expect(availableSlotsForDay({ status: "loading", busy: [] }, wed, 120, now)).toEqual([]);
  expect(loading.slots).toEqual([]);
  expect(loading.canSelect).toBe(false);
  expect(loading.slotOpen).toBe(false);
  expect(loading.shouldClearSlot).toBe(false);

  // Simulated readBusy HTTP 500 error with busy=[] must NOT expose the already-booked 8:00 AM slot.
  const failed = resolveDayAvailability({ status: "error", busy: [] }, wed, 120, now, eightAm);
  expect(availableSlotsForDay({ status: "error", busy: [] }, wed, 120, now)).toEqual([]);
  expect(failed.slots).not.toContain(eightAm);
  expect(failed.canSelect).toBe(false);
  expect(failed.slotOpen).toBe(false);
  expect(failed.shouldClearSlot).toBe(true);

  // Retry succeeds with confirmed 8:00 AM booking: 8:00 AM stays excluded, 10:00 AM is selectable.
  const recovered = resolveDayAvailability({ status: "ready", busy: bookedEightAm }, wed, 120, now, tenAm);
  expect(recovered.canSelect).toBe(true);
  expect(recovered.slots).not.toContain(eightAm);
  expect(recovered.slots).toContain(tenAm);
  expect(recovered.slotOpen).toBe(true);
  expect(recovered.shouldClearSlot).toBe(false);
});

test("review refresh preserves a selected slot while loading, then revalidates or clears on error", () => {
  const wed = "2026-12-16";
  const tenAm = 600;

  // During review() refresh, status transitions to loading: submission is blocked (slotOpen=false)
  // without prematurely clearing the user's selected slot.
  const refreshing = resolveDayAvailability({ status: "loading", busy: [] }, wed, 120, now, tenAm);
  expect(refreshing.canSelect).toBe(false);
  expect(refreshing.slotOpen).toBe(false);
  expect(refreshing.shouldClearSlot).toBe(false);

  // If the refresh fails, the selected slot is cleared and cannot proceed.
  const refreshFailed = resolveDayAvailability({ status: "error", busy: [] }, wed, 120, now, tenAm);
  expect(refreshFailed.slotOpen).toBe(false);
  expect(refreshFailed.shouldClearSlot).toBe(true);

  // If the refresh succeeds and another booking took 10:00 AM, the slot is cleared.
  const taken = [{ start: phoenixInstant(wed, tenAm), end: phoenixInstant(wed, 720) }];
  const refreshConflict = resolveDayAvailability({ status: "ready", busy: taken }, wed, 120, now, tenAm);
  expect(refreshConflict.canSelect).toBe(true);
  expect(refreshConflict.slotOpen).toBe(false);
  expect(refreshConflict.shouldClearSlot).toBe(true);
});

test("offline preview mode stays ready and allows slot selection without false errors", () => {
  const wed = "2026-12-16";
  const preview = resolveDayAvailability({ status: "ready", busy: [] }, wed, 120, now, 480);
  expect(preview.canSelect).toBe(true);
  expect(preview.slots).toContain(480);
  expect(preview.slotOpen).toBe(true);
  expect(preview.shouldClearSlot).toBe(false);
});

test("book.tsx tracks readBusy loading/error/retry states instead of swallowing rejections", async () => {
  const source = await Bun.file(new URL("../app/book.tsx", import.meta.url)).text();
  expect(source).not.toMatch(/readBusy\([^)]*\)[\s\S]{0,120}\.catch\(\(\)\s*=>\s*undefined\)/);
  expect(source).toContain('setBusyStatus("loading")');
  expect(source).toContain('setBusyStatus("ready")');
  expect(source).toContain('setBusyStatus("error")');
  expect(source).toContain('label="Retry"');
});
