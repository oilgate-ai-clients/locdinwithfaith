import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = path.resolve(import.meta.dirname, '..');
const MIGRATIONS_DIR = path.join(ROOT, 'supabase/migrations');
const ROLLBACKS_DIR = path.join(ROOT, 'supabase/rollbacks');

const MIGRATION_FILE = '20261229190000_align_bookings_insert_rls.sql';
const ROLLBACK_FILE = '20261229190001_undo_align_bookings_insert_rls.sql';
const PRIOR_MIGRATION_FILE = '20261228180000_harden_bookings_insert.sql';

function read(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function stripSqlComments(sql) {
  return sql.replace(/--.*$/gm, '');
}

function extractClientInsertPolicyCheck(sql) {
  const clean = stripSqlComments(sql);
  const match = clean.match(
    /create\s+policy\s+"clients insert pending bookings"\s+on\s+public\.bookings[\s\S]*?for\s+insert\s+to\s+anon,\s*authenticated[\s\S]*?with\s+check\s*\(([\s\S]*?)\)\s*;/i
  );
  assert.ok(match, 'Expected "clients insert pending bookings" insert policy with check (...)');
  return match[1];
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

function loadLegacyBookingHelpers() {
  const studioJs = read('assets/studio.js');
  const bookingQuoteSrc = extractFunction(studioJs, 'function bookingQuote()');
  const buildSelectionSrc = extractFunction(studioJs, 'function buildBookingSelectionDetails()');

  const locTierOptions = [
    '1–5 Locs ($10/loc)',
    '6–10 Locs ($8/loc)',
    '11–20 Locs (Starting at $100)',
    '21+ Locs (Starting at $150)',
  ];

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
    getServiceOverride: () => null,
    durationMinutes: (_d, fallback) => fallback,
    getDepositAmount: (k) => state.deposits[k] ?? 20,
    get selectedService() { return state.selectedService; },
    get mobileVisit() { return state.mobileVisit; },
    get mobileFee() { return state.mobileFee; },
    $: (sel) => {
      if (sel === '#fp-loc-tier') {
        return { selectedIndex: state.locTierIndex, value: locTierOptions[state.locTierIndex] };
      }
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
    `${bookingQuoteSrc}\n${buildSelectionSrc}\nthis.__exports = { bookingQuote, buildBookingSelectionDetails };`,
    context,
    { filename: 'studio-rls-parity-harness.js' }
  );

  return {
    ...context.__exports,
    setState(patch) {
      state = { ...state, ...patch };
    },
  };
}

function findLatestClientInsertPolicyMigration() {
  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  let latest = null;
  for (const file of files) {
    const sql = read(path.join('supabase/migrations', file));
    if (/create\s+policy\s+"clients insert pending bookings"\s+on\s+public\.bookings/i.test(sql)) {
      latest = { file, sql };
    }
  }
  assert.ok(latest, 'Expected at least one migration defining "clients insert pending bookings"');
  return latest;
}

test('latest bookings insert RLS migration matches 15-720 minute duration cap in availability.ts and table schema', () => {
  const availabilityTs = read('expo/lib/availability.ts');
  const minMatch = availabilityTs.match(/export\s+const\s+MIN_DURATION_MINUTES\s*=\s*(\d+)/);
  const maxMatch = availabilityTs.match(/export\s+const\s+MAX_DURATION_MINUTES\s*=\s*(\d+)/);
  assert.ok(minMatch && maxMatch, 'Expected MIN_DURATION_MINUTES and MAX_DURATION_MINUTES in expo/lib/availability.ts');
  const minDuration = Number(minMatch[1]);
  const maxDuration = Number(maxMatch[1]);
  assert.equal(minDuration, 15);
  assert.equal(maxDuration, 720);

  const schemaSql = read('supabase/round7-booking-calendar.sql');
  assert.match(
    schemaSql,
    new RegExp(`check\\s*\\(\\s*duration_minutes\\s+between\\s+${minDuration}\\s+and\\s+${maxDuration}\\s*\\)`, 'i')
  );

  const latest = findLatestClientInsertPolicyMigration();
  assert.match(latest.file, /^\d{14}_/, 'Migration filename must start with a 14-digit timestamp');
  const policyCheck = extractClientInsertPolicyCheck(latest.sql);

  const durationMatch = policyCheck.match(/duration_minutes\s+between\s+(\d+)\s+and\s+(\d+)/i);
  assert.ok(durationMatch, 'Policy must bound duration_minutes with BETWEEN');
  assert.equal(Number(durationMatch[1]), minDuration, 'Policy minimum duration must match MIN_DURATION_MINUTES');
  assert.equal(Number(durationMatch[2]), maxDuration, 'Policy maximum duration must match MAX_DURATION_MINUTES');
});

test('latest bookings insert RLS migration allows scoped $0 deposit for quote-first small reattachments and blocks fixed-price $0 inserts', () => {
  const studioJs = read('assets/studio.js');
  assert.match(studioJs, /const persistedDeposit = quote\.depositCoversEstimate \? 0 : sel\.depositAmount;/);

  const latest = findLatestClientInsertPolicyMigration();
  const policyCheck = extractClientInsertPolicyCheck(latest.sql);

  // Standard deposit branch: > 0 and <= 5000
  assert.match(
    policyCheck,
    /deposit_amount\s*>\s*0\s+and\s+deposit_amount\s*<=\s*5000/i,
    'Standard deposit branch must require deposit_amount > 0 and deposit_amount <= 5000'
  );

  // Scoped zero-deposit branch: deposit_amount = 0 + regex on service_name + bounded estimated_total
  const regexMatch = policyCheck.match(/service_name\s*~\*\s*'([^']+)'/i);
  assert.ok(regexMatch, 'Zero-deposit branch must restrict service_name using PostgreSQL ~* regex');
  const sqlPattern = regexMatch[1];
  assert.doesNotMatch(
    sqlPattern,
    /\\b/,
    'PostgreSQL POSIX regex must not use \\b (which matches backspace in PostgreSQL ARE)'
  );
  const serviceNameRe = new RegExp(sqlPattern, 'i');

  const totalRangeMatch = policyCheck.match(
    /deposit_amount\s*=\s*0[\s\S]*?estimated_total\s+is\s+not\s+null[\s\S]*?estimated_total\s+between\s+(\d+)\s+and\s+(\d+)/i
  );
  assert.ok(totalRangeMatch, 'Zero-deposit branch must require non-null bounded estimated_total');
  const minEst = Number(totalRangeMatch[1]);
  const maxEst = Number(totalRangeMatch[2]);

  const allowsZeroDeposit = (serviceName, estimatedTotal) =>
    serviceNameRe.test(serviceName) &&
    estimatedTotal !== null &&
    estimatedTotal !== undefined &&
    estimatedTotal >= minEst &&
    estimatedTotal <= maxEst;

  const { bookingQuote, buildBookingSelectionDetails, setState } = loadLegacyBookingHelpers();

  // Every legacy web quote where depositCoversEstimate === true must pass the zero-deposit RLS predicate
  const quoteFirstCases = [
    { selectedService: 'reattach', locTierIndex: 0, addons: [], mobileVisit: false },
    { selectedService: 'reattach', locTierIndex: 0, addons: [], mobileVisit: true, mobileFee: 20 },
    { selectedService: 'reattach', locTierIndex: 0, addons: [], mobileVisit: true, mobileFee: 35 },
    {
      selectedService: 'reattach',
      locTierIndex: 0,
      addons: [{ value: 'Wash (+$15)', dataset: { price: '15', minutes: '0' } }],
      mobileVisit: false,
    },
    {
      selectedService: 'reattach',
      locTierIndex: 0,
      addons: [{ value: 'Style (+$25)', dataset: { price: '25', minutes: '0' } }],
      mobileVisit: true,
      mobileFee: 35,
    },
    {
      selectedService: 'reattach',
      locTierIndex: 0,
      addons: [{ value: 'Wash + Style (+$35)', dataset: { price: '35', minutes: '0' } }],
      mobileVisit: true,
      mobileFee: 35,
    },
    { selectedService: 'reattach', locTierIndex: 1, addons: [], mobileVisit: false },
    { selectedService: 'reattach', locTierIndex: 1, addons: [], mobileVisit: true, mobileFee: 20 },
    { selectedService: 'reattach', locTierIndex: 1, addons: [], mobileVisit: true, mobileFee: 35 },
  ];

  for (const scenario of quoteFirstCases) {
    setState(scenario);
    const quote = bookingQuote();
    const sel = buildBookingSelectionDetails();
    assert.equal(quote.depositCoversEstimate, true, `Expected depositCoversEstimate=true for ${sel.serviceDisplay}`);
    assert.equal(
      allowsZeroDeposit(sel.serviceDisplay, quote.total),
      true,
      `Expected RLS zero-deposit predicate to ALLOW "${sel.serviceDisplay}" with estimated_total=${quote.total}`
    );
  }

  // Expo-formatted small reattachment labels must also match if ever sent with $0 deposit
  assert.equal(allowsZeroDeposit('Loc Reattachments · 1–5 locs', 10), true);
  assert.equal(allowsZeroDeposit('Loc Reattachments · 6–10 locs', 48), true);

  // Fixed-price services, large reattachment tiers, high-total add-ons, and forged prefixes must be REJECTED at $0
  const rejectedZeroDepositCases = [
    ['Retwist + Style', 70],
    ['All 3 (Best Value)', 85],
    ['Treatment · Hot oil treatment (15 min · $30)', 30],
    ['Full-Head Reattachment', 250],
    ['Loc Reattachments · 11–20 Locs (Starting at $100)', 100],
    ['Loc Reattachments · 21+ Locs (Starting at $150)', 150],
    ['Loc Reattachments · 1–5 Locs ($10/loc) + Preparation (+$100, +2 hr)', 110],
    ['Loc Reattachments · 6–10 Locs ($8/loc) + Preparation (+$100, +2 hr)', 148],
    ['Loc Reattachments · 1–5 Locs ($10/loc)', 0],
    ['Loc Reattachments · 1–5 Locs ($10/loc)', null],
    ['Retwist + Style · Loc Reattachments · 1–5 Locs ($10/loc)', 70],
  ];

  for (const [serviceName, estimatedTotal] of rejectedZeroDepositCases) {
    assert.equal(
      allowsZeroDeposit(serviceName, estimatedTotal),
      false,
      `Expected RLS zero-deposit predicate to REJECT "${serviceName}" with estimated_total=${estimatedTotal}`
    );
  }
});

test('migration preserves anti-forgery predicates and admin insert policy, and paired rollback restores prior policy', () => {
  const migPath = path.join(MIGRATIONS_DIR, MIGRATION_FILE);
  const rbPath = path.join(ROLLBACKS_DIR, ROLLBACK_FILE);
  assert.ok(fs.existsSync(migPath), `Missing migration ${MIGRATION_FILE}`);
  assert.ok(fs.existsSync(rbPath), `Missing rollback ${ROLLBACK_FILE}`);
  assert.match(MIGRATION_FILE, /^\d{14}_/, 'Migration must use a 14-digit timestamp prefix');
  assert.match(ROLLBACK_FILE, /^\d{14}_undo_/, 'Rollback must use a 14-digit timestamp prefix with _undo_');

  // Ensure no rollback/undo scripts exist under supabase/migrations/
  for (const file of fs.readdirSync(MIGRATIONS_DIR)) {
    assert.doesNotMatch(file, /undo|rollback/i, `Undo/rollback file ${file} must not live in supabase/migrations/`);
  }

  const migSql = read(path.join('supabase/migrations', MIGRATION_FILE));
  const rbSql = read(path.join('supabase/rollbacks', ROLLBACK_FILE));
  const priorSql = read(path.join('supabase/migrations', PRIOR_MIGRATION_FILE));

  const migCheck = extractClientInsertPolicyCheck(migSql);
  const rbCheck = extractClientInsertPolicyCheck(rbSql);
  const priorCheck = extractClientInsertPolicyCheck(priorSql);

  const requiredAntiForgeryPredicates = [
    /status\s*=\s*'pending_deposit'/i,
    /confirmed_by\s+is\s+null/i,
    /confirmed_at\s+is\s+null/i,
    /received_notification_sent_at\s+is\s+null/i,
    /proof_path\s+is\s+null/i,
    /proof_uploaded_at\s+is\s+null/i,
    /coalesce\(\s*array_length\(\s*hair_photo_paths\s*,\s*1\s*\)\s*,\s*0\s*\)\s*=\s*0/i,
    /hair_photo_received_at\s+is\s+null/i,
    /hair_photo_reminded_at\s+is\s+null/i,
    /coalesce\(\s*client_change_request\s*,\s*''\s*\)\s*=\s*''/i,
    /client_change_requested_at\s+is\s+null/i,
    /appointment_time\s+is\s+not\s+null/i,
    /estimated_total\s+is\s+null\s+or\s+\(\s*estimated_total\s*>=\s*0\s+and\s+estimated_total\s*<=\s*5000\s*\)/i,
    /\(\s*user_id\s+is\s+not\s+null\s+and\s+user_id\s*=\s*auth\.uid\(\)\s*\)/i,
    /\(\s*user_id\s+is\s+null\s+and\s+booking_access_token_hash\s+is\s+not\s+null\s*\)/i,
  ];

  for (const predicate of requiredAntiForgeryPredicates) {
    assert.match(migCheck, predicate, `Migration must preserve predicate ${predicate}`);
    assert.match(rbCheck, predicate, `Rollback must preserve predicate ${predicate}`);
  }

  // Admin insert policy must remain defined in prior migration and not be dropped by the new migration or rollback
  assert.match(priorSql, /create\s+policy\s+"admin insert bookings"\s+on\s+public\.bookings/i);
  assert.doesNotMatch(stripSqlComments(migSql), /drop\s+policy[\s\S]*?"admin insert bookings"/i);
  assert.doesNotMatch(stripSqlComments(rbSql), /drop\s+policy[\s\S]*?"admin insert bookings"/i);

  // Rollback policy check must match the prior hardened policy verbatim (ignoring whitespace)
  const normalizeWs = (s) => s.replace(/\s+/g, ' ').trim();
  assert.equal(
    normalizeWs(rbCheck),
    normalizeWs(priorCheck),
    'Rollback "clients insert pending bookings" policy must restore 20261228180000_harden_bookings_insert.sql exactly'
  );
});
