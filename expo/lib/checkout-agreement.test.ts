import { expect, test } from "bun:test";

// Synthetic fixtures only: no network, no Supabase, no Stripe. Nothing here books, charges, sends or uploads.
// The booking form's payment routes (checkoutRoutes) must agree with the checkout server's own guard
// (evaluateCheckout), so the form never shows a payment the server refuses and never saves a request it would refuse.
import { evaluateCheckout } from "../../supabase/functions/_shared/checkout-guard";
import { deriveNotificationQuote } from "../../supabase/functions/_shared/notification-guard";
import { buildEffectiveServerMenu, SERVER_MENU } from "../../supabase/functions/_shared/server-menu";
import { bookingNote, serviceLine } from "./bookings";
import { type Service, services } from "./catalog";
import { checkoutRoutes, quote, type TravelTier } from "./pricing";
import { buildMenu, liveServices, parseSavedServices } from "./studio";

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
        for (const picked of subsets(s.addOns.map((a) => a.key)).filter((keys) =>
          keys.every((k) => {
            const addOn = s.addOns.find((a) => a.key === k);
            return !addOn?.replaces?.some((conflict) => keys.includes(conflict));
          }),
        )) {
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

function withServicesJson(settings: Record<string, string>, input: { serviceKey: string; choiceKey?: string; addOnKeys?: string[]; location?: "studio" | "mobile"; tier?: TravelTier }) {
  const clientServices = liveServices(buildMenu(parseSavedServices(settings.services_json), settings));
  const effectiveMenu = buildEffectiveServerMenu(SERVER_MENU, settings);
  const location = input.location ?? "studio";
  const q = quote({ serviceKey: input.serviceKey, choiceKey: input.choiceKey, addOnKeys: input.addOnKeys ?? [], location, travelTier: input.tier, services: clientServices })!;
  const booking = {
    service_name: serviceLine(q.lines[0].label, q.addOns.map((a) => a.name)),
    deposit_amount: q.deposit,
    estimated_total: q.total,
    status: "pending_deposit",
    notes: bookingNote("", location === "mobile" ? { address: "1 Synthetic Test Rd, Mesa AZ", fee: input.tier ? 35 : undefined } : undefined, "synthetic"),
  };
  return {
    q,
    booking,
    routes: checkoutRoutes(q),
    deposit: evaluateCheckout({ booking, paymentChoice: "deposit", gate: GATE_OPEN, menu: effectiveMenu, settings }),
    full: evaluateCheckout({ booking, paymentChoice: "full", gate: GATE_OPEN, menu: effectiveMenu, settings }),
    notification: deriveNotificationQuote({ serviceName: booking.service_name, notes: booking.notes, type: "booking_received", menu: effectiveMenu, settings }),
  };
}

test("services_json: edited deposits override stale legacy deposit_* keys for checkout and booking_received emails", () => {
  const settings = {
    deposit_retwist: "20",
    deposit_all3: "20",
    deposit_reattach: "50",
    services_json: JSON.stringify([
      { key: "retwist", deposit: 35 },
      { key: "treatment", deposit: 25 },
      { key: "reattach", deposit: 40 },
    ]),
  };

  const retwist = withServicesJson(settings, { serviceKey: "retwist", addOnKeys: ["wash"] });
  expect(retwist.routes).toEqual({ deposit: true, full: true });
  expect(retwist.deposit).toEqual({ ok: true, choice: "deposit", amountDollars: 35 });
  expect(retwist.full).toEqual({ ok: true, choice: "full", amountDollars: 85 });
  expect(retwist.notification).toEqual({
    knownService: true,
    depositDollars: 35,
    totalDollars: 85,
    amountLine: "Deposit: $35 toward $85 estimated total",
  });

  const treatment = withServicesJson(settings, { serviceKey: "treatment", choiceKey: "hotoil" });
  expect(treatment.routes).toEqual({ deposit: true, full: true });
  expect(treatment.deposit).toEqual({ ok: true, choice: "deposit", amountDollars: 25 });
  expect(treatment.notification.depositDollars).toBe(25);
  expect(treatment.notification.totalDollars).toBe(30);

  // Lowering reattach deposit to $40 opens 6–10 locs ($48 min) for deposit while keeping pay-in-full closed.
  const reattach = withServicesJson(settings, { serviceKey: "reattach", choiceKey: "6-10" });
  expect(reattach.routes).toEqual({ deposit: true, full: false });
  expect(reattach.deposit).toEqual({ ok: true, choice: "deposit", amountDollars: 40 });
  expect(reattach.full.ok ? "ok" : reattach.full.reason).toBe("estimate_not_payable_in_full");
  expect(reattach.notification.depositDollars).toBe(40);
  expect(reattach.notification.totalDollars).toBe(48);
});

test("services_json: edited flat prices update checkout totals and email quotes while keeping fullhead estimate-only", () => {
  const settings = {
    services_json: JSON.stringify([
      { key: "retwist", price: "$95", deposit: 30 },
      { key: "all3", price: "$110", deposit: 25 },
      { key: "fullhead", price: "$300", deposit: 75 },
    ]),
  };

  const retwist = withServicesJson(settings, { serviceKey: "retwist", addOnKeys: ["detox"] });
  expect(retwist.routes).toEqual({ deposit: true, full: true });
  expect(retwist.deposit).toEqual({ ok: true, choice: "deposit", amountDollars: 30 });
  expect(retwist.full).toEqual({ ok: true, choice: "full", amountDollars: 115 });
  expect(retwist.notification.amountLine).toBe("Deposit: $30 toward $115 estimated total");

  const all3 = withServicesJson(settings, { serviceKey: "all3" });
  expect(all3.routes).toEqual({ deposit: true, full: true });
  expect(all3.full).toEqual({ ok: true, choice: "full", amountDollars: 110 });
  expect(all3.notification.amountLine).toBe("Deposit: $25 toward $110 estimated total");

  // Full-Head Reattachment stays variable (from: true in catalog) even if edited to "$300", updating minPrice to 300.
  const fullhead = withServicesJson(settings, { serviceKey: "fullhead" });
  expect(fullhead.routes).toEqual({ deposit: true, full: false });
  expect(fullhead.deposit).toEqual({ ok: true, choice: "deposit", amountDollars: 75 });
  expect(fullhead.full.ok ? "ok" : fullhead.full.reason).toBe("estimate_not_payable_in_full");
  expect(fullhead.notification.amountLine).toBe("Estimated starting total: from $300 (Faith confirms final price and deposit)");
});

test("services_json: variable price text on a flat service switches it to deposit-only on both client and server", () => {
  for (const priceText of ["$80+", "From $80", "Starting at $80", "Ask"]) {
    const settings = {
      services_json: JSON.stringify([{ key: "retwist", price: priceText, deposit: 25 }]),
    };
    const v = withServicesJson(settings, { serviceKey: "retwist" });
    expect([priceText, v.routes]).toEqual([priceText, { deposit: true, full: false }]);
    expect([priceText, v.deposit]).toEqual([priceText, { ok: true, choice: "deposit", amountDollars: 25 }]);
    expect([priceText, v.full.ok ? "ok" : v.full.reason]).toEqual([priceText, "estimate_not_payable_in_full"]);
    const expectedMin = priceText === "Ask" ? 70 : 80;
    expect(v.notification).toEqual({
      knownService: true,
      depositDollars: 25,
      totalDollars: expectedMin,
      amountLine: `Estimated starting total: from $${expectedMin} (Faith confirms final price and deposit)`,
    });
  }
});

test("services_json: renamed flat and choice-based services pass checkout and render matching email quotes", () => {
  const settings = {
    services_json: JSON.stringify([
      { key: "retwist", name: "Signature Retwist", price: "$75", deposit: 25 },
      { key: "treatment", name: "Scalp Care", deposit: 20 },
      { key: "reattach", name: "Loc Repairs", deposit: 45 },
    ]),
  };

  const retwist = withServicesJson(settings, { serviceKey: "retwist", addOnKeys: ["wash"] });
  expect(retwist.booking.service_name).toBe("Signature Retwist with Wash");
  expect(retwist.deposit).toEqual({ ok: true, choice: "deposit", amountDollars: 25 });
  expect(retwist.full).toEqual({ ok: true, choice: "full", amountDollars: 90 });
  expect(retwist.notification.amountLine).toBe("Deposit: $25 toward $90 estimated total");

  const treatment = withServicesJson(settings, { serviceKey: "treatment", choiceKey: "massage" });
  expect(treatment.booking.service_name).toBe("Scalp Care · Facial / scalp massage");
  expect(treatment.deposit).toEqual({ ok: true, choice: "deposit", amountDollars: 20 });
  expect(treatment.full).toEqual({ ok: true, choice: "full", amountDollars: 55 });
  expect(treatment.notification.amountLine).toBe("Deposit: $20 toward $55 estimated total");

  const reattach = withServicesJson(settings, { serviceKey: "reattach", choiceKey: "11-20", addOnKeys: ["washstyle"] });
  expect(reattach.booking.service_name).toBe("Loc Repairs · 11–20 locs with Wash + Style");
  expect(reattach.deposit).toEqual({ ok: true, choice: "deposit", amountDollars: 45 });
  expect(reattach.full.ok ? "ok" : reattach.full.reason).toBe("estimate_not_payable_in_full");
  expect(reattach.notification.amountLine).toBe("Estimated starting total: from $135 (Faith confirms final price and deposit)");
});

test("services_json: inactive services are excluded from checkout and notification quotes", () => {
  const settings = {
    services_json: JSON.stringify([
      { key: "all3", active: false },
      { key: "treatment", active: false },
      { key: "custom-off1", name: "Hidden Special", price: "$90", deposit: 20, active: false },
    ]),
  };
  const effectiveMenu = buildEffectiveServerMenu(SERVER_MENU, settings);
  expect(effectiveMenu.some((s) => s.key === "all3")).toBe(false);
  expect(effectiveMenu.some((s) => s.key.startsWith("treatment:"))).toBe(false);
  expect(effectiveMenu.some((s) => s.key === "custom-off1")).toBe(false);

  for (const name of ["All 3 (Best Value)", "Treatments · Hot oil", "Hidden Special"]) {
    const verdict = evaluateCheckout({
      booking: { service_name: name, deposit_amount: 20, estimated_total: 85, status: "pending_deposit", notes: "" },
      paymentChoice: "deposit",
      gate: GATE_OPEN,
      menu: effectiveMenu,
      settings,
    });
    expect(verdict.ok ? "ok" : verdict.reason).toBe("unknown_service");
    const notif = deriveNotificationQuote({ serviceName: name, notes: "", type: "booking_received", menu: effectiveMenu, settings });
    expect(notif.knownService).toBe(false);
  }
});

test("services_json: active custom-* services agree between client, checkout, and booking_received emails", () => {
  const settings = {
    services_json: JSON.stringify([
      { key: "custom-fix1", name: "Loc Detox Spa", price: "$120", duration: "2 hr", deposit: 30, active: true },
      { key: "custom-var1", name: "Loc Color", price: "$140+", duration: "3 hr", deposit: 35, active: true },
      { key: "custom-bad!!", name: "Ignored Key", price: "$50", deposit: 10, active: true },
    ]),
  };

  const fixed = withServicesJson(settings, { serviceKey: "custom-fix1" });
  expect(fixed.routes).toEqual({ deposit: true, full: true });
  expect(fixed.deposit).toEqual({ ok: true, choice: "deposit", amountDollars: 30 });
  expect(fixed.full).toEqual({ ok: true, choice: "full", amountDollars: 120 });
  expect(fixed.notification).toEqual({
    knownService: true,
    depositDollars: 30,
    totalDollars: 120,
    amountLine: "Deposit: $30 toward $120 estimated total",
  });

  const variable = withServicesJson(settings, { serviceKey: "custom-var1" });
  expect(variable.routes).toEqual({ deposit: true, full: false });
  expect(variable.deposit).toEqual({ ok: true, choice: "deposit", amountDollars: 35 });
  expect(variable.full.ok ? "ok" : variable.full.reason).toBe("estimate_not_payable_in_full");
  expect(variable.notification).toEqual({
    knownService: true,
    depositDollars: 35,
    totalDollars: 140,
    amountLine: "Estimated starting total: from $140 (Faith confirms final price and deposit)",
  });

  const effectiveMenu = buildEffectiveServerMenu(SERVER_MENU, settings);
  expect(effectiveMenu.some((s) => s.key === "custom-bad!!")).toBe(false);
});

test("services_json: malformed or missing JSON falls back cleanly to SERVER_MENU plus legacy deposit_* keys", () => {
  for (const raw of [undefined, "", "{not valid json", '{"key":"retwist"}']) {
    const settings: Record<string, string> = { deposit_retwist: "28", deposit_reattach: "55" };
    if (raw !== undefined) settings.services_json = raw;

    const effectiveMenu = buildEffectiveServerMenu(SERVER_MENU, settings);
    expect(effectiveMenu.length).toBe(SERVER_MENU.length);

    const v = withServicesJson(settings, { serviceKey: "retwist" });
    expect(v.routes).toEqual({ deposit: true, full: true });
    expect(v.deposit).toEqual({ ok: true, choice: "deposit", amountDollars: 28 });
    expect(v.full).toEqual({ ok: true, choice: "full", amountDollars: 70 });
    expect(v.notification.amountLine).toBe("Deposit: $28 toward $70 estimated total");
  }

  // Omitting deposit inside a valid services_json entry still falls back to legacy deposit_* key.
  const partialSettings = {
    deposit_retwist: "26",
    services_json: JSON.stringify([{ key: "retwist", name: "Classic Retwist", price: "$80" }]),
  };
  const partial = withServicesJson(partialSettings, { serviceKey: "retwist" });
  expect(partial.deposit).toEqual({ ok: true, choice: "deposit", amountDollars: 26 });
  expect(partial.full).toEqual({ ok: true, choice: "full", amountDollars: 80 });
  expect(partial.notification.amountLine).toBe("Deposit: $26 toward $80 estimated total");
});

test("services_json: decimal prices with add-ons pass both full and deposit checkout without IEEE-754 float drift", () => {
  const cases = [
    { price: "$1.12", deposit: 10, addOnKeys: ["wash"], expectedTotal: 16.12 },
    { price: "$19.99", deposit: 15, addOnKeys: ["wash"], expectedTotal: 34.99 },
    { price: "$29.99", deposit: 15, addOnKeys: ["wash"], expectedTotal: 44.99 },
    { price: "$39.99", deposit: 20, addOnKeys: ["wash"], expectedTotal: 54.99 },
    { price: "$49.99", deposit: 20, addOnKeys: ["wash"], expectedTotal: 64.99 },
    { price: "$49.99", deposit: 20.5, addOnKeys: ["wash", "detox", "attachment"], expectedTotal: 94.99 },
  ];

  for (const c of cases) {
    const settings = {
      services_json: JSON.stringify([{ key: "retwist", price: c.price, deposit: c.deposit }]),
    };
    const v = withServicesJson(settings, { serviceKey: "retwist", addOnKeys: c.addOnKeys });
    expect([c.price, v.routes]).toEqual([c.price, { deposit: true, full: true }]);
    expect([c.price, v.full]).toEqual([c.price, { ok: true, choice: "full", amountDollars: c.expectedTotal }]);
    expect([c.price, v.deposit]).toEqual([c.price, { ok: true, choice: "deposit", amountDollars: c.deposit }]);
  }
});

test("services_json: 1-cent differences and non-finite claims still fail checkout validation", () => {
  const settings = {
    services_json: JSON.stringify([{ key: "retwist", price: "$49.99", deposit: 20.25 }]),
  };
  const effectiveMenu = buildEffectiveServerMenu(SERVER_MENU, settings);
  const validBooking = {
    service_name: "Retwist + Style with Wash",
    deposit_amount: 20.25,
    estimated_total: 64.99,
    status: "pending_deposit",
    notes: "",
  };

  // Sanity check: exact cent-matched claim passes both full and deposit.
  expect(evaluateCheckout({ booking: validBooking, paymentChoice: "full", gate: GATE_OPEN, menu: effectiveMenu, settings })).toEqual({
    ok: true,
    choice: "full",
    amountDollars: 64.99,
  });
  expect(evaluateCheckout({ booking: validBooking, paymentChoice: "deposit", gate: GATE_OPEN, menu: effectiveMenu, settings })).toEqual({
    ok: true,
    choice: "deposit",
    amountDollars: 20.25,
  });

  // 1-cent total difference (under or over) fails both full and deposit checkout.
  for (const tamperedTotal of [64.98, 65.0, "64.98", "65.00", NaN, Infinity, "not-a-number", undefined]) {
    for (const paymentChoice of ["full", "deposit"] as const) {
      const verdict = evaluateCheckout({
        booking: { ...validBooking, estimated_total: tamperedTotal as number | string | null },
        paymentChoice,
        gate: GATE_OPEN,
        menu: effectiveMenu,
        settings,
      });
      expect(verdict.ok).toBe(false);
      if (!verdict.ok) expect(verdict.reason).toBe("claimed_total_mismatch");
    }
  }

  // 1-cent deposit difference (under or over) and non-finite deposits fail deposit checkout.
  for (const tamperedDeposit of [20.24, 20.26, "20.24", "20.26", NaN, Infinity, "bad", undefined]) {
    const verdict = evaluateCheckout({
      booking: { ...validBooking, deposit_amount: tamperedDeposit as number | string | null },
      paymentChoice: "deposit",
      gate: GATE_OPEN,
      menu: effectiveMenu,
      settings,
    });
    expect(verdict.ok).toBe(false);
    if (!verdict.ok) expect(verdict.reason).toBe("deposit_mismatch");
  }
});
