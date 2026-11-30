import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const { studioOverview } = await import('data:text/javascript;base64,' + readFileSync(new URL('../assets/studio-overview.js', import.meta.url)).toString('base64'));
const now = Date.parse('2026-11-30T00:00:00Z');
const past = '2026-11-20T00:00:00Z', future = '2026-12-20T00:00:00Z';
const rows = [
  {id:'1',user_id:'u',client_name:'Client',status:'confirmed',deposit_amount:20,appointment_time:past},
  {id:'2',user_id:'u',status:'confirmed',deposit_amount:'30',appointment_time:past},
  {id:'3',user_id:'u',status:'pending_deposit',deposit_amount:50,appointment_time:future,hair_photo_paths:['private/photo']},
  {id:'4',client_email:'new@example.com',status:'pending_deposit',deposit_amount:20,appointment_time:future},
  {id:'5',client_email:'cancel@example.com',status:'cancelled',deposit_amount:900,appointment_time:future}
];
const m = studioOverview(rows, [{user_id:'u',full_name:'Profile Name',phone:'555'}], [{status:'approved',rating:4},{status:'pending',rating:1},{source:'glossgenius_import',rating:5}], now);
assert.equal(m.collected,50); assert.equal(m.outstanding,70); assert.equal(m.upcoming.length,2); assert.equal(m.ready,1);
assert.equal(m.repeat,1); assert.equal(m.clients.length,3); assert.equal(m.clients.find(c => c.key==='u').visits,2); assert.equal(m.rating,4.5);
const paid = studioOverview(rows.map(r => r.id==='3' ? {...r,status:'confirmed'} : r),[],[],now);
assert.equal(paid.collected,100); assert.equal(paid.outstanding,20);
const empty = studioOverview([],[],[],now); assert.equal(empty.rating,null); assert.equal(empty.clients.length,0); assert.equal(empty.ready,0);
console.log('PASS: deposits, cancellation exclusion, upcoming dates, photo readiness, profile joins, repeat visits, published ratings, approval recalculation, empty states');
