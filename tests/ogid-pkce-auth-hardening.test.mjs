import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import vm from 'node:vm';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OGID_HOST = 'qapbcjvcslablonfpuyd.supabase.co';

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
      try {
        const ok = await this.evaluate(`Boolean(${predicateJs})`);
        if (ok) return;
      } catch {
        // Ignore transient errors while page is redirecting between /admin/ and /
      }
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error(`Timed out waiting for: ${predicateJs}`);
  }

  async close() {
    this.ws.close();
  }
}

function runAdminRedirectScript({ search = '', hash = '' }) {
  const html = fs.readFileSync(path.join(ROOT, 'admin/index.html'), 'utf8');
  const match = html.match(/<script>([\s\S]*?)<\/script>/i);
  assert.ok(match, 'admin/index.html must contain inline redirect script');
  let replacedWith = null;
  const sandbox = {
    location: {
      search,
      hash,
      replace(url) {
        replacedWith = url;
      },
    },
    URLSearchParams,
  };
  vm.runInNewContext(match[1], sandbox);
  return replacedWith;
}

function sha256Base64UrlNode(value) {
  return crypto
    .createHash('sha256')
    .update(String(value), 'utf8')
    .digest('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

async function openInterceptedPage(chrome, { baseUrl, onExternalRequest }) {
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
  await page.send('Fetch.enable', {
    patterns: [
      { urlPattern: 'https://*' },
      { urlPattern: 'http://*' },
    ],
  });

  const externalRequests = [];
  page.on('Fetch.requestPaused', async (params) => {
    const { requestId, request } = params;
    try {
      if (request.url.startsWith(baseUrl)) {
        await page.send('Fetch.continueRequest', { requestId });
        return;
      }
      externalRequests.push({
        url: request.url,
        method: request.method,
        headers: request.headers || {},
        postData: request.postData || '',
      });
      const handled = onExternalRequest ? await onExternalRequest(request) : null;
      if (handled) {
        const body = typeof handled.body === 'string' ? handled.body : JSON.stringify(handled.body ?? {});
        const responseHeaders = [
          { name: 'content-type', value: handled.contentType || 'application/json; charset=utf-8' },
          { name: 'access-control-allow-origin', value: '*' },
          { name: 'access-control-allow-headers', value: 'apikey, authorization, content-type, x-client-info' },
          { name: 'access-control-allow-methods', value: 'GET, POST, OPTIONS' },
          ...(handled.headers || []),
        ];
        await page.send('Fetch.fulfillRequest', {
          requestId,
          responseCode: handled.status || 200,
          responseHeaders,
          body: Buffer.from(body, 'utf8').toString('base64'),
        });
        return;
      }
      if (request.method === 'OPTIONS') {
        await page.send('Fetch.fulfillRequest', {
          requestId,
          responseCode: 204,
          responseHeaders: [
            { name: 'access-control-allow-origin', value: '*' },
            { name: 'access-control-allow-headers', value: 'apikey, authorization, content-type, x-client-info' },
            { name: 'access-control-allow-methods', value: 'GET, POST, OPTIONS' },
          ],
          body: '',
        });
        return;
      }
      await page.send('Fetch.fulfillRequest', {
        requestId,
        responseCode: 200,
        responseHeaders: [
          { name: 'content-type', value: 'application/json; charset=utf-8' },
          { name: 'access-control-allow-origin', value: '*' },
        ],
        body: Buffer.from('[]', 'utf8').toString('base64'),
      });
    } catch {
      // Page may be closing.
    }
  });

  return { page, externalRequests };
}

test('admin/index.html rejects fragment-only OG-ID links while preserving PKCE and non-OG-ID auth returns', () => {
  const unsolicited = runAdminRedirectScript({
    search: '?ogid=1',
    hash: '#access_token=inert-test-access-token&refresh_token=inert-test-refresh-token&expires_in=3600',
  });
  assert.equal(unsolicited, '/#admin', 'Unsolicited ?ogid=1#access_token=... must redirect cleanly to /#admin');

  const pkceReturn = runAdminRedirectScript({
    search: '?ogid=1&code=test-code-123&state=test-state-456',
    hash: '#access_token=should-be-dropped',
  });
  assert.equal(
    pkceReturn,
    '/?ogid=1&code=test-code-123&state=test-state-456&auth_target=admin',
    'PKCE ?ogid=1&code=...&state=... must forward to root without hash fragments'
  );

  const magicLinkReturn = runAdminRedirectScript({
    search: '',
    hash: '#access_token=studio-magic&refresh_token=studio-rt&type=magiclink',
  });
  assert.equal(
    magicLinkReturn,
    '/?auth_target=admin#access_token=studio-magic&refresh_token=studio-rt&type=magiclink',
    'Non-OG-ID admin magic-link returns must still forward to root'
  );
});

test('Studio Admin OG-ID client enforces PKCE + state, rejects unsolicited callbacks, avoids localStorage, and calls OG-ID logout', async () => {
  const { server, baseUrl } = await startStaticServer();
  const chrome = await launchChrome();

  try {
    // 1. Unsolicited /admin/?ogid=1#access_token=... AND direct /?ogid=1&auth_target=admin#access_token=...
    {
      const { page, externalRequests } = await openInterceptedPage(chrome, { baseUrl });
      try {
        await page.send('Page.navigate', {
          url: `${baseUrl}/admin/?ogid=1#access_token=inert-test-access-token&refresh_token=inert-test-refresh-token&expires_in=3600`,
        });
        await page.waitFor(`document.documentElement.dataset.faithReady === 'true'`);

        let ogidUserCall = externalRequests.find((r) => r.url.includes(`${OGID_HOST}/auth/v1/user`));
        let exchangeCall = externalRequests.find((r) => r.url.includes('/functions/v1/ogid-admin-session'));
        let storedRaw = await page.evaluate(`localStorage.getItem('faith_ogid_admin_session_v1')`);
        assert.equal(ogidUserCall, undefined, 'Unsolicited /admin/?ogid=1#access_token=... must not call OG-ID /auth/v1/user');
        assert.equal(exchangeCall, undefined, 'Unsolicited /admin/?ogid=1#access_token=... must not call ogid-admin-session');
        assert.equal(storedRaw, null, 'Unsolicited /admin/?ogid=1#access_token=... must write nothing to localStorage');

        // Also test bypassing admin/index.html directly at root /?ogid=1&auth_target=admin#access_token=...
        await page.send('Page.navigate', {
          url: `${baseUrl}/?ogid=1&auth_target=admin#access_token=inert-test-access-token&refresh_token=inert-test-refresh-token&expires_in=3600`,
        });
        await page.waitFor(`document.documentElement.dataset.faithReady === 'true'`);

        ogidUserCall = externalRequests.find((r) => r.url.includes(`${OGID_HOST}/auth/v1/user`));
        exchangeCall = externalRequests.find((r) => r.url.includes('/functions/v1/ogid-admin-session'));
        storedRaw = await page.evaluate(`localStorage.getItem('faith_ogid_admin_session_v1')`);
        const finalUrl = await page.evaluate(`location.pathname + location.search + location.hash`);
        assert.equal(ogidUserCall, undefined, 'Direct unsolicited /?ogid=1#access_token=... must not call OG-ID /auth/v1/user');
        assert.equal(exchangeCall, undefined, 'Direct unsolicited /?ogid=1#access_token=... must not call ogid-admin-session');
        assert.equal(storedRaw, null, 'Direct unsolicited /?ogid=1#access_token=... must write nothing to localStorage');
        assert.equal(finalUrl, '/#admin', 'Unsolicited callback URL parameters and fragment must be stripped');
      } finally {
        await page.close();
      }
    }

    // 2. startOgIdOAuth() emits PKCE S256 code_challenge + state, and valid PKCE return exchanges code + revokes on sign-out
    {
      let capturedAuthorizeUrl = null;
      const { page, externalRequests } = await openInterceptedPage(chrome, {
        baseUrl,
        onExternalRequest(req) {
          if (req.url.includes(`${OGID_HOST}/auth/v1/authorize`)) {
            capturedAuthorizeUrl = req.url;
            return { status: 200, contentType: 'text/html; charset=utf-8', body: '<!doctype html><title>Mock OG-ID</title>' };
          }
          if (req.url.includes(`${OGID_HOST}/auth/v1/token?grant_type=pkce`)) {
            return {
              status: 200,
              body: {
                access_token: 'inert-pkce-access-token',
                refresh_token: 'inert-pkce-refresh-token-must-not-persist',
                expires_in: 3600,
                user: { id: 'test-admin-id', email: 'admin@example.test' },
              },
            };
          }
          if (req.url.includes(`${OGID_HOST}/auth/v1/user`)) {
            return {
              status: 200,
              body: { id: 'test-admin-id', email: 'admin@example.test' },
            };
          }
          if (req.url.includes(`${OGID_HOST}/auth/v1/logout`)) {
            return { status: 204, body: '' };
          }
          if (req.url.includes('/functions/v1/ogid-admin-session')) {
            // Simulate unavailable exchange function to exercise transient fallback storage path
            return { status: 503, body: { error: 'temporarily unavailable' } };
          }
          if (req.url.includes('/rest/v1/rpc/admin_email_allowed')) {
            return { status: 200, body: true };
          }
          return null;
        },
      });

      try {
        await page.send('Page.navigate', { url: `${baseUrl}/#admin` });
        await page.waitFor(`document.documentElement.dataset.faithReady === 'true'`);
        await page.waitFor(`typeof document.getElementById('admin-ogid-btn')?.onclick === 'function'`);

        await page.evaluate(`document.getElementById('admin-ogid-btn').click()`);
        const startWait = Date.now();
        while (!capturedAuthorizeUrl && Date.now() - startWait < 5000) {
          await new Promise((r) => setTimeout(r, 50));
        }
        assert.ok(capturedAuthorizeUrl, 'Clicking #admin-ogid-btn must navigate to OG-ID /auth/v1/authorize');

        const parsedAuth = new URL(capturedAuthorizeUrl);
        const codeChallenge = parsedAuth.searchParams.get('code_challenge');
        const codeChallengeMethod = parsedAuth.searchParams.get('code_challenge_method');
        const stateParam = parsedAuth.searchParams.get('state');
        const redirectTo = new URL(parsedAuth.searchParams.get('redirect_to'));

        assert.ok(codeChallenge && codeChallenge.length >= 43, 'Authorize URL must include PKCE code_challenge');
        assert.equal(codeChallengeMethod, 'S256', 'Authorize URL must use code_challenge_method=S256');
        assert.ok(stateParam && stateParam.length >= 32, 'Authorize URL must include cryptographic state parameter');
        assert.equal(redirectTo.pathname, '/admin/', 'redirect_to must target /admin/');
        assert.equal(redirectTo.searchParams.get('ogid'), '1', 'redirect_to must preserve ogid=1');
        assert.equal(redirectTo.searchParams.get('state'), stateParam, 'redirect_to must carry the same state nonce');

        // Navigate back to origin to inspect sessionStorage PKCE state
        await page.send('Page.navigate', { url: `${baseUrl}/#admin` });
        await page.waitFor(`document.documentElement.dataset.faithReady === 'true'`);
        const pendingPkceRaw = await page.evaluate(`sessionStorage.getItem('faith_ogid_pkce_state_v1')`);
        assert.ok(pendingPkceRaw, 'Pending PKCE verifier and state must be stored in sessionStorage');
        const pendingPkce = JSON.parse(pendingPkceRaw);
        assert.equal(pendingPkce.state, stateParam, 'Stored PKCE state must match authorize URL state');
        assert.equal(
          sha256Base64UrlNode(pendingPkce.verifier),
          codeChallenge,
          'code_challenge must be S256(code_verifier)'
        );

        // 2b. Mismatched state must be rejected with zero token exchange calls
        await page.send('Page.navigate', {
          url: `${baseUrl}/admin/?ogid=1&code=bad-state-code&state=wrong-state-value`,
        });
        await page.waitFor(`document.documentElement.dataset.faithReady === 'true'`);
        assert.equal(
          externalRequests.find((r) => r.url.includes(`${OGID_HOST}/auth/v1/token?grant_type=pkce`)),
          undefined,
          'Mismatched state must not exchange PKCE code'
        );

        // 2c. Re-seed matching PKCE state and complete valid PKCE return
        await page.evaluate(
          `sessionStorage.setItem('faith_ogid_pkce_state_v1', ${JSON.stringify(JSON.stringify(pendingPkce))})`
        );
        await page.send('Page.navigate', {
          url: `${baseUrl}/admin/?ogid=1&code=valid-pkce-code&state=${encodeURIComponent(pendingPkce.state)}`,
        });
        await page.waitFor(`document.documentElement.dataset.faithReady === 'true'`);
        await page.waitFor(`!document.getElementById('admin-user-bar')?.hidden`);

        const pkceTokenCall = externalRequests.find(
          (r) => r.method === 'POST' && r.url.includes(`${OGID_HOST}/auth/v1/token?grant_type=pkce`)
        );
        assert.ok(pkceTokenCall, 'Valid PKCE callback must POST to OG-ID /auth/v1/token?grant_type=pkce');
        const pkceBody = JSON.parse(pkceTokenCall.postData || '{}');
        assert.equal(pkceBody.auth_code, 'valid-pkce-code');
        assert.equal(pkceBody.code_verifier, pendingPkce.verifier);

        const localStored = await page.evaluate(`localStorage.getItem('faith_ogid_admin_session_v1')`);
        assert.equal(localStored, null, 'OG-ID session must NEVER be persisted to localStorage');

        const sessionStoredRaw = await page.evaluate(`sessionStorage.getItem('faith_ogid_admin_session_v1')`);
        assert.ok(sessionStoredRaw, 'Fallback transient OG-ID session should live in sessionStorage');
        const sessionStored = JSON.parse(sessionStoredRaw);
        assert.equal(sessionStored.access_token, 'inert-pkce-access-token');
        assert.equal('refresh_token' in sessionStored, false, 'refresh_token must never be stored in browser storage');

        // 3. Sign out must invoke POST OG-ID /auth/v1/logout with Bearer token + apikey and clear all storage
        await page.evaluate(`
          document.getElementById('admin-acct-btn').click();
          document.getElementById('signout').click();
        `);
        await page.waitFor(`document.getElementById('admin-user-bar')?.hidden === true`);

        const ogidLogoutCall = externalRequests.find(
          (r) => r.method === 'POST' && r.url.includes(`${OGID_HOST}/auth/v1/logout`)
        );
        assert.ok(ogidLogoutCall, 'signOutEverywhere must POST to OG-ID /auth/v1/logout');
        const authHeader = ogidLogoutCall.headers.Authorization || ogidLogoutCall.headers.authorization || '';
        const apiKeyHeader = ogidLogoutCall.headers.apikey || ogidLogoutCall.headers.Apikey || '';
        assert.equal(authHeader, 'Bearer inert-pkce-access-token', 'Logout must send active OG-ID Bearer token');
        assert.ok(apiKeyHeader.length > 20, 'Logout must send OG-ID apikey header');

        const afterLocal = await page.evaluate(`localStorage.getItem('faith_ogid_admin_session_v1')`);
        const afterSession = await page.evaluate(`sessionStorage.getItem('faith_ogid_admin_session_v1')`);
        const afterPkce = await page.evaluate(`sessionStorage.getItem('faith_ogid_pkce_state_v1')`);
        assert.equal(afterLocal, null, 'localStorage must be empty after sign-out');
        assert.equal(afterSession, null, 'sessionStorage OG-ID session must be cleared after sign-out');
        assert.equal(afterPkce, null, 'sessionStorage PKCE state must be cleared after sign-out');
      } finally {
        await page.close();
      }
    }
  } finally {
    await chrome.close();
    await new Promise((r) => server.close(r));
  }
});
