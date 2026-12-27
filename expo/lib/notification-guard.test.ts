import { expect, test } from "bun:test";
import { deriveNotificationQuote, normalizeNanpPhone } from "../../supabase/functions/_shared/notification-guard";
import { SERVER_MENU } from "../../supabase/functions/_shared/server-menu";

test("normalizeNanpPhone allows valid US/Canada numbers and blocks international numbers", () => {
  expect(normalizeNanpPhone("(480) 806-7675")).toBe("+14808067675");
  expect(normalizeNanpPhone("1-602-555-0199")).toBe("+16025550199");
  expect(normalizeNanpPhone("+1 (416) 555-0142")).toBe("+14165550142");
  expect(normalizeNanpPhone("+44 7700 900123")).toBeNull();
  expect(normalizeNanpPhone("447700900123")).toBeNull();
  expect(normalizeNanpPhone("+2348012345678")).toBeNull();
  expect(normalizeNanpPhone("000-000-0000")).toBeNull();
  expect(normalizeNanpPhone("123-456-7890")).toBeNull();
  expect(normalizeNanpPhone("480-155-0199")).toBeNull();
  expect(normalizeNanpPhone("")).toBeNull();
  expect(normalizeNanpPhone(null)).toBeNull();
  expect(normalizeNanpPhone(undefined)).toBeNull();
});

test("deriveNotificationQuote ignores client-tampered amounts and uses SERVER_MENU", () => {
  const exact = deriveNotificationQuote({
    serviceName: "Retwist + Style with Wash",
    notes: "",
    type: "booking_received",
    menu: SERVER_MENU,
    settings: { deposit_retwist: "25" },
  });
  expect(exact.knownService).toBe(true);
  expect(exact.depositDollars).toBe(25);
  expect(exact.totalDollars).toBe(85);
  expect(exact.amountLine).toBe("Deposit: $25 toward $85 estimated total");

  const paidInFull = deriveNotificationQuote({
    serviceName: "Retwist + Style",
    notes: "",
    type: "paid_in_full",
    menu: SERVER_MENU,
  });
  expect(paidInFull.knownService).toBe(true);
  expect(paidInFull.depositDollars).toBe(20);
  expect(paidInFull.totalDollars).toBe(70);
  expect(paidInFull.amountLine).toBe("Total: $70 (paid in full)");

  const mobile = deriveNotificationQuote({
    serviceName: "Retwist + Style",
    notes: "Mobile address: 123 Main St, Phoenix, AZ",
    type: "booking_received",
    menu: SERVER_MENU,
  });
  expect(mobile.knownService).toBe(true);
  expect(mobile.depositDollars).toBe(20);
  expect(mobile.totalDollars).toBe(70);
  expect(mobile.amountLine).toBe("Estimated starting total: from $70 (Faith confirms final price and deposit)");

  const variable = deriveNotificationQuote({
    serviceName: "Full-Head Reattachment with Style",
    notes: "",
    type: "booking_received",
    menu: SERVER_MENU,
  });
  expect(variable.knownService).toBe(true);
  expect(variable.depositDollars).toBe(50);
  expect(variable.totalDollars).toBe(275);
  expect(variable.amountLine).toBe("Estimated starting total: from $275 (Faith confirms final price and deposit)");

  const unknown = deriveNotificationQuote({
    serviceName: "Free Service $0",
    notes: "",
    type: "booking_received",
    menu: SERVER_MENU,
  });
  expect(unknown.knownService).toBe(false);
  expect(unknown.depositDollars).toBeNull();
  expect(unknown.totalDollars).toBeNull();
  expect(unknown.amountLine).toBe("Final price and deposit will be confirmed by Faith.");

  const unknownAddOn = deriveNotificationQuote({
    serviceName: "Retwist + Style with Free Secret Add-on",
    notes: "",
    type: "booking_received",
    menu: SERVER_MENU,
  });
  expect(unknownAddOn.knownService).toBe(false);
  expect(unknownAddOn.amountLine).toBe("Final price and deposit will be confirmed by Faith.");
});
