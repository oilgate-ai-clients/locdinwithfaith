import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';

const ROOT = path.resolve(import.meta.dirname, '..');

const MIME_TYPES = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
};

function findChromeBinary() {
  const candidates = [
    process.env.CHROME_PATH,
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean);
  for (const bin of candidates) {
    if (fs.existsSync(bin)) return bin;
  }
  throw new Error(`No Chrome/Chromium binary found (checked: ${candidates.join(', ')})`);
}

function startStaticServer() {
  return new Promise((resolve, reject) => {
    let baseUrl = '';
    const server = http.createServer((req, res) => {
      const urlPath = new URL(req.url, 'http://127.0.0.1').pathname;
      if (urlPath === '/assets/backend-config.js') {
        res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
        res.end(`window.FAITH_BACKEND = { url: 'https://testlocal.supabase.co', key: 'test-publishable-key' };`);
        return;
      }
      const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
      const fullPath = path.resolve(ROOT, rel);
      if (!fullPath.startsWith(ROOT) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const ext = path.extname(fullPath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
      fs.createReadStream(fullPath).pipe(res);
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve({ server, baseUrl });
    });
  });
}

async function launchChrome() {
  const chromeBin = findChromeBinary();
  const userDataDir = fs.mkdtempSync('/tmp/faith-chrome-test-');
  const proc = spawn(
    chromeBin,
    [
      '--headless=new',
      '--no-sandbox',
      '--disable-gpu',
      '--disable-dev-shm-usage',
      '--remote-debugging-port=0',
      `--user-data-dir=${userDataDir}`,
      'about:blank',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );

  const wsUrl = await new Promise((resolve, reject) => {
    let stderr = '';
    const timer = setTimeout(() => reject(new Error(`Timed out waiting for Chrome CDP:\n${stderr}`)), 15000);
    proc.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
      const match = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (match) {
        clearTimeout(timer);
        resolve(match[1]);
      }
    });
    proc.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Chrome exited early (${code}):\n${stderr}`));
    });
  });

  const targetsRes = await fetch(`${wsUrl.replace(/^ws:/, 'http:').replace(/\/devtools\/browser\/.*$/, '')}/json/list`);
  const targets = await targetsRes.json();
  const pageTarget = targets.find((t) => t.type === 'page');
  assert.ok(pageTarget?.webSocketDebuggerUrl, 'Expected a Chrome page target');

  const ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });

  let nextId = 1;
  const pending = new Map();
  ws.addEventListener('message', (event) => {
    const msg = JSON.parse(event.data);
    if (msg.method === 'Fetch.requestPaused') {
      const { requestId } = msg.params;
      send('Fetch.fulfillRequest', {
        requestId,
        responseCode: 200,
        responseHeaders: [
          { name: 'Content-Type', value: 'application/json; charset=utf-8' },
          { name: 'Access-Control-Allow-Origin', value: '*' },
          { name: 'Access-Control-Allow-Headers', value: '*' },
          { name: 'Access-Control-Allow-Methods', value: 'GET, POST, OPTIONS' },
        ],
        body: Buffer.from('[]').toString('base64'),
      }).catch(() => {});
      return;
    }
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message));
      else resolve(msg.result);
    }
  });

  function send(method, params = {}) {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async function evaluate(expression) {
    const res = await send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
    }
    return res.result?.value;
  }

  async function close() {
    try { ws.close(); } catch {}
    proc.kill('SIGTERM');
    await new Promise((resolve) => proc.once('exit', resolve));
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    } catch {}
  }

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Fetch.enable', {
    patterns: [{ urlPattern: 'https://testlocal.supabase.co/*' }],
  });
  return { send, evaluate, close };
}

test('mobile touch targets meet 44px minimum and lookbook close button is styled without horizontal overflow', async () => {
  const { server, baseUrl } = await startStaticServer();
  const chrome = await launchChrome();

  try {
    const checkViewport = async (width, height) => {
      await chrome.send('Emulation.setDeviceMetricsOverride', {
        width,
        height,
        deviceScaleFactor: 2,
        mobile: width < 768,
      });

      await chrome.send('Page.navigate', { url: `${baseUrl}/#home` });
      await chrome.evaluate(`new Promise((resolve) => {
        if (document.readyState === 'complete') return setTimeout(resolve, 400);
        window.addEventListener('load', () => setTimeout(resolve, 400), { once: true });
      })`);

      // Wait for studio.js to bind handlers and render booking controls
      await chrome.evaluate(`new Promise((resolve) => {
        const start = Date.now();
        (function poll() {
          if (document.querySelector('#book .calendar-day') && document.querySelector('#book .time-slot')) {
            return resolve(true);
          }
          if (Date.now() - start > 6000) return resolve(false);
          setTimeout(poll, 100);
        })();
      })`);

      const report = await chrome.evaluate(`(async () => {
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        const rectInfo = (el) => {
          const r = el.getBoundingClientRect();
          const cs = getComputedStyle(el);
          return {
            tag: el.tagName,
            id: el.id || '',
            text: (el.textContent || '').trim().slice(0, 40),
            width: Math.round(r.width * 10) / 10,
            height: Math.round(r.height * 10) / 10,
            borderTopWidth: parseFloat(cs.borderTopWidth) || 0,
            paddingLeft: parseFloat(cs.paddingLeft) || 0,
            paddingRight: parseFloat(cs.paddingRight) || 0,
          };
        };

        const out = { overflows: {} };

        // 1. #home footer links & lookbook dialog close button
        location.hash = '#home';
        await sleep(200);
        out.overflows.home = document.documentElement.scrollWidth;
        out.footerLinks = [...document.querySelectorAll('#home .foot a')]
          .filter((el) => el.getBoundingClientRect().height > 0)
          .map(rectInfo);

        const reelBtn = document.querySelector('#home button.reel');
        if (reelBtn) reelBtn.click();
        await sleep(150);
        const lookbookDlg = document.querySelector('#lookbook-dialog');
        const lookbookClose = document.querySelector('#lookbook-close');
        out.lookbookOpen = Boolean(lookbookDlg && lookbookDlg.open);
        out.lookbookClose = lookbookClose ? rectInfo(lookbookClose) : null;
        if (lookbookClose) lookbookClose.click();
        await sleep(100);
        out.lookbookClosedAfterClick = Boolean(lookbookDlg && !lookbookDlg.open);

        // 2. #book calendar nav, day buttons, period pills, time slots
        location.hash = '#book';
        await sleep(250);
        if (!document.querySelector('#book .slot-period-pill')) {
          const enabledDays = [...document.querySelectorAll('#book .calendar-day:not(:disabled)')];
          const pickDay = enabledDays[Math.min(1, enabledDays.length - 1)] || enabledDays[0];
          if (pickDay) {
            pickDay.click();
            await sleep(200);
          }
        }
        out.overflows.book = document.documentElement.scrollWidth;
        out.calNavBtns = [...document.querySelectorAll('#book .cal-nav-btn')].map(rectInfo);
        out.calDays = [...document.querySelectorAll('#book .calendar-day')].map(rectInfo);
        out.periodPills = [...document.querySelectorAll('#book .slot-period-pill')].map(rectInfo);
        out.timeSlots = [...document.querySelectorAll('#book .time-slot')].map(rectInfo);

        // 3. #policies FAQ summaries
        location.hash = '#policies';
        await sleep(200);
        out.overflows.policies = document.documentElement.scrollWidth;
        out.faqSummaries = [...document.querySelectorAll('#policies .faq-item summary')].map(rectInfo);

        // 4. #account client OTP summary
        location.hash = '#account';
        await sleep(200);
        out.overflows.account = document.documentElement.scrollWidth;
        const otpSummary = document.querySelector('#client-otp-details summary');
        out.otpSummary = otpSummary ? rectInfo(otpSummary) : null;

        return out;
      })()`);

      assert.ok(report.lookbookOpen, `[${width}x${height}] Expected #lookbook-dialog to open when clicking a reel`);
      assert.ok(report.lookbookClosedAfterClick, `[${width}x${height}] Expected #lookbook-close to close #lookbook-dialog`);
      assert.ok(report.lookbookClose, `[${width}x${height}] Expected #lookbook-close to exist`);
      assert.ok(
        report.lookbookClose.height >= 44 && report.lookbookClose.width >= 44,
        `[${width}x${height}] #lookbook-close must be >= 44x44px, got ${report.lookbookClose.width}x${report.lookbookClose.height}`
      );
      assert.ok(
        report.lookbookClose.borderTopWidth > 0 && report.lookbookClose.paddingLeft > 0 && report.lookbookClose.paddingRight > 0,
        `[${width}x${height}] #lookbook-close must have visible border and horizontal padding, got border=${report.lookbookClose.borderTopWidth}, padL=${report.lookbookClose.paddingLeft}, padR=${report.lookbookClose.paddingRight}`
      );

      assert.ok(report.otpSummary, `[${width}x${height}] Expected #client-otp-details summary to exist`);
      assert.ok(
        report.otpSummary.height >= 44,
        `[${width}x${height}] #client-otp-details summary must be >= 44px tall, got ${report.otpSummary.height}px`
      );

      assert.ok(report.faqSummaries.length >= 4, `[${width}x${height}] Expected FAQ summaries`);
      for (const item of report.faqSummaries) {
        assert.ok(
          item.height >= 44,
          `[${width}x${height}] FAQ summary "${item.text}" must be >= 44px tall, got ${item.height}px`
        );
      }

      assert.ok(report.footerLinks.length > 0, `[${width}x${height}] Expected visible footer links`);
      for (const link of report.footerLinks) {
        assert.ok(
          link.height >= 44,
          `[${width}x${height}] Footer link "${link.text}" must be >= 44px tall, got ${link.height}px`
        );
      }

      assert.ok(report.calNavBtns.length >= 2, `[${width}x${height}] Expected calendar nav buttons`);
      for (const btn of report.calNavBtns) {
        assert.ok(
          btn.width >= 44 && btn.height >= 44,
          `[${width}x${height}] .cal-nav-btn "${btn.text}" must be >= 44x44px, got ${btn.width}x${btn.height}`
        );
      }

      assert.ok(report.calDays.length >= 28, `[${width}x${height}] Expected calendar day buttons`);
      for (const day of report.calDays) {
        assert.ok(
          day.height >= 44 && day.width >= 44,
          `[${width}x${height}] .calendar-day "${day.text}" must be >= 44x44px, got ${day.width}x${day.height}`
        );
      }

      assert.ok(report.periodPills.length > 0, `[${width}x${height}] Expected slot period pills`);
      for (const pill of report.periodPills) {
        assert.ok(
          pill.height >= 44,
          `[${width}x${height}] .slot-period-pill "${pill.text}" must be >= 44px tall, got ${pill.height}px`
        );
      }

      assert.ok(report.timeSlots.length > 0, `[${width}x${height}] Expected time slots`);
      for (const slot of report.timeSlots) {
        assert.ok(
          slot.height >= 44,
          `[${width}x${height}] .time-slot "${slot.text}" must be >= 44px tall, got ${slot.height}px`
        );
      }

      for (const [screen, scrollWidth] of Object.entries(report.overflows)) {
        assert.ok(
          scrollWidth <= width,
          `[${width}x${height}] Screen #${screen} has horizontal overflow: scrollWidth=${scrollWidth} > ${width}`
        );
      }
    };

    await checkViewport(393, 852);
    await checkViewport(390, 844);
    await checkViewport(1440, 900);
  } finally {
    await chrome.close();
    server.close();
  }
});
