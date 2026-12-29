import { expect, test } from "bun:test";

import { findService } from "./catalog";
import { checkoutRoutes, depositNoticeFor, formatUsd, money, quote, tierForSeconds, toggleAddOn, travelFee } from "./pricing";

test("Retwist + Style is $70 for 2 hours with a $20 deposit credited to the total", () => {
  const q = quote({ serviceKey: "retwist", location: "studio" })!;
  expect([q.total, q.minutes, q.deposit, q.balance]).toEqual([70, 120, 20, 50]);
});

test("Retwist add-ons: Wash $15/15 min, Detox $20/30 min, Attachment $10 with its 15 minute buffer", () => {
  const q = quote({ serviceKey: "retwist", addOnKeys: ["wash", "detox", "attachment"], location: "studio" })!;
  expect([q.total, q.minutes]).toEqual([115, 180]);
});

test("All 3 is $85 for 135 minutes", () => {
  const q = quote({ serviceKey: "all3", location: "studio" })!;
  expect([q.total, q.minutes, q.deposit]).toEqual([85, 135, 20]);
});

test("Reattachments estimate from the bottom of each range with a $50 deposit, up to 4 hours", () => {
  const totals = ["1-5", "6-10", "11-20", "21+"].map((c) => quote({ serviceKey: "reattach", choiceKey: c, location: "studio" })!);
  expect(totals.map((q) => q.total)).toEqual([10, 48, 100, 150]);
  expect(totals.every((q) => q.from && q.deposit === 50 && q.minutes === 240 && q.service.photosRequired)).toBe(true);
});

test("Reattachment preparation adds $100 and two hours", () => {
  const q = quote({ serviceKey: "reattach", choiceKey: "11-20", addOnKeys: ["prep"], location: "studio" })!;
  expect([q.total, q.minutes]).toEqual([200, 360]);
});

test("Wash + Style replaces Wash and Style", () => {
  const service = findService("reattach")!;
  expect(toggleAddOn(service, ["wash", "style"], "washstyle")).toEqual(["washstyle"]);
  expect(toggleAddOn(service, ["washstyle"], "wash")).toEqual(["wash"]);
});

test("Full-Head starts at $250 with a $50 deposit and photos", () => {
  const q = quote({ serviceKey: "fullhead", location: "studio" })!;
  expect([q.total, q.from, q.deposit, q.minutes, q.service.photosRequired]).toEqual([250, true, 50, 240, true]);
});

test("Treatments: $30/15 min, $55/35 min, $70/45 min", () => {
  const each = ["hotoil", "massage", "deep"].map((c) => quote({ serviceKey: "treatment", choiceKey: c, location: "studio" })!);
  expect(each.map((q) => [q.total, q.minutes])).toEqual([[30, 15], [55, 35], [70, 45]]);
});

test("Travel is +$20 under 30 minutes and +$35 at exactly 30 or more", () => {
  expect([29 * 60, 30 * 60, 31 * 60].map((s) => travelFee(tierForSeconds(s)))).toEqual([20, 35, 35]);
});

test("A mobile visit adds travel once and keeps the service's own deposit", () => {
  const q = quote({ serviceKey: "reattach", choiceKey: "1-5", location: "mobile", travelTier: "over30" })!;
  // Was [45, 50, 0]: a $0 balance on an estimate was the bug. The quote is now a $41–$85 estimate with no balance claim.
  expect([q.total, q.totalMax, q.deposit, q.balance, q.exact]).toEqual([45, 85, 50, undefined, false]);
  expect(quote({ serviceKey: "retwist", location: "mobile" })!.travelPending).toBe(true);
});

test("Mobile Visit is not a bookable service", () => {
  expect(quote({ serviceKey: "mobile", location: "studio" })).toBeUndefined();
});

test("Legacy $0 deposits disable online deposit checkout with an under-$1 notice instead of a price-comparison notice", () => {
  const fixedWithZeroDeposit = { ...findService("retwist")!, deposit: 0 };
  const qFixed = quote({ serviceKey: "retwist", location: "studio", services: [fixedWithZeroDeposit] })!;
  const routesFixed = checkoutRoutes(qFixed);
  expect(routesFixed).toEqual({ deposit: false, full: true });
  const fixedNotice = depositNoticeFor(qFixed, routesFixed);
  expect(fixedNotice).toContain("under $1");
  expect(fixedNotice).toContain("pay in full");
  expect(fixedNotice).not.toContain("isn't less than");

  const estimateWithZeroDeposit = { ...findService("fullhead")!, deposit: 0 };
  const qEstimate = quote({ serviceKey: "fullhead", location: "studio", services: [estimateWithZeroDeposit] })!;
  const routesEstimate = checkoutRoutes(qEstimate);
  expect(routesEstimate).toEqual({ deposit: false, full: false });
  const estimateNotice = depositNoticeFor(qEstimate, routesEstimate);
  expect(estimateNotice).toContain("under $1");
  expect(estimateNotice).toContain("Faith confirms");
  expect(estimateNotice).not.toContain("isn't less than");

  // Deposits at or above serviceMin keep the existing price-comparison notice.
  const qCovers = quote({ serviceKey: "reattach", choiceKey: "1-5", location: "studio" })!;
  const routesCovers = checkoutRoutes(qCovers);
  expect(depositNoticeFor(qCovers, routesCovers)).toContain("isn't less than the lowest price");
});

test("Decimal dollar amounts round to exact cents without float drift in quote, money, and formatUsd", () => {
  const base = findService("retwist")!;
  const decimalService = {
    ...base,
    price: "$70.10",
    basePrice: 70.1,
    deposit: 20.2,
    addOns: [{ ...base.addOns[0], price: 0.2 }],
  };
  const q = quote({ serviceKey: "retwist", addOnKeys: ["wash"], location: "studio", services: [decimalService] })!;
  expect(q.total).toBe(70.3);
  expect(q.totalMax).toBe(70.3);
  expect(q.serviceMin).toBe(70.3);
  expect(q.deposit).toBe(20.2);
  expect(q.balance).toBe(50.1);

  expect([money(0), money(70), money(70.5), money(70.05), money(70.1 + 0.2)]).toEqual([
    "$0",
    "$70",
    "$70.50",
    "$70.05",
    "$70.30",
  ]);
  expect([formatUsd(0), formatUsd(70), formatUsd(1200), formatUsd(70.5), formatUsd(1200.5), formatUsd(70.1 + 0.2)]).toEqual([
    "$0",
    "$70",
    "$1,200",
    "$70.50",
    "$1,200.50",
    "$70.30",
  ]);
});
