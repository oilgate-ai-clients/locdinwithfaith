import { isValidDuration, MAX_DURATION_MINUTES, MIN_DURATION_MINUTES } from "./availability";
import { services as published, weeklyHours as publishedHours, type Service } from "./catalog";

// How the studio's saved settings (site_settings) shape the menu, the hours and the booking rules. The formats match
// the ones Faith's website already writes, so a change made here reads the same there.

export interface SavedService {
  key: string;
  name?: string;
  /** Price as shown on the menu, such as "$70" or "From $250". */
  price?: string;
  /** Duration as shown on the menu, such as "2 hr". */
  duration?: string;
  desc?: string;
  deposit?: number;
  active?: boolean;
}

export interface MenuEntry {
  key: string;
  name: string;
  price: string;
  duration: string;
  desc: string;
  deposit: number;
  active: boolean;
  /** Added by Faith, not one of the six published services. */
  custom: boolean;
}

const CUSTOM_KEY = /^custom-[a-z0-9]{3,16}$/;
const DEPOSIT_SETTING: Record<string, string> = {
  retwist: "deposit_retwist",
  all3: "deposit_all3",
  reattach: "deposit_reattach",
  fullhead: "deposit_reattach",
  treatment: "deposit_retwist",
  mobile: "deposit_mobile",
};

export function parseSavedServices(raw: string | undefined | null): SavedService[] {
  if (!raw) return [];
  try {
    const list: unknown = JSON.parse(raw);
    if (!Array.isArray(list)) return [];
    return list.filter((s): s is SavedService => Boolean(s) && typeof s === "object" && typeof (s as SavedService).key === "string");
  } catch {
    return [];
  }
}

/** The menu in Faith's saved order: saved entries first as she ordered them, then any published service she has not touched. */
export function buildMenu(saved: SavedService[], settings: Record<string, string> = {}): MenuEntry[] {
  const byKey = new Map(saved.map((s) => [s.key, s]));
  const entry = (base: Service): MenuEntry => {
    const sv = byKey.get(base.key);
    const fromSetting = Number(settings[DEPOSIT_SETTING[base.key]]);
    return {
      key: base.key,
      name: sv?.name ?? base.name,
      price: sv?.price ?? base.price,
      duration: sv?.duration ?? base.duration,
      desc: sv?.desc ?? base.desc,
      deposit: Number(sv?.deposit ?? (fromSetting > 0 ? fromSetting : base.deposit)),
      active: sv?.active !== false,
      custom: false,
    };
  };
  const baseEntries = new Map(published.map((s) => [s.key, entry(s)]));
  const ordered: MenuEntry[] = [];
  for (const sv of saved) {
    const base = baseEntries.get(sv.key);
    if (base) {
      ordered.push(base);
      baseEntries.delete(sv.key);
    } else if (CUSTOM_KEY.test(sv.key)) {
      ordered.push({ key: sv.key, name: sv.name || "New service", price: sv.price ?? "", duration: sv.duration ?? "", desc: sv.desc ?? "", deposit: Number(sv.deposit ?? 20), active: sv.active !== false, custom: true });
    }
  }
  const combined = [...ordered, ...baseEntries.values()];
  const all3 = combined.filter((m) => m.key === "all3");
  return [...combined.filter((m) => m.key !== "all3"), ...all3];
}

/** What gets saved to services_json: every entry, in order, with all its fields. */
export function menuToSaved(menu: MenuEntry[]): SavedService[] {
  return menu.map(({ key, name, price, duration, desc, deposit, active }) => ({ key, name, price, duration, desc, deposit, active }));
}

export function moveEntry<T>(list: T[], from: number, to: number): T[] {
  if (to < 0 || to >= list.length || from === to) return list;
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

/** The first dollar amount in a menu price: "$70" is 70, "From $250" is 250. */
export function parsePrice(text: string): number | undefined {
  const m = /\$\s*(\d+(?:\.\d+)?)/.exec(text) ?? /^\s*(\d+(?:\.\d+)?)\s*$/.exec(text);
  return m ? Number(m[1]) : undefined;
}

/** Minutes in a menu duration: "2 hr" is 120, "~2 hr 15 min" is 135, "45 min" is 45. Ranges and "Varies" have none. */
export function parseDuration(text: string): number | undefined {
  if (/[–-]\s*\d/.test(text) && !/hr/.test(text.split(/[–-]/)[0])) return undefined;
  const h = /(\d+(?:\.\d+)?)\s*(?:hr|hour|h\b)/i.exec(text);
  const m = /(\d+)\s*(?:min|m\b)/i.exec(text);
  if (!h && !m) return undefined;
  return Math.round((h ? Number(h[1]) * 60 : 0) + (m ? Number(m[1]) : 0));
}

/** Validates admin service edits against checkout ($1–$1,000 deposits) and PostgreSQL (15–720 min durations) rules. */
export function validateServiceMenu(menu: MenuEntry[], travelUnder: number, travelOver: number): string | undefined {
  const badDeposit = menu.find((e) => !e.name.trim() || !Number.isFinite(e.deposit) || e.deposit < 1 || e.deposit > 1000);
  if (badDeposit) return `${badDeposit.name.trim() || "A service"} needs a name and a deposit between $1 and $1,000.`;
  const badDuration = menu.find((e) => {
    const parsed = parseDuration(e.duration);
    return parsed !== undefined && !isValidDuration(parsed);
  });
  if (badDuration) {
    return `${badDuration.name.trim() || "A service"} needs a time between ${MIN_DURATION_MINUTES} min and ${MAX_DURATION_MINUTES / 60} hr (${MAX_DURATION_MINUTES} min).`;
  }
  if (!Number.isFinite(travelUnder) || travelUnder < 0 || !Number.isFinite(travelOver) || travelOver < 0) {
    return "Enter both travel fees as dollar amounts.";
  }
  return undefined;
}

/** The services as booking prices them: Faith's saved name, description, deposit, price and time over the published menu. */
export function liveServices(menu: MenuEntry[]): Service[] {
  return menu
    .filter((m) => m.active)
    .map((m): Service => {
      const base = published.find((s) => s.key === m.key);
      const price = parsePrice(m.price);
      const parsedMinutes = parseDuration(m.duration);
      const minutes = parsedMinutes !== undefined && isValidDuration(parsedMinutes) ? parsedMinutes : undefined;
      if (!base) {
        return { key: m.key, name: m.name, price: m.price, duration: m.duration, deposit: m.deposit, desc: m.desc, basePrice: price ?? 0, baseMinutes: minutes ?? 60, from: price === undefined || /\+|from/i.test(m.price), addOns: [], photosRequired: false };
      }
      // A service priced by its options keeps them; only a flat price follows the saved text.
      const flat = !base.choices;
      return {
        ...base,
        name: m.name,
        price: m.price,
        duration: m.duration,
        desc: m.desc,
        deposit: m.deposit,
        basePrice: flat && price !== undefined ? price : base.basePrice,
        baseMinutes: flat && minutes !== undefined && !/up to/i.test(m.duration) ? minutes : base.baseMinutes,
      };
    });
}

// ---- Hours -------------------------------------------------------------------------------------------------------

export type DayHours = { open: number; close: number } | undefined;
export type WeekHours = Record<number, DayHours>;
/** Monday first, as the studio lists its week. */
export const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
export const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const DAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function toHHMM(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

/** Minutes after midnight from "08:00", "8:30 am" or "11:45 PM". */
export function parseClock(text: string): number | undefined {
  const m = /^\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*$/i.exec(text);
  if (!m) return undefined;
  let h = Number(m[1]);
  const min = Number(m[2] ?? 0);
  const half = m[3]?.toLowerCase();
  if (half === "pm" && h < 12) h += 12;
  if (half === "am" && h === 12) h = 0;
  if (h > 23 || min > 59) return undefined;
  return h * 60 + min;
}

export function parseHours(raw: string | undefined | null): WeekHours {
  const week: WeekHours = { ...publishedHours };
  if (!raw) return week;
  try {
    const saved = JSON.parse(raw) as Record<string, { open?: boolean; start?: string; end?: string } | undefined>;
    for (const d of DAY_ORDER) {
      const v = saved?.[String(d)];
      const open = v ? parseClock(v.start ?? "") : undefined;
      const close = v ? parseClock(v.end ?? "") : undefined;
      if (!v || open === undefined || close === undefined) continue;
      week[d] = v.open === false ? undefined : { open, close };
    }
  } catch {
    // Unreadable hours fall back to the published week.
  }
  return week;
}

export function hoursToSaved(week: WeekHours): string {
  const out: Record<string, { open: boolean; start: string; end: string }> = {};
  for (const d of DAY_ORDER) {
    const day = week[d];
    const fallback = publishedHours[d];
    out[String(d)] = { open: Boolean(day), start: toHHMM((day ?? fallback).open), end: toHHMM((day ?? fallback).close) };
  }
  return JSON.stringify(out);
}

export function clockLabel(minutes: number, compact = false): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  const hour = h % 12 === 0 ? 12 : h % 12;
  const half = h < 12 ? "AM" : "PM";
  return compact && !m ? `${hour} ${half}` : `${hour}:${String(m).padStart(2, "0")} ${half}`;
}

/** The week in a few lines: days that share hours are listed together. */
export function hoursSummary(week: WeekHours): { days: string; time: string }[] {
  const groups = new Map<string, number[]>();
  for (const d of DAY_ORDER) {
    const day = week[d];
    const time = day ? `${clockLabel(day.open, true)}–${clockLabel(day.close, true)}` : "Closed";
    groups.set(time, [...(groups.get(time) ?? []), d]);
  }
  return [...groups.entries()].map(([time, days]) => ({ days: days.map((d) => DAY_SHORT[d]).join(", "), time }));
}

// ---- Booking rules -----------------------------------------------------------------------------------------------

export interface BookingRules {
  noticeHours: number;
  windowDays: number;
  /** Travel fee below the drive threshold, and at or above it. */
  travelUnder: number;
  travelOver: number;
}

export const publishedRules: BookingRules = { noticeHours: 4, windowDays: 60, travelUnder: 20, travelOver: 35 };

export function parseRules(raw: string | undefined | null): BookingRules {
  if (!raw) return publishedRules;
  try {
    const saved = JSON.parse(raw) as Partial<Record<keyof BookingRules, unknown>>;
    const pick = (key: keyof BookingRules, min: number, max: number) => {
      const n = Number(saved?.[key]);
      return Number.isFinite(n) && n >= min && n <= max ? n : publishedRules[key];
    };
    return { noticeHours: pick("noticeHours", 0, 168), windowDays: pick("windowDays", 1, 365), travelUnder: pick("travelUnder", 0, 500), travelOver: pick("travelOver", 0, 500) };
  } catch {
    return publishedRules;
  }
}

export function parseJson<T>(raw: string | undefined | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    const value = JSON.parse(raw) as T;
    return value && typeof value === "object" ? value : fallback;
  } catch {
    return fallback;
  }
}
