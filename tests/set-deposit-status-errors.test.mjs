import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

function extractFunctionSource(source, fnName) {
  const asyncMarker = `async function ${fnName}(`;
  const syncMarker = `function ${fnName}(`;
  let start = source.indexOf(asyncMarker);
  if (start === -1) start = source.indexOf(syncMarker);
  assert.notEqual(start, -1, `Expected ${asyncMarker} or ${syncMarker} to exist in assets/studio.js`);
  const bodyOpen = source.indexOf(') {', start);
  const braceStart = bodyOpen !== -1 ? bodyOpen + 2 : source.indexOf('{', start);
  let depth = 0;
  for (let i = braceStart; i < source.length; i++) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}') {
      depth--;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error(`Could not find closing brace for ${fnName}`);
}

function buildSetDepositStatusHarness(fnSource, overrides = {}) {
  const state = {
    sb: overrides.sb !== undefined ? overrides.sb : null,
    session: overrides.session !== undefined ? overrides.session : { user: { email: 'admin@example.test' } },
    isAdminVerified: overrides.isAdminVerified !== undefined ? overrides.isAdminVerified : true,
    alertCalls: [],
    loadAdminBookingsCalls: 0,
  };

  const factory = new Function(
    'getState',
    `
    return async function runSetDepositStatus(row, confirm) {
      const s = getState();
      let sb = s.sb;
      let session = s.session;
      let isAdminVerified = s.isAdminVerified;
      const alert = (msg) => { s.alertCalls.push(String(msg)); };
      const loadAdminBookings = async () => { s.loadAdminBookingsCalls++; };
      ${fnSource}
      return await setDepositStatus(row, confirm);
    };
    `
  );

  return {
    state,
    run: factory(() => state),
  };
}

function findChromeBinary() {
  const candidates = [
    process.env.CHROME_PATH,
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean);
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  throw new Error('No Chrome/Chromium binary found for browser tests');
}

function startStaticServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const reqUrl = new URL(req.url, 'http://127.0.0.1');
      if (reqUrl.pathname === '/__deposit_harness.html') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Deposit Status Error Harness</title>
  <link rel="stylesheet" href="/assets/tokens.css">
  <link rel="stylesheet" href="/assets/booking-calendar.css">
</head>
<body>
  <section id="admin">
    <nav id="admin-tabs">
      <button type="button" class="admin-tab" data-admin-tab="home">Home</button>
      <button type="button" class="admin-tab" data-admin-tab="services">Services</button>
      <button type="button" class="admin-tab" data-admin-tab="photos">Photos</button>
      <button type="button" class="admin-tab" data-admin-tab="reviews">Reviews</button>
      <button type="button" class="admin-tab" data-admin-tab="setup">Setup</button>
    </nav>
    <div id="admin-panel-home" class="admin-panel on"></div>
    <div id="admin-panel-setup" class="admin-panel"></div>
  </section>
  <div id="dep-toast" class="dep-toast" role="status" aria-live="polite" hidden></div>
</body>
</html>`);
        return;
      }
      let filePath = path.join(ROOT, decodeURIComponent(reqUrl.pathname));
      if (filePath.endsWith(path.sep) || (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory())) {
        filePath = path.join(filePath, 'index.html');
      }
      if (!filePath.startsWith(ROOT) || !fs.existsSync(filePath)) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
      fs.createReadStream(filePath).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${port}` });
    });
  });
}

async function launchChrome() {
  const chromeBin = findChromeBinary();
  const proc = spawn(
    chromeBin,
    [
      '--headless=new',
      '--no-sandbox',
      '--disable-gpu',
      '--disable-dev-shm-usage',
      '--remote-debugging-port=0',
      'about:blank',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );

  const wsUrl = await new Promise((resolve, reject) => {
    let stderr = '';
    const timer = setTimeout(() => reject(new Error(`Chrome launch timeout. stderr: ${stderr}`)), 15000);
    proc.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
      const m = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m) {
        clearTimeout(timer);
        resolve(m[1]);
      }
    });
    proc.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Chrome exited early (${code}). stderr: ${stderr}`));
    });
  });

  const baseHttp = wsUrl.replace(/^ws:/, 'http:').replace(/\/devtools\/browser\/.*$/, '');
  return {
    proc,
    baseHttp,
    async close() {
      proc.kill('SIGTERM');
      await new Promise((r) => proc.once('exit', r));
    },
  };
}

class CDPPage {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 1;
    this.pending = new Map();
    this.exceptions = [];
    ws.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(`${msg.error.message} (${msg.error.code})`));
        else resolve(msg.result);
        return;
      }
      if (msg.method === 'Runtime.exceptionThrown') {
        const details = msg.params?.exceptionDetails;
        const text =
          details?.exception?.description ||
          details?.text ||
          'Unknown runtime exception';
        this.exceptions.push(text);
      }
    });
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(
        res.exceptionDetails.exception?.description ||
          res.exceptionDetails.text ||
          'Runtime.evaluate exception'
      );
    }
    return res.result?.value;
  }

  async close() {
    this.ws.close();
  }
}

async function openPage(baseHttp, url) {
  const targetRes = await fetch(`${baseHttp}/json/new?about:blank`, { method: 'PUT' });
  const target = await targetRes.json();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });
  const page = new CDPPage(ws);
  await page.send('Page.enable');
  await page.send('Runtime.enable');
  const loaded = new Promise((resolve) => {
    const onMsg = (event) => {
      const msg = JSON.parse(event.data);
      if (msg.method === 'Page.loadEventFired') {
        ws.removeEventListener('message', onMsg);
        resolve();
      }
    };
    ws.addEventListener('message', onMsg);
  });
  await page.send('Page.navigate', { url });
  await loaded;
  return page;
}

const studioSource = fs.readFileSync(path.join(ROOT, 'assets/studio.js'), 'utf8');
const setDepositStatusSrc = extractFunctionSource(studioSource, 'setDepositStatus');

test('assets/studio.js setDepositStatus does not call alert() and api.approve propagates rejections', () => {
  assert.doesNotMatch(setDepositStatusSrc, /\balert\s*\(/, 'setDepositStatus must not call alert()');
  assert.match(
    studioSource,
    /approve:\s*async\s+row\s*=>\s*\{\s*const\s+ok\s*=\s*await\s+setDepositStatus\(row,\s*true\);\s*renderAdminHome\(\);\s*return\s+ok;\s*\}/,
    'mountStudioDashboard api.approve must await setDepositStatus(row, true) without swallowing rejections'
  );
});

test('setDepositStatus throws sanitized sign-in error when sb, session, or admin verification is missing', async () => {
  const row = { id: 'bk-auth-1' };

  for (const [label, overrides] of [
    ['missing sb', { sb: null, session: { user: { email: 'admin@example.test' } }, isAdminVerified: true }],
    ['missing session', { sb: { from() { throw new Error('should not query'); } }, session: null, isAdminVerified: true }],
    ['unverified admin', { sb: { from() { throw new Error('should not query'); } }, session: { user: { email: 'admin@example.test' } }, isAdminVerified: false }],
  ]) {
    const { state, run } = buildSetDepositStatusHarness(setDepositStatusSrc, overrides);
    await assert.rejects(
      () => run(row, true),
      (err) => {
        assert.ok(err instanceof Error, `${label}: expected Error instance`);
        assert.equal(err.message, 'Sign in as an admin to update bookings.');
        return true;
      },
      `${label}: expected setDepositStatus to reject with sanitized admin sign-in error`
    );
    assert.deepEqual(state.alertCalls, [], `${label}: must never call alert()`);
    assert.equal(state.loadAdminBookingsCalls, 0, `${label}: must not reload bookings on auth failure`);
  }
});

test('setDepositStatus throws sanitized error without raw DB text when Supabase returns error', async () => {
  const rawDbMessage = 'ERROR 42501: permission denied for table bookings (policy rls_bookings_admin)';
  const sb = {
    from(table) {
      assert.equal(table, 'bookings');
      return {
        update() {
          return {
            async eq(col, id) {
              assert.equal(col, 'id');
              assert.equal(id, 'bk-err-1');
              return { error: { message: rawDbMessage } };
            },
          };
        },
      };
    },
  };

  const { state, run } = buildSetDepositStatusHarness(setDepositStatusSrc, { sb });
  await assert.rejects(
    () => run({ id: 'bk-err-1' }, true),
    (err) => {
      assert.ok(err instanceof Error);
      assert.equal(err.message, 'Could not update that booking right now. Please try again.');
      assert.doesNotMatch(err.message, /42501|permission denied|rls_bookings_admin|table bookings/i);
      return true;
    }
  );
  assert.deepEqual(state.alertCalls, [], 'setDepositStatus must never call alert()');
  assert.equal(state.loadAdminBookingsCalls, 0, 'must not call loadAdminBookings() when update fails');
});

test('setDepositStatus throws sanitized error without raw transport text when Supabase rejects', async () => {
  const sb = {
    from() {
      return {
        update() {
          return {
            async eq() {
              throw new TypeError('Failed to fetch https://internal-project.supabase.co/rest/v1/bookings');
            },
          };
        },
      };
    },
  };

  const { state, run } = buildSetDepositStatusHarness(setDepositStatusSrc, { sb });
  await assert.rejects(
    () => run({ id: 'bk-net-1' }, true),
    (err) => {
      assert.ok(err instanceof Error);
      assert.equal(err.message, 'Could not update that booking right now. Please try again.');
      assert.doesNotMatch(err.message, /Failed to fetch|supabase\.co|rest\/v1/i);
      return true;
    }
  );
  assert.deepEqual(state.alertCalls, [], 'setDepositStatus must never call alert()');
  assert.equal(state.loadAdminBookingsCalls, 0, 'must not call loadAdminBookings() on network rejection');
});

test('setDepositStatus updates bookings, calls loadAdminBookings, and returns true on success', async () => {
  const updates = [];
  const sb = {
    from(table) {
      return {
        update(patch) {
          return {
            async eq(col, id) {
              updates.push({ table, patch, col, id });
              return { error: null };
            },
          };
        },
      };
    },
  };

  const { state, run } = buildSetDepositStatusHarness(setDepositStatusSrc, { sb });
  const okConfirm = await run({ id: 'bk-ok-1' }, true);
  assert.equal(okConfirm, true);
  assert.equal(state.loadAdminBookingsCalls, 1);
  assert.deepEqual(state.alertCalls, []);
  assert.equal(updates[0].table, 'bookings');
  assert.equal(updates[0].col, 'id');
  assert.equal(updates[0].id, 'bk-ok-1');
  assert.equal(updates[0].patch.status, 'confirmed');
  assert.equal(updates[0].patch.confirmed_by, 'admin@example.test');
  assert.ok(typeof updates[0].patch.confirmed_at === 'string' && updates[0].patch.confirmed_at.length > 0);

  const okRevert = await run({ id: 'bk-ok-2' }, false);
  assert.equal(okRevert, true);
  assert.equal(state.loadAdminBookingsCalls, 2);
  assert.deepEqual(updates[1].patch, { status: 'pending_deposit', confirmed_by: null, confirmed_at: null });
});

test('setDepositStatus rejections propagate to #dep-toast and .calendar-detail-error without alert()', async () => {
  const todayPhoenix = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Phoenix',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());

  const { server, baseUrl } = await startStaticServer();
  const chrome = await launchChrome();
  try {
    const page = await openPage(chrome.baseHttp, `${baseUrl}/__deposit_harness.html`);
    try {
      const result = await page.eval(`(async () => {
        const { mountStudioDashboard } = await import(location.origin + '/assets/studio-dashboard.js');

        const alertCalls = [];
        window.alert = (msg) => { alertCalls.push(String(msg)); };

        let mode = 'db-error';
        let session = { user: { email: 'admin@example.test' } };
        let isAdminVerified = true;
        let renderCount = 0;
        let rows = [
          {
            id: 'bk-e2e-1',
            client_name: 'Jordan Sample',
            client_email: 'jordan.sample@example.test',
            client_phone: '555-0101',
            service_name: 'Starter Locs',
            deposit_amount: 50,
            status: 'pending_deposit',
            appointment_time: '${todayPhoenix}T18:00:00Z',
            notes: 'Synthetic test booking',
            proof_path: null,
            hair_photo_paths: [],
          },
        ];

        const sb = {
          from() {
            return {
              update(patch) {
                return {
                  async eq(col, id) {
                    if (mode === 'db-error') {
                      return { error: { message: 'ERROR 42501: relation bookings RLS violation' } };
                    }
                    if (mode === 'network-reject') {
                      throw new TypeError('Failed to fetch https://secret.supabase.co/rest/v1/bookings');
                    }
                    rows = rows.map((r) => (r.id === id ? { ...r, ...patch } : r));
                    return { error: null };
                  },
                };
              },
            };
          },
        };

        async function loadAdminBookings() {
          // bookings state already updated by mock sb on success
        }

        ${setDepositStatusSrc}

        let dashboard;
        function renderAdminHome() {
          renderCount++;
          dashboard.render({
            rows,
            profiles: [],
            services: [],
            settings: {},
            reviews: [],
            bookingsError: null,
            profilesError: null,
          });
        }

        dashboard = mountStudioDashboard({
          setTab() {},
          retryBookings: loadAdminBookings,
          retryProfiles() {},
          hours: () => ({ closed: false, text: '9 AM - 6 PM' }),
          approve: async (row) => {
            const ok = await setDepositStatus(row, true);
            renderAdminHome();
            return ok;
          },
          proof: async () => {},
          hair: async () => {},
          thumbnail: async () => '',
          servicePrice: () => 150,
        });

        renderAdminHome();
        const rendersAfterInit = renderCount;

        // 1. Overview Mark deposit paid fails with Supabase DB error -> #dep-toast shown, no alert, button re-enabled
        const overviewBtn = document.querySelector('#admin-panel-home [data-action="approve"]');
        overviewBtn.click();
        await new Promise((r) => setTimeout(r, 40));
        const toast = document.getElementById('dep-toast');
        const overviewErrorState = {
          toastHidden: toast.hidden,
          toastText: toast.textContent.trim(),
          buttonDisabled: overviewBtn.disabled,
          rendersDelta: renderCount - rendersAfterInit,
        };

        // 2. Studio Calendar Mark deposit paid fails with network rejection -> .calendar-detail-error shown with sanitized text
        mode = 'network-reject';
        const calRoot = document.getElementById('admin-panel-calendar');
        calRoot.querySelector('[data-day="${todayPhoenix}"]').click();
        calRoot.querySelector('.agenda-booking[data-booking="bk-e2e-1"]').click();
        calRoot.querySelector('[data-detail="approve"]').click();
        await new Promise((r) => setTimeout(r, 40));
        const calendarNetError = {
          text: calRoot.querySelector('.calendar-detail-error')?.textContent?.trim() || '',
          role: calRoot.querySelector('.calendar-detail-error')?.getAttribute('role') || '',
          buttonDisabled: calRoot.querySelector('[data-detail="approve"]')?.disabled ?? null,
        };

        // 3. Studio Calendar with missing admin verification -> sanitized sign-in error shown inline
        isAdminVerified = false;
        calRoot.querySelector('[data-detail="approve"]').click();
        await new Promise((r) => setTimeout(r, 40));
        const calendarAuthError = {
          text: calRoot.querySelector('.calendar-detail-error')?.textContent?.trim() || '',
          buttonDisabled: calRoot.querySelector('[data-detail="approve"]')?.disabled ?? null,
        };

        // 4. Restore admin verification + network success -> booking updates to confirmed and dashboard refreshes
        isAdminVerified = true;
        mode = 'ok';
        calRoot.querySelector('[data-detail="approve"]').click();
        await new Promise((r) => setTimeout(r, 40));
        const afterSuccess = {
          status: rows[0].status,
          detailText: calRoot.querySelector('#calendar-booking-detail')?.textContent?.trim() || '',
          errorEl: calRoot.querySelector('.calendar-detail-error'),
          rendersAfterSuccess: renderCount - rendersAfterInit,
        };

        return {
          alertCalls,
          overviewErrorState,
          calendarNetError,
          calendarAuthError,
          afterSuccess,
        };
      })()`);

      assert.deepEqual(page.exceptions, [], `Unexpected page exceptions: ${JSON.stringify(page.exceptions)}`);
      assert.deepEqual(result.alertCalls, [], 'window.alert must never be called');

      assert.equal(result.overviewErrorState.toastHidden, false, '#dep-toast must be visible after overview approve failure');
      assert.equal(result.overviewErrorState.toastText, 'Could not mark deposit paid. Please try again.');
      assert.equal(result.overviewErrorState.buttonDisabled, false, 'Overview approve button must re-enable after failure');
      assert.equal(result.overviewErrorState.rendersDelta, 0, 'renderAdminHome must not run when setDepositStatus rejects');

      assert.equal(result.calendarNetError.role, 'alert');
      assert.equal(result.calendarNetError.text, 'Could not update that booking right now. Please try again.');
      assert.doesNotMatch(result.calendarNetError.text, /Failed to fetch|supabase\.co|42501|RLS/i);
      assert.equal(result.calendarNetError.buttonDisabled, false, 'Calendar approve button must re-enable after failure');

      assert.equal(result.calendarAuthError.text, 'Sign in as an admin to update bookings.');
      assert.equal(result.calendarAuthError.buttonDisabled, false, 'Calendar approve button must re-enable after auth failure');

      assert.equal(result.afterSuccess.status, 'confirmed');
      assert.match(result.afterSuccess.detailText, /Deposit paid/);
      assert.equal(result.afterSuccess.errorEl, null);
      assert.ok(result.afterSuccess.rendersAfterSuccess > 0, 'Dashboard should re-render after successful approval');
    } finally {
      await page.close();
    }
  } finally {
    await chrome.close();
    server.close();
  }
});
