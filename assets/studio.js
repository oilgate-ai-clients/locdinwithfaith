// Loc'd In with Faith — Real First-Party Studio Engine
// Handles:
//   - 100% Self-Contained First-Party Booking + Oilgate Universal Payments + Private Hair Photos
//   - Unified OG-ID Admin Login + Supabase Auth Callbacks
//   - Owner-scoped Customer Account (#account): appointments, profile, notification consent, hair photos
//   - Verified reviews + Studio Admin (Overview, Calendar, Clients, Services, Photos, Reviews, Analytics, Settings)

import { mountStudioDashboard } from './studio-dashboard.js?v=r23-20261216';
import { inMenuOrder, orderControls, wireServiceOrder } from './service-order.js?v=r26-20261217';
import { phoenixDate, phoenixISO, addPhoenixDays, openSlots, groupSlotsByPeriod, formatSelectedDay, calendarMarkup, shiftMonth, durationMinutes } from './booking-calendar.js?v=r23-20261216';
import { mountFaithUniversalPayments } from '../payments/universal-payments.js?v=r28-20261228';
import { isValidStripePublishableKey, isValidStripePaymentLink, isValidHttpsEndpoint, parseDepositAmount } from '../payments/payments-core.js?v=r28-20261228';
import {
  exchangeOgIdForStudioSession,
  submitAdminMagicLink,
  submitAdminPassword,
  submitAdminOgIdPassword,
  verifyAdminAccess
} from './admin-auth.js?v=r27-20261227';

const MAX_CLIENT_PHOTO_BYTES = 10 * 1024 * 1024;
const AUTH_STORAGE_KEY = 'faith-studio-auth';
const SUPABASE_DEFAULT_AUTH_KEY = 'sb-ibialnlmhcdinleajkud-auth-token';
const AUTH_CLOSURE_CHANNEL_NAME = 'faith-auth-closure';
const AUTH_SIGNOUT_TOMBSTONE_KEY = 'faith-auth-signout-at';
const SIGNOUT_TIMEOUT_MS = 4000;
const LOCAL_BOOKINGS_CACHE_PREFIX = 'faith_client_bookings_';
const OGID_SUPABASE_URL = 'https://qapbcjvcslablonfpuyd.supabase.co';
const OGID_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFhcGJjanZjc2xhYmxvbmZwdXlkIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYxNTAyNDIsImV4cCI6MjExMTcyNjI0Mn0.JStGdcXfiqTfa0hmxblTsRut-oS5k_9g8gCl8SxKAYc';
const OGID_STORAGE_KEY = 'faith_ogid_admin_session_v1';
const OGID_PKCE_STORAGE_KEY = 'faith_ogid_pkce_state_v1';
const OGID_PKCE_TTL_MS = 5 * 60 * 1000;

const SERVICES = {
  retwist: {
    key: 'retwist',
    name: 'Retwist + Style',
    price: '$70',
    meta: '2 hr · Wash (+$15), Detox (+$20), Attachment (+$10)',
    defaultDeposit: 20,
    depositKey: 'deposit_retwist',
    slugKey: 'cal_slug_retwist'
  },
  all3: {
    key: 'all3',
    name: 'All 3 (Best Value)',
    price: '$85',
    meta: '~2 hr 15 min · Wash, Retwist, Style & Hot Towel Facial',
    defaultDeposit: 20,
    depositKey: 'deposit_all3',
    slugKey: 'cal_slug_all3'
  },
  reattach: {
    key: 'reattach',
    name: 'Loc Reattachments',
    price: 'From $10/loc',
    meta: '1–5 locs $10/loc · 6–10 $8/loc · 11–20 $100+ · 21+ $150+',
    defaultDeposit: 50,
    depositKey: 'deposit_reattach',
    slugKey: 'cal_slug_reattach'
  },
  fullhead: {
    key: 'fullhead',
    name: 'Full-Head Reattachment',
    price: 'From $250',
    meta: 'Up to 4 hr · Wash included · Consultation photos required',
    defaultDeposit: 50,
    depositKey: 'deposit_reattach',
    slugKey: 'cal_slug_reattach'
  },
  treatment: {
    key: 'treatment',
    name: 'Treatments',
    price: '$30+',
    meta: 'Hot oil $30 · Facial/scalp massage $55 · Deep conditioning $70',
    defaultDeposit: 20,
    depositKey: 'deposit_retwist',
    slugKey: 'cal_slug_retwist'
  },
  mobile: {
    key: 'mobile',
    name: 'Mobile Visit',
    price: '+$20 / +$35',
    meta: 'Faith comes to you · +$20 under 30 min / +$35 for 30 min or more',
    defaultDeposit: 20,
    slugKey: 'cal_slug_mobile'
  }
};

// Editable menu defaults (duration + description shown in Services & Prices editor).
const SERVICE_EDIT_DEFAULTS = {
  retwist: { duration: '2 hr', desc: 'Fresh retwist with neat parting and a finished style. Add Wash (+$15), Detox (+$20) or Attachment (+$10).' },
  all3: { duration: '~2 hr 15 min', desc: 'Shampoo & wash, retwist, style and a hot towel facial.' },
  reattach: { duration: 'Up to 4 hr', desc: '1–5 locs $10/loc · 6–10 $8/loc · 11–20 $100+ · 21+ $150+' },
  fullhead: { duration: 'Up to 4 hr', desc: 'Wash included · consultation photos required.' },
  treatment: { duration: '15–45 min', desc: 'Hot oil $30 · Facial/scalp massage $55 · Deep conditioning $70' },
  mobile: { duration: 'Varies', desc: 'Faith comes to you · +$20 under 30 min / +$35 for 30 min or more' }
};
const BASE_SERVICE_KEYS = Object.keys(SERVICES);
const SERVICES_ORIGINAL = JSON.parse(JSON.stringify(SERVICES));

// Faith's real posted hours (Central Phoenix / America/Phoenix local time)
const DEFAULT_HOURS_WINDOWS = {
  0: { label: 'Sunday', startMin: 8 * 60, endMin: 23 * 60 + 30, text: '8:00 AM – 11:30 PM' },
  1: { label: 'Monday', startMin: 8 * 60, endMin: 23 * 60 + 30, text: '8:00 AM – 11:30 PM' },
  2: { label: 'Tuesday', startMin: 23 * 60, endMin: 23 * 60 + 30, text: '11:00 PM – 11:30 PM' },
  3: { label: 'Wednesday', startMin: 8 * 60, endMin: 23 * 60 + 30, text: '8:00 AM – 11:30 PM' },
  4: { label: 'Thursday', startMin: 8 * 60, endMin: 23 * 60 + 45, text: '8:00 AM – 11:45 PM' },
  5: { label: 'Friday', startMin: 8 * 60, endMin: 23 * 60 + 30, text: '8:00 AM – 11:30 PM' },
  6: { label: 'Saturday', startMin: 8 * 60, endMin: 23 * 60 + 30, text: '8:00 AM – 11:30 PM' }
};

const LOOKBOOK_ITEMS = [
  {
    idx: 0,
    slot: 'gallery-1',
    fallbackSrc: 'assets/retwist-style.webp?v=r18-20261207',
    title: 'My clients in my hair chair',
    service: 'retwist',
    serviceLabel: 'Retwist + Style — $70',
    settingKey: 'reel_url_1',
    fallbackUrl: 'https://www.instagram.com/locd.inwithfaith/reels/',
    fallbackLabel: 'Open @locd.inwithfaith Reels',
    desc: 'Finished loc style with clean diagonal parting.'
  },
  {
    idx: 1,
    slot: 'gallery-2',
    fallbackSrc: 'assets/hero.webp?v=r18-20261207',
    title: 'Retwist + Style in progress',
    service: 'retwist',
    serviceLabel: 'Retwist + Style — $70',
    settingKey: 'reel_url_2',
    fallbackUrl: 'https://www.instagram.com/locd.inwithfaith/',
    fallbackLabel: 'Open @locd.inwithfaith',
    desc: 'Fresh retwist & clean parts behind the chair in Central Phoenix.'
  },
  {
    idx: 2,
    slot: 'gallery-3',
    fallbackSrc: 'assets/closeup.webp?v=r18-20261207',
    title: 'Fresh loc close-up',
    service: 'all3',
    serviceLabel: 'All 3 (Best Value) — $85',
    settingKey: 'reel_url_3',
    fallbackUrl: 'https://www.instagram.com/locd.inwithfaith/reels/',
    fallbackLabel: 'Open @locd.inwithfaith Reels',
    desc: 'Wash, retwist, style & hot towel facial finish.'
  },
  {
    idx: 3,
    slot: 'gallery-4',
    fallbackSrc: 'assets/styling.webp?v=r18-20261207',
    title: 'Behind the chair session',
    service: 'mobile',
    serviceLabel: 'Studio or Mobile Visit',
    settingKey: 'reel_url_4',
    fallbackUrl: 'https://www.instagram.com/locd.inwithfaith/reels/',
    fallbackLabel: 'Open @locd.inwithfaith Reels',
    desc: 'Book in Central Phoenix or request a mobile visit across the Phoenix metro.'
  }
];

// Only verified, real reviews retrieved from Faith's live GlossGenius API (2026-11-23).
// Never invent quotes, dates, ratings, or names.
const VERIFIED_IMPORTED_REVIEWS = [
  {
    id: 'gg-5559127',
    author_name: 'Syd',
    rating: 5,
    comment: 'Faith was super welcoming, did a great job and worked fast 10/10 I’ll definitely be back. Glad to finally find someone',
    service_name: '',
    source: 'glossgenius_import',
    source_ref: 'glossgenius:5559127',
    created_at: '2026-11-13T23:40:42.805Z'
  },
  {
    id: 'gg-5535548',
    author_name: 'sosa',
    rating: 5,
    comment: '',
    service_name: '',
    source: 'glossgenius_import',
    source_ref: 'glossgenius:5535548',
    created_at: '2026-11-07T08:54:43.508Z'
  }
];

const READONLY_DEFAULTS = [
  { title: 'Hero & About verse', value: 'Keep Isaiah 43:1 (“I have called thee by thy name; thou art mine.”)' },
  { title: 'Admin & client sign-in', value: 'Unified OG-ID (id.oilgateai.com) + email sign-in link backup' },
  { title: 'Universal Payments', value: 'Stripe + Card, Apple Pay, Google Pay, Cash App Pay, Venmo & PayPal (no manual deposit proofs)' },
  { title: 'Studio address', value: '17 West Vernon Avenue, Phoenix, AZ 85003' },
  { title: 'Cancellation policy', value: 'Deposits refundable with 24+ hours notice; late cancel/no-show forfeits deposit' },
  { title: 'Mobile visits & travel fees', value: 'Available as its own booking type (+$20 under 30 min / +$35 over 30 min)' },
  { title: 'Treatments & add-ons', value: 'Hot oil $30, Facial/scalp massage $55, Deep conditioning $70, Wash +$15, Detox +$20' },
  { title: 'Portfolio & IG photos', value: 'Current photos live until you swap any slot in the Photos tab' },
  { title: 'Social links', value: 'Business @locd.inwithfaith & personal @faith.cordero22 (override individual tiles in Settings)' },
  { title: 'Texting number', value: 'Keep (480) 806-7675 ($0 extra; no automated SMS line active yet)' },
  { title: 'Review moderation', value: 'First-party reviews require owner approval before publishing; spam honeypot active' },
  { title: 'Ongoing site support', value: 'Agreed together with Oilgate AI' }
];

const LABELS = {
  hero: 'Home · top photo',
  avatar: 'Faith · small round photo',
  portrait: 'Faith · portrait (home + about)',
  'svc-retwist': 'Service · Retwist + Style',
  'svc-all3': 'Service · All 3',
  'svc-reattach': 'Service · Loc Reattachments',
  'svc-mobile': 'Service · Mobile visit',
  'about-mini': 'About · small photo'
};
for (let i = 1; i <= 4; i++) LABELS['reel-' + i] = 'Home · “From the chair” ' + i;
for (let i = 1; i <= 8; i++) LABELS['gallery-' + i] = 'Gallery · tile ' + i;
for (let i = 1; i <= 4; i++) LABELS['about-' + i] = 'About · strip ' + i;

const cfg = window.FAITH_BACKEND || {};
const live = /^https:\/\/[a-z0-9]+\.supabase\.co$/.test(cfg.url || '') && !!cfg.key;
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const anonHeaders = { apikey: cfg.key, Authorization: 'Bearer ' + cfg.key };

const defaults = {};
document.querySelectorAll('img[data-slot]').forEach(img => {
  const k = img.dataset.slot;
  if (!defaults[k]) {
    defaults[k] = {
      src: img.getAttribute('src'),
      ratio: (+img.getAttribute('width') || 4) / (+img.getAttribute('height') || 5)
    };
  }
});

let currentImages = {};
let settings = {};
const menuChannel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('faith-service-menu') : null;
const authClosureChannel = typeof BroadcastChannel === 'function' ? new BroadcastChannel(AUTH_CLOSURE_CHANNEL_NAME) : null;
let authSignOutEpoch = 0;
let signOutInProgress = false;
let decisionAnswers = {};
let decisionLoadVersion = 0;

let mobileVisit = false, mobileFee = 20, mobileEstimate = 'Estimated travel fee; confirm your address below.';
let bookingMonth = phoenixDate().slice(0, 7), busyIntervals = [], availabilityReady = false, availabilityError = false, availabilitySequence = 0, activeSlotPeriod = 'all';

// Saves settings rows to Supabase site_settings (studio admin only).
async function saveSettingsRows(rows) {
  if (ogIdSession && !session) {
    return { ok: false, test: false, msg: 'Use your studio email and password to save changes.' };
  }
  if (!sb || !session || !isAdminVerified) return { ok: false, test: false, msg: 'Sign in as studio admin to save to the live site.' };
  try {
    const res = await sb.from('site_settings').upsert(rows);
    if (res?.error) return { ok: false, test: false, msg: 'Check your connection and try again.' };
  } catch {
    return { ok: false, test: false, msg: 'Check your connection and try again.' };
  }
  rows.forEach(r => { settings[r.key] = r.value; });
  if (rows.some(r => r.key === 'services_json')) menuChannel?.postMessage('saved');
  return { ok: true, test: false };
}

function savedMsg(res, liveText) {
  if (!res.ok) return 'Not saved: ' + (res.msg || 'try again.');
  return liveText;
}
let bookingsList = [];
let reviewsListAdmin = [];
let clientPhotosAdmin = [];
let clientProfilesAdmin = [];
let overviewLoadState = 'Loading studio records…';
let adminBookingsError = null;
let adminProfilesError = null;
let dashboard;
let publicReviews = [...VERIFIED_IMPORTED_REVIEWS];
let reviewAdminFilter = 'all';
let selectedService = 'retwist';
let selectedLogoId = localStorage.getItem('faith_logo_preview') || 'faith-studio-signature';
let activeBooking = null; // { id, name, email, phone, service, timeLabel, depositAmount, savedToDb }
let sb = null;
let session = null;
let ogIdSession = null;
let activeOgIdLogoutToken = null;
let isAdminVerified = false;
let realSiteSchemaReady = false;
let round5SchemaReady = false;
let adminBooted = false;
let clientBooted = false;
let currentAdminTab = 'home';
let reviewFormOpenedAt = 0;
let authCallbackInFlight = false;
let authCallbackError = null; // { target, message }
let adminCooldownTimer = null;
let clientCooldownTimer = null;
// Round 6 state
let round6Ready = false;         // round6-ux.sql applied (hair photos, services_json public read)

/* ---------------- Helpers ---------------- */
function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function buildFetchErrorBox(message, onRetry, options = {}) {
  const { buttonClass = 'btn btn-dark btn-sm', retryLabel = 'Retry' } = options;
  const box = document.createElement('div');
  box.className = 'slots-empty-state slots-error-state';
  box.setAttribute('role', 'alert');
  box.style.cssText = 'display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;padding:12px 14px;border-radius:10px;border:1px solid var(--line2, rgba(255,255,255,0.28));max-width:100%;box-sizing:border-box;margin:8px 0;';
  const p = document.createElement('p');
  p.style.cssText = 'margin:0;flex:1 1 200px;min-width:0;font-size:13.5px;line-height:1.45;';
  p.textContent = message;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = buttonClass;
  btn.setAttribute('data-retry-action', '');
  btn.textContent = retryLabel;
  btn.onclick = async () => {
    if (btn.disabled || typeof onRetry !== 'function') return;
    btn.disabled = true;
    try {
      await onRetry();
    } finally {
      if (btn.isConnected) btn.disabled = false;
    }
  };
  box.append(p, btn);
  return box;
}

function clearFetchError(target) {
  if (!target) return;
  if (target.tagName === 'P') {
    const next = target.nextElementSibling;
    if (next && next.hasAttribute('data-fetch-error-for')) next.remove();
    return;
  }
  target.querySelectorAll(':scope > .slots-error-state').forEach(el => el.remove());
}

function renderFetchError(target, message, onRetry, options = {}) {
  if (!target) return null;
  const box = buildFetchErrorBox(message, onRetry, options);
  if (target.tagName === 'P') {
    target.textContent = '';
    clearFetchError(target);
    box.setAttribute('data-fetch-error-for', target.id || 'status');
    target.insertAdjacentElement('afterend', box);
    return box;
  }
  target.replaceChildren(box);
  return box;
}

async function runGuardedMutation({
  buttons = [],
  statusEl = null,
  pendingText = '',
  errorPrefix = '',
  fallbackError = 'Something went wrong. Please try again.',
  run
}) {
  const btns = (Array.isArray(buttons) ? buttons : [buttons]).filter(Boolean);
  if (btns.some(b => b.disabled)) return { ok: false, skipped: true };
  btns.forEach(b => { b.disabled = true; });
  if (statusEl) {
    statusEl.classList?.remove('err', 'ok');
    statusEl.setAttribute('role', 'status');
    if (pendingText) statusEl.textContent = pendingText;
  }
  try {
    const result = await run();
    if (result && typeof result === 'object' && result.error) {
      throw result.error;
    }
    return { ok: true, result };
  } catch (err) {
    if (statusEl) {
      const detail = err && typeof err.message === 'string' && err.message.trim()
        ? err.message.trim()
        : fallbackError;
      statusEl.textContent = errorPrefix ? `${errorPrefix}: ${detail}` : detail;
      statusEl.setAttribute('role', 'alert');
      statusEl.classList?.remove('ok');
      statusEl.classList?.add('err');
    }
    return { ok: false, error: err };
  } finally {
    btns.forEach(b => { b.disabled = false; });
  }
}

function isSafeHttpUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  try {
    const u = new URL(s);
    if (u.protocol === 'https:' || u.protocol === 'http:') return u.href;
  } catch { /* invalid */ }
  return null;
}

function getBookingSettings() {
  try {
    const parsed = settings.booking_settings_json ? JSON.parse(settings.booking_settings_json) : null;
    if (parsed && typeof parsed === 'object') {
      const rawNotice = Number(parsed.noticeHours);
      const rawWindow = Number(parsed.windowDays);
      return {
        enabled: parsed.enabled !== false,
        noticeHours: Number.isFinite(rawNotice) && rawNotice > 0 ? Math.max(1, Math.min(72, Math.floor(rawNotice))) : 4,
        windowDays: Number.isFinite(rawWindow) && rawWindow > 0 ? Math.max(7, Math.min(180, Math.floor(rawWindow))) : 60,
        policyNote: String(parsed.policyNote || '').trim()
      };
    }
  } catch { /* defaults */ }
  return { enabled: true, noticeHours: 4, windowDays: 60, policyNote: '' };
}

function getBookingRules(now = Date.now()) {
  const { noticeHours, windowDays } = getBookingSettings();
  const today = phoenixDate(now);
  const maxDate = addPhoenixDays(today, windowDays);
  return {
    noticeHours,
    windowDays,
    today,
    minMonth: today.slice(0, 7),
    maxDate,
    maxMonth: maxDate.slice(0, 7)
  };
}

function getNotificationSettings() {
  try {
    const parsed = settings.notifications_json ? JSON.parse(settings.notifications_json) : null;
    if (parsed && typeof parsed === 'object') {
      return {
        ownerEmail: String(parsed.ownerEmail || '').trim(),
        clientEmailUpdates: parsed.clientEmailUpdates !== false,
        hairBanner: parsed.hairBanner !== false
      };
    }
  } catch { /* defaults */ }
  return { ownerEmail: '', clientEmailUpdates: true, hairBanner: true };
}

function getEnabledWallets() {
  const defaults = { cards: true, applePay: true, googlePay: true, cashAppPay: true, venmo: true, paypal: true };
  try {
    const parsed = settings.universal_payments_wallets_json ? JSON.parse(settings.universal_payments_wallets_json) : null;
    if (parsed && typeof parsed === 'object') return { ...defaults, ...parsed };
  } catch { /* defaults */ }
  return defaults;
}

function hasPaymentsConfigured() {
  return Boolean(
    isValidStripePublishableKey(settings.stripe_publishable_key) ||
    isValidStripePaymentLink(settings.stripe_deposit_20_url) ||
    isValidStripePaymentLink(settings.stripe_deposit_50_url)
  );
}

function getDepositAmount(serviceKey) {
  const ov = getServiceOverride(serviceKey);
  if (ov && ov.deposit !== '' && ov.deposit !== null && ov.deposit !== undefined && Number.isFinite(Number(ov.deposit))) {
    return Math.max(0, Number(ov.deposit));
  }
  const svc = SERVICES[serviceKey] || SERVICES.retwist;
  return svc.depositKey ? parseDepositAmount(settings[svc.depositKey], svc.defaultDeposit) : svc.defaultDeposit;
}

/* ---------------- Services & Prices model (services_json) ---------------- */
function parseServicesJson() {
  try {
    const raw = settings.services_json;
    if (!raw) return null;
    const arr = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return Array.isArray(arr) ? arr.filter(s => s && typeof s.key === 'string') : null;
  } catch { return null; }
}
function getServiceOverride(key) {
  const list = parseServicesJson();
  return list ? list.find(s => s.key === key) || null : null;
}
function buildServicesModel() {
  const saved = parseServicesJson() || [];
  const byKey = Object.fromEntries(saved.map(s => [s.key, s]));
  const model = BASE_SERVICE_KEYS.map(k => {
    const base = SERVICES_ORIGINAL[k];
    const ed = SERVICE_EDIT_DEFAULTS[k] || {};
    const sv = byKey[k] || {};
    const depBase = parseDepositAmount(settings[base.depositKey], base.defaultDeposit);
    return {
      key: k,
      name: sv.name ?? base.name,
      price: sv.price ?? base.price,
      duration: sv.duration ?? ed.duration ?? '',
      desc: sv.desc ?? ed.desc ?? '',
      deposit: parseDepositAmount(sv.deposit, depBase),
      active: sv.active !== false,
      custom: false
    };
  });
  Object.values(byKey).filter(s => !BASE_SERVICE_KEYS.includes(s.key) && /^custom-[a-z0-9]{3,16}$/.test(s.key)).forEach(s => {
    model.push({
      key: s.key, name: s.name || 'New service', price: s.price || '', duration: s.duration || '', desc: s.desc || '',
      deposit: Number(s.deposit ?? 20), active: s.active !== false, custom: true
    });
  });
  return inMenuOrder(model, saved);
}
function isServiceActive(key) {
  const ov = getServiceOverride(key);
  return !ov || ov.active !== false;
}
// Push saved overrides into the runtime SERVICES map (names, prices, meta, custom services).
function applyServiceOverrides() {
  Object.keys(SERVICES).forEach(k => { if (!BASE_SERVICE_KEYS.includes(k)) delete SERVICES[k]; });
  BASE_SERVICE_KEYS.forEach(k => { SERVICES[k] = { ...SERVICES_ORIGINAL[k] }; });
  buildServicesModel().forEach(m => {
    const meta = getServiceOverride(m.key)?.desc != null ? [m.duration, m.desc].filter(Boolean).join(' · ') : '';
    if (SERVICES[m.key]) {
      Object.assign(SERVICES[m.key], { name: m.name, price: m.price, meta: meta || SERVICES[m.key].meta, defaultDeposit: m.deposit });
    } else if (m.custom) {
      SERVICES[m.key] = { key: m.key, name: m.name, price: m.price, meta, defaultDeposit: m.deposit, depositKey: null, slugKey: 'cal_slug_retwist', custom: true };
    }
  });
  if (!SERVICES[selectedService] || !isServiceActive(selectedService)) {
    selectedService = buildServicesModel().find(s => s.active && s.key !== 'mobile')?.key || 'retwist';
  }
}
function applyServicesToPage() {
  applyServiceOverrides();
  const menu = buildServicesModel();
  $$('[data-svc-custom-card]').forEach(el => el.remove());
  menu.forEach(m => {
    const dep = formatMoney(getDepositAmount(m.key));
    $$(`[data-svc-name="${m.key}"]`).forEach(el => { el.textContent = m.name; });
    $$(`[data-svc-price="${m.key}"]`).forEach(el => { el.textContent = m.price; });
    $$(`[data-svc-price-dash="${m.key}"]`).forEach(el => { el.textContent = '— ' + m.price; });
    $$(`[data-svc-deposit="${m.key}"]`).forEach(el => { el.textContent = `${dep} Deposit`; });
    $$(`[data-svc-tile-meta="${m.key}"]`).forEach(el => { el.textContent = [m.duration, `${dep} deposit`].filter(Boolean).join(' · '); });
    $$(`[data-svc-meta="${m.key}"]`).forEach(el => { el.textContent = [m.duration, `${dep} deposit toward total`].filter(Boolean).join(' · '); });
    $$(`[data-svc-galkind="${m.key}"]`).forEach(el => { el.textContent = `${m.name} · ${m.price}`; });
    $$(`[data-svc-cta-label="${m.key}"]`).forEach(el => { el.textContent = `Book a ${m.name} — ${m.price}`; });
    $$(`[data-svc-card="${m.key}"]`).forEach(el => {
      el.hidden = !m.active;
      const title = el.querySelector('h3');
      if (title) title.textContent = m.name;
      const summary = el.querySelector('.bd p');
      if (summary) summary.textContent = m.desc;
      const body = el.querySelector('.svc-card-body');
      if (body && (getServiceOverride(m.key)?.desc != null || body.querySelector('[data-service-description]'))) {
        let desc = body.querySelector('[data-service-description]');
        if (!desc) {
          desc = document.createElement('p');
          desc.className = 'svc-meta';
          desc.dataset.serviceDescription = '';
          body.querySelector('.svc-meta')?.after(desc);
        }
        desc.textContent = m.desc;
      }
    });
    if (m.key === 'mobile' && $('#book-mobile-btn')) {
      $('#book-mobile-btn').hidden = !m.active;
      if (!m.active) mobileVisit = false;
    }
  });
  // Custom services get their own card on the Services page.
  const host = $('#services .service-cards');
  if (host) {
    menu.filter(m => m.custom && m.active).forEach(m => {
      const art = document.createElement('article');
      art.className = 'svc-card';
      art.dataset.svcCustomCard = m.key;
      art.dataset.svcCard = m.key;
      art.innerHTML = `
        <div class="svc-card-head"><span class="svc-num">New · ${escapeHtml(m.name)}</span><span class="svc-num">${escapeHtml(formatMoney(m.deposit))} Deposit</span></div>
        <div class="svc-card-body">
          <div class="svc-card-title-row"><h2>${escapeHtml(m.name)}</h2><span class="svc-price">${escapeHtml(m.price)}</span></div>
          <div class="svc-meta">${escapeHtml([m.duration, formatMoney(m.deposit) + ' deposit toward total'].filter(Boolean).join(' · '))}</div>
          ${m.desc ? `<p class="svc-meta">${escapeHtml(m.desc)}</p>` : ''}
          <div><a href="#book?service=${encodeURIComponent(m.key)}" data-book-cta data-book-service="${escapeHtml(m.key)}" class="btn btn-bright btn-sm">Book ${escapeHtml(m.name)}</a></div>
        </div>`;
      host.append(art);
    });
    let position = 0;
    for (const item of menu) {
      const card = host.querySelector(`[data-svc-card="${item.key}"]`);
      if (!card) continue;
      host.append(card);
      if (!item.active) continue;
      card.querySelector('.svc-num').textContent = `Service ${String(++position).padStart(2, '0')} · ${item.name}`;
    }
  }
}

// Other tabs receive only an invalidation. Read the public row again instead of
// trusting a message, and never interrupt checkout or discard a draft in Admin.
async function refreshPublishedMenu() {
  const viewingMenu = () => /^#(?:book|services)(?:\?|$)/.test(location.hash) && !activeBooking;
  if (!live || !viewingMenu()) return;
  const previous = settings.services_json;
  let rows;
  try {
    rows = await rest('site_settings?key=eq.services_json&select=value', { cache: 'no-store' });
  } catch { return; }
  const value = rows?.[0]?.value;
  if (!viewingMenu() || previous !== settings.services_json || previous === value) return;
  settings.services_json = value;
  const selected = selectedService;
  applyServicesToPage();
  renderBookingChoices();
  if (selectedService !== selected) renderBookingServiceOptions();
  syncVisitType();
  if (location.hash.startsWith('#book')) renderClientCalendar();
}

/* ---------------- Studio hours model (studio_hours_json) ---------------- */
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
const DAY_SHORT = { 0: 'Sun', 1: 'Mon', 2: 'Tue', 3: 'Wed', 4: 'Thu', 5: 'Fri', 6: 'Sat' };
function minToHHMM(m) { const h = Math.floor(m / 60); const mm = m % 60; return `${String(h).padStart(2, '0')}:${String(mm).padStart(2, '0')}`; }
function hhmmToMin(s) { const [h, m] = String(s || '').split(':').map(Number); return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : NaN; }
function fmtClock(min, compact = false) {
  if (min >= 1440) return compact ? '12 AM' : '12:00 AM';
  const h = Math.floor(min / 60); const m = min % 60;
  const ap = h >= 12 ? 'PM' : 'AM';
  const h12 = ((h + 11) % 12) + 1;
  if (compact) return m ? `${h12}:${String(m).padStart(2, '0')} ${ap}` : `${h12} ${ap}`;
  return `${h12}:${String(m).padStart(2, '0')} ${ap}`;
}
function defaultHoursModel() {
  const out = {};
  Object.entries(DEFAULT_HOURS_WINDOWS).forEach(([d, w]) => { out[d] = { open: true, start: minToHHMM(w.startMin), end: minToHHMM(w.endMin) }; });
  return out;
}
function getHoursModel() {
  try {
    const raw = settings.studio_hours_json;
    const obj = raw ? (typeof raw === 'string' ? JSON.parse(raw) : raw) : null;
    if (obj && typeof obj === 'object') {
      const base = defaultHoursModel();
      DAY_ORDER.forEach(d => {
        const v = obj[d] ?? obj[String(d)];
        if (v && typeof v === 'object' && !Number.isNaN(hhmmToMin(v.start)) && !Number.isNaN(hhmmToMin(v.end))) {
          base[d] = { open: v.open !== false, start: v.start, end: v.end };
        }
      });
      return base;
    }
  } catch { /* fall through to defaults */ }
  return defaultHoursModel();
}
function getHoursWindow(dayIdx) {
  const m = getHoursModel()[dayIdx];
  const label = DEFAULT_HOURS_WINDOWS[dayIdx]?.label || DAY_SHORT[dayIdx];
  if (!m || !m.open) return { label, closed: true, text: 'Closed' };
  const startMin = hhmmToMin(m.start);
  const endMin = hhmmToMin(m.end);
  return { label, startMin, endMin, text: `${fmtClock(startMin)} – ${fmtClock(endMin)}` };
}
function hoursSummaryLines(model = getHoursModel()) {
  const groups = new Map();
  DAY_ORDER.forEach(d => {
    const v = model[d];
    const key = v && v.open ? `${fmtClock(hhmmToMin(v.start), true)}–${fmtClock(hhmmToMin(v.end), true)}` : 'Closed';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(d);
  });
  const lines = [];
  groups.forEach((days, key) => {
    const idx = days.map(d => DAY_ORDER.indexOf(d)).sort((a, b) => a - b);
    const runs = [];
    idx.forEach(i => {
      const last = runs[runs.length - 1];
      if (last && i === last[1] + 1) last[1] = i; else runs.push([i, i]);
    });
    const label = runs.map(([a, b]) => a === b ? DAY_SHORT[DAY_ORDER[a]] : (b === a + 1 ? `${DAY_SHORT[DAY_ORDER[a]]}, ${DAY_SHORT[DAY_ORDER[b]]}` : `${DAY_SHORT[DAY_ORDER[a]]}–${DAY_SHORT[DAY_ORDER[b]]}`)).join(', ');
    lines.push({ first: idx[0], text: key === 'Closed' ? `${label} · Closed` : `${label} · ${key}` });
  });
  return lines.sort((a, b) => a.first - b.first).map(l => l.text);
}
function applyHoursToPage() {
  if (!settings.studio_hours_json) return;
  const lines = hoursSummaryLines();
  $$('[data-hours-list]').forEach(ul => {
    ul.replaceChildren(...lines.map(t => { const li = document.createElement('li'); li.textContent = t; return li; }));
  });
  updateHoursHintUI();
}

function formatMoney(n) {
  const num = Number(n);
  if (!Number.isFinite(num)) return '$20';
  return '$' + (Number.isInteger(num) ? num : num.toFixed(2));
}

function formatDateTime(iso) {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso);
    return d.toLocaleString('en-US', {
      timeZone: 'America/Phoenix',
      weekday: 'short', month: 'short', day: 'numeric',
      hour: 'numeric', minute: '2-digit'
    });
  } catch {
    return String(iso);
  }
}

function formatReviewDate(iso) {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  } catch {
    return '';
  }
}

function phoenixTodayString() {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Phoenix',
      year: 'numeric', month: '2-digit', day: '2-digit'
    }).formatToParts(new Date());
    const map = {};
    parts.forEach(p => { map[p.type] = p.value; });
    return `${map.year}-${map.month}-${map.day}`;
  } catch {
    const d = new Date();
    return d.toISOString().slice(0, 10);
  }
}

function isImageFile(file) {
  if (!file) return false;
  if (file.type && file.type.startsWith('image/')) return true;
  return /\.(png|jpe?g|webp|gif|heic|heif)$/i.test(file.name || '');
}

function safeFileExt(filename) {
  const ext = (String(filename || '').split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '');
  return ['jpg', 'jpeg', 'png', 'webp', 'gif', 'heic', 'heif'].includes(ext) ? ext : 'jpg';
}

async function rest(path, opts = {}) {
  const res = await fetch(cfg.url + '/rest/v1/' + path, {
    ...opts,
    headers: { ...anonHeaders, ...(opts.headers || {}) }
  });
  if (!res.ok) throw Error(await res.text());
  return res.status === 204 ? null : res.json();
}

async function ensureSupabaseClient() {
  if (sb) return sb;
  if (!live) return null;
  const { createClient } = await import('./vendor/supabase-js.mjs?v=2.120.1');
  sb = createClient(cfg.url, cfg.key, {
    global: {
      fetch: (input, init = {}) => {
        return fetch(input, init);
      }
    },
    auth: {
      flowType: 'implicit',
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
      storageKey: AUTH_STORAGE_KEY
    }
  });
  sb.auth.onAuthStateChange((event, nextSession) => {
    if (event === 'SIGNED_OUT') {
      authSignOutEpoch += 1;
      session = null;
      isAdminVerified = false;
      if (!authCallbackInFlight) {
        refreshGlobalAuth({ skipGetSession: true });
      }
      return;
    }
    if (signOutInProgress) return;
    session = nextSession || null;
    if (!authCallbackInFlight) {
      refreshGlobalAuth();
    }
  });
  return sb;
}

/* ---------------- Cooldown & Auth Error Helpers ---------------- */
function startButtonCooldown(btn, defaultLabel, storageKey, seconds = 60, existingTimerRef = 'admin') {
  if (!btn) return;
  const until = Date.now() + seconds * 1000;
  try { sessionStorage.setItem(storageKey, String(until)); } catch { /* ignore */ }
  runCooldownTick(btn, defaultLabel, storageKey, until, existingTimerRef);
}

function resumeCooldownIfActive(btn, defaultLabel, storageKey, existingTimerRef = 'admin') {
  if (!btn) return;
  let until = 0;
  try { until = Number(sessionStorage.getItem(storageKey) || 0); } catch { until = 0; }
  if (until > Date.now()) {
    runCooldownTick(btn, defaultLabel, storageKey, until, existingTimerRef);
  }
}

function runCooldownTick(btn, defaultLabel, storageKey, until, timerKind) {
  const clearExisting = () => {
    if (timerKind === 'admin' && adminCooldownTimer) { clearInterval(adminCooldownTimer); adminCooldownTimer = null; }
    if (timerKind === 'client' && clientCooldownTimer) { clearInterval(clientCooldownTimer); clientCooldownTimer = null; }
  };
  clearExisting();
  const tick = () => {
    const rem = Math.ceil((until - Date.now()) / 1000);
    if (rem <= 0) {
      clearExisting();
      btn.disabled = false;
      btn.textContent = defaultLabel;
      try { sessionStorage.removeItem(storageKey); } catch { /* ignore */ }
      return;
    }
    btn.disabled = true;
    btn.textContent = `Resend available in ${rem}s`;
  };
  tick();
  const id = setInterval(tick, 1000);
  if (timerKind === 'admin') adminCooldownTimer = id;
  else clientCooldownTimer = id;
}

function humanAuthError(err) {
  const msg = String(err?.message || err || '').trim();
  const lower = msg.toLowerCase();
  if (/rate limit|too many requests|after \d+ seconds|only request this/i.test(lower)) {
    const secMatch = msg.match(/(\d+)\s*second/i);
    return secMatch
      ? `Please wait ${secMatch[1]} seconds before requesting another sign-in email.`
      : 'Please wait a moment before requesting another sign-in email.';
  }
  if (/otp_expired|expired|invalid.*token|invalid grant/i.test(lower)) {
    return 'That sign-in link has expired or was already used. Request a fresh link below.';
  }
  if (/invalid login credentials/i.test(lower)) {
    return 'Email or password did not match. Try your password again or use an email sign-in link.';
  }
  if (/email not confirmed/i.test(lower)) {
    return 'Check your email inbox to confirm your address before signing in with a password.';
  }
  return msg || 'Sign-in could not be completed. Please try again.';
}

/* ---------------- Public Slots, Settings & Links ---------------- */
function applySlots() {
  window.FAITH_SLOTS = { ...currentImages };
  document.querySelectorAll('img[data-slot]').forEach(img => {
    const url = currentImages[img.dataset.slot] || defaults[img.dataset.slot]?.src;
    if (url && img.getAttribute('src') !== url) img.src = url;
  });
}

function applyGalleryCustomLinks() {
  // Update Faith personal tiles with saved URLs if configured
  for (let i = 1; i <= 4; i++) {
    const el = document.querySelector(`[data-personal-idx="${i}"]`);
    if (!el) continue;
    const saved = isSafeHttpUrl(settings['personal_url_' + i]);
    if (saved) {
      el.href = saved;
      const hint = el.querySelector('.gal-ov span');
      if (hint) hint.textContent = 'View saved post →';
    }
  }
}

function applyLogoAndPayHandles() {
  const activeLogo = settings.active_logo || localStorage.getItem('faith_logo_preview') || 'faith-studio-signature';
  selectedLogoId = activeLogo;
  if (window.FAITH_LOGO_API) window.FAITH_LOGO_API.apply(activeLogo);
  renderLogoPicker();

  const polLine = $('#book-policy-line');
  if (polLine) {
    const bSet = getBookingSettings();
    const custom = bSet.policyNote ? ` · ${bSet.policyNote}` : '';
    polLine.textContent = `Your deposit goes toward your total. Refundable with at least 24 hours’ notice.${custom}`;
  }
}

// NEVER route any public booking CTA back to GlossGenius.
function updateBookCtas() {
  $$('[data-book-cta]').forEach(a => {
    const svc = a.dataset.bookService;
    const targetHref = svc && SERVICES[svc] ? `#book?service=${encodeURIComponent(svc)}` : '#book';
    a.setAttribute('href', targetHref);
    a.removeAttribute('target');
    a.removeAttribute('rel');
  });
}

function applyRound6Settings() {
  round6Ready = settings.round6_ux_schema_ready === 'true';
  try {
    const icons = settings.brand_icon_urls ? JSON.parse(settings.brand_icon_urls) : null;
    window.FAITH_BRAND_ICON_URLS = icons && typeof icons === 'object' ? icons : null;
  } catch { window.FAITH_BRAND_ICON_URLS = null; }
  applyServicesToPage();
  applyHoursToPage();
}

async function loadPublic() {
  if (!live) {
    applyRound6Settings();
    applySlots();
    applyLogoAndPayHandles();
    updateBookCtas();
    renderPublicReviews();
    renderBookingScreen();
    return;
  }
  try {
    const [imgs, sets] = await Promise.all([
      rest('site_images?select=slot,url'),
      rest('site_settings?select=key,value')
    ]);
    currentImages = {};
    (imgs || []).forEach(r => { currentImages[r.slot] = r.url; });
    settings = {};
    (sets || []).forEach(r => { settings[r.key] = r.value; });
    realSiteSchemaReady = settings.real_site_schema_ready === 'true';
    round5SchemaReady = settings.round5_repair_schema_ready === 'true';
  } catch (e) {
    console.warn('Public settings load warning:', e.message || e);
  }
  await loadPublicReviews();
  applyRound6Settings();
  applySlots();
  applyGalleryCustomLinks();
  applyLogoAndPayHandles();
  updateBookCtas();
  renderPublicReviews();
  renderBookingScreen();
}

/* ---------------- Verified Reviews & Moderated Submission ---------------- */
async function loadPublicReviews() {
  const base = [...VERIFIED_IMPORTED_REVIEWS];
  if (!live) {
    publicReviews = base;
    return;
  }
  try {
    const rows = await rest('reviews?select=id,author_name,rating,comment,service_name,source,source_ref,created_at&status=eq.approved&order=created_at.desc');
    if (Array.isArray(rows) && rows.length) {
      const seenRefs = new Set(rows.map(r => r.source_ref).filter(Boolean));
      const extras = base.filter(b => !seenRefs.has(b.source_ref));
      publicReviews = [...rows, ...extras];
      return;
    }
  } catch {
    // Keep verified reviews available while online review storage is unavailable.
  }
  publicReviews = base;
}

function renderStarsString(rating) {
  const n = Math.max(1, Math.min(5, Math.round(Number(rating) || 5)));
  return '★'.repeat(n) + '☆'.repeat(5 - n) + ` ${n}.0`;
}

function renderPublicReviews() {
  const list = $('#public-reviews-list');
  const summary = $('#reviews-summary-line');
  if (!list) return;
  const reviews = publicReviews.length ? publicReviews : VERIFIED_IMPORTED_REVIEWS;
  const avg = (reviews.reduce((sum, r) => sum + (Number(r.rating) || 5), 0) / reviews.length).toFixed(1);
  if (summary) {
    summary.textContent = `${avg} ★ average across ${reviews.length} verified Loc’d In with Faith ${reviews.length === 1 ? 'review' : 'reviews'}.`;
  }
  list.replaceChildren(...reviews.map(r => {
    const card = document.createElement('article');
    card.className = 'rev-card';
    const dateLabel = formatReviewDate(r.created_at);
    const starsText = renderStarsString(r.rating) + (dateLabel ? ` · ${dateLabel}` : '');
    const commentText = String(r.comment || '').trim();
    const provenance = r.source === 'glossgenius_import'
      ? 'Verified client review · Imported from GlossGenius'
      : 'Verified Loc’d In with Faith client review';
    card.innerHTML = `
      <div class="rev-stars">${escapeHtml(starsText)}</div>
      <p class="rev-quote ${commentText ? '' : 'rev-quote-rating'}">${
        commentText
          ? `“${escapeHtml(commentText)}”`
          : 'Verified 5-star client rating (no written comment).'
      }</p>
      <div class="rev-author">— ${escapeHtml(r.author_name)}${r.service_name ? ' · ' + escapeHtml(r.service_name) : ''}</div>
      <div class="rev-provenance">${escapeHtml(provenance)}</div>
    `;
    return card;
  }));
}

function wireReviewSubmission() {
  const toggleBtn = $('#toggle-review-form-btn');
  const closeBtn = $('#close-review-form-btn');
  const wrap = $('#review-submit-wrap');
  const form = $('#review-submit-form');
  const statusEl = $('#rev-submit-status');

  const setOpen = open => {
    if (!wrap) return;
    wrap.hidden = !open;
    if (toggleBtn) toggleBtn.setAttribute('aria-expanded', String(open));
    if (open) {
      reviewFormOpenedAt = Date.now();
      wrap.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  };

  if (toggleBtn) toggleBtn.onclick = () => setOpen(wrap ? wrap.hidden : true);
  if (closeBtn) closeBtn.onclick = () => setOpen(false);

  const svcLink = $('#services-reviews-link');
  if (svcLink) {
    svcLink.onclick = e => {
      e.preventDefault();
      location.hash = '#home';
      setTimeout(() => $('#home-reviews')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 80);
    };
  }

  if (form) {
    form.onsubmit = async e => {
      e.preventDefault();
      if (!statusEl) return;
      statusEl.className = 'rev-status';

      // Honeypot check (spam bots fill hidden fields)
      if (($('#rev-website')?.value || '').trim()) {
        statusEl.textContent = 'Thank you! Your review has been received for moderation.';
        statusEl.classList.add('ok');
        form.reset();
        return;
      }

      if (reviewFormOpenedAt && Date.now() - reviewFormOpenedAt < 2500) {
        statusEl.textContent = 'Please take a moment to review your details before submitting.';
        statusEl.classList.add('err');
        return;
      }

      const lastSent = Number(localStorage.getItem('faith_last_review_ts') || 0);
      if (Date.now() - lastSent < 60 * 1000) {
        statusEl.textContent = 'Please wait a minute before submitting another review.';
        statusEl.classList.add('err');
        return;
      }

      const name = ($('#rev-name')?.value || '').trim();
      const serviceName = ($('#rev-service')?.value || '').trim();
      const rating = Number($('input[name="review_rating"]:checked')?.value || 5);
      const comment = ($('#rev-comment')?.value || '').trim();

      if (name.length < 2 || name.length > 80) {
        statusEl.textContent = 'Please enter your name (2–80 characters).';
        statusEl.classList.add('err');
        return;
      }
      if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
        statusEl.textContent = 'Choose a star rating from 1 to 5.';
        statusEl.classList.add('err');
        return;
      }

      const btn = $('#rev-submit-btn');
      if (btn) btn.disabled = true;
      statusEl.textContent = 'Submitting review for Faith’s approval…';

      try {
        const client = await ensureSupabaseClient();
        if (!client) throw Error('Reviews backend is unavailable offline.');
        const { error } = await client.from('reviews').insert({
          user_id: session?.user?.id || null,
          author_name: name,
          rating,
          comment,
          service_name: serviceName,
          source: 'site',
          status: 'pending'
        });
        if (error) {
          if (/PGRST205|Could not find the table/i.test(error.message || '') || error.code === 'PGRST205') {
            statusEl.textContent = 'Online reviews are temporarily unavailable. Please try again later.';
            statusEl.classList.add('err');
            return;
          }
          throw error;
        }
        localStorage.setItem('faith_last_review_ts', String(Date.now()));
        statusEl.textContent = 'Thank you! Your review was received and will appear once Faith approves it.';
        statusEl.classList.add('ok');
        form.reset();
      } catch (err) {
        statusEl.textContent = 'Could not submit review right now: ' + (err.message || 'Please try again.');
        statusEl.classList.add('err');
      } finally {
        if (btn) btn.disabled = false;
      }
    };
  }
}

/* ---------------- Gallery Lookbook Modal ---------------- */
function wireLookbookModal() {
  const dlg = $('#lookbook-dialog');
  if (!dlg) return;

  const openItem = idx => {
    const item = LOOKBOOK_ITEMS[Number(idx)];
    if (!item) return;
    const imgSrc = currentImages[item.slot] || defaults[item.slot]?.src || item.fallbackSrc;
    const customUrl = isSafeHttpUrl(settings[item.settingKey]);
    const destUrl = customUrl || item.fallbackUrl;
    const destLabel = customUrl ? 'Open specific post ↗' : `${item.fallbackLabel} ↗`;

    if ($('#lookbook-title')) $('#lookbook-title').textContent = item.title;
    const imgEl = $('#lookbook-img');
    if (imgEl) {
      imgEl.src = imgSrc;
      imgEl.alt = item.title;
    }
    if ($('#lookbook-caption')) $('#lookbook-caption').textContent = item.desc;
    if ($('#lookbook-meta')) $('#lookbook-meta').textContent = `Recommended service: ${item.serviceLabel}`;

    const bookBtn = $('#lookbook-book-btn');
    if (bookBtn) {
      bookBtn.dataset.bookService = item.service;
      bookBtn.href = `#book?service=${encodeURIComponent(item.service)}`;
      bookBtn.textContent = `Book ${SERVICES[item.service]?.name || 'this look'} →`;
      bookBtn.onclick = () => {
        if (item.service === 'mobile') mobileVisit = isServiceActive('mobile');
        else if (isServiceActive(item.service)) selectedService = item.service;
        activeBooking = null;
        if (dlg.open) dlg.close();
      };
    }

    const socialLink = $('#lookbook-social-link');
    if (socialLink) {
      socialLink.href = destUrl;
      socialLink.textContent = destLabel;
    }

    if (typeof dlg.showModal === 'function') dlg.showModal();
    else dlg.setAttribute('open', 'open');
  };

  document.addEventListener('click', e => {
    const trigger = e.target.closest('[data-lookbook-idx]');
    if (!trigger) return;
    e.preventDefault();
    openItem(trigger.dataset.lookbookIdx);
  });

  $('#lookbook-close')?.addEventListener('click', () => {
    if (dlg.open) dlg.close();
  });
  dlg.addEventListener('click', e => {
    if (e.target === dlg && dlg.open) dlg.close();
  });
}

/* ---------------- 100% Built-in First-Party Booking + Universal Payments ---------------- */
function updateBookingStepPills(step) {
  $$('.book-step-pill').forEach(pill => {
    const n = +pill.dataset.bstep;
    pill.classList.toggle('on', n === step);
    if (n === step) pill.setAttribute('aria-current', 'step');
    else pill.removeAttribute('aria-current');
  });
}

function wireBookingProgress() {
  const nav = $('.book-steps-bar');
  const sections = $$('#booking-request-form > .booking-step');
  let scheduled = false;
  function sync() {
    scheduled = false;
    if (!location.hash.startsWith('#book') || activeBooking) return;
    const marker = nav.getBoundingClientRect().bottom + 56;
    const current = sections.filter(el => el.getBoundingClientRect().top <= marker).length || 1;
    if (nav.querySelector('[aria-current]')?.dataset.bstep !== String(current)) updateBookingStepPills(current);
  }
  function schedule() {
    if (!scheduled && location.hash.startsWith('#book')) {
      scheduled = true;
      requestAnimationFrame(sync);
    }
  }
  nav.addEventListener('click', event => {
    const pill = event.target.closest('[data-bstep]');
    if (!pill) return;
    const section = document.getElementById(pill.getAttribute('aria-controls'));
    section.querySelector('h2').focus({ preventScroll: true });
    section.scrollIntoView({ block: 'start', behavior: 'instant' });
    updateBookingStepPills(+pill.dataset.bstep);
  });
  window.addEventListener('scroll', schedule, { passive: true });
  window.addEventListener('resize', schedule);
  window.addEventListener('hashchange', schedule);
  new ResizeObserver(schedule).observe($('#booking-request-form'));
}

function renderBookingChoices() {
  const container = $('#book-choices');
  if (container) {
    // Mobile is a visit type in step 1, never a second billable service.
    const mainKeys = buildServicesModel().filter(s => s.key !== 'mobile' && s.active).map(s => s.key);
    container.innerHTML = mainKeys.map(k => {
      const s = SERVICES[k];
      const dep = getDepositAmount(k);
      return `<button type="button" class="book-choice ${selectedService === k ? 'on' : ''}" data-pick-service="${k}" aria-pressed="${selectedService === k}">
        <div class="book-choice-top"><h3>${escapeHtml(s.name)}</h3><span class="bc-price">${escapeHtml(s.price)}</span></div>
        <p>${escapeHtml(s.meta)}</p>
        <div class="bc-meta">${formatMoney(dep)} deposit toward total</div>
      </button>`;
    }).join('');
  }
  const mobBtn = $('#book-mobile-btn');
  if (mobBtn) {
    mobBtn.classList.toggle('on', mobileVisit);
    mobBtn.setAttribute('aria-pressed', String(mobileVisit));
    mobBtn.querySelector('b').textContent = SERVICES.mobile.name;
  }
}

function renderBookingServiceOptions() {
  const box = $('#booking-service-options');
  if (!box) return;
  const svc = SERVICES[selectedService] || SERVICES.retwist;
  let html = `<h3>${escapeHtml(svc.name)} options</h3>`;

  if (selectedService === 'retwist') {
    html += `
      <div class="fp-addons-grid">
        <label class="fp-check"><input type="checkbox" name="fp_addon" value="Wash (+$15, +15 min)" data-addon-key="wash" data-price="15" data-minutes="15"> <span><b>Wash</b> · +$15 (+15 min)</span></label>
        <label class="fp-check"><input type="checkbox" name="fp_addon" value="Detox (+$20, +30 min)" data-addon-key="detox" data-price="20" data-minutes="30"> <span><b>Detox</b> · +$20 (+30 min)</span></label>
        <label class="fp-check"><input type="checkbox" name="fp_addon" value="Attachment (+$10, +15 min)" data-addon-key="attachment" data-price="10" data-minutes="15"> <span><b>Attachment</b> · +$10 (+15 min)</span></label>
      </div>
    `;
  } else if (selectedService === 'all3') {
    html += `<p class="fp-sms-note">Includes Shampoo &amp; Wash, Retwist, Style, and Hot Towel Facial ($85 · about 2 hr 15 min).</p>`;
  } else if (selectedService === 'reattach') {
    html += `
      <div class="manual-proof-grid">
        <label class="m-field">
          Approximate loc count *
          <select id="fp-loc-tier">
            <option value="1–5 Locs ($10/loc)">1–5 Locs ($10/loc)</option>
            <option value="6–10 Locs ($8/loc)">6–10 Locs ($8/loc)</option>
            <option value="11–20 Locs (Starting at $100)">11–20 Locs (Starting at $100)</option>
            <option value="21+ Locs (Starting at $150)">21+ Locs (Starting at $150)</option>
          </select>
        </label>
        <div class="m-field">
          <span>Consultation photos</span>
          <span class="fp-sms-note">Reattachments require photos before your appointment. You can upload them in <a href="#account" class="book-inline-link">My Account</a> right after submitting.</span>
        </div>
      </div>
      <div class="fp-addons-grid">
        <label class="fp-check"><input type="checkbox" name="fp_addon" value="Wash (+$15)" data-addon-key="wash" data-price="15" data-minutes="0"> <span><b>Wash</b> · +$15</span></label>
        <label class="fp-check"><input type="checkbox" name="fp_addon" value="Style (+$25)" data-addon-key="style" data-price="25" data-minutes="0"> <span><b>Style</b> · +$25</span></label>
        <label class="fp-check"><input type="checkbox" name="fp_addon" value="Wash + Style (+$35)" data-addon-key="washstyle" data-price="35" data-minutes="0"> <span><b>Wash + Style</b> · +$35</span></label>
        <label class="fp-check"><input type="checkbox" name="fp_addon" value="Preparation (+$100, +2 hr)" data-addon-key="prep" data-price="100" data-minutes="120"> <span><b>Preparation (+2 hr, if unprepped)</b> · +$100</span></label>
      </div>
    `;
  } else if (selectedService === 'fullhead') {
    html += `
      <p class="fp-sms-note">Full-Head Reattachment starts at $250 and includes a Wash. Please upload current hair &amp; loc photos in <a href="#account" class="book-inline-link">My Account</a> after requesting your date.</p>
      <div class="fp-addons-grid">
        <label class="fp-check"><input type="checkbox" name="fp_addon" value="Style (+$25)" data-addon-key="style" data-price="25" data-minutes="0"> <span><b>Add Style</b> · +$25</span></label>
        <label class="fp-check"><input type="checkbox" name="fp_addon" value="Preparation (+$100, +2 hr)" data-addon-key="prep" data-price="100" data-minutes="120"> <span><b>Preparation (+2 hr, if unprepped)</b> · +$100</span></label>
      </div>
    `;
  } else if (selectedService === 'treatment') {
    html += `
      <label class="m-field">
        Choose treatment *
        <select id="fp-treatment-type">
          <option value="Hot oil treatment (15 min · $30)">Hot oil · 15 min — $30</option>
          <option value="Facial / scalp massage (35 min · $55)">Facial / scalp massage · 35 min — $55</option>
          <option value="Deep conditioning (45 min · $70)">Deep conditioning · 45 min — $70</option>
        </select>
      </label>
    `;
  } else if (SERVICES[selectedService]?.custom) {
    html += `<p class="fp-sms-note">${escapeHtml(SERVICES[selectedService].meta || '')}${SERVICES[selectedService].meta ? ' · ' : ''}Faith confirms the exact details and total when she reviews your request.</p>`;
  }

  box.innerHTML = html;
  box.querySelectorAll('input, select').forEach(el => {
    el.addEventListener('change', () => {
      if (el.type === 'checkbox' && el.checked) {
        const key = el.dataset.addonKey;
        if (key === 'washstyle') {
          box.querySelectorAll('input[data-addon-key="wash"], input[data-addon-key="style"]').forEach(other => { other.checked = false; });
        } else if (key === 'wash' || key === 'style') {
          const bundle = box.querySelector('input[data-addon-key="washstyle"]');
          if (bundle) bundle.checked = false;
        }
      }
      updateBookingSummaryStrip();
      renderClientCalendar();
    });
  });
  updateBookingSummaryStrip();
}

function getPostedWindowForDate(dateStr) {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  return getHoursWindow(dt.getUTCDay());
}

function validatePreferredDateTime(dateStr, timeStr) {
  if (!availabilityReady) return { ok: false, message: 'Availability is not loaded. Retry the calendar before requesting.' };
  if (!dateStr) return { ok: false, message: 'Choose your preferred appointment date.' };
  const now = Date.now();
  const rules = getBookingRules(now);
  if (dateStr < rules.today) {
    return { ok: false, message: 'Please choose today or a future date.' };
  }
  if (dateStr > rules.maxDate) {
    return { ok: false, message: `Appointments can be booked up to ${rules.windowDays} days ahead.` };
  }
  const win = getPostedWindowForDate(dateStr);
  if (win && win.closed) {
    return { ok: false, message: `Faith’s studio is closed on ${win.label}s. Please pick another day, or text Faith at (480) 806-7675 for special timing.` };
  }
  if (!timeStr) {
    return {
      ok: false,
      message: win ? `Posted hours for ${win.label}: ${win.text}. Pick a preferred start time.` : 'Choose your preferred start time.'
    };
  }
  const [hh, mm] = timeStr.split(':').map(Number);
  if (!Number.isFinite(hh) || !Number.isFinite(mm)) {
    return { ok: false, message: 'Enter a valid time.' };
  }
  const mins = hh * 60 + mm;
  if (win && (mins < win.startMin || mins > win.endMin)) {
    return {
      ok: false,
      message: `${win.label} posted studio hours are ${win.text}. Pick a time within studio hours, or text Faith at (480) 806-7675 for special timing.`
    };
  }
  const startMs = Date.parse(phoenixISO(dateStr, timeStr));
  if (!Number.isFinite(startMs) || startMs <= now) {
    return { ok: false, message: 'Choose a future appointment time.' };
  }
  if (startMs < now + rules.noticeHours * 3600000) {
    return {
      ok: false,
      message: `Appointments require at least ${rules.noticeHours} ${rules.noticeHours === 1 ? 'hour' : 'hours'} notice.`
    };
  }
  if (!openSlots(dateStr, win, bookingQuote().duration, busyIntervals, now, undefined, rules).some(s => s.time === timeStr)) {
    return { ok: false, message: 'Choose an available time slot. The full service must fit within studio hours.' };
  }
  return {
    ok: true,
    message: win ? `${win.label} posted hours: ${win.text}. Faith confirms exact availability when reviewing your request.` : ''
  };
}

function buildBookingSelectionDetails() {
  const svc = SERVICES[selectedService] || SERVICES.retwist;
  const addons = [...document.querySelectorAll('#booking-service-options input[name="fp_addon"]:checked')].map(i => i.value);
  let detailLabel = svc.name;

  if (selectedService === 'reattach') {
    const tier = $('#fp-loc-tier')?.value || '1–5 Locs ($10/loc)';
    detailLabel = `${svc.name} · ${tier}`;
  } else if (selectedService === 'treatment') {
    const tr = $('#fp-treatment-type')?.value || 'Hot oil treatment ($30)';
    detailLabel = `Treatment · ${tr}`;
  }
  if (addons.length) detailLabel += ` + ${addons.join(', ')}`;
  if (mobileVisit) detailLabel = `Mobile Visit · ${detailLabel} · Travel (+$${mobileFee})`;

  return {
    serviceDisplay: detailLabel,
    depositAmount: getDepositAmount(selectedService),
    addons
  };
}

function formatPriceRange(min, max) {
  if (max === undefined) return `From ${formatMoney(min)}`;
  return max === min ? formatMoney(min) : `${formatMoney(min)}–${formatMoney(max)}`;
}

function updateBookingSummaryStrip() {
  const summaryTitle = $('#fp-summary-title');
  const summarySub = $('#fp-summary-sub');
  const summaryDep = $('#fp-summary-deposit');
  const info = buildBookingSelectionDetails();
  const quote = bookingQuote();
  const dateVal = $('#book-date')?.value || '';
  const timeVal = $('#book-time')?.value || '';
  let whenPart = 'Pick your preferred date & time';
  if (dateVal && timeVal) {
    const iso = phoenixISO(dateVal, timeVal);
    whenPart = formatDateTime(iso) || `${dateVal} ${timeVal}`;
  } else if (dateVal) {
    whenPart = dateVal;
  }
  if (summaryTitle) summaryTitle.textContent = info.serviceDisplay;
  if (summarySub) summarySub.textContent = `${whenPart} · Status on submit: Pending Faith’s confirmation${quote.depositCoversEstimate ? '' : ' & deposit'}`;
  if (summaryDep) summaryDep.textContent = quote.depositCoversEstimate ? 'Faith confirms deposit' : `${formatMoney(info.depositAmount)} deposit`;
  const running = $('#booking-running-total');
  if (running) {
    const baseLabel = formatPriceRange(quote.base, quote.baseMax);
    const totalLabel = formatPriceRange(quote.total, quote.totalMax);
    const depositRow = quote.depositCoversEstimate
      ? `<div><dt>Deposit (Faith confirms price first)</dt><dd id="booking-deposit">Faith confirms</dd></div>`
      : `<div><dt>Deposit Due to Lock Appointment</dt><dd id="booking-deposit">${formatMoney(info.depositAmount)}</dd></div>`;
    const balanceRow = quote.depositCoversEstimate
      ? ''
      : `<div><dt>Remaining Balance Due at Appointment</dt><dd id="booking-balance">${formatPriceRange(Math.max(0, quote.total - info.depositAmount), quote.totalMax === undefined ? undefined : Math.max(0, quote.totalMax - info.depositAmount))}</dd></div>`;
    running.innerHTML = `<h3>Booking Summary &amp; Running Total</h3><dl><div><dt>${escapeHtml(SERVICES[selectedService]?.name)} · ${quote.baseDuration} min</dt><dd>${baseLabel}</dd></div>${quote.addons.map(a => `<div><dt>${escapeHtml(a.value)}</dt><dd>+${formatMoney(Number(a.dataset.price))}</dd></div>`).join('')}${mobileVisit ? `<div><dt>Mobile Travel Fee</dt><dd>+${formatMoney(mobileFee)}</dd></div>` : ''}<div class="total"><dt>Estimated Total · ${quote.duration} min</dt><dd id="booking-total">${totalLabel}</dd></div>${depositRow}${balanceRow}</dl>`;
  }
}

function bookingQuote() {
  const addons = [...document.querySelectorAll('#booking-service-options input[name="fp_addon"]:checked')];
  let base = Number(String(SERVICES[selectedService]?.price).match(/\d+(?:\.\d+)?/)?.[0]) || 0;
  let baseMax = base;
  let baseDuration = {retwist:120,all3:135,reattach:240,fullhead:240,treatment:15}[selectedService] || 240;
  const override = getServiceOverride(selectedService);
  if (override?.duration && /^\d+(?:\.\d+)?\s*(?:hr|hours?|min)/i.test(override.duration)) {
    baseDuration = durationMinutes(override.duration, baseDuration);
  }
  if (selectedService === 'treatment') {
    const t = $('#fp-treatment-type')?.value || '';
    if (/35 min/.test(t)) { base = 55; baseDuration = 35; }
    if (/45 min/.test(t)) { base = 70; baseDuration = 45; }
    baseMax = base;
  }
  if (selectedService === 'reattach') {
    const tier = $('#fp-loc-tier')?.selectedIndex || 0;
    const tiers = [
      { min: 10, max: 50 },
      { min: 48, max: 80 },
      { min: 100, max: undefined },
      { min: 150, max: undefined }
    ];
    const picked = tiers[tier] || tiers[0];
    base = picked.min;
    baseMax = picked.max;
  } else if (selectedService === 'fullhead' || SERVICES[selectedService]?.custom) {
    baseMax = undefined;
  }
  const extraMinutes = a => {
    if (a.dataset?.minutes !== undefined && a.dataset.minutes !== '') {
      const m = Number(a.dataset.minutes);
      if (Number.isFinite(m) && m >= 0) return m;
    }
    if (/2 hr/i.test(a.value)) return 120;
    if (/30 min/i.test(a.value)) return 30;
    if (/15 min/i.test(a.value)) return 15;
    return 0;
  };
  const addOnTotal = addons.reduce((n, a) => n + Number(a.dataset.price), 0);
  const travel = mobileVisit ? mobileFee : 0;
  const serviceMin = base + addOnTotal;
  const total = serviceMin + travel;
  const totalMax = baseMax === undefined ? undefined : baseMax + addOnTotal + travel;
  const from = ['reattach', 'fullhead'].includes(selectedService) || Boolean(SERVICES[selectedService]?.custom);
  const exact = !from && !mobileVisit && totalMax === total;
  const deposit = getDepositAmount(selectedService);
  const depositCoversEstimate = deposit >= serviceMin;
  return {
    base,
    baseMax,
    baseDuration,
    addons,
    from,
    exact,
    duration: baseDuration + addons.reduce((n, a) => n + extraMinutes(a), 0),
    serviceMin,
    total,
    totalMax,
    deposit,
    depositCoversEstimate,
    balance: exact ? Math.max(0, total - deposit) : undefined
  };
}

function captureBookingFocusTarget(el = document.activeElement) {
  if (!el || typeof el.closest !== 'function') return null;
  const monthBtn = el.closest('#booking-calendar [data-month]');
  if (monthBtn) return `#booking-calendar [data-month="${monthBtn.dataset.month}"]`;
  const dayBtn = el.closest('#booking-calendar [data-book-day]');
  if (dayBtn) return `#booking-calendar [data-book-day="${dayBtn.dataset.bookDay}"]`;
  const periodBtn = el.closest('#booking-period-tabs [data-slot-period]');
  if (periodBtn) return `#booking-period-tabs [data-slot-period="${periodBtn.dataset.slotPeriod}"]`;
  const timeBtn = el.closest('#booking-time-slots [data-book-time]');
  if (timeBtn) return `#booking-time-slots [data-book-time="${timeBtn.dataset.bookTime}"]`;
  if (el.closest('#booking-time-slots [data-retry-availability]')) return '#booking-time-slots [data-retry-availability]';
  return null;
}

function restoreBookingFocus(selector) {
  if (!selector) return;
  const isFocusable = el => Boolean(el && !el.disabled && !el.hidden && !el.closest('[hidden]'));
  const exact = $(selector);
  if (isFocusable(exact)) {
    exact.focus({ preventScroll: true });
    return;
  }
  const fallbacks = selector.includes('data-month')
    ? [
        $('#booking-calendar [data-month]:not(:disabled)'),
        $('#booking-calendar [data-book-day]:not(:disabled)'),
        $('#retry-availability')
      ]
    : [
        $('#booking-calendar [data-book-day]:not(:disabled)'),
        $('#booking-calendar [data-month]:not(:disabled)'),
        $('#retry-availability')
      ];
  fallbacks.find(isFocusable)?.focus({ preventScroll: true });
}

async function refreshAvailability(focusSelector) {
  const pendingFocus = typeof focusSelector === 'string' ? focusSelector : captureBookingFocusTarget();
  const sequence = ++availabilitySequence;
  availabilityReady = false;
  availabilityError = false;
  renderClientCalendar(pendingFocus);
  try {
    const client = await ensureSupabaseClient();
    if (!client) throw Error('Backend unavailable');
    const {data,error} = await client.rpc('booking_busy_intervals', {p_month:`${bookingMonth}-01`});
    if (error) throw error;
    const intervals = data || [];
    if (sequence !== availabilitySequence) return;
    busyIntervals = intervals; availabilityReady = true; availabilityError = false;
    $('#booking-availability-status').textContent = 'Choose an open date, then a time. All times are Phoenix time.';
  } catch {
    if (sequence !== availabilitySequence) return;
    availabilityError = true;
    $('#booking-availability-status').textContent = 'Availability could not load. Please retry; requests are paused until times can be checked.';
  }
  if (sequence === availabilitySequence) renderClientCalendar(pendingFocus);
}

function formatDurationLabel(minutes) {
  const mins = Number(minutes) || 0;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  if (hrs && rem) return `${hrs} hr ${rem} min`;
  if (hrs) return `${hrs} hr`;
  return `${mins} min`;
}

function renderClientCalendar(focusSelector) {
  const root = $('#booking-calendar'); if (!root) return;
  const pendingFocus = typeof focusSelector === 'string' ? focusSelector : captureBookingFocusTarget();
  const day = $('#book-date').value, duration = bookingQuote().duration;
  const now = Date.now();
  const rules = getBookingRules(now);
  const todayStr = rules.today;
  if (bookingMonth < rules.minMonth) bookingMonth = rules.minMonth;
  if (bookingMonth > rules.maxMonth) bookingMonth = rules.maxMonth;
  root.innerHTML = calendarMarkup(bookingMonth, day, (date, on) => {
    const win = getPostedWindowForDate(date), past = date < todayStr;
    const disabled = past || win?.closed || !availabilityReady || !openSlots(date, win, duration, busyIntervals, now, undefined, rules).length;
    const todayClass = date === todayStr ? ' is-today' : '';
    return `<button type="button" class="calendar-day${todayClass}${on ? ' selected' : ''}" data-book-day="${date}" ${disabled ? 'disabled' : ''} aria-label="${date}${past ? ' Past' : win?.closed ? ' Closed' : ''}" aria-pressed="${on}">${Number(date.slice(-2))}</button>`;
  }, false, rules.maxMonth);
  const slotsHeading = $('#booking-slots-heading');
  const slotsMeta = $('#booking-slots-meta');
  const slotsDuration = $('#booking-slots-duration');
  const periodTabs = $('#booking-period-tabs');
  if (slotsDuration) slotsDuration.textContent = formatDurationLabel(duration);

  const slots = availabilityReady ? openSlots(day, getPostedWindowForDate(day), duration, busyIntervals, now, undefined, rules) : [];
  if (availabilityReady && !slots.some(s => s.time === $('#book-time').value)) $('#book-time').value = '';
  const selectedTime = $('#book-time').value;
  const groups = groupSlotsByPeriod(slots);
  if (activeSlotPeriod !== 'all' && !groups.some(g => g.key === activeSlotPeriod)) activeSlotPeriod = 'all';

  if (slotsHeading) {
    slotsHeading.textContent = day ? (formatSelectedDay(day) || day) : 'Select a date';
  }
  if (slotsMeta) {
    slotsMeta.textContent = day
      ? `${slots.length} open ${slots.length === 1 ? 'time' : 'times'} · Phoenix time (MST)`
      : 'Phoenix time (MST) · Highlighted dates have open times';
  }
  const timeSlotsEl = $('#booking-time-slots');
  if (periodTabs) {
    if (slots.length) {
      const tabItems = [{ key: 'all', label: `All (${slots.length})` }, ...groups.map(g => ({ key: g.key, label: `${g.label} (${g.slots.length})` }))];
      periodTabs.innerHTML = tabItems.map(t => `<button type="button" id="booking-period-tab-${t.key}" class="slot-period-pill${activeSlotPeriod === t.key ? ' on' : ''}" data-slot-period="${t.key}" role="tab" aria-selected="${activeSlotPeriod === t.key}" tabindex="${activeSlotPeriod === t.key ? '0' : '-1'}" aria-controls="booking-time-slots">${t.label}</button>`).join('');
      periodTabs.hidden = false;
      timeSlotsEl?.setAttribute('aria-labelledby', `booking-period-tab-${activeSlotPeriod}`);
    } else {
      periodTabs.innerHTML = '';
      periodTabs.hidden = true;
      timeSlotsEl?.setAttribute('aria-labelledby', 'booking-slots-heading');
    }
  }

  timeSlotsEl.innerHTML = slots.length
    ? groups.map(g => `<div class="slot-group" data-period-group="${g.key}"${activeSlotPeriod !== 'all' && activeSlotPeriod !== g.key ? ' hidden' : ''}><div class="slot-group-label"><span>${g.label}</span><small>${g.slots.length}</small></div><div class="slot-group-grid">${g.slots.map(s => `<button type="button" class="time-slot${s.time === selectedTime ? ' selected' : ''}" data-book-time="${s.time}" aria-pressed="${s.time === selectedTime}">${s.label}</button>`).join('')}</div></div>`).join('')
    : availabilityError
      ? `<div class="slots-empty-state slots-error-state" role="alert"><p>Could not load open start times. Check your connection and try again.</p><button type="button" class="btn btn-dark btn-sm" data-retry-availability>Retry</button></div>`
      : `<div class="slots-empty-state"><p>${availabilityReady ? (day ? 'No times remain on this day for your full service length. Try another highlighted date.' : 'Choose an open date on the calendar to view available start times.') : 'Loading open start times…'}</p></div>`;
  updateBookingSummaryStrip();
  restoreBookingFocus(pendingFocus);
}

function syncVisitType() {
  $('#book-mobile-btn').classList.toggle('on', mobileVisit);
  $('#book-mobile-btn').setAttribute('aria-pressed', String(mobileVisit));
  $('#book-studio-btn').classList.toggle('on', !mobileVisit);
  $('#book-studio-btn').setAttribute('aria-pressed', String(!mobileVisit));
  $('#mobile-visit-fields').hidden = !mobileVisit;
  $('#book-address').required = mobileVisit;
  $('#book-address').disabled = !mobileVisit;
  updateBookingSummaryStrip();
}

async function estimateMobileTravel() {
  const address = $('#book-address').value.trim(), status = $('#mobile-map-status');
  if (!address) { $('#book-address').reportValidity(); return; }
  const button = $('#estimate-travel'); button.disabled = true;
  status.textContent = 'Finding your address and driving route…';
  try {
    const params = new URLSearchParams({SingleLine:address, f:'json', maxLocations:'1', countryCode:'USA', location:'-112.074,33.4484', outFields:'Addr_type'});
    const result = await fetch(`https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates?${params}`, {signal:AbortSignal.timeout(12000)}).then(r => {if (!r.ok) throw Error(); return r.json();});
    const c = result.candidates?.[0];
    if (!c || c.score < 85 || !['PointAddress','StreetAddress','Subaddress'].includes(c.attributes?.Addr_type)) throw Error();
    const {x,y} = c.location;
    if (Math.abs(x + 112.074) > 1.2 || Math.abs(y - 33.4484) > 1.2) throw Error();
    const route = await fetch(`https://router.project-osrm.org/route/v1/driving/-112.074,33.4484;${x},${y}?overview=false`, {signal:AbortSignal.timeout(12000)}).then(r => {if (!r.ok) throw Error(); return r.json();});
    if (!route.routes?.[0] || $('#book-address').value.trim() !== address) throw Error();
    const minutes = route.routes[0].duration / 60, miles = route.routes[0].distance / 1609.344;
    mobileFee = minutes < 30 ? 20 : 35;
    $('#mobile-fee-tier').value = String(mobileFee);
    mobileEstimate = `${miles.toFixed(1)} driving miles · about ${Math.ceil(minutes)} min · +$${mobileFee}. From Central Phoenix (approximate origin); traffic may vary.`;
    status.textContent = mobileEstimate;
    $('#mobile-map').src = `https://www.openstreetmap.org/export/embed.html?bbox=${Math.min(x,-112.074)-.03},${Math.min(y,33.4484)-.03},${Math.max(x,-112.074)+.03},${Math.max(y,33.4484)+.03}&layer=mapnik&marker=${y},${x}`;
  } catch {
    status.textContent = 'Map or route unavailable. Select your estimated drive-time tier below; Faith will verify the fee. You can still request with your street address.';
  } finally { button.disabled = false; updateBookingSummaryStrip(); }
}

function updateHoursHintUI() {
  const dateInput = $('#book-date');
  const timeInput = $('#book-time');
  const hint = $('#book-hours-hint');
  if (!hint) return;
  const dateVal = dateInput?.value || '';
  const timeVal = timeInput?.value || '';
  if (!dateVal) {
    hint.className = 'fp-hours-hint';
    hint.textContent = `Posted hours: ${hoursSummaryLines().join(' · ')}. Faith confirms your exact slot after reviewing your request.`;
    return;
  }
  const check = validatePreferredDateTime(dateVal, timeVal || '12:00');
  const win = getPostedWindowForDate(dateVal);
  if ((timeVal || win?.closed) && !check.ok) {
    hint.className = 'fp-hours-hint warn';
    hint.textContent = check.message;
  } else {
    hint.className = 'fp-hours-hint';
    hint.textContent = win
      ? `${win.label} posted hours: ${win.text}. Requests stay Pending until Faith confirms availability & deposit.`
      : 'Requests stay Pending until Faith confirms availability & deposit.';
  }
  updateBookingSummaryStrip();
}

function prepareBookingForm() {
  const fpSection = $('#first-party-booking-section');
  const proofSection = $('#deposit-proof-step');
  const bSet = getBookingSettings();

  if (activeBooking) {
    lockBookingFields(true);
    if (proofSection) proofSection.hidden = false;
    updateBookingStepPills(4);
    return;
  }

  lockBookingFields(false);
  if (proofSection) proofSection.hidden = true;
  if (fpSection) fpSection.hidden = false;

  const submitBtn = $('#book-request-submit');
  const reqStatus = $('#book-request-status');
  if (!bSet.enabled) {
    if (submitBtn) submitBtn.disabled = true;
    if (reqStatus) {
      reqStatus.className = 'proof-status err';
      reqStatus.textContent = bSet.policyNote || 'Online booking requests are temporarily paused. Text Faith at (480) 806-7675.';
    }
  } else {
    if (submitBtn) submitBtn.disabled = false;
    if (reqStatus && reqStatus.classList.contains('err')) {
      reqStatus.className = 'proof-status';
      reqStatus.textContent = '';
    }
  }

  const notifSet = getNotificationSettings();
  const consentBox = $('.fp-consent-box');
  if (consentBox) {
    const chk = $('#book-email-consent');
    if (chk && !notifSet.clientEmailUpdates) chk.checked = false;
  }

  renderBookingServiceOptions();
  syncVisitType();
  refreshAvailability();
  const dateInput = $('#book-date');
  if (dateInput) dateInput.min = phoenixTodayString();
  updateHoursHintUI();
}

function renderBookingScreen() {
  if (location.hash.startsWith('#book')) {
    const qs = location.hash.split('?')[1] || '';
    const params = new URLSearchParams(qs);
    const svcParam = params.get('service');
    if (svcParam && Object.hasOwn(SERVICES, svcParam) && isServiceActive(svcParam)) {
      if (svcParam === 'mobile') mobileVisit = true;
      else selectedService = svcParam;
    }
  }
  renderBookingChoices();
  if (location.hash.startsWith('#book')) {
    prepareBookingForm();
  }
}

function generateBookingAccessToken() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

async function insertBookingRecord(record) {
  const client = await ensureSupabaseClient();
  if (!client) throw Error('Booking backend is temporarily unavailable.');

  const guestAccessToken = session?.user?.id ? null : (record.booking_access_token || generateBookingAccessToken());
  if (guestAccessToken) record.booking_access_token = guestAccessToken;

  const payload = {
    id: record.id,
    client_name: record.client_name || '',
    client_email: record.client_email,
    client_phone: record.client_phone || '',
    service_name: record.service_name,
    duration_minutes: record.duration_minutes || 240,
    estimated_total: record.estimated_total ?? null,
    appointment_time: record.appointment_time || null,
    appointment_label: record.appointment_label || '',
    deposit_amount: record.deposit_amount,
    status: 'pending_deposit',
    source: round5SchemaReady ? (record.source || 'site_request') : 'site_request',
    notes: record.notes || ''
  };

  if (round5SchemaReady) {
    if (session?.user?.id) payload.user_id = session.user.id;
    payload.email_updates_opt_in = !!record.email_updates_opt_in;
    payload.sms_updates_opt_in = false;
  }
  if (guestAccessToken) {
    payload.booking_access_token_hash = guestAccessToken;
  }

  let res = await client.from('bookings').insert(payload);
  if (
    res.error &&
    ['PGRST204', '42703'].includes(res.error.code) &&
    round5SchemaReady &&
    !/booking_access_token_hash/i.test(res.error.message || '')
  ) {
    const fallbackPayload = { ...payload };
    delete fallbackPayload.user_id;
    delete fallbackPayload.email_updates_opt_in;
    delete fallbackPayload.sms_updates_opt_in;
    res = await client.from('bookings').insert(fallbackPayload);
  }
  if (res.error) throw Error(res.error.message || 'Could not save booking request.');

  if (session?.user?.id) {
    try {
      const cacheKey = LOCAL_BOOKINGS_CACHE_PREFIX + session.user.id;
      const existing = JSON.parse(localStorage.getItem(cacheKey) || '[]');
      existing.unshift({
        id: record.id,
        service_name: record.service_name,
        appointment_time: record.appointment_time,
        appointment_label: record.appointment_label,
        deposit_amount: record.deposit_amount,
        status: 'pending_deposit',
        created_at: new Date().toISOString()
      });
      localStorage.setItem(cacheKey, JSON.stringify(existing.slice(0, 15)));
    } catch { /* ignore */ }
  }
}

window.FAITH_BOOKING_HOOK = {
  getConfig: () => ({
    schemaReady: realSiteSchemaReady,
    repairSchemaReady: round5SchemaReady,
    bookingMode: 'first_party_request'
  })
};

function lockBookingFields(locked) {
  const form = $('#first-party-booking-section');
  form.inert = locked;
  form.toggleAttribute('data-reviewing', locked);
}

function showDepositProofStep(info, record) {
  const proof = $('#deposit-proof-step');
  const heading = $('#checkout-heading');
  const edit = $('#edit-request');
  const status = $('#request-summary-status');
  const root = $('#universal-deposit-checkout');
  const isCurrent = () => activeBooking === info;
  lockBookingFields(true);
  proof.hidden = false;
  updateBookingStepPills(4);

  heading.textContent = 'Review your request';
  status.textContent = info.depositCoversEstimate
    ? 'Faith confirms your final price and deposit before anything is charged. No payment is taken now.'
    : 'Your deposit goes toward your service total.';
  edit.hidden = false;
  edit.disabled = false;
  $('#hair-photo-step').hidden = true;
  proof.querySelector('.proof-actions-row').hidden = true;
  $('#proof-booking-summary').innerHTML = `
    <div><b>${escapeHtml(info.service)}</b></div>
    <div>${escapeHtml(info.timeLabel)}</div>
    <div>${escapeHtml(info.name)} · ${escapeHtml(info.email)} · ${escapeHtml(info.phone)}</div>
  `;
  $('#proof-deposit-amt').textContent = info.depositCoversEstimate ? 'Faith confirms' : formatMoney(info.depositAmount);
  root.textContent = 'Loading checkout…';

  edit.onclick = () => {
    if (edit.disabled) return;
    activeBooking = null;
    lockBookingFields(false);
    proof.hidden = true;
    updateBookingStepPills(4);
    $('#book-request-submit').focus({ preventScroll: true });
    $('#book-request-submit').scrollIntoView({ block: 'center', behavior: 'instant' });
  };

  async function submitRequest() {
    if (info.savedToDb) return;
    edit.disabled = true;
    try {
      await insertBookingRecord(record);
    } catch (error) {
      edit.disabled = false;
      throw error;
    }
    info.savedToDb = true;
    if (!isCurrent()) return;
    edit.hidden = true;
    heading.textContent = 'Request sent';
    status.textContent = info.depositCoversEstimate
      ? 'No payment was taken. Faith will confirm your final price and deposit.'
      : 'Faith will confirm your appointment after payment.';
    proof.querySelector('.proof-actions-row').hidden = false;
    renderHairStep(info);
    heading.focus({ preventScroll: true });
    if (session?.user?.id) loadClientBookings();
  }

  // Keep the form in flow so the browser cannot clamp scrollY back to the top.
  heading.focus({ preventScroll: true });
  proof.scrollIntoView({ behavior: 'instant', block: 'start' });
  if (info.depositCoversEstimate) {
    root.innerHTML = `<div class="up-faith-shell"><div data-up-action-area><button type="button" class="btn btn-primary up-submit-btn" data-up-request>Submit appointment request</button></div><p class="up-form-msg" data-up-msg role="status"></p></div>`;
    const btn = root.querySelector('[data-up-request]');
    const msg = root.querySelector('[data-up-msg]');
    btn.onclick = async () => {
      if (btn.disabled || !isCurrent()) return;
      btn.disabled = true;
      btn.textContent = 'Sending request…';
      msg.textContent = '';
      try {
        await submitRequest();
        if (!isCurrent()) return;
        root.innerHTML = '<a class="btn btn-primary up-submit-btn" href="sms:+14808067675">Text Faith about my appointment</a>';
      } catch {
        if (!isCurrent()) return;
        btn.disabled = false;
        btn.textContent = 'Submit appointment request';
        msg.textContent = 'We couldn’t save your request. Check your time and try again.';
      }
    };
    return;
  }
  mountFaithUniversalPayments({
    root,
    booking: info,
    settings,
    submitRequest,
    isCurrent,
    bookingAccessToken: info.accessToken || null,
    sessionAccessToken: session?.access_token || null,
    supabaseUrl: cfg.url || '',
    supabaseAnonKey: cfg.key || '',
    setStatus: message => { if (isCurrent()) status.textContent = message; }
  });
}

/* ---------------- Pre-appointment hair photos (checkout + My Account) ---------------- */
function getHairPolicy() {
  try {
    const p = settings.hair_photo_policy ? JSON.parse(settings.hair_photo_policy) : null;
    if (p && typeof p === 'object') {
      return {
        required: Array.isArray(p.required) ? p.required : ['reattach', 'fullhead'],
        ask_all: p.ask_all !== false,
        remind_days: Number(p.remind_days) > 0 ? Number(p.remind_days) : 2
      };
    }
  } catch { /* defaults */ }
  return { required: ['reattach', 'fullhead'], ask_all: true, remind_days: 2 };
}
function serviceKeyFromName(name) {
  const n = String(name || '').toLowerCase();
  if (n.includes('full-head') || n.includes('full head')) return 'fullhead';
  if (n.includes('reattach')) return 'reattach';
  if (n.includes('all 3')) return 'all3';
  if (n.includes('treatment')) return 'treatment';
  if (n.includes('retwist')) return 'retwist';
  if (n.includes('mobile')) return 'mobile';
  return 'retwist';
}
function hairRequiredFor(serviceKey) {
  return getHairPolicy().required.includes(serviceKey);
}
function hairStatus(row) {
  const paths = Array.isArray(row?.hair_photo_paths) ? row.hair_photo_paths : null;
  if (!paths) return null; // schema not ready for this row
  return paths.length ? 'received' : 'needed';
}

async function uploadBookingFile(bucket, bookingId, file, accessToken = null) {
  if (!isImageFile(file)) throw Error('Images only (JPG, PNG, WEBP, or HEIC).');
  if (file.size > MAX_CLIENT_PHOTO_BYTES) throw Error('Each photo must be under 10 MB.');
  const client = await ensureSupabaseClient();
  if (!client) throw Error('Photo uploads are temporarily unavailable.');
  const filename = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${safeFileExt(file.name)}`;
  const body = { bookingId, bucket, filename };
  if (accessToken) body.bookingAccessToken = accessToken;
  const signed = await client.functions.invoke('create-booking-upload-url', { body });
  if (signed.error) {
    let detail = signed.data?.error || '';
    if (!detail && signed.error.context && typeof signed.error.context.json === 'function') {
      try {
        const errBody = await signed.error.context.json();
        if (errBody && typeof errBody.error === 'string') detail = errBody.error;
      } catch { /* ignore */ }
    }
    throw Error(detail || signed.error.message || 'Upload could not be authorized.');
  }
  const signedPath = signed.data?.path;
  const signedToken = signed.data?.token;
  if (!signedPath || !signedToken) {
    throw Error('Upload could not be authorized.');
  }
  const up = await client.storage
    .from(bucket)
    .uploadToSignedUrl(signedPath, signedToken, file, { contentType: file.type || 'image/jpeg' });
  if (up.error) throw Error(up.error.message || 'Upload could not complete.');
  return { client, path: signedPath };
}

async function uploadHairPhoto(bookingId, file, accessToken = null) {
  const { client, path } = await uploadBookingFile('hair-photos', bookingId, file, accessToken);
  const rpcArgs = accessToken
    ? { p_booking_id: bookingId, p_path: path, p_access_token: accessToken }
    : { p_booking_id: bookingId, p_path: path };
  let rpc = await client.rpc('attach_hair_photo', rpcArgs);
  if (
    rpc.error &&
    accessToken &&
    (['PGRST202', '42883'].includes(rpc.error.code) || /p_access_token|Could not find the function/i.test(rpc.error.message || ''))
  ) {
    rpc = await client.rpc('attach_hair_photo', { p_booking_id: bookingId, p_path: path });
  }
  if (rpc.error) throw Error(rpc.error.message);
  if (rpc.data !== true) throw Error('Photo saved, but it could not be linked to this booking.');
  return path;
}

function renderHairStep(info) {
  const box = $('#hair-photo-step');
  if (!box) return;
  const policy = getHairPolicy();
  const key = selectedService || serviceKeyFromName(info?.service);
  const required = hairRequiredFor(key);
  box.hidden = !(required || policy.ask_all);
  const req = $('#hair-step-req');
  if (req) req.textContent = required
    ? 'Required for this service — Faith needs to see your hair before your visit.'
    : 'Recommended — helps Faith plan your time and products.';
  const badge = $('#hair-step-badge');
  if (badge) { badge.textContent = required ? 'Required' : 'Recommended'; badge.className = 'status-badge warn'; }
  const thumbs = $('#hair-thumbs');
  if (thumbs) thumbs.replaceChildren();
  const st = $('#hair-upload-status');
  if (st) { st.textContent = ''; st.className = 'proof-status'; }
}

function wireHairStep() {
  const input = $('#hair-file-input');
  if (!input) return;
  input.addEventListener('change', async () => {
    const files = [...(input.files || [])].slice(0, 6);
    const st = $('#hair-upload-status');
    const thumbs = $('#hair-thumbs');
    const badge = $('#hair-step-badge');
    if (!files.length || !st) return;
    st.className = 'proof-status';
    if (!activeBooking) { st.textContent = 'Submit your appointment request first.'; st.classList.add('err'); return; }
    files.forEach(f => {
      if (!isImageFile(f) || !thumbs) return;
      const im = document.createElement('img');
      im.src = URL.createObjectURL(f);
      im.alt = 'Your hair photo preview';
      thumbs.append(im);
    });
    if (!activeBooking.savedToDb || !live) {
      st.textContent = 'Photos noted. Add them from My Account once your request finishes saving.';
      st.classList.add('err');
      return;
    }
    st.textContent = `Sending ${files.length} photo${files.length === 1 ? '' : 's'} privately to Faith…`;
    try {
      for (const f of files) await uploadHairPhoto(activeBooking.id, f, activeBooking.accessToken || null);
      st.textContent = 'Hair photo received! Faith will see it with your booking.';
      st.classList.add('ok');
      if (badge) { badge.textContent = 'Received ✓'; badge.className = 'status-badge ok'; }
    } catch (err) {
      st.textContent = 'Could not send yet: ' + (err.message || 'try again') + ' — you can add it later in My Account.';
      st.classList.add('err');
    } finally {
      input.value = '';
    }
  });
}

function wireBookingInteractions() {
  wireBookingProgress();
  document.addEventListener('click', e => {
    const bookCta = e.target.closest('[data-book-service]');
    if (bookCta) {
      const k = bookCta.dataset.bookService;
      if (SERVICES[k] && isServiceActive(k)) {
        if (k === 'mobile') mobileVisit = true;
        else selectedService = k;
        activeBooking = null;
        if (location.hash.startsWith('#book')) {
          renderBookingChoices();
          prepareBookingForm();
        }
      }
    }
    const pickBtn = e.target.closest('[data-pick-service]');
    if (pickBtn) {
      const k = pickBtn.dataset.pickService;
      if (SERVICES[k]) {
        selectedService = k;
        activeBooking = null;
        renderBookingChoices();
        prepareBookingForm();
        $(`#book-choices [data-pick-service="${k}"]`)?.focus({ preventScroll: true });
      }
    }
  });

  $('#book-date')?.addEventListener('change', updateHoursHintUI);
  $('#book-time')?.addEventListener('change', updateHoursHintUI);
  $('#book-studio-btn').addEventListener('click', () => { mobileVisit = false; syncVisitType(); });
  $('#book-mobile-btn').addEventListener('click', () => { mobileVisit = true; syncVisitType(); });
  $('#booking-calendar').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b || b.disabled) return;
    if (b.dataset.month) {
      const dir = b.dataset.month;
      const { minMonth, maxMonth } = getBookingRules();
      const nextMonth = shiftMonth(bookingMonth, Number(dir));
      const clamped = nextMonth < minMonth ? minMonth : nextMonth > maxMonth ? maxMonth : nextMonth;
      if (clamped !== bookingMonth) {
        bookingMonth = clamped;
        refreshAvailability(`#booking-calendar [data-month="${dir}"]`);
      }
    }
    if (b.dataset.bookDay) {
      const pickedDay = b.dataset.bookDay;
      activeSlotPeriod = 'all';
      $('#book-date').value = pickedDay;
      $('#book-time').value = '';
      renderClientCalendar(`#booking-calendar [data-book-day="${pickedDay}"]`);
      updateHoursHintUI();
    }
  });
  $('#booking-period-tabs')?.addEventListener('click', e => {
    const b = e.target.closest('[data-slot-period]'); if (!b) return;
    activeSlotPeriod = b.dataset.slotPeriod;
    renderClientCalendar(`#booking-period-tabs [data-slot-period="${activeSlotPeriod}"]`);
  });
  $('#booking-period-tabs')?.addEventListener('keydown', e => {
    const tabs = $$('#booking-period-tabs [role="tab"]');
    if (!tabs.length) return;
    const current = e.target.closest('[role="tab"]');
    const idx = tabs.indexOf(current);
    if (idx === -1) return;
    let nextIdx = -1;
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % tabs.length;
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + tabs.length) % tabs.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = tabs.length - 1;
    if (nextIdx === -1) return;
    e.preventDefault();
    activeSlotPeriod = tabs[nextIdx].dataset.slotPeriod;
    renderClientCalendar(`#booking-period-tabs [data-slot-period="${activeSlotPeriod}"]`);
  });
  $('#booking-time-slots').addEventListener('click', e => {
    if (e.target.closest('[data-retry-availability]')) {
      refreshAvailability('#booking-time-slots [data-retry-availability]');
      return;
    }
    const b = e.target.closest('[data-book-time]'); if (!b) return;
    const pickedTime = b.dataset.bookTime;
    $('#book-time').value = pickedTime;
    renderClientCalendar(`#booking-time-slots [data-book-time="${pickedTime}"]`);
    updateHoursHintUI();
  });
  $('#retry-availability').addEventListener('click', refreshAvailability);
  $('#filters')?.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    $$('#filters button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
  });
  $('#estimate-travel').addEventListener('click', estimateMobileTravel);
  $('#book-address').addEventListener('input', () => { mobileFee = 20; $('#mobile-fee-tier').value = '20'; mobileEstimate = 'Address changed. Estimate your drive or choose a travel tier.'; $('#mobile-map-status').textContent = mobileEstimate; updateBookingSummaryStrip(); });
  $('#mobile-fee-tier').addEventListener('change', e => { mobileFee = Number(e.target.value); mobileEstimate = `Client-estimated drive tier · +$${mobileFee}; Faith will verify.`; $('#mobile-map-status').textContent = mobileEstimate; updateBookingSummaryStrip(); });

  const BOOKING_VALIDATED_FIELDS = ['#book-address', '#book-name', '#book-email', '#book-phone'];
  const clearBookingFieldError = field => {
    if (!field) return;
    field.removeAttribute('aria-invalid');
    if (field.getAttribute('aria-describedby') === 'book-request-status') {
      field.removeAttribute('aria-describedby');
    }
  };
  const clearBookingFieldErrors = () => BOOKING_VALIDATED_FIELDS.forEach(sel => clearBookingFieldError($(sel)));
  const markBookingFieldError = field => {
    if (!field) return;
    field.setAttribute('aria-invalid', 'true');
    field.setAttribute('aria-describedby', 'book-request-status');
  };

  const reqForm = $('#booking-request-form');
  BOOKING_VALIDATED_FIELDS.forEach(sel => {
    const field = $(sel);
    if (!field) return;
    field.addEventListener('input', () => clearBookingFieldError(field));
    field.addEventListener('invalid', () => {
      markBookingFieldError(field);
      const st = $('#book-request-status');
      const isFirstInvalid = !reqForm || reqForm.querySelector(':invalid') === field;
      if (st && (isFirstInvalid || !st.textContent.trim())) {
        if (sel === '#book-phone') st.textContent = 'Enter a valid 10-digit phone number.';
        else if (sel === '#book-address') st.textContent = 'Enter a street address for your mobile visit.';
        else st.textContent = 'Enter your name, email, and phone number.';
        st.className = 'proof-status err';
      }
    });
  });

  if (reqForm) {
    reqForm.onsubmit = async e => {
      e.preventDefault();
      const st = $('#book-request-status');
      const submitBtn = $('#book-request-submit');
      if (!st || submitBtn.disabled || activeBooking) return;
      clearBookingFieldErrors();
      st.className = 'proof-status';
      if (mobileVisit && !$('#book-address').value.trim()) {
        const addrField = $('#book-address');
        st.textContent = 'Enter a street address for your mobile visit.';
        st.classList.add('err');
        markBookingFieldError(addrField);
        addrField.reportValidity();
        addrField.focus();
        return;
      }
      const submittedDate = $('#book-date')?.value || '';
      const submittedTime = $('#book-time')?.value || '';
      submitBtn.disabled = true;
      try { await refreshAvailability(); } finally { submitBtn.disabled = false; }
      if (activeBooking) return;

      const dateVal = $('#book-date')?.value || submittedDate;
      const timeVal = $('#book-time')?.value || submittedTime;
      const check = validatePreferredDateTime(dateVal, timeVal);
      if (!check.ok) {
        st.textContent = check.message;
        st.classList.add('err');
        updateHoursHintUI();
        $('#step-time')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        const focusTarget = $('#booking-calendar button[data-book-day]:not(:disabled)') || st;
        focusTarget.focus({ preventScroll: true });
        return;
      }

      const name = ($('#book-name')?.value || '').trim();
      const email = ($('#book-email')?.value || '').trim();
      const phone = ($('#book-phone')?.value || '').trim();
      const phoneDigits = phone.replace(/\D/g, '');
      const notes = [($('#book-notes')?.value || '').trim(), mobileVisit ? `Mobile address: ${$('#book-address').value.trim()}. ${mobileEstimate}` : ''].filter(Boolean).join('\n');
      const emailOptIn = !!$('#book-email-consent')?.checked;

      if (!name || !email || !phone) {
        st.textContent = 'Enter your name, email, and phone number.';
        st.classList.add('err');
        const invalidField = !name ? $('#book-name') : !email ? $('#book-email') : $('#book-phone');
        markBookingFieldError(invalidField);
        invalidField?.focus();
        return;
      }

      if (phoneDigits.length < 10) {
        st.textContent = 'Enter a valid 10-digit phone number.';
        st.classList.add('err');
        const phoneField = $('#book-phone');
        markBookingFieldError(phoneField);
        phoneField?.focus();
        return;
      }

      const sel = buildBookingSelectionDetails();
      const localIso = new Date(phoenixISO(dateVal, timeVal)).toISOString();
      const timeLabel = formatDateTime(phoenixISO(dateVal, timeVal)) || `${dateVal} ${timeVal}`;
      const bookingId = (crypto?.randomUUID) ? crypto.randomUUID() : ('r-' + Date.now() + '-' + Math.random().toString(36).slice(2, 10));

      const quote = bookingQuote();
      const persistedDeposit = quote.depositCoversEstimate ? 0 : sel.depositAmount;
      const accessToken = session?.user?.id ? null : generateBookingAccessToken();
      activeBooking = {
        id: bookingId, name, email, phone, service: sel.serviceDisplay,
        timeIso: localIso, timeLabel, depositAmount: persistedDeposit,
        depositCoversEstimate: quote.depositCoversEstimate,
        estimatedTotal: quote.total, savedToDb: false, accessToken
      };
      st.textContent = '';
      showDepositProofStep(activeBooking, {
        id: bookingId, client_name: name, client_email: email, client_phone: phone,
        service_name: sel.serviceDisplay, duration_minutes: quote.duration,
        estimated_total: quote.total, appointment_time: localIso,
        appointment_label: timeLabel, deposit_amount: persistedDeposit,
        source: 'site_request', notes, email_updates_opt_in: emailOptIn,
        booking_access_token: accessToken
      });
    };
  }

  // Book another button
  const resetBtn = $('#proof-book-another');
  if (resetBtn) {
    resetBtn.onclick = () => {
      activeBooking = null;
      renderBookingScreen();
      $('#step-location').scrollIntoView({ block: 'start', behavior: 'instant' });
    };
  }
}

/* ---------------- Customer Account (#account) ---------------- */
function setClientAuthMode(mode) {
  const linkForm = $('#client-signin-form');
  const otpDetails = $('#client-otp-details');
  const pwForm = $('#client-password-form');
  $$('[data-client-auth-mode]').forEach(b => b.classList.toggle('on', b.dataset.clientAuthMode === mode));
  if (linkForm) linkForm.hidden = mode !== 'link';
  if (otpDetails) otpDetails.hidden = mode !== 'link';
  if (pwForm) pwForm.hidden = mode !== 'password';
}

async function getClientPhotoSignedUrl(storagePath) {
  if (!sb || !storagePath) return '';
  try {
    const { data, error } = await sb.storage.from('client-photos').createSignedUrl(storagePath, 300);
    if (error) return '';
    return data?.signedUrl || '';
  } catch {
    return '';
  }
}

function renderClientPhotos(rows = [], note = '') {
  const grid = $('#client-photo-grid');
  if (!grid) return;
  if (!rows.length) {
    grid.innerHTML = `<p style="font-size:13px;color:var(--dmuted)">${escapeHtml(note || 'No photos uploaded yet.')}</p>`;
    return;
  }
  grid.replaceChildren(...rows.map(item => {
    const fig = document.createElement('figure');
    fig.className = 'client-photo-item';
    let media;
    if (item.signed_url) {
      const img = document.createElement('img');
      img.src = item.signed_url;
      img.alt = item.caption || item.category || 'Client loc photo';
      media = img;
    } else {
      const fallback = document.createElement('div');
      fallback.textContent = 'Photo unavailable';
      fallback.style.cssText = 'display:flex;align-items:center;justify-content:center;min-height:110px;background:rgba(0,0,0,0.06);color:var(--dmuted);font-size:12px;';
      media = fallback;
    }
    const cap = document.createElement('figcaption');
    const txt = document.createElement('span');
    txt.textContent = (item.caption || item.category || 'Photo').slice(0, 48);
    const del = document.createElement('button');
    del.type = 'button';
    del.textContent = 'Remove';
    del.onclick = () => runGuardedMutation({
      buttons: [del],
      statusEl: $('#client-upload-status'),
      pendingText: 'Removing photo…',
      errorPrefix: 'Could not remove photo',
      run: async () => {
        const { error } = await sb.from('client_photos').delete().eq('id', item.id);
        if (error) throw error;
        if (item.storage_path) {
          try { await sb.storage.from('client-photos').remove([item.storage_path]); } catch { /* ignore */ }
        }
        const st = $('#client-upload-status');
        if (st) st.textContent = '';
        await loadClientPhotos();
      }
    });
    cap.append(txt, del);
    fig.append(media, cap);
    return fig;
  }));
}

async function loadClientPhotos() {
  if (!sb || !session?.user?.id) { renderClientPhotos([]); return; }
  try {
    const { data, error } = await sb
      .from('client_photos')
      .select('*')
      .eq('user_id', session.user.id)
      .order('created_at', { ascending: false });
    if (error) throw error;
    const rows = await Promise.all((data || []).map(async item => ({
      ...item,
      signed_url: await getClientPhotoSignedUrl(item.storage_path)
    })));
    renderClientPhotos(rows);
  } catch {
    renderFetchError(
      $('#client-photo-grid'),
      'Could not load your photos right now. Check your connection and try again.',
      () => loadClientPhotos()
    );
  }
}

function renderClientBookings(rows = [], note = '') {
  const list = $('#client-appointments-list');
  const st = $('#client-bookings-status');
  if (!list) return;
  if (st) st.textContent = note;
  renderClientHairReminder(rows);
  if (!rows.length) {
    list.innerHTML = '<p style="font-size:13.5px;color:var(--dmuted)">No appointments under this account yet. Request a visit on the Booking page and it will appear here.</p>';
    return;
  }
  list.replaceChildren(...rows.map(row => {
    const statusMeta = {
      confirmed: { text: 'Confirmed', cls: 'ok' },
      completed: { text: 'Completed', cls: 'ok' },
      cancelled: { text: 'Cancelled', cls: 'muted' },
      no_show: { text: 'No-show', cls: 'muted' },
      pending_deposit: { text: 'Pending deposit', cls: 'warn' },
    };
    const meta = statusMeta[row.status] || statusMeta.pending_deposit;
    const badgeText = meta.text;
    const badgeClass = meta.cls;
    const whenText = row.appointment_time
      ? formatDateTime(row.appointment_time)
      : (row.appointment_label || 'Pending date');

    const card = document.createElement('article');
    card.className = 'client-appt-row';
    card.innerHTML = `
      <div class="client-appt-top">
        <div>
          <b>${escapeHtml(row.service_name || 'Appointment')}</b>
          <span>${escapeHtml(whenText)} · ${formatMoney(row.deposit_amount)} deposit</span>
        </div>
        <span class="status-badge ${badgeClass}">${escapeHtml(badgeText)}</span>
      </div>
    `;

    const hs = hairStatus(row);
    if (hs) {
      const hairLine = document.createElement('div');
      hairLine.className = 'client-hair-line ' + hs;
      hairLine.innerHTML = hs === 'received'
        ? `<span class="status-badge ok">Hair photo received ✓</span><span class="fp-sms-note">${row.hair_photo_paths.length} photo${row.hair_photo_paths.length === 1 ? '' : 's'} sent privately to Faith.</span>`
        : `<span class="status-badge warn">Hair photo needed</span><span class="fp-sms-note">Show Faith how your hair looks right now${hairRequiredFor(serviceKeyFromName(row.service_name)) ? ' (required for this service)' : ''}.</span>`;
      const lab = document.createElement('label');
      lab.className = 'client-file-label client-hair-upload';
      lab.textContent = hs === 'received' ? 'Add another photo' : 'Upload hair photo';
      const inp = document.createElement('input');
      inp.type = 'file';
      inp.accept = 'image/*';
      inp.multiple = true;
      lab.append(inp);
      const msg = document.createElement('span');
      msg.className = 'proof-status';
      msg.setAttribute('role', 'status');
      inp.onchange = async () => {
        const files = [...(inp.files || [])].slice(0, 6);
        if (!files.length) return;
        msg.className = 'proof-status';
        if (row.localOnly) { msg.textContent = 'This booking is still syncing — try again in a minute.'; return; }
        msg.textContent = 'Uploading privately…';
        try {
          for (const f of files) await uploadHairPhoto(row.id, f);
          msg.textContent = 'Hair photo received!';
          msg.classList.add('ok');
          await loadClientBookings();
        } catch (err) {
          msg.textContent = 'Could not upload: ' + (err.message || 'try again');
          msg.classList.add('err');
        }
      };
      hairLine.append(lab, msg);
      card.append(hairLine);
    }

    if (row.client_change_request) {
      const chg = document.createElement('p');
      chg.className = 'fp-sms-note';
      chg.textContent = `Requested change: “${row.client_change_request}”`;
      card.append(chg);
    }

    const actions = document.createElement('div');
    actions.className = 'client-appt-actions';

    if (row.status === 'pending_deposit') {
      const payLink = document.createElement('a');
      payLink.href = '#book';
      payLink.className = 'btn btn-dark btn-sm';
      payLink.textContent = 'Complete deposit online';
      actions.append(payLink);
    }

    if (round5SchemaReady && row.id && !row.localOnly) {
      const chgBtn = document.createElement('button');
      chgBtn.type = 'button';
      chgBtn.className = 'btn-line-sm';
      chgBtn.textContent = 'Request reschedule / cancel';
      chgBtn.onclick = async () => {
        const noteBox = card.querySelector('.chg-box');
        if (noteBox) { noteBox.hidden = !noteBox.hidden; return; }
        const wrap = document.createElement('form');
        wrap.className = 'chg-box';
        wrap.innerHTML = `
          <label class="m-field">Note for Faith (24+ hrs notice keeps deposit)
            <input type="text" required minlength="3" maxlength="300" placeholder="e.g., Move to Friday afternoon or cancel">
          </label>
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
            <button type="submit" class="btn btn-primary btn-sm">Send note</button>
            <span class="proof-status" role="status"></span>
          </div>
        `;
        wrap.onsubmit = async ev => {
          ev.preventDefault();
          const inp = wrap.querySelector('input');
          const submitBtn = wrap.querySelector('button[type="submit"]');
          const msgEl = wrap.querySelector('.proof-status');
          const txt = inp?.value.trim() || '';
          if (txt.length < 3) return;
          const fallbackError = 'Could not save note; please text Faith at (480) 806-7675.';
          await runGuardedMutation({
            buttons: [submitBtn],
            statusEl: msgEl,
            pendingText: 'Sending note…',
            fallbackError,
            run: async () => {
              let data, error;
              try {
                ({ data, error } = await sb.rpc('request_client_booking_change', {
                  p_booking_id: row.id,
                  p_note: txt
                }));
              } catch {
                throw new Error(fallbackError);
              }
              if (error || data !== true) {
                throw new Error(fallbackError);
              }
              await loadClientBookings();
            }
          });
        };
        card.append(wrap);
      };
      actions.append(chgBtn);
    } else {
      const textBtn = document.createElement('a');
      textBtn.href = 'sms:+14808067675';
      textBtn.className = 'btn-line-sm';
      textBtn.textContent = 'Text Faith to reschedule';
      actions.append(textBtn);
    }

    card.append(actions);
    return card;
  }));
}

async function loadClientBookings() {
  if (!sb || !session?.user?.id) {
    renderClientBookings([]);
    return;
  }
  const cacheKey = LOCAL_BOOKINGS_CACHE_PREFIX + session.user.id;
  let localRows = [];
  try {
    localRows = JSON.parse(localStorage.getItem(cacheKey) || '[]').map(r => ({ ...r, localOnly: true }));
  } catch { localRows = []; }

  const baseCols = 'id,service_name,appointment_time,appointment_label,deposit_amount,status,client_change_request,created_at';
  try {
    let res = await sb
      .from('bookings')
      .select(baseCols + ',hair_photo_paths,hair_photo_received_at')
      .eq('user_id', session.user.id)
      .order('created_at', { ascending: false })
      .limit(20);
    if (res.error) {
      res = await sb
        .from('bookings')
        .select(baseCols)
        .eq('user_id', session.user.id)
        .order('created_at', { ascending: false })
        .limit(20);
    }
    const { data, error } = res;
    if (error) throw error;
    clearFetchError($('#client-bookings-status'));
    const rows = data || [];
    renderClientBookings(rows, rows.length ? 'Live appointment status synced to your account.' : '');
    return;
  } catch {
    if (localRows.length) {
      renderClientBookings(localRows, '');
      renderFetchError(
        $('#client-bookings-status'),
        'Could not refresh your booking history. Showing requests saved in this browser.',
        () => loadClientBookings()
      );
    } else {
      clearFetchError($('#client-bookings-status'));
      renderClientBookings([], '');
      renderFetchError(
        $('#client-appointments-list'),
        'Could not load your booking history. Check your connection and try again.',
        () => loadClientBookings()
      );
    }
  }
}

async function loadClientProfile() {
  if (!sb || !session?.user?.id) return;
  const emailPref = $('#client-pref-email');
  const smsPref = $('#client-pref-sms');
  const nameInput = $('#client-prof-name');
  const phoneInput = $('#client-prof-phone');
  const svcSelect = $('#client-prof-service');
  const notesInput = $('#client-prof-notes');
  const statusEl = $('#client-profile-status');

  // Prefill from auth metadata or device cache first
  const meta = session.user.user_metadata || {};
  if (nameInput && !nameInput.value && meta.full_name) nameInput.value = meta.full_name;
  if (phoneInput && !phoneInput.value && meta.phone) phoneInput.value = meta.phone;

  // Also prefill booking contact form if currently blank
  if ($('#book-email') && !$('#book-email').value && session.user.email) $('#book-email').value = session.user.email;

  clearFetchError(statusEl);
  try {
    const { data, error } = await sb
      .from('client_profiles')
      .select('*')
      .eq('user_id', session.user.id)
      .maybeSingle();
    if (error) throw error;
    clearFetchError(statusEl);
    if (data) {
      if (nameInput) nameInput.value = data.full_name || '';
      if (phoneInput) phoneInput.value = data.phone || '';
      if (svcSelect && data.preferred_service) svcSelect.value = data.preferred_service;
      if (notesInput) notesInput.value = data.notes || '';
      if (emailPref) emailPref.checked = data.email_updates_opt_in !== false;
      if (smsPref) smsPref.checked = !!data.sms_updates_opt_in;
      if ($('#book-name') && !$('#book-name').value && data.full_name) $('#book-name').value = data.full_name;
      if ($('#book-phone') && !$('#book-phone').value && data.phone) $('#book-phone').value = data.phone;
    }
  } catch {
    renderFetchError(
      statusEl,
      'Could not load your profile right now. Check your connection and try again.',
      () => loadClientProfile()
    );
  }
}

async function refreshClientAccountView() {
  const epoch = authSignOutEpoch;
  const loading = $('#client-auth-loading');
  const outBox = $('#client-signed-out');
  const inBox = $('#client-signed-in');

  if (loading) loading.hidden = !authCallbackInFlight;
  if (authCallbackInFlight) {
    if (outBox) outBox.hidden = true;
    if (inBox) inBox.hidden = true;
    return;
  }

  const signedIn = !signOutInProgress && !!session?.user;
  if (outBox) outBox.hidden = signedIn;
  if (inBox) inBox.hidden = !signedIn;
  refreshSiteAccountMenu();

  if (authCallbackError && authCallbackError.target === 'account') {
    const st = $('#client-auth-status');
    if (st) { st.textContent = authCallbackError.message; st.className = 'proof-status err'; }
    authCallbackError = null;
  }

  if (signedIn) {
    await Promise.all([loadClientProfile(), loadClientBookings(), loadClientPhotos()]);
    if (epoch !== authSignOutEpoch || signOutInProgress) {
      if (outBox) outBox.hidden = false;
      if (inBox) inBox.hidden = true;
      renderClientPhotos([]);
      renderClientBookings([]);
    }
  } else {
    renderClientPhotos([]);
    renderClientBookings([]);
  }
}

function wireClientAccount() {
  if (clientBooted) return;
  clientBooted = true;

  $$('[data-client-auth-mode]').forEach(btn => {
    btn.onclick = () => setClientAuthMode(btn.dataset.clientAuthMode || 'link');
  });

  const sendBtn = $('#client-send-btn');
  resumeCooldownIfActive(sendBtn, 'Send sign-in link', 'faith_client_cooldown_until', 'client');

  $('#client-signin-form')?.addEventListener('submit', async e => {
    e.preventDefault();
    const st = $('#client-auth-status');
    const email = ($('#client-email-input')?.value || '').trim();
    if (!email || !st) return;
    st.className = 'proof-status';
    const client = await ensureSupabaseClient();
    if (!client) { st.textContent = 'Account sign-in is temporarily unavailable.'; st.classList.add('err'); return; }

    st.textContent = 'Sending your sign-in link…';
    if (sendBtn) sendBtn.disabled = true;
    try { sessionStorage.setItem('faith_auth_target', 'account'); } catch { /* ignore */ }

    const { error } = await client.auth.signInWithOtp({
      email,
      options: {
        emailRedirectTo: location.origin + '/?auth_target=account',
        shouldCreateUser: true
      }
    });
    if (error) {
      st.textContent = humanAuthError(error);
      st.classList.add('err');
      if (sendBtn) sendBtn.disabled = false;
      return;
    }
    st.textContent = `Check ${email} and tap the sign-in button in that email. You will return right to My Account and stay signed in.`;
    st.classList.add('ok');
    startButtonCooldown(sendBtn, 'Send sign-in link', 'faith_client_cooldown_until', 60, 'client');
  });

  $('#client-otp-form')?.addEventListener('submit', async e => {
    e.preventDefault();
    const st = $('#client-auth-status');
    const email = ($('#client-email-input')?.value || '').trim();
    const token = ($('#client-otp-input')?.value || '').trim();
    if (!email || !token || !st) {
      if (st) { st.textContent = 'Enter your email above and the 6-digit code.'; st.classList.add('err'); }
      return;
    }
    const client = await ensureSupabaseClient();
    st.textContent = 'Verifying code…';
    const { error } = await client.auth.verifyOtp({ email, token, type: 'email' });
    if (error) {
      st.textContent = humanAuthError(error);
      st.classList.add('err');
    } else {
      st.textContent = 'Signed in!';
      st.classList.add('ok');
    }
  });

  $('#client-password-form')?.addEventListener('submit', async e => {
    e.preventDefault();
    const st = $('#client-auth-status');
    const email = ($('#client-pw-email')?.value || '').trim();
    const password = $('#client-pw-password')?.value || '';
    if (!email || !password || !st) return;
    st.className = 'proof-status';
    const client = await ensureSupabaseClient();
    st.textContent = 'Signing in…';
    const { error } = await client.auth.signInWithPassword({ email, password });
    if (error) {
      st.textContent = humanAuthError(error);
      st.classList.add('err');
      return;
    }
    st.textContent = 'Signed in!';
    st.classList.add('ok');
  });

  $('#client-pw-signup-btn')?.addEventListener('click', async () => {
    const st = $('#client-auth-status');
    const email = ($('#client-pw-email')?.value || '').trim();
    const password = $('#client-pw-password')?.value || '';
    if (!email || password.length < 8) {
      if (st) {
        st.textContent = 'Enter your email and a password of at least 8 characters to create your account.';
        st.className = 'proof-status err';
      }
      return;
    }
    const client = await ensureSupabaseClient();
    try { sessionStorage.setItem('faith_auth_target', 'account'); } catch { /* ignore */ }
    st.className = 'proof-status';
    st.textContent = 'Creating account…';
    const { data, error } = await client.auth.signUp({
      email,
      password,
      options: { emailRedirectTo: location.origin + '/?auth_target=account' }
    });
    if (error) {
      st.textContent = humanAuthError(error);
      st.classList.add('err');
      return;
    }
    if (data?.session) {
      st.textContent = 'Account created and signed in!';
      st.classList.add('ok');
    } else {
      st.textContent = `Confirmation email sent to ${email}. Tap the link in that email once to activate your account.`;
      st.classList.add('ok');
    }
  });

  $('#client-profile-form')?.addEventListener('submit', async e => {
    e.preventDefault();
    const st = $('#client-profile-status');
    if (!sb || !session?.user?.id || !st) return;
    st.className = 'proof-status';
    const fullName = ($('#client-prof-name')?.value || '').trim();
    const phone = ($('#client-prof-phone')?.value || '').trim();
    const prefSvc = $('#client-prof-service')?.value || 'retwist';
    const notes = ($('#client-prof-notes')?.value || '').trim();
    const emailOpt = !!$('#client-pref-email')?.checked;
    const smsOpt = !!$('#client-pref-sms')?.checked;

    st.textContent = 'Saving profile…';
    try {
      const payload = {
        user_id: session.user.id,
        full_name: fullName,
        phone,
        preferred_service: prefSvc,
        email_updates_opt_in: emailOpt,
        sms_updates_opt_in: smsOpt,
        sms_consent_at: smsOpt ? new Date().toISOString() : null,
        notes,
        updated_at: new Date().toISOString()
      };
      const { error } = await sb.from('client_profiles').upsert(payload, { onConflict: 'user_id' });
      if (error) {
        if (/PGRST205|Could not find the table/i.test(error.message || '')) {
          st.textContent = 'Your profile could not be saved right now. Please try again later.';
          st.classList.add('err');
          return;
        }
        throw error;
      }
      st.textContent = smsOpt
        ? 'Your reminder preferences are saved.'
        : 'Profile & notification preferences saved!';
      st.classList.add('ok');
    } catch (err) {
      st.textContent = 'Could not save profile: ' + (err.message || 'Try again.');
      st.classList.add('err');
    }
  });

  $('#client-set-password-form')?.addEventListener('submit', async e => {
    e.preventDefault();
    const st = $('#client-set-pw-status');
    const pw = $('#client-new-password')?.value || '';
    if (!sb || !session?.user || !st) return;
    st.className = 'proof-status';
    if (pw.length < 8) {
      st.textContent = 'Use at least 8 characters.';
      st.classList.add('err');
      return;
    }
    st.textContent = 'Saving password…';
    const { error } = await sb.auth.updateUser({ password: pw });
    if (error) {
      st.textContent = humanAuthError(error);
      st.classList.add('err');
      return;
    }
    $('#client-new-password').value = '';
    st.textContent = 'Password saved! Next time you can sign in with email + password in one tap.';
    st.classList.add('ok');
  });

  $('#client-book-usual-btn')?.addEventListener('click', () => {
    const pref = $('#client-prof-service')?.value || 'retwist';
    if (pref === 'mobile') mobileVisit = isServiceActive('mobile');
    else if (SERVICES[pref] && isServiceActive(pref)) selectedService = pref;
    activeBooking = null;
    location.hash = `#book?service=${encodeURIComponent(mobileVisit ? 'mobile' : selectedService)}`;
  });

  $('#client-photo-form')?.addEventListener('submit', async e => {
    e.preventDefault();
    const st = $('#client-upload-status');
    const fileInput = $('#client-photo-file');
    const files = [...(fileInput?.files || [])];
    if (!st) return;
    st.className = 'proof-status';
    if (!sb || !session?.user?.id) {
      st.textContent = 'Sign in above before uploading photos.';
      st.classList.add('err');
      return;
    }
    if (!files.length) {
      st.textContent = 'Choose one or more image files first.';
      st.classList.add('err');
      return;
    }
    const category = $('#client-photo-cat')?.value || 'consultation';
    const caption = ($('#client-photo-cap')?.value || '').trim().slice(0, 200);
    st.textContent = `Uploading ${files.length} photo${files.length === 1 ? '' : 's'}…`;

    try {
      for (const f of files) {
        if (!isImageFile(f)) throw Error('Images only (JPG, PNG, WEBP, or HEIC).');
        if (f.size > MAX_CLIENT_PHOTO_BYTES) throw Error('Each photo must be under 10 MB.');
        const ext = safeFileExt(f.name);
        const path = `${session.user.id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
        const up = await sb.storage.from('client-photos').upload(path, f, {
          contentType: f.type || 'image/jpeg',
          upsert: false
        });
        if (up.error) throw Error(up.error.message);
        const ins = await sb.from('client_photos').insert({
          user_id: session.user.id,
          user_email: session.user.email || '',
          category,
          caption,
          storage_path: path,
          public_url: ''
        });
        if (ins.error) throw Error(ins.error.message);
      }
      if (fileInput) fileInput.value = '';
      if ($('#client-photo-cap')) $('#client-photo-cap').value = '';
      st.textContent = 'Uploaded! Faith can review these consultation photos in Studio Admin.';
      st.classList.add('ok');
      await loadClientPhotos();
    } catch (err) {
      st.textContent = 'Upload failed: ' + (err.message || 'Please try again.');
      st.classList.add('err');
    }
  });
}

/* ---------------- KLAS-Style Studio Admin ---------------- */
function setAdminTab(tab) {
  const alias = { decisions: 'settings', setup: 'settings', deposits: 'home' };
  const valid = ['home', 'calendar', 'analytics', 'clients', 'services', 'photos', 'reviews', 'settings'];
  const t = alias[tab] || tab;
  currentAdminTab = valid.includes(t) ? t : 'home';
  $$('.admin-tab').forEach(b => b.classList.toggle('on', b.dataset.adminTab === currentAdminTab));
  $$('.admin-panel').forEach(p => p.classList.toggle('on', p.id === 'admin-panel-' + currentAdminTab));
  syncAccountMenu();
}

function jumpToAdmin(tab, anchorId) {
  setAdminTab(tab);
  const el = anchorId ? document.getElementById(anchorId) : null;
  if (el) {
    setTimeout(() => {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      el.classList.remove('flash');
      void el.offsetWidth;
      el.classList.add('flash');
    }, 60);
  } else {
    $('#admin-tabs')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

function getDecisionsProgress() {
  const steps = getOnboardingSteps();
  return { done: steps.filter(s => s.done).length, total: steps.length };
}

function getOnboardingSteps() {
  const bSet = getBookingSettings();
  return [
    {
      key: 'calendar', title: 'Built-in booking controls', tab: 'settings', anchor: 'setup-calendar',
      why: bSet.enabled ? 'Self-contained booking form is live and controlled by Faith.' : 'Booking requests are currently paused in Settings.',
      done: !!settings.booking_settings_json || true
    },
    {
      key: 'logo', title: 'Brand logo + favicon', tab: 'settings', anchor: 'setup-logo',
      why: 'Pick your signature logo. Your browser-tab icon and phone home-screen icon update automatically.',
      done: !!(decisionAnswers.brand_logo && decisionAnswers.brand_logo.logo_id) || !!settings.active_logo
    },
    {
      key: 'hours', title: 'Studio hours', tab: 'settings', anchor: 'setup-hours',
      why: 'Tap open/closed and pick times. Booking only offers times inside your hours.',
      done: !!settings.studio_hours_json || Object.values(decisionAnswers.studio_hours || {}).some(v => String(v || '').trim())
    },
    {
      key: 'services', title: 'Services & prices', tab: 'services', anchor: 'services-editor',
      why: 'Change names, prices, durations and deposits anytime. Turn a service off to hide it.',
      done: !!settings.services_json
    },
    {
      key: 'photos', title: 'Gallery photos', tab: 'photos', anchor: 'photos-editor',
      why: 'Tap any photo spot to swap in your own work — hero, services, gallery and About.',
      done: Object.keys(currentImages).length > 0
    },
    {
      key: 'pay', title: 'Universal Payments & Stripe', tab: 'settings', anchor: 'setup-pay',
      why: 'Connect Faith’s Stripe account so Card, Apple Pay, Google Pay, Cash App Pay, Venmo & PayPal deposits go straight to your bank.',
      done: hasPaymentsConfigured()
    },
    {
      key: 'hair', title: 'Pre-appointment hair photos', tab: 'settings', anchor: 'setup-hair',
      why: 'Ask clients for a “how my hair looks now” photo with every booking, with reminders.',
      done: !!settings.hair_photo_policy
    }
  ];
}

function renderOnboarding() {
  const list = $('#onboard-list');
  if (!list) return;
  const steps = getOnboardingSteps();
  const done = steps.filter(s => s.done).length;
  const firstTodo = steps.findIndex(s => !s.done);
  if ($('#onboard-count')) $('#onboard-count').textContent = `${done} of ${steps.length} set up`;
  if ($('#onboard-bar')) $('#onboard-bar').style.width = `${Math.round((done / steps.length) * 100)}%`;
  list.replaceChildren(...steps.map((s, i) => {
    const li = document.createElement('li');
    li.className = 'ob-step ' + (s.done ? 'done' : (i === firstTodo ? 'next' : 'todo'));
    li.innerHTML = `
      <span class="ob-num" aria-hidden="true">${s.done ? '✓' : i + 1}</span>
      <div class="ob-body"><b>${escapeHtml(s.title)}</b><span>${escapeHtml(s.why)}</span></div>
      <button type="button" class="${i === firstTodo ? 'btn-admin-primary' : 'btn-admin-ghost'}">${s.done ? 'Review' : 'Set up →'}</button>
    `;
    li.querySelector('button').onclick = () => jumpToAdmin(s.tab, s.anchor);
    return li;
  }));
}

function renderAdminHome() {
  dashboard?.render({ rows: getAllDepositRows(), profiles: clientProfilesAdmin,
    reviews: [...reviewsListAdmin, ...VERIFIED_IMPORTED_REVIEWS.filter(r => !reviewsListAdmin.some(a => a.source_ref === r.source_ref))],
    status: overviewLoadState,
    bookingsError: adminBookingsError,
    profilesError: adminProfilesError });
  const bSet = getBookingSettings();
  const customPhotoCount = Object.keys(currentImages).length;
  const hasPhotos = customPhotoCount > 0;
  const steps = getOnboardingSteps();
  const firstTodo = steps.find(s => !s.done);
  const allRows = getAllDepositRows();
  const pendingCount = allRows.filter(b => b.status === 'pending_deposit').length;
  const hairNeeded = allRows.filter(b => b.status !== 'cancelled' && hairStatus(b) === 'needed' && isUpcoming(b)).length;
  const pendingReviewsCount = reviewsListAdmin.filter(r => r.status === 'pending').length;

  renderOnboarding();

  const nextText = $('#admin-next-step-text');
  const nextBtn = $('#admin-next-step-btn');
  if (nextText && nextBtn) {
    if (live && !realSiteSchemaReady && isAdminVerified) {
      nextText.textContent = 'Online booking storage is not ready yet. Contact your site support team.';
      nextBtn.textContent = 'Open Settings';
      nextBtn.onclick = () => setAdminTab('settings');
    } else if (pendingCount > 0) {
      nextText.textContent = `Review ${pendingCount} ${pendingCount === 1 ? 'booking' : 'bookings'} waiting on deposit confirmation.`;
      nextBtn.textContent = 'Open Overview';
      nextBtn.onclick = () => setAdminTab('home');
    } else if (hairNeeded > 0) {
      nextText.textContent = `${hairNeeded} upcoming ${hairNeeded === 1 ? 'client still needs' : 'clients still need'} to send a hair photo.`;
      nextBtn.textContent = 'See who';
      nextBtn.onclick = () => setAdminTab('clients');
    } else if (pendingReviewsCount > 0) {
      nextText.textContent = `Moderate ${pendingReviewsCount} new client ${pendingReviewsCount === 1 ? 'review' : 'reviews'} waiting for approval.`;
      nextBtn.textContent = 'Open Reviews';
      nextBtn.onclick = () => setAdminTab('reviews');
    } else if (firstTodo) {
      nextText.textContent = `Set up: ${firstTodo.title}. ${firstTodo.why}`;
      nextBtn.textContent = 'Set it up →';
      nextBtn.onclick = () => jumpToAdmin(firstTodo.tab, firstTodo.anchor);
    } else {
      nextText.textContent = 'Your studio is fully set up. New bookings, Universal Payments, and hair photos will show here.';
      nextBtn.textContent = 'View Deposits';
      nextBtn.onclick = () => setAdminTab('deposits');
    }
  }

  const calEl = $('#conn-cal-status');
  if (calEl) {
    calEl.className = 'status-pill ' + (bSet.enabled ? 'ok' : 'warn');
    calEl.textContent = bSet.enabled ? 'Built-in active' : 'Paused';
  }
  const calNote = $('#conn-cal-note');
  if (calNote) {
    calNote.textContent = bSet.enabled
      ? `Self-contained booking form live (${bSet.noticeHours}h notice · ${bSet.windowDays}d window).`
      : 'Online booking requests are paused in Settings.';
  }

  const phEl = $('#conn-photos-status');
  if (phEl) {
    phEl.className = 'status-pill ' + (hasPhotos ? 'ok' : 'muted');
    phEl.textContent = hasPhotos ? `${customPhotoCount} added` : 'Starter photos';
  }
  const phNote = $('#conn-photos-note');
  if (phNote) {
    phNote.textContent = hasPhotos
      ? `${customPhotoCount} custom studio photo${customPhotoCount === 1 ? '' : 's'} on the site.`
      : 'Your portfolio starter photos are live; swap any photo anytime in Photos.';
  }

  const authEl = $('#conn-auth-status');
  if (authEl) {
    authEl.className = 'status-pill ' + (isAdminVerified ? 'ok' : 'muted');
    authEl.textContent = isAdminVerified ? 'Connected' : 'Sign in required';
  }

  const payEl = $('#conn-payments-status');
  const payNote = $('#conn-payments-note');
  const stripeConnected = hasPaymentsConfigured();
  if (payEl && payNote) {
    payEl.className = 'status-pill ' + (stripeConnected ? 'ok' : 'warn');
    payEl.textContent = stripeConnected ? 'Stripe connected' : 'Onboarding needed';
    payNote.textContent = stripeConnected
      ? 'Universal Payments (Card, Apple Pay, Google Pay, Cash App Pay, Venmo, PayPal) is wired.'
      : 'Finish Stripe onboarding in Settings so clients can pay deposits straight to your bank.';
  }

  const hairEl = $('#conn-hair-status');
  const hairNote = $('#conn-hair-note');
  if (hairEl && hairNote) {
    hairEl.className = 'status-pill ' + (round6Ready ? 'ok' : 'warn');
    hairEl.textContent = round6Ready ? 'Ready' : 'Setup needed';
    hairNote.textContent = round6Ready
      ? 'Private hair-photo storage is on. Clients upload right after booking and in My Account.'
      : 'Hair-photo storage is not switched on yet. Clients can still share photos in My Account.';
  }

  const rBadge = $('#admin-reviews-badge');
  if (rBadge) {
    rBadge.textContent = String(pendingReviewsCount);
    rBadge.hidden = pendingReviewsCount === 0;
  }
  const dBadge = $('#admin-decisions-badge');
  if (dBadge) {
    const remaining = steps.filter(s => !s.done).length;
    dBadge.textContent = String(remaining);
    dBadge.hidden = remaining === 0;
  }
}

/* ---------------- Admin Bookings & Client Consultation Photos ---------------- */
async function allAdminRecords(table) {
  const rows = [];
  for (let start = 0; ; start += 500) {
    const { data, error } = await sb.from(table).select('*').order(table === 'client_profiles' ? 'user_id' : 'id').range(start, start + 499);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < 500) return rows;
  }
}
async function loadAdminBookings() {
  if (!sb || !session || !isAdminVerified) return;
  try {
    const data = await allAdminRecords('bookings');
    bookingsList = data || [];
    adminBookingsError = null;
    overviewLoadState = 'Studio records · all dates';
    bookingsList.sort((a, b) => {
      if (a.status !== b.status) return a.status === 'pending_deposit' ? -1 : 1;
      const ta = a.appointment_time ? new Date(a.appointment_time).getTime() : new Date(a.created_at).getTime();
      const tb = b.appointment_time ? new Date(b.appointment_time).getTime() : new Date(b.created_at).getTime();
      return a.status === 'pending_deposit' ? ta - tb : tb - ta;
    });
    renderAdminHome();
  } catch {
    bookingsList = [];
    adminBookingsError = 'Bookings unavailable right now. Totals may be incomplete.';
    overviewLoadState = 'Bookings unavailable right now.';
    renderAdminHome();
  }
}

async function loadAdminClientPhotos() {
  const list = $('#admin-client-photos-list');
  const st = $('#admin-client-photos-status');
  if (!sb || !session || !isAdminVerified || !list) return;
  try {
    const { data, error } = await sb
      .from('client_photos')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(40);
    if (error) throw error;
    clientPhotosAdmin = await Promise.all((data || []).map(async p => ({
      ...p,
      signed_url: await getClientPhotoSignedUrl(p.storage_path)
    })));
    if (st) st.textContent = clientPhotosAdmin.length ? `${clientPhotosAdmin.length} client photo(s) uploaded.` : 'No client consultation photos uploaded yet.';
    if (!clientPhotosAdmin.length) {
      list.innerHTML = '<p style="color:var(--muted)">Client hair consultation and inspo photos uploaded in My Account appear here.</p>';
      return;
    }
    list.replaceChildren(...clientPhotosAdmin.map(p => {
      const card = document.createElement('div');
      card.className = 'slot-card';
      const mediaHtml = p.signed_url
        ? `<img src="${escapeHtml(p.signed_url)}" alt="${escapeHtml(p.caption || p.category || 'Client photo')}">`
        : `<div style="display:flex;align-items:center;justify-content:center;min-height:110px;background:rgba(0,0,0,0.06);color:var(--dmuted);font-size:12px;border-radius:8px">Photo unavailable</div>`;
      card.innerHTML = `
        ${mediaHtml}
        <div>
          <b style="display:block;font-size:12.5px">${escapeHtml(p.category || 'consultation')}</b>
          <span style="font-size:11.5px;color:var(--dmuted);display:block">${escapeHtml(p.user_email || 'Signed-in client')}</span>
          ${p.caption ? `<span style="font-size:11.5px;color:var(--dark);display:block;margin-top:2px">${escapeHtml(p.caption)}</span>` : ''}
        </div>
      `;
      return card;
    }));
  } catch {
    if (st) st.textContent = '';
    renderFetchError(
      list,
      'Could not load client photos right now. Check your connection and try again.',
      () => loadAdminClientPhotos(),
      { buttonClass: 'btn-admin-ghost' }
    );
  }
}

function getAllDepositRows() {
  return isAdminVerified ? bookingsList : [];
}
function isUpcoming(row) {
  if (!row.appointment_time) return false;
  const t = new Date(row.appointment_time).getTime();
  return Number.isFinite(t) && t > Date.now() - 6 * 60 * 60 * 1000;
}

async function setDepositStatus(row, confirm) {
  const patch = confirm
    ? { status: 'confirmed', confirmed_by: session?.user?.email || 'admin', confirmed_at: new Date().toISOString() }
    : { status: 'pending_deposit', confirmed_by: null, confirmed_at: null };
  if (!sb || !session || !isAdminVerified) {
    throw new Error('Sign in as an admin to update bookings.');
  }
  let error = null;
  try {
    ({ error } = await sb.from('bookings').update(patch).eq('id', row.id));
  } catch {
    throw new Error('Could not update that booking right now. Please try again.');
  }
  if (error) {
    throw new Error('Could not update that booking right now. Please try again.');
  }
  await loadAdminBookings();
  return true;
}

async function openHairPhotos(row) {
  const dlg = $('#proof-dialog');
  const img = $('#proof-dialog-img');
  const st = $('#proof-dialog-status');
  if (!dlg || !img || !st) return;
  const title = $('#proof-dialog-title');
  if (title) title.textContent = 'Hair photo (before)';
  img.onerror = null;
  img.hidden = true;
  img.src = '';
  img.alt = 'Client hair photo';
  clearFetchError(st);
  st.textContent = 'Loading private hair photo…';
  if (typeof dlg.showModal === 'function') {
    if (!dlg.open) dlg.showModal();
  } else {
    dlg.setAttribute('open', 'open');
  }
  const paths = row.hair_photo_paths || [];
  const gallery = $('#proof-dialog-thumbs');
  if (gallery) gallery.replaceChildren();
  const urls = [];
  let loadFailed = false;
  try {
    for (const p of paths) {
      if (String(p).startsWith('data:image/')) { urls.push(p); continue; }
      if (!sb) continue;
      const { data, error } = await sb.storage.from('hair-photos').createSignedUrl(p, 300);
      if (error) throw error;
      if (data?.signedUrl) urls.push(data.signedUrl);
    }
  } catch {
    loadFailed = true;
  }
  if (loadFailed || !urls.length) {
    renderFetchError(
      st,
      'Could not load the hair photo. Check your connection and try again.',
      () => openHairPhotos(row),
      { buttonClass: 'btn-admin-ghost' }
    );
    return;
  }
  clearFetchError(st);
  const show = u => { img.src = u; img.hidden = false; };
  show(urls[0]);
  st.textContent = `${row.client_name || row.client_email} · ${row.service_name} · ${urls.length} photo${urls.length === 1 ? '' : 's'}`;
  if (gallery && urls.length > 1) {
    gallery.replaceChildren(...urls.map(u => {
      const b = document.createElement('button');
      b.type = 'button';
      b.innerHTML = `<img src="${escapeHtml(u)}" alt="Hair photo thumbnail">`;
      b.onclick = () => show(u);
      return b;
    }));
  }
}

async function openDepositProof(row) {
  const dlg = $('#proof-dialog');
  const img = $('#proof-dialog-img');
  const st = $('#proof-dialog-status');
  if (!dlg || !img || !st) return;
  const title = $('#proof-dialog-title');
  if (title) title.textContent = 'Deposit proof';
  const gallery = $('#proof-dialog-thumbs');
  if (gallery) gallery.replaceChildren();
  img.onerror = null;
  img.hidden = true;
  img.src = '';
  img.alt = 'Client deposit proof';
  clearFetchError(st);
  st.textContent = 'Loading private deposit proof…';
  if (typeof dlg.showModal === 'function') {
    if (!dlg.open) dlg.showModal();
  } else {
    dlg.setAttribute('open', 'open');
  }
  if (!session || !isAdminVerified) {
    st.textContent = 'Sign in as a verified studio admin to view deposit proof.';
    return;
  }
  const proofPath = String(row?.proof_path || '').trim();
  if (!proofPath) {
    st.textContent = 'No deposit proof was uploaded for this booking.';
    return;
  }
  const show = url => {
    img.onerror = () => {
      img.hidden = true;
      st.textContent = 'Could not load deposit proof image.';
    };
    img.src = url;
    img.hidden = false;
    const who = row.client_name || row.client_email || 'Client';
    const service = row.service_name ? ` · ${row.service_name}` : '';
    const deposit = Number(row.deposit_amount) ? ` · $${Number(row.deposit_amount)} deposit` : '';
    st.textContent = `${who}${service}${deposit}`;
  };
  if (proofPath.startsWith('data:image/')) {
    show(proofPath);
    return;
  }
  if (!sb) {
    st.textContent = 'Could not load deposit proof right now. Refresh and try again.';
    return;
  }
  try {
    const { data, error } = await sb.storage.from('deposit-proofs').createSignedUrl(proofPath, 300);
    if (error || !data?.signedUrl) {
      st.textContent = error?.message ? `Could not load deposit proof: ${error.message}` : 'Could not load deposit proof.';
      return;
    }
    show(data.signedUrl);
  } catch (err) {
    st.textContent = err?.message ? `Could not load deposit proof: ${err.message}` : 'Could not load deposit proof.';
  }
}

/* ---------------- Admin Reviews Moderation ---------------- */
async function loadAdminReviews() {
  const list = $('#admin-reviews-list');
  const st = $('#admin-reviews-status');
  if (!sb || !session || !isAdminVerified || !list) return;
  if (st) {
    st.setAttribute('role', 'status');
    st.classList.remove('err');
    st.textContent = 'Loading reviews…';
  }
  try {
    const data = await allAdminRecords('reviews');
    reviewsListAdmin = data || [];
    reviewsListAdmin.sort((a, b) => {
      if (a.status === 'pending' && b.status !== 'pending') return -1;
      if (a.status !== 'pending' && b.status === 'pending') return 1;
      return new Date(b.created_at) - new Date(a.created_at);
    });
    const pend = reviewsListAdmin.filter(r => r.status === 'pending').length;
    if (st) st.textContent = `${pend} pending moderation · ${reviewsListAdmin.filter(r => r.status === 'approved').length} approved`;
    renderAdminReviewsList();
    renderAdminHome();
  } catch {
    reviewsListAdmin = [];
    if (st) st.textContent = '';
    renderFetchError(
      list,
      'Could not load client reviews right now. Check your connection and try again.',
      () => loadAdminReviews(),
      { buttonClass: 'btn-admin-ghost' }
    );
    renderAdminHome();
  }
}

function renderAdminReviewsList() {
  const list = $('#admin-reviews-list');
  if (!list) return;
  const rows = reviewsListAdmin.filter(r => reviewAdminFilter === 'all' ? true : r.status === reviewAdminFilter);
  if (!rows.length) {
    list.innerHTML = `<p style="color:var(--muted)">No ${reviewAdminFilter === 'all' ? '' : reviewAdminFilter + ' '}reviews.</p>`;
    return;
  }
  list.replaceChildren(...rows.map(row => {
    const card = document.createElement('article');
    card.className = 'dep-row ' + (row.status === 'approved' ? 'confirmed' : 'pending');
    const pillClass = row.status === 'approved' ? 'ok' : (row.status === 'rejected' ? 'muted' : 'warn');
    card.innerHTML = `
      <div class="dep-row-top">
        <div class="dep-row-who">
          <b>${escapeHtml(row.author_name)} · ${escapeHtml(renderStarsString(row.rating))}</b>
          <span>${escapeHtml(row.service_name || 'Studio service')} · ${escapeHtml(row.source === 'glossgenius_import' ? 'Imported from GlossGenius' : 'Submitted on site')} · ${escapeHtml(formatReviewDate(row.created_at))}</span>
        </div>
        <span class="status-pill ${pillClass}">${escapeHtml(row.status)}</span>
      </div>
      <p style="margin:0;color:var(--cream)">${row.comment ? '“' + escapeHtml(row.comment) + '”' : '(5-star rating with no written comment)'}</p>
    `;
    const actions = document.createElement('div');
    actions.className = 'dep-row-actions';

    const rowButtons = () => [...actions.querySelectorAll('button')];

    if (row.status !== 'approved') {
      const appBtn = document.createElement('button');
      appBtn.type = 'button';
      appBtn.className = 'btn-admin-primary';
      appBtn.textContent = 'Approve & Publish';
      appBtn.onclick = () => runGuardedMutation({
        buttons: rowButtons(),
        statusEl: $('#admin-reviews-status'),
        pendingText: 'Publishing review…',
        errorPrefix: 'Could not approve review',
        run: async () => {
          const { error } = await sb.from('reviews').update({
            status: 'approved',
            reviewed_by: session.user.email || 'admin',
            reviewed_at: new Date().toISOString()
          }).eq('id', row.id);
          if (error) throw error;
          await Promise.all([loadAdminReviews(), loadPublicReviews().then(renderPublicReviews)]);
        }
      });
      actions.append(appBtn);
    }

    if (row.status !== 'rejected') {
      const rejBtn = document.createElement('button');
      rejBtn.type = 'button';
      rejBtn.className = 'btn-admin-ghost';
      rejBtn.textContent = 'Hide';
      rejBtn.onclick = () => runGuardedMutation({
        buttons: rowButtons(),
        statusEl: $('#admin-reviews-status'),
        pendingText: 'Hiding review…',
        errorPrefix: 'Could not hide review',
        run: async () => {
          const { error } = await sb.from('reviews').update({
            status: 'rejected',
            reviewed_by: session.user.email || 'admin',
            reviewed_at: new Date().toISOString()
          }).eq('id', row.id);
          if (error) throw error;
          await Promise.all([loadAdminReviews(), loadPublicReviews().then(renderPublicReviews)]);
        }
      });
      actions.append(rejBtn);
    }

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn-admin-ghost';
    delBtn.textContent = 'Delete';
    delBtn.onclick = () => runGuardedMutation({
      buttons: rowButtons(),
      statusEl: $('#admin-reviews-status'),
      pendingText: 'Deleting review…',
      errorPrefix: 'Could not delete review',
      run: async () => {
        const { error } = await sb.from('reviews').delete().eq('id', row.id);
        if (error) throw error;
        await Promise.all([loadAdminReviews(), loadPublicReviews().then(renderPublicReviews)]);
      }
    });
    actions.append(delBtn);

    card.append(actions);
    return card;
  }));
}

/* ---------------- Admin Decisions (4 Only + 12 Read-only Defaults) ---------------- */
function fitLogosIn(root) {
  requestAnimationFrame(() => {
    root.querySelectorAll('.logo-fit').forEach(stage => {
      const logo = stage.querySelector('.fl-logo');
      if (!logo) return;
      logo.style.transform = 'none';
      const sw = stage.clientWidth - 24;
      const sh = stage.clientHeight - 16;
      const lw = logo.scrollWidth || logo.offsetWidth;
      const lh = logo.scrollHeight || logo.offsetHeight;
      if (!lw || !lh) return;
      const max = Number(stage.dataset.maxScale || 1.6);
      const s = Math.max(0.4, Math.min(max, sw / lw, sh / lh));
      logo.style.transform = `scale(${s.toFixed(3)})`;
    });
  });
}

function renderLogoPicker() {
  const wrap = $('#admin-logo-picker');
  if (!wrap) return;
  const allLogos = window.FAITH_LOGOS || [];
  if (!allLogos.length) return;
  if (window.FAITH_LOGO_API && !document.getElementById('faith-logo-symbols')) {
    window.FAITH_LOGO_API.apply(selectedLogoId);
  }

  wrap.replaceChildren(...allLogos.map((logo, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    const isOn = selectedLogoId === logo.id;
    btn.className = 'logo-choice-card' + (isOn ? ' on' : '');
    btn.dataset.logoId = logo.id;
    btn.setAttribute('aria-label', `Inspect logo ${idx + 1}: ${logo.name}${isOn ? ' (selected)' : ''}`);
    const markup = typeof logo.render === 'function'
      ? logo.render()
      : (window.FAITH_LOGO_API ? window.FAITH_LOGO_API.renderHtml(logo.id) : '');
    btn.innerHTML = `
      <div class="logo-choice-stage logo-fit">${markup}</div>
      <div class="logo-choice-meta"><span>#${idx + 1} · ${escapeHtml(logo.name.replace(' (Default)', ''))}</span>${isOn ? '<span class="logo-on-badge">✓ Selected</span>' : '<span class="logo-zoom-hint">Tap to zoom</span>'}</div>
    `;
    btn.onclick = () => openLogoLightbox(idx);
    return btn;
  }));
  fitLogosIn(wrap);
  renderFaviconPreview();
}

function renderFaviconPreview() {
  const box = $('#favicon-preview');
  if (!box || !window.FAITH_ICON_API) return;
  box.innerHTML = window.FAITH_ICON_API.previewHtml(selectedLogoId);
}

let lightboxIdx = 0;
function openLogoLightbox(idx) {
  const dlg = $('#logo-lightbox');
  const allLogos = window.FAITH_LOGOS || [];
  if (!dlg || !allLogos.length) return;
  lightboxIdx = (idx + allLogos.length) % allLogos.length;
  const logo = allLogos[lightboxIdx];
  const markup = typeof logo.render === 'function' ? logo.render() : '';
  $('#lb-count').textContent = `Logo ${lightboxIdx + 1} of ${allLogos.length} · ${logo.group || ''}`;
  $('#lb-name').textContent = logo.name;
  $('#lb-note').textContent = logo.note || '';
  $('#lb-stage').innerHTML = markup;
  $('#lb-stage-light').innerHTML = markup;
  $('#lb-header').innerHTML = `<span class="lb-header-mock">${markup}</span><span class="lb-header-btn">Book now</span>`;
  if (window.FAITH_ICON_API) $('#lb-icons').innerHTML = window.FAITH_ICON_API.previewHtml(logo.id);
  const sel = $('#lb-select');
  const isOn = selectedLogoId === logo.id;
  sel.textContent = isOn ? '✓ Selected — this is your logo' : 'Select this logo';
  sel.disabled = isOn;
  if (!dlg.open) {
    if (typeof dlg.showModal === 'function') dlg.showModal(); else dlg.setAttribute('open', 'open');
  }
  fitLogosIn(dlg);
}

async function selectLogo(logoId, statusSel = '#dec-logo-status') {
  const logoObj = (window.FAITH_LOGOS || []).find(l => l.id === logoId);
  if (!logoObj) return;
  selectedLogoId = logoObj.id;
  try { localStorage.setItem('faith_logo_preview', logoObj.id); } catch { /* ignore */ }
  if (window.FAITH_LOGO_API) window.FAITH_LOGO_API.apply(logoObj.id); // favicon + touch icon follow via faith-logo-change
  renderLogoPicker();
  await saveLogoChoice(logoObj, statusSel);
}

async function saveLogoChoice(logoObj, statusSel = '#dec-logo-status') {
  const note = ($('#dec-logo-note')?.value || '').trim();
  const st = $(statusSel);
  const ok = await saveDecisionRow('brand_logo', { logo_id: logoObj.id, logo_name: logoObj.name, logo_note: note }, statusSel);
  if (!ok) return false;
  const res = await saveSettingsRows([{ key: 'active_logo', value: logoObj.id }]);
  if (!res.ok) { if (st) st.textContent = 'Logo not published: ' + res.msg; return false; }
  if (st) st.textContent = `Published “${logoObj.name}” — the live site, browser-tab icon and phone icon now use it.`;
  uploadBrandIcons(logoObj.id);
  applyLogoAndPayHandles();
  renderAdminHome();
  return true;
}

// Live publish: host 180/192/512 PNGs so iOS/Android "Add to Home Screen" gets a real image URL.
async function uploadBrandIcons(logoId) {
  if (!sb || !session || !isAdminVerified || !window.FAITH_ICON_API) return;
  try {
    const out = { logo: logoId };
    for (const size of [180, 192, 512]) {
      const blob = await window.FAITH_ICON_API.blob(logoId, size);
      if (!blob) continue;
      const path = `brand/icon-${logoId}-${size}.png`;
      const up = await sb.storage.from('site-images').upload(path, blob, { contentType: 'image/png', upsert: true });
      if (up.error) return;
      out['u' + size] = sb.storage.from('site-images').getPublicUrl(path).data.publicUrl + '?v=' + Date.now();
    }
    await sb.from('site_settings').upsert({ key: 'brand_icon_urls', value: JSON.stringify(out) });
    settings.brand_icon_urls = JSON.stringify(out);
    window.FAITH_BRAND_ICON_URLS = out;
    window.FAITH_ICON_API.refresh();
  } catch { /* data-URL icons stay active */ }
}

function wireLogoLightbox() {
  const dlg = $('#logo-lightbox');
  if (!dlg || dlg.dataset.wired) return;
  dlg.dataset.wired = '1';
  $('#lb-prev').onclick = () => openLogoLightbox(lightboxIdx - 1);
  $('#lb-next').onclick = () => openLogoLightbox(lightboxIdx + 1);
  $('#lb-close').onclick = () => dlg.close();
  $('#lb-select').onclick = async () => {
    const logo = (window.FAITH_LOGOS || [])[lightboxIdx];
    if (!logo) return;
    await selectLogo(logo.id);
    openLogoLightbox(lightboxIdx);
  };
  dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });
  dlg.addEventListener('keydown', e => {
    if (e.key === 'ArrowLeft') { e.preventDefault(); openLogoLightbox(lightboxIdx - 1); }
    if (e.key === 'ArrowRight') { e.preventDefault(); openLogoLightbox(lightboxIdx + 1); }
  });
  let sx = null;
  dlg.addEventListener('touchstart', e => { sx = e.touches[0]?.clientX ?? null; }, { passive: true });
  dlg.addEventListener('touchend', e => {
    if (sx == null) return;
    const dx = (e.changedTouches[0]?.clientX ?? sx) - sx;
    if (Math.abs(dx) > 60) openLogoLightbox(lightboxIdx + (dx < 0 ? 1 : -1));
    sx = null;
  });
  window.addEventListener('resize', () => { if (dlg.open) fitLogosIn(dlg); if ($('#admin-logo-picker')) fitLogosIn($('#admin-logo-picker')); });
}

function renderReadonlyDefaults() {
  const wrap = $('#admin-defaults-list');
  if (!wrap) return;
  wrap.innerHTML = READONLY_DEFAULTS.map(d =>
    `<div class="default-item"><b>${escapeHtml(d.title)}</b><span>${escapeHtml(d.value)}</span></div>`
  ).join('');
}

function hydrateDecisionForms() {
  selectedLogoId = settings.active_logo || localStorage.getItem('faith_logo_preview') || 'faith-studio-signature';
  $$('#admin-panel-settings input[type="radio"]').forEach(input => { input.checked = input.defaultChecked; });
  const logoAns = decisionAnswers.brand_logo || {};
  if ($('#dec-logo-note')) $('#dec-logo-note').value = logoAns.logo_note || '';
  if ($('#dec-logo-status')) $('#dec-logo-status').textContent = logoAns.logo_name ? `Saved: ${logoAns.logo_name}` : '';
  renderLogoPicker();

  renderHoursPicker();
  if ($('#dec-hours-status')) {
    const hasH = !!settings.studio_hours_json || Object.values(decisionAnswers.studio_hours || {}).some(v => String(v || '').trim().length > 0);
    $('#dec-hours-status').textContent = hasH ? 'Saved' : '';
  }

  hydrateAdminSettingsForm();
  hydrateHairPolicyForm();

  const prog = getDecisionsProgress();
  if ($('#admin-decisions-progress')) $('#admin-decisions-progress').textContent = `${prog.done} / ${prog.total} set up`;
}

async function saveDecisionRow(questionKey, payload, statusSelector) {
  const st = $(statusSelector);
  if (!sb || !session || !isAdminVerified) return false;
  const version = decisionLoadVersion;
  if (st) st.textContent = 'Saving…';
  try {
    const res = await sb.from('decision_answers').upsert({
      question_key: questionKey,
      answer: payload,
      updated_by: session.user.email || 'admin',
      updated_at: new Date().toISOString()
    });
    if (res?.error) {
      if (version === decisionLoadVersion && st) st.textContent = 'Not saved: check your connection and try again.';
      return false;
    }
  } catch {
    if (version === decisionLoadVersion && st) st.textContent = 'Not saved: check your connection and try again.';
    return false;
  }
  if (version !== decisionLoadVersion) return true;
  decisionAnswers[questionKey] = payload;
  if (st) st.textContent = 'Saved!';
  const prog = getDecisionsProgress();
  if ($('#admin-decisions-progress')) $('#admin-decisions-progress').textContent = `${prog.done} / ${prog.total} answered`;
  renderAdminHome();
  return true;
}

function getAdminDecisionsErrorContainer() {
  let errBox = $('#admin-decisions-error');
  if (errBox) return errBox;
  const prog = $('#admin-decisions-progress');
  const bar = prog?.closest('.dep-filter-bar');
  if (!bar) return null;
  errBox = document.createElement('div');
  errBox.id = 'admin-decisions-error';
  bar.insertAdjacentElement('afterend', errBox);
  return errBox;
}

async function loadAdminDecisions() {
  const version = ++decisionLoadVersion;
  if (!sb || !session || !isAdminVerified) return;
  const errBox = getAdminDecisionsErrorContainer();
  try {
    const { data, error } = await sb.from('decision_answers').select('question_key,answer');
    if (version !== decisionLoadVersion) return;
    if (error) throw error;
    if (errBox) errBox.replaceChildren();
    decisionAnswers = {};
    (data || []).forEach(r => { decisionAnswers[r.question_key] = r.answer || {}; });
    hydrateDecisionForms();
    renderAdminHome();
  } catch {
    if (version !== decisionLoadVersion) return;
    if (errBox) {
      renderFetchError(
        errBox,
        'Could not load saved studio decisions. Your current answers were kept. Check your connection and try again.',
        () => loadAdminDecisions(),
        { buttonClass: 'btn-admin-ghost' }
      );
    }
    renderAdminHome();
  }
}

/* ---------------- Admin Settings & Photos ---------------- */
function hydrateAdminSettingsForm() {
  const bSet = getBookingSettings();
  if ($('#set-booking-enabled')) $('#set-booking-enabled').checked = bSet.enabled;
  if ($('#set-booking-notice-hours')) $('#set-booking-notice-hours').value = String(bSet.noticeHours);
  if ($('#set-booking-window-days')) $('#set-booking-window-days').value = String(bSet.windowDays);
  if ($('#set-booking-policy-note')) $('#set-booking-policy-note').value = bSet.policyNote || '';
  if ($('#dec-cal-status')) {
    $('#dec-cal-status').textContent = settings.booking_settings_json ? 'Saved' : '';
  }

  if ($('#set-stripe-pk')) $('#set-stripe-pk').value = settings.stripe_publishable_key || '';
  if ($('#set-stripe-endpoint')) $('#set-stripe-endpoint').value = settings.stripe_payment_intent_endpoint || '';
  for (const amount of [20, 50]) {
    if ($('#set-stripe-' + amount)) $('#set-stripe-' + amount).value = settings['stripe_deposit_' + amount + '_url'] || '';
  }
  if ($('#set-paypal-client-id')) $('#set-paypal-client-id').value = settings.paypal_client_id || '';
  const wallets = getEnabledWallets();
  $$('[data-wallet-toggle]').forEach(cb => {
    const key = cb.dataset.walletToggle;
    if (key) cb.checked = wallets[key] !== false;
  });
  const payPill = $('#stripe-connection-pill');
  if (payPill) {
    const ready = hasPaymentsConfigured();
    payPill.className = 'status-pill ' + (ready ? 'ok' : 'muted');
    payPill.textContent = ready ? 'Connected' : 'Ready to connect';
  }

  if ($('#set-dep-retwist')) $('#set-dep-retwist').value = String(parseDepositAmount(settings.deposit_retwist, 20));
  if ($('#set-dep-all3')) $('#set-dep-all3').value = String(parseDepositAmount(settings.deposit_all3, 20));
  if ($('#set-dep-reattach')) $('#set-dep-reattach').value = String(parseDepositAmount(settings.deposit_reattach, 50));

  const nSet = getNotificationSettings();
  if ($('#set-notif-email')) $('#set-notif-email').value = nSet.ownerEmail || '';
  if ($('#set-notif-client-email')) $('#set-notif-client-email').checked = nSet.clientEmailUpdates;
  if ($('#set-notif-hair-banner')) $('#set-notif-hair-banner').checked = nSet.hairBanner;
  if ($('#notifications-status')) {
    $('#notifications-status').textContent = settings.notifications_json ? 'Saved' : '';
  }

  for (let i = 1; i <= 4; i++) {
    if ($('#set-reel-' + i)) $('#set-reel-' + i).value = settings['reel_url_' + i] || '';
    if ($('#set-personal-' + i)) $('#set-personal-' + i).value = settings['personal_url_' + i] || '';
  }
}

/* ---------------- Studio Hours picker (Open/Closed + 15/30-min dropdowns) ---------------- */
let hoursStep = 30;
let hoursDraft = null;
function timeOptions(selected, isEnd) {
  const out = [];
  const startAt = isEnd ? hoursStep : 0;
  const stopAt = isEnd ? 1440 : 1440 - hoursStep;
  const selMin = hhmmToMin(selected);
  let hasSel = false;
  for (let m = startAt; m <= stopAt; m += hoursStep) {
    const val = m >= 1440 ? '24:00' : minToHHMM(m);
    const sel = m === selMin;
    if (sel) hasSel = true;
    out.push(`<option value="${val}"${sel ? ' selected' : ''}>${m >= 1440 ? 'Midnight' : fmtClock(m)}</option>`);
  }
  if (!hasSel && Number.isFinite(selMin)) {
    out.unshift(`<option value="${escapeHtml(selected)}" selected>${selMin >= 1440 ? 'Midnight' : fmtClock(selMin)}</option>`);
  }
  return out.join('');
}
function renderHoursPicker(model) {
  const wrap = $('#hours-picker');
  if (!wrap) return;
  hoursDraft = model || hoursDraft || getHoursModel();
  if (!model && !wrap.dataset.touched) hoursDraft = getHoursModel();
  wrap.replaceChildren(...DAY_ORDER.map(d => {
    const v = hoursDraft[d];
    const row = document.createElement('div');
    row.className = 'hrs-row' + (v.open ? '' : ' closed');
    row.dataset.day = String(d);
    const label = DEFAULT_HOURS_WINDOWS[d].label;
    row.innerHTML = `
      <span class="hrs-day">${label}</span>
      <label class="switch" title="Open or closed">
        <input type="checkbox" data-hrs-open ${v.open ? 'checked' : ''} aria-label="${label} open">
        <span class="switch-track" aria-hidden="true"></span>
        <em>${v.open ? 'Open' : 'Closed'}</em>
      </label>
      <div class="hrs-times">
        <select data-hrs-start aria-label="${label} opening time" ${v.open ? '' : 'disabled'}>${timeOptions(v.start, false)}</select>
        <span class="hrs-to">to</span>
        <select data-hrs-end aria-label="${label} closing time" ${v.open ? '' : 'disabled'}>${timeOptions(v.end, true)}</select>
      </div>
      <span class="hrs-err" role="alert"></span>
    `;
    const openBox = row.querySelector('[data-hrs-open]');
    const s = row.querySelector('[data-hrs-start]');
    const e = row.querySelector('[data-hrs-end]');
    const sync = () => {
      wrap.dataset.touched = '1';
      hoursDraft[d] = { open: openBox.checked, start: s.value, end: e.value };
      row.classList.toggle('closed', !openBox.checked);
      row.querySelector('em').textContent = openBox.checked ? 'Open' : 'Closed';
      s.disabled = e.disabled = !openBox.checked;
      const bad = openBox.checked && hhmmToMin(e.value) <= hhmmToMin(s.value);
      row.querySelector('.hrs-err').textContent = bad ? 'Closing time must be after opening time.' : '';
      updateHoursPreview();
    };
    openBox.onchange = sync; s.onchange = sync; e.onchange = sync;
    return row;
  }));
  updateHoursPreview();
}
function updateHoursPreview() {
  const p = $('#hours-preview');
  if (p && hoursDraft) p.textContent = 'Clients will see: ' + hoursSummaryLines(hoursDraft).join(' · ');
}
function copyMondayTo(days) {
  if (!hoursDraft) return;
  const mon = hoursDraft[1];
  days.forEach(d => { hoursDraft[d] = { ...mon }; });
  $('#hours-picker').dataset.touched = '1';
  renderHoursPicker(hoursDraft);
}
async function saveHours() {
  const st = $('#dec-hours-status');
  if (!hoursDraft) return;
  const bad = DAY_ORDER.find(d => hoursDraft[d].open && hhmmToMin(hoursDraft[d].end) <= hhmmToMin(hoursDraft[d].start));
  if (bad !== undefined) { if (st) st.textContent = `Fix ${DEFAULT_HOURS_WINDOWS[bad].label}: closing time must be after opening time.`; return; }
  const json = JSON.stringify(hoursDraft);
  const text = {};
  const keyFor = { 0: 'hours_sun', 1: 'hours_mon', 2: 'hours_tue', 3: 'hours_wed', 4: 'hours_thu', 5: 'hours_fri', 6: 'hours_sat' };
  DAY_ORDER.forEach(d => {
    const v = hoursDraft[d];
    text[keyFor[d]] = v.open ? `${fmtClock(hhmmToMin(v.start))} – ${fmtClock(hhmmToMin(v.end))}` : 'Closed';
  });
  const res = await saveSettingsRows([{ key: 'studio_hours_json', value: json }]);
  if (!res.ok) { if (st) st.textContent = 'Not saved: ' + res.msg; return; }
  await saveDecisionRow('studio_hours', text, '#dec-hours-status');
  if (st) st.textContent = savedMsg(res, 'Saved! Booking times and every hours list on the site now use these hours.');
  $('#hours-picker').dataset.touched = '';
  applyHoursToPage();
  renderAdminHome();
}

/* ---------------- Voice dictation for logo tweak notes ---------------- */
function wireVoiceDictation(inputEl, btnEl, statusEl) {
  if (!inputEl || !btnEl || btnEl.dataset.dictationWired) return;
  btnEl.dataset.dictationWired = '1';
  const RecognitionCtor = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!RecognitionCtor) {
    btnEl.disabled = false;
    btnEl.addEventListener('click', () => {
      if (statusEl) statusEl.textContent = 'Voice dictation is not supported in this browser — type your note directly.';
      inputEl.focus();
    });
    return;
  }

  let recognition = null;
  let listening = false;
  const setListening = active => {
    listening = active;
    btnEl.classList.toggle('is-listening', active);
    btnEl.setAttribute('aria-pressed', active ? 'true' : 'false');
    const label = btnEl.querySelector('span');
    if (label) label.textContent = active ? 'Stop listening' : 'Dictate';
  };

  btnEl.addEventListener('click', () => {
    if (listening && recognition) {
      try { recognition.stop(); } catch { /* ignore */ }
      setListening(false);
      if (statusEl) statusEl.textContent = 'Dictation stopped.';
      return;
    }

    recognition = new RecognitionCtor();
    recognition.lang = 'en-US';
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;

    setListening(true);
    if (statusEl) statusEl.textContent = 'Listening… speak your tweak note now.';

    recognition.onresult = event => {
      let transcript = '';
      for (let i = event.resultIndex || 0; i < (event.results?.length || 0); i++) {
        const res = event.results[i];
        if (res && res[0]?.transcript) transcript += res[0].transcript + ' ';
      }
      const clean = transcript.trim();
      if (clean) {
        const existing = inputEl.value.trim();
        inputEl.value = existing ? `${existing} ${clean}` : clean;
        inputEl.dispatchEvent(new Event('input', { bubbles: true }));
        if (statusEl) statusEl.textContent = 'Voice note added. Review and tap Save & publish logo.';
      }
    };

    recognition.onerror = event => {
      setListening(false);
      const err = event?.error || 'unknown';
      if (statusEl) {
        statusEl.textContent = err === 'not-allowed' || err === 'service-not-allowed'
          ? 'Microphone permission blocked — allow mic access or type your note.'
          : err === 'no-speech'
            ? 'No speech heard — tap Dictate and speak clearly.'
            : 'Voice dictation unavailable right now — type your note directly.';
      }
    };

    recognition.onend = () => {
      setListening(false);
    };

    try {
      recognition.start();
    } catch {
      setListening(false);
      if (statusEl) statusEl.textContent = 'Could not start microphone — type your note directly.';
    }
  });
}

/* ---------------- Hair photo rule (setup-hair) ---------------- */
function hydrateHairPolicyForm() {
  const p = getHairPolicy();
  $$('[data-hair-req]').forEach(cb => { cb.checked = p.required.includes(cb.dataset.hairReq); });
  if ($('#hair-ask-all')) $('#hair-ask-all').checked = p.ask_all;
  if ($('#hair-remind-days')) $('#hair-remind-days').value = String(p.remind_days);
  if ($('#hair-policy-status')) $('#hair-policy-status').textContent = settings.hair_photo_policy ? 'Saved' : '';
}
async function saveHairPolicy() {
  const policy = {
    required: $$('[data-hair-req]').filter(cb => cb.checked).map(cb => cb.dataset.hairReq),
    ask_all: !!$('#hair-ask-all')?.checked,
    remind_days: Number($('#hair-remind-days')?.value || 2)
  };
  const res = await saveSettingsRows([{ key: 'hair_photo_policy', value: JSON.stringify(policy) }]);
  if ($('#hair-policy-status')) $('#hair-policy-status').textContent = savedMsg(res, 'Saved! Clients see this rule right after booking and in My Account.');
  renderAdminHome();
}

/* ---------------- Services & Prices editor ---------------- */
let servicesDraft = null;
function renderServicesEditor(model) {
  const wrap = $('#services-editor-list');
  if (!wrap) return;
  servicesDraft = model || buildServicesModel();
  wrap.replaceChildren(...servicesDraft.map((s, i) => {
    const art = document.createElement('article');
    art.className = 'svc-edit' + (s.active ? '' : ' off');
    art.dataset.serviceKey = s.key;
    art.innerHTML = `
      <div class="svc-edit-head">
        ${orderControls(escapeHtml(s.name || 'New service'))}
        <label class="switch" title="Show this service to clients">
          <input type="checkbox" data-f="active" ${s.active ? 'checked' : ''} aria-label="Show ${escapeHtml(s.name)} to clients">
          <span class="switch-track" aria-hidden="true"></span>
          <em>${s.active ? 'Shown to clients' : 'Hidden'}</em>
        </label>
      </div>
      <div class="svc-edit-grid">
        <label>Service name<input type="text" data-f="name" maxlength="60" value="${escapeHtml(s.name)}"></label>
        <label>Price shown<input type="text" data-f="price" maxlength="30" placeholder="$70" value="${escapeHtml(s.price)}"></label>
        <label>Duration<input type="text" data-f="duration" maxlength="30" placeholder="2 hr" value="${escapeHtml(s.duration)}"></label>
        <label>Deposit ($)<input type="number" data-f="deposit" min="0" step="1" value="${escapeHtml(s.deposit)}"></label>
        <label class="span2">Short description<textarea data-f="desc" maxlength="220" rows="2">${escapeHtml(s.desc)}</textarea></label>
      </div>
      ${s.custom ? '<div><button type="button" class="btn-admin-ghost" data-svc-remove>Remove this service</button></div>' : ''}
    `;
    art.querySelector('[data-move="up"]').disabled = i === 0;
    art.querySelector('[data-move="down"]').disabled = i === servicesDraft.length - 1;
    art.querySelectorAll('[data-f]').forEach(inp => {
      inp.addEventListener('input', () => {
        const f = inp.dataset.f;
        s[f] = f === 'active' ? inp.checked : (f === 'deposit' ? Math.max(0, Number(inp.value) || 0) : inp.value);
        if (f === 'active') {
          art.classList.toggle('off', !inp.checked);
          art.querySelector('.switch em').textContent = inp.checked ? 'Shown to clients' : 'Hidden';
        }
        if (f === 'name') {
          const name = inp.value || 'New service';
          art.querySelector('.svc-edit-head b').textContent = name;
          art.querySelectorAll('[data-move]').forEach(btn => btn.setAttribute('aria-label', `Move ${name} ${btn.dataset.move}`));
        }
        $('#services-status').textContent = 'Unsaved changes';
      });
      if (inp.type === 'checkbox') inp.addEventListener('change', () => inp.dispatchEvent(new Event('input')));
    });
    art.querySelector('[data-svc-remove]')?.addEventListener('click', () => {
      servicesDraft.splice(servicesDraft.indexOf(s), 1);
      renderServicesEditor(servicesDraft);
      $('#services-status').textContent = 'Unsaved changes';
    });
    return art;
  }));
}
async function saveServices() {
  const st = $('#services-status');
  if (!servicesDraft) return;
  if (!servicesDraft.some(s => s.active && s.key !== 'mobile')) { st.textContent = 'Keep at least one service available to book.'; return; }
  const clean = servicesDraft.map(s => ({
    key: s.key,
    name: String(s.name || '').trim().slice(0, 60) || 'Service',
    price: String(s.price || '').trim().slice(0, 30),
    duration: String(s.duration || '').trim().slice(0, 30),
    desc: String(s.desc || '').trim().slice(0, 220),
    deposit: Math.max(0, Number(s.deposit) || 0),
    active: s.active !== false
  }));
  const dep = k => String(clean.find(s => s.key === k)?.deposit ?? '');
  const rows = [
    { key: 'services_json', value: JSON.stringify(clean) },
    { key: 'deposit_retwist', value: dep('retwist') },
    { key: 'deposit_all3', value: dep('all3') },
    { key: 'deposit_reattach', value: dep('reattach') }
  ].filter(r => r.value !== '');
  st.textContent = 'Saving…';
  const editor = $('#services-editor');
  editor.inert = true;
  let res;
  try {
    res = await saveSettingsRows(rows);
  } catch {
    res = { ok: false };
  } finally {
    editor.inert = false;
  }
  st.textContent = res.ok ? 'Menu saved' : !session
    ? 'Use your studio email and password to save changes.'
    : 'Menu not saved. Check your connection and try again.';
  if (res.ok) {
    applyServicesToPage();
    applyLogoAndPayHandles();
    renderBookingChoices();
    updateBookingSummaryStrip();
    renderServicesEditor();
    hydrateAdminSettingsForm();
    syncCalWizard();
    renderAdminHome();
  }
}

/* ---------------- Photo editor (slot-aware, focal point, mobile sheet) ---------------- */
const SLOT_GROUPS = [
  { title: 'Home & Faith', match: s => ['hero', 'avatar', 'portrait'].includes(s) },
  { title: 'Service cards', match: s => s.startsWith('svc-') },
  { title: 'From the chair (Home)', match: s => s.startsWith('reel-') },
  { title: 'Gallery · Behind the Chair', match: s => /^gallery-[1-4]$/.test(s) },
  { title: 'Gallery · Faith tiles', match: s => /^gallery-[5-8]$/.test(s) },
  { title: 'About', match: s => s.startsWith('about') }
];
const SLOT_WHERE = {
  hero: 'Home · top of the page',
  avatar: 'Home · small round photo',
  portrait: 'Home “Meet Faith” + About page',
  'svc-retwist': 'Home menu tile · Services page · Gallery',
  'svc-all3': 'Home menu tile · Services page · Gallery',
  'svc-reattach': 'Home menu tile · Services page · Gallery',
  'svc-mobile': 'Home mobile band · Services page · Gallery',
  'about-mini': 'About page'
};
for (let i = 1; i <= 4; i++) { LABELS['gallery-' + i] = 'Behind the Chair · tile ' + i; SLOT_WHERE['gallery-' + i] = 'Gallery page · opens the lookbook'; }
for (let i = 5; i <= 8; i++) { LABELS['gallery-' + i] = 'Faith · tile ' + (i - 4); SLOT_WHERE['gallery-' + i] = 'Gallery page · links to Faith’s posts'; }
for (let i = 1; i <= 4; i++) SLOT_WHERE['reel-' + i] = 'Home · “From the chair” strip';
for (let i = 1; i <= 4; i++) SLOT_WHERE['about-' + i] = 'About page photo strip';
function slotGroup(slot) { return (SLOT_GROUPS.find(g => g.match(slot)) || { title: 'Photos' }).title; }

function canEditPhotosLive() { return !!(sb && session && isAdminVerified); }

function renderSlots() {
  const grid = $('#slot-grid');
  if (!grid) return;
  const slots = Object.keys(defaults);
  grid.replaceChildren(...SLOT_GROUPS.map(g => {
    const mine = slots.filter(g.match);
    if (!mine.length) return document.createDocumentFragment();
    const sec = document.createElement('section');
    sec.className = 'slot-group';
    sec.innerHTML = `<h3>${escapeHtml(g.title)}</h3>`;
    const row = document.createElement('div');
    row.className = 'slot-row';
    mine.forEach(slot => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'slot-card';
      const custom = !!currentImages[slot];
      b.innerHTML = `<span class="slot-img"><img src="${escapeHtml(currentImages[slot] || defaults[slot].src)}" alt="${escapeHtml(LABELS[slot] || slot)}" loading="lazy"><span class="slot-edit">✎ Edit</span></span>
        <span class="slot-name">${escapeHtml(LABELS[slot] || slot)}</span>
        <span class="slot-state ${custom ? 'custom' : ''}">${custom ? 'Your photo' : 'Starter photo'}</span>`;
      b.onclick = () => openPhotoEditor(slot, b);
      row.append(b);
    });
    sec.append(row);
    return sec;
  }));
}

const pe = { slot: null, target: null, src: '', img: null, fx: 0.5, fy: 0.3, changed: false };

function openPhotoEditor(slot, anchorEl) {
  const dlg = $('#photo-editor');
  if (!dlg || !defaults[slot]) return;
  pe.slot = slot;
  pe.target = slot;
  pe.changed = false;
  pe.fx = 0.5;
  pe.fy = 0.3;
  const sel = $('#pe-slot');
  if (sel) {
    sel.innerHTML = SLOT_GROUPS.map(g => {
      const opts = Object.keys(defaults).filter(g.match).map(s => `<option value="${s}"${s === slot ? ' selected' : ''}>${escapeHtml(LABELS[s] || s)}</option>`).join('');
      return opts ? `<optgroup label="${escapeHtml(g.title)}">${opts}</optgroup>` : '';
    }).join('');
  }
  updatePeHeader();
  const lib = $('#pe-lib');
  if (lib) {
    const seen = new Set();
    lib.replaceChildren();
    [...Object.values(currentImages), ...Object.values(defaults).map(d => d.src)].forEach(src => {
      if (!src || seen.has(src)) return;
      seen.add(src);
      const b = document.createElement('button');
      b.type = 'button';
      b.innerHTML = `<img src="${escapeHtml(src)}" alt="Photo you already have" loading="lazy">`;
      b.onclick = () => { peLoad(src); pe.changed = true; };
      lib.append(b);
    });
  }
  $('#pe-status').textContent = canEditPhotosLive() ? 'Saving updates the live site right away.' : 'Sign in as studio admin to save live.';
  $('#pe-reset').hidden = !currentImages[slot];
  peLoad(currentImages[slot] || defaults[slot].src);

  // Position: anchored popover near the clicked photo on desktop; bottom sheet on phones (CSS).
  dlg.style.removeProperty('top');
  dlg.style.removeProperty('left');
  dlg.classList.remove('anchored');
  if (typeof dlg.showModal === 'function') dlg.showModal(); else dlg.setAttribute('open', 'open');
  if (anchorEl && window.innerWidth >= 900) {
    const r = anchorEl.getBoundingClientRect();
    const w = Math.min(560, window.innerWidth - 32);
    const h = Math.min(dlg.offsetHeight || 640, window.innerHeight - 32);
    let left = r.right + 16;
    if (left + w > window.innerWidth - 16) left = Math.max(16, r.left - w - 16);
    if (left < 16) left = Math.max(16, (window.innerWidth - w) / 2);
    const top = Math.min(Math.max(16, r.top - 40), window.innerHeight - h - 16);
    dlg.classList.add('anchored');
    dlg.style.left = `${Math.round(left)}px`;
    dlg.style.top = `${Math.round(Math.max(16, top))}px`;
    dlg.style.setProperty('--pe-top', dlg.style.top);
  }
}

function updatePeHeader() {
  const t = pe.target;
  $('#pe-group').textContent = slotGroup(t);
  $('#pe-title').textContent = LABELS[t] || t;
  $('#pe-where').textContent = 'Shows on: ' + (SLOT_WHERE[t] || 'your site');
  const ratio = defaults[t]?.ratio || 0.8;
  const prev = $('#pe-preview');
  if (prev) prev.style.aspectRatio = `${ratio}`;
  const note = $('#pe-ratio');
  if (note) note.textContent = ratio > 1.05 ? 'Wide crop' : (ratio < 0.95 ? 'Tall crop' : 'Square crop');
}

function peLoad(src) {
  const im = new Image();
  im.crossOrigin = 'anonymous';
  im.onload = () => {
    pe.img = im;
    pe.src = src;
    const view = $('#pe-img');
    view.src = src;
    const prev = $('#pe-preview-img');
    prev.src = src;
    peFocus();
  };
  im.onerror = () => { $('#pe-status').textContent = 'That photo could not be loaded. Try another.'; };
  im.src = src;
}

function peFocus() {
  const dot = $('#pe-focus');
  if (dot) { dot.style.left = `${pe.fx * 100}%`; dot.style.top = `${pe.fy * 100}%`; }
  const prev = $('#pe-preview-img');
  if (prev) prev.style.objectPosition = `${pe.fx * 100}% ${pe.fy * 100}%`;
}

function renderCrop(maxW) {
  const im = pe.img;
  if (!im) return null;
  const ratio = defaults[pe.target]?.ratio || 0.8;
  const w = Math.min(maxW, im.naturalWidth || im.width);
  const h = Math.round(w / ratio);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  const scale = Math.max(w / im.width, h / im.height);
  const dw = im.width * scale;
  const dh = im.height * scale;
  ctx.drawImage(im, (w - dw) * pe.fx, (h - dh) * pe.fy, dw, dh);
  return c;
}

async function savePhotoEditor() {
  const st = $('#pe-status');
  const slot = pe.target;
  if (!pe.img || !slot) return;
  if (!canEditPhotosLive()) { st.textContent = 'Sign in as studio admin to save live.'; return; }
  await runGuardedMutation({
    buttons: [$('#pe-save'), $('#pe-reset')],
    statusEl: st,
    pendingText: 'Saving photo to the live site…',
    errorPrefix: 'Not saved',
    run: async () => {
      const c = renderCrop(1400);
      let blob = null;
      try { blob = await new Promise(res => c.toBlob(res, 'image/webp', 0.86)); } catch { blob = null; }
      if (!blob) throw new Error('This photo can’t be processed here. Upload it from your device instead.');
      const path = `${slot}-${Date.now()}.webp`;
      const up = await sb.storage.from('site-images').upload(path, blob, { contentType: 'image/webp', upsert: true });
      if (up.error) throw up.error;
      const url = sb.storage.from('site-images').getPublicUrl(path).data.publicUrl;
      const { error } = await sb.from('site_images').upsert({ slot, url, updated_at: new Date().toISOString() });
      if (error) throw error;
      currentImages[slot] = url;
      applySlots();
      renderSlots();
      renderAdminHome();
      if (st) st.textContent = '';
      $('#photo-editor').close();
      showPeToast(`${LABELS[slot] || slot} updated.`);
    }
  });
}

async function resetPhotoSlot() {
  const slot = pe.target;
  const st = $('#pe-status');
  if (!slot) return;
  if (!canEditPhotosLive()) { st.textContent = 'Sign in as studio admin to restore live photos.'; return; }
  await runGuardedMutation({
    buttons: [$('#pe-reset'), $('#pe-save')],
    statusEl: st,
    pendingText: 'Restoring original photo…',
    errorPrefix: 'Not restored',
    run: async () => {
      const { error } = await sb.from('site_images').delete().eq('slot', slot);
      if (error) throw error;
      delete currentImages[slot];
      applySlots();
      renderSlots();
      renderAdminHome();
      if (st) st.textContent = '';
      $('#photo-editor').close();
    }
  });
}

function showPeToast(text) {
  let t = $('#pe-toast');
  if (!t) {
    t = document.createElement('div');
    t.id = 'pe-toast';
    t.className = 'pe-toast';
    t.setAttribute('role', 'status');
    document.body.append(t);
  }
  t.textContent = text;
  t.hidden = false;
  clearTimeout(showPeToast._t);
  showPeToast._t = setTimeout(() => { t.hidden = true; }, 3200);
}

function wirePhotoEditor() {
  const dlg = $('#photo-editor');
  if (!dlg || dlg.dataset.wired) return;
  dlg.dataset.wired = '1';
  const view = $('#pe-img');
  const setFromEvent = e => {
    const r = view.getBoundingClientRect();
    const p = e.touches ? e.touches[0] : e;
    pe.fx = Math.min(1, Math.max(0, (p.clientX - r.left) / r.width));
    pe.fy = Math.min(1, Math.max(0, (p.clientY - r.top) / r.height));
    pe.changed = true;
    peFocus();
  };
  view.addEventListener('click', setFromEvent);
  let dragging = false;
  view.addEventListener('pointerdown', e => { dragging = true; setFromEvent(e); view.setPointerCapture?.(e.pointerId); });
  view.addEventListener('pointermove', e => { if (dragging) setFromEvent(e); });
  view.addEventListener('pointerup', () => { dragging = false; });
  $('#pe-file').onchange = e => {
    const f = e.target.files?.[0];
    if (!f) return;
    if (!isImageFile(f)) { $('#pe-status').textContent = 'Images only (JPG, PNG, WEBP, or HEIC).'; return; }
    pe.changed = true;
    peLoad(URL.createObjectURL(f));
    e.target.value = '';
  };
  $('#pe-slot').onchange = e => { pe.target = e.target.value; updatePeHeader(); $('#pe-reset').hidden = !currentImages[pe.target]; };
  $('#pe-save').onclick = savePhotoEditor;
  $('#pe-reset').onclick = resetPhotoSlot;
  $('#pe-cancel').onclick = () => dlg.close();
  $('#pe-close').onclick = () => dlg.close();
  dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });
}

// "Edit photos right on the site": every photo gets a labeled badge; tap opens the editor where you tapped.
let photoEditOnPage = false;
function setPhotoEditOnPage(on) {
  photoEditOnPage = !!on && isAdminVerified;
  try { sessionStorage.setItem('faith_pe_onpage', photoEditOnPage ? '1' : ''); } catch { /* ignore */ }
  document.body.classList.toggle('pe-onpage', photoEditOnPage);
  $$('.pe-badge').forEach(b => b.remove());
  if (photoEditOnPage) {
    $$('main img[data-slot]').forEach(img => {
      if (img.closest('#admin')) return;
      const host = img.parentElement;
      if (!host) return;
      host.classList.add('pe-host');
      const badge = document.createElement('span');
      badge.className = 'pe-badge';
      badge.textContent = '✎ ' + (LABELS[img.dataset.slot] || img.dataset.slot);
      host.append(badge);
    });
  }
  const bar = $('#pe-onpage-bar');
  if (bar) bar.hidden = !photoEditOnPage;
}
function wirePhotoEditOnPage() {
  document.addEventListener('click', e => {
    if (!photoEditOnPage) return;
    const host = e.target.closest('.pe-host');
    const img = host?.querySelector('img[data-slot]') || e.target.closest('img[data-slot]');
    if (!img || img.closest('#admin') || img.closest('dialog')) return;
    e.preventDefault();
    e.stopPropagation();
    openPhotoEditor(img.dataset.slot, img);
  }, true);
  $('#pe-onpage-done')?.addEventListener('click', () => { setPhotoEditOnPage(false); location.hash = '#admin?tab=photos'; });
  $('#pe-onpage-start')?.addEventListener('click', () => { setPhotoEditOnPage(true); location.hash = '#home'; });
}

/* ---------------- Admin Auth & Wiring ---------------- */
function setAdminAuthMode(mode) {
  const linkForm = $('#signin-form');
  const otpDetails = $('#admin-otp-details');
  const pwForm = $('#admin-password-form');
  $$('[data-admin-auth-mode]').forEach(b => b.classList.toggle('on', b.dataset.adminAuthMode === mode));
  if (linkForm) linkForm.hidden = mode !== 'link';
  if (otpDetails) otpDetails.hidden = mode !== 'link';
  if (pwForm) pwForm.hidden = mode !== 'password';
}

function base64UrlEncode(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function randomBase64Url(byteLength = 32) {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return base64UrlEncode(bytes);
}

async function sha256Base64Url(input) {
  const encoded = new TextEncoder().encode(String(input));
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  return base64UrlEncode(new Uint8Array(digest));
}

function constantTimeEqual(a, b) {
  const left = String(a || '');
  const right = String(b || '');
  if (!left || left.length !== right.length) return false;
  let diff = 0;
  for (let i = 0; i < left.length; i += 1) {
    diff |= left.charCodeAt(i) ^ right.charCodeAt(i);
  }
  return diff === 0;
}

function readPendingOgIdPkceFrom(store) {
  try {
    const raw = store.getItem(OGID_PKCE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed.verifier !== 'string' || !parsed.verifier) {
      store.removeItem(OGID_PKCE_STORAGE_KEY);
      return null;
    }
    if (parsed.state !== undefined && typeof parsed.state !== 'string') {
      store.removeItem(OGID_PKCE_STORAGE_KEY);
      return null;
    }
    const createdAt = Number(parsed.createdAt || 0);
    if (!Number.isFinite(createdAt) || createdAt <= 0 || Date.now() - createdAt > OGID_PKCE_TTL_MS) {
      store.removeItem(OGID_PKCE_STORAGE_KEY);
      return null;
    }
    return { ...parsed, createdAt };
  } catch {
    try { store.removeItem(OGID_PKCE_STORAGE_KEY); } catch { /* ignore */ }
    return null;
  }
}

function loadPendingOgIdPkce() {
  const fromSession = readPendingOgIdPkceFrom(sessionStorage);
  const fromLocal = readPendingOgIdPkceFrom(localStorage);
  if (fromSession && fromLocal) {
    return fromLocal.createdAt >= fromSession.createdAt ? fromLocal : fromSession;
  }
  return fromLocal || fromSession || null;
}

function savePendingOgIdPkce(record) {
  const serialized = JSON.stringify(record);
  try { sessionStorage.setItem(OGID_PKCE_STORAGE_KEY, serialized); } catch { /* ignore */ }
  try { localStorage.setItem(OGID_PKCE_STORAGE_KEY, serialized); } catch { /* ignore */ }
}

function clearPendingOgIdPkce() {
  try {
    sessionStorage.removeItem(OGID_PKCE_STORAGE_KEY);
    sessionStorage.removeItem('faith_ogid_oauth_pending');
  } catch { /* ignore */ }
  try {
    localStorage.removeItem(OGID_PKCE_STORAGE_KEY);
  } catch { /* ignore */ }
}

function sanitizeOgIdSession(next) {
  if (!next || !next.access_token) return null;
  return {
    access_token: String(next.access_token),
    expires_at: Number(next.expires_at) || 0,
    user: next.user || null
  };
}

function loadOgIdSession() {
  try { localStorage.removeItem(OGID_STORAGE_KEY); } catch { /* ignore */ }
  try {
    const raw = sessionStorage.getItem(OGID_STORAGE_KEY);
    if (!raw) return null;
    const parsed = sanitizeOgIdSession(JSON.parse(raw));
    if (!parsed || !parsed.access_token || !parsed.user?.email) {
      sessionStorage.removeItem(OGID_STORAGE_KEY);
      return null;
    }
    if (parsed.expires_at && parsed.expires_at * 1000 < Date.now()) {
      sessionStorage.removeItem(OGID_STORAGE_KEY);
      return null;
    }
    return parsed;
  } catch { return null; }
}

function saveOgIdSession(next) {
  const sanitized = sanitizeOgIdSession(next);
  ogIdSession = sanitized;
  if (sanitized?.access_token) {
    activeOgIdLogoutToken = sanitized.access_token;
  }
  try { localStorage.removeItem(OGID_STORAGE_KEY); } catch { /* ignore */ }
  try {
    if (sanitized) sessionStorage.setItem(OGID_STORAGE_KEY, JSON.stringify(sanitized));
    else sessionStorage.removeItem(OGID_STORAGE_KEY);
  } catch { /* ignore */ }
}

async function fetchOgIdUser(accessToken) {
  if (!accessToken) return null;
  try {
    const res = await fetch(`${OGID_SUPABASE_URL}/auth/v1/user`, {
      headers: { apikey: OGID_ANON_KEY, Authorization: `Bearer ${accessToken}` }
    });
    if (!res.ok) return null;
    const user = await res.json();
    return user && user.email ? user : null;
  } catch { return null; }
}

async function exchangeOgIdPkceCode(code, codeVerifier) {
  if (!code || !codeVerifier) {
    return { ok: false, error: 'Missing OG-ID authorization code or verifier.' };
  }
  try {
    const res = await fetch(`${OGID_SUPABASE_URL}/auth/v1/token?grant_type=pkce`, {
      method: 'POST',
      headers: { apikey: OGID_ANON_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ auth_code: code, code_verifier: codeVerifier })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.access_token) {
      return {
        ok: false,
        error: data.error_description || data.msg || data.message || 'Could not verify OG-ID sign-in. Try signing in again.'
      };
    }
    return {
      ok: true,
      access_token: data.access_token,
      expires_in: Number(data.expires_in || 3600),
      expires_at: data.expires_in ? Math.floor(Date.now() / 1000) + Number(data.expires_in) : (data.expires_at || 0),
      user: data.user || null
    };
  } catch {
    return { ok: false, error: 'Could not reach OG-ID sign-in verification. Try signing in again.' };
  }
}

async function revokeOgIdSession(accessToken) {
  const token = String(accessToken || '').trim();
  if (!token) return;
  const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), SIGNOUT_TIMEOUT_MS) : null;
  try {
    await fetch(`${OGID_SUPABASE_URL}/auth/v1/logout`, {
      method: 'POST',
      headers: {
        apikey: OGID_ANON_KEY,
        Authorization: `Bearer ${token}`
      },
      signal: ctrl ? ctrl.signal : undefined
    });
  } catch { /* still clear local state */ }
  finally {
    if (timer) clearTimeout(timer);
  }
}

async function startOgIdOAuth() {
  if (!globalThis.crypto?.getRandomValues || !globalThis.crypto?.subtle?.digest) {
    const statusEl = $('#signin-status');
    if (statusEl) statusEl.textContent = 'Secure sign-in requires a browser with Web Crypto support.';
    return;
  }
  const verifier = randomBase64Url(32);
  const state = randomBase64Url(32);
  const codeChallenge = await sha256Base64Url(verifier);
  try {
    sessionStorage.setItem('faith_auth_target', 'admin');
    sessionStorage.removeItem('faith_ogid_oauth_pending');
  } catch { /* ignore */ }
  savePendingOgIdPkce({ verifier, state, createdAt: Date.now() });
  const redirectTo = `${location.origin}/admin/?ogid=1`;
  const authorizeUrl = new URL(`${OGID_SUPABASE_URL}/auth/v1/authorize`);
  authorizeUrl.searchParams.set('provider', 'google');
  authorizeUrl.searchParams.set('redirect_to', redirectTo);
  authorizeUrl.searchParams.set('code_challenge', codeChallenge);
  authorizeUrl.searchParams.set('code_challenge_method', 's256');
  location.assign(authorizeUrl.toString());
}

async function signInOgIdPassword(email, password) {
  const res = await fetch(`${OGID_SUPABASE_URL}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: OGID_ANON_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    return { error: data.error_description || data.msg || data.message || 'OG-ID sign-in failed.' };
  }
  const user = data.user || await fetchOgIdUser(data.access_token);
  if (!user || !user.email) return { error: 'OG-ID account email missing.' };
  const s = {
    access_token: data.access_token,
    expires_at: data.expires_in ? Math.floor(Date.now() / 1000) + Number(data.expires_in) : (data.expires_at || 0),
    user
  };
  saveOgIdSession(s);
  return { session: s };
}

async function exchangeOgIdToken(accessToken) {
  const client = sb || await ensureSupabaseClient();
  if (!client) return { ok: false, unavailable: true, error: 'Studio database is not configured.' };
  return exchangeOgIdForStudioSession({
    sb: client,
    ogIdAccessToken: accessToken,
    supabaseUrl: cfg.url,
    supabaseAnonKey: cfg.key
  });
}

async function refreshAdminView() {
  const epoch = authSignOutEpoch;
  const loading = $('#admin-auth-loading');
  const gate = $('#admin-signin-gate');
  const app = $('#admin-app');
  const userBar = $('#admin-user-bar');
  const signedEmail = $('#signed-email');
  const notAdminBox = $('#admin-not-authorized');

  if (loading) loading.hidden = !authCallbackInFlight;
  if (authCallbackInFlight) {
    if (gate) gate.hidden = true;
    if (app) app.hidden = true;
    if (notAdminBox) notAdminBox.hidden = true;
    return;
  }

  if (authCallbackError && authCallbackError.target === 'admin') {
    const st = $('#signin-status');
    if (st) st.textContent = authCallbackError.message;
    authCallbackError = null;
  }

  if (!signOutInProgress && !ogIdSession) ogIdSession = loadOgIdSession();
  const activeAuth = signOutInProgress ? null : (session || ogIdSession);

  if (!activeAuth) {
    isAdminVerified = false;
    if (userBar) userBar.hidden = true;
    if (signedEmail) signedEmail.textContent = '';
    if ($('#admin-acct-label')) $('#admin-acct-label').textContent = 'Not signed in';
    $('#admin-acct-btn')?.classList.remove('is-signed-in');
    if (notAdminBox) notAdminBox.hidden = true;
    if (gate) gate.hidden = false;
    if (app) app.hidden = true;
    return;
  }

  const activeEmail = activeAuth.user?.email || '';
  if (signedEmail) signedEmail.textContent = session ? (activeEmail || 'Signed in') : `${activeEmail || 'OG-ID'} (OG-ID)`;
  if (userBar) userBar.hidden = false;
  if ($('#admin-acct-label')) $('#admin-acct-label').textContent = 'Studio account';
  $('#admin-acct-btn')?.classList.add('is-signed-in');

  // Verify studio admin privilege via real Supabase session + is_studio_admin()
  // (upgrading any OG-ID session via ogid-admin-session first; fail closed on denial).
  const accessCheck = await verifyAdminAccess({
    sb,
    session,
    ogIdSession,
    exchangeOgId: exchangeOgIdToken,
    fetchOgIdUser,
    clearOgIdSession: () => saveOgIdSession(null),
    setSession: next => {
      if (epoch === authSignOutEpoch && !signOutInProgress) session = next;
    }
  });
  if (epoch !== authSignOutEpoch || signOutInProgress) {
    isAdminVerified = false;
    if (app) app.hidden = true;
    if (gate) gate.hidden = false;
    return;
  }
  if (accessCheck.session) session = accessCheck.session;
  const allowed = accessCheck.allowed;
  if (signedEmail && session) signedEmail.textContent = session.user?.email || activeEmail || 'Signed in';

  if (allowed && session && sb) {
    try {
      const check = await sb.from('site_settings').select('key,value');
      if (epoch !== authSignOutEpoch || signOutInProgress) return;
      if (!check.error && Array.isArray(check.data)) {
        settings = {};
        check.data.forEach(r => { settings[r.key] = r.value; });
        realSiteSchemaReady = settings.real_site_schema_ready === 'true';
        round5SchemaReady = settings.round5_repair_schema_ready === 'true';
            applyRound6Settings();
      }
    } catch { /* keep public settings loaded earlier */ }
  }

  if (epoch !== authSignOutEpoch || signOutInProgress) {
    isAdminVerified = false;
    if (app) app.hidden = true;
    if (gate) gate.hidden = false;
    return;
  }

  isAdminVerified = allowed;
  if (!allowed && (
    accessCheck.via === 'ogid_invalid' ||
    accessCheck.via === 'ogid_gateway_refused' ||
    accessCheck.reason === 'email_not_confirmed'
  )) {
    if (userBar) userBar.hidden = true;
    if (signedEmail) signedEmail.textContent = '';
    if ($('#admin-acct-label')) $('#admin-acct-label').textContent = 'Not signed in';
    $('#admin-acct-btn')?.classList.remove('is-signed-in');
    if (notAdminBox) notAdminBox.hidden = true;
    if (gate) gate.hidden = false;
    if (app) app.hidden = true;
    const st = $('#signin-status');
    if (st && accessCheck.error) st.textContent = accessCheck.error;
    return;
  }
  if (gate) gate.hidden = true;
  if (notAdminBox) notAdminBox.hidden = allowed;
  if (app) app.hidden = !allowed;

  if (allowed) {
    renderAdminPanels();
    await Promise.all([
      loadAdminDecisions(),
      loadAdminBookings(),
      loadAdminReviews(),
      loadAdminClientPhotos(),
      loadAdminProfiles()
    ]);
  }
}

function renderAdminPanels() {
  renderSlots();
  hydrateAdminSettingsForm();
  renderServicesEditor();
  renderAdminHome();
  if (!isAdminVerified) {
    const rl = $('#admin-reviews-list');
    if (rl) rl.innerHTML = '<p style="color:var(--muted)">Sign in as studio admin to moderate real client reviews. Your two verified reviews stay live on the site.</p>';
    const cp = $('#admin-client-photos-list');
    if (cp) cp.innerHTML = '';
    if ($('#admin-client-photos-status')) $('#admin-client-photos-status').textContent = 'Sign in to see client consultation photos.';
  }
}

async function ensureAdminBooted() {
  if (adminBooted) return;
  adminBooted = true;
  wirePhotoEditor();
  wireLogoLightbox();
  renderReadonlyDefaults();
  wireAccountMenu();

  $$('[data-admin-auth-mode]').forEach(btn => {
    btn.onclick = () => setAdminAuthMode(btn.dataset.adminAuthMode || 'link');
  });

  $$('.admin-tab').forEach(btn => {
    btn.onclick = () => setAdminTab(btn.dataset.adminTab);
  });
  $$('[data-jump-tab]').forEach(btn => {
    btn.onclick = () => jumpToAdmin(btn.dataset.jumpTab, btn.dataset.jumpAnchor);
  });

  $$('.rev-filter-btn').forEach(btn => {
    btn.onclick = () => {
      reviewAdminFilter = btn.dataset.revFilter || 'all';
      $$('.rev-filter-btn').forEach(b => b.classList.toggle('on', b === btn));
      renderAdminReviewsList();
    };
  });
  if ($('#refresh-reviews')) $('#refresh-reviews').onclick = () => loadAdminReviews();

  // Hours picker
  $('#hours-step')?.addEventListener('change', e => { hoursStep = Number(e.target.value) || 30; renderHoursPicker(hoursDraft); });
  $('#hours-copy-weekdays')?.addEventListener('click', () => copyMondayTo([2, 3, 4, 5]));
  $('#hours-copy-all')?.addEventListener('click', () => copyMondayTo([2, 3, 4, 5, 6, 0]));
  $('#hours-load-imported')?.addEventListener('click', () => { $('#hours-picker').dataset.touched = '1'; renderHoursPicker(defaultHoursModel()); });
  $('#save-dec-hours')?.addEventListener('click', saveHours);

  // Logo + voice dictation
  wireVoiceDictation($('#dec-logo-note'), $('#dec-logo-note-mic'), $('#dec-logo-note-dictation-status'));
  if ($('#save-dec-logo')) {
    $('#save-dec-logo').onclick = async () => {
      const logoObj = (window.FAITH_LOGOS || []).find(l => l.id === selectedLogoId) || { id: selectedLogoId, name: selectedLogoId };
      await saveLogoChoice(logoObj);
    };
  }

  // Built-in booking controls (100% first-party, zero Cal.com)
  if ($('#save-dec-calendar')) {
    $('#save-dec-calendar').onclick = async () => {
      const st = $('#dec-cal-status');
      const bookingConfig = {
        enabled: !!$('#set-booking-enabled')?.checked,
        noticeHours: Math.max(1, Math.min(72, Number($('#set-booking-notice-hours')?.value) || 4)),
        windowDays: Math.max(7, Math.min(180, Number($('#set-booking-window-days')?.value) || 60)),
        policyNote: ($('#set-booking-policy-note')?.value || '').trim().slice(0, 240)
      };
      if (st) st.textContent = 'Saving booking settings…';
      const res = await saveSettingsRows([
        { key: 'booking_settings_json', value: JSON.stringify(bookingConfig) },
        { key: 'cal_com_url', value: '' }
      ]);
      if (!res.ok) { if (st) st.textContent = 'Not saved: ' + res.msg; return; }
      applyLogoAndPayHandles();
      renderBookingScreen();
      renderAdminHome();
      if (st) st.textContent = savedMsg(res, 'Saved! Clients now use these built-in booking rules.');
    };
  }

  if ($('#deposit-settings-form')) {
    $('#deposit-settings-form').onsubmit = async e => {
      e.preventDefault();
      const st = $('#deposit-settings-status');
      const pk = ($('#set-stripe-pk')?.value || '').trim();
      const endpoint = ($('#set-stripe-endpoint')?.value || '').trim();
      const paypalId = ($('#set-paypal-client-id')?.value || '').trim();

      if (pk && !isValidStripePublishableKey(pk)) {
        st.textContent = 'Stripe Publishable Key must start with pk_live_ or pk_test_.';
        return;
      }
      if (endpoint && !isValidHttpsEndpoint(endpoint)) {
        st.textContent = 'PaymentIntent endpoint must be an HTTPS URL (e.g. https://.../create-payment-intent).';
        return;
      }
      for (const amount of [20, 50]) {
        const value = ($('#set-stripe-' + amount)?.value || '').trim();
        if (value && !isValidStripePaymentLink(value)) {
          st.textContent = `Use an HTTPS Stripe Payment Link (${amount}) from buy.stripe.com.`;
          return;
        }
      }

      const wallets = {};
      $$('[data-wallet-toggle]').forEach(cb => {
        if (cb.dataset.walletToggle) wallets[cb.dataset.walletToggle] = !!cb.checked;
      });

      st.textContent = 'Saving Stripe & payment settings…';
      const rows = [
        { key: 'stripe_publishable_key', value: pk },
        { key: 'stripe_payment_intent_endpoint', value: endpoint },
        { key: 'stripe_deposit_20_url', value: ($('#set-stripe-20')?.value || '').trim() },
        { key: 'stripe_deposit_50_url', value: ($('#set-stripe-50')?.value || '').trim() },
        { key: 'paypal_client_id', value: paypalId },
        { key: 'universal_payments_wallets_json', value: JSON.stringify(wallets) },
        { key: 'deposit_retwist', value: String(parseDepositAmount($('#set-dep-retwist')?.value, 20)) },
        { key: 'deposit_all3', value: String(parseDepositAmount($('#set-dep-all3')?.value, 20)) },
        { key: 'deposit_reattach', value: String(parseDepositAmount($('#set-dep-reattach')?.value, 50)) }
      ];
      // Keep the Services editor deposits in step with these amounts.
      const saved = parseServicesJson();
      if (saved) {
        const map = { retwist: 'deposit_retwist', all3: 'deposit_all3', reattach: 'deposit_reattach' };
        saved.forEach(s => { if (map[s.key]) s.deposit = Number(rows.find(r => r.key === map[s.key]).value); });
        rows.push({ key: 'services_json', value: JSON.stringify(saved) });
      }
      const res = await saveSettingsRows(rows);
      if (!res.ok) { st.textContent = 'Not saved: ' + res.msg; return; }
      hydrateAdminSettingsForm();
      applyLogoAndPayHandles();
      applyServicesToPage();
      renderBookingChoices();
      updateBookingSummaryStrip();
      renderServicesEditor();
      renderAdminHome();
      st.textContent = savedMsg(res, 'Saved! Universal Checkout and deposit amounts are updated on the live site.');
    };
  }

  if ($('#notifications-settings-form')) {
    $('#notifications-settings-form').onsubmit = async e => {
      e.preventDefault();
      const st = $('#notifications-status');
      const notif = {
        ownerEmail: ($('#set-notif-email')?.value || '').trim(),
        clientEmailUpdates: !!$('#set-notif-client-email')?.checked,
        hairBanner: !!$('#set-notif-hair-banner')?.checked
      };
      if (st) st.textContent = 'Saving notification preferences…';
      const res = await saveSettingsRows([{ key: 'notifications_json', value: JSON.stringify(notif) }]);
      if (!res.ok) { if (st) st.textContent = 'Not saved: ' + res.msg; return; }
      renderAdminHome();
      if (st) st.textContent = savedMsg(res, 'Saved! Notification preferences updated.');
    };
  }

  $('#save-hair-policy')?.addEventListener('click', saveHairPolicy);

  // Services editor
  wireServiceOrder($('#services-editor-list'), (from, to) => {
    const [service] = servicesDraft.splice(from, 1);
    servicesDraft.splice(to, 0, service);
    $('#services-status').textContent = `${service.name} · ${to + 1} of ${servicesDraft.length}. Save to publish.`;
  });
  $('#services-save')?.addEventListener('click', saveServices);
  $('#services-add')?.addEventListener('click', () => {
    const list = servicesDraft || buildServicesModel();
    list.push({ key: 'custom-' + Date.now().toString(36), name: 'New service', price: '$', duration: '', desc: '', deposit: 20, active: true, custom: true });
    renderServicesEditor(list);
    $('#services-status').textContent = 'New service added — fill it in and tap Save.';
    $('#services-editor-list').lastElementChild?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });
  $('#services-restore')?.addEventListener('click', async () => {
    const res = await saveSettingsRows([{ key: 'services_json', value: '' }]);
    if (res.ok) {
      delete settings.services_json;
      applyServiceOverrides();
      await loadPublic();
      renderServicesEditor();
      renderBookingChoices();
      renderAdminHome();
    }
    $('#services-status').textContent = savedMsg(res, 'Original menu restored on the live site.');
  });

  if ($('#gallery-links-form')) {
    $('#gallery-links-form').onsubmit = async e => {
      e.preventDefault();
      const st = $('#gallery-links-status');
      const rows = [];
      for (let i = 1; i <= 4; i++) {
        const rv = ($('#set-reel-' + i)?.value || '').trim();
        if (rv && !isSafeHttpUrl(rv)) { st.textContent = `Behind the Chair URL #${i} must start with https://`; return; }
        rows.push({ key: 'reel_url_' + i, value: rv });
        const pv = ($('#set-personal-' + i)?.value || '').trim();
        if (pv && !isSafeHttpUrl(pv)) { st.textContent = `Faith URL #${i} must start with https://`; return; }
        rows.push({ key: 'personal_url_' + i, value: pv });
      }
      st.textContent = 'Saving gallery links…';
      const res = await saveSettingsRows(rows);
      if (!res.ok) { st.textContent = 'Not saved: ' + res.msg; return; }
      applyGalleryCustomLinks();
      st.textContent = savedMsg(res, 'Saved! Gallery tiles now open any specific post URLs you entered.');
    };
  }

  if ($('#admin-set-password-form')) {
    $('#admin-set-password-form').onsubmit = async e => {
      e.preventDefault();
      if (!sb || !session || !isAdminVerified) return;
      const st = $('#admin-set-pw-status');
      const pw = $('#admin-new-password')?.value || '';
      if (pw.length < 8) { st.textContent = 'Use at least 8 characters.'; return; }
      st.textContent = 'Saving studio password…';
      const { error } = await sb.auth.updateUser({ password: pw });
      if (error) { st.textContent = humanAuthError(error); return; }
      $('#admin-new-password').value = '';
      st.textContent = 'Password saved! You can now sign in with email + password in the Password tab.';
    };
  }

  if (!live) {
    if ($('#signin-status')) $('#signin-status').textContent = 'Studio database is not configured.';
    return;
  }

  await ensureSupabaseClient();
  if ($('#admin-ogid-btn')) {
    $('#admin-ogid-btn').onclick = async () => {
      const statusEl = $('#signin-status');
      if (statusEl) statusEl.textContent = 'Opening OG-ID (id.oilgateai.com)…';
      await startOgIdOAuth();
    };
  }

  if ($('#admin-ogid-pw-form')) {
    $('#admin-ogid-pw-form').onsubmit = async e => {
      e.preventDefault();
      const email = ($('#admin-ogid-email')?.value || '').trim();
      const password = $('#admin-ogid-password')?.value || '';
      const statusEl = $('#signin-status');
      if (!email || !password || !statusEl) return;

      statusEl.textContent = 'Signing in with OG-ID…';
      const res = await submitAdminOgIdPassword({
        email,
        password,
        signInOgIdPassword,
        exchangeOgId: exchangeOgIdToken,
        clearOgIdSession: () => saveOgIdSession(null),
        setSession: next => { session = next; },
        sb
      });
      if (!res.ok) {
        statusEl.textContent = typeof res.error === 'string' ? res.error : humanAuthError(res.error);
        return;
      }
      statusEl.textContent = res.message || 'Signed in with OG-ID!';
      await refreshGlobalAuth();
    };
  }

  let pendingEmail = '';
  const sendBtn = $('#admin-send-btn');
  resumeCooldownIfActive(sendBtn, 'Send sign-in link', 'faith_admin_cooldown_until', 'admin');

  if ($('#signin-form')) {
    $('#signin-form').onsubmit = async e => {
      e.preventDefault();
      pendingEmail = $('#signin-email').value.trim();
      if (!pendingEmail) return;
      const statusEl = $('#signin-status');

      statusEl.textContent = 'Sending sign-in link…';
      if (sendBtn) sendBtn.disabled = true;
      try { sessionStorage.setItem('faith_auth_target', 'admin'); } catch { /* ignore */ }

      const res = await submitAdminMagicLink({
        sb,
        email: pendingEmail,
        // Clean path (zero hash!) avoids #admin#access_token double-hash loop
        redirectTo: location.origin + '/admin/'
      });
      if (!res.ok) {
        statusEl.textContent = typeof res.error === 'string' ? res.error : humanAuthError(res.error);
        if (sendBtn) sendBtn.disabled = false;
        return;
      }
      statusEl.textContent = res.message;
      startButtonCooldown(sendBtn, 'Send sign-in link', 'faith_admin_cooldown_until', 60, 'admin');
    };
  }

  if ($('#admin-password-form')) {
    $('#admin-password-form').onsubmit = async e => {
      e.preventDefault();
      const email = ($('#admin-pw-email')?.value || '').trim();
      const password = $('#admin-pw-input')?.value || '';
      const statusEl = $('#signin-status');
      if (!email || !password || !statusEl) return;

      statusEl.textContent = 'Signing in…';
      const res = await submitAdminPassword({ sb, email, password });
      if (!res.ok) {
        statusEl.textContent = typeof res.error === 'string' ? res.error : humanAuthError(res.error);
        return;
      }
      if (res.session) session = res.session;
      statusEl.textContent = res.message || 'Signed in!';
      await refreshGlobalAuth();
    };
  }

  if ($('#admin-otp-form')) {
    $('#admin-otp-form').onsubmit = async e => {
      e.preventDefault();
      const email = pendingEmail || $('#signin-email').value.trim();
      const token = $('#admin-otp-code').value.trim();
      if (!email || !token) return;
      $('#signin-status').textContent = 'Verifying code…';
      const { error } = await sb.auth.verifyOtp({ email, token, type: 'email' });
      $('#signin-status').textContent = error ? humanAuthError(error) : 'Signed in!';
    };
  }

}

/* ---------------- Auth Callback Processor & Global Sync ---------------- */
async function refreshGlobalAuth(opts = {}) {
  const epoch = authSignOutEpoch;
  if (!opts.skipGetSession && !signOutInProgress && sb && !session) {
    try {
      const nextSession = (await sb.auth.getSession()).data.session;
      if (epoch !== authSignOutEpoch || signOutInProgress) {
        session = null;
        return;
      }
      session = nextSession;
    } catch { session = null; }
  }
  if (epoch !== authSignOutEpoch || signOutInProgress) return;
  if (!opts.skipGetSession && !ogIdSession) ogIdSession = loadOgIdSession();
  await Promise.all([
    refreshAdminView(),
    refreshClientAccountView()
  ]);
  refreshSiteAccountMenu();
}

async function processAuthCallbackOnBoot() {
  if (!live) return;
  const cb = window.__FAITH_AUTH_CALLBACK__;
  const rawHash = cb?.rawHash ?? location.hash ?? '';
  const rawSearch = cb?.rawSearch ?? location.search ?? '';
  const searchParamsInit = new URLSearchParams(rawSearch);
  const isOgIdCallback = searchParamsInit.get('ogid') === '1';
  const hasCallback = !!cb ||
    /access_token=|refresh_token=|error=|error_code=|type=(magiclink|signup|recovery|email)/i.test(rawHash) ||
    /[?&](code|token_hash|error|ogid)=/i.test(rawSearch);

  let target = cb?.target || '';
  if (!target) target = searchParamsInit.get('auth_target') || '';
  if (!target) {
    try { target = sessionStorage.getItem('faith_auth_target') || ''; } catch { target = ''; }
  }
  if (!target) {
    target = (rawHash.startsWith('#account') || location.hash.startsWith('#account')) ? 'account' : 'admin';
  }
  if (!['admin', 'account'].includes(target)) target = 'admin';

  let pendingOgIdPkce = null;
  if (isOgIdCallback) {
    pendingOgIdPkce = loadPendingOgIdPkce();
    const ogCode = searchParamsInit.get('code');
    const hasStateParam = searchParamsInit.has('state');
    const ogState = hasStateParam ? searchParamsInit.get('state') : null;
    const ogErrCode = searchParamsInit.get('error_code') || searchParamsInit.get('error');
    const stateValid = !hasStateParam || Boolean(
      ogState && pendingOgIdPkce?.state && constantTimeEqual(pendingOgIdPkce.state, ogState)
    );
    const hasValidPkceReturn = Boolean(
      pendingOgIdPkce && ogCode && stateValid
    );
    const hasPendingError = Boolean(pendingOgIdPkce && ogErrCode);
    if (!hasValidPkceReturn && !hasPendingError) {
      if (pendingOgIdPkce) {
        authCallbackError = { target: 'admin', message: 'Sign-in verification failed. Please try signing in again.' };
      }
      window.__FAITH_AUTH_CALLBACK__ = null;
      clearPendingOgIdPkce();
      try { sessionStorage.removeItem('faith_auth_target'); } catch { /* ignore */ }
      try { history.replaceState(null, '', '/#' + target); } catch { location.hash = '#' + target; }
      if (typeof window.FAITH_NAVIGATE === 'function') window.FAITH_NAVIGATE(target);
      ogIdSession = loadOgIdSession();
      return;
    }
  }

  if (hasCallback) {
    authCallbackInFlight = true;
    await ensureAdminBooted();
    wireClientAccount();
    await refreshGlobalAuth();
  }

  const client = await ensureSupabaseClient();
  if (!client) {
    authCallbackInFlight = false;
    return;
  }

  if (hasCallback) {
    try {
      const searchParams = new URLSearchParams(rawSearch);
      const hashFragment = rawHash.startsWith('#') ? rawHash.slice(1) : rawHash;
      const cleanHashQuery = hashFragment.includes('#') ? hashFragment.slice(hashFragment.indexOf('#') + 1) : hashFragment;
      const hashParams = new URLSearchParams(cleanHashQuery);

      const errCode = isOgIdCallback
        ? (searchParams.get('error_code') || searchParams.get('error'))
        : (hashParams.get('error_code') || searchParams.get('error_code') || hashParams.get('error') || searchParams.get('error'));
      const errDesc = isOgIdCallback
        ? (searchParams.get('error_description') || '')
        : (hashParams.get('error_description') || searchParams.get('error_description') || '');

      if (errCode) {
        authCallbackError = {
          target,
          message: humanAuthError(errCode + ' ' + errDesc)
        };
      } else if (isOgIdCallback) {
        const ogCode = searchParams.get('code');
        const verifier = pendingOgIdPkce?.verifier || '';
        clearPendingOgIdPkce();
        const pkceRes = await exchangeOgIdPkceCode(ogCode, verifier);
        if (pkceRes.ok && pkceRes.access_token) {
          const user = pkceRes.user?.email ? pkceRes.user : await fetchOgIdUser(pkceRes.access_token);
          if (user && user.email) {
            activeOgIdLogoutToken = pkceRes.access_token;
            const exchanged = await exchangeOgIdToken(pkceRes.access_token);
            if (exchanged.ok && exchanged.session) {
              session = exchanged.session;
              saveOgIdSession(null);
            } else if (exchanged.unauthorized) {
              saveOgIdSession(null);
              authCallbackError = { target: 'admin', message: exchanged.error || "That email isn't authorized for Studio Admin." };
            } else if (exchanged.gatewayRefused) {
              saveOgIdSession(null);
              authCallbackError = { target: 'admin', message: exchanged.error || 'Studio sign-in gateway refused the request.' };
            } else if (exchanged.invalidToken) {
              saveOgIdSession(null);
              authCallbackError = { target: 'admin', message: exchanged.error || 'Your Oilgate ID sign-in expired. Please sign in again.' };
            } else {
              saveOgIdSession({
                access_token: pkceRes.access_token,
                expires_at: pkceRes.expires_at || (Math.floor(Date.now() / 1000) + Number(pkceRes.expires_in || 3600)),
                user
              });
            }
          } else {
            authCallbackError = { target: 'admin', message: 'Could not verify OG-ID session. Try signing in again.' };
          }
        } else {
          authCallbackError = { target: 'admin', message: pkceRes.error || 'Could not verify OG-ID session. Try signing in again.' };
        }
      } else if (searchParams.get('code')) {
        const { data, error } = await client.auth.exchangeCodeForSession(searchParams.get('code'));
        if (error) authCallbackError = { target, message: humanAuthError(error) };
        else session = data?.session || session;
      } else {
        // Trigger supabase-js implicit detection first, then explicitly apply tokens if still missing
        const first = await client.auth.getSession();
        session = first.data?.session || null;
        const at = hashParams.get('access_token');
        const rt = hashParams.get('refresh_token');
        if (!session && at && rt) {
          const setRes = await client.auth.setSession({ access_token: at, refresh_token: rt });
          if (setRes.error) authCallbackError = { target, message: humanAuthError(setRes.error) };
          else session = setRes.data?.session || null;
        }
      }
    } catch (err) {
      authCallbackError = { target, message: humanAuthError(err) };
    } finally {
      authCallbackInFlight = false;
      window.__FAITH_AUTH_CALLBACK__ = null;
      clearPendingOgIdPkce();
      try {
        sessionStorage.removeItem('faith_auth_target');
      } catch { /* ignore */ }
      try { history.replaceState(null, '', '/#' + target); } catch { location.hash = '#' + target; }
      if (typeof window.FAITH_NAVIGATE === 'function') window.FAITH_NAVIGATE(target);
      await refreshGlobalAuth();
    }
    return;
  }

  // No callback — hydrate any persisted existing session quietly
  ogIdSession = loadOgIdSession();
  try {
    const res = await client.auth.getSession();
    session = res.data?.session || null;
  } catch { session = null; }
}

/* ---------------- Client hair reminders (My Account) ---------------- */
function fileToDataUrl(file, maxW = 700) {
  return new Promise(resolve => {
    try {
      const url = URL.createObjectURL(file);
      const im = new Image();
      im.onload = () => {
        const s = Math.min(1, maxW / im.width);
        const c = document.createElement('canvas');
        c.width = Math.round(im.width * s);
        c.height = Math.round(im.height * s);
        c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
        try { resolve(c.toDataURL('image/webp', 0.8)); } catch { resolve(''); }
        URL.revokeObjectURL(url);
      };
      im.onerror = () => resolve('');
      im.src = url;
    } catch { resolve(''); }
  });
}

function renderClientHairReminder(rows) {
  const box = $('#client-hair-reminder');
  if (!box) return;
  if (!getNotificationSettings().hairBanner) { box.hidden = true; return; }
  const days = getHairPolicy().remind_days;
  const soon = rows.filter(r => r.status !== 'cancelled' && hairStatus(r) === 'needed' && r.appointment_time &&
    new Date(r.appointment_time).getTime() - Date.now() < days * 24 * 60 * 60 * 1000 + 12 * 60 * 60 * 1000 &&
    new Date(r.appointment_time).getTime() > Date.now() - 6 * 60 * 60 * 1000);
  const any = rows.filter(r => hairStatus(r) === 'needed');
  const target = soon[0] || any[0];
  if (!target) { box.hidden = true; return; }
  box.hidden = false;
  box.className = 'client-hair-reminder' + (soon.length ? ' soon' : '');
  box.innerHTML = `<b>${soon.length ? 'Hair photo reminder' : 'Hair photo needed'}</b>
    <span>Your ${escapeHtml(String(target.service_name || 'appointment').split(' · ')[0])} on ${escapeHtml(formatDateTime(target.appointment_time))} still needs a “how my hair looks now” photo. Upload it on that booking below — it goes privately to Faith.</span>`;
}

/* ---------------- Universal Account Circle (public header + Studio Admin header) ----------------
   Same menu on every page: who is signed in, My Locs & Bookings, Public site / Studio Admin switch,
   Setup and Decisions for verified admins, and the only Sign out control on the site. */
let lastPublicHash = '#home';
const ACCOUNT_MENUS = [
  { btn: '#admin-acct-btn', menu: '#admin-acct-menu' },
  { btn: '#header-account-btn', menu: '#site-acct-menu' }
];
function syncAccountMenu() {
  const h = location.hash || '#home';
  if (!h.startsWith('#admin') && !/access_token=|error_code=/.test(h)) lastPublicHash = h;
  const view = h.startsWith('#admin') ? (currentAdminTab === 'settings' ? 'setup' : 'admin') : 'public';
  $$('#admin-acct-menu [data-acct-view], #site-acct-menu [data-acct-view]').forEach(b => b.setAttribute('aria-current', String(b.dataset.acctView === view)));
}
function getVisibleMenuItems(menu) {
  if (!menu || menu.hidden) return [];
  return [...menu.querySelectorAll('[role="menuitem"]')].filter(el => {
    if (el.disabled) return false;
    let node = el;
    while (node && node !== menu) {
      if (node.hidden) return false;
      node = node.parentElement;
    }
    return true;
  });
}
function setAccountMenuOpen(open, m = ACCOUNT_MENUS[0], focusTarget = null) {
  const btn = $(m.btn), menu = $(m.menu);
  if (!btn || !menu) return;
  menu.hidden = !open;
  btn.setAttribute('aria-expanded', String(open));
  if (open && focusTarget) {
    const items = getVisibleMenuItems(menu);
    if (items.length) {
      const target = focusTarget === 'last' ? items[items.length - 1] : items[0];
      target.focus();
    }
  }
}
function closeAccountMenus() { ACCOUNT_MENUS.forEach(m => setAccountMenuOpen(false, m)); }
function refreshSiteAccountMenu() {
  const btn = $('#header-account-btn');
  if (!btn) return;
  const auth = session || ogIdSession;
  const signedIn = !!auth;
  const email = auth?.user?.email || '';
  btn.classList.toggle('is-signed-in', signedIn);
  btn.setAttribute('aria-label', signedIn ? `Account menu (${email || 'signed in'})` : 'Account menu');
  btn.title = signedIn ? (email || 'Account') : 'Account';
  const label = $('#site-acct-label'), who = $('#site-acct-email'), acct = $('#site-acct-account');
  if (label) label.textContent = signedIn ? 'My account' : 'Guest';
  if (who) who.textContent = signedIn ? (email || 'Signed in') : '';
  if (acct) acct.textContent = signedIn ? 'My Locs & Bookings' : 'Sign in';
  const isAdmin = signedIn && isAdminVerified;
  if ($('#site-acct-switch')) $('#site-acct-switch').hidden = !isAdmin;
  $$('#site-acct-menu [data-acct-admin]').forEach(b => { b.hidden = !isAdmin; });
  if ($('#site-signout')) $('#site-signout').hidden = !signedIn;
}
function clearLocalAuthStorageKeys() {
  for (const key of [AUTH_STORAGE_KEY, SUPABASE_DEFAULT_AUTH_KEY, OGID_STORAGE_KEY]) {
    try { localStorage.removeItem(key); } catch { /* ignore */ }
  }
  clearPendingOgIdPkce();
  try {
    sessionStorage.removeItem(OGID_STORAGE_KEY);
    sessionStorage.removeItem('faith_auth_target');
  } catch { /* ignore */ }
}
function broadcastAuthClosure() {
  try { authClosureChannel?.postMessage({ type: 'sign-out', at: Date.now() }); } catch { /* ignore */ }
  try { localStorage.setItem(AUTH_SIGNOUT_TOMBSTONE_KEY, String(Date.now())); } catch { /* ignore */ }
}
function applyImmediateSignedOutUI() {
  activeOgIdLogoutToken = null;
  session = null;
  saveOgIdSession(null);
  clearPendingOgIdPkce();
  isAdminVerified = false;
  const app = $('#admin-app');
  const gate = $('#admin-signin-gate');
  const userBar = $('#admin-user-bar');
  const signedEmail = $('#signed-email');
  const notAdminBox = $('#admin-not-authorized');
  if (app) app.hidden = true;
  if (userBar) userBar.hidden = true;
  if (signedEmail) signedEmail.textContent = '';
  if ($('#admin-acct-label')) $('#admin-acct-label').textContent = 'Not signed in';
  $('#admin-acct-btn')?.classList.remove('is-signed-in');
  if (notAdminBox) notAdminBox.hidden = true;
  if (gate) gate.hidden = false;
  const outBox = $('#client-signed-out');
  const inBox = $('#client-signed-in');
  if (inBox) inBox.hidden = true;
  if (outBox) outBox.hidden = false;
  refreshSiteAccountMenu();
}
function handleRemoteSignOut() {
  authSignOutEpoch += 1;
  clearLocalAuthStorageKeys();
  applyImmediateSignedOutUI();
  refreshGlobalAuth({ skipGetSession: true });
}
authClosureChannel?.addEventListener('message', e => {
  if (e?.data?.type === 'sign-out') handleRemoteSignOut();
});
window.addEventListener('storage', e => {
  const key = e?.key;
  if (typeof key === 'string' && key.endsWith('-code-verifier')) return;
  if (key === null) { handleRemoteSignOut(); return; }
  if (key === AUTH_SIGNOUT_TOMBSTONE_KEY && e.newValue) { handleRemoteSignOut(); return; }
  if ((key === AUTH_STORAGE_KEY || key === SUPABASE_DEFAULT_AUTH_KEY) && !e.newValue) {
    handleRemoteSignOut();
  }
});
window.addEventListener('pageshow', e => {
  if (!e?.persisted) return;
  let hasStoredSession = false;
  try {
    hasStoredSession = Boolean(
      localStorage.getItem(AUTH_STORAGE_KEY) ||
      localStorage.getItem(SUPABASE_DEFAULT_AUTH_KEY) ||
      loadOgIdSession()
    );
  } catch { hasStoredSession = false; }
  if (!hasStoredSession) {
    authSignOutEpoch += 1;
    applyImmediateSignedOutUI();
    refreshGlobalAuth({ skipGetSession: true });
  } else {
    refreshGlobalAuth();
  }
});
async function signOutEverywhere() {
  const ogToken = ogIdSession?.access_token || loadOgIdSession()?.access_token || activeOgIdLogoutToken || '';
  authSignOutEpoch += 1;
  signOutInProgress = true;
  applyImmediateSignedOutUI();
  clearLocalAuthStorageKeys();
  broadcastAuthClosure();
  try {
    if (ogToken) {
      await revokeOgIdSession(ogToken);
    }
    const client = sb;
    if (client) {
      await Promise.race([
        client.auth.signOut().catch(() => undefined),
        new Promise(resolve => setTimeout(resolve, SIGNOUT_TIMEOUT_MS))
      ]);
    }
  } catch { /* still clear local state below */ }
  finally {
    clearLocalAuthStorageKeys();
    activeOgIdLogoutToken = null;
    session = null;
    saveOgIdSession(null);
    isAdminVerified = false;
    signOutInProgress = false;
    await refreshGlobalAuth({ skipGetSession: true });
  }
}
function openAccountView(v) {
  if (v === 'public') { location.hash = lastPublicHash.startsWith('#admin') ? '#home' : lastPublicHash; return; }
  if (v === 'account') { location.hash = '#account'; return; }
  if (v === 'admin') { location.hash = '#admin?tab=home'; setAdminTab('home'); return; }
  if (v === 'setup') { location.hash = '#admin?tab=settings'; setAdminTab('settings'); return; }
  if (v === 'decisions') { location.hash = '#admin?tab=decisions'; jumpToAdmin('settings', 'admin-decisions-progress'); }
}
function wireAccountMenu() {
  ACCOUNT_MENUS.forEach(m => {
    const btn = $(m.btn), menu = $(m.menu);
    if (!btn || !menu || btn.dataset.wired) return;
    btn.dataset.wired = '1';
    btn.addEventListener('click', e => {
      e.preventDefault();
      e.stopPropagation();
      const open = menu.hidden;
      closeAccountMenus();
      setAccountMenuOpen(open, m, open ? 'first' : null);
    });
    btn.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        closeAccountMenus();
        setAccountMenuOpen(true, m, e.key === 'ArrowUp' ? 'last' : 'first');
      }
    });
    menu.addEventListener('keydown', e => {
      const items = getVisibleMenuItems(menu);
      if (e.key === 'Escape') {
        e.preventDefault();
        closeAccountMenus();
        btn.focus();
        return;
      }
      if (e.key === 'Tab') {
        closeAccountMenus();
        btn.focus();
        return;
      }
      if (!items.length) return;
      const idx = items.indexOf(document.activeElement);
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        items[(idx + 1) % items.length].focus();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        items[(idx <= 0 ? items.length : idx) - 1].focus();
      } else if (e.key === 'Home') {
        e.preventDefault();
        items[0].focus();
      } else if (e.key === 'End') {
        e.preventDefault();
        items[items.length - 1].focus();
      }
    });
    menu.addEventListener('click', async e => {
      if (e.target.closest('[data-acct-signout], #signout')) {
        closeAccountMenus();
        await signOutEverywhere();
        return;
      }
      const item = e.target.closest('[data-acct-view]');
      if (!item) return;
      closeAccountMenus();
      openAccountView(item.dataset.acctView);
    });
  });
  if (document.documentElement.dataset.acctMenusWired) return;
  document.documentElement.dataset.acctMenusWired = '1';
  document.addEventListener('click', e => { if (!e.target.closest('.admin-acct, .site-acct')) closeAccountMenus(); });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    const m = ACCOUNT_MENUS.find(x => $(x.menu) && !$(x.menu).hidden);
    if (!m) return;
    closeAccountMenus();
    $(m.btn)?.focus();
  });
  window.addEventListener('hashchange', closeAccountMenus);
}

/* ---------------- Route Listener ---------------- */
async function syncRouteState() {
  const hash = location.hash || '#home';
  syncAccountMenu();
  if (hash.startsWith('#book')) {
    renderBookingScreen();
    if (activeBooking) {
      $('#checkout-heading').focus({ preventScroll: true });
      $('#deposit-proof-step').scrollIntoView({ behavior: 'instant', block: 'start' });
    }
  }
  if (hash.startsWith('#account')) {
    wireClientAccount();
    await ensureSupabaseClient();
    await refreshClientAccountView();
  }
  if (hash.startsWith('#admin') || hash.includes('access_token=') || hash.includes('error_code=')) {
    const qs = hash.split('?')[1] || location.search.slice(1);
    const tab = new URLSearchParams(qs).get('tab');
    await ensureAdminBooted();
    if (tab) setAdminTab(tab);
    await refreshAdminView();
    if (isAdminVerified) fitLogosIn($('#admin-logo-picker') || document.body);
  }
}

async function loadAdminProfiles() {
  if (!sb || !session || !isAdminVerified) return;
  try {
    clientProfilesAdmin = await allAdminRecords('client_profiles');
    adminProfilesError = null;
  } catch {
    clientProfilesAdmin = [];
    adminProfilesError = 'Client profiles unavailable right now. Showing booking contacts until profiles reload.';
  }
  renderAdminHome();
}

dashboard = mountStudioDashboard({ setTab: setAdminTab,
  retryBookings: loadAdminBookings,
  retryProfiles: loadAdminProfiles,
  hours: getHoursWindow,
  approve: async row => { const ok = await setDepositStatus(row, true); renderAdminHome(); return ok; },
  proof: openDepositProof,
  hair: openHairPhotos,
  thumbnail: async (row, kind, path) => {
    if (kind !== 'hair') return '';
    if (!sb || !session || !isAdminVerified) return '';
    const { data } = await sb.storage.from('hair-photos').createSignedUrl(path, 300);
    return data?.signedUrl || '';
  },
  servicePrice: name => {
    const s = String(name || '');
    const key = serviceKeyFromName(s);
    if (key === 'reattach' || key === 'fullhead') return null;
    let base = 0;
    if (key === 'treatment') {
      if (/deep conditioning|\$70/i.test(s)) base = 70;
      else if (/massage|\$55/i.test(s)) base = 55;
      else if (/hot oil|\$30/i.test(s)) base = 30;
      else return null;
    } else {
      base = Number(String(SERVICES[key === 'mobile' ? 'retwist' : key]?.price || '').match(/\d+(?:\.\d+)?/)?.[0]) || 0;
    }
    let extras = 0;
    const hasWashStyle = /wash\s*\+\s*style/i.test(s);
    if (hasWashStyle) {
      extras += 35;
    } else {
      if (/wash\s*\(\+\$15|\bwith\b[^·]*\bwash\b/i.test(s)) extras += 15;
      if (/style\s*\(\+\$25|\bwith\b[^·]*\bstyle\b/i.test(s)) extras += 25;
    }
    if (/detox\s*\(\+\$20|\bwith\b[^·]*\bdetox\b/i.test(s)) extras += 20;
    if (/attachment\s*\(\+\$10|\bwith\b[^·]*\battachment\b/i.test(s)) extras += 10;
    if (/preparation\s*\(\+\$100|\bwith\b[^·]*\bpreparation\b/i.test(s)) extras += 100;
    let travel = 0;
    const travelMatch = s.match(/travel\s*\(\+\$(\d+(?:\.\d+)?)\)/i);
    if (travelMatch) {
      travel = Number(travelMatch[1]) || 0;
    } else if (/\bmobile\b/i.test(s)) {
      travel = /over 30|30\s*min(?:utes?)?\s*or\s*more|\+\$35/i.test(s) ? 35 : 20;
    }
    return base + extras + travel;
  }
});
$$('.admin-tab').forEach(btn => {
  btn.onclick = () => setAdminTab(btn.dataset.adminTab);
});
document.querySelector('.skip-link')?.addEventListener('click', e => {
  const main = document.getElementById('main');
  if (!main) return;
  e.preventDefault();
  main.focus({ preventScroll: false });
  main.scrollIntoView({ behavior: 'instant', block: 'start' });
});
wireBookingInteractions();
wireHairStep();
wireReviewSubmission();
wireLookbookModal();
wireAccountMenu();
wireClientAccount();
wirePhotoEditor();
wirePhotoEditOnPage();
await processAuthCallbackOnBoot();
await loadPublic();
await refreshGlobalAuth();
await syncRouteState();
document.documentElement.dataset.faithReady = 'true';
window.addEventListener('hashchange', syncRouteState);
window.addEventListener('hashchange', refreshPublishedMenu);
window.addEventListener('focus', refreshPublishedMenu);
menuChannel?.addEventListener('message', refreshPublishedMenu);
