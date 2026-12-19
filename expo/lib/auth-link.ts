// What a sign-in link or a returning Google sign-in carries back to the app, read from its address.

export type AuthLink =
  | { kind: "none" }
  | { kind: "tokens"; accessToken: string; refreshToken: string }
  | { kind: "code"; code: string }
  | { kind: "hash"; tokenHash: string; type: EmailLinkType }
  | { kind: "problem"; code: string };

const EMAIL_LINK_TYPES = ["magiclink", "signup", "email", "invite", "recovery", "email_change"] as const;
export type EmailLinkType = (typeof EMAIL_LINK_TYPES)[number];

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
export function readAuthLink(url: string): AuthLink {
  const hashAt = url.indexOf("#");
  const beforeHash = hashAt < 0 ? url : url.slice(0, hashAt);
  const queryAt = beforeHash.indexOf("?");
  const values = pairs(queryAt < 0 ? "" : beforeHash.slice(queryAt + 1));
  for (const [key, value] of pairs(hashAt < 0 ? "" : url.slice(hashAt + 1))) values.set(key, value);

  const problem = values.get("error_code") || values.get("error");
  if (problem) return { kind: "problem", code: problem };
  const accessToken = values.get("access_token");
  const refreshToken = values.get("refresh_token");
  if (accessToken && refreshToken) return { kind: "tokens", accessToken, refreshToken };
  const tokenHash = values.get("token_hash");
  const type = EMAIL_LINK_TYPES.find((t) => t === values.get("type"));
  if (tokenHash && type) return { kind: "hash", tokenHash, type };
  const code = values.get("code");
  if (code) return { kind: "code", code };
  return { kind: "none" };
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
