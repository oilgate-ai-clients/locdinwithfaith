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

// Exact union of public.site_settings SELECT keys on main across:
//   1. "public read settings" (supabase/round6-ux.sql)
//   2. "public read stripe payment links" (supabase/round7-booking-calendar.sql)
//   3. "site_settings_public_read" (supabase/migrations/20261221_faith_decisions_hub.sql)
// MINUS 'app_decisions_json'.
const EXPECTED_PUBLIC_SITE_SETTINGS_KEYS = [
  'active_logo',
  'cal_com_url',
  'cal_slug_retwist',
  'cal_slug_all3',
  'cal_slug_reattach',
  'cal_slug_mobile',
  'pay_cashapp',
  'pay_venmo',
  'pay_zelle',
  'pay_applepay',
  'pay_other',
  'deposit_retwist',
  'deposit_all3',
  'deposit_reattach',
  'deposit_mobile',
  'round3_schema_ready',
  'real_site_schema_ready',
  'round5_repair_schema_ready',
  'round6_ux_schema_ready',
  'studio_hours_json',
  'services_json',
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
  'stripe_deposit_20_url',
  'stripe_deposit_50_url',
  'app_booking_rules_json',
  'app_business_json',
  'app_location_schedule_json',
  'app_payment_methods_json',
  'app_portfolio_json',
  'app_review_meta_json',
  'app_visibility_json',
  'brand_logo_key'
];

const PRIVATE_ADMIN_ONLY_KEYS = [
  'app_decisions_json',
  'stripe_publishable_key',
  'stripe_payment_intent_endpoint',
  'paypal_client_id',
  'universal_payments_wallets_json',
  'booking_settings_json',
  'app_booking_outcomes_json',
  'app_stylist_notes_json',
  'app_templates_json',
  'app_comm_voice_json',
  'app_admin_notifications_json',
  'app_client_prefs_json',
  'notifications_json'
];

function loadAuthModule({ hostname = 'studio.example.com', initialStorage = {}, fetchImpl } = {}) {
  const code = fs.readFileSync(path.join(ROOT, 'admin/decisions/js/auth.js'), 'utf8');
  const store = new Map(Object.entries(initialStorage));
  const localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
    removeItem: (k) => { store.delete(k); },
    clear: () => { store.clear(); }
  };
  const windowObj = {
    location: { hostname }
  };
  const fetchCalls = [];
  const sandbox = {
    window: windowObj,
    localStorage,
    Response,
    fetch: async (url, init) => {
      fetchCalls.push({ url, init });
      if (fetchImpl) return fetchImpl(url, init);
      return new Response('false', { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
  };
  vm.runInNewContext(code, sandbox, { filename: 'admin/decisions/js/auth.js' });
  return { auth: windowObj.MT_AUTH, store, fetchCalls };
}

async function testDecisionsAuth() {
  // 1. Unauthenticated visitor must fail closed and be denied API access
  const anon = loadAuthModule();
  assert.equal(anon.auth.configured(), true, 'configured() reflects Supabase config presence');
  assert.equal(anon.auth.hasSession(), false, 'hasSession() must be false without stored session');
  assert.equal(anon.auth.token(), null, 'token() must be null without stored session');
  assert.equal(await anon.auth.getToken(), null, 'getToken() must be null without stored session');
  assert.equal(anon.auth.getProfile(), null, 'getProfile() must be null without stored session');
  assert.deepEqual(
    { ...(await anon.auth.checkAccess()) },
    { state: 'signed-out', profile: null },
    'checkAccess() must return signed-out without stored session'
  );
  assert.equal(anon.auth.startSignIn().ok, false, 'startSignIn() must not auto-grant access');
  assert.equal((await anon.auth.handleRedirect()).ok, false, 'handleRedirect() must not auto-grant access');

  const anonPut = await anon.auth.api('/decisions', {
    method: 'PUT',
    body: JSON.stringify({ note: 'blocked write' })
  });
  assert.equal(anonPut.status, 403, 'PUT /decisions must return 403 for unauthenticated visitors');
  assert.equal(anon.store.size, 0, 'Unauthenticated PUT /decisions must not write to localStorage');

  const anonGet = await anon.auth.api('/decisions');
  assert.equal(anonGet.status, 403, 'GET /decisions must return 403 for unauthenticated visitors');

  const anonCopy = await anon.auth.api('/content/copy.json');
  assert.equal(anonCopy.status, 403, 'GET /content/copy.json must return 403 for unauthenticated visitors');

  // 2. Expired session must be treated as signed out
  const expired = loadAuthModule({
    initialStorage: {
      'faith-studio-auth': JSON.stringify({
        access_token: 'expired-token',
        expires_at: Math.floor(Date.now() / 1000) - 60,
        user: { email: 'admin@example.test' }
      })
    }
  });
  assert.equal(expired.auth.hasSession(), false, 'Expired session must not count as active session');
  assert.equal(expired.auth.token(), null, 'Expired session must return null token');
  assert.deepEqual(
    { ...(await expired.auth.checkAccess()) },
    { state: 'signed-out', profile: null },
    'Expired session must return signed-out'
  );

  // 3. Signed-in NON-admin user (is_studio_admin returns false) must be denied
  const nonAdmin = loadAuthModule({
    initialStorage: {
      'faith-studio-auth': JSON.stringify({
        access_token: 'client-jwt-token',
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        user: { email: 'client@example.test' }
      })
    },
    fetchImpl: async (url) => {
      assert.match(String(url), /\/rest\/v1\/rpc\/is_studio_admin$/);
      return new Response('false', { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
  });
  assert.equal(nonAdmin.auth.hasSession(), true, 'Non-admin has a stored session');
  assert.deepEqual(
    { ...(await nonAdmin.auth.checkAccess()) },
    { state: 'denied', profile: null },
    'Non-admin must receive denied from checkAccess()'
  );
  assert.equal(nonAdmin.auth.getProfile(), null, 'Non-admin must not receive a profile');
  const nonAdminPut = await nonAdmin.auth.api('/decisions', {
    method: 'PUT',
    body: JSON.stringify({ note: 'blocked non-admin write' })
  });
  assert.equal(nonAdminPut.status, 403, 'Non-admin PUT /decisions must return 403');
  assert.equal(nonAdmin.store.has('faith-decisions-hub-v6'), false, 'Non-admin write must not persist');

  // 4. Network error during is_studio_admin RPC must fail closed
  const rpcErr = loadAuthModule({
    initialStorage: {
      'faith-studio-auth': JSON.stringify({
        access_token: 'err-jwt-token',
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        user: { email: 'admin@example.test' }
      })
    },
    fetchImpl: async () => {
      throw new Error('network down');
    }
  });
  assert.deepEqual(
    { ...(await rpcErr.auth.checkAccess()) },
    { state: 'denied', profile: null },
    'RPC network failure must fail closed with denied'
  );
  assert.equal((await rpcErr.auth.api('/decisions')).status, 403, 'RPC network failure must deny API access');

  // 5. Verified signed-in studio admin (both web & Expo storage keys) can open and use Decisions
  for (const storageKey of ['faith-studio-auth', 'sb-ibialnlmhcdinleajkud-auth-token']) {
    const admin = loadAuthModule({
      initialStorage: {
        [storageKey]: JSON.stringify({
          access_token: 'admin-jwt-token',
          expires_at: Math.floor(Date.now() / 1000) + 3600,
          user: {
            email: 'admin@example.test',
            user_metadata: { full_name: 'Test Admin' }
          }
        })
      },
      fetchImpl: async (url, init) => {
        if (String(url).endsWith('/rest/v1/rpc/is_studio_admin')) {
          assert.equal(init.method, 'POST');
          assert.equal(init.headers.Authorization, 'Bearer admin-jwt-token');
          return new Response('true', { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        return new Response('', { status: 200 });
      }
    });

    assert.equal(admin.auth.hasSession(), true, `Admin session in ${storageKey} must be detected`);
    assert.equal(admin.auth.token(), 'admin-jwt-token', `Admin token in ${storageKey} must be returned`);
    const access = await admin.auth.checkAccess();
    assert.deepEqual(
      { ...access, profile: { ...access.profile } },
      { state: 'open', profile: { name: 'Test Admin', email: 'admin@example.test' } },
      `Verified studio admin (${storageKey}) must be granted open access`
    );
    assert.deepEqual(
      { ...admin.auth.getProfile() },
      { name: 'Test Admin', email: 'admin@example.test' },
      'Verified studio admin must have profile populated'
    );

    const copyRes = await admin.auth.api('/content/copy.json');
    assert.equal(copyRes.status, 200, 'Verified admin can read /content/copy.json');

    const putRes = await admin.auth.api('/decisions', {
      method: 'PUT',
      body: JSON.stringify({ decisions: { card: 'd01' } })
    });
    assert.equal(putRes.status, 200, 'Verified admin can save decisions');

    const getRes = await admin.auth.api('/decisions');
    assert.equal(getRes.status, 200, 'Verified admin can read saved decisions');
    assert.deepEqual(await getRes.json(), { decisions: { card: 'd01' } });

    await admin.auth.signOut();
    assert.equal(admin.auth.hasSession(), false, 'signOut() must clear stored session');
    assert.equal(admin.auth.getProfile(), null, 'signOut() must clear verified profile');
    assert.equal((await admin.auth.api('/decisions')).status, 403, 'Signed-out admin must be denied API access');
  }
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

  // Extract policy body (excluding SQL comments) to check exact allowed/excluded keys
  const sqlNoComments = sql.replace(/--.*$/gm, '');

  // Must NOT introduce wildcard LIKE predicates that main does not have
  assert.equal(
    /\bLIKE\b/i.test(sqlNoComments),
    false,
    'Migration must NOT add LIKE wildcards that main does not expose publicly'
  );

  const inMatch = sqlNoComments.match(/key\s+IN\s*\(([\s\S]*?)\)/i);
  assert.ok(inMatch, 'Migration must define key IN (...) list');
  const actualKeys = [...inMatch[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  assert.deepEqual(
    [...actualKeys].sort(),
    [...EXPECTED_PUBLIC_SITE_SETTINGS_KEYS].sort(),
    'Migration must expose STRICTLY the exact union of main public site_settings keys minus app_decisions_json'
  );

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
  assert.match(verifySql, /stripe_publishable_key/);
  assert.match(verifySql, /paypal_client_id/);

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

await testDecisionsAuth();
testSiteSettingsMigration();
testRollbackSql();
testVerifySqlAndUntouchedFiles();
console.log('LEGACY GATES & HARDENING CHECKS PASSED');
