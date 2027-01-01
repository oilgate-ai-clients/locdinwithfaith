// Testable handler for send-booking-notification Edge Function.
// - Accepts `{ bookingId, type, turnstileToken, bookingAccessToken }` (never trusts client recipient email/phone/opt-ins or dollar amounts)
// - `booking_received` enforces booking ownership (owner JWT, guest bookingAccessToken, or studio admin), fail-closed Turnstile for guests, per-IP rate limits, and atomic single claim
//   Production setup: configure `TURNSTILE_SECRET_KEY` in Supabase Edge Function secrets and
//   `EXPO_PUBLIC_TURNSTILE_SITE_KEY` in production client builds so Turnstile verification is enforced.
// - All other types require a verified `is_studio_admin()` JWT
// - Derives displayed pricing from SERVER_MENU + site_settings for `booking_received`, and uses saved booking amounts for studio-sent emails
// - Restricts SMS to valid US/Canada NANP (+1) numbers unless sms_notifications_live is explicitly set to "false"

import { authorizeBookingCaller, extractBearerToken, isMissingTokenColumnError } from "../_shared/booking-auth.ts";
import { deriveNotificationQuote, deriveSavedBookingQuote, normalizeNanpPhone } from "../_shared/notification-guard.ts";
import { checkSlidingWindowRateLimit, rateLimitResponse } from "../_shared/rate-limit.ts";
import { buildEdgeHeaders, handleCorsPreflight, jsonResponse } from "../_shared/security-headers.ts";
import { buildEffectiveServerMenu, SERVER_MENU } from "../_shared/server-menu.ts";
import { completedVisit } from "../_shared/visit-status.ts";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ALLOWED_TYPES = new Set(["booking_received", "booking_confirmed", "paid_in_full", "tip_and_review", "reschedule"]);

// Minimal Supabase client shape used by this function so both the real SDK and in-memory test stubs conform.
export interface SupabaseClientLike {
  rpc(fn: string, params?: Record<string, unknown>): PromiseLike<{ data: unknown; error: unknown }>;
  // deno-lint-ignore no-explicit-any
  from(table: string): any;
  auth?: {
    getUser(jwt: string): PromiseLike<{ data: { user: { id?: string } | null } | null; error: unknown }>;
  };
}

export interface NotificationDeps {
  createClient: (url: string, key: string, options?: { global?: { headers?: Record<string, string> } }) => SupabaseClientLike;
  getEnv?: (key: string) => string;
  fetchFn?: typeof fetch;
  now?: () => number;
}

function defaultGetEnv(key: string): string {
  const denoEnv = (globalThis as { Deno?: { env?: { get(k: string): string | undefined } } }).Deno?.env;
  return denoEnv?.get(key) ?? "";
}

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch] ?? ch));
}

function fillTemplate(tpl: string, vars: Record<string, string>): string {
  return tpl.replace(/\{\{([a-z0-9_]+)\}\}/gi, (_m, k) => vars[k.toLowerCase()] ?? "");
}

function renderEmailHtml(params: {
  studioName: string;
  studioAddress: string;
  studioPhone: string;
  heading: string;
  body: string;
  serviceName: string;
  appointmentLabel: string;
  amountLine: string;
}): string {
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(params.heading)} · ${escapeHtml(params.studioName)}</title></head>
<body style="margin:0;background:#FDF6F9;color:#181014;font:16px/1.5 Arial,sans-serif">
  <div style="max-width:500px;margin:auto;padding:24px">
    <div style="background:#130E12;color:#FF9ECE;padding:22px;border-radius:14px 14px 0 0;font:bold 26px Georgia,serif">${escapeHtml(params.studioName)}</div>
    <div style="padding:22px;background:#FFFFFF;border-radius:0 0 14px 14px">
      <h1 style="margin:0 0 12px;font:bold 22px Georgia,serif;color:#181014">${escapeHtml(params.heading)}</h1>
      <p style="margin:0 0 16px">${escapeHtml(params.body)}</p>
      <div style="background:#FDF6F9;border:1px solid #FFE3EE;border-radius:10px;padding:14px;margin-bottom:16px">
        <div style="font-weight:bold;color:#9E1457">${escapeHtml(params.serviceName)}</div>
        <div>${escapeHtml(params.appointmentLabel)}</div>
        <div style="color:#5C4953;font-size:14px;margin-top:4px">${escapeHtml(params.amountLine)}</div>
      </div>
      <p style="color:#5C4953;font-size:14px;margin:0">Questions or need to adjust? Text us at ${escapeHtml(params.studioPhone)}.</p>
    </div>
    <p style="font-size:13px;color:#5C4953">${escapeHtml(params.studioName)}<br>${escapeHtml(params.studioAddress)}</p>
  </div>
</body>
</html>`;
}

export function extractClientIp(req: Request): string {
  const cfIp = req.headers.get("cf-connecting-ip")?.trim();
  if (cfIp) return cfIp;
  const xff = req.headers.get("x-forwarded-for");
  if (xff) {
    const hops = xff
      .split(",")
      .map((part) => part.trim())
      .filter((part) => part.length > 0);
    const rightmost = hops[hops.length - 1];
    if (rightmost) return rightmost;
  }
  const realIp = req.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  return "unknown";
}

export async function handleRequest(req: Request, deps: NotificationDeps): Promise<Response> {
  const getEnv = deps.getEnv ?? defaultGetEnv;
  if (req.method === "OPTIONS") return handleCorsPreflight(req, { getEnv });
  const json = (body: unknown, status = 200) => jsonResponse(req, body, status, { getEnv });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  let payload: { bookingId?: string; type?: string; turnstileToken?: string; bookingAccessToken?: string };
  try {
    payload = await req.json();
  } catch {
    return json({ error: "Invalid JSON body" }, 400);
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return json({ error: "Invalid JSON body" }, 400);
  }

  const bookingId = String(payload.bookingId ?? "").trim();
  const type = String(payload.type ?? "booking_received").trim();
  if (!UUID_RE.test(bookingId)) return json({ error: "Valid bookingId required" }, 400);
  if (!ALLOWED_TYPES.has(type)) return json({ error: "Unsupported notification type" }, 400);

  const fetchFn = deps.fetchFn ?? fetch;
  const nowMs = (deps.now ?? Date.now)();

  const supabaseUrl = getEnv("SUPABASE_URL");
  const supabaseAnonKey = getEnv("SUPABASE_ANON_KEY");
  const serviceKey = getEnv("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !supabaseAnonKey || !serviceKey) {
    return json({ error: "Server configuration incomplete" }, 500);
  }

  // Non-initial notifications require a verified studio admin JWT.
  if (type !== "booking_received") {
    const authHeader = req.headers.get("Authorization") ?? "";
    if (!authHeader.startsWith("Bearer ")) return json({ error: "Admin authentication required" }, 401);
    const caller = deps.createClient(supabaseUrl, supabaseAnonKey, { global: { headers: { Authorization: authHeader } } });
    const { data: isAdmin, error: isAdminErr } = await caller.rpc("is_studio_admin");
    if (isAdminErr || isAdmin !== true) return json({ error: "Studio admin access required" }, 403);
  }

  const adminClient = deps.createClient(supabaseUrl, serviceKey);
  let callerUserId: string | null = null;
  let isStudioAdmin = type !== "booking_received";

  // `booking_received` resolves caller identity, enforces fail-closed Turnstile for guests, and applies IP rate limits before DB claim or provider calls.
  if (type === "booking_received") {
    const bearerJwt = extractBearerToken(req.headers.get("Authorization"));
    if (bearerJwt) {
      if (adminClient.auth?.getUser) {
        const { data: authData, error: authErr } = await adminClient.auth.getUser(bearerJwt);
        if (!authErr && authData?.user?.id) {
          callerUserId = authData.user.id;
        }
      }
      const caller = deps.createClient(supabaseUrl, supabaseAnonKey, {
        global: { headers: { Authorization: `Bearer ${bearerJwt}` } },
      });
      const { data: isAdmin, error: isAdminErr } = await caller.rpc("is_studio_admin");
      if (!isAdminErr && isAdmin === true) isStudioAdmin = true;
    }

    if (!isStudioAdmin) {
      const clientIp = extractClientIp(req);

      if (!callerUserId) {
        const turnstileSecret = getEnv("TURNSTILE_SECRET_KEY").trim();
        const allowUnverifiedTurnstile = getEnv("ALLOW_UNVERIFIED_TURNSTILE").trim().toLowerCase() === "true";
        if (turnstileSecret) {
          const token = String(payload.turnstileToken ?? "").trim();
          if (!token) return json({ error: "Turnstile verification required" }, 403);
          try {
            const verifyParams = new URLSearchParams({ secret: turnstileSecret, response: token });
            if (clientIp !== "unknown") verifyParams.set("remoteip", clientIp);
            const verifyRes = await fetchFn("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
              method: "POST",
              headers: { "Content-Type": "application/x-www-form-urlencoded" },
              body: verifyParams.toString(),
            });
            const verifyJson = (await verifyRes.json().catch(() => ({}))) as { success?: boolean };
            if (!verifyRes.ok || verifyJson.success !== true) {
              return json({ error: "Turnstile verification failed" }, 403);
            }
          } catch {
            return json({ error: "Turnstile verification failed" }, 403);
          }
        } else if (!allowUnverifiedTurnstile) {
          return json({ error: "Turnstile verification is not configured" }, 503);
        }
      }

      const rateCheck = await checkSlidingWindowRateLimit({
        req,
        scope: "send_booking_notification",
        maxRequests: 5,
        windowSeconds: 15 * 60,
        rpcClient: adminClient,
        legacyNotificationFallback: true,
        nowMs,
      });
      if (!rateCheck.allowed) {
        return rateLimitResponse(
          buildEdgeHeaders(req, { getEnv }),
          rateCheck.retryAfterSeconds,
          "Too many notification requests. Please try again later.",
        );
      }
    }
  }

  const baseColumns =
    "id, user_id, client_name, client_email, client_phone, service_name, appointment_label, deposit_amount, estimated_total, status, notes, created_at, email_updates_opt_in, sms_updates_opt_in";
  const fullColumns = `${baseColumns}, booking_access_token_hash, booking_access_token_expires_at`;

  let { data: booking, error: bErr } = await adminClient
    .from("bookings")
    .select(fullColumns)
    .eq("id", bookingId)
    .maybeSingle();

  if (bErr && isMissingTokenColumnError(bErr)) {
    const legacy = await adminClient
      .from("bookings")
      .select(baseColumns)
      .eq("id", bookingId)
      .maybeSingle();
    bErr = legacy.error;
    booking = legacy.data
      ? { ...legacy.data, booking_access_token_hash: null, booking_access_token_expires_at: null }
      : null;
  }

  if (bErr || !booking) return json({ error: "Booking not found" }, 404);

  // Enforce booking ownership before claiming `received_notification_sent_at` or invoking Resend/Twilio.
  if (type === "booking_received" && !isStudioAdmin) {
    const authCheck = await authorizeBookingCaller({
      booking: {
        user_id: booking.user_id ?? null,
        booking_access_token_hash: booking.booking_access_token_hash ?? null,
        booking_access_token_expires_at: booking.booking_access_token_expires_at ?? null,
      },
      callerUserId,
      accessToken: typeof payload.bookingAccessToken === "string" ? payload.bookingAccessToken : null,
      nowMs,
    });
    if (!authCheck.ok) {
      return json({ error: authCheck.error }, authCheck.status);
    }
  }

  // Atomically claim `booking_received` delivery once within the 15-minute window.
  if (type === "booking_received") {
    const cutoffIso = new Date(nowMs - 15 * 60_000).toISOString();
    const { data: claimed, error: claimErr } = await adminClient
      .from("bookings")
      .update({ received_notification_sent_at: new Date(nowMs).toISOString() })
      .eq("id", bookingId)
      .eq("status", "pending_deposit")
      .is("received_notification_sent_at", null)
      .gte("created_at", cutoffIso)
      .select("id")
      .maybeSingle();

    if (claimErr || !claimed) {
      return json({ error: "Initial notification already sent or window expired" }, 409);
    }
  }

  const { data: settingsRows } = await adminClient
    .from("site_settings")
    .select("key,value")
    .in("key", [
      "app_templates_json",
      "app_business_json",
      "app_booking_outcomes_json",
      "services_json",
      "deposit_retwist",
      "deposit_all3",
      "deposit_reattach",
      "sms_notifications_live",
    ]);
  const settingsMap = Object.fromEntries((settingsRows ?? []).map((r: { key: string; value: string }) => [r.key, r.value]));

  // A tip & review prompt only follows a visit Faith marked completed, never one that is merely in the past.
  if (type === "tip_and_review" && !completedVisit(booking, settingsMap.app_booking_outcomes_json)) {
    return json({ error: "Tip and review prompts are only sent after a completed visit" }, 409);
  }
  const biz = (() => {
    try { return JSON.parse(settingsMap.app_business_json || "{}"); } catch { return {}; }
  })() as { name?: string; street?: string; city?: string; phone?: string };
  const savedTemplates = (() => {
    try { return JSON.parse(settingsMap.app_templates_json || "{}"); } catch { return {}; }
  })() as Record<string, string>;

  const studioName = biz.name || "Loc'd In with Faith";
  const studioAddress = [biz.street, biz.city].filter(Boolean).join(", ") || "17 West Vernon Avenue, Phoenix, AZ 85003";
  const studioPhone = biz.phone || "(480) 806-7675";

  const name = (booking.client_name ?? "there").trim() || "there";
  const serviceName = (booking.service_name ?? "Loc appointment").trim();
  const when = (booking.appointment_label ?? "Time to be confirmed").trim();

  // For unauthenticated `booking_received` emails, derive pricing strictly from SERVER_MENU + studio settings.
  // For studio-triggered emails, use the amount saved on the booking record.
  const quote =
    type === "booking_received"
      ? deriveNotificationQuote({
          serviceName,
          notes: booking.notes,
          type,
          menu: buildEffectiveServerMenu(SERVER_MENU, settingsMap),
          settings: settingsMap,
        })
      : deriveSavedBookingQuote({
          depositAmount: booking.deposit_amount,
          estimatedTotal: booking.estimated_total,
          type,
        });
  const depositDollars = quote.depositDollars;
  const totalDollars = quote.totalDollars;
  const amountLine = quote.amountLine;

  const headingByType: Record<string, string> = {
    booking_received: "We got your booking request!",
    booking_confirmed: "You're locked in!",
    paid_in_full: "Paid in full — can't wait to see you!",
    tip_and_review: "Thank you for sitting in my chair!",
    reschedule: "Let's pick a fresh time!",
  };
  const fallbackBodyByType: Record<string, string> = {
    booking_received: `Hey ${name}! Faith received your request for ${serviceName} and will confirm your exact time shortly.`,
    booking_confirmed: `Hey ${name}! Your chair with Faith is officially confirmed. Can't wait to get your locs glowing!`,
    paid_in_full:
      totalDollars !== null
        ? `Thank you so much, ${name}! Your ${serviceName} (${when}) is paid in full ($${totalDollars}). Just pull up and relax!`
        : `Thank you so much, ${name}! Your ${serviceName} (${when}) is paid in full. Just pull up and relax!`,
    tip_and_review: `Hey ${name}! Thank you so much for coming through today. If you loved your locs, feel free to leave a quick tip or review for Faith!`,
    reschedule: `Hey ${name}! We'd love to get your ${serviceName} moved to a fresh time that works best. Text us at ${studioPhone} anytime!`,
  };
  const templateKeyByType: Record<string, string> = {
    booking_confirmed: "bookingConfirmed",
    paid_in_full: "paidInFull",
    tip_and_review: "tipAndReview",
    reschedule: "reschedule",
  };
  const siteUrl = (getEnv("SITE_URL") || "https://locdinwithfaith.oilgateai.com").replace(/\/+$/, "");
  const vars = {
    client_name: name,
    service_name: serviceName,
    date: when,
    time: when,
    deposit: depositDollars !== null ? `$${depositDollars}` : "Confirmed by Faith",
    total: totalDollars !== null ? `$${totalDollars}` : type === "paid_in_full" ? "paid in full" : "Confirmed by Faith",
    balance: depositDollars !== null && totalDollars !== null ? `$${Math.max(0, totalDollars - depositDollars)}` : "Confirmed by Faith",
    address: studioAddress,
    tip_link: `${siteUrl}/account`,
    review_link: `${siteUrl}/account`,
  };

  const tpl = savedTemplates[templateKeyByType[type] ?? ""];
  const heading = headingByType[type] ?? headingByType.booking_received;
  const body = tpl ? fillTemplate(tpl, vars) : fallbackBodyByType[type] ?? fallbackBodyByType.booking_received;

  let emailStatus: "sent" | "skipped_unconfigured" | "skipped_opt_out" | "error" = "skipped_opt_out";
  let smsStatus: "sent" | "skipped_unconfigured" | "skipped_opt_out" | "skipped_invalid_region" | "error" = "skipped_opt_out";

  if (booking.email_updates_opt_in && booking.client_email) {
    const resendKey = getEnv("RESEND_API_KEY");
    const fromEmail = getEnv("FROM_EMAIL") || `${studioName} <bookings@locdinwithfaith.oilgateai.com>`;
    if (!resendKey) {
      emailStatus = "skipped_unconfigured";
    } else {
      try {
        const res = await fetchFn("https://api.resend.com/emails", {
          method: "POST",
          headers: { Authorization: `Bearer ${resendKey}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            from: fromEmail,
            to: [booking.client_email],
            subject: `${heading} · ${studioName}`,
            html: renderEmailHtml({ studioName, studioAddress, studioPhone, heading, body, serviceName, appointmentLabel: when, amountLine }),
          }),
        });
        emailStatus = res.ok ? "sent" : "error";
      } catch {
        emailStatus = "error";
      }
    }
  }

  if (booking.sms_updates_opt_in && booking.client_phone) {
    const to = normalizeNanpPhone(booking.client_phone);
    if (!to) {
      smsStatus = "skipped_invalid_region";
    } else if (String(settingsMap.sms_notifications_live ?? "").trim().toLowerCase() === "false") {
      smsStatus = "skipped_unconfigured";
    } else {
      const sid = getEnv("TWILIO_ACCOUNT_SID");
      const token = getEnv("TWILIO_AUTH_TOKEN");
      const from = getEnv("TWILIO_FROM_NUMBER");
      if (!sid || !token || !from) {
        smsStatus = "skipped_unconfigured";
      } else {
        try {
          const smsBody = `${studioName}: ${body.slice(0, 260)}`;
          const res = await fetchFn(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
            method: "POST",
            headers: {
              Authorization: `Basic ${btoa(`${sid}:${token}`)}`,
              "Content-Type": "application/x-www-form-urlencoded",
            },
            body: new URLSearchParams({ From: from, To: to, Body: smsBody }).toString(),
          });
          smsStatus = res.ok ? "sent" : "error";
        } catch {
          smsStatus = "error";
        }
      }
    }
  }

  return json({ email: emailStatus, sms: smsStatus });
}
