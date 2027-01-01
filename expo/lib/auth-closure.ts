import AsyncStorage from "@react-native-async-storage/async-storage";

export const AUTH_CLOSURE_CHANNEL = "faith-auth-closure";
export const AUTH_SIGNOUT_TOMBSTONE_KEY = "faith-auth-signout-at";
export const AUTH_SESSION_STORAGE_KEYS = [
  "faith-studio-auth",
  "sb-ibialnlmhcdinleajkud-auth-token",
] as const;
export const SIGNOUT_TIMEOUT_MS = 4000;

export function shouldTriggerSignOutForStorageKey(key: string | null, newValue: string | null): boolean {
  if (key === null) return true;
  if (key.endsWith("-code-verifier")) return false;
  if (key === AUTH_SIGNOUT_TOMBSTONE_KEY) return Boolean(newValue);
  if (key === "faith-studio-auth" || key === "sb-ibialnlmhcdinleajkud-auth-token") {
    return !newValue;
  }
  return false;
}

export async function clearAuthStorageFallback(): Promise<void> {
  try {
    await AsyncStorage.multiRemove([...AUTH_SESSION_STORAGE_KEYS]);
  } catch {
    // ignore storage errors on sign-out fallback
  }
}

export function broadcastSignOutClosure(): void {
  // Native platforms have no same-origin browser tabs.
}

export function subscribeWebAuthClosure(_handlers: {
  onRemoteSignOut: () => void;
  onPageShowPersisted: () => void;
}): () => void {
  return () => {};
}
