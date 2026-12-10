// Loc'd In with Faith — Real First-Party Studio Engine (Round 5 Repair)
// Handles:
//   - First-party booking requests + private deposit proof uploads (plus optional Cal.com inline embed)
//   - Bulletproof Supabase auth callbacks (/admin/ & /?auth_target=account + implicit double-hash repair)
//   - Owner-scoped Customer Account (#account): appointments, profile, notification consent, client_photos, optional password
//   - Verified reviews + moderated first-party review submission (no fabricated quotes or ratings)
//   - Gallery Lookbook modal + Studio Admin (Home, Deposits, Services, Photos, Reviews, Setup)
// Round 6 (UX overhaul): builder bar, Test Mode sample data, KLAS-grade onboarding, logo lightbox,
// logo-driven favicons, slot-aware photo editor, hours picker, services editor, pre-appointment hair photos.

import { seedSampleBookings, sampleProofUrl, sampleHairUrl } from './studio-fixtures.js?v=r18-20261207';
import { mountStudioDashboard } from './studio-dashboard.js?v=r18-20261207';
import { phoenixDate, phoenixISO, openSlots, groupSlotsByPeriod, formatSelectedDay, calendarMarkup, shiftMonth, durationMinutes } from './booking-calendar.js?v=r18-20261207';

const MAX_PROOF_BYTES = 10 * 1024 * 1024; // 10 MB
const MAX_CLIENT_PHOTO_BYTES = 10 * 1024 * 1024;
const AUTH_STORAGE_KEY = 'faith-studio-auth';
const LOCAL_BOOKINGS_CACHE_PREFIX = 'faith_client_bookings_';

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
    meta: 'Faith comes to you · +$20 under 30 min / +$35 over 30 min',
    defaultDeposit: 20,
    depositKey: 'deposit_mobile',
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
  mobile: { duration: 'Varies', desc: 'Faith comes to you · +$20 under 30 min / +$35 over 30 min' }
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
  { title: 'Admin & client sign-in', value: 'Free email sign-in link + optional password · Phone/SMS stays OFF' },
  { title: 'Deposits & payment handles', value: 'Manual confirmation + client payment screenshot proof (Cash App, Venmo, Zelle, etc.)' },
  { title: 'Studio address privacy', value: 'Public site shows “Central Phoenix” only; exact address sent after confirmation' },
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
// One handoff switch: showDevBar (legacy showAdminTab still honored). false = no builder bar, no Test Mode, no sample admin.
const PREVIEW = cfg.showDevBar === true || cfg.showAdminTab === true;
const IN_DEVFRAME = new URLSearchParams(location.search).get('devframe') === '1';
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
let decisionAnswers = {};
const TEST_DECISIONS_KEY = 'faith_studio_test_decisions_v1';
let decisionLiveSave = false; // Deliberate opt-in for this page only; reload returns to Test Mode.
let decisionLoadVersion = 0;

function isDecisionTestMode() {
  return PREVIEW && !decisionLiveSave;
}
const isTestMode = isDecisionTestMode;

function renderDecisionMode() {
  const test = isTestMode();
  const sample = adminSampleMode && !session;
  if ($('#decision-mode-banner')) $('#decision-mode-banner').hidden = !PREVIEW;
  if ($('#decision-mode-message')) {
    $('#decision-mode-message').textContent = sample
      ? 'Sample preview — you are not signed in. Sample clients, bookings and every change you try stay in this browser only.'
      : test
        ? 'Test Mode — sample bookings are shown and every change stays in this browser. Turn on live saving to update the real site.'
        : 'Live Mode — saves now update the live site clients see. Sample bookings are hidden.';
  }
  const liveBox = $('#decision-save-live');
  if (liveBox) {
    liveBox.checked = PREVIEW && decisionLiveSave;
    liveBox.disabled = !isAdminVerified;
  }
  if ($('#decision-live-note')) $('#decision-live-note').textContent = isAdminVerified ? '' : 'Sign in as studio admin to save live.';
  if ($('#reset-test-decisions')) $('#reset-test-decisions').hidden = !test;
  if ($('#admin-sample-signin')) $('#admin-sample-signin').hidden = !sample;
  if ($('#save-dec-logo')) $('#save-dec-logo').textContent = test ? 'Save test logo' : 'Save & publish logo';
  document.body.classList.toggle('faith-test-mode', test);
  $$('.devbar-test').forEach(el => { el.textContent = test ? 'Test Mode' : 'Live Mode'; el.classList.toggle('live', !test); });
}

/* ---------------- Test Mode local store (never touches Supabase) ---------------- */
const TEST_SETTINGS_KEY = 'faith_test_settings_v1';
const TEST_IMAGES_KEY = 'faith_test_images_v1';
const TEST_BOOKINGS_KEY = 'faith_test_bookings_v2';
let mobileVisit = false, mobileFee = 20, mobileEstimate = 'Estimated travel fee; confirm your address below.';
let bookingMonth = phoenixDate().slice(0, 7), busyIntervals = [], availabilityReady = false, availabilitySequence = 0, activeSlotPeriod = 'all';
const TEST_CLIENT_HAIR_KEY = 'faith_test_client_hair_v1';

function readJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const val = JSON.parse(raw);
    return val ?? fallback;
  } catch { return fallback; }
}
function writeJSON(key, val) {
  try { localStorage.setItem(key, JSON.stringify(val)); return true; } catch { return false; }
}

function applyTestOverlay() {
  if (!isTestMode()) return;
  const s = readJSON(TEST_SETTINGS_KEY, {});
  if (s && typeof s === 'object') Object.assign(settings, s);
  const imgs = readJSON(TEST_IMAGES_KEY, {});
  if (imgs && typeof imgs === 'object') Object.assign(currentImages, imgs);
}

// Saves settings rows: Test Mode → this browser; Live Mode → Supabase site_settings (studio admin only).
async function saveSettingsRows(rows) {
  if (isTestMode()) {
    const cur = readJSON(TEST_SETTINGS_KEY, {});
    rows.forEach(r => { cur[r.key] = r.value; settings[r.key] = r.value; });
    if (!writeJSON(TEST_SETTINGS_KEY, cur)) return { ok: false, test: true, msg: 'Browser storage is unavailable.' };
    return { ok: true, test: true };
  }
  if (!sb || !session || !isAdminVerified) return { ok: false, test: false, msg: 'Sign in as studio admin to save to the live site.' };
  const { error } = await sb.from('site_settings').upsert(rows);
  if (error) return { ok: false, test: false, msg: error.message };
  rows.forEach(r => { settings[r.key] = r.value; });
  return { ok: true, test: false };
}

function savedMsg(res, liveText) {
  if (!res.ok) return 'Not saved: ' + (res.msg || 'try again.');
  return res.test ? 'Saved in this browser (Test Mode).' : liveText;
}
let bookingsList = [];
let reviewsListAdmin = [];
let clientPhotosAdmin = [];
let clientProfilesAdmin = [];
let overviewLoadState = 'Loading studio records…';
let dashboard;
let publicReviews = [...VERIFIED_IMPORTED_REVIEWS];
let depositFilter = 'all';
let reviewAdminFilter = 'all';
let selectedService = 'retwist';
let selectedLogoId = localStorage.getItem('faith_logo_preview') || 'flyer-chrome-pink';
let activeBooking = null; // { id, name, email, phone, service, timeLabel, depositAmount, savedToDb }
let sb = null;
let session = null;
let isAdminVerified = false;
let realSiteSchemaReady = false;
let round5SchemaReady = false;
let calScriptPromise = null;
let calListenerWired = false;
let lastMountedCalTarget = '';
let adminBooted = false;
let clientBooted = false;
let currentAdminTab = 'home';
let reviewFormOpenedAt = 0;
let authCallbackInFlight = false;
let authCallbackError = null; // { target, message }
let adminCooldownTimer = null;
let clientCooldownTimer = null;
// Round 6 state
let adminSampleMode = false;     // Builder preview of Studio Admin without sign-in (sample data only)
let adminWantsSignIn = false;    // User chose "Sign in" from the sample preview
let clientSampleMode = false;    // Builder preview of a sample client account
let testBookings = [];           // Test Mode sample bookings (localStorage)
let lastUndo = null;             // { id, prev } for sample deposit Undo toast
let round6Ready = false;         // round6-ux.sql applied (hair photos, services_json public read)

/* ---------------- Helpers ---------------- */
function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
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

function normalizeCalTarget(rawUrl, slug = '') {
  const clean = String(rawUrl || '').trim();
  if (!clean) return null;
  let origin = 'https://cal.com';
  let path = clean;
  if (/^https?:\/\//i.test(clean)) {
    try {
      const u = new URL(clean);
      origin = u.origin;
      path = u.pathname.replace(/^\/+|\/+$/g, '');
    } catch {
      return null;
    }
  } else {
    path = clean.replace(/^cal\.com\//i, '').replace(/^\/+|\/+$/g, '');
  }
  if (!path) return null;
  const cleanSlug = String(slug || '').trim().replace(/^\/+|\/+$/g, '');
  let calLink = path;
  if (cleanSlug) {
    if (cleanSlug.includes('/')) calLink = cleanSlug;
    else {
      const baseUser = path.split('/')[0];
      calLink = `${baseUser}/${cleanSlug}`;
    }
  }
  return { origin, calLink, fullUrl: `${origin}/${calLink}` };
}

function getDepositAmount(serviceKey) {
  const ov = getServiceOverride(serviceKey);
  if (ov && Number.isFinite(Number(ov.deposit)) && Number(ov.deposit) > 0) return Number(ov.deposit);
  const svc = SERVICES[serviceKey] || SERVICES.retwist;
  const val = svc.depositKey ? Number(settings[svc.depositKey]) : NaN;
  return Number.isFinite(val) && val > 0 ? val : svc.defaultDeposit;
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
    const depBase = Number(settings[base.depositKey]);
    return {
      key: k,
      name: sv.name ?? base.name,
      price: sv.price ?? base.price,
      duration: sv.duration ?? ed.duration ?? '',
      desc: sv.desc ?? ed.desc ?? '',
      deposit: Number(sv.deposit ?? (Number.isFinite(depBase) && depBase > 0 ? depBase : base.defaultDeposit)),
      active: sv.active !== false,
      custom: false
    };
  });
  saved.filter(s => !BASE_SERVICE_KEYS.includes(s.key) && /^custom-[a-z0-9]{3,16}$/.test(s.key)).forEach(s => {
    model.push({
      key: s.key, name: s.name || 'New service', price: s.price || '', duration: s.duration || '', desc: s.desc || '',
      deposit: Number(s.deposit) || 20, active: s.active !== false, custom: true
    });
  });
  return model;
}
function isServiceActive(key) {
  const ov = getServiceOverride(key);
  return !ov || ov.active !== false;
}
// Push saved overrides into the runtime SERVICES map (names, prices, meta, custom services).
function applyServiceOverrides() {
  const saved = parseServicesJson();
  Object.keys(SERVICES).forEach(k => { if (!BASE_SERVICE_KEYS.includes(k)) delete SERVICES[k]; });
  BASE_SERVICE_KEYS.forEach(k => { SERVICES[k] = { ...SERVICES_ORIGINAL[k] }; });
  if (!saved) return;
  buildServicesModel().forEach(m => {
    const meta = [m.duration, m.desc].filter(Boolean).join(' · ');
    if (SERVICES[m.key]) {
      Object.assign(SERVICES[m.key], { name: m.name, price: m.price, meta: meta || SERVICES[m.key].meta, defaultDeposit: m.deposit });
    } else if (m.custom) {
      SERVICES[m.key] = { key: m.key, name: m.name, price: m.price, meta, defaultDeposit: m.deposit, depositKey: null, slugKey: 'cal_slug_retwist', custom: true };
    }
  });
  if (!SERVICES[selectedService] || !isServiceActive(selectedService)) {
    selectedService = Object.keys(SERVICES).find(k => isServiceActive(k) && k !== 'mobile') || 'retwist';
  }
}
function applyServicesToPage() {
  applyServiceOverrides();
  const saved = parseServicesJson();
  $$('[data-svc-custom-card]').forEach(el => el.remove());
  if (!saved) return;
  buildServicesModel().forEach(m => {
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
      if (body) {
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
    if (m.key === 'mobile' && $('#book-mobile-btn')) $('#book-mobile-btn').hidden = !m.active;
  });
  // Custom services get their own card on the Services page.
  const host = $('#services .service-cards');
  if (host) {
    buildServicesModel().filter(m => m.custom && m.active).forEach((m, i) => {
      const art = document.createElement('article');
      art.className = 'svc-card';
      art.dataset.svcCustomCard = m.key;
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
  }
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

function getPayHandles() {
  const list = [];
  const entries = [
    ['Cash App', settings.pay_cashapp],
    ['Venmo', settings.pay_venmo],
    ['Zelle', settings.pay_zelle],
    ['Apple Pay', settings.pay_applepay],
    ['Other', settings.pay_other]
  ];
  entries.forEach(([label, raw]) => {
    const value = String(raw || '').trim();
    if (value) list.push({ label, value });
  });
  if (!list.length) {
    list.push({ label: 'Zelle', value: '(480) 806-7675' });
  }
  return list;
}

function renderPayHandlesHtml() {
  return getPayHandles().map(h =>
    `<div class="pay-handle-item"><small>${escapeHtml(h.label)}</small><b>${escapeHtml(h.value)}</b></div>`
  ).join('');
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
  const { createClient } = await import('https://esm.sh/@supabase/supabase-js@2');
  sb = createClient(cfg.url, cfg.key, {
    global: {
      fetch: (input, init = {}) => {
        const url = new URL(typeof input === 'string' ? input : input.url);
        const method = (init.method || input.method || 'GET').toUpperCase();
        const readRpc = /\/rpc\/(is_studio_admin|admin_email_allowed)$/.test(url.pathname);
        if (isTestMode() && url.origin === cfg.url && !['GET', 'HEAD', 'OPTIONS'].includes(method) &&
            !url.pathname.startsWith('/auth/') && !readRpc) {
          return Promise.resolve(new Response(JSON.stringify({ message: 'Test Mode protects live data. Turn on live saving to make this change.' }),
            { status: 409, headers: { 'Content-Type': 'application/json' } }));
        }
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
  sb.auth.onAuthStateChange((_event, nextSession) => {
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
  const activeLogo = settings.active_logo || localStorage.getItem('faith_logo_preview') || 'flyer-chrome-pink';
  selectedLogoId = activeLogo;
  if (window.FAITH_LOGO_API) window.FAITH_LOGO_API.apply(activeLogo);
  renderLogoPicker();

  const handlesHtml = renderPayHandlesHtml();
  $$('[data-pay-handles]').forEach(el => { el.innerHTML = handlesHtml; });

  const depRetwist = getDepositAmount('retwist');
  const depAll3 = getDepositAmount('all3');
  const depReattach = getDepositAmount('reattach');
  const depMobile = getDepositAmount('mobile');

  const polLine = $('#book-policy-line');
  if (polLine) {
    polLine.textContent = `Deposit policy: ${formatMoney(depRetwist)} deposit for Retwist + Style, All 3, or Treatments (${formatMoney(depReattach)} for Reattachments) goes toward your total. Refundable with 24+ hours notice.`;
  }
  const manualSelect = $('#manual-proof-service');
  if (manualSelect && manualSelect.options.length >= 6) {
    manualSelect.options[0].textContent = `Retwist + Style — ${formatMoney(depRetwist)} deposit`;
    manualSelect.options[1].textContent = `All 3 (Best Value) — ${formatMoney(depAll3)} deposit`;
    manualSelect.options[2].textContent = `Loc Reattachments — ${formatMoney(depReattach)} deposit`;
    manualSelect.options[3].textContent = `Full-Head Reattachment (Wash Included) — ${formatMoney(depReattach)} deposit`;
    manualSelect.options[4].textContent = `Treatments — ${formatMoney(depRetwist)} deposit`;
    manualSelect.options[5].textContent = `Mobile Visit — ${formatMoney(depMobile)} deposit`;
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
    applyTestOverlay();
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
  applyTestOverlay();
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
        selectedService = item.service;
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

/* ---------------- First-Party Booking + Cal.com Embed + Deposit Proof ---------------- */
function loadCalEmbedScript(origin = 'https://app.cal.com') {
  const scriptSrc = origin === 'https://cal.com' ? 'https://app.cal.com/embed/embed.js' : `${origin}/embed/embed.js`;
  if (calScriptPromise) return calScriptPromise;
  calScriptPromise = new Promise((resolve, reject) => {
    if (window.Cal && window.Cal.loaded) { resolve(window.Cal); return; }
    (function (C, A, L) {
      const p = function (a, ar) { a.q.push(ar); };
      const d = C.document;
      C.Cal = C.Cal || function () {
        const cal = C.Cal;
        const ar = arguments;
        if (!cal.loaded) {
          cal.ns = {};
          cal.q = cal.q || [];
          const sc = d.createElement('script');
          sc.src = A;
          sc.async = true;
          sc.onload = () => resolve(C.Cal);
          sc.onerror = reject;
          d.head.appendChild(sc);
          cal.loaded = true;
        }
        if (ar[0] === L) {
          const api = function () { p(api, arguments); };
          const namespace = ar[1];
          api.q = api.q || [];
          if (typeof namespace === 'string') {
            cal.ns[namespace] = cal.ns[namespace] || api;
            p(cal.ns[namespace], ar);
            p(cal, ['initNamespace', namespace]);
          } else p(cal, ar);
          return;
        }
        p(cal, ar);
      };
    })(window, scriptSrc, 'init');
    window.Cal('init', 'faith', { origin: origin === 'https://cal.com' ? 'https://app.cal.com' : origin });
    setTimeout(() => resolve(window.Cal), 2500);
  });
  return calScriptPromise;
}

function updateBookingStepPills(step) {
  $$('.book-step-pill').forEach(pill => {
    const n = +pill.dataset.bstep;
    pill.classList.toggle('on', n === step);
    pill.classList.toggle('done', n < step);
  });
}

function renderBookingChoices() {
  const container = $('#book-choices');
  if (container) {
    const mainKeys = Object.keys(SERVICES).filter(k => k !== 'mobile' && isServiceActive(k));
    container.innerHTML = mainKeys.map(k => {
      const s = SERVICES[k];
      const dep = getDepositAmount(k);
      return `<button type="button" class="book-choice ${selectedService === k ? 'on' : ''}" data-pick-service="${k}">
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
    const mobDep = $('#book-mobile-dep');
    if (mobDep) mobDep.textContent = `${formatMoney(getDepositAmount('mobile'))} deposit · +$20 under 30 min / +$35 over 30 min`;
  }
}

function renderBookingServiceOptions() {
  const box = $('#booking-service-options');
  if (!box) return;
  const svc = SERVICES[selectedService] || SERVICES.retwist;
  let html = `<h3>2. Optional Add-Ons</h3><p>Extras for ${escapeHtml(svc.name)} — select only what you want.</p>`;

  if (selectedService === 'retwist') {
    html += `
      <div class="fp-addons-grid">
        <label class="fp-check"><input type="checkbox" name="fp_addon" value="Wash (+$15, +15 min)" data-price="15"> <span><b>Wash</b> · +$15 (+15 min)</span></label>
        <label class="fp-check"><input type="checkbox" name="fp_addon" value="Detox (+$20, +30 min)" data-price="20"> <span><b>Detox</b> · +$20 (+30 min)</span></label>
        <label class="fp-check"><input type="checkbox" name="fp_addon" value="Attachment (+$10)" data-price="10"> <span><b>Attachment</b> · +$10</span></label>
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
            <option value="Full-Head Reattachment (From $250, Wash Included)">Full-Head Reattachment (From $250, Wash Included)</option>
          </select>
        </label>
        <div class="m-field">
          <span>Consultation photos</span>
          <span class="fp-sms-note">Reattachments require photos before your appointment. You can upload them in <a href="#account" class="book-inline-link">My Account</a> right after submitting.</span>
        </div>
      </div>
      <div class="fp-addons-grid">
        <label class="fp-check"><input type="checkbox" name="fp_addon" value="Wash (+$15)" data-price="15"> <span><b>Wash</b> · +$15</span></label>
        <label class="fp-check"><input type="checkbox" name="fp_addon" value="Style (+$25)" data-price="25"> <span><b>Style</b> · +$25</span></label>
        <label class="fp-check"><input type="checkbox" name="fp_addon" value="Wash + Style (+$35)" data-price="35"> <span><b>Wash + Style</b> · +$35</span></label>
        <label class="fp-check"><input type="checkbox" name="fp_addon" value="Preparation (+$100, +2 hr)" data-price="100"> <span><b>Preparation (+2 hr, if unprepped)</b> · +$100</span></label>
      </div>
    `;
  } else if (selectedService === 'fullhead') {
    html += `
      <p class="fp-sms-note">Full-Head Reattachment starts at $250 and includes a Wash. Please upload current hair &amp; loc photos in <a href="#account" class="book-inline-link">My Account</a> after requesting your date.</p>
      <div class="fp-addons-grid">
        <label class="fp-check"><input type="checkbox" name="fp_addon" value="Style (+$25)" data-price="25"> <span><b>Add Style</b> · +$25</span></label>
        <label class="fp-check"><input type="checkbox" name="fp_addon" value="Preparation (+$100, +2 hr)" data-price="100"> <span><b>Preparation (+2 hr, if unprepped)</b> · +$100</span></label>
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
  } else if (selectedService === 'mobile') {
    html += `
      <div class="manual-proof-grid">
        <label class="m-field">
          Service you want during your mobile visit *
          <select id="fp-mobile-base">
            <option value="Retwist + Style ($70)">Retwist + Style ($70)</option>
            <option value="All 3 ($85)">All 3 ($85)</option>
            <option value="Loc Reattachments ($10/loc+)">Loc Reattachments ($10/loc+)</option>
            <option value="Full-Head Reattachment (From $250)">Full-Head Reattachment (From $250)</option>
            <option value="Treatments ($30+)">Treatments ($30+)</option>
          </select>
        </label>
        <label class="m-field">
          Drive distance from Central Phoenix *
          <select id="fp-mobile-tier">
            <option value="Under 30 minutes away (+$20)">Under 30 min from Central Phoenix (+$20)</option>
            <option value="Over 30 minutes away (+$35)">Over 30 min from Central Phoenix (+$35)</option>
          </select>
        </label>
      </div>
    `;
  } else if (SERVICES[selectedService]?.custom) {
    html += `<p class="fp-sms-note">${escapeHtml(SERVICES[selectedService].meta || '')}${SERVICES[selectedService].meta ? ' · ' : ''}Faith confirms the exact details and total when she reviews your request.</p>`;
  }

  box.innerHTML = html;
  box.querySelectorAll('input, select').forEach(el => {
    el.addEventListener('change', () => { updateBookingSummaryStrip(); renderClientCalendar(); });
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
  if (!openSlots(dateStr, getPostedWindowForDate(dateStr), bookingQuote().duration, busyIntervals).some(s => s.time === timeStr)) {
    return { ok: false, message: 'Choose an available time slot. The full service must fit within studio hours.' };
  }
  if (!dateStr) return { ok: false, message: 'Choose your preferred appointment date.' };
  const todayStr = phoenixTodayString();
  if (dateStr < todayStr) {
    return { ok: false, message: 'Please choose today or a future date.' };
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
  return {
    ok: true,
    message: win ? `${win.label} posted hours: ${win.text}. Faith confirms exact availability when reviewing your request.` : ''
  };
}

function buildBookingSelectionDetails() {
  const svc = SERVICES[selectedService] || SERVICES.retwist;
  const addons = [...document.querySelectorAll('#booking-service-options input[name="fp_addon"]:checked')].map(i => i.value);
  let detailLabel = svc.name;
  let depositServiceKey = selectedService;

  if (selectedService === 'reattach') {
    const tier = $('#fp-loc-tier')?.value || '1–5 Locs ($10/loc)';
    detailLabel = `${svc.name} · ${tier}`;
  } else if (selectedService === 'treatment') {
    const tr = $('#fp-treatment-type')?.value || 'Hot oil treatment ($30)';
    detailLabel = `Treatment · ${tr}`;
  } else if (selectedService === 'mobile') {
    const base = $('#fp-mobile-base')?.value || 'Retwist + Style ($70)';
    const tier = $('#fp-mobile-tier')?.value || 'Under 30 minutes away (+$20)';
    detailLabel = `Mobile Visit · ${base} · ${tier}`;
    if (/Reattachment/i.test(base)) depositServiceKey = 'reattach';
  }
  if (addons.length) detailLabel += ` + ${addons.join(', ')}`;
  if (mobileVisit) detailLabel = `Mobile Visit · ${detailLabel} · Travel (+$${mobileFee})`;

  return {
    serviceDisplay: detailLabel,
    depositAmount: getDepositAmount(depositServiceKey),
    addons
  };
}

function updateBookingSummaryStrip() {
  const summaryTitle = $('#fp-summary-title');
  const summarySub = $('#fp-summary-sub');
  const summaryDep = $('#fp-summary-deposit');
  const info = buildBookingSelectionDetails();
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
  if (summarySub) summarySub.textContent = `${whenPart} · Status on submit: Pending Faith’s confirmation & deposit`;
  if (summaryDep) summaryDep.textContent = `${formatMoney(info.depositAmount)} deposit`;
  const quote = bookingQuote();
  const running = $('#booking-running-total');
  if (running) running.innerHTML = `<h3>Booking Summary &amp; Running Total</h3><dl><div><dt>${escapeHtml(SERVICES[selectedService]?.name)} · ${quote.baseDuration} min</dt><dd>${quote.from ? 'From ' : ''}${formatMoney(quote.base)}</dd></div>${quote.addons.map(a => `<div><dt>${escapeHtml(a.value)}</dt><dd>+${formatMoney(Number(a.dataset.price))}</dd></div>`).join('')}${mobileVisit ? `<div><dt>Mobile Travel Fee</dt><dd>+${formatMoney(mobileFee)}</dd></div>` : ''}<div class="total"><dt>Estimated Total · ${quote.duration} min</dt><dd id="booking-total">${quote.from ? 'From ' : ''}${formatMoney(quote.total)}</dd></div><div><dt>Deposit Due to Lock Appointment</dt><dd id="booking-deposit">${formatMoney(info.depositAmount)}</dd></div><div><dt>Remaining Balance Due at Appointment</dt><dd id="booking-balance">${quote.from ? 'From ' : ''}${formatMoney(Math.max(0, quote.total - info.depositAmount))}</dd></div></dl>`;
}

function bookingQuote() {
  const addons = [...document.querySelectorAll('#booking-service-options input[name="fp_addon"]:checked')];
  let base = Number(String(SERVICES[selectedService]?.price).match(/\d+(?:\.\d+)?/)?.[0]) || 0;
  let baseDuration = {retwist:120,all3:135,reattach:240,fullhead:240,treatment:15}[selectedService] || 240;
  const override = getServiceOverride(selectedService);
  if (override?.duration && /^\d+(?:\.\d+)?\s*(?:hr|hours?|min)/i.test(override.duration)) {
    baseDuration = durationMinutes(override.duration, baseDuration);
  }
  if (selectedService === 'treatment') {
    const t = $('#fp-treatment-type')?.value || '';
    if (/35 min/.test(t)) { base = 55; baseDuration = 35; }
    if (/45 min/.test(t)) { base = 70; baseDuration = 45; }
  }
  if (selectedService === 'reattach') {
    const tier = $('#fp-loc-tier')?.selectedIndex || 0;
    base = [10,48,100,150,250][tier];
  }
  const extraMinutes = a => /2 hr/.test(a.value) ? 120 : /30 min/.test(a.value) ? 30 : /15 min/.test(a.value) ? 15 : /Wash \+ Style/.test(a.value) ? 45 : /Style/.test(a.value) ? 30 : 15;
  return {base,baseDuration,addons,from:['reattach','fullhead'].includes(selectedService), duration:baseDuration + addons.reduce((n,a) => n + extraMinutes(a),0), total:base + addons.reduce((n,a) => n + Number(a.dataset.price),0) + (mobileVisit ? mobileFee : 0)};
}

async function refreshAvailability() {
  const sequence = ++availabilitySequence;
  availabilityReady = false;
  renderClientCalendar();
  try {
    let intervals;
    if (isTestMode()) {
      loadTestBookings();
      intervals = testBookings.filter(r => r.status === 'confirmed').map(r => ({starts_at:r.appointment_time, ends_at:new Date(Date.parse(r.appointment_time) + (r.duration_minutes || 240) * 60000).toISOString()}));
    } else {
      const client = await ensureSupabaseClient();
      if (!client) throw Error('Backend unavailable');
      const {data,error} = await client.rpc('booking_busy_intervals', {p_month:`${bookingMonth}-01`});
      if (error) throw error;
      intervals = data || [];
    }
    if (sequence !== availabilitySequence) return;
    busyIntervals = intervals; availabilityReady = true;
    $('#booking-availability-status').textContent = 'Choose an open date, then a time. All times are Phoenix time.';
  } catch {
    if (sequence !== availabilitySequence) return;
    $('#booking-availability-status').textContent = 'Availability could not load. Please retry; requests are paused until times can be checked.';
  }
  if (sequence === availabilitySequence) renderClientCalendar();
}

function formatDurationLabel(minutes) {
  const mins = Number(minutes) || 0;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  if (hrs && rem) return `${hrs} hr ${rem} min`;
  if (hrs) return `${hrs} hr`;
  return `${mins} min`;
}

function renderClientCalendar() {
  const root = $('#booking-calendar'); if (!root) return;
  const day = $('#book-date').value, duration = bookingQuote().duration;
  const todayStr = phoenixDate();
  root.innerHTML = calendarMarkup(bookingMonth, day, (date, on) => {
    const win = getPostedWindowForDate(date), past = date < todayStr;
    const disabled = past || win?.closed || !availabilityReady || !openSlots(date, win, duration, busyIntervals).length;
    const todayClass = date === todayStr ? ' is-today' : '';
    return `<button type="button" class="calendar-day${todayClass}${on ? ' selected' : ''}" data-book-day="${date}" ${disabled ? 'disabled' : ''} aria-label="${date}${past ? ' Past' : win?.closed ? ' Closed' : ''}" aria-pressed="${on}">${Number(date.slice(-2))}</button>`;
  });
  const slotsHeading = $('#booking-slots-heading');
  const slotsMeta = $('#booking-slots-meta');
  const slotsDuration = $('#booking-slots-duration');
  const periodTabs = $('#booking-period-tabs');
  if (slotsDuration) slotsDuration.textContent = formatDurationLabel(duration);

  const slots = availabilityReady ? openSlots(day, getPostedWindowForDate(day), duration, busyIntervals) : [];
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
      : 'Phoenix time (MST) · Open dates highlighted on left';
  }
  if (periodTabs) {
    if (slots.length) {
      const tabItems = [{ key: 'all', label: `All (${slots.length})` }, ...groups.map(g => ({ key: g.key, label: `${g.label} (${g.slots.length})` }))];
      periodTabs.innerHTML = tabItems.map(t => `<button type="button" class="slot-period-pill${activeSlotPeriod === t.key ? ' on' : ''}" data-slot-period="${t.key}" role="tab" aria-selected="${activeSlotPeriod === t.key}">${t.label}</button>`).join('');
      periodTabs.hidden = false;
    } else {
      periodTabs.innerHTML = '';
      periodTabs.hidden = true;
    }
  }

  $('#booking-time-slots').innerHTML = slots.length
    ? groups.map(g => `<div class="slot-group" data-period-group="${g.key}"${activeSlotPeriod !== 'all' && activeSlotPeriod !== g.key ? ' hidden' : ''}><div class="slot-group-label"><span>${g.label}</span><small>${g.slots.length}</small></div><div class="slot-group-grid">${g.slots.map(s => `<button type="button" class="time-slot${s.time === selectedTime ? ' selected' : ''}" data-book-time="${s.time}" aria-pressed="${s.time === selectedTime}">${s.label}</button>`).join('')}</div></div>`).join('')
    : `<div class="slots-empty-state"><p>${availabilityReady ? (day ? 'No times remain on this day for your full service length. Try another highlighted date.' : 'Choose an open date on the calendar to view available start times.') : 'Loading open start times…'}</p></div>`;
  updateBookingSummaryStrip();
}

function syncVisitType() {
  $('#book-mobile-btn').classList.toggle('on', mobileVisit);
  $('#book-mobile-btn').setAttribute('aria-pressed', String(mobileVisit));
  const mobHint = $('#book-mobile-btn .visit-action-hint');
  if (mobHint) mobHint.textContent = mobileVisit ? 'Mobile selected ✓' : 'Select mobile →';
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

async function mountBookingStep2() {
  const svc = SERVICES[selectedService] || SERVICES.retwist;
  // This release uses the first-party availability calendar for every service.
  const target = null;
  const fpSection = $('#first-party-booking-section');
  const calSection = $('#cal-live-section');
  const proofSection = $('#deposit-proof-step');

  if (activeBooking) {
    if (fpSection) fpSection.hidden = true;
    if (calSection) calSection.hidden = true;
    if (proofSection) proofSection.hidden = false;
    updateBookingStepPills(3);
    return;
  }

  if (proofSection) proofSection.hidden = true;
  updateBookingStepPills(2);

  if (!target) {
    if (calSection) calSection.hidden = true;
    if (fpSection) fpSection.hidden = false;
    renderBookingServiceOptions();
    syncVisitType();
    refreshAvailability();
    const dateInput = $('#book-date');
    if (dateInput) dateInput.min = phoenixTodayString();
    updateHoursHintUI();
    return;
  }

  // Optional Cal.com embed once Faith configures cal_com_url in Admin Settings
  if (fpSection) fpSection.hidden = true;
  if (calSection) calSection.hidden = false;
  const fallbackLink = $('#cal-direct-link');
  if (fallbackLink) fallbackLink.href = target.fullUrl;

  const targetKey = `${target.origin}|${target.calLink}`;
  const mount = $('#cal-embed-mount');
  if (!mount) return;
  if (lastMountedCalTarget === targetKey && mount.children.length > 0) return;
  lastMountedCalTarget = targetKey;
  mount.innerHTML = '';

  try {
    await loadCalEmbedScript(target.origin);
    const ns = window.Cal?.ns?.faith || window.Cal;
    if (!ns) return;
    ns('inline', {
      elementOrSelector: '#cal-embed-mount',
      calLink: target.calLink,
      layout: 'month_view'
    });
    ns('ui', {
      theme: 'light',
      hideEventTypeDetails: false,
      layout: 'month_view',
      cssVarsPerTheme: {
        light: { 'cal-brand': '#9E1457' },
        dark: { 'cal-brand': '#FF6BB5' }
      }
    });
    if (!calListenerWired) {
      calListenerWired = true;
      const onBooked = e => handleCalBookingSuccess(e?.detail?.data || e?.detail || e || {});
      ns('on', { action: 'bookingSuccessful', callback: onBooked });
      ns('on', { action: 'bookingSuccessfulV2', callback: onBooked });
    }
  } catch (err) {
    console.warn('Cal.com embed fallback:', err);
  }
}

function renderBookingScreen() {
  if (location.hash.startsWith('#book')) {
    const qs = location.hash.split('?')[1] || '';
    const params = new URLSearchParams(qs);
    const svcParam = params.get('service');
    if (svcParam && SERVICES[svcParam]) {
      if (svcParam === 'mobile') mobileVisit = true;
      else selectedService = svcParam;
    }
    if (params.get('proof') === '1') {
      const form = $('#manual-proof-form');
      if (form) {
        form.hidden = false;
        $('#manual-proof-toggle')?.setAttribute('aria-expanded', 'true');
        setTimeout(() => $('#manual-proof-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
      }
    }
  }
  renderBookingChoices();
  if (location.hash.startsWith('#book')) {
    mountBookingStep2();
  }
}

async function insertBookingRecord(record) {
  if (isTestMode()) {
    loadTestBookings();
    testBookings.unshift({ ...record, sample: true, status: 'pending_deposit',
      created_at: new Date().toISOString(), hair_photo_paths: [] });
    if (!writeJSON(TEST_BOOKINGS_KEY, testBookings)) throw Error('Browser storage is full. Reset test data and try again.');
    return;
  }
  const client = await ensureSupabaseClient();
  if (!client) throw Error('Booking backend is temporarily unavailable.');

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
    source: round5SchemaReady ? (record.source || 'site_request') : (record.source === 'cal_com' ? 'cal_com' : 'manual_proof'),
    cal_booking_uid: record.cal_booking_uid || null,
    proof_path: record.proof_path || null,
    proof_uploaded_at: record.proof_uploaded_at || null,
    notes: record.notes || ''
  };

  if (round5SchemaReady) {
    if (session?.user?.id) payload.user_id = session.user.id;
    payload.email_updates_opt_in = !!record.email_updates_opt_in;
    payload.sms_updates_opt_in = false;
  }

  let res = await client.from('bookings').insert(payload);
  if (res.error && round5SchemaReady) {
    // Safe fallback if site_settings flag outran DDL
    const fallbackPayload = { ...payload };
    delete fallbackPayload.user_id;
    delete fallbackPayload.email_updates_opt_in;
    delete fallbackPayload.sms_updates_opt_in;
    if (fallbackPayload.source === 'site_request') fallbackPayload.source = 'manual_proof';
    res = await client.from('bookings').insert(fallbackPayload);
  }
  if (res.error) throw Error(res.error.message || 'Could not save booking request.');

  // Save lightweight local summary ONLY for authenticated client's own device display if owner-scoped SELECT column is pending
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
        proof_path: record.proof_path || null,
        created_at: new Date().toISOString()
      });
      localStorage.setItem(cacheKey, JSON.stringify(existing.slice(0, 15)));
    } catch { /* ignore */ }
  }
}

async function handleCalBookingSuccess(payload) {
  const booking = payload?.booking || payload || {};
  const attendee = Array.isArray(booking.attendees) ? booking.attendees[0] : (booking.attendee || {});
  const name = attendee?.name || booking?.name || payload?.name || '';
  const email = attendee?.email || booking?.email || payload?.email || '';
  const phone = attendee?.phoneNumber || booking?.smsReminderNumber || booking?.phone || payload?.phone || '';
  const startTime = booking?.startTime || booking?.start || payload?.date || payload?.startTime || null;
  const eventTitle = booking?.title || payload?.eventType?.title || SERVICES[selectedService]?.name || 'Appointment';
  const uid = booking?.uid || payload?.uid || null;
  const depositAmount = getDepositAmount(selectedService);
  const bookingId = (crypto?.randomUUID) ? crypto.randomUUID() : ('b-' + Date.now() + '-' + Math.random().toString(36).slice(2, 10));

  activeBooking = {
    id: bookingId,
    name: name || 'Client',
    email: email || '',
    phone: phone || '',
    service: eventTitle,
    timeIso: startTime,
    timeLabel: startTime ? formatDateTime(startTime) : 'Scheduled in Cal.com',
    depositAmount,
    source: 'cal_com',
    savedToDb: false
  };

  if (live && email) {
    try {
      await insertBookingRecord({
        id: bookingId,
        client_name: name || '',
        client_email: email,
        client_phone: phone || '',
        service_name: eventTitle,
        appointment_time: startTime || null,
        appointment_label: activeBooking.timeLabel,
        deposit_amount: depositAmount,
        source: 'cal_com',
        cal_booking_uid: uid,
        email_updates_opt_in: true
      });
      activeBooking.savedToDb = true;
    } catch (err) {
      console.warn('Could not save Cal.com booking row yet:', err.message || err);
    }
  }

  showDepositProofStep(activeBooking);
}

window.FAITH_BOOKING_HOOK = {
  getConfig: () => ({
    calUrl: settings.cal_com_url || '',
    schemaReady: realSiteSchemaReady,
    repairSchemaReady: round5SchemaReady,
    bookingMode: normalizeCalTarget(settings.cal_com_url) ? 'cal_com' : 'first_party_request'
  })
};

function stripePaymentUrl(raw) {
  try { const u = new URL(raw); return u.protocol === 'https:' && u.hostname === 'buy.stripe.com' && !u.username && !u.password ? u : null; } catch { return null; }
}
function renderStripeDeposit(info) {
  const root = $('#stripe-deposit-option');
  const url = stripePaymentUrl(settings[`stripe_deposit_${info.depositAmount}_url`]);
  if (isTestMode()) {
    root.innerHTML = `<button type="button" id="stripe-preview-open" class="btn btn-primary">Preview Card / Apple Pay Checkout (Test Mode)</button><p>Preview only — no payment will be taken.</p>`;
    $('#stripe-preview-open').onclick = () => {
      const dialog = $('#stripe-preview-dialog');
      dialog.querySelector('[data-demo-amount]').textContent = formatMoney(info.depositAmount);
      dialog.showModal();
    };
  } else if (url) {
    url.searchParams.set('client_reference_id', info.id);
    root.innerHTML = `<a class="btn btn-primary" href="${escapeHtml(url.href)}" target="_blank" rel="noopener">Pay Deposit with Card / Apple Pay (Stripe)</a><p>Apple Pay appears on eligible devices. After payment, upload your receipt. Faith verifies payment before confirming your slot.</p>`;
  } else root.innerHTML = '<p>Card checkout is not connected yet. Use an available payment option below and upload proof.</p>';
}

function showDepositProofStep(info) {
  const fpSection = $('#first-party-booking-section');
  const calSection = $('#cal-live-section');
  const proofSection = $('#deposit-proof-step');
  if (fpSection) fpSection.hidden = true;
  if (calSection) calSection.hidden = true;
  if (proofSection) proofSection.hidden = false;
  updateBookingStepPills(3);

  const sum = $('#proof-booking-summary');
  if (sum) {
    sum.innerHTML = `
      <div><b>${escapeHtml(info.service)}</b></div>
      <div>${escapeHtml(info.timeLabel)}</div>
      <div>${escapeHtml(info.name)}${info.email ? ' · ' + escapeHtml(info.email) : ''}${info.phone ? ' · ' + escapeHtml(info.phone) : ''}</div>
      <div class="proof-status-pill">Status: Pending confirmation &amp; deposit verification</div>
    `;
  }
  const amt = $('#proof-deposit-amt');
  renderStripeDeposit(info);
  if (amt) amt.textContent = formatMoney(info.depositAmount);
  const st = $('#proof-upload-status');
  if (st) { st.textContent = ''; st.className = 'proof-status'; }
  const prev = $('#proof-upload-preview');
  if (prev) { prev.hidden = true; prev.src = ''; }
  renderHairStep(info);
  proofSection?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

/* ---------------- Pre-appointment hair photos (booking step 3 + My Account) ---------------- */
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
  if (n.includes('mobile')) return 'mobile';
  if (n.includes('all 3')) return 'all3';
  if (n.includes('treatment')) return 'treatment';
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

async function uploadHairPhoto(bookingId, file) {
  if (!isImageFile(file)) throw Error('Images only (JPG, PNG, WEBP, or HEIC).');
  if (file.size > MAX_CLIENT_PHOTO_BYTES) throw Error('Each photo must be under 10 MB.');
  if (isTestMode()) {
    loadTestBookings();
    const row = testBookings.find(b => b.id === bookingId);
    if (!row) throw Error('Sample booking not found. Reset test data and try again.');
    if (row.hair_photo_paths.length >= 6) throw Error('Up to six photos per booking.');
    const url = await fileToDataUrl(file);
    if (!url) throw Error('That image could not be opened. Try JPG, PNG or WEBP.');
    row.hair_photo_paths.push(url);
    row.hair_photo_received_at = new Date().toISOString();
    if (!writeJSON(TEST_BOOKINGS_KEY, testBookings)) throw Error('Browser storage is full.');
    return url;
  }
  const client = await ensureSupabaseClient();
  if (!client) throw Error('Photo uploads are temporarily unavailable.');
  const path = `${bookingId}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${safeFileExt(file.name)}`;
  const up = await client.storage.from('hair-photos').upload(path, file, { contentType: file.type || 'image/jpeg', upsert: false });
  if (up.error) throw Error(up.error.message || 'Upload could not complete.');
  const rpc = await client.rpc('attach_hair_photo', { p_booking_id: bookingId, p_path: path });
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
      for (const f of files) await uploadHairPhoto(activeBooking.id, f);
      st.textContent = isTestMode() ? 'Hair photo received (Test Mode, this browser only).' : 'Hair photo received! Faith will see it with your booking.';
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

async function uploadProofFileToBucket(bookingId, file) {
  if (!isImageFile(file)) throw Error('Please choose an image file (JPG, PNG, WEBP, or HEIC screenshot).');
  if (file.size > MAX_PROOF_BYTES) throw Error('Screenshot is over 10 MB. Please choose a smaller image.');
  if (isTestMode()) {
    loadTestBookings();
    const row = testBookings.find(b => b.id === bookingId);
    const url = await fileToDataUrl(file);
    if (!url) throw Error('That image could not be opened. Try JPG, PNG or WEBP.');
    if (row) {
      row.proof_path = url;
      row.proof_uploaded_at = new Date().toISOString();
      if (!writeJSON(TEST_BOOKINGS_KEY, testBookings)) throw Error('Browser storage is full.');
    }
    return url;
  }
  const client = await ensureSupabaseClient();
  if (!client) throw Error('Deposit uploads are temporarily unavailable. Please text Faith at (480) 806-7675.');
  const ext = safeFileExt(file.name);
  const path = `${bookingId}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const up = await client.storage.from('deposit-proofs').upload(path, file, {
    contentType: file.type || 'image/jpeg',
    upsert: false
  });
  if (up.error) throw Error(up.error.message || 'Upload could not complete. Please try again or text Faith at (480) 806-7675.');
  return path;
}

function wireBookingInteractions() {
  document.addEventListener('click', e => {
    const bookCta = e.target.closest('[data-book-service]');
    if (bookCta) {
      const k = bookCta.dataset.bookService;
      if (SERVICES[k]) {
        if (k === 'mobile') mobileVisit = true;
        else selectedService = k;
        activeBooking = null;
        if (location.hash.startsWith('#book')) {
          renderBookingChoices();
          mountBookingStep2();
        }
      }
    }
    const pickBtn = e.target.closest('[data-pick-service]');
    if (pickBtn) {
      const k = pickBtn.dataset.pickService;
      if (SERVICES[k]) {
        if (k === 'mobile') { mobileVisit = !mobileVisit; syncVisitType(); return; }
        selectedService = k;
        activeBooking = null;
        renderBookingChoices();
        mountBookingStep2();
      }
    }
  });

  $('#book-date')?.addEventListener('change', updateHoursHintUI);
  $('#book-time')?.addEventListener('change', updateHoursHintUI);
  $('#book-studio-btn').addEventListener('click', () => { mobileVisit = false; syncVisitType(); });
  $('#booking-calendar').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b || b.disabled) return;
    if (b.dataset.month) { bookingMonth = shiftMonth(bookingMonth, Number(b.dataset.month)); refreshAvailability(); }
    if (b.dataset.bookDay) { activeSlotPeriod = 'all'; $('#book-date').value = b.dataset.bookDay; $('#book-time').value = ''; renderClientCalendar(); updateHoursHintUI(); }
  });
  $('#booking-period-tabs')?.addEventListener('click', e => {
    const b = e.target.closest('[data-slot-period]'); if (!b) return;
    activeSlotPeriod = b.dataset.slotPeriod;
    renderClientCalendar();
  });
  $('#booking-time-slots').addEventListener('click', e => {
    const b = e.target.closest('[data-book-time]'); if (!b) return;
    $('#book-time').value = b.dataset.bookTime; renderClientCalendar(); updateHoursHintUI();
  });
  $('#retry-availability').addEventListener('click', refreshAvailability);
  $('#estimate-travel').addEventListener('click', estimateMobileTravel);
  $('#book-address').addEventListener('input', () => { mobileFee = 20; $('#mobile-fee-tier').value = '20'; mobileEstimate = 'Address changed. Estimate your drive or choose a travel tier.'; $('#mobile-map-status').textContent = mobileEstimate; updateBookingSummaryStrip(); });
  $('#mobile-fee-tier').addEventListener('change', e => { mobileFee = Number(e.target.value); mobileEstimate = `Client-estimated drive tier · +$${mobileFee}; Faith will verify.`; $('#mobile-map-status').textContent = mobileEstimate; updateBookingSummaryStrip(); });

  const reqForm = $('#booking-request-form');
  if (reqForm) {
    reqForm.onsubmit = async e => {
      e.preventDefault();
      const st = $('#book-request-status');
      const submitBtn = $('#book-request-submit');
      if (!st) return;
      st.className = 'proof-status';
      if (mobileVisit && !$('#book-address').value.trim()) { $('#book-address').reportValidity(); st.textContent = 'Enter a street address for your mobile visit.'; return; }
      await refreshAvailability();

      const dateVal = $('#book-date')?.value || '';
      const timeVal = $('#book-time')?.value || '';
      const check = validatePreferredDateTime(dateVal, timeVal);
      if (!check.ok) {
        st.textContent = check.message;
        st.classList.add('err');
        updateHoursHintUI();
        return;
      }

      const name = ($('#book-name')?.value || '').trim();
      const email = ($('#book-email')?.value || '').trim();
      const phone = ($('#book-phone')?.value || '').trim();
      const notes = [($('#book-notes')?.value || '').trim(), mobileVisit ? `Mobile address: ${$('#book-address').value.trim()}. ${mobileEstimate}` : ''].filter(Boolean).join('\n');
      const emailOptIn = !!$('#book-email-consent')?.checked;

      if (!name || !email || !phone) {
        st.textContent = 'Enter your name, email, and phone number.';
        st.classList.add('err');
        return;
      }

      const sel = buildBookingSelectionDetails();
      const localIso = new Date(phoenixISO(dateVal, timeVal)).toISOString();
      const timeLabel = formatDateTime(phoenixISO(dateVal, timeVal)) || `${dateVal} ${timeVal}`;
      const bookingId = (crypto?.randomUUID) ? crypto.randomUUID() : ('r-' + Date.now() + '-' + Math.random().toString(36).slice(2, 10));

      if (submitBtn) submitBtn.disabled = true;
      st.textContent = 'Saving your appointment request…';

      try {
        await insertBookingRecord({
          id: bookingId,
          client_name: name,
          client_email: email,
          client_phone: phone,
          service_name: sel.serviceDisplay,
          duration_minutes: bookingQuote().duration,
          estimated_total: bookingQuote().total,
          appointment_time: localIso,
          appointment_label: timeLabel,
          deposit_amount: sel.depositAmount,
          source: 'site_request',
          notes,
          email_updates_opt_in: emailOptIn
        });

        activeBooking = {
          id: bookingId,
          name,
          email,
          phone,
          service: sel.serviceDisplay,
          timeIso: localIso,
          timeLabel,
          depositAmount: sel.depositAmount,
          source: 'site_request',
          savedToDb: true
        };

        st.textContent = '';
        showDepositProofStep(activeBooking);
        if (session?.user?.id) loadClientBookings();
      } catch (err) {
        st.textContent = 'Could not submit request: ' + (err.message || 'Please try again.');
        st.classList.add('err');
      } finally {
        if (submitBtn) submitBtn.disabled = false;
      }
    };
  }

  // Post-request deposit proof file upload
  const postInput = $('#proof-file-input');
  if (postInput) {
    postInput.addEventListener('change', async () => {
      const file = postInput.files?.[0];
      if (!file || !activeBooking) return;
      const st = $('#proof-upload-status');
      const prev = $('#proof-upload-preview');
      st.className = 'proof-status';
      if (!isImageFile(file)) { st.textContent = 'Images only (JPG, PNG, WEBP, or HEIC).'; st.classList.add('err'); return; }
      if (file.size > MAX_PROOF_BYTES) { st.textContent = 'File is over 10 MB. Please choose a smaller screenshot.'; st.classList.add('err'); return; }

      if (prev) { prev.src = URL.createObjectURL(file); prev.hidden = false; }
      st.textContent = 'Uploading your screenshot privately to Faith…';
      try {
        const proofPath = await uploadProofFileToBucket(activeBooking.id, file);
        const client = isTestMode() ? null : await ensureSupabaseClient();
        if (isTestMode()) {
          st.textContent = 'Screenshot received (Test Mode, this browser only).';
          st.classList.add('ok');
          return;
        }
        if (activeBooking.savedToDb) {
          const rpc = await client.rpc('attach_deposit_proof', {
            p_booking_id: activeBooking.id,
            p_proof_path: proofPath
          });
          if (rpc.error) throw Error(rpc.error.message);
        } else {
          await insertBookingRecord({
            id: activeBooking.id,
            client_name: activeBooking.name,
            client_email: activeBooking.email || 'client@pending.local',
            client_phone: activeBooking.phone || '',
            service_name: activeBooking.service,
            appointment_time: activeBooking.timeIso || null,
            appointment_label: activeBooking.timeLabel,
            deposit_amount: activeBooking.depositAmount,
            source: activeBooking.source || 'site_request',
            proof_path: proofPath,
            proof_uploaded_at: new Date().toISOString()
          });
          activeBooking.savedToDb = true;
        }
        st.textContent = 'Screenshot received! Faith will review it and confirm your appointment.';
        st.classList.add('ok');
      } catch (err) {
        st.textContent = 'Could not upload yet: ' + (err.message || 'Please try again or text Faith.');
        st.classList.add('err');
      }
    });
  }

  // Skip upload button
  const skipBtn = $('#proof-skip-btn');
  if (skipBtn) {
    skipBtn.onclick = () => {
      const st = $('#proof-upload-status');
      if (st) {
        st.className = 'proof-status ok';
        st.textContent = 'Saved as Pending confirmation & deposit. Send your screenshot anytime from My Account or the form below.';
      }
    };
  }

  // Book another button
  const resetBtn = $('#proof-book-another');
  if (resetBtn) {
    resetBtn.onclick = () => {
      activeBooking = null;
      lastMountedCalTarget = '';
      renderBookingScreen();
    };
  }

  // Toggle "Already booked? Send your deposit proof" form
  const manualToggle = $('#manual-proof-toggle');
  const manualForm = $('#manual-proof-form');
  if (manualToggle && manualForm) {
    manualToggle.onclick = () => {
      manualForm.hidden = !manualForm.hidden;
      manualToggle.setAttribute('aria-expanded', String(!manualForm.hidden));
    };
  }

  if (manualForm) {
    const fileInput = $('#manual-proof-file');
    const prevImg = $('#manual-proof-preview');
    if (fileInput && prevImg) {
      fileInput.addEventListener('change', () => {
        const f = fileInput.files?.[0];
        if (f && isImageFile(f)) {
          prevImg.src = URL.createObjectURL(f);
          prevImg.hidden = false;
        } else {
          prevImg.hidden = true;
        }
      });
    }

    manualForm.onsubmit = async e => {
      e.preventDefault();
      const st = $('#manual-proof-status');
      const submitBtn = $('#manual-proof-submit');
      st.className = 'proof-status';
      const email = $('#manual-proof-email').value.trim();
      const name = $('#manual-proof-name').value.trim();
      const svcKey = $('#manual-proof-service').value || 'retwist';
      const file = fileInput?.files?.[0];
      if (!email) { st.textContent = 'Enter the email you used when requesting your appointment.'; st.classList.add('err'); return; }
      if (!file) { st.textContent = 'Choose your payment screenshot first.'; st.classList.add('err'); return; }
      if (!isImageFile(file)) { st.textContent = 'Images only (JPG, PNG, WEBP, or HEIC).'; st.classList.add('err'); return; }
      if (file.size > MAX_PROOF_BYTES) { st.textContent = 'Screenshot is over 10 MB. Please upload a smaller image.'; st.classList.add('err'); return; }

      submitBtn.disabled = true;
      st.textContent = 'Uploading screenshot privately…';
      try {
        const bookingId = (crypto?.randomUUID) ? crypto.randomUUID() : ('m-' + Date.now());
        const proofPath = await uploadProofFileToBucket(bookingId, file);
        const svc = SERVICES[svcKey] || SERVICES.retwist;
        await insertBookingRecord({
          id: bookingId,
          client_name: name || '',
          client_email: email,
          client_phone: '',
          service_name: svc.name,
          appointment_time: null,
          appointment_label: 'Deposit proof upload',
          deposit_amount: getDepositAmount(svcKey),
          source: 'manual_proof',
          proof_path: proofPath,
          proof_uploaded_at: new Date().toISOString()
        });
        st.textContent = 'Deposit proof sent! Faith will review it and confirm your spot.';
        st.classList.add('ok');
        manualForm.reset();
        if (prevImg) prevImg.hidden = true;
        if (session?.user?.id) loadClientBookings();
      } catch (err) {
        st.textContent = 'Could not send proof yet: ' + (err.message || 'Please try again or text Faith at (480) 806-7675.');
        st.classList.add('err');
      } finally {
        submitBtn.disabled = false;
      }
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
    const img = document.createElement('img');
    img.src = item.public_url;
    img.alt = item.caption || item.category || 'Client loc photo';
    const cap = document.createElement('figcaption');
    const txt = document.createElement('span');
    txt.textContent = (item.caption || item.category || 'Photo').slice(0, 48);
    const del = document.createElement('button');
    del.type = 'button';
    del.textContent = 'Remove';
    del.onclick = async () => {
      del.disabled = true;
      await sb.from('client_photos').delete().eq('id', item.id);
      if (item.storage_path) {
        try { await sb.storage.from('client-photos').remove([item.storage_path]); } catch { /* ignore */ }
      }
      loadClientPhotos();
    };
    cap.append(txt, del);
    fig.append(img, cap);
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
    renderClientPhotos(data || []);
  } catch {
    renderClientPhotos([], 'Could not load photos right now.');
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
    const isConfirmed = row.status === 'confirmed';
    const hasProof = !!row.proof_path;
    const badgeText = isConfirmed
      ? 'Confirmed'
      : (hasProof ? 'Proof received · awaiting Faith' : 'Pending confirmation & deposit');
    const badgeClass = isConfirmed ? 'ok' : 'warn';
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
        if (row.sample) {
          try {
            for (const f of files) await uploadHairPhoto(row.id, f);
            msg.textContent = 'Saved in this browser (sample account).';
            msg.classList.add('ok');
            refreshClientAccountView();
          } catch (err) {
            msg.textContent = 'Could not save: ' + err.message;
            msg.classList.add('err');
          }
          return;
        }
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

    if (!isConfirmed && !hasProof && !row.sample) {
      const proofBtn = document.createElement('a');
      proofBtn.href = '#book?proof=1';
      proofBtn.className = 'btn btn-dark btn-sm';
      proofBtn.textContent = 'Upload deposit proof';
      actions.append(proofBtn);
    }

    if (round5SchemaReady && row.id && !row.localOnly && !row.sample) {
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
          const msgEl = wrap.querySelector('.proof-status');
          const txt = inp?.value.trim() || '';
          if (txt.length < 3) return;
          const { data, error } = await sb.rpc('request_client_booking_change', {
            p_booking_id: row.id,
            p_note: txt
          });
          if (error || data !== true) {
            if (msgEl) { msgEl.textContent = 'Could not save note; please text Faith at (480) 806-7675.'; msgEl.classList.add('err'); }
            return;
          }
          await loadClientBookings();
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
  if (clientSampleMode && !session?.user?.id) {
    renderClientBookings(getSampleClientRows(), 'Sample client account — preview only. Nothing here is saved to the live site.');
    return;
  }
  if (!sb || !session?.user?.id) {
    renderClientBookings([]);
    return;
  }
  const cacheKey = LOCAL_BOOKINGS_CACHE_PREFIX + session.user.id;
  let localRows = [];
  try {
    localRows = JSON.parse(localStorage.getItem(cacheKey) || '[]').map(r => ({ ...r, localOnly: true }));
  } catch { localRows = []; }

  const baseCols = 'id,service_name,appointment_time,appointment_label,deposit_amount,status,proof_path,client_change_request,created_at';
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
    const rows = data || [];
    renderClientBookings(rows, rows.length ? 'Live appointment status synced to your account.' : '');
    return;
  } catch {
    if (localRows.length) {
      renderClientBookings(localRows, 'Showing requests placed from this browser while account booking history finishes syncing.');
    } else {
      renderClientBookings([], 'Your booking history is temporarily unavailable. Please try again later.');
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
  if ($('#manual-proof-email') && !$('#manual-proof-email').value && session.user.email) $('#manual-proof-email').value = session.user.email;

  try {
    const { data, error } = await sb
      .from('client_profiles')
      .select('*')
      .eq('user_id', session.user.id)
      .maybeSingle();
    if (error) throw error;
    if (data) {
      if (nameInput) nameInput.value = data.full_name || '';
      if (phoneInput) phoneInput.value = data.phone || '';
      if (svcSelect && data.preferred_service) svcSelect.value = data.preferred_service;
      if (notesInput) notesInput.value = data.notes || '';
      if (emailPref) emailPref.checked = data.email_updates_opt_in !== false;
      if (smsPref) smsPref.checked = !!data.sms_updates_opt_in;
      if ($('#book-name') && !$('#book-name').value && data.full_name) $('#book-name').value = data.full_name;
      if ($('#book-phone') && !$('#book-phone').value && data.phone) $('#book-phone').value = data.phone;
      if ($('#manual-proof-name') && !$('#manual-proof-name').value && data.full_name) $('#manual-proof-name').value = data.full_name;
    }
  } catch (err) {
    if (statusEl && /PGRST205|Could not find the table/i.test(err?.message || '')) {
      statusEl.textContent = 'Your profile is temporarily unavailable. Please try again later.';
    }
  }
}

async function refreshClientAccountView() {
  const loading = $('#client-auth-loading');
  const outBox = $('#client-signed-out');
  const inBox = $('#client-signed-in');
  const badge = $('#client-signed-badge');
  const signOutBtn = $('#client-signout');

  if (loading) loading.hidden = !authCallbackInFlight;
  if (authCallbackInFlight) {
    if (outBox) outBox.hidden = true;
    if (inBox) inBox.hidden = true;
    return;
  }

  const signedIn = !!session?.user;
  const sampleView = !signedIn && PREVIEW && clientSampleMode;
  if (outBox) outBox.hidden = signedIn || sampleView;
  if (inBox) inBox.hidden = !(signedIn || sampleView);
  if (signOutBtn) signOutBtn.hidden = !(signedIn || sampleView);
  if (signOutBtn) signOutBtn.textContent = sampleView ? 'Exit sample account' : 'Sign out';
  if ($('#client-sample-btn')) $('#client-sample-btn').hidden = !PREVIEW;
  document.body.classList.toggle('client-sample-view', sampleView);
  if (badge) {
    badge.textContent = signedIn
      ? `Signed in as ${session.user.email || 'client'} · Session saved`
      : (sampleView ? 'Sample client account · preview only' : 'Free email sign-in · Session stays signed in');
  }
  const headerAccountBtn = $('#header-account-btn');
  if (headerAccountBtn) {
    headerAccountBtn.classList.toggle('is-signed-in', signedIn);
    const label = signedIn
      ? `Client Account (${session.user.email || 'signed in'})`
      : 'Client Account';
    headerAccountBtn.setAttribute('aria-label', label);
    headerAccountBtn.title = label;
  }

  if (authCallbackError && authCallbackError.target === 'account') {
    const st = $('#client-auth-status');
    if (st) { st.textContent = authCallbackError.message; st.className = 'proof-status err'; }
    authCallbackError = null;
  }

  if (signedIn) {
    await Promise.all([loadClientProfile(), loadClientBookings(), loadClientPhotos()]);
  } else if (sampleView) {
    renderClientPhotos([], 'Sample account: consultation photos you add here stay in this browser.');
    await loadClientBookings();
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

  $('#client-signout')?.addEventListener('click', async () => {
    if (clientSampleMode && !session?.user) {
      clientSampleMode = false;
      await refreshClientAccountView();
      return;
    }
    const client = await ensureSupabaseClient();
    await client?.auth.signOut();
    session = null;
    await refreshGlobalAuth();
  });

  $('#client-sample-btn')?.addEventListener('click', async () => {
    if (!PREVIEW) return;
    clientSampleMode = true;
    await refreshClientAccountView();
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
        ? 'Saved! Your SMS opt-in preference is recorded (no texts are sent while automated SMS is off).'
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
    selectedService = SERVICES[pref] ? pref : 'retwist';
    activeBooking = null;
    location.hash = `#book?service=${encodeURIComponent(selectedService)}`;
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
        const publicUrl = sb.storage.from('client-photos').getPublicUrl(path).data.publicUrl;
        const ins = await sb.from('client_photos').insert({
          user_id: session.user.id,
          user_email: session.user.email || '',
          category,
          caption,
          storage_path: path,
          public_url: publicUrl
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
  const alias = { decisions: 'setup' };
  const valid = ['home', 'calendar', 'analytics', 'clients', 'deposits', 'services', 'photos', 'reviews', 'setup', 'settings'];
  const t = alias[tab] || tab;
  currentAdminTab = valid.includes(t) ? t : 'home';
  $$('.admin-tab').forEach(b => b.classList.toggle('on', b.dataset.adminTab === currentAdminTab));
  $$('.admin-panel').forEach(p => p.classList.toggle('on', p.id === 'admin-panel-' + currentAdminTab));
  syncDevBar();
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

function hasPayHandleSaved() {
  return ['pay_cashapp', 'pay_venmo', 'pay_zelle', 'pay_applepay', 'pay_other'].some(k => String(settings[k] || '').trim());
}

// KLAS-grade guided setup: 7 steps, each with a plain sentence and a one-tap jump to the exact card.
function getOnboardingSteps() {
  const calAns = decisionAnswers.booking_calendar || {};
  const hasCal = !!normalizeCalTarget(settings.cal_com_url);
  return [
    {
      key: 'calendar', title: 'Calendar & booking', tab: 'setup', anchor: 'setup-calendar',
      why: hasCal ? 'Cal.com is connected — clients pick open slots right on your site.' : 'Choose Cal.com live slots (free, guided) or keep your built-in request form.',
      done: !!calAns.calendar_provider || hasCal
    },
    {
      key: 'logo', title: 'Brand logo + favicon', tab: 'setup', anchor: 'setup-logo',
      why: 'Pick 1 of 24 logos. Your browser-tab icon and phone home-screen icon update automatically.',
      done: !!(decisionAnswers.brand_logo && decisionAnswers.brand_logo.logo_id)
    },
    {
      key: 'hours', title: 'Studio hours', tab: 'setup', anchor: 'setup-hours',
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
      key: 'pay', title: 'Pay handles & deposits', tab: 'setup', anchor: 'setup-pay',
      why: 'Add Cash App, Venmo or Zelle so clients know where to send deposits.',
      done: hasPayHandleSaved()
    },
    {
      key: 'hair', title: 'Pre-appointment hair photos', tab: 'setup', anchor: 'setup-hair',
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
  dashboard?.render({ rows: getAllDepositRows(), profiles: isTestMode() ? [] : clientProfilesAdmin,
    reviews: [...(isTestMode() ? sampleAdminReviews() : reviewsListAdmin), ...VERIFIED_IMPORTED_REVIEWS.filter(r => !(isTestMode() ? [] : reviewsListAdmin).some(a => a.source_ref === r.source_ref))],
    sample: isTestMode(), status: isTestMode() ? 'Sample studio · Test Mode · changes stay on this device' : overviewLoadState });
  const hasCal = !!normalizeCalTarget(settings.cal_com_url);
  const customPhotoCount = Object.keys(currentImages).length;
  const hasPhotos = customPhotoCount > 0;
  const steps = getOnboardingSteps();
  const firstTodo = steps.find(s => !s.done);
  const allRows = getAllDepositRows();
  const pendingCount = allRows.filter(b => b.status === 'pending_deposit').length;
  const hairNeeded = allRows.filter(b => b.status !== 'cancelled' && hairStatus(b) === 'needed' && isUpcoming(b)).length;
  const pendingReviewsCount = (isTestMode() ? sampleAdminReviews() : reviewsListAdmin).filter(r => r.status === 'pending').length;

  renderOnboarding();

  const nextText = $('#admin-next-step-text');
  const nextBtn = $('#admin-next-step-btn');
  if (nextText && nextBtn) {
    if (live && !realSiteSchemaReady && isAdminVerified) {
      nextText.textContent = 'Online booking storage is not ready yet. Contact your site support team.';
      nextBtn.textContent = 'Open Setup';
      nextBtn.onclick = () => setAdminTab('setup');
    } else if (pendingCount > 0) {
      nextText.textContent = `Review ${pendingCount} ${pendingCount === 1 ? 'booking' : 'bookings'} waiting on deposit confirmation.`;
      nextBtn.textContent = 'Open Deposits';
      nextBtn.onclick = () => setAdminTab('deposits');
    } else if (hairNeeded > 0) {
      nextText.textContent = `${hairNeeded} upcoming ${hairNeeded === 1 ? 'client still needs' : 'clients still need'} to send a hair photo.`;
      nextBtn.textContent = 'See who';
      nextBtn.onclick = () => setAdminTab('deposits');
    } else if (pendingReviewsCount > 0) {
      nextText.textContent = `Moderate ${pendingReviewsCount} new client ${pendingReviewsCount === 1 ? 'review' : 'reviews'} waiting for approval.`;
      nextBtn.textContent = 'Open Reviews';
      nextBtn.onclick = () => setAdminTab('reviews');
    } else if (firstTodo) {
      nextText.textContent = `Set up: ${firstTodo.title}. ${firstTodo.why}`;
      nextBtn.textContent = 'Set it up →';
      nextBtn.onclick = () => jumpToAdmin(firstTodo.tab, firstTodo.anchor);
    } else {
      nextText.textContent = 'Your studio is fully set up. New bookings, deposits and hair photos will show here.';
      nextBtn.textContent = 'View Deposits';
      nextBtn.onclick = () => setAdminTab('deposits');
    }
  }

  const calEl = $('#conn-cal-status');
  if (calEl) {
    calEl.className = 'status-pill ok';
    calEl.textContent = hasCal ? 'Cal.com live' : 'First-party active';
  }
  const calNote = $('#conn-cal-note');
  if (calNote) {
    calNote.textContent = hasCal
      ? `Cal.com embed live at ${normalizeCalTarget(settings.cal_com_url).fullUrl}`
      : 'Clients request bookings right on this site. Connect free Cal.com in Setup for live open slots.';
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
    authEl.textContent = isAdminVerified ? 'Working' : 'Sample preview';
  }

  const depEl = $('#conn-deposits-status');
  const depNote = $('#conn-deposits-note');
  if (depEl && depNote) {
    depEl.className = 'status-pill ' + (realSiteSchemaReady ? 'ok' : 'warn');
    depEl.textContent = realSiteSchemaReady ? 'Ready' : 'Setup needed';
    depNote.textContent = realSiteSchemaReady
      ? 'Private screenshot storage and deposit confirmation list are active.'
      : 'Private deposit proofs and booking storage are not ready yet. Contact your site support team.';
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

  const pBadge = $('#admin-pending-badge');
  if (pBadge) {
    pBadge.textContent = String(pendingCount);
    pBadge.hidden = pendingCount === 0;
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

/* ---------------- Admin Deposits & Client Consultation Photos ---------------- */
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
  const list = $('#admin-deposits-list');
  const st = $('#admin-deposits-status');
  if (!sb || !session || !isAdminVerified) return;
  if (st) st.textContent = 'Loading bookings…';
  try {
    const data = await allAdminRecords('bookings');
    bookingsList = data || [];
    overviewLoadState = 'Studio records · all dates';
    bookingsList.sort((a, b) => {
      if (a.status !== b.status) return a.status === 'pending_deposit' ? -1 : 1;
      const ta = a.appointment_time ? new Date(a.appointment_time).getTime() : new Date(a.created_at).getTime();
      const tb = b.appointment_time ? new Date(b.appointment_time).getTime() : new Date(b.created_at).getTime();
      return a.status === 'pending_deposit' ? ta - tb : tb - ta;
    });
    if (st) {
      const pend = bookingsList.filter(b => b.status === 'pending_deposit').length;
      st.textContent = bookingsList.length
        ? `${pend} pending deposit · ${bookingsList.length - pend} confirmed`
        : 'No bookings or deposit proofs yet.';
    }
    renderDepositsList();
    renderAdminHome();
  } catch (err) {
    bookingsList = [];
    overviewLoadState = 'Bookings unavailable. Refresh Deposits to retry; totals may be incomplete.';
    if (st) st.textContent = 'Booking storage is not available yet.';
    if (list) list.innerHTML = '<p>Client bookings and deposit screenshots will appear here when online booking storage is ready.</p>';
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
    clientPhotosAdmin = data || [];
    if (st) st.textContent = clientPhotosAdmin.length ? `${clientPhotosAdmin.length} client photo(s) uploaded.` : 'No client consultation photos uploaded yet.';
    if (!clientPhotosAdmin.length) {
      list.innerHTML = '<p style="color:var(--muted)">Client hair consultation and inspo photos uploaded in My Account appear here.</p>';
      return;
    }
    list.replaceChildren(...clientPhotosAdmin.map(p => {
      const card = document.createElement('div');
      card.className = 'slot-card';
      card.innerHTML = `
        <img src="${escapeHtml(p.public_url)}" alt="${escapeHtml(p.caption || p.category || 'Client photo')}">
        <div>
          <b style="display:block;font-size:12.5px">${escapeHtml(p.category || 'consultation')}</b>
          <span style="font-size:11.5px;color:var(--dmuted);display:block">${escapeHtml(p.user_email || 'Signed-in client')}</span>
          ${p.caption ? `<span style="font-size:11.5px;color:var(--dark);display:block;margin-top:2px">${escapeHtml(p.caption)}</span>` : ''}
        </div>
      `;
      return card;
    }));
  } catch {
    if (st) st.textContent = 'Could not load client photos.';
  }
}

/* ---------------- Test Mode sample bookings ---------------- */
function loadTestBookings() {
  const saved = readJSON(TEST_BOOKINGS_KEY, null);
  if (Array.isArray(saved) && saved.length) { testBookings = saved; return; }
  testBookings = seedSampleBookings({
    cashapp: String(settings.pay_cashapp || '').trim(),
    venmo: String(settings.pay_venmo || '').trim(),
    zelle: String(settings.pay_zelle || '').trim()
  });
  writeJSON(TEST_BOOKINGS_KEY, testBookings);
}
function saveTestBookings() { writeJSON(TEST_BOOKINGS_KEY, testBookings); }
function resetTestBookings() {
  try { localStorage.removeItem(TEST_BOOKINGS_KEY); } catch { /* ignore */ }
  lastUndo = null;
  loadTestBookings();
}
function getAllDepositRows() {
  const real = isAdminVerified && !isTestMode() ? bookingsList : [];
  const sample = isTestMode() ? testBookings : [];
  return [...sample, ...real];
}
function isUpcoming(row) {
  if (!row.appointment_time) return false;
  const t = new Date(row.appointment_time).getTime();
  return Number.isFinite(t) && t > Date.now() - 6 * 60 * 60 * 1000;
}
function sortDepositRows(rows) {
  return rows.sort((a, b) => {
    if (a.status !== b.status) return a.status === 'pending_deposit' ? -1 : 1;
    const ta = a.appointment_time ? new Date(a.appointment_time).getTime() : new Date(a.created_at).getTime();
    const tb = b.appointment_time ? new Date(b.appointment_time).getTime() : new Date(b.created_at).getTime();
    return a.status === 'pending_deposit' ? ta - tb : tb - ta;
  });
}

function showDepToast(text, undoFn) {
  const t = $('#dep-toast');
  if (!t) return;
  t.innerHTML = `<span>${escapeHtml(text)}</span>`;
  if (undoFn) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn-admin-ghost';
    b.textContent = 'Undo';
    b.onclick = () => { undoFn(); t.hidden = true; };
    t.append(b);
  }
  t.hidden = false;
  clearTimeout(showDepToast._t);
  showDepToast._t = setTimeout(() => { t.hidden = true; }, 7000);
}

function reminderMailto(row) {
  const first = String(row.client_name || '').split(' ')[0] || 'there';
  const when = row.appointment_time ? formatDateTime(row.appointment_time) : 'your upcoming appointment';
  const subject = `Quick photo before your ${row.service_name ? row.service_name.split(' · ')[0] : 'appointment'} 🎀`;
  const body = `Hi ${first}!\n\nBefore ${when}, could you send me a quick photo of how your hair looks right now? ` +
    `It helps me plan your time and products.\n\nYou can upload it in My Account: ${location.origin}/#account\n\nThank you!\nFaith · Loc'd In with Faith`;
  return `mailto:${encodeURIComponent(row.client_email || '')}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

async function setDepositStatus(row, confirm) {
  const patch = confirm
    ? { status: 'confirmed', confirmed_by: row.sample ? 'You (test)' : (session?.user?.email || 'admin'), confirmed_at: new Date().toISOString() }
    : { status: 'pending_deposit', confirmed_by: null, confirmed_at: null };
  if (row.sample) {
    const i = testBookings.findIndex(b => b.id === row.id);
    if (i === -1) return false;
    const prev = { status: testBookings[i].status, confirmed_by: testBookings[i].confirmed_by, confirmed_at: testBookings[i].confirmed_at };
    testBookings[i] = { ...testBookings[i], ...patch };
    saveTestBookings();
    renderDepositsList();
    renderAdminHome();
    showDepToast(confirm ? `${row.client_name} moved to Confirmed.` : `${row.client_name} moved back to Pending.`, () => {
      testBookings[i] = { ...testBookings[i], ...prev };
      saveTestBookings();
      renderDepositsList();
      renderAdminHome();
    });
    return true;
  }
  if (!sb || !session || !isAdminVerified) return false;
  const { error } = await sb.from('bookings').update(patch).eq('id', row.id);
  if (error) { alert('Could not update booking: ' + error.message); return false; }
  await loadAdminBookings();
  return true;
}

async function markHairReminded(row) {
  const stamp = new Date().toISOString();
  if (row.sample) {
    const i = testBookings.findIndex(b => b.id === row.id);
    if (i !== -1) { testBookings[i].hair_photo_reminded_at = stamp; saveTestBookings(); }
    renderDepositsList();
    return;
  }
  if (!sb || !session || !isAdminVerified) return;
  const { error } = await sb.from('bookings').update({ hair_photo_reminded_at: stamp }).eq('id', row.id);
  if (!error) await loadAdminBookings();
}

async function openHairPhotos(row) {
  const dlg = $('#proof-dialog');
  const img = $('#proof-dialog-img');
  const st = $('#proof-dialog-status');
  if (!dlg || !img || !st) return;
  $('#proof-dialog-title').textContent = 'Hair photo (before)';
  img.hidden = true;
  img.src = '';
  st.textContent = 'Loading private hair photo…';
  if (typeof dlg.showModal === 'function') dlg.showModal(); else dlg.setAttribute('open', 'open');
  const paths = row.hair_photo_paths || [];
  const gallery = $('#proof-dialog-thumbs');
  if (gallery) gallery.replaceChildren();
  const urls = [];
  for (const p of paths) {
    if (String(p).startsWith('data:image/')) { urls.push(p); continue; }
    if (row.sample || String(p).startsWith('sample:')) { urls.push(sampleHairUrl(p)); continue; }
    if (!sb) continue;
    const { data } = await sb.storage.from('hair-photos').createSignedUrl(p, 300);
    if (data?.signedUrl) urls.push(data.signedUrl);
  }
  if (!urls.length) { st.textContent = 'Could not load the hair photo.'; return; }
  const show = u => { img.src = u; img.hidden = false; };
  show(urls[0]);
  st.textContent = `${row.client_name || row.client_email} · ${row.service_name} · ${urls.length} photo${urls.length === 1 ? '' : 's'}${row.sample ? ' · SAMPLE' : ''}`;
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

function renderDepositsList() {
  const list = $('#admin-deposits-list');
  if (!list) return;
  const testBar = $('#dep-test-bar');
  if (testBar) testBar.hidden = !isTestMode();
  const rows = sortDepositRows(getAllDepositRows().filter(b => depositFilter === 'all' ? true : b.status === depositFilter));
  const st = $('#admin-deposits-status');
  if (st && (isTestMode() || !isAdminVerified)) {
    const all = getAllDepositRows();
    const pend = all.filter(b => b.status === 'pending_deposit').length;
    st.textContent = `${pend} pending deposit · ${all.length - pend} confirmed`;
  }
  if (!rows.length) {
    list.innerHTML = `<p style="color:var(--muted)">No ${depositFilter === 'all' ? '' : depositFilter.replace('_', ' ') + ' '}bookings yet.</p>`;
    return;
  }
  list.replaceChildren(...rows.map(row => {
    const isConfirmed = row.status === 'confirmed';
    const card = document.createElement('article');
    card.className = 'dep-row ' + (isConfirmed ? 'confirmed' : 'pending') + (row.sample ? ' sample' : '');

    const whenText = row.appointment_time
      ? formatDateTime(row.appointment_time)
      : (row.appointment_label || 'Deposit proof upload');

    const sourceLabel = row.source === 'cal_com'
      ? 'Cal.com'
      : (row.source === 'site_request' ? 'Site request' : 'Booking / proof form');

    card.innerHTML = `
      <div class="dep-row-top">
        <div class="dep-row-who">
          <b>${escapeHtml(row.client_name || row.client_email)}${row.sample ? ' <span class="sample-pill">SAMPLE</span>' : ''}</b>
          <span>${escapeHtml(row.client_email)}${row.client_phone ? ' · ' + escapeHtml(row.client_phone) : ''}</span>
        </div>
        <span class="status-pill ${isConfirmed ? 'ok' : 'warn'}">${isConfirmed ? 'Confirmed' : 'Pending deposit'}</span>
      </div>
      <div class="dep-row-meta">
        <span><b>Service:</b> ${escapeHtml(row.service_name)}</span>
        <span><b>Time:</b> ${escapeHtml(whenText)}</span>
        <span><b>Deposit:</b> ${formatMoney(row.deposit_amount)}</span>
        <span><b>Source:</b> ${escapeHtml(sourceLabel)}</span>
      </div>
      ${row.notes ? `<div class="dep-row-meta"><span><b>Client notes:</b> ${escapeHtml(row.notes)}</span></div>` : ''}
      ${row.client_change_request ? `<div class="dep-row-meta"><span style="color:var(--pink-chrome)"><b>Reschedule/cancel note:</b> ${escapeHtml(row.client_change_request)}</span></div>` : ''}
    `;

    // Hair photo status (pre-appointment)
    const hs = hairStatus(row);
    if (hs) {
      const hair = document.createElement('div');
      hair.className = 'dep-hair ' + hs;
      if (hs === 'received') {
        hair.innerHTML = `<span class="status-pill ok">Hair photo received</span>`;
        const vb = document.createElement('button');
        vb.type = 'button';
        vb.className = 'btn-admin-ghost';
        vb.textContent = `View hair photo${row.hair_photo_paths.length > 1 ? 's (' + row.hair_photo_paths.length + ')' : ''}`;
        vb.onclick = () => openHairPhotos(row);
        hair.append(vb);
      } else {
        hair.innerHTML = `<span class="status-pill warn">Hair photo reminder needed</span>`;
        if (row.hair_photo_reminded_at) {
          const note = document.createElement('span');
          note.className = 'dep-hair-note';
          note.textContent = `Reminded ${formatDateTime(row.hair_photo_reminded_at)}`;
          hair.append(note);
        }
        if (row.client_email && row.email_updates_opt_in === true && !row.sample) {
          const mail = document.createElement('a');
          mail.className = 'btn-admin-ghost';
          mail.href = reminderMailto(row);
          mail.textContent = 'Email reminder (draft)';
          mail.title = 'Opens a ready-to-send email in your mail app. Nothing is sent automatically.';
          hair.append(mail);
        } else {
          const note = document.createElement('span');
          note.className = 'dep-hair-note';
          note.textContent = 'Client did not opt in to email — they see the reminder in My Account.';
          hair.append(note);
        }
        const mk = document.createElement('button');
        mk.type = 'button';
        mk.className = 'btn-admin-ghost';
        mk.textContent = 'Mark reminded';
        mk.onclick = () => markHairReminded(row);
        hair.append(mk);
      }
      card.append(hair);
    }

    if (isConfirmed && (row.confirmed_by || row.confirmed_at)) {
      const audit = document.createElement('div');
      audit.className = 'dep-audit';
      audit.textContent = `Marked paid by ${row.confirmed_by || 'admin'}${row.confirmed_at ? ' · ' + formatDateTime(row.confirmed_at) : ''}`;
      card.append(audit);
    }

    const actions = document.createElement('div');
    actions.className = 'dep-row-actions';

    if (row.proof_path) {
      const viewBtn = document.createElement('button');
      viewBtn.type = 'button';
      viewBtn.className = 'btn-admin-ghost';
      viewBtn.textContent = 'View proof screenshot';
      viewBtn.onclick = () => openProofScreenshot(row);
      actions.append(viewBtn);
    } else {
      const noProof = document.createElement('span');
      noProof.style.fontSize = '12.5px';
      noProof.style.color = 'var(--muted)';
      noProof.textContent = 'No screenshot uploaded yet';
      actions.append(noProof);
    }

    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = isConfirmed ? 'btn-admin-ghost' : 'btn-admin-primary';
    toggleBtn.textContent = isConfirmed ? 'Undo' : 'Mark deposit paid';
    toggleBtn.onclick = async () => {
      toggleBtn.disabled = true;
      const ok = await setDepositStatus(row, !isConfirmed);
      if (!ok) toggleBtn.disabled = false;
    };
    actions.append(toggleBtn);
    card.append(actions);
    return card;
  }));
}

async function openProofScreenshot(row) {
  const dlg = $('#proof-dialog');
  const img = $('#proof-dialog-img');
  const st = $('#proof-dialog-status');
  if (!dlg || !img || !st) return;
  if ($('#proof-dialog-title')) $('#proof-dialog-title').textContent = 'Deposit proof';
  if ($('#proof-dialog-thumbs')) $('#proof-dialog-thumbs').replaceChildren();
  img.hidden = true;
  img.src = '';
  st.textContent = 'Loading private screenshot…';
  if (typeof dlg.showModal === 'function') dlg.showModal();
  else dlg.setAttribute('open', 'open');

  if (row.sample) {
    st.textContent = `${row.client_name} · ${row.service_name} · ${formatMoney(row.deposit_amount)} · SAMPLE screenshot`;
    img.src = row.proof_path?.startsWith('data:image/') ? row.proof_path : sampleProofUrl(row);
    img.hidden = false;
    return;
  }
  const { data, error } = await sb.storage.from('deposit-proofs').createSignedUrl(row.proof_path, 120);
  if (error || !data?.signedUrl) {
    st.textContent = 'Could not load screenshot: ' + (error?.message || 'File not found');
    return;
  }
  st.textContent = `${row.client_name || row.client_email} · ${row.service_name} · ${formatMoney(row.deposit_amount)}`;
  img.src = data.signedUrl;
  img.hidden = false;
}

/* ---------------- Admin Reviews Moderation ---------------- */
async function loadAdminReviews() {
  if (isTestMode()) { renderAdminReviewsList(); renderAdminHome(); return; }
  const list = $('#admin-reviews-list');
  const st = $('#admin-reviews-status');
  if (!sb || !session || !isAdminVerified || !list) return;
  if (st) st.textContent = 'Loading reviews…';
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
  } catch (err) {
    reviewsListAdmin = [];
    if (st) st.textContent = 'Review moderation is temporarily unavailable.';
    list.innerHTML = '<p style="color:var(--muted)">Your two verified GlossGenius reviews are still displayed. New reviews will appear here when review moderation is available.</p>';
    renderAdminHome();
  }
}

function sampleAdminReviews() {
  return readJSON('faith_test_admin_reviews_v1', [{ id: 'sample-review-1', source: 'sample', status: 'pending', author_name: 'Jasmine Carter (SAMPLE)', rating: 5, comment: 'SAMPLE review for testing moderation only.', service_name: 'Retwist + Style', created_at: new Date().toISOString() }]);
}
function renderAdminReviewsList() {
  const list = $('#admin-reviews-list');
  if (!list) return;
  if (isTestMode()) {
    const reviews = sampleAdminReviews();
    list.innerHTML = reviews.filter(r => reviewAdminFilter === 'all' || r.status === reviewAdminFilter).map(r => `<article class="dep-row"><b>${escapeHtml(r.author_name)}</b><p>${escapeHtml(r.comment)}</p><p>${escapeHtml(r.status)} · Test Mode only</p><button type="button" class="btn-admin-primary" data-sample-review="${escapeHtml(r.id)}">${r.status === 'pending' ? 'Approve sample review' : 'Return to pending'}</button></article>`).join('') || '<p>No matching sample reviews.</p>';
    list.querySelectorAll('[data-sample-review]').forEach(b => b.onclick = () => {
      const r = reviews.find(r => r.id === b.dataset.sampleReview);
      r.status = r.status === 'pending' ? 'approved' : 'pending';
      writeJSON('faith_test_admin_reviews_v1', reviews); renderAdminReviewsList(); renderAdminHome();
    });
    if ($('#admin-reviews-status')) $('#admin-reviews-status').textContent = 'Sample moderation · nothing is published to the live site.';
    return;
  }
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

    if (row.status !== 'approved') {
      const appBtn = document.createElement('button');
      appBtn.type = 'button';
      appBtn.className = 'btn-admin-primary';
      appBtn.textContent = 'Approve & Publish';
      appBtn.onclick = async () => {
        appBtn.disabled = true;
        await sb.from('reviews').update({
          status: 'approved',
          reviewed_by: session.user.email || 'admin',
          reviewed_at: new Date().toISOString()
        }).eq('id', row.id);
        await Promise.all([loadAdminReviews(), loadPublicReviews().then(renderPublicReviews)]);
      };
      actions.append(appBtn);
    }

    if (row.status !== 'rejected') {
      const rejBtn = document.createElement('button');
      rejBtn.type = 'button';
      rejBtn.className = 'btn-admin-ghost';
      rejBtn.textContent = 'Hide';
      rejBtn.onclick = async () => {
        rejBtn.disabled = true;
        await sb.from('reviews').update({
          status: 'rejected',
          reviewed_by: session.user.email || 'admin',
          reviewed_at: new Date().toISOString()
        }).eq('id', row.id);
        await Promise.all([loadAdminReviews(), loadPublicReviews().then(renderPublicReviews)]);
      };
      actions.append(rejBtn);
    }

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn-admin-ghost';
    delBtn.textContent = 'Delete';
    delBtn.onclick = async () => {
      delBtn.disabled = true;
      await sb.from('reviews').delete().eq('id', row.id);
      await Promise.all([loadAdminReviews(), loadPublicReviews().then(renderPublicReviews)]);
    };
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
  if (res.test) {
    if (st) st.textContent = `“${logoObj.name}” selected · tab icon + phone icon updated (Test Mode, this browser).`;
  } else {
    if (st) st.textContent = `Published “${logoObj.name}” — the live site, browser-tab icon and phone icon now use it.`;
    uploadBrandIcons(logoObj.id);
  }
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
  renderDecisionMode();
  selectedLogoId = settings.active_logo || localStorage.getItem('faith_logo_preview') || 'flyer-chrome-pink';
  $$('#admin-panel-setup input[type="radio"]').forEach(input => { input.checked = input.defaultChecked; });
  const logoAns = decisionAnswers.brand_logo || {};
  if (logoAns.logo_id && isTestMode()) selectedLogoId = logoAns.logo_id;
  if ($('#dec-logo-note')) $('#dec-logo-note').value = logoAns.logo_note || '';
  if ($('#dec-logo-status')) $('#dec-logo-status').textContent = logoAns.logo_name ? `Saved: ${logoAns.logo_name}` : '';
  renderLogoPicker();

  renderHoursPicker();
  if ($('#dec-hours-status')) {
    const hasH = !!settings.studio_hours_json || Object.values(decisionAnswers.studio_hours || {}).some(v => String(v || '').trim().length > 0);
    $('#dec-hours-status').textContent = hasH ? 'Saved' : '';
  }

  const calAns = decisionAnswers.booking_calendar || {};
  const provider = calAns.calendar_provider || (normalizeCalTarget(settings.cal_com_url) ? 'cal_com' : '');
  if (provider) {
    const rad = $(`input[name="dec_cal_choice"][value="${provider}"]`);
    if (rad) rad.checked = true;
  }
  if ($('#dec-cal-status')) $('#dec-cal-status').textContent = calAns.calendar_provider ? 'Saved' : '';
  syncCalWizard();
  hydrateHairPolicyForm();

  const prog = getDecisionsProgress();
  if ($('#admin-decisions-progress')) $('#admin-decisions-progress').textContent = `${prog.done} / ${prog.total} set up`;
}

async function saveDecisionRow(questionKey, payload, statusSelector) {
  const st = $(statusSelector);
  if (isDecisionTestMode()) {
    const next = { ...decisionAnswers, [questionKey]: payload };
    try {
      localStorage.setItem(TEST_DECISIONS_KEY, JSON.stringify(next));
    } catch {
      if (st) st.textContent = 'Test decision not saved: browser storage is unavailable.';
      return false;
    }
    decisionAnswers = next;
    if (st) st.textContent = 'Saved in this browser (test only).';
    if ($('#admin-decisions-progress')) {
      const prog = getDecisionsProgress();
      $('#admin-decisions-progress').textContent = `${prog.done} / ${prog.total} answered`;
    }
    renderAdminHome();
    return true;
  }
  if (!sb || !session || !isAdminVerified) return false;
  const version = decisionLoadVersion;
  if (st) st.textContent = 'Saving…';
  const { error } = await sb.from('decision_answers').upsert({
    question_key: questionKey,
    answer: payload,
    updated_by: session.user.email || 'admin',
    updated_at: new Date().toISOString()
  });
  if (error) {
    if (st) st.textContent = 'Not saved: ' + error.message;
    return false;
  }
  if (version !== decisionLoadVersion || isDecisionTestMode()) return true;
  decisionAnswers[questionKey] = payload;
  if (st) st.textContent = 'Saved!';
  const prog = getDecisionsProgress();
  if ($('#admin-decisions-progress')) $('#admin-decisions-progress').textContent = `${prog.done} / ${prog.total} answered`;
  renderAdminHome();
  return true;
}

async function loadAdminDecisions() {
  const version = ++decisionLoadVersion;
  if (isDecisionTestMode()) {
    try {
      const saved = JSON.parse(localStorage.getItem(TEST_DECISIONS_KEY) || '{}');
      decisionAnswers = saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
    } catch { decisionAnswers = {}; }
    hydrateDecisionForms();
    renderAdminHome();
    return;
  }
  if (!sb || !session || !isAdminVerified) return;
  try {
    const { data, error } = await sb.from('decision_answers').select('question_key,answer');
    if (version !== decisionLoadVersion || isDecisionTestMode()) return;
    if (error) throw error;
    decisionAnswers = {};
    (data || []).forEach(r => { decisionAnswers[r.question_key] = r.answer || {}; });
  } catch {
    if (version !== decisionLoadVersion || isDecisionTestMode()) return;
    decisionAnswers = {};
  }
  hydrateDecisionForms();
  renderAdminHome();
}

/* ---------------- Admin Settings & Photos ---------------- */
function hydrateAdminSettingsForm() {
  if ($('#set-cal-url')) $('#set-cal-url').value = settings.cal_com_url || '';
  if ($('#set-cal-retwist')) $('#set-cal-retwist').value = settings.cal_slug_retwist || '';
  if ($('#set-cal-all3')) $('#set-cal-all3').value = settings.cal_slug_all3 || '';
  if ($('#set-cal-reattach')) $('#set-cal-reattach').value = settings.cal_slug_reattach || '';
  if ($('#set-cal-mobile')) $('#set-cal-mobile').value = settings.cal_slug_mobile || '';

  if ($('#set-pay-cashapp')) $('#set-pay-cashapp').value = settings.pay_cashapp || '';
  if ($('#set-pay-venmo')) $('#set-pay-venmo').value = settings.pay_venmo || '';
  if ($('#set-pay-zelle')) $('#set-pay-zelle').value = settings.pay_zelle || '(480) 806-7675';
  if ($('#set-pay-applepay')) $('#set-pay-applepay').value = settings.pay_applepay || '';
  if ($('#set-pay-other')) $('#set-pay-other').value = settings.pay_other || '';
  for (const amount of [20, 50]) $('#set-stripe-' + amount).value = settings['stripe_deposit_' + amount + '_url'] || '';

  if ($('#set-dep-retwist')) $('#set-dep-retwist').value = settings.deposit_retwist || '20';
  if ($('#set-dep-all3')) $('#set-dep-all3').value = settings.deposit_all3 || '20';
  if ($('#set-dep-reattach')) $('#set-dep-reattach').value = settings.deposit_reattach || '50';
  if ($('#set-dep-mobile')) $('#set-dep-mobile').value = settings.deposit_mobile || '20';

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

/* ---------------- Cal.com guided setup + first-party fallback ---------------- */
function syncCalWizard() {
  const choice = $('input[name="dec_cal_choice"]:checked')?.value || 'first_party';
  const wiz = $('#cal-wizard');
  if (wiz) wiz.hidden = choice !== 'cal_com';
  const list = $('#cal-event-list');
  if (list) {
    list.replaceChildren(...Object.keys(SERVICES).filter(k => isServiceActive(k)).map(k => {
      const s = SERVICES[k];
      const m = buildServicesModel().find(x => x.key === k) || {};
      const li = document.createElement('li');
      const text = `${s.name}${m.duration ? ' · ' + m.duration : ''}`;
      li.innerHTML = `<span>${escapeHtml(text)}</span>`;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn-admin-ghost btn-xs';
      b.textContent = 'Copy name';
      b.onclick = async () => {
        try { await navigator.clipboard.writeText(s.name); b.textContent = 'Copied ✓'; } catch { b.textContent = s.name; }
        setTimeout(() => { b.textContent = 'Copy name'; }, 1600);
      };
      li.append(b);
      return li;
    }));
  }
  const target = normalizeCalTarget(settings.cal_com_url);
  const linkState = $('#cal-link-state');
  if (linkState) {
    linkState.className = 'status-pill ' + (target ? 'ok' : 'muted');
    linkState.textContent = target ? `Connected: ${target.fullUrl}` : 'No Cal.com link yet';
  }
}
function testCalLink() {
  const raw = ($('#set-cal-url')?.value || '').trim();
  const out = $('#cal-test-result');
  if (!out) return;
  const t = normalizeCalTarget(raw);
  if (!raw) { out.innerHTML = 'Paste your Cal.com link first (for example <code>https://cal.com/locdinwithfaith</code>).'; return; }
  if (!t) { out.textContent = 'That doesn’t look like a Cal.com link. It should look like https://cal.com/your-name.'; return; }
  out.innerHTML = `Looks good: <b>${escapeHtml(t.fullUrl)}</b> · <a href="${escapeHtml(t.fullUrl)}" target="_blank" rel="noopener">Open it in a new tab ↗</a> to make sure your event types show, then tap Save.`;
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
    art.dataset.idx = String(i);
    art.innerHTML = `
      <div class="svc-edit-head">
        <b>${escapeHtml(s.name || 'New service')}</b>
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
    art.querySelectorAll('[data-f]').forEach(inp => {
      inp.addEventListener('input', () => {
        const f = inp.dataset.f;
        servicesDraft[i][f] = f === 'active' ? inp.checked : (f === 'deposit' ? Math.max(0, Number(inp.value) || 0) : inp.value);
        if (f === 'active') {
          art.classList.toggle('off', !inp.checked);
          art.querySelector('.switch em').textContent = inp.checked ? 'Shown to clients' : 'Hidden';
        }
        if (f === 'name') art.querySelector('.svc-edit-head b').textContent = inp.value || 'New service';
        $('#services-status').textContent = 'Unsaved changes';
      });
      if (inp.type === 'checkbox') inp.addEventListener('change', () => inp.dispatchEvent(new Event('input')));
    });
    art.querySelector('[data-svc-remove]')?.addEventListener('click', () => {
      servicesDraft.splice(i, 1);
      renderServicesEditor(servicesDraft);
      $('#services-status').textContent = 'Unsaved changes';
    });
    return art;
  }));
}
async function saveServices() {
  const st = $('#services-status');
  if (!servicesDraft) return;
  if (!servicesDraft.some(s => s.active)) { st.textContent = 'Keep at least one service shown to clients.'; return; }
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
    { key: 'deposit_reattach', value: dep('reattach') },
    { key: 'deposit_mobile', value: dep('mobile') }
  ].filter(r => r.value !== '');
  st.textContent = 'Saving…';
  const res = await saveSettingsRows(rows);
  st.textContent = savedMsg(res, round6Ready
    ? 'Saved! Services, Home, Booking and prices on the live site are updated.'
    : 'Saved! New prices will appear once the booking connection is ready.');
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
  $('#pe-status').textContent = isTestMode()
    ? 'Test Mode: saving updates this browser only.'
    : (canEditPhotosLive() ? 'Saving updates the live site right away.' : 'Sign in as studio admin to save live.');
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
  if (isTestMode()) {
    const c = renderCrop(900);
    let url = '';
    try { url = c.toDataURL('image/webp', 0.82); } catch { st.textContent = 'This photo can’t be edited in the browser (it comes from another site). Upload it instead.'; return; }
    const imgs = readJSON(TEST_IMAGES_KEY, {});
    imgs[slot] = url;
    if (!writeJSON(TEST_IMAGES_KEY, imgs)) { st.textContent = 'Browser storage is full. Restore a few photos first.'; return; }
    currentImages[slot] = url;
  } else {
    if (!canEditPhotosLive()) { st.textContent = 'Sign in as studio admin to save live.'; return; }
    st.textContent = 'Saving photo to the live site…';
    const c = renderCrop(1400);
    let blob = null;
    try { blob = await new Promise(res => c.toBlob(res, 'image/webp', 0.86)); } catch { blob = null; }
    if (!blob) { st.textContent = 'This photo can’t be processed here. Upload it from your device instead.'; return; }
    const path = `${slot}-${Date.now()}.webp`;
    const up = await sb.storage.from('site-images').upload(path, blob, { contentType: 'image/webp', upsert: true });
    if (up.error) { st.textContent = 'Not saved: ' + up.error.message; return; }
    const url = sb.storage.from('site-images').getPublicUrl(path).data.publicUrl;
    const { error } = await sb.from('site_images').upsert({ slot, url, updated_at: new Date().toISOString() });
    if (error) { st.textContent = 'Not saved: ' + error.message; return; }
    currentImages[slot] = url;
  }
  applySlots();
  renderSlots();
  renderAdminHome();
  $('#photo-editor').close();
  showPeToast(`${LABELS[slot] || slot} updated${isTestMode() ? ' (Test Mode)' : ''}.`);
}

async function resetPhotoSlot() {
  const slot = pe.target;
  const st = $('#pe-status');
  if (isTestMode()) {
    const imgs = readJSON(TEST_IMAGES_KEY, {});
    delete imgs[slot];
    writeJSON(TEST_IMAGES_KEY, imgs);
    delete currentImages[slot];
    // Reload live image (if any) under the test overlay
    await loadPublic();
  } else {
    if (!canEditPhotosLive()) { st.textContent = 'Sign in as studio admin to restore live photos.'; return; }
    st.textContent = 'Restoring original photo…';
    const { error } = await sb.from('site_images').delete().eq('slot', slot);
    if (error) { st.textContent = 'Not restored: ' + error.message; return; }
    delete currentImages[slot];
  }
  applySlots();
  renderSlots();
  renderAdminHome();
  $('#photo-editor').close();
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
  photoEditOnPage = !!on && (PREVIEW || isAdminVerified);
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
  let saved = '';
  try { saved = sessionStorage.getItem('faith_pe_onpage') || ''; } catch { saved = ''; }
  if (saved === '1' && PREVIEW) setPhotoEditOnPage(true);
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

async function refreshAdminView() {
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
    adminWantsSignIn = true;
  }

  if ($('#admin-back-to-sample')) $('#admin-back-to-sample').hidden = !PREVIEW;

  if (!session) {
    isAdminVerified = false;
    if (userBar) userBar.hidden = true;
    if (notAdminBox) notAdminBox.hidden = true;
    if (PREVIEW && !adminWantsSignIn) {
      // One-click builder preview: full Studio Admin with sample data, nothing touches Supabase.
      adminSampleMode = true;
      if (gate) gate.hidden = true;
      if (app) app.hidden = false;
      renderAdminPanels();
      await loadAdminDecisions();
      return;
    }
    adminSampleMode = false;
    if (gate) gate.hidden = false;
    if (app) app.hidden = true;
    renderDecisionMode();
    return;
  }

  adminSampleMode = false;
  if (signedEmail) signedEmail.textContent = session.user.email || 'Signed in';
  if (userBar) userBar.hidden = false;

  // Verify studio admin privilege via is_studio_admin() RPC (fail closed)
  let allowed = false;
  try {
    const { data, error } = await sb.rpc('is_studio_admin');
    allowed = !error && data === true;
  } catch {
    allowed = false;
  }

  if (allowed) {
    try {
      const check = await sb.from('site_settings').select('key,value');
      if (!check.error && Array.isArray(check.data)) {
        if (!isTestMode()) settings = {};
        check.data.forEach(r => { settings[r.key] = r.value; });
        realSiteSchemaReady = settings.real_site_schema_ready === 'true';
        round5SchemaReady = settings.round5_repair_schema_ready === 'true';
        applyTestOverlay();
        applyRound6Settings();
      }
    } catch { /* keep public settings loaded earlier */ }
  }

  isAdminVerified = allowed;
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
  if (isTestMode()) loadTestBookings();
  renderDecisionMode();
  renderSlots();
  hydrateAdminSettingsForm();
  renderServicesEditor();
  renderDepositsList();
  renderAdminHome();
  if (isTestMode()) renderAdminReviewsList();
  if (!isAdminVerified && !isTestMode()) {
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
  renderDecisionMode();
  if ($('#decision-save-live')) $('#decision-save-live').onchange = async e => {
    if (!isAdminVerified) { e.target.checked = false; return; }
    decisionLiveSave = e.target.checked;
    decisionAnswers = {};
    await loadPublic();
    await refreshAdminView();
  };
  if ($('#reset-test-decisions')) $('#reset-test-decisions').onclick = async () => {
    if (!isTestMode()) return;
    [TEST_DECISIONS_KEY, TEST_SETTINGS_KEY, TEST_IMAGES_KEY, TEST_BOOKINGS_KEY, TEST_CLIENT_HAIR_KEY, 'faith_logo_preview', 'faith_test_admin_reviews_v1']
      .forEach(k => { try { localStorage.removeItem(k); } catch { /* ignore */ } });
    ++decisionLoadVersion;
    decisionAnswers = {};
    if ($('#hours-picker')) $('#hours-picker').dataset.touched = '';
    hoursDraft = null;
    await loadPublic();
    await refreshAdminView();
    $('#decision-mode-message').textContent = 'Test data reset — sample bookings restored and every test change cleared from this browser.';
  };
  $('#admin-sample-signin')?.addEventListener('click', () => { adminWantsSignIn = true; refreshAdminView(); });
  $('#admin-back-to-sample')?.addEventListener('click', () => { adminWantsSignIn = false; refreshAdminView(); });

  $$('[data-admin-auth-mode]').forEach(btn => {
    btn.onclick = () => setAdminAuthMode(btn.dataset.adminAuthMode || 'link');
  });

  $$('.admin-tab').forEach(btn => {
    btn.onclick = () => setAdminTab(btn.dataset.adminTab);
  });
  $$('[data-jump-tab]').forEach(btn => {
    btn.onclick = () => jumpToAdmin(btn.dataset.jumpTab, btn.dataset.jumpAnchor);
  });

  $$('.dep-filter-btn:not(.rev-filter-btn)').forEach(btn => {
    btn.onclick = () => {
      depositFilter = btn.dataset.depFilter || 'all';
      $$('.dep-filter-btn:not(.rev-filter-btn)').forEach(b => b.classList.toggle('on', b === btn));
      renderDepositsList();
    };
  });
  if ($('#refresh-deposits')) {
    $('#refresh-deposits').onclick = () => { loadAdminBookings(); loadAdminClientPhotos(); renderDepositsList(); };
  }
  $('#reset-test-bookings')?.addEventListener('click', () => {
    resetTestBookings();
    renderDepositsList();
    renderAdminHome();
    showDepToast('Sample bookings reset to the starting set.');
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

  // Logo
  if ($('#save-dec-logo')) {
    $('#save-dec-logo').onclick = async () => {
      const logoObj = (window.FAITH_LOGOS || []).find(l => l.id === selectedLogoId) || { id: selectedLogoId, name: selectedLogoId };
      await saveLogoChoice(logoObj);
    };
  }

  // Calendar choice + guided Cal.com setup
  $$('input[name="dec_cal_choice"]').forEach(r => r.addEventListener('change', syncCalWizard));
  $('#cal-test-btn')?.addEventListener('click', testCalLink);
  if ($('#save-dec-calendar')) {
    $('#save-dec-calendar').onclick = async () => {
      const provider = $('input[name="dec_cal_choice"]:checked')?.value || 'first_party';
      const ok = await saveDecisionRow('booking_calendar', { calendar_provider: provider }, '#dec-cal-status');
      if (ok && provider === 'first_party' && settings.cal_com_url) {
        const res = await saveSettingsRows([{ key: 'cal_com_url', value: '' }]);
        if (res.ok) { lastMountedCalTarget = ''; renderBookingScreen(); }
      }
      if (ok) $('#dec-cal-status').textContent = provider === 'first_party'
        ? 'Saved — clients use your built-in request form.'
        : (normalizeCalTarget(settings.cal_com_url) ? 'Saved — Cal.com live slots are on.' : 'Saved — finish step 3 below to connect your Cal.com link.');
      syncCalWizard();
      renderAdminHome();
    };
  }

  if ($('#cal-settings-form')) {
    $('#cal-settings-form').onsubmit = async e => {
      e.preventDefault();
      const st = $('#cal-settings-status');
      const rawUrl = $('#set-cal-url').value.trim();
      if (rawUrl && !normalizeCalTarget(rawUrl)) {
        st.textContent = 'Enter a valid Cal.com link (for example https://cal.com/yourname) or leave blank to use the built-in booking form.';
        return;
      }
      st.textContent = 'Saving calendar link…';
      const rows = [
        { key: 'cal_com_url', value: rawUrl },
        { key: 'cal_slug_retwist', value: $('#set-cal-retwist').value.trim() },
        { key: 'cal_slug_all3', value: $('#set-cal-all3').value.trim() },
        { key: 'cal_slug_reattach', value: $('#set-cal-reattach').value.trim() },
        { key: 'cal_slug_mobile', value: $('#set-cal-mobile').value.trim() }
      ];
      const res = await saveSettingsRows(rows);
      if (!res.ok) { st.textContent = 'Not saved: ' + res.msg; return; }
      if (rawUrl) await saveDecisionRow('booking_calendar', { calendar_provider: 'cal_com' }, '#dec-cal-status');
      lastMountedCalTarget = '';
      updateBookCtas();
      renderBookingScreen();
      syncCalWizard();
      renderAdminHome();
      st.textContent = res.test
        ? 'Saved in this browser (Test Mode). Open Public view → Book to see the calendar.'
        : (rawUrl
          ? 'Saved! Every Book button now uses your embedded Cal.com calendar. Your built-in request form stays as the fallback.'
          : 'Cleared. Book buttons use the built-in first-party appointment request form on this site.');
    };
  }

  if ($('#deposit-settings-form')) {
    $('#deposit-settings-form').onsubmit = async e => {
      e.preventDefault();
      const st = $('#deposit-settings-status');
      st.textContent = 'Saving pay handles…';
      for (const amount of [20, 50]) {
        const value = $('#set-stripe-' + amount).value.trim();
        if (value && !stripePaymentUrl(value)) { st.textContent = 'Use an HTTPS Stripe Payment Link from buy.stripe.com.'; return; }
      }
      const rows = [
        { key: 'stripe_deposit_20_url', value: $('#set-stripe-20').value.trim() },
        { key: 'stripe_deposit_50_url', value: $('#set-stripe-50').value.trim() },
        { key: 'pay_cashapp', value: $('#set-pay-cashapp').value.trim() },
        { key: 'pay_venmo', value: $('#set-pay-venmo').value.trim() },
        { key: 'pay_zelle', value: $('#set-pay-zelle').value.trim() },
        { key: 'pay_applepay', value: $('#set-pay-applepay').value.trim() },
        { key: 'pay_other', value: $('#set-pay-other').value.trim() },
        { key: 'deposit_retwist', value: String(Math.max(0, Number($('#set-dep-retwist').value) || 20)) },
        { key: 'deposit_all3', value: String(Math.max(0, Number($('#set-dep-all3').value) || 20)) },
        { key: 'deposit_reattach', value: String(Math.max(0, Number($('#set-dep-reattach').value) || 50)) },
        { key: 'deposit_mobile', value: String(Math.max(0, Number($('#set-dep-mobile').value) || 20)) }
      ];
      // Keep the Services editor deposits in step with these amounts.
      const saved = parseServicesJson();
      if (saved) {
        const map = { retwist: 'deposit_retwist', all3: 'deposit_all3', reattach: 'deposit_reattach', mobile: 'deposit_mobile' };
        saved.forEach(s => { if (map[s.key]) s.deposit = Number(rows.find(r => r.key === map[s.key]).value); });
        rows.push({ key: 'services_json', value: JSON.stringify(saved) });
      }
      const res = await saveSettingsRows(rows);
      if (!res.ok) { st.textContent = 'Not saved: ' + res.msg; return; }
      applyLogoAndPayHandles();
      applyServicesToPage();
      renderBookingChoices();
      updateBookingSummaryStrip();
      renderServicesEditor();
      renderAdminHome();
      st.textContent = savedMsg(res, 'Saved! Clients see these pay handles and deposit amounts right after requesting a booking.');
    };
  }

  $('#save-hair-policy')?.addEventListener('click', saveHairPolicy);

  // Services editor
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
      if (res.test) {
        const cur = readJSON(TEST_SETTINGS_KEY, {});
        delete cur.services_json;
        writeJSON(TEST_SETTINGS_KEY, cur);
      }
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
  let pendingEmail = '';
  const sendBtn = $('#admin-send-btn');
  resumeCooldownIfActive(sendBtn, 'Send sign-in link', 'faith_admin_cooldown_until', 'admin');

  if ($('#signin-form')) {
    $('#signin-form').onsubmit = async e => {
      e.preventDefault();
      pendingEmail = $('#signin-email').value.trim();
      if (!pendingEmail) return;
      const statusEl = $('#signin-status');
      statusEl.textContent = 'Checking studio admin list…';

      const allowCheck = await sb.rpc('admin_email_allowed', { p_email: pendingEmail });
      if (allowCheck.error) {
        statusEl.textContent = 'Could not verify studio admin list right now. Please try again.';
        return;
      }
      if (allowCheck.data !== true) {
        statusEl.textContent = "That email isn't on the studio admin list.";
        return;
      }

      statusEl.textContent = 'Sending sign-in link…';
      if (sendBtn) sendBtn.disabled = true;
      try { sessionStorage.setItem('faith_auth_target', 'admin'); } catch { /* ignore */ }

      const { error } = await sb.auth.signInWithOtp({
        email: pendingEmail,
        options: {
          // Clean path (zero hash!) avoids #admin#access_token double-hash loop
          emailRedirectTo: location.origin + '/admin/',
          shouldCreateUser: true
        }
      });
      if (error) {
        statusEl.textContent = humanAuthError(error);
        if (sendBtn) sendBtn.disabled = false;
        return;
      }
      statusEl.textContent = `Sign-in link sent to ${pendingEmail}. Open the email on this device and tap the sign-in button to return right into Studio Admin.`;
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

      statusEl.textContent = 'Checking studio admin list…';
      const allowCheck = await sb.rpc('admin_email_allowed', { p_email: email });
      if (allowCheck.error || allowCheck.data !== true) {
        statusEl.textContent = "That email isn't on the studio admin list.";
        return;
      }
      statusEl.textContent = 'Signing in…';
      const { error } = await sb.auth.signInWithPassword({ email, password });
      if (error) {
        statusEl.textContent = humanAuthError(error);
        return;
      }
      statusEl.textContent = 'Signed in!';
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

  const doSignOut = async () => {
    await sb?.auth.signOut();
    session = null;
    isAdminVerified = false;
    await refreshGlobalAuth();
  };
  if ($('#signout')) $('#signout').onclick = doSignOut;
  if ($('#admin-not-authorized-signout')) $('#admin-not-authorized-signout').onclick = doSignOut;
}

/* ---------------- Auth Callback Processor & Global Sync ---------------- */
async function refreshGlobalAuth() {
  if (sb && !session) {
    try { session = (await sb.auth.getSession()).data.session; } catch { session = null; }
  }
  await Promise.all([
    refreshAdminView(),
    refreshClientAccountView()
  ]);
}

async function processAuthCallbackOnBoot() {
  if (!live) return;
  const cb = window.__FAITH_AUTH_CALLBACK__;
  const rawHash = cb?.rawHash ?? location.hash ?? '';
  const rawSearch = cb?.rawSearch ?? location.search ?? '';
  const hasCallback = !!cb ||
    /access_token=|refresh_token=|error=|error_code=|type=(magiclink|signup|recovery|email)/i.test(rawHash) ||
    /[?&](code|token_hash|error)=/i.test(rawSearch);

  let target = cb?.target || '';
  if (!target) {
    const sp = new URLSearchParams(rawSearch);
    target = sp.get('auth_target') || '';
  }
  if (!target) {
    try { target = sessionStorage.getItem('faith_auth_target') || ''; } catch { target = ''; }
  }
  if (!target) {
    target = (rawHash.startsWith('#account') || location.hash.startsWith('#account')) ? 'account' : 'admin';
  }
  if (!['admin', 'account'].includes(target)) target = 'admin';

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

      const errCode = hashParams.get('error_code') || searchParams.get('error_code') || hashParams.get('error') || searchParams.get('error');
      const errDesc = hashParams.get('error_description') || searchParams.get('error_description') || '';

      if (errCode) {
        authCallbackError = {
          target,
          message: humanAuthError(errCode + ' ' + errDesc)
        };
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
      try { sessionStorage.removeItem('faith_auth_target'); } catch { /* ignore */ }
      try { history.replaceState(null, '', '/#' + target); } catch { location.hash = '#' + target; }
      if (typeof window.FAITH_NAVIGATE === 'function') window.FAITH_NAVIGATE(target);
      await refreshGlobalAuth();
    }
    return;
  }

  // No callback — hydrate any persisted existing session quietly
  try {
    const res = await client.auth.getSession();
    session = res.data?.session || null;
  } catch { session = null; }
}

/* ---------------- Sample client account + hair reminders (My Account) ---------------- */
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

function getSampleClientRows() {
  loadTestBookings();
  return [testBookings[1], testBookings[0]].filter(Boolean);
}

function renderClientHairReminder(rows) {
  const box = $('#client-hair-reminder');
  if (!box) return;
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

/* ---------------- Builder bar (Charlotte-style view switcher) ---------------- */
let lastPublicHash = '#home';
function currentDevView() {
  const h = location.hash || '#home';
  return h.startsWith('#admin') ? 'admin' : 'public';
}
function renderDevBar() {
  if (!PREVIEW || IN_DEVFRAME || $('#devbar')) return;
  const bar = document.createElement('div');
  bar.id = 'devbar';
  bar.className = 'devbar';
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', 'Builder view switcher');
  bar.innerHTML = `
    <span class="devbar-label"><b>Builder</b><span class="devbar-test">Test Mode</span></span>
    <div class="devbar-seg" role="group" aria-label="Switch view">
      <button type="button" data-dev-view="public"><span class="lg">Public / Client View</span><span class="sm">Public</span></button>
      <button type="button" data-dev-view="admin"><span class="lg">Studio Admin</span><span class="sm">Admin</span></button>
      <button type="button" data-dev-view="setup">Setup &amp; Decisions</button>
      <button type="button" data-dev-view="mobile" class="devbar-mobile-btn"><span class="lg">Mobile Preview (390px)</span><span class="sm">390px</span></button>
    </div>
    <button type="button" class="devbar-reset" id="devbar-reset-btn" title="Reset sample bookings and local test changes">Reset test data</button>
    <button type="button" class="devbar-hide" aria-label="Hide test mode UI" title="Hide builder bar and test mode UI">×</button>
  `;
  document.body.prepend(bar);
  new ResizeObserver(() => document.body.style.setProperty('--builder-height', bar.getBoundingClientRect().height + 'px')).observe(bar);
  const pill = document.createElement('button');
  pill.type = 'button';
  pill.id = 'devbar-pill';
  pill.className = 'devbar-pill';
  pill.textContent = 'Builder';
  pill.hidden = true;
  document.body.append(pill);

  const setCollapsed = c => {
    bar.hidden = c;
    pill.hidden = !c;
    document.body.classList.toggle('has-devbar', !c);
    document.body.classList.toggle('clean-preview', c);
    if (c) document.body.style.setProperty('--builder-height', '0px');
    else document.body.style.setProperty('--builder-height', Math.ceil(bar.getBoundingClientRect().height || 44) + 'px');
    try { localStorage.setItem('faith_devbar_collapsed', c ? '1' : ''); } catch { /* ignore */ }
    try { renderAdminOverview?.(); } catch { /* ignore */ }
  };
  let collapsed = /[?&]clean=1/.test(location.search);
  if (!collapsed) { try { collapsed = localStorage.getItem('faith_devbar_collapsed') === '1'; } catch { collapsed = false; } }
  setCollapsed(collapsed);
  bar.querySelector('.devbar-hide').onclick = () => setCollapsed(true);
  const rst = bar.querySelector('#devbar-reset-btn'); if (rst) rst.onclick = () => { const b = $('#reset-test-decisions'); if (b) b.click(); };
  pill.onclick = () => setCollapsed(false);

  bar.querySelectorAll('[data-dev-view]').forEach(b => {
    b.onclick = () => {
      const v = b.dataset.devView;
      if (v === 'public') location.hash = lastPublicHash || '#home';
      else if (v === 'admin' || v === 'setup') { adminWantsSignIn = false; location.hash = v === 'setup' ? '#admin?tab=setup' : '#admin?tab=home'; setAdminTab(v === 'setup' ? 'setup' : 'home'); }
      else openMobilePreview();
    };
  });
  syncDevBar();
  renderDecisionMode();
}
function syncDevBar() {
  const h = location.hash || '#home';
  if (!h.startsWith('#admin') && !/access_token=|error_code=/.test(h)) lastPublicHash = h;
  const v = currentDevView() === 'admin' && currentAdminTab === 'setup' ? 'setup' : currentDevView();
  $$('#devbar [data-dev-view]').forEach(b => b.classList.toggle('on', b.dataset.devView === v));
}

function openMobilePreview() {
  let ov = $('#devframe-overlay');
  const startHash = location.hash || '#home';
  if (!ov) {
    ov = document.createElement('div');
    ov.id = 'devframe-overlay';
    ov.className = 'devframe-overlay';
    ov.setAttribute('role', 'dialog');
    ov.setAttribute('aria-modal', 'true');
    ov.setAttribute('aria-label', 'Mobile preview at 390 pixels wide');
    ov.innerHTML = `
      <div class="devframe-top">
        <b>Mobile preview · 390 × 844</b>
        <div class="devbar-seg" role="group" aria-label="Preview view">
          <button type="button" data-frame-view="#home">Public</button>
          <button type="button" data-frame-view="#book">Booking</button>
          <button type="button" data-frame-view="#account">My Account</button>
          <button type="button" data-frame-view="#admin">Studio Admin</button>
        </div>
        <button type="button" class="devframe-close">Close</button>
      </div>
      <div class="devframe-stage"><div class="devframe-phone"><iframe title="Mobile preview of the site at 390px" width="390" height="844"></iframe></div></div>
    `;
    document.body.append(ov);
    const frame = ov.querySelector('iframe');
    ov.querySelectorAll('[data-frame-view]').forEach(b => {
      b.onclick = () => {
        ov.querySelectorAll('[data-frame-view]').forEach(x => x.classList.toggle('on', x === b));
        frame.src = `${location.pathname}?devframe=1${b.dataset.frameView}`;
      };
    });
    ov.querySelector('.devframe-close').onclick = () => { ov.hidden = true; document.body.classList.remove('devframe-open'); syncDevBar(); };
    ov.addEventListener('keydown', e => { if (e.key === 'Escape') ov.querySelector('.devframe-close').click(); });
    const fit = () => {
      const phone = ov.querySelector('.devframe-phone');
      const avail = window.innerHeight - 96;
      const s = Math.min(1, avail / 860, (window.innerWidth - 24) / 406);
      phone.style.transform = `scale(${s.toFixed(3)})`;
      phone.parentElement.style.height = `${Math.round(860 * s)}px`;
    };
    window.addEventListener('resize', fit);
    ov._fit = fit;
  }
  const frame = ov.querySelector('iframe');
  const base = startHash.startsWith('#admin') ? '#admin' : startHash.split('?')[0];
  frame.src = `${location.pathname}?devframe=1${base}`;
  ov.querySelectorAll('[data-frame-view]').forEach(x => x.classList.toggle('on', x.dataset.frameView === base));
  ov.hidden = false;
  document.body.classList.add('devframe-open');
  ov._fit();
  ov.querySelector('.devframe-close').focus();
  $$('#devbar [data-dev-view]').forEach(b => b.classList.toggle('on', b.dataset.devView === 'mobile'));
}

// Keep other open tabs (public + admin) in step with Test Mode logo/settings changes.
window.addEventListener('storage', e => {
  if (!PREVIEW || !isTestMode()) return;
  if ([TEST_SETTINGS_KEY, TEST_IMAGES_KEY, 'faith_logo_preview'].includes(e.key)) {
    loadPublic().then(() => { if (location.hash.startsWith('#admin')) refreshAdminView(); });
  }
});

/* ---------------- Route Listener ---------------- */
async function syncRouteState() {
  const hash = location.hash || '#home';
  syncDevBar();
  if (hash.startsWith('#book')) {
    renderBookingScreen();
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
    if (adminSampleMode || isAdminVerified) fitLogosIn($('#admin-logo-picker') || document.body);
  }
}

async function loadAdminProfiles() {
  if (!sb || !session || !isAdminVerified || isTestMode()) return;
  try { clientProfilesAdmin = await allAdminRecords('client_profiles'); }
  catch { clientProfilesAdmin = []; overviewLoadState += ' · Client profiles unavailable; showing booking contacts.'; }
  renderAdminHome();
}

dashboard = mountStudioDashboard({ preview: PREVIEW, setTab: setAdminTab,
  hours: getHoursWindow,
  approve: async row => { const ok = await setDepositStatus(row, true); renderAdminHome(); return ok; },
  proof: openProofScreenshot, hair: openHairPhotos,
  thumbnail: async (row, kind, path) => {
    if (row.sample) return kind === 'proof' ? sampleProofUrl(row) : sampleHairUrl(path);
    if (!sb || !session || !isAdminVerified || isTestMode()) return '';
    const { data } = await sb.storage.from(kind === 'proof' ? 'deposit-proofs' : 'hair-photos').createSignedUrl(path, 300);
    return data?.signedUrl || '';
  },
  servicePrice: name => {
    const key = serviceKeyFromName(name);
    if (key === 'reattach' || key === 'fullhead' || key === 'treatment') return null;
    const base = Number(String(SERVICES[key === 'mobile' ? 'retwist' : key]?.price || '').match(/\d+(?:\.\d+)?/)?.[0]) || 0;
    return base + (name.includes('Wash (+$15') ? 15 : 0) + (key === 'mobile' ? (/over 30/i.test(name) ? 35 : 20) : 0);
  }
});
$$('.admin-tab').forEach(btn => {
  btn.onclick = () => setAdminTab(btn.dataset.adminTab);
});
renderDevBar();
wireBookingInteractions();
wireHairStep();
wireReviewSubmission();
wireLookbookModal();
wireClientAccount();
wirePhotoEditor();
wirePhotoEditOnPage();
await processAuthCallbackOnBoot();
await loadPublic();
await refreshGlobalAuth();
await syncRouteState();
document.documentElement.dataset.faithReady = 'true';
window.addEventListener('hashchange', syncRouteState);
