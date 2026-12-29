import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const calendarMod = await import(
  'data:text/javascript;base64,' +
    fs.readFileSync(path.join(ROOT, 'assets/booking-calendar.js')).toString('base64')
);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
};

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
    this.listeners = new Map();
    ws.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(`${msg.error.message} (${msg.error.code})`));
        else resolve(msg.result);
      } else if (msg.method) {
        const cbs = this.listeners.get(msg.method) || [];
        for (const cb of cbs) cb(msg.params);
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

  on(method, cb) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(cb);
  }

  async evaluate(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text || 'Evaluation error');
    }
    return res.result?.value;
  }

  async waitFor(predicateJs, timeoutMs = 10000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const ok = await this.evaluate(`Boolean(${predicateJs})`);
      if (ok) return;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error(`Timed out waiting for: ${predicateJs}`);
  }

  async close() {
    this.ws.close();
  }
}

async function openPage(chrome, { width = 390, height = 844, bookingSettings = { enabled: true, noticeHours: 4, windowDays: 14 } } = {}) {
  const targetRes = await fetch(`${chrome.baseHttp}/json/new?about:blank`, { method: 'PUT' });
  const target = await targetRes.json();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });
  const page = new CDPPage(ws);

  await page.send('Page.enable');
  await page.send('Runtime.enable');
  await page.send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: width < 768,
  });

  await page.send('Fetch.enable', {
    patterns: [{ urlPattern: 'https://*', requestStage: 'Request' }],
  });

  const siteSettingsBody = JSON.stringify([
    { key: 'booking_settings_json', value: JSON.stringify(bookingSettings) },
  ]);

  page.on('Fetch.requestPaused', async (params) => {
    const { requestId, request } = params;
    try {
      if (request.method === 'OPTIONS') {
        await page.send('Fetch.fulfillRequest', {
          requestId,
          responseCode: 204,
          responseHeaders: [
            { name: 'Access-Control-Allow-Origin', value: '*' },
            { name: 'Access-Control-Allow-Headers', value: '*' },
            { name: 'Access-Control-Allow-Methods', value: 'GET,POST,OPTIONS' },
          ],
          body: '',
        });
        return;
      }

      if (request.url.includes('/rest/v1/site_settings')) {
        await page.send('Fetch.fulfillRequest', {
          requestId,
          responseCode: 200,
          responseHeaders: [
            { name: 'Content-Type', value: 'application/json' },
            { name: 'Access-Control-Allow-Origin', value: '*' },
            { name: 'Access-Control-Allow-Headers', value: '*' },
          ],
          body: Buffer.from(siteSettingsBody).toString('base64'),
        });
        return;
      }

      if (request.url.includes('supabase.co')) {
        await page.send('Fetch.fulfillRequest', {
          requestId,
          responseCode: 200,
          responseHeaders: [
            { name: 'Content-Type', value: 'application/json' },
            { name: 'Access-Control-Allow-Origin', value: '*' },
            { name: 'Access-Control-Allow-Headers', value: '*' },
          ],
          body: Buffer.from('[]').toString('base64'),
        });
        return;
      }

      await page.send('Fetch.failRequest', { requestId, errorReason: 'Aborted' });
    } catch {
      // Ignore if target closed while request was in flight
    }
  });

  return {
    page,
    async dispose() {
      await page.close();
      await fetch(`${chrome.baseHttp}/json/close/${target.id}`).catch(() => {});
    },
  };
}

test('availableSlots and openSlots enforce noticeHours boundary in Phoenix time', () => {
  // 2026-12-28 19:38 MST (-07:00) -> 20:00 is 22 minutes away (must be excluded under 4h notice)
  const nowEvening = Date.parse('2026-12-28T19:38:00-07:00');
  const hours = { startMin: 480, endMin: 1410 }; // 08:00 to 23:30
  const rules = { noticeHours: 4, windowDays: 60 };

  const eveningSlots = calendarMod.availableSlots('2026-12-28', hours, 120, [], nowEvening, undefined, rules);
  assert.equal(eveningSlots.includes('20:00'), false, '20:00 slot 22 minutes away must be excluded under 4h notice');
  assert.equal(eveningSlots.length, 0, 'No 2-hour slots remain on 2026-12-28 after 19:38 + 4h');

  // 2026-12-28 10:00 MST -> 4h notice cutoff is 14:00 MST
  const nowMorning = Date.parse('2026-12-28T10:00:00-07:00');
  const morningSlots = calendarMod.openSlots('2026-12-28', hours, 120, [], nowMorning, undefined, rules).map((s) => s.time);
  assert.equal(morningSlots.includes('13:30'), false, '13:30 slot (3.5h away) must be excluded');
  assert.equal(morningSlots.includes('14:00'), true, '14:00 slot (exactly 4h away) must be included');
  assert.equal(morningSlots.includes('14:30'), true, '14:30 slot (4.5h away) must be included');
});

test('availableSlots and openSlots enforce windowDays cutoff in Phoenix time', () => {
  const now = Date.parse('2026-12-28T10:00:00-07:00');
  const hours = { startMin: 480, endMin: 1080 };
  const rules = { noticeHours: 4, windowDays: 60 };

  // 2026-12-28 + 60 days = 2027-02-26 (inside window); 2027-02-27 is 61 days ahead (outside window)
  const onCutoff = calendarMod.openSlots('2027-02-26', hours, 120, [], now, undefined, rules);
  const pastCutoff = calendarMod.openSlots('2027-02-27', hours, 120, [], now, undefined, rules);
  assert.ok(onCutoff.length > 0, 'Date exactly windowDays ahead must have open slots');
  assert.equal(pastCutoff.length, 0, 'Date beyond windowDays must return empty slots');

  // Backwards compatibility: omitting rules still works without upper window restriction
  const unrestricted = calendarMod.openSlots('2027-06-15', hours, 120, [], now);
  assert.ok(unrestricted.length > 0, 'Omitting rules preserves unrestricted future slot generation');
});

test('calendarMarkup clamps client navigation to maxMonth while keeping admin = true unrestricted', () => {
  const renderDay = (day) => `<button data-day="${day}">${day}</button>`;

  const atLimit = calendarMod.calendarMarkup('2027-02', '', renderDay, false, '2027-02');
  assert.match(atLimit, /data-month="1"[^>]*disabled/, 'Client Next month button must be disabled at maxMonth');

  const beforeLimit = calendarMod.calendarMarkup('2027-01', '', renderDay, false, '2027-02');
  assert.doesNotMatch(beforeLimit, /data-month="1"[^>]*disabled/, 'Client Next month button must be enabled before maxMonth');

  const adminFarFuture = calendarMod.calendarMarkup('2029-05', '', renderDay, true, '2027-02');
  assert.doesNotMatch(adminFarFuture, /data-month="-1"[^>]*disabled/, 'Admin Previous month button must stay enabled');
  assert.doesNotMatch(adminFarFuture, /data-month="1"[^>]*disabled/, 'Admin Next month button must stay enabled');
});

test('SQL migration and matching rollback enforce noticeHours and windowDays and expose booking_settings_json', () => {
  const migrationsDir = path.join(ROOT, 'supabase/migrations');
  const rollbacksDir = path.join(ROOT, 'supabase/rollbacks');
  const migFiles = fs.readdirSync(migrationsDir).filter((f) => /^\d{14}_.*notice.*window.*\.sql$/i.test(f));
  const rbFiles = fs.readdirSync(rollbacksDir).filter((f) => /^\d{14}_undo_.*notice.*window.*\.sql$/i.test(f));

  assert.equal(migFiles.length, 1, 'Expected exactly one 14-digit timestamped notice/window migration');
  assert.equal(rbFiles.length, 1, 'Expected exactly one 14-digit timestamped matching rollback');

  const migSql = fs.readFileSync(path.join(migrationsDir, migFiles[0]), 'utf8');
  const rbSql = fs.readFileSync(path.join(rollbacksDir, rbFiles[0]), 'utf8');

  // Migration checks
  assert.match(migSql, /create or replace function public\.validate_booking_schedule\(\)/i);
  assert.match(migSql, /booking_settings_json/);
  assert.match(migSql, /TG_OP\s*=\s*'INSERT'\s+or\s+new\.appointment_time\s+is\s+distinct\s+from\s+old\.appointment_time/i);
  assert.match(migSql, /America\/Phoenix/);
  assert.match(migSql, /greatest\(1,\s*least\(72/i);
  assert.match(migSql, /greatest\(7,\s*least\(180/i);
  assert.match(migSql, /revoke all on function public\.validate_booking_schedule\(\) from public,\s*anon,\s*authenticated/i);
  assert.match(migSql, /create policy "site_settings_public_read" on public\.site_settings/i);
  assert.match(migSql, /'booking_settings_json'/);
  assert.match(migSql, /OR public\.is_studio_admin\(\)/i);
  const migNoComments = migSql.replace(/--.*$/gm, '');
  assert.equal(migNoComments.includes("'app_decisions_json'"), false, 'Migration must not expose app_decisions_json');

  // Rollback checks
  assert.match(rbSql, /create or replace function public\.validate_booking_schedule\(\)/i);
  assert.match(rbSql, /revoke all on function public\.validate_booking_schedule\(\) from public,\s*anon,\s*authenticated/i);
  assert.match(rbSql, /create policy "site_settings_public_read" on public\.site_settings/i);
  const rbNoComments = rbSql.replace(/--.*$/gm, '');
  assert.equal(rbNoComments.includes("'booking_settings_json'"), false, 'Rollback must remove booking_settings_json from public read policy');
});

test('Browser E2E: #book enforces noticeHours, windowDays, maxMonth clamping, and plain validation errors on phone and desktop', async () => {
  const serverObj = await startStaticServer();
  const chromeObj = await launchChrome();
  try {
    for (const viewport of [
      { name: 'phone-390', width: 390, height: 844 },
      { name: 'desktop-1280', width: 1280, height: 800 },
    ]) {
      const { page, dispose } = await openPage(chromeObj, {
        ...viewport,
        bookingSettings: { enabled: true, noticeHours: 72, windowDays: 14 },
      });
      try {
        await page.send('Page.navigate', { url: `${serverObj.baseUrl}/#book` });
        await page.waitFor(`document.querySelector('#booking-availability-status')?.textContent?.includes('Choose an open date')`);

        // Verify no horizontal overflow on 390px phone or 1280px desktop
        const overflow = await page.evaluate(`document.documentElement.scrollWidth > window.innerWidth`);
        assert.equal(overflow, false, `${viewport.name}: must have no horizontal overflow`);

        // Click Next month until disabled and confirm navigation stops within 2 months (14-day window)
        const navResult = await page.evaluate(`(async () => {
          let clicks = 0;
          while (clicks < 5) {
            const nextBtn = document.querySelector('#booking-calendar button[data-month="1"]');
            if (!nextBtn || nextBtn.disabled) break;
            nextBtn.click();
            clicks += 1;
            await new Promise(r => setTimeout(r, 150));
          }
          const nextBtn = document.querySelector('#booking-calendar button[data-month="1"]');
          return { clicks, nextDisabled: Boolean(nextBtn?.disabled) };
        })()`);
        assert.equal(navResult.nextDisabled, true, `${viewport.name}: Next month must disable at windowDays maxMonth`);
        assert.ok(navResult.clicks <= 1, `${viewport.name}: 14-day window should allow at most 1 month advance (got ${navResult.clicks})`);

        // Submit an out-of-window date (>14 days ahead) and verify plain error message
        await page.evaluate(`(() => {
          document.querySelector('#book-date').value = '2028-06-15';
          document.querySelector('#book-time').value = '12:00';
          document.querySelector('#book-name').value = 'Test Client';
          document.querySelector('#book-email').value = 'client@example.com';
          document.querySelector('#book-phone').value = '(555) 555-0100';
          document.querySelector('#booking-request-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        })()`);
        await page.waitFor(`document.querySelector('#book-request-status').textContent.trim().length > 0`);

        const outOfWindowRes = await page.evaluate(`({
          status: document.querySelector('#book-request-status').textContent.trim(),
          depositHidden: document.querySelector('#deposit-proof-step').hidden,
        })`);
        assert.equal(outOfWindowRes.depositHidden, true, `${viewport.name}: out-of-window date must not advance`);
        assert.match(outOfWindowRes.status, /14 days/i, `${viewport.name}: out-of-window error must mention 14 days (got: ${outOfWindowRes.status})`);

        // Submit a future time inside noticeHours (using 72h notice check via next non-Tuesday at 12:00 MST)
        await page.evaluate(`(() => {
          document.querySelector('#book-request-status').textContent = '';
          const now = Date.now();
          const fmt = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Phoenix', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
          let candidate = fmt(now + 86400000);
          if (new Date(candidate + 'T12:00:00Z').getUTCDay() === 2) candidate = fmt(now + 2 * 86400000);
          document.querySelector('#book-date').value = candidate;
          document.querySelector('#book-time').value = '12:00';
          document.querySelector('#booking-request-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        })()`);
        await page.waitFor(`document.querySelector('#book-request-status').textContent.trim().length > 0`);

        const noticeRes = await page.evaluate(`({
          status: document.querySelector('#book-request-status').textContent.trim(),
          depositHidden: document.querySelector('#deposit-proof-step').hidden,
        })`);
        assert.equal(noticeRes.depositHidden, true, `${viewport.name}: within-noticeHours time must not advance`);
        assert.match(noticeRes.status, /72 hours notice/i, `${viewport.name}: within-noticeHours error must mention 72 hours notice (got: ${noticeRes.status})`);

        // Pick an open date & time within the 14-day window (stepping back if needed) and confirm valid submission still advances
        await page.evaluate(`(async () => {
          document.querySelector('#book-request-status').textContent = '';
          if (!document.querySelector('#booking-calendar button[data-book-day]:not(:disabled)')) {
            const prevBtn = document.querySelector('#booking-calendar button[data-month="-1"]');
            if (prevBtn && !prevBtn.disabled) prevBtn.click();
          }
        })()`);
        await page.waitFor(`document.querySelectorAll('#booking-calendar button[data-book-day]:not(:disabled)').length > 0`);
        await page.evaluate(`(() => {
          document.querySelector('#booking-calendar button[data-book-day]:not(:disabled)').click();
        })()`);
        await page.waitFor(`document.querySelectorAll('#booking-time-slots button[data-book-time]').length > 0`);
        await page.evaluate(`(() => {
          document.querySelector('#booking-time-slots button[data-book-time]').click();
          document.querySelector('#book-request-submit').click();
        })()`);
        await page.waitFor(`document.querySelector('#deposit-proof-step').hidden === false`);
      } finally {
        await dispose();
      }
    }
  } finally {
    await chromeObj.close();
    serverObj.server.close();
  }
});
