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

async function openPage(chrome, { width = 390, height = 844, busyHandler } = {}) {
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

  // Intercept external Supabase/network calls so tests never touch live services
  await page.send('Fetch.enable', {
    patterns: [{ urlPattern: 'https://*', requestStage: 'Request' }],
  });

  page.on('Fetch.requestPaused', async (params) => {
    const { requestId, request } = params;
    try {
      if (request.url.includes('/rest/v1/rpc/booking_busy_intervals')) {
        const decision = busyHandler ? busyHandler(request) : { action: 'ok', body: '[]' };
        if (decision.action === 'abort') {
          await page.send('Fetch.failRequest', { requestId, errorReason: 'Failed' });
          return;
        }
        await page.send('Fetch.fulfillRequest', {
          requestId,
          responseCode: 200,
          responseHeaders: [
            { name: 'Content-Type', value: 'application/json' },
            { name: 'Access-Control-Allow-Origin', value: '*' },
            { name: 'Access-Control-Allow-Headers', value: '*' },
          ],
          body: Buffer.from(decision.body || '[]').toString('base64'),
        });
        return;
      }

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

      // Stub all other external calls (Supabase site_settings, fonts, maps, etc.)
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

let serverObj;
let chromeObj;

test.before(async () => {
  serverObj = await startStaticServer();
  chromeObj = await launchChrome();
});

test.after(async () => {
  if (chromeObj) await chromeObj.close();
  if (serverObj) serverObj.server.close();
});

test('Test 1: rejects invalid phone "abc", keeps #deposit-proof-step hidden, shows error, and focuses #book-phone', async () => {
  for (const viewport of [
    { name: 'phone-390', width: 390, height: 844 },
    { name: 'desktop-1440', width: 1440, height: 900 },
  ]) {
    const { page, dispose } = await openPage(chromeObj, viewport);
    try {
      await page.send('Page.navigate', { url: `${serverObj.baseUrl}/#book` });
      await page.waitFor(`document.querySelectorAll('#booking-calendar button[data-book-day]:not(:disabled)').length > 0`);

      // Select first available date and time slot
      await page.evaluate(`(() => {
        document.querySelector('#booking-calendar button[data-book-day]:not(:disabled)').click();
      })()`);
      await page.waitFor(`document.querySelectorAll('#booking-time-slots button[data-book-time]').length > 0`);
      await page.evaluate(`(() => {
        document.querySelector('#booking-time-slots button[data-book-time]').click();
        document.querySelector('#book-name').value = 'Test Client';
        document.querySelector('#book-email').value = 'test@example.com';
        document.querySelector('#book-phone').value = 'abc';
      })()`);

      // Submit via submit button click
      await page.evaluate(`document.querySelector('#book-request-submit').click()`);
      await new Promise((r) => setTimeout(r, 150));

      const invalidResult = await page.evaluate(`({
        depositHidden: document.querySelector('#deposit-proof-step').hidden,
        statusText: document.querySelector('#book-request-status').textContent.trim(),
        activeId: document.activeElement?.id || '',
        phoneValid: document.querySelector('#book-phone').validity.valid,
        inputMode: document.querySelector('#book-phone').getAttribute('inputmode'),
        ariaInvalid: document.querySelector('#book-phone').getAttribute('aria-invalid'),
        ariaDescribedBy: document.querySelector('#book-phone').getAttribute('aria-describedby'),
      })`);

      assert.equal(invalidResult.depositHidden, true, `${viewport.name}: #deposit-proof-step must stay hidden`);
      assert.equal(invalidResult.phoneValid, false, `${viewport.name}: "abc" must fail native validity`);
      assert.equal(invalidResult.inputMode, 'tel', `${viewport.name}: #book-phone must have inputmode="tel"`);
      assert.ok(invalidResult.statusText.length > 0, `${viewport.name}: #book-request-status must show an error`);
      assert.equal(invalidResult.activeId, 'book-phone', `${viewport.name}: focus must move to #book-phone`);
      assert.equal(invalidResult.ariaInvalid, 'true', `${viewport.name}: invalid #book-phone must set aria-invalid="true"`);
      assert.equal(invalidResult.ariaDescribedBy, 'book-request-status', `${viewport.name}: invalid #book-phone must set aria-describedby="book-request-status"`);

      // Editing #book-phone clears aria-invalid and aria-describedby
      const clearedAfterInput = await page.evaluate(`(() => {
        const el = document.querySelector('#book-phone');
        el.value = '12345';
        el.dispatchEvent(new Event('input', { bubbles: true }));
        return {
          ariaInvalid: el.getAttribute('aria-invalid'),
          ariaDescribedBy: el.getAttribute('aria-describedby'),
        };
      })()`);
      assert.equal(clearedAfterInput.ariaInvalid, null, `${viewport.name}: editing #book-phone must clear aria-invalid`);
      assert.equal(clearedAfterInput.ariaDescribedBy, null, `${viewport.name}: editing #book-phone must clear aria-describedby`);

      // Also verify JS submit guard when native validation is bypassed
      await page.evaluate(`(() => {
        document.querySelector('#book-phone').value = '12345';
        document.querySelector('#book-request-status').textContent = '';
        document.querySelector('#booking-request-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      })()`);
      await page.waitFor(`document.querySelector('#book-request-status').textContent.trim().length > 0`);

      const shortPhoneResult = await page.evaluate(`({
        depositHidden: document.querySelector('#deposit-proof-step').hidden,
        statusText: document.querySelector('#book-request-status').textContent.trim(),
        activeId: document.activeElement?.id || '',
        ariaInvalid: document.querySelector('#book-phone').getAttribute('aria-invalid'),
        ariaDescribedBy: document.querySelector('#book-phone').getAttribute('aria-describedby'),
      })`);
      assert.equal(shortPhoneResult.depositHidden, true, `${viewport.name}: short phone must not advance`);
      assert.ok(shortPhoneResult.statusText.length > 0, `${viewport.name}: short phone must show status error`);
      assert.equal(shortPhoneResult.activeId, 'book-phone', `${viewport.name}: short phone must focus #book-phone`);
      assert.equal(shortPhoneResult.ariaInvalid, 'true', `${viewport.name}: short phone must set aria-invalid="true"`);
      assert.equal(shortPhoneResult.ariaDescribedBy, 'book-request-status', `${viewport.name}: short phone must set aria-describedby="book-request-status"`);

      // Verify valid 10-digit and 11-digit US formats pass validity and advance to review step
      for (const validPhone of ['(555) 010-1234', '+1 555-010-1234', '5550101234']) {
        const isValid = await page.evaluate(`(() => {
          const el = document.querySelector('#book-phone');
          el.value = ${JSON.stringify(validPhone)};
          return el.validity.valid;
        })()`);
        assert.equal(isValid, true, `${viewport.name}: ${validPhone} should be accepted`);
      }

      // Submit with valid formatted phone and verify it advances to #deposit-proof-step
      await page.evaluate(`(() => {
        document.querySelector('#book-phone').value = '(555) 010-1234';
        document.querySelector('#book-request-submit').click();
      })()`);
      await page.waitFor(`document.querySelector('#deposit-proof-step').hidden === false`);
    } finally {
      await dispose();
    }
  }
});

test('Test 2: aborting booking_busy_intervals clears loading message, renders a working retry button, and preserves focus on retry', async () => {
  for (const viewport of [
    { name: 'phone-393', width: 393, height: 852 },
    { name: 'desktop-1440', width: 1440, height: 900 },
  ]) {
    let shouldAbort = true;
    let rpcCount = 0;

    const { page, dispose } = await openPage(chromeObj, {
      ...viewport,
      busyHandler() {
        rpcCount += 1;
        if (shouldAbort) return { action: 'abort' };
        return { action: 'ok', body: '[]' };
      },
    });

    try {
      await page.send('Page.navigate', { url: `${serverObj.baseUrl}/#book` });
      await page.waitFor(`document.querySelector('#booking-availability-status')?.textContent?.includes('could not load')`);

      const errorState = await page.evaluate(`({
        slotsText: document.querySelector('#booking-time-slots').textContent,
        hasRetryBtn: Boolean(document.querySelector('#booking-time-slots [data-retry-availability]')),
        overflowX: document.documentElement.scrollWidth > window.innerWidth,
      })`);

      assert.equal(
        errorState.slotsText.includes('Loading open start times…'),
        false,
        `${viewport.name}: #booking-time-slots must not remain stuck on "Loading open start times…"`
      );
      assert.equal(errorState.hasRetryBtn, true, `${viewport.name}: #booking-time-slots must render a retry button`);
      assert.equal(errorState.overflowX, false, `${viewport.name}: viewport must have no horizontal overflow`);

      // Press Enter on retry while RPC still fails — focus must return to [data-retry-availability], not document.body
      const failedRetryCount = rpcCount;
      await page.evaluate(`document.querySelector('#booking-time-slots [data-retry-availability]').focus()`);
      await page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
      await page.send('Input.dispatchKeyEvent', { type: 'char', text: '\r' });
      await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
      await page.waitFor(`Boolean(document.querySelector('#booking-time-slots [data-retry-availability]'))`);
      await new Promise((r) => setTimeout(r, 150));

      assert.ok(rpcCount > failedRetryCount, `${viewport.name}: Enter on retry button must re-trigger booking_busy_intervals RPC`);
      const retryFailFocus = await page.evaluate(`({
        isBody: document.activeElement === document.body,
        isRetry: Boolean(document.activeElement?.matches?.('#booking-time-slots [data-retry-availability]')),
      })`);
      assert.equal(retryFailFocus.isBody, false, `${viewport.name}: focus must not drop to document.body after failed retry`);
      assert.equal(retryFailFocus.isRetry, true, `${viewport.name}: focus must return to [data-retry-availability] after failed retry`);

      // Now allow the RPC to succeed and press Enter on the retry button — focus must move to a logical fallback, never document.body
      shouldAbort = false;
      const beforeCount = rpcCount;
      await page.evaluate(`document.querySelector('#booking-time-slots [data-retry-availability]').focus()`);
      await page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
      await page.send('Input.dispatchKeyEvent', { type: 'char', text: '\r' });
      await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
      await page.waitFor(`document.querySelectorAll('#booking-calendar button[data-book-day]:not(:disabled)').length > 0`);

      assert.ok(rpcCount > beforeCount, `${viewport.name}: Retry button must re-trigger booking_busy_intervals RPC`);
      const retrySuccessFocus = await page.evaluate(`({
        isBody: document.activeElement === document.body,
        hasDay: Boolean(document.activeElement?.dataset?.bookDay),
        hasMonth: Boolean(document.activeElement?.dataset?.month),
        isRefresh: document.activeElement?.id === 'retry-availability',
      })`);
      assert.equal(retrySuccessFocus.isBody, false, `${viewport.name}: focus must not drop to document.body after retry succeeds`);
      assert.ok(
        retrySuccessFocus.hasDay || retrySuccessFocus.hasMonth || retrySuccessFocus.isRefresh,
        `${viewport.name}: focus must move to an enabled day, month button, or #retry-availability after retry succeeds`
      );
    } finally {
      await dispose();
    }
  }
});

test('Test 3: submitting without a time moves focus off body and #book-request-status has role="alert"', async () => {
  for (const viewport of [
    { name: 'phone-390', width: 390, height: 844 },
    { name: 'desktop-1440', width: 1440, height: 900 },
  ]) {
    const { page, dispose } = await openPage(chromeObj, viewport);
    try {
      await page.send('Page.navigate', { url: `${serverObj.baseUrl}/#book` });
      await page.waitFor(`document.querySelectorAll('#booking-calendar button[data-book-day]:not(:disabled)').length > 0`);

      // Fill contact info with valid values, but do NOT select a date/time
      await page.evaluate(`(() => {
        document.querySelector('#book-name').value = 'Test Client';
        document.querySelector('#book-email').value = 'test@example.com';
        document.querySelector('#book-phone').value = '(555) 010-1234';
        document.querySelector('#book-request-submit').focus();
        document.querySelector('#book-request-submit').click();
      })()`);

      await page.waitFor(`document.querySelector('#book-request-status').textContent.trim().length > 0`);

      const focusState = await page.evaluate(`({
        isBodyFocused: document.activeElement === document.body,
        activeTag: document.activeElement?.tagName || '',
        activeAttrDay: document.activeElement?.dataset?.bookDay || '',
        activeId: document.activeElement?.id || '',
        statusRole: document.querySelector('#book-request-status').getAttribute('role'),
        statusText: document.querySelector('#book-request-status').textContent.trim(),
        depositHidden: document.querySelector('#deposit-proof-step').hidden,
      })`);

      assert.equal(focusState.statusRole, 'alert', `${viewport.name}: #book-request-status must have role="alert"`);
      assert.equal(focusState.isBodyFocused, false, `${viewport.name}: focus must not drop to document.body`);
      assert.equal(focusState.depositHidden, true, `${viewport.name}: #deposit-proof-step must stay hidden`);
      assert.ok(
        Boolean(focusState.activeAttrDay) || focusState.activeId === 'book-request-status',
        `${viewport.name}: focus should move to an enabled calendar day or #book-request-status (got tag=${focusState.activeTag}, id=${focusState.activeId})`
      );
    } finally {
      await dispose();
    }
  }
});
