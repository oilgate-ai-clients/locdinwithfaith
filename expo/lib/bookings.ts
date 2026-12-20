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

export function visitKind(b: Pick<Booking, "notes">): "studio" | "mobile" {
  return /mobile address:/i.test(b.notes) ? "mobile" : "studio";
}

export function mobileAddress(b: Pick<Booking, "notes">): string | undefined {
  return /mobile address:\s*(.+?)(?:\.\s|$)/im.exec(b.notes)?.[1]?.trim();
}

/** The travel fee quoted on a mobile visit, read from the note the booking carries. */
export function travelFeeOf(b: Pick<Booking, "notes">): number | undefined {
  if (visitKind(b) !== "mobile") return undefined;
  const m = /\+\$(\d+)/.exec(b.notes.slice(b.notes.toLowerCase().indexOf("mobile address:")));
  return m ? Number(m[1]) : undefined;
}

/** The client's own note, without the mobile-visit line. */
export function clientNote(b: Pick<Booking, "notes">): string {
  return b.notes
    .replace(/mobile address:.*$/ims, "")
    .replace(/\[Payment preference:[^\]]*\]/gi, "")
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
  mobile?: { address: string; fee: number; driveMinutes?: number },
  paymentTag?: string,
): string {
  const parts = [
    paymentTag ? `[Payment preference: ${paymentTag}]` : "",
    mobile
      ? `Mobile address: ${mobile.address.trim()}. ${mobile.driveMinutes !== undefined ? `About ${mobile.driveMinutes} min drive` : "Client-estimated drive tier"} · +$${mobile.fee}; Faith will verify.`
      : "",
  ].filter(Boolean);
  const suffix = parts.join("\n");
  const room = 500 - (suffix ? suffix.length + 1 : 0);
  return [note.trim().slice(0, Math.max(0, room)), suffix].filter(Boolean).join("\n").slice(0, 500);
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

/** What is still owed on a visit: the total less a collected deposit. A completed or cancelled visit is settled. */
export function balanceOf(b: Booking, state: State): number {
  if (state === "completed" || state === "cancelled") return 0;
  return Math.max(0, totalOf(b) - depositOf(b));
}

function clientKey(b: Pick<Booking, "client_email">): string {
  return b.client_email.trim().toLowerCase();
}

/** Money counts for visits that are confirmed or completed. */
function earns(state: State): boolean {
  return state === "confirmed" || state === "completed";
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
  completedCount: number;
  weekRevenue: number;
  monthRevenue: number;
  depositsCollected: number;
  balancesDue: number;
  /** Share of clients with more than one visit, 0 to 1. */
  repeatRate: number;
}

export function overview(all: Booking[], outcomes: Outcomes, now: number): Overview {
  const rows = all.filter((b) => !isBlock(b));
  const today = phoenixDayKey(now);
  const week = weekStart(now);
  const month = monthStart(now);
  const nextMonth = phoenixInstant(phoenixDayKey(month + 32 * 86_400_000).slice(0, 7) + "-01", 0);
  let weekRevenue = 0;
  let monthRevenue = 0;
  let depositsCollected = 0;
  let balancesDue = 0;
  let completedCount = 0;
  const visits = new Map<string, number>();
  for (const b of rows) {
    const state = stateOf(b, outcomes);
    const at = startOf(b);
    if (state === "completed") completedCount += 1;
    if (state !== "cancelled") {
      depositsCollected += depositOf(b);
      visits.set(clientKey(b), (visits.get(clientKey(b)) ?? 0) + 1);
    }
    if (state === "confirmed") balancesDue += balanceOf(b, state);
    if (earns(state) && at !== undefined) {
      if (at >= week && at < week + 7 * 86_400_000) weekRevenue += totalOf(b);
      if (at >= month && at < nextMonth) monthRevenue += totalOf(b);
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
    weekRevenue,
    monthRevenue,
    depositsCollected,
    balancesDue,
    repeatRate: clients.length ? clients.filter((n) => n > 1).length / clients.length : 0,
  };
}

export interface Analytics {
  bookings: number;
  gross: number;
  deposits: number;
  balanceDue: number;
  averageTicket: number;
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
  let gross = 0;
  let deposits = 0;
  let balanceDue = 0;
  let earning = 0;
  let lost = 0;
  let mobile = 0;
  for (const b of period) {
    const state = stateOf(b, outcomes);
    const ck = clientKey(b);
    clients.add(ck);
    if (state === "cancelled" || state === "no_show") lost += 1;
    if (state !== "cancelled") {
      deposits += depositOf(b);
      visitCounts.set(ck, (visitCounts.get(ck) ?? 0) + 1);
    }
    if (state === "confirmed") balanceDue += balanceOf(b, state);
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
      gross += totalOf(b);
      earning += 1;
    }
  }
  const fresh = [...clients].filter((c) => (firstSeen.get(c) ?? 0) >= since).length;
  const repeatCount = [...visitCounts.values()].filter((v) => v > 1).length;
  return {
    bookings: period.length,
    gross,
    deposits,
    balanceDue,
    averageTicket: earning ? Math.round(gross / earning) : 0,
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
  /** Visits that were confirmed or completed and have already happened. */
  visits: number;
  spent: number;
  lastVisit?: number;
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
        spent: 0,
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
      if (earns(state) && at !== undefined && at <= now) {
        record.visits += 1;
        record.spent += totalOf(b);
        record.lastVisit = Math.max(record.lastVisit ?? 0, at);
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
      spent: 0,
      preferredService: "",
      prefers: "studio",
      emailUpdates: typeof override?.emailUpdates === "boolean" ? override.emailUpdates : p.email_updates_opt_in,
      smsUpdates: typeof override?.smsUpdates === "boolean" ? override.smsUpdates : p.sms_updates_opt_in,
    });
  }
  return [...byKey.values()].sort((a, b) => (b.lastVisit ?? 0) - (a.lastVisit ?? 0) || a.name.localeCompare(b.name));
}

/** A client's own bookings split into what is still ahead and what is behind them. */
export function splitByTime(rows: Booking[], now: number): { upcoming: Booking[]; past: Booking[] } {
  const upcoming = rows.filter((b) => (startOf(b) ?? Infinity) + b.duration_minutes * 60_000 > now).sort((a, b) => (startOf(a) ?? Infinity) - (startOf(b) ?? Infinity));
  const past = rows.filter((b) => !upcoming.includes(b)).sort((a, b) => (startOf(b) ?? 0) - (startOf(a) ?? 0));
  return { upcoming, past };
}
