import { expect, test } from "bun:test";

import { phoenixInstant } from "./availability";
import { analytics, balanceOf, bookingNote, type Booking, clientNote, depositOf, mobileAddress, moneyOf, overview, paymentChoiceOf, roster, serviceLine, serviceParts, splitByTime, stateOf, travelFeeOf, visitKind } from "./bookings";

// Wednesday 16 Dec 2026, noon in Phoenix.
const now = phoenixInstant("2026-12-16", 720);
let n = 0;
function booking(over: Partial<Booking> & { day: string; minute?: number }): Booking {
  n += 1;
  const { day, minute = 600, ...rest } = over;
  return {
    id: `b${n}`,
    client_name: "Client",
    client_email: "a@example.com",
    client_phone: "",
    service_name: "Retwist + Style",
    appointment_time: new Date(phoenixInstant(day, minute)).toISOString(),
    appointment_label: "",
    deposit_amount: 20,
    status: "confirmed",
    notes: "",
    created_at: "2026-12-01T00:00:00Z",
    user_id: null,
    duration_minutes: 120,
    estimated_total: 70,
    confirmed_at: "2026-12-02T00:00:00Z",
    proof_path: null,
    client_change_request: "",
    ...rest,
  };
}

test("Today's appointments are the ones on today's Phoenix date, earliest first, without cancelled ones", () => {
  const late = booking({ day: "2026-12-16", minute: 1200 });
  const early = booking({ day: "2026-12-16", minute: 480 });
  const gone = booking({ day: "2026-12-16", minute: 600 });
  const tomorrow = booking({ day: "2026-12-17" });
  const o = overview([late, early, gone, tomorrow], { [gone.id]: { outcome: "cancelled", at: "" } }, now);
  expect(o.today.map((b) => b.id)).toEqual([early.id, late.id]);
});

test("Booked value this week runs Monday to Sunday and this month is the calendar month, for confirmed and completed visits (never called revenue)", () => {
  const rows = [
    booking({ day: "2026-12-14", estimated_total: 70 }),
    booking({ day: "2026-12-20", estimated_total: 85 }),
    booking({ day: "2026-12-21", estimated_total: 250 }),
    booking({ day: "2026-11-30", estimated_total: 30 }),
    booking({ day: "2026-12-18", estimated_total: 500, status: "pending_deposit", confirmed_at: null }),
  ];
  const o = overview(rows, {}, now);
  expect([o.weekBooked, o.monthBooked]).toEqual([155, 405]);
});

test("Deposits count once confirmed; balance due is the total less the deposit on confirmed visits only", () => {
  const confirmed = booking({ day: "2026-12-18", estimated_total: 85, deposit_amount: 20 });
  const pending = booking({ day: "2026-12-19", estimated_total: 70, status: "pending_deposit", confirmed_at: null });
  const done = booking({ day: "2026-12-10", estimated_total: 70 });
  const noShow = booking({ day: "2026-12-11", estimated_total: 90, deposit_amount: 20 });
  const o = overview([confirmed, pending, done, noShow], {
    [done.id]: { outcome: "completed", at: "" },
    [noShow.id]: { outcome: "no_show", at: "" },
  }, now);
  expect([o.depositsCollected, o.balancesDue, o.pending.length]).toEqual([60, 65, 1]);
  expect(balanceOf(pending, "pending")).toBe(70);
  expect(balanceOf(confirmed, "confirmed")).toBe(65);
  expect(balanceOf(done, "completed")).toBe(0);
  expect(balanceOf(confirmed, "cancelled")).toBe(0);
  expect(balanceOf(noShow, "no_show")).toBe(0);
});

test("Repeat client rate is the share of clients with more than one booking", () => {
  const rows = [booking({ day: "2026-12-01" }), booking({ day: "2026-12-08" }), booking({ day: "2026-12-09", client_email: "B@example.com" })];
  expect(overview(rows, {}, now).repeatRate).toBe(0.5);
});

test("Blocked time holds the calendar but is never counted as a client or as money", () => {
  const block = booking({ day: "2026-12-16", service_name: "Blocked time", estimated_total: 0, deposit_amount: 0 });
  const o = overview([block], {}, now);
  expect([o.today.length, o.depositsCollected, o.repeatRate]).toEqual([0, 0, 0]);
  expect(analytics([block], {}, now).bookings).toBe(0);
});

test("A visit outcome saved by the studio overrides the stored status", () => {
  const b = booking({ day: "2026-12-10" });
  expect(stateOf(b)).toBe("confirmed");
  expect(stateOf(b, { [b.id]: { outcome: "no_show", at: "" } })).toBe("no_show");
});

test("A mobile visit carries its address and quoted travel fee in the booking note", () => {
  const notes = bookingNote("Side door please", { address: "123 E Main St, Mesa", fee: 35, driveMinutes: 31 });
  expect(visitKind({ notes })).toBe("mobile");
  expect(mobileAddress({ notes })).toBe("123 E Main St, Mesa");
  expect(travelFeeOf({ notes })).toBe(35);
  expect(visitKind({ notes: bookingNote("Just a note") })).toBe("studio");
  expect(bookingNote("x".repeat(600), { address: "1 A St", fee: 20 }).length).toBeLessThanOrEqual(500);
});

test("Add-ons are saved after the service and read back apart from it", () => {
  const name = serviceLine("Retwist + Style", ["Wash", "Attachment"]);
  expect(name).toBe("Retwist + Style with Wash, Attachment");
  expect(serviceParts(name)).toEqual({ service: "Retwist + Style", addOns: ["Wash", "Attachment"] });
});

test("Analytics: average ticket, studio vs mobile, new vs repeat and the cancellation and no-show rate over a period", () => {
  const old = booking({ day: "2026-10-01", client_email: "old@example.com" });
  const again = booking({ day: "2026-12-12", client_email: "old@example.com", estimated_total: 90, service_name: "Retwist + Style with Detox" });
  const fresh = booking({ day: "2026-12-13", client_email: "new@example.com", estimated_total: 110, notes: "Mobile address: 5 W Elm. +$20" });
  const noShow = booking({ day: "2026-12-14", client_email: "new@example.com" });
  const a = analytics([old, again, fresh, noShow], { [noShow.id]: { outcome: "no_show", at: "" } }, now, 30);
  expect([a.bookings, a.booked, a.averageBooked]).toEqual([3, 200, 100]);
  expect([a.studio, a.mobile, a.newClients, a.repeatClients]).toEqual([2, 1, 1, 1]);
  expect(a.lostRate).toBeCloseTo(1 / 3);
  expect(a.topAddOns).toEqual([{ name: "Detox", count: 1 }]);
  expect(analytics([old, again, fresh, noShow], {}, now).bookings).toBe(4);
});

test("The client roster groups bookings by email; visits are completed ones only, booked value is not money received", () => {
  const rows = [
    booking({ day: "2026-12-01", client_email: "Kai@Example.com", client_name: "Kai", user_id: "u1", estimated_total: 70 }),
    booking({ day: "2026-12-10", client_email: "kai@example.com", client_name: "Kai", estimated_total: 85 }),
    booking({ day: "2026-12-20", client_email: "kai@example.com", client_name: "Kai", estimated_total: 250 }),
  ];
  const profiles = [{ user_id: "u1", full_name: "Kai Rivers", phone: "6025550100", preferred_service: "retwist", email_updates_opt_in: true, sms_updates_opt_in: false }];
  const [kai] = roster(rows, profiles, {}, now);
  expect([kai.name, kai.visits, kai.booked, kai.collected, kai.outstanding, kai.bookings.length, kai.emailUpdates, kai.smsUpdates]).toEqual(["Kai Rivers", 0, 405, 60, 345, 3, true, false]);
  const outcomes = { [rows[0].id]: { outcome: "completed" as const, at: "" }, [rows[1].id]: { outcome: "completed" as const, at: "" } };
  const [done] = roster(rows, profiles, outcomes, now);
  expect([done.visits, done.lastVisit, done.outstanding, done.nextVisit]).toEqual([2, Date.parse(rows[1].appointment_time!), 230, Date.parse(rows[2].appointment_time!)]);
});

test("Confirmed pay-in-full bookings show $0 balance due and count full collected payment in overview and analytics", () => {
  const paidFull = booking({
    day: "2026-12-18",
    estimated_total: 70,
    deposit_amount: 20,
    payment_choice: "full",
    amount_paid: 70,
    notes: bookingNote("Please use light oil", undefined, "Pay in full upfront ($70)"),
  });
  const legacyFull = booking({
    day: "2026-12-19",
    estimated_total: 85,
    deposit_amount: 20,
    notes: bookingNote("", undefined, "Pay in full upfront ($85)"),
  });
  const pendingFull = booking({
    day: "2026-12-20",
    estimated_total: 70,
    deposit_amount: 20,
    payment_choice: "full",
    amount_paid: 0,
    status: "pending_deposit",
    confirmed_at: null,
  });

  expect(paymentChoiceOf(paidFull)).toBe("full");
  expect(paymentChoiceOf(legacyFull)).toBe("full");
  expect(clientNote(paidFull)).toBe("Please use light oil");
  expect([depositOf(paidFull), balanceOf(paidFull, "confirmed")]).toEqual([70, 0]);
  expect([depositOf(legacyFull), balanceOf(legacyFull, "confirmed")]).toEqual([85, 0]);
  expect([depositOf(pendingFull), balanceOf(pendingFull, "pending")]).toEqual([0, 70]);
  expect(moneyOf(paidFull, "confirmed")).toMatchObject({ booked: 70, collected: 70, outstanding: 0, unrecorded: 0 });
  expect(moneyOf(paidFull, "completed")).toMatchObject({ booked: 70, collected: 70, outstanding: 0, unrecorded: 0 });

  const o = overview([paidFull, legacyFull, pendingFull], {}, now);
  expect([o.depositsCollected, o.balancesDue]).toEqual([155, 0]);
  const a = analytics([paidFull, legacyFull, pendingFull], {}, now);
  expect([a.collected, a.balanceDue]).toEqual([155, 0]);
});

test("Cancelling a future booking with status cancelled moves it to past without needing an outcomes map", () => {
  const cancelledFuture = booking({
    day: "2026-12-28",
    status: "cancelled",
    confirmed_at: null,
  });
  const split = splitByTime([cancelledFuture], now);
  expect(stateOf(cancelledFuture)).toBe("cancelled");
  expect(split.upcoming).toEqual([]);
  expect(split.awaiting).toEqual([]);
  expect(split.past.map((b) => b.id)).toEqual([cancelledFuture.id]);
});
