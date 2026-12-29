// Pure checkout response and booking status mirror error helpers (zero React Native / Supabase client imports).

export const BOOKING_STATUS_MIRROR_WARNING =
  "Outcome saved for the studio, but the client's booking status could not be updated. Clients may not see this change until the booking status is updated.";

export interface CheckoutSessionResult {
  mode: "stripe_redirect" | "pending_setup" | "error";
  url?: string;
  sessionId?: string;
  message?: string;
}

const CHECKOUT_ERROR_FALLBACK =
  "Online card checkout could not be started right now. Your booking request is saved with Faith - no card was charged.";

interface CheckoutInvokeErrorLike {
  message?: string;
  context?: {
    status?: number;
    clone?: () => { json: () => Promise<unknown> };
    json?: () => Promise<unknown>;
  };
}

/** Maps a create-booking-checkout invoke response into a typed CheckoutSessionResult, preserving real errors. */
export async function resolveCheckoutInvokeResult(data: unknown, error: unknown): Promise<CheckoutSessionResult> {
  if (error) {
    const err = error as CheckoutInvokeErrorLike;
    const status = typeof err.context?.status === "number" ? err.context.status : undefined;
    let body: { message?: unknown; error?: unknown } | null = null;
    if (err.context) {
      try {
        const reader = typeof err.context.clone === "function" ? err.context.clone() : err.context;
        if (typeof reader.json === "function") {
          const parsed = await reader.json();
          if (parsed && typeof parsed === "object") body = parsed as { message?: unknown; error?: unknown };
        }
      } catch {
        // Non-JSON error body; fall back to status-based plain copy below.
      }
    }
    if (typeof body?.message === "string" && body.message.trim()) {
      return { mode: "error", message: body.message.trim() };
    }
    if (status === 409) {
      return { mode: "error", message: "This booking is no longer awaiting payment. Your request is saved with Faith - no card was charged." };
    }
    if (status === 401 || status === 403) {
      return { mode: "error", message: "We could not verify this booking for online checkout. Your request is saved with Faith - no card was charged." };
    }
    return { mode: "error", message: CHECKOUT_ERROR_FALLBACK };
  }
  const res = data as Partial<CheckoutSessionResult> | null;
  if (res?.mode === "error") {
    return { mode: "error", message: res.message || CHECKOUT_ERROR_FALLBACK };
  }
  if (res?.url && typeof res.url === "string") {
    return { mode: "stripe_redirect", url: res.url, sessionId: res.sessionId };
  }
  return {
    mode: "pending_setup",
    message: res?.message || "Online card checkout is not live yet. Your booking request is saved - no card was charged.",
  };
}
