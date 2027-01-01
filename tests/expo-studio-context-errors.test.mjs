import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const EXPO_DIST = path.join(ROOT, 'expo', 'dist');

function read(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function findChromeBinary() {
  const candidates = [
    process.env.CHROME_PATH,
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean);
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

const MIME = {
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
  '.ttf': 'font/ttf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

function startStaticServer(rootDir) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const urlPath = (req.url || '/').split('?')[0];
      let filePath = path.join(rootDir, urlPath === '/' ? 'index.html' : urlPath);
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(rootDir, 'index.html');
      }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      fs.createReadStream(filePath).pipe(res);
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        server,
        url: `http://127.0.0.1:${addr.port}`,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

async function launchChromeCdp(chromeBin) {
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
    const timeout = setTimeout(() => reject(new Error('Timed out waiting for Chrome DevTools URL')), 15000);
    let buf = '';
    const onData = (chunk) => {
      buf += chunk.toString('utf8');
      const m = buf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m) {
        clearTimeout(timeout);
        resolve(m[1]);
      }
    };
    proc.stderr.on('data', onData);
    proc.stdout.on('data', onData);
    proc.on('exit', (code) => {
      clearTimeout(timeout);
      reject(new Error(`Chrome exited early with code ${code}: ${buf}`));
    });
  });

  const baseHttp = wsUrl.replace(/^ws:\/\//, 'http://').replace(/\/devtools\/browser\/.*$/, '');
  const listRes = await fetch(`${baseHttp}/json/list`);
  const targets = await listRes.json();
  const pageTarget = targets.find((t) => t.type === 'page') || targets[0];
  assert.ok(pageTarget?.webSocketDebuggerUrl, 'No Chrome page target found');

  const ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });

  let nextId = 1;
  const pending = new Map();

  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(String(ev.data));
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
      else resolve(msg.result);
    }
  });

  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });

  await send('Page.enable');
  await send('Runtime.enable');

  const evalJs = async (expression) => {
    const res = await send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(`JS error: ${res.exceptionDetails.text || JSON.stringify(res.exceptionDetails)}`);
    }
    return res.result?.value;
  };

  const setViewport = async (width, height) => {
    await send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: width < 600,
    });
  };

  const goto = async (url, waitMs = 1500) => {
    await send('Page.navigate', { url });
    await new Promise((r) => setTimeout(r, waitMs));
    for (let i = 0; i < 20; i++) {
      const len = await evalJs('(document.body?.innerText || "").trim().length');
      if (len > 40) break;
      await new Promise((r) => setTimeout(r, 250));
    }
    await new Promise((r) => setTimeout(r, 400));
  };

  const close = async () => {
    try {
      ws.close();
    } catch {}
    proc.kill('SIGKILL');
  };

  return { send, evalJs, setViewport, goto, close };
}

test('StudioProvider exposes loading, failed, and per-source error states without swallowing rejections', () => {
  const studioSrc = read('expo/lib/studio-context.tsx');

  // Must not swallow readSettings, readSiteImages, or readApprovedReviews with .catch(() => undefined)
  assert.doesNotMatch(
    studioSrc,
    /read(Settings|SiteImages|ApprovedReviews)\(\)[\s\S]{0,80}\.catch\(\(\)\s*=>\s*undefined\)/,
    'StudioProvider must not swallow public fetch errors with .catch(() => undefined)'
  );

  // Must use Promise.allSettled for independent per-source handling
  assert.match(
    studioSrc,
    /Promise\.allSettled\(\[\s*readSettings\(\)\s*,\s*readSiteImages\(\)\s*,\s*readApprovedReviews\(\)\s*\]\)/,
    'StudioProvider must settle readSettings, readSiteImages, and readApprovedReviews with Promise.allSettled'
  );

  // Studio interface must expose loading, failed, and per-source error flags
  assert.match(studioSrc, /\bloading:\s*boolean\b/, 'Studio interface must declare loading: boolean');
  assert.match(studioSrc, /\bfailed:\s*boolean\b/, 'Studio interface must declare failed: boolean');
  assert.match(studioSrc, /\bsettingsError:\s*boolean\b/, 'Studio interface must declare settingsError: boolean');
  assert.match(studioSrc, /\bimagesError:\s*boolean\b/, 'Studio interface must declare imagesError: boolean');
  assert.match(studioSrc, /\breviewsError:\s*boolean\b/, 'Studio interface must declare reviewsError: boolean');

  // Home screen must show SkeletonCard while loading and an error card with Retry on studio.reviewsError
  const homeSrc = read('expo/app/(tabs)/index.tsx');
  assert.match(homeSrc, /\bSkeletonCard\b/, 'Home screen must use SkeletonCard while reviews are loading');
  assert.match(homeSrc, /studio\.loading/, 'Home screen must check studio.loading');
  assert.match(homeSrc, /studio\.reviewsError/, 'Home screen must check studio.reviewsError');
  assert.match(homeSrc, /onPress=\{studio\.reload\}/, 'Home screen must wire Retry PillButton to studio.reload');

  // Gallery screen must show loading/error notice in header with Retry on imagesError/settingsError while keeping bundled gallery
  const gallerySrc = read('expo/app/(tabs)/gallery.tsx');
  assert.match(gallerySrc, /studio\.loading/, 'Gallery screen must check studio.loading');
  assert.match(gallerySrc, /studio\.imagesError/, 'Gallery screen must check studio.imagesError');
  assert.match(gallerySrc, /studio\.settingsError/, 'Gallery screen must check studio.settingsError');
  assert.match(gallerySrc, /onPress=\{studio\.reload\}/, 'Gallery screen must wire Retry PillButton to studio.reload');
  assert.match(gallerySrc, /\[\.\.\.uploaded,\s*\.\.\.gallery\]/, 'Gallery screen must keep bundled gallery photos visible');
});

test('Home and Gallery render error states on HTTP 500, preserve partial reads, and recover on Retry', async (t) => {
  assert.ok(
    fs.existsSync(path.join(EXPO_DIST, 'index.html')),
    'expo/dist/index.html is missing — run `cd expo && npx expo export --platform web` first'
  );
  const chromeBin = findChromeBinary();
  if (!chromeBin) {
    t.skip('No local Chrome/Chromium binary available');
    return;
  }

  const srv = await startStaticServer(EXPO_DIST);

  const runSession = async (mockScript, route, width = 390, height = 844) => {
    const cdp = await launchChromeCdp(chromeBin);
    try {
      await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: mockScript });
      await cdp.setViewport(width, height);
      await cdp.goto(`${srv.url}${route}`, 1600);
      return cdp;
    } catch (err) {
      await cdp.close();
      throw err;
    }
  };

  try {
    // 1. Home `/`: HTTP 500 on all 3 studio reads -> shows reviews error + Retry -> Retry with HTTP 200 renders review
    const homeCdp = await runSession(
      `(() => {
        window.__mockMode = 'fail_all';
        const origFetch = window.fetch.bind(window);
        window.fetch = async (input, init) => {
          const url = typeof input === 'string' ? input : (input && input.url) || '';
          if (url.includes('/rest/v1/site_settings') || url.includes('/rest/v1/site_images') || url.includes('/rest/v1/reviews')) {
            if (window.__mockMode === 'fail_all') {
              return new Response(JSON.stringify({ message: 'Internal Server Error' }), {
                status: 500,
                headers: { 'Content-Type': 'application/json' },
              });
            }
            if (url.includes('/rest/v1/reviews')) {
              return new Response(JSON.stringify([
                {
                  id: 'rev-test-1',
                  author_name: 'Test Client',
                  rating: 5,
                  comment: 'Clean retwist and welcoming vibe.',
                  status: 'approved',
                  created_at: '2026-12-01T18:00:00Z',
                },
              ]), { status: 200, headers: { 'Content-Type': 'application/json' } });
            }
            return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
          }
          return origFetch(input, init);
        };
      })();`,
      '/'
    );

    try {
      const failedState = await homeCdp.evalJs(`(() => {
        const text = document.body.innerText || '';
        const retryBtn = Array.from(document.querySelectorAll('[role="button"], button'))
          .find(el => (el.innerText || '').trim() === 'Retry');
        return {
          overflow: document.documentElement.scrollWidth - window.innerWidth,
          hasFromChair: text.includes('From the chair'),
          hasReviewsError: text.includes('Reviews could not be loaded right now.'),
          hasRetry: Boolean(retryBtn),
        };
      })()`);

      assert.ok(failedState.overflow <= 0, `Home error state overflowed horizontally by ${failedState.overflow}px at 390px`);
      assert.equal(failedState.hasFromChair, true, 'Home must keep "From the chair" section visible on reviews error');
      assert.equal(failedState.hasReviewsError, true, 'Home must show plain-language reviews error message on HTTP 500');
      assert.equal(failedState.hasRetry, true, 'Home must render a Retry button on reviews error');

      // Flip mock to HTTP 200 and click Retry
      await homeCdp.evalJs(`(() => {
        window.__mockMode = 'ok';
        const retryBtn = Array.from(document.querySelectorAll('[role="button"], button'))
          .find(el => (el.innerText || '').trim() === 'Retry');
        if (retryBtn) retryBtn.click();
      })()`);
      await new Promise((r) => setTimeout(r, 800));

      const recoveredState = await homeCdp.evalJs(`(() => {
        const text = document.body.innerText || '';
        return {
          hasReviewsError: text.includes('Reviews could not be loaded right now.'),
          hasReviewAuthor: text.includes('Test Client'),
          hasReviewComment: text.includes('Clean retwist and welcoming vibe.'),
        };
      })()`);

      assert.equal(recoveredState.hasReviewsError, false, 'Clicking Retry on Home must clear reviews error after HTTP 200');
      assert.equal(recoveredState.hasReviewAuthor, true, 'Clicking Retry on Home must render fetched review author');
      assert.equal(recoveredState.hasReviewComment, true, 'Clicking Retry on Home must render fetched review comment');
    } finally {
      await homeCdp.close();
    }

    // 2. Gallery `/gallery`: HTTP 500 on site_images -> shows error banner + Retry while bundled gallery stays visible -> Retry clears error
    const galleryCdp = await runSession(
      `(() => {
        window.__mockMode = 'fail_images';
        const origFetch = window.fetch.bind(window);
        window.fetch = async (input, init) => {
          const url = typeof input === 'string' ? input : (input && input.url) || '';
          if (url.includes('/rest/v1/site_images')) {
            if (window.__mockMode === 'fail_images') {
              return new Response(JSON.stringify({ message: 'Internal Server Error' }), {
                status: 500,
                headers: { 'Content-Type': 'application/json' },
              });
            }
            return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
          }
          if (url.includes('/rest/v1/site_settings') || url.includes('/rest/v1/reviews')) {
            return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
          }
          return origFetch(input, init);
        };
      })();`,
      '/gallery'
    );

    try {
      const galleryFailed = await galleryCdp.evalJs(`(() => {
        const text = document.body.innerText || '';
        const retryBtn = Array.from(document.querySelectorAll('[role="button"], button'))
          .find(el => (el.innerText || '').trim() === 'Retry');
        const photoButtons = Array.from(document.querySelectorAll('[role="button"]'))
          .filter(el => (el.getAttribute('aria-label') || '').endsWith(', open photo'));
        return {
          overflow: document.documentElement.scrollWidth - window.innerWidth,
          hasGalleryError: text.includes('Uploaded studio photos could not be loaded right now.'),
          hasRetry: Boolean(retryBtn),
          bundledPhotoCount: photoButtons.length,
        };
      })()`);

      assert.ok(galleryFailed.overflow <= 0, `Gallery error state overflowed horizontally by ${galleryFailed.overflow}px at 390px`);
      assert.equal(galleryFailed.hasGalleryError, true, 'Gallery must show error banner when site_images fails');
      assert.equal(galleryFailed.hasRetry, true, 'Gallery must render a Retry button on images error');
      assert.ok(galleryFailed.bundledPhotoCount >= 4, `Gallery must keep bundled photos visible (found ${galleryFailed.bundledPhotoCount})`);

      await galleryCdp.evalJs(`(() => {
        window.__mockMode = 'ok';
        const retryBtn = Array.from(document.querySelectorAll('[role="button"], button'))
          .find(el => (el.innerText || '').trim() === 'Retry');
        if (retryBtn) retryBtn.click();
      })()`);
      await new Promise((r) => setTimeout(r, 800));

      const galleryRecovered = await galleryCdp.evalJs(`(() => {
        const text = document.body.innerText || '';
        return {
          hasGalleryError: text.includes('Uploaded studio photos could not be loaded right now.'),
        };
      })()`);

      assert.equal(galleryRecovered.hasGalleryError, false, 'Clicking Retry on Gallery must clear error banner after HTTP 200');
    } finally {
      await galleryCdp.close();
    }

    // 3. Partial failure: site_settings succeeds (private studio mode), reviews fails with HTTP 500 -> both states preserved independently
    const partialCdp = await runSession(
      `(() => {
        const origFetch = window.fetch.bind(window);
        window.fetch = async (input, init) => {
          const url = typeof input === 'string' ? input : (input && input.url) || '';
          if (url.includes('/rest/v1/site_settings')) {
            return new Response(JSON.stringify([
              { key: 'app_visibility_json', value: JSON.stringify({ showAddress: false, showPhone: true, showHours: true }) },
            ]), { status: 200, headers: { 'Content-Type': 'application/json' } });
          }
          if (url.includes('/rest/v1/site_images')) {
            return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
          }
          if (url.includes('/rest/v1/reviews')) {
            return new Response(JSON.stringify({ message: 'Database unavailable' }), {
              status: 500,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          return origFetch(input, init);
        };
      })();`,
      '/'
    );

    try {
      const partialState = await partialCdp.evalJs(`(() => {
        const text = document.body.innerText || '';
        return {
          hasPrivateStudioSetting: text.includes('Home Studio · Central Phoenix'),
          hasReviewsError: text.includes('Reviews could not be loaded right now.'),
        };
      })()`);

      assert.equal(partialState.hasPrivateStudioSetting, true, 'Partial reviews failure must preserve successful site_settings read');
      assert.equal(partialState.hasReviewsError, true, 'Partial reviews failure must still display reviews error card');
    } finally {
      await partialCdp.close();
    }
  } finally {
    await srv.close();
  }
});
