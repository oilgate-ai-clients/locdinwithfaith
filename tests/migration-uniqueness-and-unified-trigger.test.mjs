import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = path.resolve(import.meta.dirname, '..');
const MIGRATIONS_DIR = path.join(ROOT, 'supabase', 'migrations');
const ROLLBACKS_DIR = path.join(ROOT, 'supabase', 'rollbacks');

const UNIFIED_MIGRATION = '20261229190500_unify_validate_booking_schedule.sql';
const UNIFIED_ROLLBACK = '20261229190501_undo_unify_validate_booking_schedule.sql';
const PRIOR_SCHEDULE_MIGRATION = '20261229150000_fix_validate_booking_schedule.sql';
const ADMIN_EXEMPTION_MIGRATION = '20261231190000_exempt_studio_admins_schedule_limits.sql';
const ADMIN_EXEMPTION_ROLLBACK = '20261231190001_undo_exempt_studio_admins_schedule_limits.sql';

function read(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function extractPlainErrorFn() {
  const apiSrc = read('expo/lib/api.ts');
  const checkoutSrc = read('expo/lib/checkout.ts');
  const warnMatch = checkoutSrc.match(/export const BOOKING_STATUS_MIRROR_WARNING\s*=\s*("[^"]+"|'[^']+');/);
  assert.ok(warnMatch, 'Expected BOOKING_STATUS_MIRROR_WARNING in expo/lib/checkout.ts');
  const warningText = JSON.parse(warnMatch[1].replace(/^'|'$/g, '"'));

  const start = apiSrc.indexOf('export function plainError(');
  assert.ok(start >= 0, 'Expected plainError() in expo/lib/api.ts');
  const openBrace = apiSrc.indexOf('{', start);
  let depth = 0;
  let end = -1;
  for (let i = openBrace; i < apiSrc.length; i++) {
    if (apiSrc[i] === '{') depth++;
    else if (apiSrc[i] === '}') {
      depth--;
      if (depth === 0) {
        end = i + 1;
        break;
      }
    }
  }
  assert.ok(end > start, 'Expected balanced braces for plainError()');

  const body = apiSrc.slice(openBrace, end);
  const fnSource = `
    const BOOKING_STATUS_MIRROR_WARNING = ${JSON.stringify(warningText)};
    function plainError(error, fallback = "That could not be saved. Check your connection and try again.") ${body}
    plainError;
  `;
  return {
    plainError: vm.runInNewContext(fnSource, { Error }),
    warningText,
  };
}

test('all migration files in supabase/migrations/ and rollback files in supabase/rollbacks/ have unique version prefixes', () => {
  const migrations = fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort();
  const rollbacks = fs.readdirSync(ROLLBACKS_DIR).filter((f) => f.endsWith('.sql')).sort();

  const seenMigrationPrefixes = new Map();
  for (const file of migrations) {
    assert.doesNotMatch(file, /undo|rollback/i, `Rollback file must not be inside supabase/migrations/: ${file}`);
    const match = file.match(/^(\d+)_/);
    assert.ok(match, `Migration file must begin with numeric version prefix: ${file}`);
    const prefix = match[1];
    assert.equal(
      seenMigrationPrefixes.has(prefix),
      false,
      `Duplicate migration version prefix ${prefix}: ${seenMigrationPrefixes.get(prefix)} and ${file}`
    );
    seenMigrationPrefixes.set(prefix, file);
  }

  const seenRollbackPrefixes = new Map();
  for (const file of rollbacks) {
    const match = file.match(/^(\d+)_/);
    assert.ok(match, `Rollback file must begin with numeric version prefix: ${file}`);
    const prefix = match[1];
    assert.equal(
      seenRollbackPrefixes.has(prefix),
      false,
      `Duplicate rollback version prefix ${prefix}: ${seenRollbackPrefixes.get(prefix)} and ${file}`
    );
    seenRollbackPrefixes.set(prefix, file);
  }

  // Every 14-digit migration must have a matching 14-digit rollback by slug.
  const fourteenDigitMigrations = migrations.filter((f) => /^\d{14}_/.test(f));
  assert.ok(fourteenDigitMigrations.length > 0, 'Expected 14-digit timestamped migrations');
  for (const file of fourteenDigitMigrations) {
    const slug = file.replace(/^\d{14}_/, '');
    const matchingRollback = rollbacks.find((r) => /^\d{14}_undo_/.test(r) && r.endsWith(`_undo_${slug}`));
    assert.ok(matchingRollback, `Expected matching 14-digit rollback for ${file}`);
  }

  // Admin notice/window exemption migration must be the newest migration in supabase/migrations/.
  const latestFourteenDigit = fourteenDigitMigrations.at(-1);
  assert.equal(
    latestFourteenDigit,
    ADMIN_EXEMPTION_MIGRATION,
    `Expected ${ADMIN_EXEMPTION_MIGRATION} to be the latest migration (found ${latestFourteenDigit})`
  );
});

test('unified validate_booking_schedule() migration enforces all merged schedule guards and aligned Expo rules', () => {
  const sql = read(`supabase/migrations/${UNIFIED_MIGRATION}`);

  // 1. NULL appointment_time guard for non-admin pending_deposit inserts.
  assert.match(sql, /if new\.appointment_time is null then/i);
  assert.match(sql, /TG_OP\s*=\s*'INSERT'/i);
  assert.match(sql, /new\.status\s*=\s*'pending_deposit'/i);
  assert.match(sql, /not public\.is_studio_admin\(\)/i);
  assert.match(sql, /coalesce\(auth\.role\(\),\s*''\)\s*<>\s*'service_role'/i);
  assert.match(sql, /raise exception 'Appointment time is required for booking requests\.';/);

  // 2. Status-only bypass via slot_changed and 0..1440 integer-minute Phoenix closing cap.
  assert.match(sql, /perform pg_advisory_xact_lock\(731030\);/);
  assert.match(sql, /slot_changed\s*:=/);
  assert.match(sql, /if slot_changed then/);
  assert.match(sql, /end_min > 1440/);
  assert.match(sql, /24:00/);
  assert.doesNotMatch(sql, /local_start::date <> local_end::date/);

  // Confirmed-overlap check must remain outside `if slot_changed then` so status-only transitions still check overlaps.
  const slotEndIdx = sql.indexOf('  end if;\n\n  if exists (');
  assert.ok(slotEndIdx > 0, 'Expected confirmed-overlap check after closing `if slot_changed then`');
  assert.match(sql, /This time is already confirmed\. Choose another slot\./);

  // 3. Notice hours (0..168, default 4) and booking window (1..365, default 60) in America/Phoenix,
  //    reading app_booking_rules_json first and falling back to booking_settings_json.
  assert.match(sql, /if TG_OP = 'INSERT' or new\.appointment_time is distinct from old\.appointment_time then/);
  const appRulesIdx = sql.indexOf("key = 'app_booking_rules_json'");
  const legacySettingsIdx = sql.indexOf("key = 'booking_settings_json'");
  assert.ok(appRulesIdx > 0, 'Expected lookup of app_booking_rules_json');
  assert.ok(legacySettingsIdx > appRulesIdx, 'Expected booking_settings_json fallback after app_booking_rules_json');
  assert.match(sql, /notice_hours integer := 4;/);
  assert.match(sql, /window_days integer := 60;/);
  assert.match(sql, /parsed_num >= 0[\s\S]*?parsed_num <= 168/);
  assert.match(sql, /parsed_num >= 1[\s\S]*?parsed_num <= 365/);
  assert.match(sql, /if notice_hours > 0 and new\.appointment_time < now\(\) \+ make_interval\(hours => notice_hours\) then/);
  assert.match(sql, /Appointments require at least % % notice\./);
  assert.match(sql, /phoenix_today := \(now\(\) at time zone 'America\/Phoenix'\)::date;/);
  assert.match(sql, /if local_start::date > phoenix_today \+ window_days then/);
  assert.match(sql, /Appointments can be booked up to % % ahead\./);

  // 4. Function execution privileges stay revoked from public, anon, authenticated.
  assert.match(
    sql,
    /revoke all on function public\.validate_booking_schedule\(\) from public,\s*anon,\s*authenticated;/i
  );
});

test('matching undo rollback restores the exact prior validate_booking_schedule() definition from 20261229150000', () => {
  const priorSql = read(`supabase/migrations/${PRIOR_SCHEDULE_MIGRATION}`);
  const rollbackSql = read(`supabase/rollbacks/${UNIFIED_ROLLBACK}`);

  const startMarker = 'create or replace function public.validate_booking_schedule()';
  const endMarker = 'revoke all on function public.validate_booking_schedule() from public, anon, authenticated;';

  const priorStart = priorSql.indexOf(startMarker);
  const priorEnd = priorSql.indexOf(endMarker);
  assert.ok(priorStart >= 0 && priorEnd > priorStart, 'Expected function definition in prior migration');

  const exactPriorBlock = priorSql.slice(priorStart, priorEnd + endMarker.length).trim();
  assert.equal(
    rollbackSql.includes(exactPriorBlock),
    true,
    'Rollback must restore the exact prior validate_booking_schedule() definition and revoke statement'
  );
});

test('latest validate_booking_schedule() migration exempts studio admins and service_role from notice/window checks while keeping all other guards', () => {
  const sql = read(`supabase/migrations/${ADMIN_EXEMPTION_MIGRATION}`);

  // 1. NULL appointment_time guard stays intact for non-admin pending_deposit inserts.
  assert.match(sql, /if new\.appointment_time is null then/i);
  assert.match(sql, /TG_OP\s*=\s*'INSERT'/i);
  assert.match(sql, /new\.status\s*=\s*'pending_deposit'/i);
  assert.match(sql, /raise exception 'Appointment time is required for booking requests\.';/);

  // 2. Advisory lock, future-time check, Phoenix studio-hours check, 15-min alignment, and confirmed overlap remain active for all callers.
  assert.match(sql, /perform pg_advisory_xact_lock\(731030\);/);
  assert.match(sql, /if new\.appointment_time <= now\(\) then\s+raise exception 'Choose a future appointment time\.';/);
  assert.match(sql, /local_start := new\.appointment_time at time zone 'America\/Phoenix';/);
  assert.match(sql, /end_min > 1440/);
  assert.match(sql, /extract\(minute from local_start\)::integer % 15 <> 0/);
  const slotEndIdx = sql.indexOf('  end if;\n\n  if exists (');
  assert.ok(slotEndIdx > 0, 'Expected confirmed-overlap check after closing `if slot_changed then`');
  assert.match(sql, /This time is already confirmed\. Choose another slot\./);

  // 3. Notice and window checks are gated behind non-admin and non-service_role.
  const gatedNoticeWindowRe =
    /if\s*\(TG_OP\s*=\s*'INSERT'\s+or\s+new\.appointment_time\s+is\s+distinct\s+from\s+old\.appointment_time\)\s+and\s+not\s+public\.is_studio_admin\(\)\s+and\s+coalesce\(auth\.role\(\),\s*''\)\s*<>\s*'service_role'\s+then/i;
  assert.match(
    sql,
    gatedNoticeWindowRe,
    'Notice and window validation block must be gated behind not public.is_studio_admin() and coalesce(auth.role(), \'\') <> \'service_role\''
  );

  // Notice/window refusal messages and settings precedence stay intact inside the gated block.
  const appRulesIdx = sql.indexOf("key = 'app_booking_rules_json'");
  const legacySettingsIdx = sql.indexOf("key = 'booking_settings_json'");
  assert.ok(appRulesIdx > 0, 'Expected lookup of app_booking_rules_json');
  assert.ok(legacySettingsIdx > appRulesIdx, 'Expected booking_settings_json fallback after app_booking_rules_json');
  assert.match(sql, /Appointments require at least % % notice\./);
  assert.match(sql, /Appointments can be booked up to % % ahead\./);

  // 4. Function execution privileges stay revoked from public, anon, authenticated.
  assert.match(
    sql,
    /revoke all on function public\.validate_booking_schedule\(\) from public,\s*anon,\s*authenticated;/i
  );
});

test('matching undo rollback for admin notice/window exemption restores the exact prior validate_booking_schedule() definition from 20261229190500', () => {
  const priorSql = read(`supabase/migrations/${UNIFIED_MIGRATION}`);
  const rollbackSql = read(`supabase/rollbacks/${ADMIN_EXEMPTION_ROLLBACK}`);

  const startMarker = 'create or replace function public.validate_booking_schedule()';
  const endMarker = 'revoke all on function public.validate_booking_schedule() from public, anon, authenticated;';

  const priorStart = priorSql.indexOf(startMarker);
  const priorEnd = priorSql.indexOf(endMarker);
  assert.ok(priorStart >= 0 && priorEnd > priorStart, 'Expected function definition in prior unified migration');

  const exactPriorBlock = priorSql.slice(priorStart, priorEnd + endMarker.length).trim();
  assert.equal(
    rollbackSql.includes(exactPriorBlock),
    true,
    'Rollback must restore the exact prior validate_booking_schedule() definition and revoke statement from 20261229190500'
  );
});

test('plainError() in expo/lib/api.ts passes through every schedule guard refusal and falls back on internal errors', () => {
  const { plainError, warningText } = extractPlainErrorFn();
  const fallback = 'Custom fallback message.';

  const passThroughCases = [
    'Appointment time is required for booking requests.',
    'Choose a future appointment time.',
    'Studio closed on this date.',
    'The full service must fit within studio hours at an available start time.',
    'This time is already confirmed. Choose another slot.',
    'Appointments require at least 1 hour notice.',
    'Appointments require at least 4 hours notice.',
    'Appointments require at least 72 hours notice.',
    'Appointments can be booked up to 1 day ahead.',
    'Appointments can be booked up to 60 days ahead.',
    'Appointments can be booked up to 365 days ahead.',
    warningText,
  ];

  for (const msg of passThroughCases) {
    assert.equal(plainError(new Error(msg), fallback), msg);
    assert.equal(
      plainError(new Error(`PostgreSQL ERROR P0001: ${msg} (CONTEXT: trigger)`), fallback),
      msg,
      `Expected plainError() to extract clean refusal text for: ${msg}`
    );
  }

  assert.equal(
    plainError(new Error('permission denied for table bookings'), fallback),
    fallback,
    'Unknown database errors must return the plain fallback'
  );
  assert.equal(
    plainError(null, fallback),
    fallback,
    'Non-Error inputs must return the plain fallback'
  );
});
