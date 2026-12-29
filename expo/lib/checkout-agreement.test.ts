import { expect, test } from "bun:test";

// Synthetic fixtures only: no network, no Supabase, no Stripe. Nothing here books, charges, sends or uploads.
// The booking form's payment routes (checkoutRoutes) must agree with the checkout server's own guard
// (evaluateCheckout), so the form never shows a payment the server refuses and never saves a request it would refuse.
import { evaluateCheckout } from "../../supabase/functions/_shared/checkout-guard";
import { SERVER_MENU } from "../../supabase/functions/_shared/server-menu";
import { bookingNote, serviceLine } from "./bookings";
import { type Service, services } from "./catalog";
import { checkoutRoutes, quote, type TravelTier } from "./pricing";

const GATE_OPEN = { approvePricing: true, connectStripe: true };
const DEPOSIT_SETTING: Record<string, string> = { retwist: "deposit_retwist", all3: "deposit_all3", reattach: "deposit_reattach", fullhead: "deposit_reattach", treatment: "deposit_retwist" };

function subsets<T>(items: T[]): T[][] {
  return items.reduce<T[][]>((all, item) => [...all, ...all.map((s) => [...s, item])], [[]]);
}

/** Faith's saved deposit for a service, applied the way the studio menu applies it. */
function withDeposit(saved: number | undefined): { menu: Service[]; settings: Record<string, string> } {
  const settings: Record<string, string> = {};
  if (saved !== undefined) for (const key of new Set(Object.values(DEPOSIT_SETTING))) settings[key] = String(saved);
  return { menu: services.map((s) => (saved !== undefined && DEPOSIT_SETTING[s.key] ? { ...s, deposit: saved } : s)), settings };
}

function serverVerdicts(input: { serviceKey: string; choiceKey?: string; addOnKeys: string[]; location: "studio" | "mobile"; tier?: TravelTier; saved?: number }) {
  const { menu, settings } = withDeposit(input.saved);
  const q = quote({ serviceKey: input.serviceKey, choiceKey: input.choiceKey, addOnKeys: input.addOnKeys, location: input.location, travelTier: input.tier, services: menu })!;
  const booking = {
    service_name: serviceLine(q.lines[0].label, q.addOns.map((a) => a.name)),
    deposit_amount: q.deposit,
    estimated_total: q.total,
    status: "pending_deposit",
    notes: bookingNote("", input.location === "mobile" ? { address: "1 Synthetic Test Rd, Mesa AZ", fee: input.tier ? 35 : undefined } : undefined, "synthetic"),
  };
  const verdict = (paymentChoice: "deposit" | "full") => evaluateCheckout({ booking, paymentChoice, gate: GATE_OPEN, menu: SERVER_MENU, settings });
  return { q, routes: checkoutRoutes(q), deposit: verdict("deposit"), full: verdict("full") };
}

test("Every service, option, add-on set, location and saved deposit: the form offers exactly the payments the server accepts", () => {
  let cases = 0;
  for (const saved of [undefined, 20, 49, 50, 60, 110]) {
    for (const s of services.filter((x) => x.key !== "mobile")) {
      for (const choiceKey of s.choices ? s.choices.map((c) => c.key) : [undefined]) {
        for (const picked of subsets(s.addOns.map((a) => a.key))) {
          for (const [location, tier] of [["studio", undefined], ["mobile", undefined], ["mobile", "under30"], ["mobile", "over30"]] as const) {
            const v = serverVerdicts({ serviceKey: s.key, choiceKey, addOnKeys: picked, location, tier, saved });
            const label = `${v.q.lines[0].label} + [${picked.join(",")}] ${location}${tier ? `/${tier}` : ""} deposit ${v.q.deposit}`;
            expect([label, v.routes.deposit]).toEqual([label, v.deposit.ok]);
            expect([label, v.routes.full]).toEqual([label, v.full.ok]);
            cases++;
          }
        }
      }
    }
  }
  expect(cases > 500).toBe(true);
});

test("Owner repro: 1–5 locs ($10–$50) and 6–10 locs ($48–$80) with a $50 deposit offer no payment and the server refuses before Stripe", () => {
  for (const choiceKey of ["1-5", "6-10"]) {
    for (const [location, tier] of [["studio", undefined], ["mobile", "over30"]] as const) {
      const v = serverVerdicts({ serviceKey: "reattach", choiceKey, addOnKeys: [], location, tier });
      expect(v.routes).toEqual({ deposit: false, full: false });
      expect(v.deposit.ok ? "ok" : v.deposit.reason).toBe("deposit_not_below_price");
      expect(v.full.ok ? "ok" : v.full.reason).toBe(location === "mobile" ? "mobile_travel_unverified" : "estimate_not_payable_in_full");
    }
  }
  // Travel never lowers the bar: a mobile 6–10 visit is at least $68 with travel, but the services alone start at $48.
  expect(serverVerdicts({ serviceKey: "reattach", choiceKey: "6-10", addOnKeys: [], location: "mobile", tier: "under30" }).q.serviceMin).toBe(48);
});

test("Legitimate deposits stay open: 11–20 locs, 1–5 with Preparation, 6–10 with Wash, Full-Head, Retwist; exact prices keep pay-in-full", () => {
  const open = (serviceKey: string, choiceKey: string | undefined, addOnKeys: string[]) => serverVerdicts({ serviceKey, choiceKey, addOnKeys, location: "studio" });
  for (const [k, c, a] of [["reattach", "11-20", []], ["reattach", "1-5", ["prep"]], ["reattach", "6-10", ["wash"]], ["fullhead", undefined, []], ["retwist", undefined, []]] as const) {
    const v = open(k, c, [...a]);
    expect([v.q.lines[0].label, v.routes.deposit, v.deposit.ok]).toEqual([v.q.lines[0].label, true, true]);
  }
  expect(open("retwist", undefined, []).routes).toEqual({ deposit: true, full: true });
  expect(open("all3", undefined, []).routes).toEqual({ deposit: true, full: true });
  // Variable quotes never offer pay-in-full (prior behavior kept).
  expect(open("reattach", "11-20", []).routes.full).toBe(false);
  expect(open("fullhead", undefined, []).routes.full).toBe(false);
  // Mobile visits never offer pay-in-full, even for a fixed price.
  expect(serverVerdicts({ serviceKey: "retwist", addOnKeys: [], location: "mobile", tier: "under30" }).routes).toEqual({ deposit: true, full: false });
});

test("A saved deposit at or above a fixed price closes the deposit route but never invents another deposit; pay-in-full stays the server's call", () => {
  const v = serverVerdicts({ serviceKey: "treatment", choiceKey: "hotoil", addOnKeys: [], location: "studio", saved: 30 });
  expect([v.q.deposit, v.routes.deposit, v.deposit.ok, v.routes.full, v.full.ok]).toEqual([30, false, false, true, true]);
});

test("An unpicked option offers no payment at all", () => {
  const q = quote({ serviceKey: "reattach", location: "studio" })!;
  expect(q.needsChoice).toBe(true);
  expect(checkoutRoutes(q)).toEqual({ deposit: false, full: false });
});

test("Server checkout guard rejects cancelled, completed, and no_show bookings even if legacy status is still pending_deposit", () => {
  const bookingId = "00000000-0000-0000-0000-000000000001";
  const baseBooking = {
    id: bookingId,
    service_name: "Retwist + Style",
    deposit_amount: 20,
    estimated_total: 70,
    status: "pending_deposit",
    notes: "",
  };

  for (const status of ["confirmed", "cancelled", "completed", "no_show"]) {
    const v = evaluateCheckout({
      booking: { ...baseBooking, status },
      paymentChoice: "deposit",
      gate: GATE_OPEN,
      menu: SERVER_MENU,
    });
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.reason).toBe("not_awaiting_payment");
  }

  for (const outcome of ["cancelled", "completed", "no_show"]) {
    const outcomesJson = JSON.stringify({ [bookingId]: { outcome, at: "2026-12-28T00:00:00Z" } });
    const v = evaluateCheckout({
      booking: baseBooking,
      paymentChoice: "deposit",
      gate: GATE_OPEN,
      menu: SERVER_MENU,
      outcomesJson,
    });
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.reason).toBe("not_awaiting_payment");

    const viaSettings = evaluateCheckout({
      booking: baseBooking,
      paymentChoice: "full",
      gate: GATE_OPEN,
      menu: SERVER_MENU,
      settings: { app_booking_outcomes_json: outcomesJson },
    });
    expect(viaSettings.ok).toBe(false);
    if (!viaSettings.ok) expect(viaSettings.reason).toBe("not_awaiting_payment");
  }

  // An outcome for a different booking does not block this pending_deposit booking.
  const otherOutcome = JSON.stringify({ "00000000-0000-0000-0000-000000000002": { outcome: "cancelled", at: "2026-12-28T00:00:00Z" } });
  const allowed = evaluateCheckout({
    booking: baseBooking,
    paymentChoice: "deposit",
    gate: GATE_OPEN,
    menu: SERVER_MENU,
    outcomesJson: otherOutcome,
  });
  expect(allowed).toEqual({ ok: true, choice: "deposit", amountDollars: 20 });
});
