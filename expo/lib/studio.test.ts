import { expect, test } from "bun:test";

import { slotsForDay, phoenixInstant, timeLabel } from "./availability";
import { quote, tierForSeconds, travelFee } from "./pricing";
import { buildMenu, hoursSummary, hoursToSaved, liveServices, menuToSaved, moveEntry, parseClock, parseDuration, parseHours, parsePrice, parseRules, parseSavedServices, validateServiceMenu } from "./studio";

test("With only the saved order, the menu keeps Faith's six published services with All 3 pinned last", () => {
  const menu = buildMenu(parseSavedServices('[{"key":"all3"},{"key":"retwist"}]'));
  expect(menu.map((m) => m.key)).toEqual(["retwist", "reattach", "fullhead", "treatment", "mobile", "all3"]);
  expect(menu.find((m) => m.key === "retwist")).toMatchObject({ price: "$70", duration: "2 hr", deposit: 20, active: true });
  expect(menu.find((m) => m.key === "fullhead")).toMatchObject({ price: "From $250", deposit: 50 });
});

test("A saved price, time and deposit change what booking charges and reserves", () => {
  const menu = buildMenu(parseSavedServices('[{"key":"retwist","price":"$80","duration":"2 hr 30 min","deposit":25}]'));
  const q = quote({ serviceKey: "retwist", location: "studio", services: liveServices(menu) })!;
  expect([q.total, q.minutes, q.deposit, q.balance]).toEqual([80, 150, 25, 55]);
});

test("A hidden service cannot be booked, and a service Faith added can", () => {
  const menu = buildMenu(parseSavedServices('[{"key":"all3","active":false},{"key":"custom-abc1","name":"Loc Color","price":"$120+","duration":"3 hr","deposit":30}]'));
  const live = liveServices(menu);
  expect(live.some((s) => s.key === "all3")).toBe(false);
  const q = quote({ serviceKey: "custom-abc1", location: "studio", services: live })!;
  expect([q.total, q.minutes, q.deposit, q.from]).toEqual([120, 180, 30, true]);
});

test("Reordering and saving keeps every field in the website's own format", () => {
  // All 3 is pinned last since 0d045cf, so move it from the end (this test failed at baseline 0d045cf too).
  const built = buildMenu([]);
  const menu = moveEntry(built, built.length - 1, 0);
  expect(menuToSaved(menu)[0]).toEqual({ key: "all3", name: "All 3 (Best Value)", price: "$85", duration: "About 2 hr 15 min", desc: "Shampoo & wash, retwist, style and a hot towel facial.", deposit: 20, active: true });
});

test("Menu prices and times are read as typed", () => {
  expect([parsePrice("$70"), parsePrice("From $250"), parsePrice("85"), parsePrice("Ask")]).toEqual([70, 250, 85, undefined]);
  expect([parseDuration("2 hr"), parseDuration("~2 hr 15 min"), parseDuration("45 min"), parseDuration("Varies"), parseDuration("15–45 min")]).toEqual([120, 135, 45, undefined, undefined]);
  expect([parseClock("08:00"), parseClock("11:45 PM"), parseClock("8 am"), parseClock("25:00")]).toEqual([480, 1425, 480, undefined]);
});

test("Faith's real week: Mon/Wed/Fri/Sat/Sun 8:00 AM–11:30 PM, Thu to 11:45 PM, Tue 11:00–11:30 PM", () => {
  const week = parseHours(undefined);
  expect([week[1], week[4], week[2]]).toEqual([{ open: 480, close: 1410 }, { open: 480, close: 1425 }, { open: 1380, close: 1410 }]);
  expect(hoursSummary(week)).toEqual([
    { days: "Mon, Wed, Fri, Sat, Sun", time: "8 AM–11:30 PM" },
    { days: "Tue", time: "11 PM–11:30 PM" },
    { days: "Thu", time: "8 AM–11:45 PM" },
  ]);
});

test("Saved hours round-trip, and a closed day offers no times", () => {
  const week = parseHours('{"3":{"open":false,"start":"08:00","end":"23:30"},"5":{"open":true,"start":"10:00","end":"18:00"}}');
  expect(week[3]).toBeUndefined();
  expect(parseHours(hoursToSaved(week))).toEqual(week);
  const now = phoenixInstant("2026-12-14", 360);
  expect(slotsForDay("2026-12-16", 120, now, [], undefined, week)).toEqual([]);
  const friday = slotsForDay("2026-12-18", 120, now, [], undefined, week);
  expect([timeLabel(friday[0]), timeLabel(friday[friday.length - 1])]).toEqual(["10:00 AM", "4:00 PM"]);
});

test("Travel fee: the exact seconds are compared with 1800 before any rounding", () => {
  expect([1799, 1799.6, 1800, 1801].map((s) => travelFee(tierForSeconds(s)))).toEqual([20, 20, 35, 35]);
  expect(travelFee("over30", { travelUnder: 25, travelOver: 40 })).toBe(40);
});

test("Booking rules default to 4 hours' notice, a 60-day window and +$20 / +$35 travel", () => {
  expect(parseRules(undefined)).toEqual({ noticeHours: 4, windowDays: 60, travelUnder: 20, travelOver: 35 });
  expect(parseRules('{"noticeHours":6,"windowDays":"abc"}')).toMatchObject({ noticeHours: 6, windowDays: 60 });
});

test("Admin service validation requires $1–$1,000 deposits and 15–720 minute durations", () => {
  const defaultMenu = buildMenu([]).filter((e) => e.key !== "mobile");
  expect(validateServiceMenu(defaultMenu, 20, 35)).toBeUndefined();

  // $0 and sub-$1 deposits are rejected; $1 and $1,000 are accepted.
  expect(validateServiceMenu(defaultMenu.map((e) => (e.key === "retwist" ? { ...e, deposit: 0 } : e)), 20, 35)).toContain("between $1 and $1,000");
  expect(validateServiceMenu(defaultMenu.map((e) => (e.key === "retwist" ? { ...e, deposit: 0.5 } : e)), 20, 35)).toContain("between $1 and $1,000");
  expect(validateServiceMenu(defaultMenu.map((e) => (e.key === "retwist" ? { ...e, deposit: 1 } : e)), 20, 35)).toBeUndefined();
  expect(validateServiceMenu(defaultMenu.map((e) => (e.key === "retwist" ? { ...e, deposit: 1000 } : e)), 20, 35)).toBeUndefined();
  expect(validateServiceMenu(defaultMenu.map((e) => (e.key === "retwist" ? { ...e, deposit: 1001 } : e)), 20, 35)).toContain("between $1 and $1,000");

  // Parsed durations below 15 min or above 720 min (12 hr) are rejected; 15 min, 12 hr, and ranges stay valid.
  expect(validateServiceMenu(defaultMenu.map((e) => (e.key === "retwist" ? { ...e, duration: "10 min" } : e)), 20, 35)).toContain("between 15 min and 12 hr");
  expect(validateServiceMenu(defaultMenu.map((e) => (e.key === "retwist" ? { ...e, duration: "13 hr" } : e)), 20, 35)).toContain("between 15 min and 12 hr");
  expect(validateServiceMenu(defaultMenu.map((e) => (e.key === "retwist" ? { ...e, duration: "15 min" } : e)), 20, 35)).toBeUndefined();
  expect(validateServiceMenu(defaultMenu.map((e) => (e.key === "retwist" ? { ...e, duration: "12 hr" } : e)), 20, 35)).toBeUndefined();
});

test("liveServices ignores legacy saved durations outside 15–720 minutes", () => {
  const menu = buildMenu(
    parseSavedServices(
      '[{"key":"retwist","duration":"10 min"},{"key":"all3","duration":"13 hr"},{"key":"custom-short1","name":"Quick Fix","price":"$35","duration":"10 min","deposit":10},{"key":"custom-long1","name":"Marathon","price":"$500","duration":"13 hr","deposit":50}]',
    ),
  );
  const live = liveServices(menu);
  expect(live.find((s) => s.key === "retwist")?.baseMinutes).toBe(120);
  expect(live.find((s) => s.key === "all3")?.baseMinutes).toBe(135);
  expect(live.find((s) => s.key === "custom-short1")?.baseMinutes).toBe(60);
  expect(live.find((s) => s.key === "custom-long1")?.baseMinutes).toBe(60);
});
