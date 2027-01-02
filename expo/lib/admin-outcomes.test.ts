import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { evaluateCheckout } from "../../supabase/functions/_shared/checkout-guard";
import { applyOutcomeChange, type AdminOutcomeState, type BookingOutcomePatch, buildConfirmPatch, buildOutcomePatch } from "./admin-outcomes";
import { balanceOf, type Booking, depositPaid, moneyOf, type Outcomes, stateOf } from "./bookings";

interface TestBooking extends Booking {
  confirmed_by: string | null;
}

function makeBooking(over: Partial<TestBooking> = {}): TestBooking {
  return {
    id: "booking-1",
    client_name: "Test Client",
    client_email: "client@example.com",
    client_phone: "555-010-1234",
    service_name: "Retwist + Style",
    appointment_time: "2026-12-30T17:00:00.000Z",
    appointment_label: "Wed, Dec 30 at 10:00 AM",
    deposit_amount: 20,
    status: "confirmed",
    notes: "",
    created_at: "2026-12-20T00:00:00.000Z",
    user_id: "user-1",
    duration_minutes: 120,
    estimated_total: 70,
    confirmed_by: "faith@example.com",
    confirmed_at: "2026-12-21T12:00:00.000Z",
    proof_path: null,
    client_change_request: "",
    ...over,
  };
}

describe("admin outcome sync (Cancel, Decline, Undo, and rollback)", () => {
  test("cancelling a confirmed booking persists status='cancelled' and clears confirmed_by/confirmed_at before saving settings", async () => {
    const confirmed = makeBooking();
    let state: AdminOutcomeState<TestBooking> | undefined = {
      bookings: [confirmed],
      settings: {},
    };
    const calls: string[] = [];
    const bookingPatches: Array<{ id: string; patch: BookingOutcomePatch }> = [];
    const settingsSaves: Array<Record<string, string>> = [];
    let reloaded = 0;

    await applyOutcomeChange({
      id: confirmed.id,
      outcome: "cancelled",
      settingKey: "app_booking_outcomes_json",
      outcomes: {},
      previousSettings: undefined,
      previousBooking: confirmed,
      setState: (updater) => {
        state = updater(state);
      },
      persistBooking: async (id, patch) => {
        calls.push("updateBooking");
        bookingPatches.push({ id, patch });
      },
      persistSettings: async (values) => {
        calls.push("saveSettings");
        settingsSaves.push(values);
      },
      onReload: () => {
        calls.push("reload");
        reloaded += 1;
      },
      nowIso: "2026-12-29T15:00:00.000Z",
    });

    expect(calls).toEqual(["updateBooking", "saveSettings", "reload"]);
    expect(reloaded).toBe(1);
    expect(bookingPatches).toEqual([
      {
        id: confirmed.id,
        patch: { status: "cancelled", confirmed_by: null, confirmed_at: null, amount_paid: 0 },
      },
    ]);
    expect(settingsSaves).toEqual([
      {
        app_booking_outcomes_json: JSON.stringify({
          [confirmed.id]: { outcome: "cancelled", at: "2026-12-29T15:00:00.000Z" },
        }),
      },
    ]);

    const updated = state!.bookings[0];
    expect(updated.status).toBe("cancelled");
    expect(updated.confirmed_by).toBeNull();
    expect(updated.confirmed_at).toBeNull();
    expect(depositPaid(updated)).toBe(false);
    // Client /account reads bookings.status directly without app_booking_outcomes_json.
    expect(stateOf(updated)).toBe("cancelled");

    // Undo restores the exact prior confirmed status, confirmed_by, and confirmed_at.
    const previousSnapshot = {
      status: confirmed.status,
      confirmed_by: confirmed.confirmed_by,
      confirmed_at: confirmed.confirmed_at,
    };
    await applyOutcomeChange({
      id: confirmed.id,
      outcome: undefined,
      restore: previousSnapshot,
      settingKey: "app_booking_outcomes_json",
      outcomes: JSON.parse(state!.settings.app_booking_outcomes_json) as Outcomes,
      previousSettings: state!.settings.app_booking_outcomes_json,
      previousBooking: state!.bookings[0],
      setState: (updater) => {
        state = updater(state);
      },
      persistBooking: async (id, patch) => {
        bookingPatches.push({ id, patch });
      },
      persistSettings: async (values) => {
        settingsSaves.push(values);
      },
      onReload: () => {
        reloaded += 1;
      },
    });

    expect(bookingPatches[1]).toEqual({
      id: confirmed.id,
      patch: {
        status: "confirmed",
        confirmed_by: "faith@example.com",
        confirmed_at: "2026-12-21T12:00:00.000Z",
      },
    });
    expect(state!.bookings[0].status).toBe("confirmed");
    expect(state!.bookings[0].confirmed_by).toBe("faith@example.com");
    expect(state!.bookings[0].confirmed_at).toBe("2026-12-21T12:00:00.000Z");
    expect(depositPaid(state!.bookings[0])).toBe(true);
    expect(JSON.parse(state!.settings.app_booking_outcomes_json)).toEqual({});
  });

  test("declining a pending booking sets status='cancelled' so Stripe checkout rejects payment", async () => {
    const pending = makeBooking({
      id: "booking-pending",
      status: "pending_deposit",
      confirmed_by: null,
      confirmed_at: null,
    });
    let state: AdminOutcomeState<TestBooking> | undefined = {
      bookings: [pending],
      settings: {},
    };

    await applyOutcomeChange({
      id: pending.id,
      outcome: "cancelled",
      settingKey: "app_booking_outcomes_json",
      outcomes: {},
      previousSettings: undefined,
      previousBooking: pending,
      setState: (updater) => {
        state = updater(state);
      },
      persistBooking: async () => undefined,
      persistSettings: async () => undefined,
      onReload: () => undefined,
    });

    const declined = state!.bookings[0];
    expect(declined.status).toBe("cancelled");

    const verdict = evaluateCheckout({
      booking: {
        service_name: declined.service_name,
        deposit_amount: declined.deposit_amount,
        estimated_total: declined.estimated_total,
        status: declined.status,
        notes: declined.notes,
      },
      paymentChoice: "deposit",
      gate: { approvePricing: true, connectStripe: true },
      menu: [
        {
          key: "retwist",
          name: "Retwist + Style",
          exactPrice: 70,
          minPrice: 70,
          deposit: 20,
          addOns: [],
        },
      ],
    });
    expect(verdict.ok).toBe(false);
    if (!verdict.ok) {
      expect(verdict.reason).toBe("not_awaiting_payment");
    }
  });

  test("rolls back optimistic state and rethrows without calling saveSettings when updateBooking fails", async () => {
    const confirmed = makeBooking();
    let state: AdminOutcomeState<TestBooking> | undefined = {
      bookings: [confirmed],
      settings: { app_booking_outcomes_json: JSON.stringify({ other: { outcome: "completed", at: "2026-12-20T00:00:00Z" } }) },
    };
    const originalSettings = state.settings.app_booking_outcomes_json;
    let settingsCalled = false;
    let reloaded = false;

    await expect(
      applyOutcomeChange({
        id: confirmed.id,
        outcome: "cancelled",
        settingKey: "app_booking_outcomes_json",
        outcomes: JSON.parse(originalSettings) as Outcomes,
        previousSettings: originalSettings,
        previousBooking: confirmed,
        setState: (updater) => {
          state = updater(state);
        },
        persistBooking: async () => {
          throw new Error("permission denied for table bookings");
        },
        persistSettings: async () => {
          settingsCalled = true;
        },
        onReload: () => {
          reloaded = true;
        },
      }),
    ).rejects.toThrow("permission denied for table bookings");

    expect(settingsCalled).toBe(false);
    expect(reloaded).toBe(false);
    expect(state!.bookings[0]).toEqual(confirmed);
    expect(state!.settings.app_booking_outcomes_json).toBe(originalSettings);
  });

  test("reverts public.bookings and rolls back UI if saveSettings fails after updateBooking succeeds", async () => {
    const confirmed = makeBooking();
    let state: AdminOutcomeState<TestBooking> | undefined = {
      bookings: [confirmed],
      settings: {},
    };
    const patches: BookingOutcomePatch[] = [];

    await expect(
      applyOutcomeChange({
        id: confirmed.id,
        outcome: "cancelled",
        settingKey: "app_booking_outcomes_json",
        outcomes: {},
        previousSettings: undefined,
        previousBooking: confirmed,
        setState: (updater) => {
          state = updater(state);
        },
        persistBooking: async (_id, patch) => {
          patches.push(patch);
        },
        persistSettings: async () => {
          throw new Error("site_settings write failed");
        },
        onReload: () => undefined,
      }),
    ).rejects.toThrow("site_settings write failed");

    expect(patches).toEqual([
      { status: "cancelled", confirmed_by: null, confirmed_at: null, amount_paid: 0 },
      {
        status: "confirmed",
        confirmed_by: "faith@example.com",
        confirmed_at: "2026-12-21T12:00:00.000Z",
      },
    ]);
    expect(state!.bookings[0]).toEqual(confirmed);
    expect(state!.settings.app_booking_outcomes_json).toBeUndefined();
  });

  test("completed and no_show outcomes preserve confirmed_by and confirmed_at", () => {
    const confirmed = makeBooking();
    expect(buildOutcomePatch("completed", confirmed)).toEqual({ status: "completed" });
    expect(buildOutcomePatch("no_show", confirmed)).toEqual({ status: "no_show" });
  });

  test("admin-context.tsx, admin/index.tsx, and admin/booking.tsx keep confirm/cancel/undo payment state aligned", () => {
    const contextSrc = readFileSync(resolve(import.meta.dir, "admin-context.tsx"), "utf8");
    const overviewSrc = readFileSync(resolve(import.meta.dir, "../app/admin/index.tsx"), "utf8");
    const bookingSrc = readFileSync(resolve(import.meta.dir, "../app/admin/booking.tsx"), "utf8");

    expect(contextSrc).not.toContain("updateBooking(id, { status: nextStatus }).catch(() => undefined)");
    expect(contextSrc).toContain("applyOutcomeChange");
    expect(overviewSrc).not.toContain("admin.setOutcome(b.id, undefined).catch(() => undefined)");
    expect(overviewSrc).toContain("previousSnapshot");
    expect(overviewSrc).toContain("amount_paid: b.amount_paid ?? 0");
    expect(overviewSrc).toContain("buildConfirmPatch(b, auth.email)");
    expect(bookingSrc).toContain("buildConfirmPatch(booking, auth.email)");
  });

  test("buildConfirmPatch writes amount_paid for both deposit and pay-in-full bookings", () => {
    const depositBooking = makeBooking({
      status: "pending_deposit",
      confirmed_by: null,
      confirmed_at: null,
      payment_choice: "deposit",
      deposit_amount: 20,
      estimated_total: 70,
      amount_paid: 0,
    });
    expect(buildConfirmPatch(depositBooking, "faith@example.com", "2026-12-29T18:00:00.000Z")).toEqual({
      status: "confirmed",
      confirmed_by: "faith@example.com",
      confirmed_at: "2026-12-29T18:00:00.000Z",
      amount_paid: 20,
    });

    const fullBooking = makeBooking({
      status: "pending_deposit",
      confirmed_by: null,
      confirmed_at: null,
      payment_choice: "full",
      deposit_amount: 20,
      estimated_total: 70,
      amount_paid: 0,
    });
    expect(buildConfirmPatch(fullBooking, "faith@example.com", "2026-12-29T18:00:00.000Z")).toEqual({
      status: "confirmed",
      confirmed_by: "faith@example.com",
      confirmed_at: "2026-12-29T18:00:00.000Z",
      amount_paid: 70,
    });
  });

  test("confirm -> cancel -> undo -> reopen keeps amount_paid, ledger totals, and checkout guard aligned", async () => {
    const base = makeBooking({
      id: "booking-paid-full",
      status: "pending_deposit",
      confirmed_by: null,
      confirmed_at: null,
      payment_choice: "full",
      deposit_amount: 20,
      estimated_total: 70,
      amount_paid: 0,
    });
    const confirmPatch = buildConfirmPatch(base, "faith@example.com", "2026-12-29T12:00:00.000Z");
    const confirmed: TestBooking = {
      ...base,
      ...confirmPatch,
      confirmed_by: confirmPatch.confirmed_by ?? null,
      confirmed_at: confirmPatch.confirmed_at ?? null,
    };
    expect(confirmed.amount_paid).toBe(70);

    let state: AdminOutcomeState<TestBooking> | undefined = {
      bookings: [confirmed],
      settings: {},
    };
    const patches: BookingOutcomePatch[] = [];

    // 1. Cancel clears amount_paid to 0 along with confirmed_by / confirmed_at.
    const previousSnapshot = {
      status: confirmed.status,
      confirmed_by: confirmed.confirmed_by,
      confirmed_at: confirmed.confirmed_at,
      amount_paid: confirmed.amount_paid ?? 0,
    };
    await applyOutcomeChange({
      id: confirmed.id,
      outcome: "cancelled",
      settingKey: "app_booking_outcomes_json",
      outcomes: {},
      previousSettings: undefined,
      previousBooking: confirmed,
      setState: (updater) => {
        state = updater(state);
      },
      persistBooking: async (_id, patch) => {
        patches.push(patch);
      },
      persistSettings: async () => undefined,
      onReload: () => undefined,
    });

    const cancelled = state!.bookings[0];
    expect(cancelled.status).toBe("cancelled");
    expect(cancelled.amount_paid).toBe(0);
    expect(depositPaid(cancelled)).toBe(false);
    expect(moneyOf(cancelled, "cancelled").collected).toBe(0);

    // 2. Undo restores status, confirmed_by, confirmed_at, and amount_paid = 70.
    await applyOutcomeChange({
      id: confirmed.id,
      outcome: undefined,
      restore: previousSnapshot,
      settingKey: "app_booking_outcomes_json",
      outcomes: JSON.parse(state!.settings.app_booking_outcomes_json) as Outcomes,
      previousSettings: state!.settings.app_booking_outcomes_json,
      previousBooking: cancelled,
      setState: (updater) => {
        state = updater(state);
      },
      persistBooking: async (_id, patch) => {
        patches.push(patch);
      },
      persistSettings: async () => undefined,
      onReload: () => undefined,
    });

    const undone = state!.bookings[0];
    expect(undone.status).toBe("confirmed");
    expect(undone.amount_paid).toBe(70);
    expect(depositPaid(undone)).toBe(true);
    expect(moneyOf(undone, "confirmed").collected).toBe(70);
    expect(balanceOf(undone, "confirmed")).toBe(0);

    // 3. Cancel again, then Reopen without a restore snapshot returns pending_deposit with amount_paid = 0 (not split).
    await applyOutcomeChange({
      id: confirmed.id,
      outcome: "cancelled",
      settingKey: "app_booking_outcomes_json",
      outcomes: {},
      previousSettings: state!.settings.app_booking_outcomes_json,
      previousBooking: undone,
      setState: (updater) => {
        state = updater(state);
      },
      persistBooking: async (_id, patch) => {
        patches.push(patch);
      },
      persistSettings: async () => undefined,
      onReload: () => undefined,
    });
    await applyOutcomeChange({
      id: confirmed.id,
      outcome: undefined,
      settingKey: "app_booking_outcomes_json",
      outcomes: JSON.parse(state!.settings.app_booking_outcomes_json) as Outcomes,
      previousSettings: state!.settings.app_booking_outcomes_json,
      previousBooking: state!.bookings[0],
      setState: (updater) => {
        state = updater(state);
      },
      persistBooking: async (_id, patch) => {
        patches.push(patch);
      },
      persistSettings: async () => undefined,
      onReload: () => undefined,
    });

    const reopened = state!.bookings[0];
    expect(reopened.status).toBe("pending_deposit");
    expect(reopened.amount_paid).toBe(0);
    expect(depositPaid(reopened)).toBe(false);
    expect(moneyOf(reopened, "pending").collected).toBe(0);
    expect(balanceOf(reopened, "pending")).toBe(70);
  });

  test("legacy cancelled row with stale positive amount_paid shows unpaid while cancelled and restores confirmed on reopen", () => {
    const legacyCancelled = makeBooking({
      status: "cancelled",
      confirmed_by: null,
      confirmed_at: null,
      amount_paid: 70,
    });
    expect(depositPaid(legacyCancelled)).toBe(false);
    expect(buildOutcomePatch(undefined, legacyCancelled)).toEqual({ status: "confirmed" });

    // Even if a stale row somehow had pending_deposit + positive amount_paid, checkout refuses duplicate charge.
    const verdict = evaluateCheckout({
      booking: {
        service_name: legacyCancelled.service_name,
        deposit_amount: legacyCancelled.deposit_amount,
        estimated_total: legacyCancelled.estimated_total,
        status: "pending_deposit",
        notes: legacyCancelled.notes,
        amount_paid: 70,
      },
      paymentChoice: "deposit",
      gate: { approvePricing: true, connectStripe: true },
      menu: [
        {
          key: "retwist",
          name: "Retwist + Style",
          exactPrice: 70,
          minPrice: 70,
          deposit: 20,
          addOns: [],
        },
      ],
    });
    expect(verdict.ok).toBe(false);
    if (!verdict.ok) {
      expect(verdict.reason).toBe("already_paid");
    }
  });

  test("reverts amount_paid on public.bookings if saveSettings fails after updateBooking succeeds", async () => {
    const confirmed = makeBooking({ amount_paid: 70 });
    let state: AdminOutcomeState<TestBooking> | undefined = {
      bookings: [confirmed],
      settings: {},
    };
    const patches: BookingOutcomePatch[] = [];

    await expect(
      applyOutcomeChange({
        id: confirmed.id,
        outcome: "cancelled",
        settingKey: "app_booking_outcomes_json",
        outcomes: {},
        previousSettings: undefined,
        previousBooking: confirmed,
        setState: (updater) => {
          state = updater(state);
        },
        persistBooking: async (_id, patch) => {
          patches.push(patch);
        },
        persistSettings: async () => {
          throw new Error("site_settings write failed");
        },
        onReload: () => undefined,
      }),
    ).rejects.toThrow("site_settings write failed");

    expect(patches).toEqual([
      { status: "cancelled", confirmed_by: null, confirmed_at: null, amount_paid: 0 },
      {
        status: "confirmed",
        confirmed_by: "faith@example.com",
        confirmed_at: "2026-12-21T12:00:00.000Z",
        amount_paid: 70,
      },
    ]);
    expect(state!.bookings[0]).toEqual(confirmed);
  });
});
