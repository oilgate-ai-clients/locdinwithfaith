import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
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
      try {
        const ok = await this.evaluate(`Boolean(${predicateJs})`);
        if (ok) return;
      } catch {
        // Ignore transient evaluation errors during page navigation.
      }
      await new Promise((r) => setTimeout(r, 40));
    }
    const debugText = await this.evaluate(`document.body ? document.body.innerText : ''`).catch(() => '');
    throw new Error(`Timed out waiting for: ${predicateJs}\nPage text: ${debugText}`);
  }

  async close() {
    this.ws.close();
  }
}

const SYNTHETIC_SESSION = {
  access_token: 'synthetic-admin-token-for-test',
  expires_at: Math.floor(Date.now() / 1000) + 3600,
  user: {
    email: 'admin@example.test',
    user_metadata: { full_name: 'Test Admin' },
  },
};

async function openDecisionsPage(chrome, { baseUrl, onRpcRequest, seedSession = true, viewport = { width: 390, height: 844 } }) {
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
    width: viewport.width,
    height: viewport.height,
    deviceScaleFactor: 1,
    mobile: viewport.width <= 500,
  });

  if (seedSession) {
    await page.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `localStorage.setItem('faith-studio-auth', ${JSON.stringify(JSON.stringify(SYNTHETIC_SESSION))});`,
    });
  } else {
    await page.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `localStorage.removeItem('faith-studio-auth'); localStorage.removeItem('sb-ibialnlmhcdinleajkud-auth-token');`,
    });
  }

  await page.send('Fetch.enable', {
    patterns: [
      { urlPattern: 'https://*' },
      { urlPattern: 'http://*' },
    ],
  });

  let rpcCallCount = 0;
  page.on('Fetch.requestPaused', async (params) => {
    const { requestId, request } = params;
    try {
      if (request.url.startsWith(baseUrl)) {
        await page.send('Fetch.continueRequest', { requestId });
        return;
      }

      if (request.method === 'OPTIONS') {
        await page.send('Fetch.fulfillRequest', {
          requestId,
          responseCode: 204,
          responseHeaders: [
            { name: 'access-control-allow-origin', value: '*' },
            { name: 'access-control-allow-headers', value: 'apikey, authorization, content-type, accept' },
            { name: 'access-control-allow-methods', value: 'GET, POST, OPTIONS' },
          ],
          body: '',
        });
        return;
      }

      if (request.url.includes('/rest/v1/rpc/is_studio_admin') && request.method === 'POST') {
        rpcCallCount += 1;
        const outcome = await onRpcRequest(rpcCallCount, request);
        if (outcome.abort) {
          await page.send('Fetch.failRequest', {
            requestId,
            errorReason: outcome.errorReason || 'Failed',
          });
          return;
        }
        const rawBody = typeof outcome.body === 'string' ? outcome.body : JSON.stringify(outcome.body);
        await page.send('Fetch.fulfillRequest', {
          requestId,
          responseCode: outcome.status ?? 200,
          responseHeaders: [
            { name: 'content-type', value: outcome.contentType || 'application/json; charset=utf-8' },
            { name: 'access-control-allow-origin', value: '*' },
          ],
          body: Buffer.from(rawBody, 'utf8').toString('base64'),
        });
        return;
      }

      await page.send('Fetch.fulfillRequest', {
        requestId,
        responseCode: 204,
        responseHeaders: [{ name: 'access-control-allow-origin', value: '*' }],
        body: '',
      });
    } catch {
      // Page may be closing.
    }
  });

  await page.send('Page.navigate', { url: `${baseUrl}/admin/decisions/index.html` });
  return { page, getRpcCallCount: () => rpcCallCount };
}

test('verifyStudioAdmin returns retryable error on HTTP 503 and network abort, recovers on Try Again, and preserves 403/false/401 behavior', async () => {
  const { server, baseUrl } = await startStaticServer();
  const chrome = await launchChrome();

  try {
    // 1. HTTP 503 renders viewNotReady() with working Try Again button, and clicking Try Again recovers when RPC returns true
    {
      let mode = '503';
      const { page, getRpcCallCount } = await openDecisionsPage(chrome, {
        baseUrl,
        onRpcRequest() {
          if (mode === '503') {
            return { status: 503, body: { message: 'Service Unavailable' } };
          }
          return { status: 200, body: true };
        },
      });
      try {
        await page.waitFor(`document.getElementById('nr-retry') !== null`);
        const heading = await page.evaluate(`document.querySelector('h1')?.textContent.trim()`);
        const bodyText = await page.evaluate(`document.getElementById('main')?.textContent || ''`);
        const overflowMobile = await page.evaluate(`document.documentElement.scrollWidth > window.innerWidth`);
        const apiResp = await page.evaluate(`window.MT_AUTH.api('/content/copy.json').then(async r => ({ status: r.status, body: await r.json() }))`);

        assert.equal(heading, "Couldn't Load Decisions", 'HTTP 503 must render viewNotReady()');
        assert.match(bodyText, /access_check_http_503/, 'viewNotReady() must surface access_check_http_503 reason');
        assert.equal(overflowMobile, false, 'viewNotReady() must not overflow horizontally at 390px');
        assert.equal(apiResp.status, 503, 'MT_AUTH.api must return HTTP 503 on transient verifyStudioAdmin failure');
        assert.equal(apiResp.body.allowed, false);

        const countBeforeRetry = getRpcCallCount();
        mode = 'open';
        await page.evaluate(`document.getElementById('nr-retry').click()`);
        await page.waitFor(`document.querySelector('.card') !== null`);
        assert.ok(
          getRpcCallCount() > countBeforeRetry,
          'Clicking Try Again must execute a fresh is_studio_admin request (verifiedCache cleared)'
        );
      } finally {
        await page.close();
      }
    }

    // 2. Network abort renders viewNotReady() with working Try Again button, and recovers when RPC returns true
    {
      let mode = 'abort';
      const { page, getRpcCallCount } = await openDecisionsPage(chrome, {
        baseUrl,
        onRpcRequest() {
          if (mode === 'abort') {
            return { abort: true, errorReason: 'ConnectionAborted' };
          }
          return { status: 200, body: true };
        },
      });
      try {
        await page.waitFor(`document.getElementById('nr-retry') !== null`);
        const heading = await page.evaluate(`document.querySelector('h1')?.textContent.trim()`);
        const bodyText = await page.evaluate(`document.getElementById('main')?.textContent || ''`);
        const apiResp = await page.evaluate(`window.MT_AUTH.api('/content/copy.json').then(async r => ({ status: r.status, body: await r.json() }))`);

        assert.equal(heading, "Couldn't Load Decisions", 'Network abort must render viewNotReady()');
        assert.match(bodyText, /access_check_network_error/, 'viewNotReady() must surface access_check_network_error reason');
        assert.equal(apiResp.status, 503, 'MT_AUTH.api must return HTTP 503 on network abort');

        const countBeforeRetry = getRpcCallCount();
        mode = 'open';
        await page.evaluate(`document.getElementById('nr-retry').click()`);
        await page.waitFor(`document.querySelector('.card') !== null`);
        assert.ok(getRpcCallCount() > countBeforeRetry, 'Try Again after network abort must re-query is_studio_admin');
      } finally {
        await page.close();
      }
    }

    // 3. Malformed JSON on HTTP 200 stays strictly fail-closed and renders viewNotReady()
    {
      const { page } = await openDecisionsPage(chrome, {
        baseUrl,
        onRpcRequest() {
          return { status: 200, contentType: 'text/html', body: '<html>bad gateway</html>' };
        },
      });
      try {
        await page.waitFor(`document.getElementById('nr-retry') !== null`);
        const heading = await page.evaluate(`document.querySelector('h1')?.textContent.trim()`);
        const access = await page.evaluate(`window.MT_AUTH.checkAccess()`);
        assert.equal(heading, "Couldn't Load Decisions");
        assert.equal(access.state, 'error');
        assert.equal(access.profile, null);
        assert.equal(access.reason, 'access_check_network_error');
      } finally {
        await page.close();
      }
    }

    // 4. HTTP 403 still renders No Access (viewDenied) and MT_AUTH.api returns HTTP 403
    {
      const { page } = await openDecisionsPage(chrome, {
        baseUrl,
        onRpcRequest() {
          return { status: 403, body: { message: 'Forbidden' } };
        },
      });
      try {
        await page.waitFor(`document.getElementById('denied-out') !== null`);
        const heading = await page.evaluate(`document.querySelector('h1')?.textContent.trim()`);
        const hasRetry = await page.evaluate(`document.getElementById('nr-retry') !== null`);
        const apiResp = await page.evaluate(`window.MT_AUTH.api('/content/copy.json').then(r => r.status)`);

        assert.equal(heading, 'No Access', 'HTTP 403 must still render viewDenied()');
        assert.equal(hasRetry, false, 'viewDenied() must not render Try Again');
        assert.equal(apiResp, 403, 'MT_AUTH.api must return HTTP 403 when access is denied');
      } finally {
        await page.close();
      }
    }

    // 5. Explicit false (HTTP 200 false) still renders No Access (viewDenied) and MT_AUTH.api returns HTTP 403
    {
      const { page } = await openDecisionsPage(chrome, {
        baseUrl,
        onRpcRequest() {
          return { status: 200, body: false };
        },
      });
      try {
        await page.waitFor(`document.getElementById('denied-out') !== null`);
        const heading = await page.evaluate(`document.querySelector('h1')?.textContent.trim()`);
        const hasRetry = await page.evaluate(`document.getElementById('nr-retry') !== null`);
        const apiResp = await page.evaluate(`window.MT_AUTH.api('/content/copy.json').then(r => r.status)`);

        assert.equal(heading, 'No Access', 'Explicit false must still render viewDenied()');
        assert.equal(hasRetry, false, 'viewDenied() must not render Try Again');
        assert.equal(apiResp, 403, 'MT_AUTH.api must return HTTP 403 when RPC returns false');
      } finally {
        await page.close();
      }
    }

    // 6. HTTP 401 still renders Sign In (viewSignIn) and MT_AUTH.api returns HTTP 401
    {
      const { page } = await openDecisionsPage(chrome, {
        baseUrl,
        onRpcRequest() {
          return { status: 401, body: { message: 'JWT expired' } };
        },
      });
      try {
        await page.waitFor(`document.getElementById('sign-in') !== null`);
        const heading = await page.evaluate(`document.querySelector('h1')?.textContent.trim()`);
        const apiResp = await page.evaluate(`window.MT_AUTH.api('/content/copy.json').then(r => r.status)`);

        assert.equal(heading, 'Sign In', 'HTTP 401 must still render viewSignIn()');
        assert.equal(apiResp, 401, 'MT_AUTH.api must return HTTP 401 when session is signed-out');
      } finally {
        await page.close();
      }
    }
  } finally {
    await chrome.close();
    await new Promise((r) => server.close(r));
  }
});
