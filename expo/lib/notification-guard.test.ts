import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { deriveNotificationQuote, deriveSavedBookingQuote, normalizeNanpPhone } from "../../supabase/functions/_shared/notification-guard";
import { SERVER_MENU } from "../../supabase/functions/_shared/server-menu";

test("normalizeNanpPhone allows valid US/Canada numbers and blocks international numbers", () => {
  expect(normalizeNanpPhone("(555) 555-0100")).toBe("+15555550100");
  expect(normalizeNanpPhone("1-602-555-0199")).toBe("+16025550199");
  expect(normalizeNanpPhone("+1 (416) 555-0142")).toBe("+14165550142");
  expect(normalizeNanpPhone("+44 7700 900123")).toBeNull();
  expect(normalizeNanpPhone("447700900123")).toBeNull();
  expect(normalizeNanpPhone("+2348012345678")).toBeNull();
  expect(normalizeNanpPhone("000-000-0000")).toBeNull();
  expect(normalizeNanpPhone("123-456-7890")).toBeNull();
  expect(normalizeNanpPhone("555-155-0199")).toBeNull();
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

test("deriveNotificationQuote renders Paid in full cleanly when paid_in_full has no exact server-side price", () => {
  const variablePaid = deriveNotificationQuote({
    serviceName: "Full-Head Reattachment with Style",
    notes: "",
    type: "paid_in_full",
    menu: SERVER_MENU,
  });
  expect(variablePaid.knownService).toBe(true);
  expect(variablePaid.totalDollars).toBeNull();
  expect(variablePaid.amountLine).toBe("Paid in full");

  const mobilePaid = deriveNotificationQuote({
    serviceName: "Retwist + Style",
    notes: "Mobile address: 123 Main St, Phoenix, AZ",
    type: "paid_in_full",
    menu: SERVER_MENU,
  });
  expect(mobilePaid.knownService).toBe(true);
  expect(mobilePaid.totalDollars).toBeNull();
  expect(mobilePaid.amountLine).toBe("Paid in full");

  const customPaid = deriveNotificationQuote({
    serviceName: "Custom Consultation",
    notes: "",
    type: "paid_in_full",
    menu: SERVER_MENU,
  });
  expect(customPaid.knownService).toBe(false);
  expect(customPaid.totalDollars).toBeNull();
  expect(customPaid.amountLine).toBe("Paid in full");

  const unknownAddOnPaid = deriveNotificationQuote({
    serviceName: "Retwist + Style with Custom Add-on",
    notes: "",
    type: "paid_in_full",
    menu: SERVER_MENU,
  });
  expect(unknownAddOnPaid.knownService).toBe(false);
  expect(unknownAddOnPaid.totalDollars).toBeNull();
  expect(unknownAddOnPaid.amountLine).toBe("Paid in full");
});

test("deriveSavedBookingQuote uses saved booking amounts for studio-sent emails and renders Paid in full when price is unset", () => {
  const confirmed = deriveSavedBookingQuote({
    depositAmount: 45,
    estimatedTotal: 185,
    type: "booking_confirmed",
  });
  expect(confirmed.depositDollars).toBe(45);
  expect(confirmed.totalDollars).toBe(185);
  expect(confirmed.amountLine).toBe("Deposit: $45 toward $185 estimated total");

  const paidWithSavedPrice = deriveSavedBookingQuote({
    depositAmount: 50,
    estimatedTotal: 325,
    type: "paid_in_full",
  });
  expect(paidWithSavedPrice.depositDollars).toBe(50);
  expect(paidWithSavedPrice.totalDollars).toBe(325);
  expect(paidWithSavedPrice.amountLine).toBe("Total: $325 (paid in full)");

  for (const emptyTotal of [null, undefined, 0, -25]) {
    const paidWithoutPrice = deriveSavedBookingQuote({
      depositAmount: 20,
      estimatedTotal: emptyTotal,
      type: "paid_in_full",
    });
    expect(paidWithoutPrice.totalDollars).toBeNull();
    expect(paidWithoutPrice.amountLine).toBe("Paid in full");
  }

  const rescheduled = deriveSavedBookingQuote({
    depositAmount: 30,
    estimatedTotal: 110,
    type: "reschedule",
  });
  expect(rescheduled.amountLine).toBe("Deposit: $30 toward $110 estimated total");

  const tipReview = deriveSavedBookingQuote({
    depositAmount: 25,
    estimatedTotal: 95,
    type: "tip_and_review",
  });
  expect(tipReview.amountLine).toBe("Deposit: $25 toward $95 estimated total");
});

test("hardening migration revokes limiter function from public, anon, and authenticated and matching rollback restores main schema", () => {
  const repoRoot = resolve(import.meta.dir, "../..");
  const migrationPath = resolve(repoRoot, "supabase/migrations/20261227190200_harden_booking_notifications.sql");
  const legacyMigrationPath = resolve(repoRoot, "supabase/migrations/20261227_harden_booking_notifications.sql");
  const rollbackPath = resolve(repoRoot, "supabase/rollbacks/20261227190201_undo_harden_booking_notifications.sql");

  expect(existsSync(migrationPath)).toBe(true);
  expect(existsSync(legacyMigrationPath)).toBe(false);
  expect(existsSync(rollbackPath)).toBe(true);

  const migrationSql = readFileSync(migrationPath, "utf8").toLowerCase();
  expect(migrationSql).toContain("revoke all on function public.consume_notification_rate_limit(text, integer, integer) from public, anon, authenticated;");
  expect(migrationSql).toContain("grant execute on function public.consume_notification_rate_limit(text, integer, integer) to service_role;");

  const rollbackSql = readFileSync(rollbackPath, "utf8").toLowerCase();
  expect(rollbackSql).toContain("drop function if exists public.consume_notification_rate_limit(text, integer, integer);");
  expect(rollbackSql).toContain("drop table if exists public.notification_rate_limits;");
  expect(rollbackSql).toContain('drop policy if exists "clients insert pending bookings" on public.bookings;');
  expect(rollbackSql).toContain('create policy "clients insert pending bookings" on public.bookings');
  expect(rollbackSql).toContain("and (user_id is null or user_id = auth.uid())");
  expect(rollbackSql).toContain("alter table public.bookings");
  expect(rollbackSql).toContain("drop column if exists received_notification_sent_at;");
  expect(rollbackSql).not.toContain("received_notification_sent_at is null");
});
