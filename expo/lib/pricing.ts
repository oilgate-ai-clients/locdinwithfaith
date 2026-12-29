import { findService, type AddOn, type Choice, type Service } from "./catalog";

export type Location = "studio" | "mobile";
export type TravelTier = "under30" | "over30";

export const TRAVEL_THRESHOLD_SECONDS = 1800;

/**
 * The exact drive time in seconds decides the tier, before any rounding for display: under 1800 seconds from
 * Central Phoenix is the lower fee, 1800 seconds or more the higher one.
 */
export function tierForSeconds(driveSeconds: number): TravelTier {
  return driveSeconds < TRAVEL_THRESHOLD_SECONDS ? "under30" : "over30";
}

export function travelFee(tier: TravelTier, fees: { travelUnder: number; travelOver: number } = { travelUnder: 20, travelOver: 35 }): number {
  return tier === "under30" ? fees.travelUnder : fees.travelOver;
}

/** Keeps only the add-ons this service offers, and drops any that a later pick replaces. */
export function toggleAddOn(service: Service, picked: string[], key: string): string[] {
  const addOn = service.addOns.find((a) => a.key === key);
  if (!addOn) return picked;
  if (picked.includes(key)) return picked.filter((k) => k !== key);
  return [...picked.filter((k) => !addOn.replaces?.includes(k)), key];
}

export interface QuoteInput {
  serviceKey: string | undefined;
  choiceKey?: string;
  addOnKeys?: string[];
  location: Location;
  travelTier?: TravelTier;
  /** The live menu and travel fees; the published ones when left out. */
  services?: Service[];
  fees?: { travelUnder: number; travelOver: number };
}

export interface QuoteLine {
  label: string;
  /** The lowest this line can be. */
  amount: number;
  /** The highest it can be, when it is a known range; undefined when it is open-ended ("starting at"). */
  max?: number;
  /** This line is an estimate Faith confirms (loc count, consultation, client-estimated drive). */
  estimate: boolean;
}

export interface Quote {
  service: Service;
  choice?: Choice;
  addOns: AddOn[];
  lines: QuoteLine[];
  /** Mobile visit picked but the drive tier is not known yet. */
  travelPending: boolean;
  /** The lowest the visit can come to (the sum of every line's lowest amount). */
  total: number;
  /** The highest it can come to, or undefined when any line is open-ended. Equal to total for an exact quote. */
  totalMax: number | undefined;
  /** The total is a starting estimate; Faith sets the final price. */
  from: boolean;
  /**
   * Every line is a fixed, published price and nothing is waiting on Faith: no loc count, consultation, open price,
   * unpicked option or client-estimated travel. Only an exact quote may ever show a settled balance or a full payment.
   */
  exact: boolean;
  minutes: number;
  deposit: number;
  /** Exact total less the deposit credited toward it; undefined whenever the quote is not exact. */
  balance: number | undefined;
  /**
   * The lowest the services themselves can cost: the base service and its add-ons, without any travel fee. This is
   * the same minimum the checkout server compares the deposit with (supabase/functions/_shared/checkout-guard.ts).
   */
  serviceMin: number;
  /**
   * The deposit is as much as, or more than, the lowest the services can cost, so "deposit then balance" cannot be
   * stated and the checkout server refuses the deposit. Travel never lowers this bar: the server does not count it.
   */
  depositCoversEstimate: boolean;
  /** The service needs one of its options picked before it can be priced. */
  needsChoice: boolean;
}

/** A menu price that is a range or open-ended rather than one figure: "$30+", "From $250", "Starting at", "$8–$10/loc". */
export function priceTextIsVariable(text: string): boolean {
  return /\+|from|starting|per\b|\/|–|-|varies|by\b|count|quote|consult/i.test(text) || !/\$\s*\d/.test(text);
}

/**
 * Whether a service's price is genuinely variable, judged from its own data (flags, options and menu text), never
 * from its name. A service priced by its options is judged by the option picked.
 */
export function serviceIsVariable(service: Service, choice?: Choice): boolean {
  if (service.from) return true;
  if (service.choices) return choice ? choice.from || Boolean(choice.perUnit) : true;
  return priceTextIsVariable(service.price);
}

function roundCents(amount: number): number {
  if (!Number.isFinite(amount)) return amount;
  const cents = Math.round(amount * 100);
  return cents === 0 ? 0 : cents / 100;
}

function baseLine(service: Service, choice: Choice | undefined): QuoteLine {
  const label = choice ? `${service.name} · ${choice.name}` : service.name;
  if (choice?.perUnit) {
    const { rate, minCount, maxCount } = choice.perUnit;
    return {
      label,
      amount: roundCents(service.basePrice + rate * minCount),
      max: roundCents(service.basePrice + rate * maxCount),
      estimate: true,
    };
  }
  const amount = roundCents(service.basePrice + (choice?.price ?? 0));
  const variable = serviceIsVariable(service, choice);
  return { label, amount, max: variable ? undefined : amount, estimate: variable };
}

export function quote(input: QuoteInput): Quote | undefined {
  const service = findService(input.serviceKey, input.services);
  if (!service) return undefined;
  const choice = service.choices?.find((c) => c.key === input.choiceKey);
  const addOns = service.addOns.filter((a) => input.addOnKeys?.includes(a.key));
  const lines: QuoteLine[] = [baseLine(service, choice)];
  for (const addOn of addOns) lines.push({ label: addOn.name, amount: roundCents(addOn.price), max: roundCents(addOn.price), estimate: false });
  const mobile = input.location === "mobile";
  // The travel fee is added once, whatever the service. The tier comes only from a computed drive estimate for the
  // chosen date (never from an unverified manual pick); without one the line shows both tiers until Faith confirms.
  if (mobile) {
    const fees = input.fees ?? { travelUnder: 20, travelOver: 35 };
    if (input.travelTier) {
      const fee = roundCents(travelFee(input.travelTier, fees));
      lines.push({ label: "Mobile visit travel (estimate)", amount: fee, max: fee, estimate: true });
    } else {
      const lo = roundCents(Math.min(fees.travelUnder, fees.travelOver));
      const hi = roundCents(Math.max(fees.travelUnder, fees.travelOver));
      lines.push({ label: "Mobile visit travel (Faith confirms)", amount: lo, max: hi, estimate: true });
    }
  }
  const total = roundCents(lines.reduce((sum, line) => sum + line.amount, 0));
  const totalMax = lines.every((l) => l.max !== undefined) ? roundCents(lines.reduce((sum, l) => sum + (l.max as number), 0)) : undefined;
  const minutes = service.baseMinutes + (choice?.minutes ?? 0) + addOns.reduce((sum, a) => sum + a.minutes, 0);
  const needsChoice = Boolean(service.choices) && !choice;
  const travelPending = mobile && !input.travelTier;
  const exact = !needsChoice && !travelPending && !mobile && lines.every((l) => !l.estimate) && totalMax === total;
  const serviceMin = roundCents(lines[0].amount + addOns.reduce((sum, a) => sum + a.price, 0));
  const deposit = roundCents(service.deposit);
  return {
    service,
    choice,
    addOns,
    lines,
    travelPending,
    total,
    totalMax,
    from: !exact,
    exact,
    minutes,
    deposit,
    balance: exact ? roundCents(Math.max(0, total - deposit)) : undefined,
    serviceMin,
    depositCoversEstimate: deposit >= serviceMin,
    needsChoice,
  };
}

export interface CheckoutRoutes {
  /** A deposit can go to online checkout: it is a real amount and less than the lowest the services can cost. */
  deposit: boolean;
  /** Paying in full can go to online checkout: only an exact, fixed-price studio visit. */
  full: boolean;
}

/**
 * Which payment routes the booking form may offer and send. It mirrors the checkout server's own rule
 * (evaluateCheckout in supabase/functions/_shared/checkout-guard.ts), so the form never shows a payment the server
 * would refuse, and never saves a request whose checkout is refused. It never proposes a different deposit.
 */
export function checkoutRoutes(q: Pick<Quote, "needsChoice" | "exact" | "total" | "deposit" | "depositCoversEstimate">): CheckoutRoutes {
  if (q.needsChoice) return { deposit: false, full: false };
  const validDeposit = Number.isFinite(q.deposit) && q.deposit >= 1 && q.deposit <= 5000;
  return {
    deposit: validDeposit && !q.depositCoversEstimate,
    full: q.exact && q.total >= 1 && q.total <= 5000,
  };
}

/** Keeps the chosen payment route aligned with what the server accepts (auto-switches to full when deposit is closed). */
export function reconcilePaymentChoice(current: "deposit" | "full", routes: CheckoutRoutes): "deposit" | "full" {
  if (!routes.deposit && routes.full) return "full";
  if (current === "full" && !routes.full) return "deposit";
  return current;
}

/** Explains why online deposit checkout is unavailable, distinguishing legacy under-$1 deposits from price coverage. */
export function depositNoticeFor(
  q: Pick<Quote, "needsChoice" | "deposit" | "serviceMin"> | undefined,
  routes: CheckoutRoutes,
): string | undefined {
  if (!q || q.needsChoice || routes.deposit) return undefined;
  if (!Number.isFinite(q.deposit) || q.deposit < 1) {
    return routes.full
      ? "A deposit can't be paid online for this choice because the deposit is under $1. You can still pay in full."
      : "Online booking isn't open for this choice yet because the deposit is under $1, so Faith confirms your price and deposit with you first.";
  }
  if (q.deposit > 5000) {
    return routes.full
      ? `A deposit can't be paid online for this choice because the ${money(q.deposit)} deposit is over $5,000. You can still pay in full.`
      : `Online booking isn't open for this choice yet because the ${money(q.deposit)} deposit is over $5,000, so Faith confirms your price and deposit with you first.`;
  }
  return routes.full
    ? `A deposit can't be paid online for this choice: the ${money(q.deposit)} deposit isn't less than the ${money(q.serviceMin)} price.`
    : `Online booking isn't open for this choice yet. The ${money(q.deposit)} deposit isn't less than the lowest price (${money(q.serviceMin)}), so Faith confirms your price and deposit with you first.`;
}

export function money(amount: number): string {
  if (!Number.isFinite(amount)) return `$${amount}`;
  const cents = Math.round(amount * 100);
  const sign = cents < 0 ? "-" : "";
  const absCents = Math.abs(cents);
  const dollars = absCents / 100;
  return absCents % 100 === 0 ? `${sign}$${dollars}` : `${sign}$${dollars.toFixed(2)}`;
}

/** Formats USD with thousands separators, keeping whole dollars clean and showing two digits when cents are non-zero. */
export function formatUsd(amount: number): string {
  if (!Number.isFinite(amount)) return "$0";
  const cents = Math.round(amount * 100);
  const sign = cents < 0 ? "-" : "";
  const absCents = Math.abs(cents);
  const dollars = absCents / 100;
  return `${sign}$${dollars.toLocaleString("en-US", absCents % 100 === 0 ? undefined : { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** "$70", "$10–$50", or "From $250": how a line or a total reads, never implying a range is exact. */
export function rangeLabel(min: number, max: number | undefined): string {
  if (max === undefined) return `From ${money(min)}`;
  return max === min ? money(min) : `${money(min)}–${money(max)}`;
}

export function lineLabel(line: QuoteLine): string {
  return rangeLabel(line.amount, line.max);
}

export function totalLabel(q: Pick<Quote, "total" | "totalMax" | "exact">): string {
  return q.exact ? money(q.total) : `${rangeLabel(q.total, q.totalMax)} (estimate)`;
}

/**
 * What an add-on row tells the customer about time, derived from the same minutes the calendar reserves, so the label
 * can never say "No extra time" while the booking grows by 15 minutes. Any non-time remark in the saved detail
 * ("if locs are unprepared") is kept after it.
 */
export function addOnDetail(addOn: Pick<AddOn, "minutes" | "detail">): string {
  const time = addOn.minutes > 0 ? `+${durationLabel(addOn.minutes)}` : "No extra time";
  const remark = (addOn.detail ?? "")
    .replace(/^\s*(?:no extra time|\+\s*\d+\s*(?:hr|hrs|hour|hours|min|mins|minutes)(?:\s*\d+\s*min)?)\s*,?\s*/i, "")
    .trim();
  return remark ? `${time}, ${remark}` : time;
}

/**
 * When Wash and Style are both picked one by one and the menu also lists a "Wash + Style" pair at a lower price, this
 * names the pair and the difference so the customer can switch deliberately. It never switches for them.
 */
export function bundleSuggestion(service: Service, picked: string[]): { key: string; name: string; price: number; separate: number; saves: number } | undefined {
  for (const bundle of service.addOns) {
    const parts = bundle.replaces ?? [];
    if (parts.length < 2 || picked.includes(bundle.key)) continue;
    if (!parts.every((k) => picked.includes(k))) continue;
    const separate = parts.reduce((sum, k) => sum + (service.addOns.find((a) => a.key === k)?.price ?? 0), 0);
    if (bundle.price < separate) return { key: bundle.key, name: bundle.name, price: bundle.price, separate, saves: separate - bundle.price };
  }
  return undefined;
}

export function durationLabel(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (!h) return `${m} min`;
  return m ? `${h} hr ${m} min` : `${h} hr`;
}
