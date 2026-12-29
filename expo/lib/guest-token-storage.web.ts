import type { StorageLike } from "./checkout-return";

declare const window: { sessionStorage?: StorageLike } | undefined;

/** Web browser sessionStorage for persisting guest bookingAccessToken across Stripe Checkout redirects. */
export function getGuestTokenStorage(): StorageLike | undefined {
  if (typeof window === "undefined") return undefined;
  return window.sessionStorage;
}
