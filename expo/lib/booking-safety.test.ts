import { expect, test } from "bun:test";

// Synthetic fixtures only: no network, no Supabase, no Stripe. Nothing here books, charges, sends or uploads.
import { completedVisit } from "../../supabase/functions/_shared/visit-status";
import { evaluateCheckout, launchGateFrom } from "../../supabase/functions/_shared/checkout-guard";
import { SERVER_MENU } from "../../supabase/functions/_shared/server-menu";
import { phoenixInstant, slotsForDay, slotStep } from "./availability";
import { analytics, type Booking, bookingNote, canTipOrReview, overview, roster, splitByTime, travelFeeOf } from "./bookings";
import { services } from "./catalog";
import { addOnDetail, bundleSuggestion, lineLabel, quote, toggleAddOn, totalLabel } from "./pricing";
import { estimateKey, replyStillCurrent, tierFromEstimate, travelPlan } from "./travel";

// ---------- Quote safety ----------

test("Reattachments 1–5 locs is a $10–$50 estimate: no $0 balance, no pay-in-full, deposit flagged as covering it", () => {
  const q = quote({ serviceKey: "reattach", choiceKey: "1-5", location: "studio" })!;
  expect([q.total, q.totalMax, q.exact, q.balance, q.deposit, q.depositCoversEstimate]).toEqual([10, 50, false, undefined, 50, true]);
  expect(lineLabel(q.lines[0])).toBe("$10–$50");
  expect(totalLabel(q)).toBe("$10–$50 (estimate)");
});

test("Reattachments 5 and 10 locs: 6–10 tier is $48–$80, never a $48 exact price under a $50 deposit", () => {
  const q = quote({ serviceKey: "reattach", choiceKey: "6-10", location: "studio" })!;
  expect([q.total, q.totalMax, q.exact, q.balance, q.depositCoversEstimate]).toEqual([48, 80, false, undefined, true]);
});

test("Reattachments 11–20 with Wash and Style is open-ended ('From'), never exact", () => {
  const q = quote({ serviceKey: "reattach", choiceKey: "11-20", addOnKeys: ["wash", "style"], location: "studio" })!;
  expect([q.total, q.totalMax, q.exact, q.balance]).toEqual([140, undefined, false, undefined]);
  expect(totalLabel(q)).toBe("From $140 (estimate)");
});

test("Guest Full-Head Reattachment 'From $250' is never exact: no pay-in-full, nothing claims 'nothing owed'", () => {
  const q = quote({ serviceKey: "fullhead", location: "studio" })!;
  expect([q.total, q.totalMax, q.exact, q.balance]).toEqual([250, undefined, false, undefined]);
});

test("The variable-price guard reads data, not names: a renamed fixed service stays exact, a renamed 'from' one does not", () => {
  const renamed = services.map((s) => (s.key === "fullhead" ? { ...s, name: "Something New" } : s.key === "retwist" ? { ...s, name: "Full-Head Fixed" } : s));
  expect(quote({ serviceKey: "fullhead", location: "studio", services: renamed })!.exact).toBe(false);
  expect(quote({ serviceKey: "retwist", location: "studio", services: renamed })!.exact).toBe(true);
});

test("Fixed prices stay exact (regression): Retwist + Style $70, All 3 $85, Hot oil $30", () => {
  const r = quote({ serviceKey: "retwist", location: "studio" })!;
  expect([r.total, r.exact, r.balance]).toEqual([70, true, 50]);
  const a = quote({ serviceKey: "all3", location: "studio" })!;
  expect([a.total, a.exact, a.balance]).toEqual([85, true, 65]);
  const t = quote({ serviceKey: "treatment", choiceKey: "hotoil", location: "studio" })!;
  expect([t.total, t.exact]).toEqual([30, true]);
});

test("Mobile: no computed tier shows both travel tiers as a range; a tier is never exact or payable in full", () => {
  const q = quote({ serviceKey: "all3", location: "mobile" })!;
  expect([q.total, q.totalMax, q.exact, q.travelPending]).toEqual([105, 120, false, true]);
  const t = quote({ serviceKey: "all3", location: "mobile", travelTier: "over30" })!;
  expect([t.total, t.exact, t.balance]).toEqual([120, false, undefined]);
});

// ---------- Server checkout guard (pure; same code the edge function runs) ----------

const GATE_OPEN = { approvePricing: true, connectStripe: true };
const row = (over: Partial<{ service_name: string; deposit_amount: number; estimated_total: number; status: string; notes: string }>) => ({
  service_name: "Retwist + Style",
  deposit_amount: 20,
  estimated_total: 70,
  status: "pending_deposit",
  notes: "",
  ...over,
});

test("Launch gate: missing, unreadable or partial decisions mean no checkout at all (no payment intent)", () => {
  expect(launchGateFrom(undefined)).toEqual({ approvePricing: false, connectStripe: false });
  expect(launchGateFrom("not json")).toEqual({ approvePricing: false, connectStripe: false });
  const partial = launchGateFrom(JSON.stringify({ handoff: { approvePricing: { done: true } } }));
  const v = evaluateCheckout({ booking: row({}), paymentChoice: "deposit", gate: partial, menu: SERVER_MENU });
  expect(v.ok).toBe(false);
  if (!v.ok) expect(v.reason).toBe("launch_gate_incomplete");
});

test("Server refuses a deposit that is not below the lowest price (1–5 and 6–10 locs with a $50 deposit)", () => {
  for (const name of ["Loc Reattachments · 1–5 locs", "Loc Reattachments · 6–10 locs"]) {
    const v = evaluateCheckout({ booking: row({ service_name: name, deposit_amount: 50, estimated_total: 10 }), paymentChoice: "deposit", gate: GATE_OPEN, menu: SERVER_MENU });
    expect(v.ok ? "ok" : v.reason).toBe("deposit_not_below_price");
  }
});

test("Server never takes estimates or mobile visits in full, and refuses forged totals and deposits", () => {
  const full = (b: ReturnType<typeof row>) => evaluateCheckout({ booking: b, paymentChoice: "full", gate: GATE_OPEN, menu: SERVER_MENU });
  const reason = (v: ReturnType<typeof full>) => (v.ok ? "ok" : v.reason);
  expect(reason(full(row({ service_name: "Full-Head Reattachment", estimated_total: 250, deposit_amount: 50 })))).toBe("estimate_not_payable_in_full");
  expect(reason(full(row({ notes: "Mobile address: 1 Synthetic St. Drive estimate · +$20; Faith will verify." })))).toBe("mobile_travel_unverified");
  expect(reason(full(row({ estimated_total: 1 })))).toBe("claimed_total_mismatch");
  expect(reason(full(row({ service_name: "Retwist + Style with Wash", estimated_total: 85 })))).toBe("ok");
  const forgedDeposit = evaluateCheckout({ booking: row({ deposit_amount: 1 }), paymentChoice: "deposit", gate: GATE_OPEN, menu: SERVER_MENU });
  expect(reason(forgedDeposit)).toBe("deposit_mismatch");
  const unknown = evaluateCheckout({ booking: row({ service_name: "Made Up Service" }), paymentChoice: "deposit", gate: GATE_OPEN, menu: SERVER_MENU });
  expect(reason(unknown)).toBe("unknown_service");
  const ok = evaluateCheckout({ booking: row({}), paymentChoice: "deposit", gate: GATE_OPEN, menu: SERVER_MENU });
  expect(ok).toEqual({ ok: true, choice: "deposit", amountDollars: 20 });
});

test("Server menu snapshot matches the app catalog (prices, deposits, add-ons, exactness)", () => {
  for (const s of services.filter((x) => x.key !== "mobile")) {
    const lines = s.choices ? s.choices.map((c) => ({ name: `${s.name} · ${c.name}`, q: quote({ serviceKey: s.key, choiceKey: c.key, location: "studio" })! })) : [{ name: s.name, q: quote({ serviceKey: s.key, location: "studio" })! }];
    for (const { name, q } of lines) {
      const server = SERVER_MENU.find((m) => m.name === name);
      expect(Boolean(server)).toBe(true);
      expect([server!.minPrice, server!.exactPrice ?? null, server!.deposit]).toEqual([q.total, q.exact ? q.total : null, s.deposit]);
      expect(server!.addOns).toEqual(
        s.addOns.map((a) => ({
          name: a.name,
          price: a.price,
          ...(a.replaces
            ? { replaces: a.replaces.map((rk) => s.addOns.find((x) => x.key === rk)!.name) }
            : {}),
        })),
      );
    }
  }
});

// ---------- Add-on time labels and duration ----------

test("Add-on time labels come from the minutes the calendar reserves (Attachment +15, genuine zero stays zero)", () => {
  const retwist = services.find((s) => s.key === "retwist")!;
  const reattach = services.find((s) => s.key === "reattach")!;
  const by = (s: typeof retwist, k: string) => s.addOns.find((a) => a.key === k)!;
  expect(addOnDetail(by(retwist, "attachment"))).toBe("+15 min");
  expect(addOnDetail(by(retwist, "wash"))).toBe("+15 min");
  expect(addOnDetail(by(retwist, "detox"))).toBe("+30 min");
  expect(addOnDetail(by(reattach, "wash"))).toBe("No extra time");
  expect(addOnDetail(by(reattach, "prep"))).toBe("+2 hr, if locs are unprepared");
  expect(addOnDetail({ minutes: 15, detail: "No extra time" })).toBe("+15 min");
  expect(quote({ serviceKey: "retwist", addOnKeys: ["wash", "detox"], location: "studio" })!.minutes).toBe(165);
  expect(quote({ serviceKey: "retwist", addOnKeys: ["wash", "detox", "attachment"], location: "studio" })!.minutes).toBe(180);
});

test("Start-time cadence: 165 min keeps 30-minute starts, 180 min uses the coded hourly rule; closing boundary and busy time respected", () => {
  expect([slotStep(165), slotStep(179), slotStep(180)]).toEqual([30, 30, 60]);
  const day = "2027-01-04"; // a Monday: 8:00 AM–11:30 PM (480–1410)
  const now = phoenixInstant("2027-01-01", 0);
  const s165 = slotsForDay(day, 165, now);
  const s180 = slotsForDay(day, 180, now);
  expect([s165[0], s165[1], s165[s165.length - 1]]).toEqual([480, 510, 1410 - 165 - ((1410 - 165 - 480) % 30)]);
  expect(s165.every((m) => m + 165 <= 1410)).toBe(true);
  expect([s180[0], s180[1], s180[s180.length - 1]]).toEqual([480, 540, 1200]);
  expect(s180.every((m) => m + 180 <= 1410)).toBe(true);
  const busy = [{ start: phoenixInstant(day, 600), end: phoenixInstant(day, 660) }];
  const withBusy = slotsForDay(day, 165, now, busy);
  expect(withBusy.some((m) => m < 660 && m + 165 > 600)).toBe(false);
});

// ---------- Wash + Style bundle ----------

test("Wash then Style, or Style then Wash, suggests the $35 pair without switching; switching clears both; no stacking", () => {
  const reattach = services.find((s) => s.key === "reattach")!;
  const a = toggleAddOn(reattach, toggleAddOn(reattach, [], "wash"), "style");
  const b = toggleAddOn(reattach, toggleAddOn(reattach, [], "style"), "wash");
  expect([a.sort(), b.sort()]).toEqual([["style", "wash"], ["style", "wash"]]);
  expect(bundleSuggestion(reattach, a)).toEqual({ key: "washstyle", name: "Wash + Style", price: 35, separate: 40, saves: 5 });
  const switched = toggleAddOn(reattach, a, "washstyle");
  expect(switched).toEqual(["washstyle"]);
  expect(bundleSuggestion(reattach, switched)).toBeUndefined();
  const back = toggleAddOn(reattach, switched, "wash");
  expect(back).toEqual(["wash"]);
  const q = quote({ serviceKey: "reattach", choiceKey: "11-20", addOnKeys: switched, location: "studio" })!;
  expect([q.total, q.lines.length, q.exact]).toEqual([135, 2, false]);
});

// ---------- Travel: date-specific origin, privacy, stale results ----------

const schedule = {
  studioAddress: "17 West Vernon Avenue, Phoenix, AZ 85003",
  homeAddress: "SYNTHETIC-PRIVATE-HOME-ORIGIN",
  dayLocations: { 0: "studio", 1: "studio", 2: "studio", 3: "home", 4: "studio", 5: "studio", 6: "studio" } as Record<number, "studio" | "home">,
  dateLocations: { "2027-01-04": "home" } as Record<string, "studio" | "home">,
};
const PUBLIC = "17 West Vernon Avenue, Phoenix, AZ 85003";

test("Travel needs a valid date, and a Home Studio date (weekday preset or date override) is withheld", () => {
  expect(travelPlan(schedule, undefined, PUBLIC).status).toBe("needs_date");
  expect(travelPlan(schedule, "2027-13-45", PUBLIC).status).toBe("needs_date");
  expect(travelPlan(schedule, "not-a-date", PUBLIC).status).toBe("needs_date");
  expect(travelPlan(schedule, "2027-01-06", PUBLIC).status).toBe("withheld"); // Wednesday preset: home
  expect(travelPlan(schedule, "2027-01-04", PUBLIC).status).toBe("withheld"); // Monday override: home
  expect(travelPlan(schedule, "2027-01-05", PUBLIC)).toEqual({ status: "estimate_from", origin: "studio", query: PUBLIC });
});

test("The private home origin never appears in any travel plan, key or booking note", () => {
  const out = JSON.stringify([
    ["2027-01-04", "2027-01-05", "2027-01-06", undefined].map((d) => travelPlan(schedule, d, PUBLIC)),
    estimateKey("2027-01-06", travelPlan(schedule, "2027-01-06", PUBLIC), "1 Synthetic Rd"),
    bookingNote("", { address: "1 Synthetic Rd", withheld: true }),
  ]);
  expect(out.includes("SYNTHETIC-PRIVATE-HOME-ORIGIN")).toBe(false);
});

test("Travel tier comes only from a finished estimate for the current date and address; stale replies are dropped", () => {
  const plan = travelPlan(schedule, "2027-01-05", PUBLIC);
  const k1 = estimateKey("2027-01-05", plan, "Synthetic Gateway Airport");
  const k2 = estimateKey("2027-01-07", travelPlan(schedule, "2027-01-07", PUBLIC), "Synthetic Gateway Airport");
  const done = { status: "done" as const, key: k1, seconds: 46 * 60 };
  expect(tierFromEstimate(done, k1)).toBe("over30");
  expect(tierFromEstimate(done, k2)).toBeUndefined(); // date changed: estimate no longer applies
  expect(tierFromEstimate({ status: "failed", key: k1 }, k1)).toBeUndefined();
  expect(replyStillCurrent(k1, 1, 2, k1)).toBe(false); // a newer request superseded it
  expect(replyStillCurrent(k1, 2, 2, k2)).toBe(false); // the date changed while it was in flight
  expect(replyStillCurrent(k1, 2, 2, k1)).toBe(true);
  // A 46-minute drive prices at the over-30 tier; nothing lets a customer select a cheaper tier by hand.
  const q = quote({ serviceKey: "all3", location: "mobile", travelTier: tierFromEstimate(done, k1) })!;
  expect([q.total, q.lines[1].amount]).toEqual([120, 35]);
});

test("Booking notes record the travel fee only when estimated; withheld or unknown travel says Faith confirms", () => {
  expect(travelFeeOf({ notes: bookingNote("", { address: "1 Synthetic Rd", fee: 35, driveMinutes: 46 }) })).toBe(35);
  expect(travelFeeOf({ notes: bookingNote("", { address: "1 Synthetic Rd", withheld: true }) })).toBeUndefined();
  expect(bookingNote("", { address: "1 Synthetic Rd" })).toContain("Faith confirms travel");
});

// ---------- Metrics: booked vs received vs owed vs completed ----------

const NOW = Date.parse("2026-12-22T03:00:00Z");
function booking(over: Partial<Booking>): Booking {
  return {
    id: "b1",
    client_name: "Synthetic Client",
    client_email: "synthetic@example.test",
    client_phone: "0000000000",
    service_name: "All 3 (Best Value)",
    appointment_time: "2026-12-20T17:00:00Z",
    appointment_label: "",
    deposit_amount: 20,
    status: "confirmed",
    notes: "",
    created_at: "2026-12-18T17:00:00Z",
    user_id: null,
    duration_minutes: 135,
    estimated_total: 85,
    confirmed_at: "2026-12-21T17:00:00Z",
    proof_path: null,
    client_change_request: "",
    ...over,
  };
}

test("Client: confirmed (not completed) $85 booking with $20 deposit = $85 booked, $20 received, $65 owed, 0 visits, no last visit", () => {
  const [c] = roster([booking({})], [], {}, NOW);
  expect([c.booked, c.collected, c.outstanding, c.visits, c.lastVisit ?? null]).toEqual([85, 20, 65, 0, null]);
});

test("Overview and Analytics: 2 bookings, $390 booked, $70 received, $320 owed, 0 completed; never called revenue", () => {
  const rows = [
    booking({ id: "a", estimated_total: 85, deposit_amount: 20, appointment_time: "2026-12-23T17:00:00Z" }),
    booking({ id: "b", estimated_total: 305, deposit_amount: 50, service_name: "Full-Head Reattachment", appointment_time: "2026-12-24T17:00:00Z" }),
  ];
  const o = overview(rows, {}, NOW);
  expect([o.weekBooked, o.depositsCollected, o.weekCollected, o.balancesDue, o.completedCount]).toEqual([390, 70, 70, 320, 0]);
  const a = analytics(rows, {}, NOW);
  expect([a.booked, a.collected, a.balanceDue, a.completed]).toEqual([390, 70, 320, 0]);
  expect(Object.keys(o).some((k) => /revenue/i.test(k))).toBe(false);
});

test("Completed visit counts once, sets last visit; its unpaid-in-app balance is 'unrecorded', not collected or owed", () => {
  const done = booking({ id: "c", status: "completed" });
  const [c] = roster([done], [], {}, NOW);
  expect([c.visits, c.lastVisit, c.collected, c.outstanding]).toEqual([1, Date.parse("2026-12-20T17:00:00Z"), 20, 0]);
  expect(overview([done], {}, NOW).unrecordedBalances).toBe(65);
});

test("Unknown payment evidence: no confirmation date means received with no date bucket; pending requests are not booked", () => {
  const noDate = booking({ id: "d", confirmed_at: null });
  const o = overview([noDate], {}, NOW);
  expect([o.depositsCollected, o.weekCollected, o.monthCollected]).toEqual([20, 0, 0]);
  const pending = booking({ id: "e", status: "pending_deposit", confirmed_at: null });
  const p = overview([pending], {}, NOW);
  expect([p.depositsCollected, p.balancesDue, p.weekBooked, p.pending.length]).toEqual([0, 0, 0, 1]);
});

// ---------- My Locs grouping and tip/review eligibility ----------

test("My Locs: a past confirmed visit is 'awaiting completion', not past; tip & review only after completion", () => {
  const rows = [
    booking({ id: "past-confirmed", appointment_time: "2026-12-20T17:00:00Z", status: "confirmed" }),
    booking({ id: "completed", appointment_time: "2026-12-19T17:00:00Z", status: "completed" }),
    booking({ id: "cancelled", appointment_time: "2026-12-18T17:00:00Z", status: "cancelled" }),
    booking({ id: "noshow", appointment_time: "2026-12-17T17:00:00Z", status: "no_show" }),
    booking({ id: "future", appointment_time: "2026-12-30T17:00:00Z", status: "confirmed" }),
  ];
  const g = splitByTime(rows, NOW);
  expect([g.upcoming.map((b) => b.id), g.awaiting.map((b) => b.id), g.past.map((b) => b.id)]).toEqual([["future"], ["past-confirmed"], ["completed", "cancelled", "noshow"]]);
  expect(rows.filter((b) => canTipOrReview(b)).map((b) => b.id)).toEqual(["completed"]);
});

test("Server tip & review gate: Faith's saved outcome wins, then status; a past date alone never qualifies", () => {
  expect(completedVisit({ id: "x", status: "confirmed" }, undefined)).toBe(false);
  expect(completedVisit({ id: "x", status: "completed" }, undefined)).toBe(true);
  expect(completedVisit({ id: "x", status: "confirmed" }, JSON.stringify({ x: { outcome: "completed" } }))).toBe(true);
  expect(completedVisit({ id: "x", status: "completed" }, JSON.stringify({ x: { outcome: "no_show" } }))).toBe(false);
  expect(completedVisit({ id: "x", status: "confirmed" }, "not json")).toBe(false);
});

// ---------- Admin tab strip: reveal the active tab ----------

import { revealOffset } from "./reveal";

test("Admin tab strip scrolls minimally to reveal a far-edge active tab, and leaves a visible tab alone", () => {
  // 390px viewport, 900px of tabs; Settings sits at the far right.
  expect(revealOffset({ x: 800, width: 80 }, 0, 390, 900)).toBe(510); // clamped to the end
  expect(revealOffset({ x: 400, width: 90 }, 0, 390, 900)).toBe(144); // just enough to show it plus the chevron edge
  expect(revealOffset({ x: 100, width: 80 }, 0, 390, 900)).toBeUndefined(); // already visible: manual scroll kept
  expect(revealOffset({ x: 12, width: 80 }, 400, 390, 900)).toBe(0); // first tab after scrolling right
  expect(revealOffset(undefined, 0, 390, 900)).toBeUndefined();
  expect(revealOffset({ x: 800, width: 80 }, 0, 1440, 900)).toBeUndefined(); // no overflow on desktop
});
