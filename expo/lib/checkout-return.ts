// Pure helpers for Stripe Checkout return verification on /book?checkout=success&booking=<id>.
// Persists the guest bookingAccessToken in browser sessionStorage before redirecting to Stripe,
// and polls the read-only booking-payment-status Edge Function so /book never shows a confirmed
// banner from raw URL query parameters alone.

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STORAGE_PREFIX = "faith_booking_access_token:";

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface PaymentStatusResponse {
  bookingId: string;
  status: string;
  paid: boolean;
  paymentChoice: "deposit" | "full" | null;
  amountPaidCents: number | null;
  paidAt: string | null;
  slotConflict: boolean;
}

export type CheckoutReturnState = "idle" | "checking" | "confirmed" | "slot_conflict" | "unverified";

export function isValidBookingId(value: string | undefined | null): value is string {
  return typeof value === "string" && UUID_RE.test(value.trim());
}

export function guestBookingTokenKey(bookingId: string): string {
  return `${STORAGE_PREFIX}${bookingId.trim().toLowerCase()}`;
}

export function saveGuestBookingToken(
  storage: StorageLike | null | undefined,
  bookingId: string,
  token: string | undefined,
): void {
  if (!storage || !isValidBookingId(bookingId) || !token) return;
  try {
    storage.setItem(guestBookingTokenKey(bookingId), token);
  } catch {
    // Ignore storage quota or private-mode errors.
  }
}

export function readGuestBookingToken(
  storage: StorageLike | null | undefined,
  bookingId: string,
): string | undefined {
  if (!storage || !isValidBookingId(bookingId)) return undefined;
  try {
    const value = storage.getItem(guestBookingTokenKey(bookingId));
    return value && value.trim().length > 0 ? value.trim() : undefined;
  } catch {
    return undefined;
  }
}

export function clearGuestBookingToken(
  storage: StorageLike | null | undefined,
  bookingId: string,
): void {
  if (!storage || !isValidBookingId(bookingId)) return;
  try {
    storage.removeItem(guestBookingTokenKey(bookingId));
  } catch {
    // Ignore storage errors on teardown.
  }
}

export function resolvePaymentStatusState(res: PaymentStatusResponse | null | undefined): "confirmed" | "slot_conflict" | "pending" {
  if (!res) return "pending";
  if (res.slotConflict) return "slot_conflict";
  if (res.status === "confirmed") return "confirmed";
  return "pending";
}

export async function pollCheckoutReturn(input: {
  bookingId: string | undefined;
  bookingAccessToken?: string;
  fetchStatus: (args: { bookingId: string; bookingAccessToken?: string }) => Promise<PaymentStatusResponse | null>;
  onState: (state: CheckoutReturnState) => void;
  onTerminal?: (state: "confirmed" | "slot_conflict" | "unverified") => void;
  maxAttempts?: number;
  intervalMs?: number;
  sleep?: (ms: number) => Promise<void>;
  isCancelled?: () => boolean;
}): Promise<CheckoutReturnState> {
  const cancelled = input.isCancelled ?? (() => false);
  const bookingId = typeof input.bookingId === "string" ? input.bookingId.trim() : "";

  if (!isValidBookingId(bookingId)) {
    if (!cancelled()) {
      input.onState("unverified");
      input.onTerminal?.("unverified");
    }
    return "unverified";
  }

  const maxAttempts = Math.max(1, input.maxAttempts ?? 6);
  const intervalMs = Math.max(0, input.intervalMs ?? 1500);
  const sleep = input.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  if (!cancelled()) input.onState("checking");

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (cancelled()) return "checking";

    let res: PaymentStatusResponse | null = null;
    try {
      res = await input.fetchStatus({
        bookingId,
        ...(input.bookingAccessToken ? { bookingAccessToken: input.bookingAccessToken } : {}),
      });
    } catch {
      res = null;
    }

    if (cancelled()) return "checking";

    // Unauthorized, missing booking, or server error: stop polling and never show confirmed.
    if (res === null) {
      input.onState("unverified");
      input.onTerminal?.("unverified");
      return "unverified";
    }

    const resolved = resolvePaymentStatusState(res);
    if (resolved === "confirmed" || resolved === "slot_conflict") {
      input.onState(resolved);
      input.onTerminal?.(resolved);
      return resolved;
    }

    if (attempt < maxAttempts && intervalMs > 0) {
      await sleep(intervalMs);
    }
  }

  if (!cancelled()) {
    input.onState("unverified");
    input.onTerminal?.("unverified");
  }
  return "unverified";
}
