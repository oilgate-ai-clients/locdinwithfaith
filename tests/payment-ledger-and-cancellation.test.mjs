import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');

function read(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

test('payment ledger migration uses 14-digit timestamp, check constraints, and matching rollback', () => {
  const migPath = 'supabase/migrations/20261228181500_add_booking_payment_ledger.sql';
  const rbPath = 'supabase/rollbacks/20261228181501_undo_add_booking_payment_ledger.sql';

  assert.ok(fs.existsSync(path.join(ROOT, migPath)), 'Migration file must exist');
  assert.ok(fs.existsSync(path.join(ROOT, rbPath)), 'Rollback file must exist');
  assert.match(path.basename(migPath), /^\d{14}_/, 'Migration filename must start with 14-digit timestamp');
  assert.match(path.basename(rbPath), /^\d{14}_undo_/, 'Rollback filename must start with 14-digit timestamp and _undo_');

  const mig = read(migPath);
  assert.match(mig, /add column if not exists payment_choice text not null default 'deposit'/i);
  assert.match(mig, /add column if not exists amount_paid numeric\(10,\s*2\) not null default 0/i);
  assert.match(mig, /bookings_payment_choice_check/i);
  assert.match(mig, /check \(payment_choice in \('deposit', 'full'\)\)/i);
  assert.match(mig, /bookings_amount_paid_check/i);
  assert.match(mig, /check \(amount_paid >= 0\)/i);

  const rb = read(rbPath);
  assert.match(rb, /drop constraint if exists bookings_payment_choice_check/i);
  assert.match(rb, /drop constraint if exists bookings_amount_paid_check/i);
  assert.match(rb, /drop column if exists payment_choice/i);
  assert.match(rb, /drop column if exists amount_paid/i);
});

test('booking creation saves payment_choice with missing-column fallback', () => {
  const bookTsx = read('expo/app/book.tsx');
  assert.match(bookTsx, /payment_choice:\s*payFull \? "full" : "deposit"/);

  const apiTs = read('expo/lib/api.ts');
  assert.match(apiTs, /BOOKING_CLIENT_COLUMNS_LEGACY/);
  assert.match(apiTs, /payment_choice,amount_paid/);
  assert.match(apiTs, /\/payment_choice\|amount_paid\/i/);
});

test('admin cancellation sets status to cancelled without resetting to pending_deposit', () => {
  const adminBooking = read('expo/app/admin/booking.tsx');
  const adminOutcomes = read('expo/lib/admin-outcomes.ts');
  assert.match(adminBooking, /await admin\.setOutcome\(booking\.id,\s*outcome\)/);
  assert.match(
    adminOutcomes,
    /if \(outcome === "cancelled"\)\s*\{\s*return\s*\{\s*status:\s*"cancelled",\s*confirmed_by:\s*null,\s*confirmed_at:\s*null,\s*amount_paid:\s*0,?\s*\};/
  );
  assert.doesNotMatch(
    adminBooking,
    /patchBooking\(booking\.id,\s*\{\s*status:\s*"pending_deposit"/
  );
  assert.match(adminBooking, /buildConfirmPatch\(booking,\s*auth\.email\)/);
  assert.match(adminOutcomes, /amount_paid:\s*paidAmount/);
  assert.match(adminBooking, /Payment mode/);
});

test('create-booking-checkout reads app_booking_outcomes_json and keeps direct supabase-js import', () => {
  const fnSrc = read('supabase/functions/create-booking-checkout/index.ts');
  assert.match(fnSrc, /from\s+["']npm:@supabase\/supabase-js@2\.120\.1["']/);
  assert.match(fnSrc, /"app_booking_outcomes_json"/);
  assert.match(fnSrc, /outcomesJson:\s*settings\.app_booking_outcomes_json/);
});

test('legacy web renderClientBookings renders distinct status badges and restricts payment link to pending_deposit', () => {
  const studioJs = read('assets/studio.js');
  const start = studioJs.indexOf('function renderClientBookings(');
  assert.ok(start >= 0, 'renderClientBookings must exist in assets/studio.js');
  const snippet = studioJs.slice(start, start + 4600);

  for (const [status, label] of [
    ['confirmed', 'Confirmed'],
    ['completed', 'Completed'],
    ['cancelled', 'Cancelled'],
    ['no_show', 'No-show'],
    ['pending_deposit', 'Pending deposit'],
  ]) {
    assert.ok(
      snippet.includes(`${status}: { text: '${label}'`),
      `renderClientBookings must map ${status} to '${label}'`
    );
  }
  assert.match(snippet, /if \(row\.status === 'pending_deposit'\)\s*\{[\s\S]*?Complete deposit online/);
  assert.doesNotMatch(snippet, /if \(!isConfirmed\)\s*\{[\s\S]*?Complete deposit online/);
});
