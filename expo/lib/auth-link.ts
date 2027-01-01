// What a sign-in link or a returning Google sign-in carries back to the app, read from its address.

export type AuthLink =
  | { kind: "none" }
  | { kind: "code"; code: string }
  | { kind: "hash"; tokenHash: string; type: EmailLinkType }
  | { kind: "problem"; code: string };

const EMAIL_LINK_TYPES = ["magiclink", "signup", "email", "invite", "recovery", "email_change"] as const;
export type EmailLinkType = (typeof EMAIL_LINK_TYPES)[number];

const SENSITIVE_AUTH_PARAMS = new Set([
  "access_token",
  "refresh_token",
  "provider_token",
  "provider_refresh_token",
  "expires_in",
  "expires_at",
  "token_type",
  "code",
  "state",
  "token_hash",
  "type",
  "error",
  "error_code",
  "error_description",
]);

function pairs(part: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const piece of part.split("&")) {
    if (!piece) continue;
    const at = piece.indexOf("=");
    const key = at < 0 ? piece : piece.slice(0, at);
    const raw = at < 0 ? "" : piece.slice(at + 1);
    try {
      found.set(decodeURIComponent(key), decodeURIComponent(raw.replace(/\+/g, " ")));
    } catch {
      found.set(key, raw);
    }
  }
  return found;
}

/** Reads both the part after `?` and the part after `#`; Supabase uses either, depending on the kind of link. */
export function readAuthLink(url: string, options?: { expectedState?: string }): AuthLink {
  const hashAt = url.indexOf("#");
  const beforeHash = hashAt < 0 ? url : url.slice(0, hashAt);
  const queryAt = beforeHash.indexOf("?");
  const values = pairs(queryAt < 0 ? "" : beforeHash.slice(queryAt + 1));
  for (const [key, value] of pairs(hashAt < 0 ? "" : url.slice(hashAt + 1))) values.set(key, value);

  const problem = values.get("error_code") || values.get("error");
  if (problem) return { kind: "problem", code: problem };
  const tokenHash = values.get("token_hash");
  const type = EMAIL_LINK_TYPES.find((t) => t === values.get("type"));
  if (tokenHash && type) return { kind: "hash", tokenHash, type };
  const code = values.get("code");
  if (code) {
    if (values.has("state")) {
      const state = (values.get("state") ?? "").trim();
      if (!state) return { kind: "problem", code: "invalid_state" };
      if (options?.expectedState !== undefined && state !== options.expectedState) {
        return { kind: "problem", code: "invalid_state" };
      }
    }
    return { kind: "code", code };
  }
  return { kind: "none" };
}

/** Removes sensitive auth callback parameters from both query string and hash fragment, preserving other params. */
export function stripAuthCallbackParams(url: string): string {
  try {
    const parsed = new URL(url);
    let changed = false;
    let nextHash: string | undefined;

    for (const key of Array.from(parsed.searchParams.keys())) {
      if (SENSITIVE_AUTH_PARAMS.has(key)) {
        parsed.searchParams.delete(key);
        changed = true;
      }
    }

    if (parsed.hash.startsWith("#")) {
      const rawHash = parsed.hash.slice(1);
      const hashPairs = pairs(rawHash);
      const hasSensitiveHash = Array.from(hashPairs.keys()).some((key) => SENSITIVE_AUTH_PARAMS.has(key));
      if (hasSensitiveHash) {
        const kept = rawHash
          .split("&")
          .filter((piece) => {
            if (!piece) return false;
            const at = piece.indexOf("=");
            const rawKey = at < 0 ? piece : piece.slice(0, at);
            let key = rawKey;
            try {
              key = decodeURIComponent(rawKey);
            } catch {
              // Keep undecodable key as-is.
            }
            return !SENSITIVE_AUTH_PARAMS.has(key);
          })
          .join("&");
        nextHash = kept ? `#${kept}` : "";
        changed = true;
      }
    }

    if (!changed) return url;
    const serialized = parsed.toString();
    if (nextHash === undefined) return serialized;
    const hashAt = serialized.indexOf("#");
    const withoutHash = hashAt < 0 ? serialized : serialized.slice(0, hashAt);
    return `${withoutHash}${nextHash}`;
  } catch {
    return url;
  }
}

/** The code as the person typed or pasted it, digits only. */
export function cleanCode(input: string): string {
  return input.replace(/\D/g, "");
}

/** Supabase sends 6 digits unless the studio chose a longer code (up to 10). */
export function codeLooksComplete(input: string): boolean {
  const digits = cleanCode(input);
  return digits.length >= 6 && digits.length <= 10;
}

export function emailLooksRight(input: string): boolean {
  return /^\S+@\S+\.\S+$/.test(input.trim());
}
