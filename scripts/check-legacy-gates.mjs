import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = path.resolve(import.meta.dirname, '..');

const MIGRATION_PATH = path.join(
  ROOT,
  'supabase/migrations/20261227190600_harden_site_settings_rls.sql'
);
const ROLLBACK_PATH = path.join(
  ROOT,
  'supabase/rollbacks/20261227190601_undo_harden_site_settings_rls.sql'
);
const VERIFY_SQL_PATH = path.join(ROOT, 'scripts/check-rls-and-constraints.sql');

const REQUIRED_PUBLIC_SITE_SETTINGS_KEYS = [
  // Expo app & shared public catalog/branding settings
  'services_json',
  'studio_hours_json',
  'app_booking_rules_json',
  'app_business_json',
  'app_location_schedule_json',
  'app_payment_methods_json',
  'app_portfolio_json',
  'app_review_meta_json',
  'app_visibility_json',
  'active_logo',
  'brand_logo_key',
  'deposit_retwist',
  'deposit_all3',
  'deposit_reattach',
  'deposit_mobile',
  // Stripe deposit links & public payment settings
  'stripe_deposit_20_url',
  'stripe_deposit_50_url',
  'stripe_publishable_key',
  'stripe_payment_intent_endpoint',
  'paypal_client_id',
  'universal_payments_wallets_json',
  'pay_cashapp',
  'pay_venmo',
  'pay_zelle',
  'pay_applepay',
  'pay_other',
  // Public web site booking, media, and schema readiness settings
  'booking_settings_json',
  'cal_com_url',
  'cal_slug_retwist',
  'cal_slug_all3',
  'cal_slug_reattach',
  'cal_slug_mobile',
  'hair_photo_policy',
  'brand_icon_urls',
  'reel_url_1',
  'reel_url_2',
  'reel_url_3',
  'reel_url_4',
  'personal_url_1',
  'personal_url_2',
  'personal_url_3',
  'personal_url_4',
  'sms_notifications_live',
  'round3_schema_ready',
  'real_site_schema_ready',
  'round5_repair_schema_ready',
  'round6_ux_schema_ready'
];

const PRIVATE_ADMIN_ONLY_KEYS = [
  'app_decisions_json',
  'app_booking_outcomes_json',
  'app_stylist_notes_json',
  'app_templates_json',
  'app_comm_voice_json',
  'app_admin_notifications_json',
  'app_client_prefs_json',
  'notifications_json'
];

function loadAuthModule(hostname) {
  const code = fs.readFileSync(path.join(ROOT, 'admin/decisions/js/auth.js'), 'utf8');
  const store = new Map();
  const localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
    removeItem: (k) => { store.delete(k); },
    clear: () => { store.clear(); }
  };
  const windowObj = {
    location: { hostname }
  };
  const sandbox = {
    window: windowObj,
    localStorage,
    Response,
    fetch: async () => new Response('', { status: 200 })
  };
  vm.runInNewContext(code, sandbox, { filename: 'admin/decisions/js/auth.js' });
  return { auth: windowObj.MT_AUTH, store };
}

async function testDecisionsAuthFailClosed() {
  // 1. Production / non-localhost must fail closed and reject writes
  const prod = loadAuthModule('studio.example.com');
  assert.equal(prod.auth.configured(), false, 'configured() must be false outside localhost');
  assert.equal(prod.auth.hasSession(), false, 'hasSession() must be false outside localhost');
  assert.equal(prod.auth.token(), null, 'token() must be null outside localhost');
  assert.equal(await prod.auth.getToken(), null, 'getToken() must be null outside localhost');
  assert.equal(prod.auth.getProfile(), null, 'getProfile() must be null outside localhost');
  assert.deepEqual(
    { ...(await prod.auth.checkAccess()) },
    { state: 'denied', profile: null },
    'checkAccess() must return denied outside localhost'
  );
  assert.equal(prod.auth.startSignIn().ok, false, 'startSignIn() must not succeed');
  assert.equal((await prod.auth.handleRedirect()).ok, false, 'handleRedirect() must not succeed');

  const putRes = await prod.auth.api('/decisions', {
    method: 'PUT',
    body: JSON.stringify({ note: 'blocked write' })
  });
  assert.equal(putRes.ok, false, 'PUT /decisions must be rejected outside localhost');
  assert.equal(putRes.status, 403, 'PUT /decisions must return 403 outside localhost');
  assert.equal(prod.store.size, 0, 'PUT /decisions outside localhost must not write to localStorage');

  const postRes = await prod.auth.api('/content/copy.json', {
    method: 'POST',
    body: '{}'
  });
  assert.equal(postRes.status, 403, 'POST requests must return 403 outside localhost');

  const getDecisionsRes = await prod.auth.api('/decisions');
  assert.equal(getDecisionsRes.status, 403, 'GET /decisions must return 403 outside localhost');

  const fallbackRes = await prod.auth.api('/me');
  assert.equal(fallbackRes.status, 403, 'Unknown API routes must return 403 outside localhost');

  // 2. Localhost still fails closed for session/access by default, while permitting local preview writes
  const local = loadAuthModule('localhost');
  assert.equal(local.auth.hasSession(), false, 'hasSession() must remain false by default on localhost');
  assert.deepEqual(
    { ...(await local.auth.checkAccess()) },
    { state: 'denied', profile: null },
    'checkAccess() must remain denied by default on localhost'
  );
  const localPut = await local.auth.api('/decisions', {
    method: 'PUT',
    body: JSON.stringify({ note: 'local preview' })
  });
  assert.equal(localPut.status, 200, 'PUT /decisions may succeed on localhost');
  assert.equal(local.store.size, 1, 'Localhost PUT writes to localStorage');
}

function testSiteSettingsMigration() {
  assert.equal(
    fs.existsSync(MIGRATION_PATH),
    true,
    'Timestamped migration supabase/migrations/20261227190600_harden_site_settings_rls.sql must exist'
  );

  // Ensure old migration filename is removed
  assert.equal(
    fs.existsSync(path.join(ROOT, 'supabase/migrations/20261227_harden_site_settings_and_client_photos.sql')),
    false,
    'Old migration file 20261227_harden_site_settings_and_client_photos.sql must be removed'
  );

  const sql = fs.readFileSync(MIGRATION_PATH, 'utf8');

  // Drops all 3 previous SELECT policies before recreating site_settings_public_read
  assert.match(sql, /ALTER TABLE IF EXISTS public\.site_settings ENABLE ROW LEVEL SECURITY;/);
  assert.match(sql, /DROP POLICY IF EXISTS "public read settings" ON public\.site_settings;/);
  assert.match(sql, /DROP POLICY IF EXISTS "public read stripe payment links" ON public\.site_settings;/);
  assert.match(sql, /DROP POLICY IF EXISTS "site_settings_public_read" ON public\.site_settings;/);
  assert.match(sql, /CREATE POLICY "site_settings_public_read" ON public\.site_settings/);
  assert.match(sql, /OR public\.is_studio_admin\(\)/);

  // Extract policy body (excluding SQL comments) to check allowed/excluded keys
  const sqlNoComments = sql.replace(/--.*$/gm, '');

  for (const key of REQUIRED_PUBLIC_SITE_SETTINGS_KEYS) {
    assert.equal(
      sqlNoComments.includes(`'${key}'`),
      true,
      `Migration must keep public site_settings key '${key}' readable`
    );
  }

  for (const key of PRIVATE_ADMIN_ONLY_KEYS) {
    assert.equal(
      sqlNoComments.includes(`'${key}'`),
      false,
      `Migration must NOT expose private/admin key '${key}' in public read policy`
    );
  }

  // Must NOT touch client_photos at all
  assert.equal(
    /client_photos/i.test(sql),
    false,
    'Migration must not contain any public.client_photos statements'
  );
}

function testRollbackSql() {
  assert.equal(
    fs.existsSync(ROLLBACK_PATH),
    true,
    'Timestamped rollback supabase/rollbacks/20261227190601_undo_harden_site_settings_rls.sql must exist'
  );

  // Confirm no undo/rollback file was placed inside supabase/migrations/
  const migrations = fs.readdirSync(path.join(ROOT, 'supabase/migrations'));
  for (const file of migrations) {
    assert.equal(
      /undo|rollback/i.test(file),
      false,
      `Rollback file must not be placed in supabase/migrations/: ${file}`
    );
  }

  const sql = fs.readFileSync(ROLLBACK_PATH, 'utf8');

  // Restores all 3 original policies from main
  assert.match(sql, /CREATE POLICY "public read settings" ON public\.site_settings/i);
  assert.match(sql, /CREATE POLICY "public read stripe payment links" ON public\.site_settings/i);
  assert.match(sql, /CREATE POLICY "site_settings_public_read" ON public\.site_settings/i);

  // Restores original Stripe links and app_decisions_json from main
  assert.equal(sql.includes("'stripe_deposit_20_url'"), true, 'Rollback must restore stripe_deposit_20_url');
  assert.equal(sql.includes("'stripe_deposit_50_url'"), true, 'Rollback must restore stripe_deposit_50_url');
  assert.equal(sql.includes("'app_decisions_json'"), true, 'Rollback must restore original app_decisions_json policy on main');
  assert.equal(sql.includes("'round6_ux_schema_ready'"), true, 'Rollback must restore round6-ux.sql public read settings keys');

  // Must NOT touch client_photos
  assert.equal(
    /client_photos/i.test(sql),
    false,
    'Rollback must not contain any public.client_photos statements'
  );
}

function testVerifySqlAndUntouchedFiles() {
  const verifySql = fs.readFileSync(VERIFY_SQL_PATH, 'utf8');
  assert.equal(
    /client_photos/i.test(verifySql),
    false,
    'Verification SQL must not include client_photos checks'
  );
  assert.match(verifySql, /stripe_deposit_20_url/);
  assert.match(verifySql, /stripe_deposit_50_url/);
  assert.match(verifySql, /app_decisions_json/);

  // Verify payments/universal-payments.js and assets/studio.js are identical to origin/main (when git ref is available)
  try {
    const diffOut = execFileSync(
      'git',
      ['diff', 'origin/main', '--', 'assets/studio.js', 'payments/universal-payments.js'],
      { cwd: ROOT, encoding: 'utf8' }
    ).trim();
    assert.equal(
      diffOut,
      '',
      'assets/studio.js and payments/universal-payments.js must be identical to origin/main'
    );
  } catch (err) {
    // Fallback static checks if origin/main ref is unavailable in a shallow clone
    if (!/unknown revision|not a git repository/i.test(String(err.stderr || err.message))) {
      throw err;
    }
    const paymentsJs = fs.readFileSync(path.join(ROOT, 'payments/universal-payments.js'), 'utf8');
    assert.match(paymentsJs, /stripe_elements/, 'payments/universal-payments.js must remain untouched');
    assert.match(paymentsJs, /paypal/i, 'payments/universal-payments.js must remain untouched');
  }
}

await testDecisionsAuthFailClosed();
testSiteSettingsMigration();
testRollbackSql();
testVerifySqlAndUntouchedFiles();
console.log('LEGACY GATES & HARDENING CHECKS PASSED');
