// Pure server-side guards for booking notifications. Zero network calls, zero Deno/Node APIs,
// so Deno Edge Functions and `bun:test` suites run the exact same rules.

import { splitServiceLine, type ServerService } from "./checkout-guard.ts";

export interface ServerQuoteSummary {
  knownService: boolean;
  depositDollars: number | null;
  totalDollars: number | null;
  amountLine: string;
}

/** Normalize strictly to US/Canada NANP E.164 (+1NXXNXXXXXX). Return null for international or invalid numbers. */
export function normalizeNanpPhone(raw: string | null | undefined): string | null {
  const digits = String(raw ?? "").replace(/\D/g, "");
  const ten = digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits.length === 10 ? digits : null;
  if (!ten) return null;
  if (!/^[2-9]\d{2}[2-9]\d{6}$/.test(ten)) return null;
  return `+1${ten}`;
}

/** Derive display pricing from SERVER_MENU and studio settings, never from client-written booking amounts. */
export function deriveNotificationQuote(input: {
  serviceName: string;
  notes?: string | null;
  type: string;
  menu: ServerService[];
  settings?: Record<string, string>;
}): ServerQuoteSummary {
  const isPaidInFull = input.type === "paid_in_full";
  const { base, addOns } = splitServiceLine(input.serviceName ?? "");
  const service = input.menu.find((s) => s.name === base);
  if (!service) {
    return {
      knownService: false,
      depositDollars: null,
      totalDollars: null,
      amountLine: isPaidInFull ? "Paid in full" : "Final price and deposit will be confirmed by Faith.",
    };
  }

  let addOnTotal = 0;
  for (const name of addOns) {
    const match = service.addOns.find((a) => a.name === name);
    if (!match) {
      return {
        knownService: false,
        depositDollars: null,
        totalDollars: null,
        amountLine: isPaidInFull ? "Paid in full" : "Final price and deposit will be confirmed by Faith.",
      };
    }
    addOnTotal += match.price;
  }

  const savedDeposit = service.depositSetting ? Number(input.settings?.[service.depositSetting]) : NaN;
  const depositDollars = Number.isFinite(savedDeposit) && savedDeposit > 0 ? savedDeposit : service.deposit;
  const mobile = /mobile address:/i.test(input.notes ?? "");
  const exactTotal = service.exactPrice === undefined || mobile ? null : service.exactPrice + addOnTotal;
  const minTotal = service.minPrice + addOnTotal;

  if (isPaidInFull) {
    if (exactTotal !== null) {
      return { knownService: true, depositDollars, totalDollars: exactTotal, amountLine: `Total: $${exactTotal} (paid in full)` };
    }
    return { knownService: true, depositDollars, totalDollars: null, amountLine: "Paid in full" };
  }
  if (exactTotal !== null) {
    return {
      knownService: true,
      depositDollars,
      totalDollars: exactTotal,
      amountLine: `Deposit: $${depositDollars} toward $${exactTotal} estimated total`,
    };
  }
  return {
    knownService: true,
    depositDollars,
    totalDollars: minTotal,
    amountLine: `Estimated starting total: from $${minTotal} (Faith confirms final price and deposit)`,
  };
}

/** Format display pricing from saved booking amounts for studio/admin-triggered notifications. */
export function deriveSavedBookingQuote(input: {
  depositAmount?: number | null;
  estimatedTotal?: number | null;
  type: string;
}): ServerQuoteSummary {
  const rawDeposit = input.depositAmount === null || input.depositAmount === undefined ? NaN : Number(input.depositAmount);
  const rawTotal = input.estimatedTotal === null || input.estimatedTotal === undefined ? NaN : Number(input.estimatedTotal);
  const depositDollars = Number.isFinite(rawDeposit) && rawDeposit >= 0 ? rawDeposit : 0;
  const hasPositiveTotal = Number.isFinite(rawTotal) && rawTotal > 0;

  if (input.type === "paid_in_full") {
    if (hasPositiveTotal) {
      return {
        knownService: true,
        depositDollars,
        totalDollars: rawTotal,
        amountLine: `Total: $${rawTotal} (paid in full)`,
      };
    }
    return {
      knownService: true,
      depositDollars,
      totalDollars: null,
      amountLine: "Paid in full",
    };
  }

  const totalDollars = Number.isFinite(rawTotal) && rawTotal >= 0 ? rawTotal : 0;
  return {
    knownService: true,
    depositDollars,
    totalDollars,
    amountLine: `Deposit: $${depositDollars} toward $${totalDollars} estimated total`,
  };
}

