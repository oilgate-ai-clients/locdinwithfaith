import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = path.resolve(import.meta.dirname, '..');

function read(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function extractFunction(src, signature) {
  const start = src.indexOf(signature);
  assert.ok(start >= 0, `Could not find "${signature}"`);
  const braceStart = src.indexOf('{', start);
  let depth = 0;
  for (let i = braceStart; i < src.length; i++) {
    const ch = src[i];
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  throw new Error(`Unclosed block for "${signature}"`);
}

function extractServicePrice(studioJs) {
  const marker = 'servicePrice: name => {';
  const start = studioJs.indexOf(marker);
  assert.ok(start >= 0, 'Could not find servicePrice in assets/studio.js');
  const braceStart = studioJs.indexOf('{', start);
  let depth = 0;
  for (let i = braceStart; i < studioJs.length; i++) {
    if (studioJs[i] === '{') depth += 1;
    else if (studioJs[i] === '}') {
      depth -= 1;
      if (depth === 0) return `function servicePrice(name) ${studioJs.slice(braceStart, i + 1)}`;
    }
  }
  throw new Error('Unclosed servicePrice block');
}

function loadStudioPricingHelpers() {
  const studioJs = read('assets/studio.js');
  const formatRangeSrc = extractFunction(studioJs, 'function formatPriceRange(min, max)');
  const bookingQuoteSrc = extractFunction(studioJs, 'function bookingQuote()');
  const serviceKeySrc = extractFunction(studioJs, 'function serviceKeyFromName(name)');
  const servicePriceSrc = extractServicePrice(studioJs);

  let state = {
    selectedService: 'retwist',
    mobileVisit: false,
    mobileFee: 20,
    addons: [],
    locTierIndex: 0,
    treatmentValue: 'Hot oil treatment (15 min · $30)',
    deposits: { retwist: 20, all3: 20, reattach: 50, fullhead: 50, treatment: 20, mobile: 20 },
  };

  const SERVICES = {
    retwist: { key: 'retwist', name: 'Retwist + Style', price: '$70', defaultDeposit: 20 },
    all3: { key: 'all3', name: 'All 3 (Best Value)', price: '$85', defaultDeposit: 20 },
    reattach: { key: 'reattach', name: 'Loc Reattachments', price: 'From $10/loc', defaultDeposit: 50 },
    fullhead: { key: 'fullhead', name: 'Full-Head Reattachment', price: 'From $250', defaultDeposit: 50 },
    treatment: { key: 'treatment', name: 'Treatments', price: '$30+', defaultDeposit: 20 },
    mobile: { key: 'mobile', name: 'Mobile Visit', price: '+$20 / +$35', defaultDeposit: 20 },
  };

  const context = {
    SERVICES,
    formatMoney: (n) => `$${n}`,
    getServiceOverride: () => null,
    durationMinutes: (_d, fallback) => fallback,
    getDepositAmount: (k) => state.deposits[k] ?? 20,
    get selectedService() { return state.selectedService; },
    get mobileVisit() { return state.mobileVisit; },
    get mobileFee() { return state.mobileFee; },
    $: (sel) => {
      if (sel === '#fp-loc-tier') return { selectedIndex: state.locTierIndex };
      if (sel === '#fp-treatment-type') return { value: state.treatmentValue };
      return null;
    },
    document: {
      querySelectorAll: (sel) => {
        if (sel === '#booking-service-options input[name="fp_addon"]:checked') return state.addons;
        return [];
      },
    },
  };

  vm.runInNewContext(
    `${formatRangeSrc}\n${bookingQuoteSrc}\n${serviceKeySrc}\n${servicePriceSrc}\nthis.__exports = { formatPriceRange, bookingQuote, serviceKeyFromName, servicePrice };`,
    context,
    { filename: 'studio-pricing-harness.js' }
  );

  return {
    ...context.__exports,
    setState(patch) {
      state = { ...state, ...patch };
    },
  };
}

function loadDashboardRevenueHelpers() {
  const dashJs = read('assets/studio-dashboard.js');
  const rowRevenueSrc = extractFunction(dashJs, 'function rowRevenue(r, priceFn)');
  const buildTrendSvgSrc = extractFunction(dashJs, 'function buildTrendSvg(rows, priceFn, now = Date.now())');
  const context = {
    money: (n) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(n),
  };
  vm.runInNewContext(
    `${rowRevenueSrc}\n${buildTrendSvgSrc}\nthis.__exports = { rowRevenue, buildTrendSvg };`,
    context,
    { filename: 'dashboard-revenue-harness.js' }
  );
  return context.__exports;
}

test('small reattachment quotes show Expo ranges and flag depositCoversEstimate without $0 balance', () => {
  const { bookingQuote, formatPriceRange, setState } = loadStudioPricingHelpers();

  // 1-5 locs: $10-$50, deposit $50 >= serviceMin $10
  setState({ selectedService: 'reattach', locTierIndex: 0, addons: [], mobileVisit: false });
  const q1 = bookingQuote();
  assert.equal(q1.base, 10);
  assert.equal(q1.baseMax, 50);
  assert.equal(q1.total, 10);
  assert.equal(q1.totalMax, 50);
  assert.equal(q1.serviceMin, 10);
  assert.equal(q1.deposit, 50);
  assert.equal(q1.depositCoversEstimate, true);
  assert.equal(formatPriceRange(q1.total, q1.totalMax), '$10–$50');

  // 6-10 locs: $48-$80, deposit $50 >= serviceMin $48
  setState({ selectedService: 'reattach', locTierIndex: 1, addons: [], mobileVisit: false });
  const q2 = bookingQuote();
  assert.equal(q2.base, 48);
  assert.equal(q2.baseMax, 80);
  assert.equal(q2.total, 48);
  assert.equal(q2.totalMax, 80);
  assert.equal(q2.depositCoversEstimate, true);
  assert.equal(formatPriceRange(q2.total, q2.totalMax), '$48–$80');

  // Mobile travel fee does not lower depositCoversEstimate bar (matching checkout-guard.ts)
  setState({ selectedService: 'reattach', locTierIndex: 1, addons: [], mobileVisit: true, mobileFee: 35 });
  const q2Mobile = bookingQuote();
  assert.equal(q2Mobile.serviceMin, 48);
  assert.equal(q2Mobile.total, 83);
  assert.equal(q2Mobile.totalMax, 115);
  assert.equal(q2Mobile.depositCoversEstimate, true);

  // 6-10 locs + Wash (+$15): serviceMin $63 > deposit $50 -> deposit is valid
  setState({
    selectedService: 'reattach',
    locTierIndex: 1,
    addons: [{ value: 'Wash (+$15)', dataset: { price: '15', minutes: '0' } }],
    mobileVisit: false,
  });
  const q2Wash = bookingQuote();
  assert.equal(q2Wash.serviceMin, 63);
  assert.equal(q2Wash.total, 63);
  assert.equal(q2Wash.totalMax, 95);
  assert.equal(q2Wash.duration, 240);
  assert.equal(q2Wash.depositCoversEstimate, false);

  // 11-20 locs: From $100, deposit $50 < $100
  setState({ selectedService: 'reattach', locTierIndex: 2, addons: [], mobileVisit: false });
  const q3 = bookingQuote();
  assert.equal(q3.total, 100);
  assert.equal(q3.totalMax, undefined);
  assert.equal(q3.depositCoversEstimate, false);
  assert.equal(formatPriceRange(q3.total, q3.totalMax), 'From $100');

  // 21+ locs: From $150, deposit $50 < $150
  setState({ selectedService: 'reattach', locTierIndex: 3, addons: [], mobileVisit: false });
  const q4 = bookingQuote();
  assert.equal(q4.total, 150);
  assert.equal(q4.totalMax, undefined);
  assert.equal(q4.depositCoversEstimate, false);
  assert.equal(formatPriceRange(q4.total, q4.totalMax), 'From $150');
});

test('add-on durations match Expo catalog (0 min for reattach Wash/Style, +15 min for Attachment, +120 min for Prep)', () => {
  const { bookingQuote, setState } = loadStudioPricingHelpers();

  setState({
    selectedService: 'retwist',
    addons: [{ value: 'Attachment (+$10, +15 min)', dataset: { price: '10', minutes: '15' } }],
    mobileVisit: false,
  });
  assert.equal(bookingQuote().duration, 135);
  assert.equal(bookingQuote().total, 80);

  setState({
    selectedService: 'reattach',
    locTierIndex: 2,
    addons: [
      { value: 'Wash + Style (+$35)', dataset: { price: '35', minutes: '0' } },
      { value: 'Preparation (+$100, +2 hr)', dataset: { price: '100', minutes: '120' } },
    ],
    mobileVisit: false,
  });
  const q = bookingQuote();
  assert.equal(q.duration, 360);
  assert.equal(q.total, 235);
});

test('studio.js removes duplicate Full-Head option, enforces Wash/Style mutual exclusion, and guards persisted deposit_amount', () => {
  const studioJs = read('assets/studio.js');

  assert.doesNotMatch(
    studioJs,
    /<option[^>]*Full-Head Reattachment/i,
    'Duplicate Full-Head Reattachment option must be removed from #fp-loc-tier'
  );
  assert.match(studioJs, /data-addon-key="washstyle"/);
  assert.match(studioJs, /if \(key === 'washstyle'\)/);
  assert.match(studioJs, /else if \(key === 'wash' \|\| key === 'style'\)/);
  assert.match(studioJs, /const persistedDeposit = quote\.depositCoversEstimate \? 0 : sel\.depositAmount;/);
  assert.match(studioJs, /if \(info\.depositCoversEstimate\)/);
  assert.match(studioJs, /Deposit \(Faith confirms price first\)/);
});

test('index.html and studio.js marketing copy align on Attachment +15 min and 30 minutes or more travel fee', () => {
  const indexHtml = read('index.html');
  const studioJs = read('assets/studio.js');

  assert.match(indexHtml, /<b>Attachment<\/b>\s*<span>· \+15 min<\/span>/);
  assert.doesNotMatch(indexHtml, /<b>Attachment<\/b>\s*<span>· no extra time<\/span>/);
  assert.match(indexHtml, /\+\$20 under 30 minutes away · \+\$35 for 30 minutes or more/);
  assert.doesNotMatch(indexHtml, /\+\$35 over 30 minutes away/);
  assert.match(studioJs, /Attachment \(\+\$10, \+15 min\)/);
  assert.match(studioJs, /\+\$35 for 30 min or more/);
});

test('serviceKeyFromName and servicePrice accurately price Mobile Visit, All 3, treatments, and all add-ons', () => {
  const { serviceKeyFromName, servicePrice } = loadStudioPricingHelpers();

  assert.equal(serviceKeyFromName('Mobile Visit · All 3 (Best Value) · Travel (+$35)'), 'all3');
  assert.equal(serviceKeyFromName('Mobile Visit · Retwist + Style · Travel (+$20)'), 'retwist');
  assert.equal(serviceKeyFromName('Mobile Visit · Loc Reattachments · 1–5 Locs ($10/loc) · Travel (+$35)'), 'reattach');
  assert.equal(serviceKeyFromName('Mobile Visit · Full-Head Reattachment · Travel (+$35)'), 'fullhead');
  assert.equal(serviceKeyFromName('Mobile Visit'), 'mobile');

  assert.equal(servicePrice('Mobile Visit · All 3 (Best Value) · Travel (+$35)'), 120);
  assert.equal(servicePrice('Mobile Visit · All 3 (Best Value) · Travel (+$20)'), 105);
  assert.equal(servicePrice('Retwist + Style + Wash (+$15, +15 min), Detox (+$20, +30 min), Attachment (+$10, +15 min)'), 115);
  assert.equal(servicePrice('Retwist + Style + Attachment (+$10)'), 80);
  assert.equal(servicePrice('Retwist + Style with Wash, Detox'), 105);
  assert.equal(servicePrice('Treatment · Hot oil treatment (15 min · $30)'), 30);
  assert.equal(servicePrice('Mobile Visit · Treatment · Deep conditioning (45 min · $70) · Travel (+$35)'), 105);
  assert.equal(servicePrice('Mobile Visit (over 30 min)'), 105);
  assert.equal(servicePrice('Loc Reattachments · 1–5 Locs ($10/loc)'), null);
  assert.equal(servicePrice('Full-Head Reattachment'), null);
});

test('Admin dashboard revenue prefers estimated_total and excludes unpaid pending_deposit rows', () => {
  const { servicePrice } = loadStudioPricingHelpers();
  const { rowRevenue, buildTrendSvg } = loadDashboardRevenueHelpers();

  assert.equal(rowRevenue({ estimated_total: 185, service_name: 'Loc Reattachments · 11–20 Locs', deposit_amount: 50 }, servicePrice), 185);
  assert.equal(rowRevenue({ estimated_total: null, service_name: 'Mobile Visit · All 3 (Best Value) · Travel (+$35)', deposit_amount: 20 }, servicePrice), 120);
  assert.equal(rowRevenue({ estimated_total: 0, service_name: 'Blocked time', deposit_amount: 0 }, servicePrice), 0);

  const now = Date.parse('2026-12-28T12:00:00Z');
  const rows = [
    { status: 'confirmed', appointment_time: '2026-12-29T18:00:00Z', estimated_total: 120, service_name: 'Mobile Visit · All 3 (Best Value) · Travel (+$35)', deposit_amount: 20 },
    { status: 'pending_deposit', appointment_time: '2026-12-29T20:00:00Z', estimated_total: 500, service_name: 'Full-Head Reattachment', deposit_amount: 50 },
    { status: 'cancelled', appointment_time: '2026-12-29T22:00:00Z', estimated_total: 300, service_name: 'All 3 (Best Value)', deposit_amount: 20 },
  ];
  const svg = buildTrendSvg(rows, servicePrice, now);
  assert.match(svg, /This wk\+: \$120 est\. revenue \(1 bookings, \$20 deposits\)/);
});

test('timestamped RLS migration exposes booking_settings_json and paired rollback restores prior 42-key policy', () => {
  const migPath = 'supabase/migrations/20261228180500_expose_booking_settings_public_read.sql';
  const undoPath = 'supabase/rollbacks/20261228180501_undo_expose_booking_settings_public_read.sql';
  assert.ok(fs.existsSync(path.join(ROOT, migPath)), `Missing ${migPath}`);
  assert.ok(fs.existsSync(path.join(ROOT, undoPath)), `Missing ${undoPath}`);

  const migSql = read(migPath).replace(/--.*$/gm, '');
  const undoSql = read(undoPath).replace(/--.*$/gm, '');

  const extractKeys = (sql) => {
    const m = sql.match(/key\s+IN\s*\(([\s\S]*?)\)/i);
    assert.ok(m, 'Expected key IN (...) list');
    return [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
  };

  const migKeys = extractKeys(migSql);
  const undoKeys = extractKeys(undoSql);

  assert.equal(migKeys.includes('booking_settings_json'), true, 'Migration must include booking_settings_json');
  assert.equal(undoKeys.includes('booking_settings_json'), false, 'Rollback must exclude booking_settings_json');
  assert.equal(migKeys.length, undoKeys.length + 1, 'Migration must add strictly one key (booking_settings_json)');
  assert.deepEqual(
    migKeys.filter((k) => k !== 'booking_settings_json').sort(),
    [...undoKeys].sort(),
    'All other public keys must remain identical between migration and rollback'
  );

  for (const privateKey of ['app_decisions_json', 'stripe_publishable_key', 'stripe_payment_intent_endpoint', 'paypal_client_id', 'notifications_json']) {
    assert.equal(migKeys.includes(privateKey), false, `Migration must not expose ${privateKey}`);
  }
  assert.match(migSql, /OR public\.is_studio_admin\(\)/);
  assert.match(undoSql, /OR public\.is_studio_admin\(\)/);

  // Ensure no rollback/undo scripts exist under supabase/migrations/
  for (const file of fs.readdirSync(path.join(ROOT, 'supabase/migrations'))) {
    assert.doesNotMatch(file, /undo|rollback/i);
  }
});
