// Pure NOCA log-redaction helper for Supabase Edge Functions and unit tests.
// Scrubs secrets (Stripe keys, Bearer tokens, JWTs) and customer PII (emails, phone numbers)
// and extracts bounded, safe error summaries so raw exception payloads never enter logs.

export const MAX_LOG_MESSAGE_LENGTH = 300;
const MAX_LOG_NAME_LENGTH = 64;
const MAX_LOG_TAG_LENGTH = 64;

const BEARER_TOKEN_RE = /\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi;
const JWT_TOKEN_RE = /\beyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\b/g;
const STRIPE_KEY_RE = /\b(?:sk|rk|whsec)_[A-Za-z0-9_*]{6,}(?![A-Za-z0-9_*])/g;
const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const PHONE_E164_RE = /(?<![A-Za-z0-9-])\+\d{10,15}(?![A-Za-z0-9-])/g;
const PHONE_FORMATTED_RE = /(?<![A-Za-z0-9-])(?:\+\d{1,3}[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]?\d{3}[\s.-]?\d{4}(?![A-Za-z0-9-])/g;

function normalizeWhitespace(text: string): string {
  return text.replace(/[\r\n\t]+/g, " ").replace(/\s{2,}/g, " ").trim();
}

function truncateText(text: string, maxLength: number): string {
  if (maxLength <= 0) return "";
  if (text.length <= maxLength) return text;
  if (maxLength <= 3) return text.slice(0, maxLength);
  return `${text.slice(0, maxLength - 3)}...`;
}

/**
 * Redacts Stripe keys, Bearer/JWT tokens, emails, and phone numbers from a string
 * and bounds the result to `maxLength` characters.
 */
export function redactLogText(input: unknown, maxLength = MAX_LOG_MESSAGE_LENGTH): string {
  if (input === null || input === undefined) return "";
  let raw: string;
  try {
    raw = typeof input === "string" ? input : String(input);
  } catch {
    return "[unprintable]";
  }

  // Cap pre-redaction window generously above maxLength so tokens within the kept prefix
  // are matched in full while avoiding excessive work on huge payloads.
  const scanLimit = Math.max(maxLength * 4, 2048);
  const bounded = raw.length > scanLimit ? raw.slice(0, scanLimit) : raw;

  const scrubbed = normalizeWhitespace(bounded)
    .replace(BEARER_TOKEN_RE, "Bearer [REDACTED_TOKEN]")
    .replace(JWT_TOKEN_RE, "[REDACTED_JWT]")
    .replace(STRIPE_KEY_RE, "[REDACTED_STRIPE_KEY]")
    .replace(EMAIL_RE, "[REDACTED_EMAIL]")
    .replace(PHONE_E164_RE, "[REDACTED_PHONE]")
    .replace(PHONE_FORMATTED_RE, "[REDACTED_PHONE]");

  return truncateText(scrubbed, maxLength);
}

function safeReadStringProp(obj: Record<string, unknown>, key: string): string | null {
  try {
    const val = obj[key];
    return typeof val === "string" && val.trim().length > 0 ? val : null;
  } catch {
    return null;
  }
}

export interface SafeErrorSummary {
  name: string;
  message: string;
}

/**
 * Safely extracts a bounded, redacted `{ name, message }` summary from any thrown value
 * without throwing on circular objects, non-Error values, or throwing property getters.
 */
export function summarizeErrorForLog(err: unknown, maxLength = MAX_LOG_MESSAGE_LENGTH): SafeErrorSummary {
  try {
    if (err instanceof Error) {
      let rawName = "Error";
      let rawMessage = "";
      try {
        if (typeof err.name === "string" && err.name.trim().length > 0) rawName = err.name;
      } catch {
        rawName = "Error";
      }
      try {
        if (typeof err.message === "string") rawMessage = err.message;
      } catch {
        rawMessage = "[unreadable error message]";
      }
      return {
        name: redactLogText(rawName, MAX_LOG_NAME_LENGTH) || "Error",
        message: redactLogText(rawMessage, maxLength) || "[empty error message]",
      };
    }

    if (typeof err === "string") {
      return {
        name: "UnknownError",
        message: redactLogText(err, maxLength) || "[empty error message]",
      };
    }

    if (err && typeof err === "object") {
      const record = err as Record<string, unknown>;
      const rawName = safeReadStringProp(record, "name") ?? "UnknownError";
      let rawMessage = safeReadStringProp(record, "message");
      if (!rawMessage) {
        try {
          const nested = record.error;
          if (nested && typeof nested === "object") {
            rawMessage = safeReadStringProp(nested as Record<string, unknown>, "message");
          }
        } catch {
          rawMessage = null;
        }
      }
      return {
        name: redactLogText(rawName, MAX_LOG_NAME_LENGTH) || "UnknownError",
        message: rawMessage ? redactLogText(rawMessage, maxLength) : "[non-error object]",
      };
    }

    if (err === null || err === undefined) {
      return { name: "UnknownError", message: "[empty error]" };
    }

    return {
      name: "UnknownError",
      message: redactLogText(err, maxLength) || "[unknown error]",
    };
  } catch {
    return { name: "UnknownError", message: "[unreadable error]" };
  }
}

export interface StripeFailureLogEntry {
  status: number;
  type: string | null;
  code: string | null;
  message: string;
}

/**
 * Builds a structured, redacted log object for failed Stripe Checkout API responses.
 */
export function buildStripeFailureLog(input: {
  status: number;
  error?: { type?: unknown; code?: unknown; message?: unknown } | null;
}): StripeFailureLogEntry {
  const errObj = input.error && typeof input.error === "object" ? input.error : null;
  const rawType = errObj && typeof errObj.type === "string" ? redactLogText(errObj.type, MAX_LOG_TAG_LENGTH) : "";
  const rawCode = errObj && typeof errObj.code === "string" ? redactLogText(errObj.code, MAX_LOG_TAG_LENGTH) : "";
  const rawMessage = errObj && typeof errObj.message === "string" ? redactLogText(errObj.message, MAX_LOG_MESSAGE_LENGTH) : "";

  return {
    status: input.status,
    type: rawType || null,
    code: rawCode || null,
    message: rawMessage || "Stripe did not return a checkout session URL",
  };
}

/**
 * Builds a structured, redacted log object for exceptions thrown while calling Stripe.
 */
export function buildStripeExceptionLog(err: unknown): SafeErrorSummary {
  return summarizeErrorForLog(err, MAX_LOG_MESSAGE_LENGTH);
}
