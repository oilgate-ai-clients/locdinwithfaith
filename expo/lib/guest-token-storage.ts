import type { StorageLike } from "./checkout-return";

/** Native fallback: browser sessionStorage is only available on web (*.web.ts). */
export function getGuestTokenStorage(): StorageLike | undefined {
  return undefined;
}
