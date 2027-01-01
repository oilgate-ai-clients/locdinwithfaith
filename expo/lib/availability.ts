import { weeklyHours } from "./catalog";

// Phoenix keeps Mountain Standard Time all year: UTC-7, no daylight saving.
const PHOENIX_OFFSET_MIN = -7 * 60;
const DAY_MS = 86_400_000;

export const bookingRules = { noticeHours: 4, windowDays: 60 } as const;
/** Matches public.bookings check (duration_minutes between 15 and 720) in supabase/round7-booking-calendar.sql. */
export const MIN_DURATION_MINUTES = 15;
export const MAX_DURATION_MINUTES = 720;

export function isValidDuration(durationMinutes: number): boolean {
  return Number.isFinite(durationMinutes) && durationMinutes >= MIN_DURATION_MINUTES && durationMinutes <= MAX_DURATION_MINUTES;
}

export interface Busy {
  /** Epoch milliseconds. */
  start: number;
  end: number;
}

export type AvailabilityStatus = "loading" | "ready" | "error";

export interface AvailabilityState {
  status: AvailabilityStatus;
  busy: Busy[];
}

export interface DayAvailability {
  slots: number[];
  canSelect: boolean;
  slotOpen: boolean;
  shouldClearSlot: boolean;
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** The Phoenix calendar day an instant falls on, as YYYY-MM-DD. */
export function phoenixDayKey(at: number): string {
  return new Date(at + PHOENIX_OFFSET_MIN * 60_000).toISOString().slice(0, 10);
}

/** The instant a Phoenix day and minute-of-day name. */
export function phoenixInstant(dayKey: string, minutes: number): number {
  return Date.parse(`${dayKey}T00:00:00Z`) + (minutes - PHOENIX_OFFSET_MIN) * 60_000;
}

function weekday(dayKey: string): number {
  return new Date(`${dayKey}T00:00:00Z`).getUTCDay();
}

export function dayParts(dayKey: string): { weekday: string; day: number; month: string } {
  const d = new Date(`${dayKey}T00:00:00Z`);
  return { weekday: WEEKDAYS[d.getUTCDay()], day: d.getUTCDate(), month: MONTHS[d.getUTCMonth()] };
}

/** Every Phoenix day from today through the booking window. */
export function bookingDays(now: number, windowDays: number = bookingRules.windowDays): string[] {
  const first = Date.parse(`${phoenixDayKey(now)}T00:00:00Z`);
  return Array.from({ length: windowDays + 1 }, (_, i) => new Date(first + i * DAY_MS).toISOString().slice(0, 10));
}

/**
 * The start time that stays selected after the service length or the offered times change. A time the new length no
 * longer offers is dropped (the caller stores the result, so a later shorter choice can't bring it back). A time that
 * is still offered is kept. With no known length yet (a tier still to pick) the selection is left as it is.
 */
export function reconcileSlot(selected: number | undefined, durationMinutes: number, offered: number[]): number | undefined {
  if (selected === undefined || durationMinutes <= 0) return selected;
  return offered.includes(selected) ? selected : undefined;
}

/** Start times 30 minutes apart for services under 3 hours, hourly from 3 hours up. */
export function slotStep(durationMinutes: number): number {
  return durationMinutes < 180 ? 30 : 60;
}

/**
 * Start times, in minutes after Phoenix midnight, where the whole service fits inside posted hours, is far enough
 * ahead, falls inside the booking window and overlaps nothing already on Faith's calendar.
 */
export function slotsForDay(
  dayKey: string,
  durationMinutes: number,
  now: number,
  busy: Busy[] = [],
  rules: { noticeHours: number; windowDays: number } = bookingRules,
  week: Record<number, { open: number; close: number } | undefined> = weeklyHours,
): number[] {
  if (!isValidDuration(durationMinutes)) return [];
  const hours = week[weekday(dayKey)];
  if (!hours) return [];
  const earliest = now + rules.noticeHours * 3_600_000;
  const latest = now + rules.windowDays * DAY_MS;
  const slots: number[] = [];
  for (let start = hours.open; start + durationMinutes <= hours.close; start += slotStep(durationMinutes)) {
    const begins = phoenixInstant(dayKey, start);
    const ends = begins + durationMinutes * 60_000;
    if (begins < earliest || begins > latest) continue;
    if (busy.some((b) => begins < b.end && ends > b.start)) continue;
    slots.push(start);
  }
  return slots;
}

export function availableSlotsForDay(
  state: AvailabilityState,
  dayKey: string,
  durationMinutes: number,
  now: number,
  rules: { noticeHours: number; windowDays: number } = bookingRules,
  week: Record<number, { open: number; close: number } | undefined> = weeklyHours,
): number[] {
  if (state.status !== "ready") return [];
  return slotsForDay(dayKey, durationMinutes, now, state.busy, rules, week);
}

/**
 * Derives visible slots and selection readiness for a day from the calendar fetch state.
 * Only a "ready" fetch exposes selectable slots; "loading" and "error" both block selection so
 * a failed or in-flight read can never fall back to an empty busy list.
 */
export function resolveDayAvailability(
  state: AvailabilityState,
  dayKey: string | undefined,
  durationMinutes: number,
  now: number,
  selectedSlot: number | undefined,
  rules: { noticeHours: number; windowDays: number } = bookingRules,
  week: Record<number, { open: number; close: number } | undefined> = weeklyHours,
): DayAvailability {
  if (state.status !== "ready") {
    return {
      slots: [],
      canSelect: false,
      slotOpen: false,
      shouldClearSlot: state.status === "error" && selectedSlot !== undefined,
    };
  }
  const slots = dayKey ? slotsForDay(dayKey, durationMinutes, now, state.busy, rules, week) : [];
  const slotOpen = Boolean(dayKey && selectedSlot !== undefined && slots.includes(selectedSlot));
  const shouldClearSlot = Boolean(dayKey && selectedSlot !== undefined && reconcileSlot(selectedSlot, durationMinutes, slots) === undefined);
  return {
    slots,
    canSelect: true,
    slotOpen,
    shouldClearSlot,
  };
}

/** How an appointment is written on its booking, in Phoenix time: "Thu, Dec 17, 8:00 AM". */
export function appointmentLabel(at: number): string {
  const key = phoenixDayKey(at);
  const p = dayParts(key);
  return `${p.weekday}, ${p.month} ${p.day}, ${timeLabel(phoenixMinutes(at))}`;
}

/** Minutes after Phoenix midnight for an instant. */
export function phoenixMinutes(at: number): number {
  return Math.round((at - phoenixInstant(phoenixDayKey(at), 0)) / 60_000);
}

export function timeLabel(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  const hour = h % 12 === 0 ? 12 : h % 12;
  return `${hour}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

export function partOfDay(minutes: number): "Morning" | "Afternoon" | "Evening" {
  if (minutes < 720) return "Morning";
  return minutes < 1020 ? "Afternoon" : "Evening";
}
