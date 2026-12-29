import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const MIGRATIONS_DIR = path.join(ROOT, 'supabase', 'migrations');
const ROLLBACKS_DIR = path.join(ROOT, 'supabase', 'rollbacks');

const MIGRATION_FILE = '20261229200000_guard_bookings_insert_payment_columns.sql';
const ROLLBACK_FILE = '20261229200001_undo_guard_bookings_insert_payment_columns.sql';
const PRIOR_POLICY_MIGRATION_FILE = '20261229190000_align_bookings_insert_rls.sql';
const STAGING_SQL_TEST_FILE = 'supabase/tests/bookings_insert_payment_columns_test.sql';

function read(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function stripSqlComments(sql) {
  return sql.replace(/--.*$/gm, '');
}

function normalizeWs(sql) {
  return sql.replace(/\s+/g, ' ').trim();
}

function extractClientInsertPolicyCheck(sql) {
  const clean = stripSqlComments(sql);
  const match = clean.match(
    /create\s+policy\s+"clients insert pending bookings"\s+on\s+public\.bookings[\s\S]*?for\s+insert\s+to\s+anon,\s*authenticated[\s\S]*?with\s+check\s*\(([\s\S]*?)\)\s*;/i
  );
  assert.ok(match, 'Expected "clients insert pending bookings" insert policy with check (...)');
  return match[1];
}

function extractTriggerFunctionBody(sql) {
  const clean = stripSqlComments(sql);
  const match = clean.match(
    /create\s+or\s+replace\s+function\s+public\.guard_booking_insert_payment_columns\s*\(\s*\)[\s\S]*?returns\s+trigger[\s\S]*?as\s+\$\$([\s\S]*?)\$\$\s*;/i
  );
  assert.ok(match, 'Expected public.guard_booking_insert_payment_columns() trigger function');
  return match[0];
}

test('payment-columns migration and paired rollback use fresh unique 14-digit timestamps', () => {
  const migPath = path.join(MIGRATIONS_DIR, MIGRATION_FILE);
  const rbPath = path.join(ROLLBACKS_DIR, ROLLBACK_FILE);
  assert.ok(fs.existsSync(migPath), `Missing migration ${MIGRATION_FILE}`);
  assert.ok(fs.existsSync(rbPath), `Missing rollback ${ROLLBACK_FILE}`);
  assert.match(MIGRATION_FILE, /^20261229200000_/, 'Migration must use fresh 14-digit prefix 20261229200000');
  assert.match(ROLLBACK_FILE, /^20261229200001_undo_/, 'Rollback must use fresh 14-digit prefix 20261229200001_undo_');

  const migrations = fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort();
  const rollbacks = fs.readdirSync(ROLLBACKS_DIR).filter((f) => f.endsWith('.sql')).sort();

  for (const file of migrations) {
    assert.doesNotMatch(file, /undo|rollback/i, `Rollback file must not live in supabase/migrations/: ${file}`);
  }

  const sameMigPrefix = migrations.filter((f) => f.startsWith('20261229200000_'));
  assert.deepEqual(sameMigPrefix, [MIGRATION_FILE], 'Migration timestamp prefix 20261229200000 must be unique');

  const sameRbPrefix = rollbacks.filter((f) => f.startsWith('20261229200001_'));
  assert.deepEqual(sameRbPrefix, [ROLLBACK_FILE], 'Rollback timestamp prefix 20261229200001 must be unique');

  // Verify this migration is the latest migration defining "clients insert pending bookings"
  // (compatible with tests/bookings-insert-rls-alignment.test.mjs).
  let latestPolicyMigration = null;
  for (const file of migrations) {
    const sql = read(path.join('supabase/migrations', file));
    if (/create\s+policy\s+"clients insert pending bookings"\s+on\s+public\.bookings/i.test(sql)) {
      latestPolicyMigration = file;
    }
  }
  assert.equal(
    latestPolicyMigration,
    MIGRATION_FILE,
    `Expected ${MIGRATION_FILE} to be the latest migration defining "clients insert pending bookings"`
  );
});

test('forward migration guards all six payment columns in RLS while preserving prior predicates and payment_choice', () => {
  const migSql = read(path.join('supabase/migrations', MIGRATION_FILE));
  const cleanMigSql = stripSqlComments(migSql);
  const policyCheck = extractClientInsertPolicyCheck(migSql);

  const requiredPaymentPredicates = [
    /paid_at\s+is\s+null/i,
    /amount_paid_cents\s+is\s+null/i,
    /coalesce\(\s*amount_paid\s*,\s*0\s*\)\s*=\s*0/i,
    /stripe_checkout_session_id\s+is\s+null/i,
    /stripe_payment_intent_id\s+is\s+null/i,
    /coalesce\(\s*payment_slot_conflict\s*,\s*false\s*\)\s*=\s*false/i,
  ];
  for (const predicate of requiredPaymentPredicates) {
    assert.match(policyCheck, predicate, `RLS policy must enforce payment predicate ${predicate}`);
  }

  // Must preserve every predicate from 20261229190000_align_bookings_insert_rls.sql
  const requiredPriorPredicates = [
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
    /duration_minutes\s+between\s+15\s+and\s+720/i,
    /deposit_amount\s*>\s*0\s+and\s+deposit_amount\s*<=\s*5000/i,
    /deposit_amount\s*=\s*0/i,
    /service_name\s*~\*\s*'\^\(mobile visit\\s\*·\\s\*\)\?loc reattachments\\s\*·\\s\*\(1\[–-\]5\|6\[–-\]10\)\\s\+locs\(\$\|\[\^a-z0-9\]\)'/i,
    /estimated_total\s+is\s+not\s+null[\s\S]*?estimated_total\s+between\s+10\s+and\s+85/i,
    /estimated_total\s+is\s+null\s+or\s+\(\s*estimated_total\s*>=\s*0\s+and\s+estimated_total\s*<=\s*5000\s*\)/i,
    /\(\s*user_id\s+is\s+not\s+null\s+and\s+user_id\s*=\s*auth\.uid\(\)\s*\)/i,
    /\(\s*user_id\s+is\s+null\s+and\s+booking_access_token_hash\s+is\s+not\s+null\s*\)/i,
  ];
  for (const predicate of requiredPriorPredicates) {
    assert.match(policyCheck, predicate, `RLS policy must preserve prior predicate ${predicate}`);
  }

  // payment_choice must stay allowed for client inserts ('deposit' | 'full' from expo/app/book.tsx).
  assert.doesNotMatch(policyCheck, /\bpayment_choice\b/i, 'RLS policy must not block client payment_choice');

  // "admin insert bookings" must remain intact.
  assert.doesNotMatch(cleanMigSql, /drop\s+policy[\s\S]*?"admin insert bookings"/i);
});

test('forward migration defines security definer BEFORE INSERT trigger that raises on forged payment columns', () => {
  const migSql = read(path.join('supabase/migrations', MIGRATION_FILE));
  const cleanMigSql = stripSqlComments(migSql);
  const fnSql = extractTriggerFunctionBody(migSql);

  assert.match(fnSql, /\bsecurity\s+definer\b/i, 'Trigger function must be security definer');
  assert.match(fnSql, /\bset\s+search_path\s*=\s*public\b/i, 'Trigger function must pin search_path = public');
  assert.match(fnSql, /public\.is_studio_admin\(\)/i, 'Trigger function must exempt studio admins');
  assert.match(
    fnSql,
    /coalesce\(\s*auth\.role\(\)\s*,\s*''\s*\)\s*=\s*'service_role'/i,
    'Trigger function must exempt service_role'
  );
  assert.doesNotMatch(
    fnSql,
    /\bcurrent_user\b/i,
    'security definer trigger must not check current_user (which always equals the definer)'
  );

  // Must check all six payment columns and raise an exception instead of silently resetting them.
  const triggerChecks = [
    /new\.paid_at\s+is\s+not\s+null/i,
    /new\.amount_paid_cents\s+is\s+not\s+null/i,
    /coalesce\(\s*new\.amount_paid\s*,\s*0\s*\)\s*<>\s*0/i,
    /new\.stripe_checkout_session_id\s+is\s+not\s+null/i,
    /new\.stripe_payment_intent_id\s+is\s+not\s+null/i,
    /coalesce\(\s*new\.payment_slot_conflict\s*,\s*false\s*\)\s*<>\s*false/i,
    /\braise\s+exception\b/i,
  ];
  for (const check of triggerChecks) {
    assert.match(fnSql, check, `Trigger function must include check ${check}`);
  }

  // Must not silently clear payment columns before RLS runs.
  assert.doesNotMatch(
    fnSql,
    /new\.(paid_at|amount_paid_cents|amount_paid|stripe_checkout_session_id|stripe_payment_intent_id|payment_slot_conflict)\s*:=/i,
    'Trigger must raise an exception rather than silently resetting payment columns'
  );

  // Must revoke execution from public, anon, authenticated.
  assert.match(
    cleanMigSql,
    /revoke\s+all\s+on\s+function\s+public\.guard_booking_insert_payment_columns\s*\(\s*\)\s+from\s+public,\s*anon,\s*authenticated\s*;/i,
    'Trigger function execute privileges must be revoked from public, anon, and authenticated'
  );

  // Must attach trigger idempotently as BEFORE INSERT on public.bookings.
  assert.match(
    cleanMigSql,
    /drop\s+trigger\s+if\s+exists\s+booking_insert_payment_columns_guard\s+on\s+public\.bookings\s*;/i
  );
  assert.match(
    cleanMigSql,
    /create\s+trigger\s+booking_insert_payment_columns_guard\s+before\s+insert\s+on\s+public\.bookings\s+for\s+each\s+row\s+execute\s+function\s+public\.guard_booking_insert_payment_columns\s*\(\s*\)\s*;/i
  );
});

test('paired rollback drops trigger and function and restores 20261229190000_align_bookings_insert_rls.sql verbatim', () => {
  const rbSql = read(path.join('supabase/rollbacks', ROLLBACK_FILE));
  const cleanRbSql = stripSqlComments(rbSql);
  const priorSql = read(path.join('supabase/migrations', PRIOR_POLICY_MIGRATION_FILE));

  assert.match(
    cleanRbSql,
    /drop\s+trigger\s+if\s+exists\s+booking_insert_payment_columns_guard\s+on\s+public\.bookings\s*;/i,
    'Rollback must drop booking_insert_payment_columns_guard trigger'
  );
  assert.match(
    cleanRbSql,
    /drop\s+function\s+if\s+exists\s+public\.guard_booking_insert_payment_columns\s*\(\s*\)\s*;/i,
    'Rollback must drop public.guard_booking_insert_payment_columns() function'
  );
  assert.doesNotMatch(
    cleanRbSql,
    /drop\s+policy[\s\S]*?"admin insert bookings"/i,
    'Rollback must leave "admin insert bookings" intact'
  );

  const rbCheck = extractClientInsertPolicyCheck(rbSql);
  const priorCheck = extractClientInsertPolicyCheck(priorSql);
  assert.equal(
    normalizeWs(rbCheck),
    normalizeWs(priorCheck),
    'Rollback "clients insert pending bookings" policy must restore 20261229190000_align_bookings_insert_rls.sql exactly'
  );
});

test('rollback-wrapped staging SQL test covers all six forged payment columns across anon, authenticated, and admin roles', () => {
  assert.ok(fs.existsSync(path.join(ROOT, STAGING_SQL_TEST_FILE)), `Missing ${STAGING_SQL_TEST_FILE}`);
  const sqlTest = read(STAGING_SQL_TEST_FILE);
  const cleanSqlTest = stripSqlComments(sqlTest);

  assert.match(cleanSqlTest, /^\s*begin\s*;/i, 'Staging SQL test must begin a transaction');
  assert.match(cleanSqlTest, /\brollback\s*;\s*$/i, 'Staging SQL test must end with ROLLBACK');
  assert.match(cleanSqlTest, /set\s+local\s+role\s+anon/i, 'Staging SQL test must exercise anon role');
  assert.match(cleanSqlTest, /set\s+local\s+role\s+authenticated/i, 'Staging SQL test must exercise authenticated role');
  assert.match(cleanSqlTest, /studio_admins/i, 'Staging SQL test must exercise studio admin insert');

  const paymentColumns = [
    'paid_at',
    'amount_paid_cents',
    'amount_paid',
    'stripe_checkout_session_id',
    'stripe_payment_intent_id',
    'payment_slot_conflict',
    'payment_choice',
  ];
  for (const col of paymentColumns) {
    assert.match(cleanSqlTest, new RegExp(`\\b${col}\\b`, 'i'), `Staging SQL test must exercise ${col}`);
  }

  // Ensure only synthetic test emails are used.
  const emails = cleanSqlTest.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) || [];
  assert.ok(emails.length > 0, 'Expected synthetic test email addresses in staging SQL test');
  for (const email of emails) {
    assert.match(email, /@example\.test$/i, `Staging SQL test must use synthetic @example.test emails (found ${email})`);
  }
});
