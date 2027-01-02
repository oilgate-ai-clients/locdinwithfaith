// Server-side authority for Loc'd In with Faith online checkout. Pure: no network, no Deno or Node APIs, so the
// edge function and the app's unit tests run the very same rules.
//
// A booking row is written by the visitor's browser, so its estimated_total and deposit_amount are client claims.
// Nothing here ever charges those claims. The server re-derives what may be charged from its own menu snapshot and
// the studio's saved deposits, and refuses whenever the amount is not exact and approved:
//   1. Launch gate: no checkout at all until Faith's "approve prices & deposits" and "connect Stripe payout" launch
//      decisions are both recorded as done. Until then: no Stripe session, no payment intent, no charge.
//   2. Only a booking still awaiting payment (pending_deposit) can be charged.
//   3. Full payment only for an exact, fixed-price studio visit whose claimed total matches the server's own total.
//      Anything priced by loc count, consultation, "from"/"starting at", an unknown or renamed service, or a mobile
//      visit (client-estimated travel) is never "paid in full".
//   4. A deposit only when the claimed deposit equals the server deposit for that service and the deposit is less
//      than the lowest possible price, so "deposit now, balance later" is true. Otherwise Faith confirms by hand.

export interface ServerAddOn {
  name: string;
  price: number;
  /** Add-on names that cannot be combined with this add-on (matches expo/lib/catalog.ts). */
  replaces?: string[];
}

export interface ServerService {
  key: string;
  /** The name exactly as the booking's service line starts, e.g. "Retwist + Style" or "Loc Reattachments · 1–5 locs". */
  name: string;
  /** The fixed price, or undefined when the price is an estimate (loc count, "from", consultation). */
  exactPrice: number | undefined;
  /** The lowest the base service can cost. */
  minPrice: number;
  /** The published deposit, used when the studio has not saved its own. */
  deposit: number;
  /** Which saved deposit setting overrides the published deposit, e.g. "deposit_reattach". */
  depositSetting?: string;
  addOns: ServerAddOn[];
}

export interface CheckoutBooking {
  id?: string;
  service_name: string;
  deposit_amount: number | string | null;
  estimated_total: number | string | null;
  status: string;
  notes: string | null;
  paid_at?: string | null;
  amount_paid?: number | string | null;
}

export interface LaunchGate {
  approvePricing: boolean;
  connectStripe: boolean;
}

export type CheckoutVerdict =
  | { ok: true; choice: "deposit" | "full"; amountDollars: number }
  | { ok: false; reason: CheckoutRefusal; message: string };

export type CheckoutRefusal =
  | "launch_gate_incomplete"
  | "already_paid"
  | "not_awaiting_payment"
  | "unknown_service"
  | "estimate_not_payable_in_full"
  | "mobile_travel_unverified"
  | "claimed_total_mismatch"
  | "deposit_mismatch"
  | "deposit_not_below_price"
  | "invalid_amount";

const CONFIRM = "Faith confirms your final price and deposit before anything is charged. Your request is saved and no card was charged.";

/** The launch gate as saved in app_decisions_json. Missing, unreadable or partial means incomplete. */
export function launchGateFrom(raw: string | null | undefined): LaunchGate {
  try {
    const saved = JSON.parse(raw ?? "") as { handoff?: Record<string, { done?: unknown } | undefined> };
    return {
      approvePricing: saved?.handoff?.approvePricing?.done === true,
      connectStripe: saved?.handoff?.connectStripe?.done === true,
    };
  } catch {
    return { approvePricing: false, connectStripe: false };
  }
}

function dollars(value: number | string | null | undefined): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : NaN;
}

function roundCents(amount: number): number {
  if (!Number.isFinite(amount)) return amount;
  const cents = Math.round(amount * 100);
  return cents === 0 ? 0 : cents / 100;
}

function toCents(amount: number): number {
  if (!Number.isFinite(amount)) return NaN;
  const cents = Math.round(amount * 100);
  return cents === 0 ? 0 : cents;
}

/** Anchored structured mobile metadata line written by bookingNote(), plus legacy trailing-line fallback. */
const ANCHORED_MOBILE_RE = /(?:^|\n)\[Mobile address:\s*([^\n\]]+)\]\s*$/i;
const LEGACY_MOBILE_RE = /(?:^|\n)(Mobile address:\s*[^\n]+\.\s*(?:About \d+ min drive \(estimate\)|Drive estimate|Travel fee\b|\+\$\d+)[^\n]*)\s*$/i;

export function isMobileBookingNote(notes: string | null | undefined): boolean {
  const text = notes ?? "";
  return ANCHORED_MOBILE_RE.test(text) || LEGACY_MOBILE_RE.test(text);
}

/** "Retwist + Style with Wash, Detox" is the line "Retwist + Style" and the add-ons Wash and Detox. */
export function splitServiceLine(line: string): { base: string; addOns: string[] } {
  const [base, extras] = line.split(/\s+with\s+/i);
  return { base: (base ?? "").trim(), addOns: extras ? extras.split(",").map((a) => a.trim()).filter(Boolean) : [] };
}

const CLOSED_OUTCOMES = new Set(["cancelled", "completed", "no_show"]);

/** Reads app_booking_outcomes_json and returns any closed outcome recorded for bookingId. */
export function closedOutcomeFrom(
  raw: string | null | undefined,
  bookingId: string | null | undefined,
): "cancelled" | "completed" | "no_show" | undefined {
  if (!raw || !bookingId) return undefined;
  try {
    const saved = JSON.parse(raw) as Record<string, { outcome?: unknown } | undefined>;
    const outcome = saved?.[bookingId]?.outcome;
    if (typeof outcome === "string" && CLOSED_OUTCOMES.has(outcome)) {
      return outcome as "cancelled" | "completed" | "no_show";
    }
  } catch {
    // Malformed outcomes JSON falls back to booking.status.
  }
  return undefined;
}

/**
 * Resolve add-on names against a service's catalog, rejecting unknown, duplicate, or mutually exclusive add-ons.
 * Returns null if any add-on is unknown, repeated, or conflicts via `replaces`.
 */
export function resolveServerAddOns(service: ServerService, addOnNames: string[]): ServerAddOn[] | null {
  const picked: ServerAddOn[] = [];
  const seen = new Set<string>();
  for (const name of addOnNames) {
    if (seen.has(name)) return null;
    const addOn = service.addOns.find((a) => a.name === name);
    if (!addOn) return null;
    seen.add(name);
    picked.push(addOn);
  }
  for (const addOn of picked) {
    if (addOn.replaces?.some((conflict) => seen.has(conflict))) {
      return null;
    }
  }
  return picked;
}

export function evaluateCheckout(input: {
  booking: CheckoutBooking;
  paymentChoice: unknown;
  gate: LaunchGate;
  menu: ServerService[];
  /** The studio's saved site settings that may override deposits (deposit_retwist, …). */
  settings?: Record<string, string>;
  /** Raw app_booking_outcomes_json from site_settings (falls back to settings.app_booking_outcomes_json). */
  outcomesJson?: string | null;
}): CheckoutVerdict {
  const { booking, gate, menu } = input;
  const refuse = (reason: CheckoutRefusal, message = CONFIRM): CheckoutVerdict => ({ ok: false, reason, message });

  if (!gate.approvePricing || !gate.connectStripe) {
    return refuse("launch_gate_incomplete", "Online card checkout is not open yet. Your request is saved with Faith, and no card was charged.");
  }
  if (booking.paid_at || dollars(booking.amount_paid ?? 0) > 0) {
    return refuse("already_paid", "This booking has already been paid.");
  }
  const closedOutcome = closedOutcomeFrom(input.outcomesJson ?? input.settings?.app_booking_outcomes_json, booking.id);
  if (booking.status !== "pending_deposit" || closedOutcome) {
    return refuse("not_awaiting_payment", "This booking is not awaiting payment.");
  }

  const { base, addOns } = splitServiceLine(booking.service_name ?? "");
  const service = menu.find((s) => s.name === base);
  if (!service) return refuse("unknown_service");
  const pickedAddOns = resolveServerAddOns(service, addOns);
  if (!pickedAddOns) return refuse("unknown_service");

  const addOnTotal = roundCents(pickedAddOns.reduce((sum, a) => sum + a.price, 0));
  const minTotal = roundCents(service.minPrice + addOnTotal);
  const exactTotal = service.exactPrice === undefined ? undefined : roundCents(service.exactPrice + addOnTotal);
  const mobile = isMobileBookingNote(booking.notes);
  const savedDeposit = service.depositSetting ? Number(input.settings?.[service.depositSetting]) : NaN;
  const serverDeposit = roundCents(Number.isFinite(savedDeposit) && savedDeposit > 0 ? savedDeposit : service.deposit);

  if (input.paymentChoice === "full") {
    if (mobile) return refuse("mobile_travel_unverified");
    if (exactTotal === undefined) return refuse("estimate_not_payable_in_full");
    if (toCents(dollars(booking.estimated_total)) !== toCents(exactTotal)) return refuse("claimed_total_mismatch");
    if (exactTotal < 1 || exactTotal > 5000) return refuse("invalid_amount");
    return { ok: true, choice: "full", amountDollars: exactTotal };
  }

  if (input.paymentChoice !== "deposit") return refuse("invalid_amount");
  if (toCents(dollars(booking.deposit_amount)) !== toCents(serverDeposit)) return refuse("deposit_mismatch");
  if (toCents(serverDeposit) >= toCents(minTotal)) return refuse("deposit_not_below_price");
  if (exactTotal !== undefined && !mobile && toCents(dollars(booking.estimated_total)) !== toCents(exactTotal)) {
    return refuse("claimed_total_mismatch");
  }
  if (serverDeposit < 1 || serverDeposit > 5000) return refuse("invalid_amount");
  return { ok: true, choice: "deposit", amountDollars: serverDeposit };
}

/** Deterministic Stripe Idempotency-Key for a booking checkout attempt so retries reuse the same Checkout Session. */
export function buildCheckoutIdempotencyKey(input: {
  bookingId: string;
  paymentChoice: "deposit" | "full";
  amountCents: number;
  saveCard: boolean;
}): string {
  const id = input.bookingId.trim().toLowerCase();
  const mode = input.saveCard ? "save" : "nosave";
  return `booking-checkout:${id}:${input.paymentChoice}:${input.amountCents}:${mode}`;
}
