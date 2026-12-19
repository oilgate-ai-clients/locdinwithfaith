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

export interface Quote {
  service: Service;
  choice?: Choice;
  addOns: AddOn[];
  lines: { label: string; amount: number }[];
  /** Mobile visit picked but the drive tier is not known yet. */
  travelPending: boolean;
  total: number;
  /** The total is a starting estimate; Faith sets the final price. */
  from: boolean;
  minutes: number;
  deposit: number;
  /** Total less the deposit, which is credited toward it. */
  balance: number;
  /** The service needs one of its options picked before it can be priced. */
  needsChoice: boolean;
}

export function quote(input: QuoteInput): Quote | undefined {
  const service = findService(input.serviceKey, input.services);
  if (!service) return undefined;
  const choice = service.choices?.find((c) => c.key === input.choiceKey);
  const addOns = service.addOns.filter((a) => input.addOnKeys?.includes(a.key));
  const lines = [{ label: choice ? `${service.name} · ${choice.name}` : service.name, amount: service.basePrice + (choice?.price ?? 0) }];
  for (const addOn of addOns) lines.push({ label: addOn.name, amount: addOn.price });
  const mobile = input.location === "mobile";
  // The travel fee is added once, whatever the service.
  if (mobile && input.travelTier) lines.push({ label: "Mobile visit travel", amount: travelFee(input.travelTier, input.fees) });
  const total = lines.reduce((sum, line) => sum + line.amount, 0);
  const minutes = service.baseMinutes + (choice?.minutes ?? 0) + addOns.reduce((sum, a) => sum + a.minutes, 0);
  return {
    service,
    choice,
    addOns,
    lines,
    travelPending: mobile && !input.travelTier,
    total,
    from: service.from || Boolean(choice?.from),
    minutes,
    deposit: service.deposit,
    balance: Math.max(0, total - service.deposit),
    needsChoice: Boolean(service.choices) && !choice,
  };
}

export function money(amount: number): string {
  return `$${amount}`;
}

export function durationLabel(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (!h) return `${m} min`;
  return m ? `${h} hr ${m} min` : `${h} hr`;
}
