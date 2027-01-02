import { type Booking, type Outcome, type Outcomes, paymentChoiceOf } from "./bookings";

export interface BookingOutcomeFields {
  status: string;
  confirmed_by: string | null;
  confirmed_at: string | null;
  amount_paid?: number | null;
}

export interface BookingOutcomePatch {
  status: string;
  confirmed_by?: string | null;
  confirmed_at?: string | null;
  amount_paid?: number | null;
}

/**
 * Builds the authoritative `public.bookings` patch for confirming a booking from any Admin screen,
 * keeping `status`, `confirmed_by`, `confirmed_at`, and `amount_paid` aligned.
 */
export function buildConfirmPatch(
  booking: Pick<Booking, "payment_choice" | "notes" | "estimated_total" | "deposit_amount">,
  confirmedBy: string | null | undefined,
  nowIso: string = new Date().toISOString(),
): BookingOutcomePatch & { amount_paid: number } {
  const rawPaid =
    paymentChoiceOf(booking) === "full"
      ? Number(booking.estimated_total ?? 0)
      : Number(booking.deposit_amount);
  const paidAmount = Number.isFinite(rawPaid) && rawPaid > 0 ? rawPaid : 0;
  return {
    status: "confirmed",
    confirmed_by: confirmedBy ?? null,
    confirmed_at: nowIso,
    amount_paid: paidAmount,
  };
}

export interface AdminOutcomeState<TBooking extends { id: string } & BookingOutcomeFields> {
  bookings: TBooking[];
  settings: Record<string, string>;
}

/**
 * Computes the authoritative `public.bookings` patch for an admin outcome change.
 * - Cancelling or declining sets `status = 'cancelled'`, clears `confirmed_by`/`confirmed_at`,
 *   and resets `amount_paid` to `0` so `booking_busy_intervals` frees the slot, Stripe checkout
 *   refuses payment, and `depositPaid` and client views stay accurate.
 * - Completing or marking no-show preserves `confirmed_by`/`confirmed_at`/`amount_paid`.
 * - Undoing/reopening restores the explicit prior snapshot when given, or falls back to
 *   `confirmed` / `pending_deposit` based on `confirmed_at` or positive `amount_paid`.
 */
export function buildOutcomePatch(
  outcome: Outcome | undefined,
  previousBooking: BookingOutcomeFields | undefined,
  restore?: BookingOutcomeFields,
): BookingOutcomePatch {
  if (restore) {
    return {
      status: restore.status,
      confirmed_by: restore.confirmed_by,
      confirmed_at: restore.confirmed_at,
      ...(restore.amount_paid !== undefined ? { amount_paid: restore.amount_paid } : {}),
    };
  }
  if (outcome === "cancelled") {
    return {
      status: "cancelled",
      confirmed_by: null,
      confirmed_at: null,
      amount_paid: 0,
    };
  }
  if (outcome) {
    return { status: outcome };
  }
  const previousPaid = Number(previousBooking?.amount_paid ?? 0);
  return {
    status:
      previousBooking?.confirmed_at || (Number.isFinite(previousPaid) && previousPaid > 0)
        ? "confirmed"
        : "pending_deposit",
  };
}

export interface ApplyOutcomeOptions<TBooking extends { id: string } & BookingOutcomeFields> {
  id: string;
  outcome: Outcome | undefined;
  restore?: BookingOutcomeFields;
  settingKey: string;
  outcomes: Outcomes;
  previousSettings: string | undefined;
  previousBooking: TBooking | undefined;
  setState: (updater: (prev: AdminOutcomeState<TBooking> | undefined) => AdminOutcomeState<TBooking> | undefined) => void;
  persistBooking: (id: string, patch: BookingOutcomePatch) => Promise<void>;
  persistSettings: (values: Record<string, string>) => Promise<void>;
  onReload: () => void;
  nowIso?: string;
}

/**
 * Coordinates an optimistic UI update with authoritative persistence to `public.bookings` FIRST,
 * followed by `app_booking_outcomes_json` in `site_settings`. Never swallows database errors:
 * rolls back local state (and reverts `public.bookings` if `site_settings` fails after booking
 * update) before rethrowing so the caller can show an error toast.
 */
export async function applyOutcomeChange<TBooking extends { id: string } & BookingOutcomeFields>(
  opts: ApplyOutcomeOptions<TBooking>,
): Promise<void> {
  const {
    id,
    outcome,
    restore,
    settingKey,
    outcomes,
    previousSettings,
    previousBooking,
    setState,
    persistBooking,
    persistSettings,
    onReload,
    nowIso = new Date().toISOString(),
  } = opts;

  const nextOutcomes: Outcomes = { ...outcomes };
  if (outcome) nextOutcomes[id] = { outcome, at: nowIso };
  else delete nextOutcomes[id];
  const serialized = JSON.stringify(nextOutcomes);
  const bookingPatch = buildOutcomePatch(outcome, previousBooking, restore);

  setState((prev) => {
    if (!prev) return prev;
    return {
      ...prev,
      settings: { ...prev.settings, [settingKey]: serialized },
      bookings: prev.bookings.map((b) => (b.id === id ? { ...b, ...bookingPatch } : b)),
    };
  });

  let bookingPersisted = false;
  try {
    await persistBooking(id, bookingPatch);
    bookingPersisted = true;
    await persistSettings({ [settingKey]: serialized });
    onReload();
  } catch (err) {
    if (bookingPersisted && previousBooking) {
      await persistBooking(id, {
        status: previousBooking.status,
        confirmed_by: previousBooking.confirmed_by,
        confirmed_at: previousBooking.confirmed_at,
        ...(previousBooking.amount_paid !== undefined ? { amount_paid: previousBooking.amount_paid } : {}),
      }).catch(() => undefined);
    }
    setState((prev) => {
      if (!prev) return prev;
      const restoredSettings = { ...prev.settings };
      if (previousSettings === undefined) delete restoredSettings[settingKey];
      else restoredSettings[settingKey] = previousSettings;
      return {
        ...prev,
        settings: restoredSettings,
        bookings: previousBooking
          ? prev.bookings.map((b) => (b.id === id ? previousBooking : b))
          : prev.bookings,
      };
    });
    throw err;
  }
}
