// Security-Hardened Email & SMS Notification Edge Function for Loc'd In with Faith
// - Accepts ONLY `{ bookingId, type }` (never trusts client recipient email/phone/opt-ins!)
// - Loads booking & studio templates SERVER-SIDE via SUPABASE_SERVICE_ROLE_KEY
// - `booking_received` allowed for a fresh pending booking (<15 min old); all other types require `is_studio_admin()` JWT
// - Uses Resend (RESEND_API_KEY, FROM_EMAIL) and Twilio (TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM_NUMBER)

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { completedVisit } from "../_shared/visit-status.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ALLOWED_TYPES = new Set(["booking_received", "booking_confirmed", "paid_in_full", "tip_and_review", "reschedule"]);

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function escapeHtml(text: string): string {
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

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  let payload: { bookingId?: string; type?: string };
  try {
    payload = await req.json();
  } catch {
    return json({ error: "Invalid JSON body" }, 400);
  }

  const bookingId = String(payload.bookingId ?? "").trim();
  const type = String(payload.type ?? "booking_received").trim();
  if (!UUID_RE.test(bookingId)) return json({ error: "Valid bookingId required" }, 400);
  if (!ALLOWED_TYPES.has(type)) return json({ error: "Unsupported notification type" }, 400);

  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!supabaseUrl || !supabaseAnonKey || !serviceKey) {
    return json({ error: "Server configuration incomplete" }, 500);
  }

  // Non-initial notifications require a verified studio admin JWT.
  if (type !== "booking_received") {
    const authHeader = req.headers.get("Authorization") ?? "";
    if (!authHeader.startsWith("Bearer ")) return json({ error: "Admin authentication required" }, 401);
    const caller = createClient(supabaseUrl, supabaseAnonKey, { global: { headers: { Authorization: authHeader } } });
    const { data: isAdmin } = await caller.rpc("is_studio_admin");
    if (!isAdmin) return json({ error: "Studio admin access required" }, 403);
  }

  const adminClient = createClient(supabaseUrl, serviceKey);
  const { data: booking, error: bErr } = await adminClient
    .from("bookings")
    .select("id, client_name, client_email, client_phone, service_name, appointment_label, deposit_amount, estimated_total, status, created_at, email_updates_opt_in, sms_updates_opt_in")
    .eq("id", bookingId)
    .maybeSingle();

  if (bErr || !booking) return json({ error: "Booking not found" }, 404);

  // Public `booking_received` notifications are only permitted for newly created pending bookings.
  if (type === "booking_received") {
    const ageMs = Date.now() - Date.parse(booking.created_at);
    if (booking.status !== "pending_deposit" || !Number.isFinite(ageMs) || ageMs > 15 * 60_000) {
      return json({ error: "Notification window expired for this booking" }, 403);
    }
  }

  const { data: settingsRows } = await adminClient.from("site_settings").select("key,value").in("key", ["app_templates_json", "app_business_json", "app_booking_outcomes_json"]);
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
  const depositDollars = Number(booking.deposit_amount ?? 0);
  const totalDollars = Number(booking.estimated_total ?? 0);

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
    paid_in_full: `Thank you so much, ${name}! Your ${serviceName} (${when}) is paid in full ($${totalDollars}). Just pull up and relax!`,
    tip_and_review: `Hey ${name}! Thank you so much for coming through today. If you loved your locs, feel free to leave a quick tip or review for Faith!`,
    reschedule: `Hey ${name}! We'd love to get your ${serviceName} moved to a fresh time that works best. Text us at ${studioPhone} anytime!`,
  };
  const templateKeyByType: Record<string, string> = {
    booking_confirmed: "bookingConfirmed",
    paid_in_full: "paidInFull",
    tip_and_review: "tipAndReview",
    reschedule: "reschedule",
  };
  const siteUrl = (Deno.env.get("SITE_URL") ?? "https://locdinwithfaith.oilgateai.com").replace(/\/+$/, "");
  const vars = {
    client_name: name,
    service_name: serviceName,
    date: when,
    time: when,
    deposit: `$${depositDollars}`,
    total: `$${totalDollars}`,
    balance: `$${Math.max(0, totalDollars - depositDollars)}`,
    address: studioAddress,
    tip_link: `${siteUrl}/account`,
    review_link: `${siteUrl}/account`,
  };

  const tpl = savedTemplates[templateKeyByType[type] ?? ""];
  const heading = headingByType[type] ?? headingByType.booking_received;
  const body = tpl ? fillTemplate(tpl, vars) : fallbackBodyByType[type] ?? fallbackBodyByType.booking_received;
  const amountLine =
    type === "paid_in_full"
      ? `Total: $${totalDollars} (paid in full)`
      : `Deposit: $${depositDollars} toward $${totalDollars} estimated total`;

  let emailStatus: "sent" | "skipped_unconfigured" | "skipped_opt_out" | "error" = "skipped_opt_out";
  let smsStatus: "sent" | "skipped_unconfigured" | "skipped_opt_out" | "error" = "skipped_opt_out";

  if (booking.email_updates_opt_in && booking.client_email) {
    const resendKey = Deno.env.get("RESEND_API_KEY") ?? "";
    const fromEmail = Deno.env.get("FROM_EMAIL") ?? `${studioName} <bookings@locdinwithfaith.oilgateai.com>`;
    if (!resendKey) {
      emailStatus = "skipped_unconfigured";
    } else {
      try {
        const res = await fetch("https://api.resend.com/emails", {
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
    const sid = Deno.env.get("TWILIO_ACCOUNT_SID") ?? "";
    const token = Deno.env.get("TWILIO_AUTH_TOKEN") ?? "";
    const from = Deno.env.get("TWILIO_FROM_NUMBER") ?? "";
    if (!sid || !token || !from) {
      smsStatus = "skipped_unconfigured";
    } else {
      try {
        const digits = booking.client_phone.replace(/\D/g, "");
        const to = digits.length === 10 ? `+1${digits}` : `+${digits}`;
        const smsBody = `${studioName}: ${body.slice(0, 260)}`;
        const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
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

  return json({ email: emailStatus, sms: smsStatus });
});
