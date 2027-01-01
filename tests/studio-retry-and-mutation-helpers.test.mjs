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

const FAKE_USER = {
  id: '00000000-0000-4000-8000-000000000042',
  email: 'alex.sample@example.test',
  aud: 'authenticated',
  role: 'authenticated',
  user_metadata: { full_name: 'Alex Rivera', phone: '555-0142' },
};

const FAKE_SESSION = {
  access_token: 'mock-access-token',
  refresh_token: 'mock-refresh-token',
  expires_in: 3600,
  expires_at: Math.floor(Date.now() / 1000) + 3600,
  token_type: 'bearer',
  user: FAKE_USER,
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
      await new Promise((r) => setTimeout(r, 40));
    }
    throw new Error(`Timed out waiting for: ${predicateJs}`);
  }

  async close() {
    this.ws.close();
  }
}

const CORS_HEADERS = [
  { name: 'Content-Type', value: 'application/json' },
  { name: 'Access-Control-Allow-Origin', value: '*' },
  { name: 'Access-Control-Allow-Headers', value: '*' },
  { name: 'Access-Control-Allow-Methods', value: 'GET,POST,PATCH,PUT,DELETE,OPTIONS' },
];

async function openMockedPage(chrome, { width = 390, height = 844, routeHandler } = {}) {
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

  await page.send('Page.addScriptToEvaluateOnNewDocument', {
    source: `
      try {
        localStorage.setItem('faith-studio-auth', ${JSON.stringify(JSON.stringify(FAKE_SESSION))});
      } catch {}
    `,
  });

  await page.send('Fetch.enable', {
    patterns: [{ urlPattern: 'https://*', requestStage: 'Request' }],
  });

  page.on('Fetch.requestPaused', async (params) => {
    const { requestId, request } = params;
    try {
      if (request.method === 'OPTIONS') {
        await page.send('Fetch.fulfillRequest', {
          requestId,
          responseCode: 204,
          responseHeaders: CORS_HEADERS,
          body: '',
        });
        return;
      }

      if (request.url.includes('supabase.co')) {
        if (request.url.includes('/auth/v1/user')) {
          await page.send('Fetch.fulfillRequest', {
            requestId,
            responseCode: 200,
            responseHeaders: CORS_HEADERS,
            body: Buffer.from(JSON.stringify(FAKE_USER)).toString('base64'),
          });
          return;
        }
        if (request.url.includes('/rest/v1/rpc/is_studio_admin')) {
          await page.send('Fetch.fulfillRequest', {
            requestId,
            responseCode: 200,
            responseHeaders: CORS_HEADERS,
            body: Buffer.from('true').toString('base64'),
          });
          return;
        }

        const decision = routeHandler ? await routeHandler(request) : null;
        if (decision) {
          if (decision.action === 'abort') {
            await page.send('Fetch.failRequest', { requestId, errorReason: 'Failed' });
            return;
          }
          await page.send('Fetch.fulfillRequest', {
            requestId,
            responseCode: decision.status || 200,
            responseHeaders: CORS_HEADERS,
            body: Buffer.from(
              typeof decision.body === 'string' ? decision.body : JSON.stringify(decision.body ?? [])
            ).toString('base64'),
          });
          return;
        }

        await page.send('Fetch.fulfillRequest', {
          requestId,
          responseCode: 200,
          responseHeaders: CORS_HEADERS,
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
    async close() {
      await page.close();
      await fetch(`${chrome.baseHttp}/json/close/${target.id}`, { method: 'PUT' }).catch(() => {});
    },
  };
}

test('My Account: all 3 fetches render Retry alerts (including non-PGRST205 profile errors) and client photo Remove handles errors', async () => {
  const { server, baseUrl } = await startStaticServer();
  const chrome = await launchChrome();

  const state = {
    failClientPhotos: true,
    failClientBookings: true,
    failClientProfile: true,
    removePhotoMode: 'error', // 'error' | 'abort' | 'ok'
  };

  const handle = await openMockedPage(chrome, {
    width: 390,
    height: 844,
    routeHandler(req) {
      const u = req.url;
      if (u.includes('/rest/v1/client_photos')) {
        if (req.method === 'DELETE') {
          if (state.removePhotoMode === 'abort') return { action: 'abort' };
          if (state.removePhotoMode === 'error') {
            return { status: 500, body: { message: 'Delete photo failed', code: '500' } };
          }
          return { status: 200, body: [] };
        }
        if (state.failClientPhotos) {
          return { status: 500, body: { message: 'Photos offline', code: '500' } };
        }
        return {
          status: 200,
          body: [
            {
              id: 'photo-demo-1',
              user_id: FAKE_USER.id,
              category: 'consultation',
              caption: 'Demo crown locs',
              storage_path: '',
              created_at: '2026-12-20T18:00:00Z',
            },
          ],
        };
      }

      if (u.includes('/rest/v1/bookings')) {
        if (state.failClientBookings) {
          return { status: 500, body: { message: 'Bookings offline', code: '500' } };
        }
        return {
          status: 200,
          body: [
            {
              id: 'booking-demo-1',
              user_id: FAKE_USER.id,
              service_name: 'Retwist + Style',
              appointment_time: '2027-01-10T17:00:00Z',
              deposit_amount: 20,
              status: 'confirmed',
              created_at: '2026-12-20T18:00:00Z',
            },
          ],
        };
      }

      if (u.includes('/rest/v1/client_profiles')) {
        if (state.failClientProfile) {
          // Non-PGRST205 error that previously got swallowed silently
          return { status: 500, body: { message: 'Database connection reset', code: '57P01' } };
        }
        return {
          status: 200,
          body: {
            user_id: FAKE_USER.id,
            full_name: 'Alex Rivera',
            phone: '555-0142',
            preferred_service: 'retwist',
            notes: 'Gentle retwist',
            email_updates_opt_in: true,
            sms_updates_opt_in: false,
          },
        };
      }

      return null;
    },
  });

  try {
    const { page } = handle;
    await page.send('Page.navigate', { url: `${baseUrl}/#account` });
    await page.waitFor(`document.documentElement?.dataset?.faithReady === 'true'`);
    await page.waitFor(`!document.querySelector('#client-signed-in')?.hidden`);

    // 1. Verify all 3 My Account fetches show role="alert" + Retry button
    await page.waitFor(`document.querySelector('#client-photo-grid [role="alert"] button')`);
    await page.waitFor(`document.querySelector('#client-appointments-list [role="alert"] button')`);
    await page.waitFor(`document.querySelector('#client-profile-card [role="alert"] button')`);

    const overflow390 = await page.evaluate(`document.documentElement.scrollWidth <= window.innerWidth`);
    assert.equal(overflow390, true, 'My Account error states must not cause horizontal overflow at 390px');

    // 2. Flip mocks to succeed and click each Retry button
    state.failClientPhotos = false;
    state.failClientBookings = false;
    state.failClientProfile = false;

    await page.evaluate(`document.querySelector('#client-photo-grid [role="alert"] button').click()`);
    await page.waitFor(`document.querySelector('#client-photo-grid figure.client-photo-item')`);
    assert.equal(
      await page.evaluate(`Boolean(document.querySelector('#client-photo-grid [role="alert"]'))`),
      false,
      'Photo error alert should clear after Retry succeeds'
    );

    await page.evaluate(`document.querySelector('#client-appointments-list [role="alert"] button').click()`);
    await page.waitFor(`document.querySelector('#client-appointments-list .client-appt-row')`);
    assert.equal(
      await page.evaluate(`Boolean(document.querySelector('#client-appointments-list [role="alert"]'))`),
      false,
      'Bookings error alert should clear after Retry succeeds'
    );

    await page.evaluate(`document.querySelector('#client-profile-card [role="alert"] button').click()`);
    await page.waitFor(`document.querySelector('#client-prof-notes').value === 'Gentle retwist'`);
    assert.equal(
      await page.evaluate(`Boolean(document.querySelector('#client-profile-card [role="alert"]'))`),
      false,
      'Profile error alert should clear after Retry succeeds'
    );

    // 3. Test client photo Remove with Supabase { error } payload
    state.removePhotoMode = 'error';
    await page.evaluate(`document.querySelector('#client-photo-grid figure button').click()`);
    await page.waitFor(`
      (() => {
        const st = document.querySelector('#client-upload-status');
        const btn = document.querySelector('#client-photo-grid figure button');
        return st && st.getAttribute('role') === 'alert' && /Delete photo failed|Could not remove/i.test(st.textContent) && btn && !btn.disabled;
      })()
    `);

    // 4. Test client photo Remove with network rejection
    state.removePhotoMode = 'abort';
    await page.evaluate(`document.querySelector('#client-photo-grid figure button').click()`);
    await page.waitFor(`
      (() => {
        const st = document.querySelector('#client-upload-status');
        const btn = document.querySelector('#client-photo-grid figure button');
        return st && st.getAttribute('role') === 'alert' && st.textContent.trim().length > 0 && btn && !btn.disabled;
      })()
    `);
  } finally {
    await handle.close();
    await chrome.close();
    server.close();
  }
});

test('Studio Admin: all 6 admin fetches render Retry alerts, decisions preserve state on error, and all 5 admin mutations handle errors', async () => {
  const { server, baseUrl } = await startStaticServer();
  const chrome = await launchChrome();

  const state = {
    failBookings: true,
    failProfiles: true,
    failAdminPhotos: true,
    failReviews: true,
    failDecisions: false,
    failHairSign: true,
    reviewMutationMode: 'error', // 'error' | 'abort'
    photoSaveMode: 'abort', // 'error' | 'abort'
    photoResetMode: 'abort', // 'error' | 'abort'
  };

  const DEMO_BOOKING = {
    id: 'bk-admin-1',
    client_name: 'Taylor Demo',
    client_email: 'taylor.demo@example.test',
    client_phone: '555-0199',
    service_name: 'Retwist + Style',
    appointment_time: '2027-01-12T18:00:00Z',
    deposit_amount: 20,
    status: 'confirmed',
    hair_photo_paths: ['bk-admin-1/hair-1.webp'],
    created_at: '2026-12-20T18:00:00Z',
  };

  const handle = await openMockedPage(chrome, {
    width: 390,
    height: 844,
    routeHandler(req) {
      const u = req.url;

      if (u.includes('/rest/v1/site_images')) {
        if (req.method === 'DELETE') {
          if (state.photoResetMode === 'abort') return { action: 'abort' };
          return { status: 500, body: { message: 'Reset failed', code: '500' } };
        }
        if (req.method === 'POST' || req.method === 'PATCH') {
          if (state.photoSaveMode === 'abort') return { action: 'abort' };
          return { status: 500, body: { message: 'Upsert failed', code: '500' } };
        }
        return {
          status: 200,
          body: [{ slot: 'hero', url: `${baseUrl}/assets/hero.webp` }],
        };
      }

      if (u.includes('/storage/v1/object/site-images/')) {
        if (state.photoSaveMode === 'abort') return { action: 'abort' };
        return { status: 500, body: { message: 'Storage upload failed' } };
      }

      if (u.includes('/storage/v1/object/sign/hair-photos/')) {
        if (state.failHairSign) {
          return { status: 500, body: { message: 'Sign URL failed' } };
        }
        return { status: 200, body: { signedURL: `/assets/hero.webp` } };
      }

      if (u.includes('/rest/v1/bookings')) {
        if (state.failBookings) {
          return { status: 500, body: { message: 'Bookings down', code: '500' } };
        }
        return { status: 200, body: [DEMO_BOOKING] };
      }

      if (u.includes('/rest/v1/client_profiles')) {
        if (state.failProfiles) {
          return { status: 500, body: { message: 'Profiles down', code: '500' } };
        }
        return {
          status: 200,
          body: [
            {
              user_id: '00000000-0000-4000-8000-000000000099',
              full_name: 'Taylor Demo',
              phone: '555-0199',
              preferred_service: 'retwist',
            },
          ],
        };
      }

      if (u.includes('/rest/v1/client_photos')) {
        if (state.failAdminPhotos) {
          return { status: 500, body: { message: 'Admin photos down', code: '500' } };
        }
        return {
          status: 200,
          body: [
            {
              id: 'adm-photo-1',
              category: 'consultation',
              user_email: 'taylor.demo@example.test',
              caption: 'Demo consult photo',
              storage_path: '',
              created_at: '2026-12-20T18:00:00Z',
            },
          ],
        };
      }

      if (u.includes('/rest/v1/reviews')) {
        if (req.method === 'PATCH' || req.method === 'DELETE') {
          if (state.reviewMutationMode === 'abort') return { action: 'abort' };
          return { status: 500, body: { message: 'Review write blocked', code: '500' } };
        }
        if (state.failReviews) {
          return { status: 500, body: { message: 'Reviews down', code: '500' } };
        }
        return {
          status: 200,
          body: [
            {
              id: 'rev-demo-1',
              author_name: 'Taylor Demo',
              rating: 5,
              service_name: 'Retwist + Style',
              comment: 'Great service!',
              status: 'pending',
              source: 'site',
              created_at: '2026-12-20T18:00:00Z',
            },
          ],
        };
      }

      if (u.includes('/rest/v1/decision_answers')) {
        if (state.failDecisions) {
          return { status: 500, body: { message: 'Decisions down', code: '500' } };
        }
        return {
          status: 200,
          body: [
            {
              question_key: 'brand_logo',
              answer: { logo_name: 'Demo Signature', logo_note: 'Keep rose accent' },
            },
          ],
        };
      }

      return null;
    },
  });

  try {
    const { page } = handle;
    await page.send('Page.navigate', { url: `${baseUrl}/#admin` });
    await page.waitFor(`document.documentElement?.dataset?.faithReady === 'true'`);
    await page.waitFor(`!document.querySelector('#admin-app')?.hidden`);

    // 1. Overview shows Retry button when bookings/profiles fail
    await page.waitFor(`document.querySelector('#admin-panel-home [role="alert"] button')`);

    // Check 390px horizontal overflow on Overview
    assert.equal(
      await page.evaluate(`document.documentElement.scrollWidth <= window.innerWidth`),
      true,
      'Overview error state must not overflow horizontally at 390px'
    );

    // Retry bookings from Overview first (profiles still failing)
    state.failBookings = false;
    await page.evaluate(`document.querySelector('#admin-panel-home [role="alert"] button').click()`);
    await page.waitFor(`document.querySelector('#admin-panel-home [data-action="hair"]')`);
    // Profiles error should still keep the Retry alert visible until profiles recover
    await page.waitFor(`document.querySelector('#admin-panel-home [role="alert"] button')`);

    // Clients panel also shows Retry button when profiles fail
    await page.evaluate(`document.querySelector('[data-admin-tab="clients"]').click()`);
    await page.waitFor(`document.querySelector('#admin-panel-clients [role="alert"] button')`);

    // Flip profiles to succeed and retry from Clients
    state.failProfiles = false;
    await page.evaluate(`document.querySelector('#admin-panel-clients [role="alert"] button').click()`);
    await page.waitFor(`!document.querySelector('#admin-panel-clients [role="alert"]')`);
    assert.equal(
      await page.evaluate(`document.querySelectorAll('#crm-list .crm-row').length > 0`),
      true,
      'Clients list should populate after Retry succeeds'
    );

    // 2. openHairPhotos failure -> Retry -> displays hair photo
    await page.evaluate(`document.querySelector('[data-admin-tab="home"]').click()`);
    await page.waitFor(`document.querySelector('#admin-panel-home [data-action="hair"]')`);
    await page.evaluate(`document.querySelector('#admin-panel-home [data-action="hair"]').click()`);
    await page.waitFor(`document.querySelector('#proof-dialog [role="alert"] button')`);
    state.failHairSign = false;
    await page.evaluate(`document.querySelector('#proof-dialog [role="alert"] button').click()`);
    await page.waitFor(`!document.querySelector('#proof-dialog-img').hidden`);
    await page.evaluate(`document.querySelector('#proof-dialog').close()`);

    // 3. loadAdminClientPhotos failure -> Retry -> renders client photo
    await page.evaluate(`document.querySelector('[data-admin-tab="photos"]').click()`);
    await page.waitFor(`document.querySelector('#admin-client-photos-list [role="alert"] button')`);
    state.failAdminPhotos = false;
    await page.evaluate(`document.querySelector('#admin-client-photos-list [role="alert"] button').click()`);
    await page.waitFor(`document.querySelector('#admin-client-photos-list .slot-card')`);

    // 4. loadAdminReviews failure -> Retry -> renders review card
    await page.evaluate(`document.querySelector('[data-admin-tab="reviews"]').click()`);
    await page.waitFor(`document.querySelector('#admin-reviews-list [role="alert"] button')`);
    state.failReviews = false;
    await page.evaluate(`document.querySelector('#admin-reviews-list [role="alert"] button').click()`);
    await page.waitFor(`document.querySelector('#admin-reviews-list .dep-row')`);

    // 5. Admin review moderation mutations (Approve & Publish, Hide, Delete)
    state.reviewMutationMode = 'error';
    await page.evaluate(`
      [...document.querySelectorAll('#admin-reviews-list .dep-row button')].find(b => b.textContent.includes('Approve')).click()
    `);
    await page.waitFor(`
      (() => {
        const st = document.querySelector('#admin-reviews-status');
        const btn = [...document.querySelectorAll('#admin-reviews-list .dep-row button')].find(b => b.textContent.includes('Approve'));
        return st && st.getAttribute('role') === 'alert' && /Review write blocked|Could not/i.test(st.textContent) && btn && !btn.disabled;
      })()
    `);

    state.reviewMutationMode = 'abort';
    await page.evaluate(`
      [...document.querySelectorAll('#admin-reviews-list .dep-row button')].find(b => b.textContent.trim() === 'Hide').click()
    `);
    await page.waitFor(`
      (() => {
        const st = document.querySelector('#admin-reviews-status');
        const btn = [...document.querySelectorAll('#admin-reviews-list .dep-row button')].find(b => b.textContent.trim() === 'Hide');
        return st && st.getAttribute('role') === 'alert' && /Could not/i.test(st.textContent) && btn && !btn.disabled;
      })()
    `);

    state.reviewMutationMode = 'error';
    await page.evaluate(`
      [...document.querySelectorAll('#admin-reviews-list .dep-row button')].find(b => b.textContent.trim() === 'Delete').click()
    `);
    await page.waitFor(`
      (() => {
        const st = document.querySelector('#admin-reviews-status');
        const btn = [...document.querySelectorAll('#admin-reviews-list .dep-row button')].find(b => b.textContent.trim() === 'Delete');
        return st && st.getAttribute('role') === 'alert' && /Review write blocked|Could not/i.test(st.textContent) && btn && !btn.disabled;
      })()
    `);

    // 6. loadAdminDecisions: verify initial saved note exists, then fail reload and verify saved answer is NOT wiped + Retry works
    await page.evaluate(`document.querySelector('[data-admin-tab="settings"]').click()`);
    await page.waitFor(`document.querySelector('#dec-logo-note').value === 'Keep rose accent'`);
    state.failDecisions = true;
    await page.evaluate(`location.hash = '#home'; setTimeout(() => { location.hash = '#admin?tab=settings'; }, 20);`);
    await page.waitFor(`document.querySelector('#admin-decisions-error [role="alert"] button')`);
    assert.equal(
      await page.evaluate(`document.querySelector('#dec-logo-note').value`),
      'Keep rose accent',
      'loadAdminDecisions failure must not wipe previously loaded decisionAnswers'
    );
    state.failDecisions = false;
    await page.evaluate(`document.querySelector('#admin-decisions-error [role="alert"] button').click()`);
    await page.waitFor(`!document.querySelector('#admin-decisions-error [role="alert"]')`);

    // 7. Photo editor save (#pe-save) and reset (#pe-reset) error handling (abort + Supabase error payload)
    await page.evaluate(`document.querySelector('[data-admin-tab="photos"]').click()`);
    await page.waitFor(`document.querySelector('#slot-grid button')`);
    await page.evaluate(`document.querySelector('#slot-grid button').click()`);
    await page.waitFor(`document.querySelector('#photo-editor').open && document.querySelector('#pe-img').complete`);

    // Test #pe-save network abort
    state.photoSaveMode = 'abort';
    await page.evaluate(`document.querySelector('#pe-save').click()`);
    await page.waitFor(`
      (() => {
        const st = document.querySelector('#pe-status');
        const saveBtn = document.querySelector('#pe-save');
        return st && st.getAttribute('role') === 'alert' && !/Saving photo/i.test(st.textContent) && /Not saved/i.test(st.textContent) && saveBtn && !saveBtn.disabled;
      })()
    `);

    // Test #pe-save Supabase { error } payload
    state.photoSaveMode = 'error';
    await page.evaluate(`document.querySelector('#pe-save').click()`);
    await page.waitFor(`
      (() => {
        const st = document.querySelector('#pe-status');
        const saveBtn = document.querySelector('#pe-save');
        return st && st.getAttribute('role') === 'alert' && /Not saved/i.test(st.textContent) && saveBtn && !saveBtn.disabled;
      })()
    `);

    // Test #pe-reset network abort
    state.photoResetMode = 'abort';
    await page.evaluate(`document.querySelector('#pe-reset').hidden = false; document.querySelector('#pe-reset').click();`);
    await page.waitFor(`
      (() => {
        const st = document.querySelector('#pe-status');
        const resetBtn = document.querySelector('#pe-reset');
        return st && st.getAttribute('role') === 'alert' && !/Restoring original/i.test(st.textContent) && /Not restored/i.test(st.textContent) && resetBtn && !resetBtn.disabled;
      })()
    `);

    // Test #pe-reset Supabase { error } payload
    state.photoResetMode = 'error';
    await page.evaluate(`document.querySelector('#pe-reset').click();`);
    await page.waitFor(`
      (() => {
        const st = document.querySelector('#pe-status');
        const resetBtn = document.querySelector('#pe-reset');
        return st && st.getAttribute('role') === 'alert' && /Reset failed|Not restored/i.test(st.textContent) && resetBtn && !resetBtn.disabled;
      })()
    `);

    // Desktop 1440px horizontal overflow check
    await page.send('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await page.evaluate(`document.querySelector('#photo-editor').close()`);
    assert.equal(
      await page.evaluate(`document.documentElement.scrollWidth <= window.innerWidth`),
      true,
      'Studio Admin must not overflow horizontally at 1440px'
    );
  } finally {
    await handle.close();
    await chrome.close();
    server.close();
  }
});

test('My Account: client reschedule / cancel form guards in-flight submits, handles network/RPC errors cleanly, and refreshes bookings on success', async () => {
  const { server, baseUrl } = await startStaticServer();
  const chrome = await launchChrome();

  const FALLBACK_MSG = 'Could not save note; please text Faith at (480) 806-7675.';
  const state = {
    rpcMode: 'hold-abort', // 'hold-abort' | 'error' | 'false' | 'ok'
    rpcCalls: 0,
    releaseRpc: null,
    rpcStartedResolve: null,
    savedNote: null,
    bookingsFetches: 0,
  };

  function armRpcWaiter() {
    return new Promise((resolve) => {
      state.rpcStartedResolve = resolve;
    });
  }

  const handle = await openMockedPage(chrome, {
    width: 390,
    height: 844,
    async routeHandler(req) {
      const u = req.url;

      if (u.includes('/rest/v1/site_settings')) {
        return {
          status: 200,
          body: [
            { key: 'round5_repair_schema_ready', value: 'true' },
            { key: 'real_site_schema_ready', value: 'true' },
          ],
        };
      }

      if (u.includes('/rest/v1/bookings')) {
        state.bookingsFetches += 1;
        return {
          status: 200,
          body: [
            {
              id: 'booking-resched-1',
              user_id: FAKE_USER.id,
              service_name: 'Retwist + Style',
              appointment_time: '2027-01-14T17:00:00Z',
              deposit_amount: 20,
              status: 'confirmed',
              client_change_request: state.savedNote,
              created_at: '2026-12-20T18:00:00Z',
            },
          ],
        };
      }

      if (u.includes('/rest/v1/rpc/request_client_booking_change')) {
        state.rpcCalls += 1;
        if (state.rpcMode === 'hold-abort') {
          if (state.rpcStartedResolve) {
            state.rpcStartedResolve();
            state.rpcStartedResolve = null;
          }
          await new Promise((resolve) => {
            state.releaseRpc = resolve;
          });
          return { action: 'abort' };
        }
        if (state.rpcMode === 'error') {
          return {
            status: 500,
            body: { message: 'raw pg constraint detail should stay hidden', code: '500' },
          };
        }
        if (state.rpcMode === 'false') {
          return { status: 200, body: false };
        }
        if (state.rpcMode === 'ok') {
          const parsed = req.postData ? JSON.parse(req.postData) : {};
          state.savedNote = parsed.p_note || 'Move to Friday afternoon';
          return { status: 200, body: true };
        }
      }

      return null;
    },
  });

  const runtimeExceptions = [];
  handle.page.on('Runtime.exceptionThrown', (params) => {
    runtimeExceptions.push(
      params.exceptionDetails?.exception?.description ||
      params.exceptionDetails?.text ||
      'Unknown runtime exception'
    );
  });

  try {
    const { page } = handle;
    await page.send('Page.navigate', { url: `${baseUrl}/#account` });
    await page.waitFor(`document.documentElement?.dataset?.faithReady === 'true'`);
    await page.waitFor(`!document.querySelector('#client-signed-in')?.hidden`);
    await page.waitFor(`document.querySelector('#client-appointments-list .client-appt-row')`);

    // Open the reschedule / cancel note form
    await page.evaluate(`
      [...document.querySelectorAll('#client-appointments-list button')]
        .find(b => /Request reschedule/i.test(b.textContent))
        .click()
    `);
    await page.waitFor(`document.querySelector('#client-appointments-list form.chg-box input')`);

    // 1. In-flight submit disables button, displays Sending note…, and blocks duplicate clicks/submits
    state.rpcMode = 'hold-abort';
    const rpcStarted = armRpcWaiter();
    await page.evaluate(`
      (() => {
        const form = document.querySelector('#client-appointments-list form.chg-box');
        const inp = form.querySelector('input');
        inp.value = 'Move to Friday afternoon';
        form.querySelector('button[type="submit"]').click();
      })()
    `);
    await rpcStarted;

    const inFlight = await page.evaluate(`
      (() => {
        const form = document.querySelector('#client-appointments-list form.chg-box');
        const btn = form.querySelector('button[type="submit"]');
        const st = form.querySelector('.proof-status');
        return {
          disabled: Boolean(btn?.disabled),
          statusText: st?.textContent?.trim() || '',
          statusRole: st?.getAttribute('role') || '',
        };
      })()
    `);
    assert.equal(inFlight.disabled, true, 'Submit button must be disabled while RPC is in flight');
    assert.equal(inFlight.statusText, 'Sending note…', 'Pending status text must show while RPC is in flight');
    assert.equal(inFlight.statusRole, 'status', 'Pending status role must be status');

    // Attempt duplicate click and duplicate submit dispatch while in flight
    await page.evaluate(`
      (() => {
        const form = document.querySelector('#client-appointments-list form.chg-box');
        form.querySelector('button[type="submit"]').click();
        form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      })()
    `);
    assert.equal(state.rpcCalls, 1, 'Duplicate clicks/submits while in flight must not invoke RPC a second time');

    // 2. Release RPC with network rejection -> fallback error with role="alert" & .err, no unhandled rejection, button re-enabled
    state.releaseRpc();
    await page.waitFor(`
      (() => {
        const form = document.querySelector('#client-appointments-list form.chg-box');
        const btn = form?.querySelector('button[type="submit"]');
        const st = form?.querySelector('.proof-status');
        return Boolean(btn && !btn.disabled && st && st.getAttribute('role') === 'alert' && st.classList.contains('err'));
      })()
    `);

    const afterAbort = await page.evaluate(`
      (() => {
        const form = document.querySelector('#client-appointments-list form.chg-box');
        const btn = form.querySelector('button[type="submit"]');
        const st = form.querySelector('.proof-status');
        return {
          disabled: Boolean(btn.disabled),
          text: st.textContent.trim(),
          role: st.getAttribute('role'),
          hasErr: st.classList.contains('err'),
        };
      })()
    `);
    assert.equal(afterAbort.disabled, false, 'Submit button must re-enable after network failure');
    assert.equal(afterAbort.text, FALLBACK_MSG, 'Network failure must show the plain fallback error');
    assert.equal(afterAbort.role, 'alert', 'Network failure must set role="alert"');
    assert.equal(afterAbort.hasErr, true, 'Network failure must add .err class');
    assert.deepEqual(runtimeExceptions, [], 'Network failure must not leak unhandled promise rejections');

    // 3. RPC error payload (HTTP 500) -> plain fallback error (no raw DB error leak) & button re-enabled
    state.rpcMode = 'error';
    await page.evaluate(`
      document.querySelector('#client-appointments-list form.chg-box button[type="submit"]').click()
    `);
    await page.waitFor(`
      (() => {
        const form = document.querySelector('#client-appointments-list form.chg-box');
        const btn = form?.querySelector('button[type="submit"]');
        const st = form?.querySelector('.proof-status');
        return Boolean(btn && !btn.disabled && st && st.getAttribute('role') === 'alert' && st.textContent.trim() === ${JSON.stringify(FALLBACK_MSG)});
      })()
    `);
    assert.equal(
      await page.evaluate(`document.querySelector('#client-appointments-list form.chg-box .proof-status').textContent.includes('raw pg')`),
      false,
      'Raw database error text must not leak to the client'
    );

    // 4. RPC returning data !== true -> plain fallback error & button re-enabled
    state.rpcMode = 'false';
    await page.evaluate(`
      document.querySelector('#client-appointments-list form.chg-box button[type="submit"]').click()
    `);
    await page.waitFor(`
      (() => {
        const form = document.querySelector('#client-appointments-list form.chg-box');
        const btn = form?.querySelector('button[type="submit"]');
        const st = form?.querySelector('.proof-status');
        return Boolean(btn && !btn.disabled && st && st.getAttribute('role') === 'alert' && st.textContent.trim() === ${JSON.stringify(FALLBACK_MSG)});
      })()
    `);

    // 5. Successful RPC refreshes bookings list and displays persisted change note
    state.rpcMode = 'ok';
    const fetchesBeforeSuccess = state.bookingsFetches;
    await page.evaluate(`
      (() => {
        const form = document.querySelector('#client-appointments-list form.chg-box');
        form.querySelector('input').value = 'Move to Friday afternoon';
        form.querySelector('button[type="submit"]').click();
      })()
    `);
    await page.waitFor(`
      document.querySelector('#client-appointments-list')?.textContent?.includes('Requested change: “Move to Friday afternoon”')
    `);
    assert.ok(
      state.bookingsFetches > fetchesBeforeSuccess,
      'Successful RPC must refresh client bookings via loadClientBookings()'
    );
    assert.deepEqual(runtimeExceptions, [], 'No unhandled runtime exceptions across reschedule flow');

    const overflow390 = await page.evaluate(`document.documentElement.scrollWidth <= window.innerWidth`);
    assert.equal(overflow390, true, 'Reschedule form flow must not overflow horizontally at 390px');
  } finally {
    await handle.close();
    await chrome.close();
    server.close();
  }
});
