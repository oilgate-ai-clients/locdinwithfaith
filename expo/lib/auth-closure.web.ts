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
  if (typeof window !== "undefined") {
    for (const key of AUTH_SESSION_STORAGE_KEYS) {
      try {
        window.localStorage.removeItem(key);
      } catch {
        // ignore storage errors
      }
    }
  }
  try {
    await AsyncStorage.multiRemove([...AUTH_SESSION_STORAGE_KEYS]);
  } catch {
    // ignore AsyncStorage errors
  }
}

export function broadcastSignOutClosure(): void {
  try {
    if (typeof BroadcastChannel === "function") {
      const channel = new BroadcastChannel(AUTH_CLOSURE_CHANNEL);
      channel.postMessage({ type: "sign-out", at: Date.now() });
      channel.close();
    }
  } catch {
    // ignore BroadcastChannel errors
  }
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(AUTH_SIGNOUT_TOMBSTONE_KEY, String(Date.now()));
    } catch {
      // ignore storage errors
    }
  }
}

export function subscribeWebAuthClosure(handlers: {
  onRemoteSignOut: () => void;
  onPageShowPersisted: () => void;
}): () => void {
  if (typeof window === "undefined") return () => {};

  let channel: BroadcastChannel | null = null;
  const onMessage = (event: MessageEvent) => {
    const data = event?.data as { type?: string } | null | undefined;
    if (data?.type === "sign-out") {
      handlers.onRemoteSignOut();
    }
  };
  try {
    if (typeof BroadcastChannel === "function") {
      channel = new BroadcastChannel(AUTH_CLOSURE_CHANNEL);
      channel.addEventListener("message", onMessage);
    }
  } catch {
    channel = null;
  }

  const onStorage = (event: StorageEvent) => {
    if (shouldTriggerSignOutForStorageKey(event.key, event.newValue)) {
      handlers.onRemoteSignOut();
    }
  };

  const onPageShow = (event: PageTransitionEvent) => {
    if (event.persisted) {
      handlers.onPageShowPersisted();
    }
  };

  window.addEventListener("storage", onStorage);
  window.addEventListener("pageshow", onPageShow);

  return () => {
    if (channel) {
      channel.removeEventListener("message", onMessage);
      channel.close();
    }
    window.removeEventListener("storage", onStorage);
    window.removeEventListener("pageshow", onPageShow);
  };
}
