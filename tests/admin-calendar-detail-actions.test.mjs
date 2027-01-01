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

const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==';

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
      if (reqUrl.pathname === '/__harness.html') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Admin Calendar Harness</title>
  <link rel="stylesheet" href="/assets/tokens.css">
  <link rel="stylesheet" href="/assets/booking-calendar.css">
</head>
<body>
  <div id="admin">
    <div id="calendar-root"></div>
  </div>
  <dialog id="proof-dialog" aria-labelledby="proof-dialog-title">
    <div>
      <h3 id="proof-dialog-title">Hair photo (before)</h3>
      <form method="dialog"><button type="submit">Close</button></form>
    </div>
    <p id="proof-dialog-status"></p>
    <img id="proof-dialog-img" alt="Client hair photo" hidden>
    <div class="proof-dialog-thumbs" id="proof-dialog-thumbs"></div>
  </dialog>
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

const todayPhoenix = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Phoenix',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
}).format(new Date());
const [todayYear, todayMonth, todayDayNum] = todayPhoenix.split('-').map(Number);
const altDay = `${todayYear}-${String(todayMonth).padStart(2, '0')}-${String(todayDayNum === 1 ? 2 : todayDayNum - 1).padStart(2, '0')}`;

const SYNTHETIC_ROWS = [
  {
    id: 'bk-synthetic-1',
    client_name: 'Jordan Sample',
    client_email: 'jordan.sample@example.test',
    client_phone: '555-0101',
    service_name: 'Starter Locs',
    deposit_amount: 50,
    status: 'pending_deposit',
    appointment_time: `${todayPhoenix}T17:00:00Z`,
    notes: 'Synthetic booking with proof and hair photo',
    proof_path: '00000000-0000-0000-0000-000000000001/receipt.png',
    hair_photo_paths: ['00000000-0000-0000-0000-000000000001/hair-1.png'],
  },
  {
    id: 'bk-synthetic-2',
    client_name: 'Taylor Example',
    client_email: 'taylor.example@example.test',
    client_phone: '555-0102',
    service_name: 'Retwist',
    deposit_amount: 35,
    status: 'confirmed',
    appointment_time: `${todayPhoenix}T20:00:00Z`,
    notes: 'Second synthetic booking on same day',
    proof_path: null,
    hair_photo_paths: [],
  },
];

test('assets/studio.js wires openDepositProof into mountStudioDashboard', () => {
  const studioSource = fs.readFileSync(path.join(ROOT, 'assets/studio.js'), 'utf8');
  assert.match(studioSource, /async function openDepositProof\s*\(/, 'openDepositProof(row) must be defined in assets/studio.js');
  assert.match(studioSource, /mountStudioDashboard\s*\(\{[\s\S]*?\bproof\s*:\s*openDepositProof\b/, 'mountStudioDashboard must receive proof: openDepositProof');
  assert.match(studioSource, /from\(\s*['"]deposit-proofs['"]\s*\)\.createSignedUrl/, 'openDepositProof must sign URLs from the deposit-proofs bucket');
});

test('admin calendar detail actions: proof click, missing handler, rejecting hair/approve, and error clearing', async () => {
  const { server, baseUrl } = await startStaticServer();
  const chrome = await launchChrome();
  try {
    const page = await openPage(chrome.baseHttp, `${baseUrl}/__harness.html`);
    try {
      const result = await page.eval(`(async () => {
        const { mountAdminCalendar } = await import(location.origin + '/assets/admin-calendar.js');
        const root = document.getElementById('calendar-root');
        const rows = ${JSON.stringify(SYNTHETIC_ROWS)};
        const calls = [];
        let shouldRejectHair = true;
        let shouldRejectApprove = true;

        const api = {
          hours: () => ({ closed: false, text: '9 AM – 6 PM' }),
          proof: async (row) => { calls.push(['proof', row.id]); },
          hair: async (row) => {
            calls.push(['hair', row.id]);
            if (shouldRejectHair) throw new Error('Hair photo request failed');
          },
          approve: async (row) => {
            calls.push(['approve', row.id]);
            if (shouldRejectApprove) throw new Error('Deposit confirmation failed');
          },
        };

        const cal = mountAdminCalendar(root, api);
        cal.render(rows);

        // Select the day containing the synthetic bookings and open the first booking detail
        root.querySelector('[data-day="${todayPhoenix}"]').click();
        root.querySelector('.agenda-booking[data-booking="bk-synthetic-1"]').click();

        // 1. Click View deposit proof with proof handler wired
        root.querySelector('[data-detail="proof"]').click();
        await new Promise(r => setTimeout(r, 30));
        const afterProofText = root.querySelector('#calendar-booking-detail').textContent;

        // 2. Click View hair photo when api.hair rejects -> error rendered in #calendar-booking-detail
        root.querySelector('[data-detail="hair"]').click();
        await new Promise(r => setTimeout(r, 30));
        const hairErr = root.querySelector('#calendar-booking-detail [role="alert"]')?.textContent || '';

        // 3. Retry hair photo when it succeeds -> error clears
        shouldRejectHair = false;
        root.querySelector('[data-detail="hair"]').click();
        await new Promise(r => setTimeout(r, 30));
        const afterHairRetryAlert = root.querySelector('#calendar-booking-detail [role="alert"]')?.textContent || '';

        // 4. Click Mark deposit paid when api.approve rejects -> error rendered
        root.querySelector('[data-detail="approve"]').click();
        await new Promise(r => setTimeout(r, 30));
        const approveErr = root.querySelector('#calendar-booking-detail [role="alert"]')?.textContent || '';

        // 5. Selecting another booking clears stored error
        root.querySelector('.agenda-booking[data-booking="bk-synthetic-2"]').click();
        const afterBookingSwitchAlert = root.querySelector('#calendar-booking-detail [role="alert"]')?.textContent || '';

        // Re-select bk-synthetic-1, trigger error, then switch day -> clears error
        root.querySelector('.agenda-booking[data-booking="bk-synthetic-1"]').click();
        root.querySelector('[data-detail="approve"]').click();
        await new Promise(r => setTimeout(r, 30));
        const errBeforeDaySwitch = root.querySelector('#calendar-booking-detail [role="alert"]')?.textContent || '';
        root.querySelector('[data-day="${altDay}"]').click();
        root.querySelector('[data-day="${todayPhoenix}"]').click();
        root.querySelector('.agenda-booking[data-booking="bk-synthetic-1"]').click();
        const afterDaySwitchAlert = root.querySelector('#calendar-booking-detail [role="alert"]')?.textContent || '';

        // Trigger error, then switch month and back -> clears error
        root.querySelector('[data-detail="approve"]').click();
        await new Promise(r => setTimeout(r, 30));
        root.querySelector('[data-month="-1"]').click();
        root.querySelector('[data-month="1"]').click();
        root.querySelector('.agenda-booking[data-booking="bk-synthetic-1"]').click();
        const afterMonthSwitchAlert = root.querySelector('#calendar-booking-detail [role="alert"]')?.textContent || '';

        // 6. Missing handler callback (no api.proof) -> shows inline error without throwing
        root.innerHTML = '';
        const root2 = document.createElement('div');
        document.getElementById('admin').appendChild(root2);
        const calMissing = mountAdminCalendar(root2, {
          hours: () => ({ closed: false, text: '9 AM – 6 PM' }),
        });
        calMissing.render(rows);
        root2.querySelector('[data-day="${todayPhoenix}"]').click();
        root2.querySelector('.agenda-booking[data-booking="bk-synthetic-1"]').click();
        root2.querySelector('[data-detail="proof"]').click();
        await new Promise(r => setTimeout(r, 30));
        const missingHandlerErr = root2.querySelector('#calendar-booking-detail [role="alert"]')?.textContent || '';

        return {
          calls,
          afterProofText,
          hairErr,
          afterHairRetryAlert,
          approveErr,
          afterBookingSwitchAlert,
          errBeforeDaySwitch,
          afterDaySwitchAlert,
          afterMonthSwitchAlert,
          missingHandlerErr,
        };
      })()`);

      assert.deepEqual(
        page.exceptions,
        [],
        `Expected zero uncaught runtime exceptions / unhandled rejections, got: ${JSON.stringify(page.exceptions)}`
      );
      assert.ok(result.calls.some(([action, id]) => action === 'proof' && id === 'bk-synthetic-1'), 'Expected api.proof to be called');
      assert.match(result.hairErr, /Hair photo request failed/, 'Expected hair rejection message inside #calendar-booking-detail');
      assert.equal(result.afterHairRetryAlert, '', 'Expected error to clear on successful retry');
      assert.match(result.approveErr, /Deposit confirmation failed/, 'Expected approve rejection message inside #calendar-booking-detail');
      assert.equal(result.afterBookingSwitchAlert, '', 'Expected error to clear when selecting another booking');
      assert.match(result.errBeforeDaySwitch, /Deposit confirmation failed/);
      assert.equal(result.afterDaySwitchAlert, '', 'Expected error to clear when selecting another day');
      assert.equal(result.afterMonthSwitchAlert, '', 'Expected error to clear when switching month');
      assert.match(result.missingHandlerErr, /unavailable|proof/i, 'Expected inline error when handler callback is missing');
    } finally {
      await page.close();
    }
  } finally {
    await chrome.close();
    server.close();
  }
});

test('openDepositProof handles admin guard, missing path, inline data URLs, signed URLs, failures, and dialog reset', async () => {
  const studioSource = fs.readFileSync(path.join(ROOT, 'assets/studio.js'), 'utf8');
  const buildFetchErrorBoxSrc = extractFunctionSource(studioSource, 'buildFetchErrorBox');
  const clearFetchErrorSrc = extractFunctionSource(studioSource, 'clearFetchError');
  const renderFetchErrorSrc = extractFunctionSource(studioSource, 'renderFetchError');
  const openHairSrc = extractFunctionSource(studioSource, 'openHairPhotos');
  const openProofSrc = extractFunctionSource(studioSource, 'openDepositProof');

  const { server, baseUrl } = await startStaticServer();
  const chrome = await launchChrome();
  try {
    const page = await openPage(chrome.baseHttp, `${baseUrl}/__harness.html`);
    try {
      const result = await page.eval(`(async () => {
        const $ = (sel) => document.querySelector(sel);
        const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
        const TINY = ${JSON.stringify(TINY_PNG_DATA_URL)};
        let session = null;
        let isAdminVerified = false;
        let signedCalls = [];
        let signedMode = 'ok';
        let sb = {
          storage: {
            from(bucket) {
              return {
                async createSignedUrl(p, ttl) {
                  signedCalls.push({ bucket, p, ttl });
                  if (signedMode === 'error') return { data: null, error: { message: 'Signed URL expired' } };
                  if (signedMode === 'throw') throw new Error('Network failure');
                  if (signedMode === 'empty') return { data: {}, error: null };
                  return { data: { signedUrl: TINY }, error: null };
                },
              };
            },
          },
        };

        ${buildFetchErrorBoxSrc}
        ${clearFetchErrorSrc}
        ${renderFetchErrorSrc}
        ${openHairSrc}
        ${openProofSrc}

        const dlg = $('#proof-dialog');
        const img = $('#proof-dialog-img');
        const st = $('#proof-dialog-status');
        const title = $('#proof-dialog-title');
        const thumbs = $('#proof-dialog-thumbs');

        // 1. Unverified admin session
        await openDepositProof({
          client_name: 'Jordan Sample',
          service_name: 'Starter Locs',
          deposit_amount: 50,
          proof_path: '00000000-0000-0000-0000-000000000001/receipt.png',
        });
        const unverified = {
          title: title.textContent,
          status: st.textContent,
          hidden: img.hidden,
          alt: img.alt,
          signedCount: signedCalls.length,
        };

        // Enable verified admin session
        session = { user: { email: 'admin@example.test' } };
        isAdminVerified = true;

        // 2. Open hair photos with 2 thumbnails first to verify switching resets thumbs/title/alt
        await openHairPhotos({
          client_name: 'Jordan Sample',
          service_name: 'Starter Locs',
          hair_photo_paths: [TINY, TINY],
        });
        const hairState = {
          title: title.textContent,
          alt: img.alt,
          thumbCount: thumbs.children.length,
          hidden: img.hidden,
        };

        // 3. Switch to deposit proof with signed URL
        await openDepositProof({
          client_name: 'Jordan Sample',
          service_name: 'Starter Locs',
          deposit_amount: 50,
          proof_path: '00000000-0000-0000-0000-000000000001/receipt.png',
        });
        const signedState = {
          title: title.textContent,
          status: st.textContent,
          alt: img.alt,
          hidden: img.hidden,
          thumbCount: thumbs.children.length,
          srcPrefix: img.src.slice(0, 22),
          lastCall: signedCalls[signedCalls.length - 1],
        };

        // 4. Switch back to hair photos and verify alt & title reset
        await openHairPhotos({
          client_name: 'Jordan Sample',
          service_name: 'Starter Locs',
          hair_photo_paths: [TINY],
        });
        const hairResetState = {
          title: title.textContent,
          alt: img.alt,
        };

        // 5. Missing proof_path
        await openDepositProof({
          client_name: 'Jordan Sample',
          service_name: 'Starter Locs',
          proof_path: '',
        });
        const missingPath = {
          status: st.textContent,
          hidden: img.hidden,
        };

        // 6. Inline data:image/ proof string
        const callsBeforeInline = signedCalls.length;
        await openDepositProof({
          client_name: 'Jordan Sample',
          service_name: 'Starter Locs',
          deposit_amount: 50,
          proof_path: TINY,
        });
        const inlineState = {
          hidden: img.hidden,
          srcPrefix: img.src.slice(0, 22),
          signedDelta: signedCalls.length - callsBeforeInline,
        };

        // 7. Signed URL API error
        signedMode = 'error';
        await openDepositProof({
          client_name: 'Jordan Sample',
          service_name: 'Starter Locs',
          proof_path: '00000000-0000-0000-0000-000000000001/expired.png',
        });
        const errorState = {
          status: st.textContent,
          hidden: img.hidden,
        };

        // 8. Signed URL thrown exception
        signedMode = 'throw';
        await openDepositProof({
          client_name: 'Jordan Sample',
          service_name: 'Starter Locs',
          proof_path: '00000000-0000-0000-0000-000000000001/broken.png',
        });
        const throwState = {
          status: st.textContent,
          hidden: img.hidden,
        };

        return {
          unverified,
          hairState,
          signedState,
          hairResetState,
          missingPath,
          inlineState,
          errorState,
          throwState,
        };
      })()`);

      assert.deepEqual(
        page.exceptions,
        [],
        `Expected zero uncaught runtime exceptions / unhandled rejections, got: ${JSON.stringify(page.exceptions)}`
      );
      assert.equal(result.unverified.hidden, true);
      assert.equal(result.unverified.signedCount, 0, 'Unverified admin must not sign deposit-proofs URLs');
      assert.match(result.unverified.status, /admin|sign in/i);

      assert.equal(result.hairState.thumbCount, 2);
      assert.equal(result.hairState.alt, 'Client hair photo');

      assert.equal(result.signedState.title, 'Deposit proof');
      assert.equal(result.signedState.alt, 'Client deposit proof');
      assert.equal(result.signedState.hidden, false);
      assert.equal(result.signedState.thumbCount, 0, 'Switching from hair photos to deposit proof must clear thumbnails');
      assert.equal(result.signedState.lastCall.bucket, 'deposit-proofs');
      assert.equal(result.signedState.lastCall.p, '00000000-0000-0000-0000-000000000001/receipt.png');

      assert.equal(result.hairResetState.title, 'Hair photo (before)');
      assert.equal(result.hairResetState.alt, 'Client hair photo');

      assert.equal(result.missingPath.hidden, true);
      assert.match(result.missingPath.status, /no deposit proof/i);

      assert.equal(result.inlineState.hidden, false);
      assert.equal(result.inlineState.signedDelta, 0, 'Inline data:image/ proof should not call createSignedUrl');

      assert.equal(result.errorState.hidden, true);
      assert.match(result.errorState.status, /Signed URL expired|Could not load deposit proof/i);

      assert.equal(result.throwState.hidden, true);
      assert.match(result.throwState.status, /Network failure|Could not load deposit proof/i);
    } finally {
      await page.close();
    }
  } finally {
    await chrome.close();
    server.close();
  }
});
