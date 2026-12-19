import { expect, test } from "bun:test";

import { phoenixDayKey, phoenixInstant, slotsForDay, timeLabel } from "./availability";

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
