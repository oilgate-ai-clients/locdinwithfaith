import { phoenixDayKey, phoenixInstant, phoenixMinutes } from "./availability";

// What the studio reads out of its bookings: who is coming today, what is still owed, how the business is doing.
// Outcomes are kept in `app_booking_outcomes_json` and also mirrored onto `bookings.status` when permitted.

export interface Booking {
  id: string;
  client_name: string;
  client_email: string;
  client_phone: string;
  service_name: string;
  appointment_time: string | null;
  appointment_label: string;
  deposit_amount: number;
  status: string;
  notes: string;
  created_at: string;
  user_id: string | null;
  duration_minutes: number;
  estimated_total: number | null;
  confirmed_by?: string | null;
  confirmed_at: string | null;
  proof_path: string | null;
  client_change_request: string;
  email_updates_opt_in?: boolean;
  sms_updates_opt_in?: boolean;
}

export type Outcome = "completed" | "cancelled" | "no_show";
export type Outcomes = Record<string, { outcome: Outcome; at: string } | undefined>;
export type State = "pending" | "confirmed" | Outcome;

export const BLOCK_NAME = "Blocked time";
export const stateLabel: Record<State, string> = {
  pending: "Awaiting deposit",
  confirmed: "Confirmed",
  completed: "Completed",
  cancelled: "Cancelled",
  no_show: "No-show",
};

/** Time Faith has blocked off for herself: it holds the calendar like a confirmed visit but is not a client. */
export function isBlock(b: Pick<Booking, "service_name">): boolean {
  return b.service_name === BLOCK_NAME;
}

export function stateOf(b: Booking, outcomes: Outcomes = {}): State {
  const fromOutcomes = outcomes[b.id]?.outcome;
  if (fromOutcomes) return fromOutcomes;
  if (b.status === "completed" || b.status === "cancelled" || b.status === "no_show") return b.status;
  return b.status === "confirmed" ? "confirmed" : "pending";
}

export function startOf(b: Booking): number | undefined {
  const t = b.appointment_time ? Date.parse(b.appointment_time) : NaN;
  return Number.isFinite(t) ? t : undefined;
}

// Anchored structured mobile metadata written by bookingNote():
//   [Mobile address: <address>. <travel>]
// Plus legacy trailing-line fallback for rows saved before the anchored format.
const ANCHORED_MOBILE_RE = /(?:^|\n)\[Mobile address:\s*([^\n\]]+)\]\s*$/i;
const LEGACY_MOBILE_RE = /(?:^|\n)(Mobile address:\s*[^\n]+\.\s*(?:About \d+ min drive \(estimate\)|Drive estimate|Travel fee\b|\+\$\d+)[^\n]*)\s*$/i;

function extractMobileLine(notes: string): string | undefined {
  const anchored = ANCHORED_MOBILE_RE.exec(notes);
  if (anchored) return anchored[1].trim();
  const legacy = LEGACY_MOBILE_RE.exec(notes);
  if (legacy) return legacy[1].replace(/^mobile address:\s*/i, "").trim();
  return undefined;
}

export function visitKind(b: Pick<Booking, "notes">): "studio" | "mobile" {
  return extractMobileLine(b.notes ?? "") !== undefined ? "mobile" : "studio";
}

export function mobileAddress(b: Pick<Booking, "notes">): string | undefined {
  const line = extractMobileLine(b.notes ?? "");
  if (!line) return undefined;
  return /^(.+?)(?:\.\s|$)/.exec(line)?.[1]?.trim() || undefined;
}

/** The travel fee quoted on a mobile visit, read from the note the booking carries. */
export function travelFeeOf(b: Pick<Booking, "notes">): number | undefined {
  const line = extractMobileLine(b.notes ?? "");
  if (!line) return undefined;
  const m = /\+\$(\d+)/.exec(line);
  return m ? Number(m[1]) : undefined;
}

/** The client's own note, without the mobile-visit line. */
export function clientNote(b: Pick<Booking, "notes">): string {
  return (b.notes ?? "")
    .replace(ANCHORED_MOBILE_RE, "")
    .replace(LEGACY_MOBILE_RE, "")
    .replace(/(?:^|\n)\[Payment preference:[^\]]*\]/gi, "")
    .trim();
}

/** "Retwist + Style with Wash, Detox" is the service "Retwist + Style" and the add-ons Wash and Detox. */
export function serviceParts(name: string): { service: string; addOns: string[] } {
  const [service, extras] = name.split(/\s+with\s+/i);
  return { service: service.trim(), addOns: extras ? extras.split(",").map((a) => a.trim()).filter(Boolean) : [] };
}

export function serviceLine(lineLabel: string, addOns: string[]): string {
  return (addOns.length ? `${lineLabel} with ${addOns.join(", ")}` : lineLabel).slice(0, 160);
}

/** The note saved on a booking: the client's words, payment mode, then the mobile-visit line the studio reads. */
export function bookingNote(
  note: string,
  mobile?: { address: string; fee?: number; driveMinutes?: number; withheld?: boolean },
  paymentTag?: string,
): string {
  const travel = (m: NonNullable<typeof mobile>) =>
    m.fee !== undefined
      ? `${m.driveMinutes !== undefined ? `About ${m.driveMinutes} min drive (estimate)` : "Drive estimate"} · +$${m.fee}; Faith will verify.`
      : m.withheld
        ? "Travel fee withheld: Home Studio date, Faith confirms travel."
        : "Travel fee not estimated yet; Faith confirms travel.";
  const cleanNote = note.trim().replace(/\[Mobile address:/gi, "Mobile address:");
  const cleanAddress = mobile ? mobile.address.trim().replace(/[\r\n\]]+/g, " ").trim() : "";
  const parts = [
    paymentTag ? `[Payment preference: ${paymentTag}]` : "",
    mobile ? `[Mobile address: ${cleanAddress}. ${travel(mobile)}]` : "",
  ].filter(Boolean);
  const suffix = parts.join("\n");
  const room = 500 - (suffix ? suffix.length + 1 : 0);
  return [cleanNote.slice(0, Math.max(0, room)), suffix].filter(Boolean).join("\n").slice(0, 500);
}

export function totalOf(b: Booking): number {
  return Number(b.estimated_total ?? 0);
}

/** A deposit counts as collected once Faith has confirmed the booking. */
export function depositPaid(b: Booking): boolean {
  return b.status === "confirmed" || b.status === "completed" || Boolean(b.confirmed_at);
}

export function depositOf(b: Booking): number {
  return depositPaid(b) ? Number(b.deposit_amount) : 0;
}

/** What is still owed on a visit: the total less a collected deposit. A completed, cancelled, or no-show visit is settled. */
export function balanceOf(b: Booking, state: State): number {
  if (state === "completed" || state === "cancelled" || state === "no_show") return 0;
  return Math.max(0, totalOf(b) - depositOf(b));
}

function clientKey(b: Pick<Booking, "client_email">): string {
  return b.client_email.trim().toLowerCase();
}

/** Booked value counts for visits that are confirmed or completed (a pending request is not booked yet). */
function earns(state: State): boolean {
  return state === "confirmed" || state === "completed";
}

/**
 * The money facts of one booking, kept apart so a booked price is never reported as money received:
 * - booked: the visit's booked (estimated) value, for confirmed or completed visits only.
 * - collected: payment there is evidence for. The only payment evidence the app holds is Faith confirming the booking,
 *   which records her deposit as received; a balance paid at the visit is not recorded anywhere, so it is never assumed.
 * - outstanding: what is still owed on a confirmed visit that has not happened or not been completed.
 * - unrecorded: the balance on a completed visit that the app has no payment record for (neither collected nor owed).
 * - collectedAt: when the deposit was recorded (confirmed_at), or undefined when that date is not known.
 */
export interface MoneyFacts {
  booked: number;
  collected: number;
  outstanding: number;
  unrecorded: number;
  collectedAt: number | undefined;
}

export function moneyOf(b: Booking, state: State): MoneyFacts {
  const collected = state === "cancelled" || state === "pending" ? 0 : depositOf(b);
  const booked = earns(state) ? totalOf(b) : 0;
  const rest = Math.max(0, booked - collected);
  const confirmedAt = b.confirmed_at ? Date.parse(b.confirmed_at) : NaN;
  return {
    booked,
    collected,
    outstanding: state === "confirmed" ? rest : 0,
    unrecorded: state === "completed" ? rest : 0,
    collectedAt: collected > 0 && Number.isFinite(confirmedAt) ? confirmedAt : undefined,
  };
}

/** Monday 00:00 Phoenix of the week an instant falls in. */
export function weekStart(at: number): number {
  const day = phoenixInstant(phoenixDayKey(at), 0);
  const weekday = new Date(`${phoenixDayKey(at)}T00:00:00Z`).getUTCDay();
  return day - ((weekday + 6) % 7) * 86_400_000;
}

export function monthStart(at: number): number {
  return phoenixInstant(`${phoenixDayKey(at).slice(0, 7)}-01`, 0);
}

export interface Overview {
  today: Booking[];
  pending: Booking[];
  /** Visits Faith marked completed. A past date alone never counts. */
  completedCount: number;
  /** Booked value of confirmed or completed visits whose appointment falls this week / month. Not money received. */
  weekBooked: number;
  monthBooked: number;
  /** Deposits recorded as received (by Faith's confirmation) with a confirmation date this week / month. */
  weekCollected: number;
  monthCollected: number;
  /** All deposits recorded as received, whatever the date. */
  depositsCollected: number;
  /** Still owed on confirmed visits that are not completed. */
  balancesDue: number;
  /** Balances on completed visits with no payment record in the app. */
  unrecordedBalances: number;
  /** Share of clients with more than one visit, 0 to 1. */
  repeatRate: number;
}

export function overview(all: Booking[], outcomes: Outcomes, now: number): Overview {
  const rows = all.filter((b) => !isBlock(b));
  const today = phoenixDayKey(now);
  const week = weekStart(now);
  const month = monthStart(now);
  const nextMonth = phoenixInstant(phoenixDayKey(month + 32 * 86_400_000).slice(0, 7) + "-01", 0);
  let weekBooked = 0;
  let monthBooked = 0;
  let weekCollected = 0;
  let monthCollected = 0;
  let depositsCollected = 0;
  let balancesDue = 0;
  let unrecordedBalances = 0;
  let completedCount = 0;
  const inWeek = (t: number) => t >= week && t < week + 7 * 86_400_000;
  const inMonth = (t: number) => t >= month && t < nextMonth;
  const visits = new Map<string, number>();
  for (const b of rows) {
    const state = stateOf(b, outcomes);
    const at = startOf(b);
    const m = moneyOf(b, state);
    if (state === "completed") completedCount += 1;
    // Repeat rate is about clients who booked more than once (any booking that was not cancelled).
    if (state !== "cancelled") visits.set(clientKey(b), (visits.get(clientKey(b)) ?? 0) + 1);
    depositsCollected += m.collected;
    balancesDue += m.outstanding;
    unrecordedBalances += m.unrecorded;
    if (m.collectedAt !== undefined) {
      if (inWeek(m.collectedAt)) weekCollected += m.collected;
      if (inMonth(m.collectedAt)) monthCollected += m.collected;
    }
    if (m.booked && at !== undefined) {
      if (inWeek(at)) weekBooked += m.booked;
      if (inMonth(at)) monthBooked += m.booked;
    }
  }
  const clients = [...visits.values()];
  return {
    today: rows
      .filter((b) => {
        const at = startOf(b);
        return at !== undefined && phoenixDayKey(at) === today && stateOf(b, outcomes) !== "cancelled";
      })
      .sort((a, b) => (startOf(a) ?? 0) - (startOf(b) ?? 0)),
    pending: rows.filter((b) => stateOf(b, outcomes) === "pending").sort((a, b) => (startOf(a) ?? Infinity) - (startOf(b) ?? Infinity)),
    completedCount,
    weekBooked,
    monthBooked,
    weekCollected,
    monthCollected,
    depositsCollected,
    balancesDue,
    unrecordedBalances,
    repeatRate: clients.length ? clients.filter((n) => n > 1).length / clients.length : 0,
  };
}

export interface Analytics {
  bookings: number;
  /** Booked value of confirmed or completed visits in the period. Not money received. */
  booked: number;
  /** Deposits recorded as received for visits in the period. */
  collected: number;
  /** Still owed on confirmed, not-completed visits in the period. */
  balanceDue: number;
  /** Balances on completed visits with no payment record. */
  unrecorded: number;
  /** Visits Faith marked completed in the period. */
  completed: number;
  /** Average booked value per confirmed or completed visit. */
  averageBooked: number;
  repeatRate: number;
  topServices: { name: string; count: number }[];
  topAddOns: { name: string; count: number }[];
  studio: number;
  mobile: number;
  newClients: number;
  repeatClients: number;
  /** Cancelled and no-show visits over all bookings in the period, 0 to 1. */
  lostRate: number;
  /** All 7 days of the week ranked by count. */
  busiestDays: { name: string; count: number }[];
  /** All observed start hours ranked by count. */
  busiestHours: { name: string; count: number }[];
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const WEEKDAYS_ORDERED = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

function ranked(counts: Map<string, number>, limit?: number): { name: string; count: number }[] {
  const sorted = [...counts.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  return limit === undefined ? sorted : sorted.slice(0, limit);
}

function hourName(hour: number): string {
  return `${hour % 12 === 0 ? 12 : hour % 12} ${hour < 12 ? "AM" : "PM"}`;
}

/** Performance over the last `days` days by appointment date (by request date when no time is set); all time when left out. */
export function analytics(all: Booking[], outcomes: Outcomes, now: number, days?: number): Analytics {
  const rows = all.filter((b) => !isBlock(b));
  const when = (b: Booking) => startOf(b) ?? Date.parse(b.created_at);
  const since = days === undefined ? -Infinity : now - days * 86_400_000;
  const period = rows.filter((b) => when(b) >= since);
  const firstSeen = new Map<string, number>();
  for (const b of rows) firstSeen.set(clientKey(b), Math.min(firstSeen.get(clientKey(b)) ?? Infinity, when(b)));

  const services = new Map<string, number>();
  const addOns = new Map<string, number>();
  const dayCounts = new Map<string, number>(WEEKDAYS_ORDERED.map((d) => [d, 0]));
  const hourCounts = new Map<string, number>();
  const clients = new Set<string>();
  const visitCounts = new Map<string, number>();
  let booked = 0;
  let collected = 0;
  let balanceDue = 0;
  let unrecorded = 0;
  let completed = 0;
  let earning = 0;
  let lost = 0;
  let mobile = 0;
  for (const b of period) {
    const state = stateOf(b, outcomes);
    const ck = clientKey(b);
    clients.add(ck);
    if (state === "cancelled" || state === "no_show") lost += 1;
    const m = moneyOf(b, state);
    collected += m.collected;
    balanceDue += m.outstanding;
    unrecorded += m.unrecorded;
    if (state === "completed") completed += 1;
    if (state !== "cancelled") visitCounts.set(ck, (visitCounts.get(ck) ?? 0) + 1);
    if (visitKind(b) === "mobile") mobile += 1;
    const parts = serviceParts(b.service_name);
    services.set(parts.service, (services.get(parts.service) ?? 0) + 1);
    for (const a of parts.addOns) addOns.set(a, (addOns.get(a) ?? 0) + 1);
    const at = startOf(b);
    if (at !== undefined && state !== "cancelled") {
      const day = WEEKDAYS[new Date(`${phoenixDayKey(at)}T00:00:00Z`).getUTCDay()];
      dayCounts.set(day, (dayCounts.get(day) ?? 0) + 1);
      const hour = hourName(Math.floor(phoenixMinutes(at) / 60));
      hourCounts.set(hour, (hourCounts.get(hour) ?? 0) + 1);
    }
    if (earns(state)) {
      booked += m.booked;
      earning += 1;
    }
  }
  const fresh = [...clients].filter((c) => (firstSeen.get(c) ?? 0) >= since).length;
  const repeatCount = [...visitCounts.values()].filter((v) => v > 1).length;
  return {
    bookings: period.length,
    booked,
    collected,
    balanceDue,
    unrecorded,
    completed,
    averageBooked: earning ? Math.round(booked / earning) : 0,
    repeatRate: visitCounts.size ? repeatCount / visitCounts.size : 0,
    topServices: ranked(services, 5),
    topAddOns: ranked(addOns, 5),
    studio: period.length - mobile,
    mobile,
    newClients: days === undefined ? clients.size : fresh,
    repeatClients: days === undefined ? repeatCount : clients.size - fresh,
    lostRate: period.length ? lost / period.length : 0,
    // Always return all 7 days of the week, sorted busiest first.
    busiestDays: WEEKDAYS_ORDERED.map((name) => ({ name, count: dayCounts.get(name) ?? 0 })).sort((a, b) => b.count - a.count || WEEKDAYS_ORDERED.indexOf(a.name) - WEEKDAYS_ORDERED.indexOf(b.name)),
    busiestHours: ranked(hourCounts),
  };
}

export interface ClientProfile {
  user_id: string;
  full_name: string;
  phone: string;
  preferred_service: string;
  email_updates_opt_in: boolean;
  sms_updates_opt_in: boolean;
}

export type ClientPrefsMap = Record<string, { emailUpdates?: boolean; smsUpdates?: boolean; updatedAt?: string } | undefined>;

export interface ClientRecord {
  /** Lower-cased email, or the account id for a profile with no booking yet. */
  key: string;
  name: string;
  email: string;
  phone: string;
  userId?: string;
  bookings: Booking[];
  /** Visits Faith marked completed. A confirmed booking whose date has passed is not a visit until it is completed. */
  visits: number;
  /** Booked value of confirmed or completed bookings (not money received). */
  booked: number;
  /** Deposits recorded as received. */
  collected: number;
  /** Still owed on confirmed, not-completed bookings. */
  outstanding: number;
  /** The latest completed visit. */
  lastVisit?: number;
  /** The next confirmed or pending appointment still ahead. */
  nextVisit?: number;
  preferredService: string;
  prefers: "studio" | "mobile";
  emailUpdates: boolean;
  smsUpdates: boolean;
}

/** One record per client: bookings grouped by email, joined to the client's profile and admin prefs overrides. */
export function roster(all: Booking[], profiles: ClientProfile[], outcomes: Outcomes, now: number, clientPrefs: ClientPrefsMap = {}): ClientRecord[] {
  const byKey = new Map<string, ClientRecord>();
  const profileById = new Map(profiles.map((p) => [p.user_id, p]));
  const claimed = new Set<string>();
  const newest = [...all].filter((b) => !isBlock(b)).sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  for (const b of newest) {
    const key = clientKey(b);
    let record = byKey.get(key);
    if (!record) {
      record = {
        key,
        name: b.client_name,
        email: b.client_email,
        phone: b.client_phone,
        bookings: [],
        visits: 0,
        booked: 0,
        collected: 0,
        outstanding: 0,
        preferredService: "",
        prefers: "studio",
        emailUpdates: Boolean(b.email_updates_opt_in),
        smsUpdates: Boolean(b.sms_updates_opt_in),
      };
      byKey.set(key, record);
    }
    record.bookings.push(b);
    if (!record.userId && b.user_id) record.userId = b.user_id;
    if (!record.name) record.name = b.client_name;
    if (!record.phone) record.phone = b.client_phone;
  }
  for (const record of byKey.values()) {
    const services = new Map<string, number>();
    let mobile = 0;
    for (const b of record.bookings) {
      const state = stateOf(b, outcomes);
      const at = startOf(b);
      if (state !== "cancelled") {
        const name = serviceParts(b.service_name).service;
        services.set(name, (services.get(name) ?? 0) + 1);
        if (visitKind(b) === "mobile") mobile += 1;
      }
      const m = moneyOf(b, state);
      record.booked += m.booked;
      record.collected += m.collected;
      record.outstanding += m.outstanding;
      if (state === "completed") {
        record.visits += 1;
        if (at !== undefined) record.lastVisit = Math.max(record.lastVisit ?? 0, at);
      }
      if ((state === "confirmed" || state === "pending") && at !== undefined && at > now) {
        record.nextVisit = Math.min(record.nextVisit ?? Infinity, at);
      }
    }
    record.prefers = mobile * 2 > record.bookings.length ? "mobile" : "studio";
    record.preferredService = ranked(services, 1)[0]?.name ?? "";
    const profile = record.userId ? profileById.get(record.userId) : undefined;
    if (profile) {
      claimed.add(profile.user_id);
      record.name = profile.full_name || record.name;
      record.phone = profile.phone || record.phone;
      record.emailUpdates = profile.email_updates_opt_in;
      record.smsUpdates = profile.sms_updates_opt_in;
    }
    const override = clientPrefs[record.key] ?? (record.userId ? clientPrefs[record.userId] : undefined);
    if (override) {
      if (typeof override.emailUpdates === "boolean") record.emailUpdates = override.emailUpdates;
      if (typeof override.smsUpdates === "boolean") record.smsUpdates = override.smsUpdates;
    }
  }
  for (const p of profiles) {
    if (claimed.has(p.user_id)) continue;
    const override = clientPrefs[p.user_id];
    byKey.set(p.user_id, {
      key: p.user_id,
      name: p.full_name,
      email: "",
      phone: p.phone,
      userId: p.user_id,
      bookings: [],
      visits: 0,
      booked: 0,
      collected: 0,
      outstanding: 0,
      preferredService: "",
      prefers: "studio",
      emailUpdates: typeof override?.emailUpdates === "boolean" ? override.emailUpdates : p.email_updates_opt_in,
      smsUpdates: typeof override?.smsUpdates === "boolean" ? override.smsUpdates : p.sms_updates_opt_in,
    });
  }
  return [...byKey.values()].sort((a, b) => (b.lastVisit ?? 0) - (a.lastVisit ?? 0) || a.name.localeCompare(b.name));
}

/**
 * A client's own bookings grouped honestly:
 * - upcoming: confirmed or pending visits still ahead.
 * - awaiting: visits whose time has passed but that Faith has not marked completed, cancelled or no-show yet. A past
 *   date is not proof the service happened, so these are never shown as past visits.
 * - past: visits with a final outcome (completed, cancelled, no-show).
 */
export function splitByTime(rows: Booking[], now: number, outcomes: Outcomes = {}): { upcoming: Booking[]; awaiting: Booking[]; past: Booking[] } {
  const ended = (b: Booking) => (startOf(b) ?? Infinity) + b.duration_minutes * 60_000 <= now;
  const final = (b: Booking) => {
    const s = stateOf(b, outcomes);
    return s === "completed" || s === "cancelled" || s === "no_show";
  };
  const upcoming = rows.filter((b) => !final(b) && !ended(b)).sort((a, b) => (startOf(a) ?? Infinity) - (startOf(b) ?? Infinity));
  const awaiting = rows.filter((b) => !final(b) && ended(b)).sort((a, b) => (startOf(b) ?? 0) - (startOf(a) ?? 0));
  const past = rows.filter(final).sort((a, b) => (startOf(b) ?? 0) - (startOf(a) ?? 0));
  return { upcoming, awaiting, past };
}

/** A tip or review is offered only for a visit Faith marked completed, never for one that is merely in the past. */
export function canTipOrReview(b: Booking, outcomes: Outcomes = {}): boolean {
  return stateOf(b, outcomes) === "completed";
}
