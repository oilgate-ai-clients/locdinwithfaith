import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const EXPO_DIST = path.join(ROOT, 'expo', 'dist');
const CARD_CHOOSER_PATH = path.join(ROOT, 'expo', 'components', 'card-chooser.tsx');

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
  await send('DOM.enable');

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

  const close = async () => {
    try {
      ws.close();
    } catch {}
    proc.kill('SIGKILL');
  };

  return { send, evalJs, setViewport, close };
}

/**
 * Offline stub injected before page load so `/admin/decisions` mounts CardLogoChooser
 * without contacting any live Supabase project.
 */
const OFFLINE_ADMIN_STUB = `(() => {
  const SUPABASE_HOST = 'ibialnlmhcdinleajkud.supabase.co';
  const STORAGE_KEY = 'sb-ibialnlmhcdinleajkud-auth-token';
  const nowSec = Math.floor(Date.now() / 1000);
  const fakeUser = {
    id: '00000000-0000-4000-8000-000000000001',
    aud: 'authenticated',
    role: 'authenticated',
    email: 'test-admin@example.com',
    app_metadata: { provider: 'email', providers: ['email'] },
    user_metadata: {},
    created_at: '2026-01-01T00:00:00.000Z',
  };
  const fakeSession = {
    access_token: 'test-access-token',
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: nowSec + 3600,
    refresh_token: 'test-refresh-token',
    user: fakeUser,
  };
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(fakeSession));
    window.localStorage.removeItem('faith.launchDecisions.cardLogoShortlist.v1');
  } catch {}

  const origFetch = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : (input && input.url) || '';
    if (url.includes(SUPABASE_HOST)) {
      const jsonResponse = (data, status = 200) =>
        new Response(JSON.stringify(data), {
          status,
          headers: { 'Content-Type': 'application/json' },
        });
      if (url.includes('/rpc/is_studio_admin')) return jsonResponse(true);
      if (url.includes('/auth/v1/user')) return jsonResponse(fakeUser);
      if (url.includes('/auth/v1/token')) return jsonResponse(fakeSession);
      return jsonResponse([]);
    }
    return origFetch(input, init);
  };
})();`;

test('source checks: CardLogoChooser enforces >= 44px Pressable targets and full accessibility attributes', () => {
  const src = fs.readFileSync(CARD_CHOOSER_PATH, 'utf8');

  // Extract every <Pressable ...> opening tag (may span multiple lines)
  const pressableTags = [...src.matchAll(/<Pressable\b[\s\S]*?>/g)].map((m) => m[0]);
  assert.ok(pressableTags.length >= 13, `Expected at least 13 Pressable elements, found ${pressableTags.length}`);

  for (const tag of pressableTags) {
    // No hardcoded width, height, minWidth, or minHeight below 44
    for (const dimMatch of tag.matchAll(/\b(minWidth|minHeight|width|height)\s*:\s*(\d+)/g)) {
      const [, prop, valStr] = dimMatch;
      const val = Number(valStr);
      assert.ok(
        val >= 44,
        `Pressable hardcodes ${prop}: ${val} (< 44px) in tag:\n${tag}`
      );
    }
    // Every Pressable must have accessibilityRole="button"
    assert.match(tag, /accessibilityRole="button"/, `Pressable missing accessibilityRole="button":\n${tag}`);
  }

  // Header container must use minHeight: 48 and flexWrap: "wrap" instead of fixed height: 34
  assert.doesNotMatch(src, /height:\s*34/, 'CardLogoChooser header must not hardcode height: 34');
  assert.match(src, /minHeight:\s*48[\s\S]*?flexWrap:\s*"wrap"|flexWrap:\s*"wrap"[\s\S]*?minHeight:\s*48/, 'Header must set minHeight: 48 and flexWrap: "wrap"');

  // Grid favorite star button must define testID, role, dynamic label, and accessibilityState
  const gridStarTag = pressableTags.find((t) => /fav-grid-/.test(t));
  assert.ok(gridStarTag, 'Grid favorite star Pressable must define testID={`fav-grid-${d.id}`}');
  assert.match(gridStarTag, /accessibilityRole="button"/, 'Grid star button must set accessibilityRole="button"');
  assert.match(
    gridStarTag,
    /accessibilityLabel=\{on \? `Remove grid star for \$\{d\.name\}` : `Save grid star for \$\{d\.name\}`\}/,
    'Grid star button must set dynamic accessibilityLabel'
  );
  assert.match(
    gridStarTag,
    /accessibilityState=\{\{\s*selected:\s*on\s*\}\}/,
    'Grid star button must set accessibilityState={{ selected: on }}'
  );

  // All toggle and filter controls must define accessibilityState
  const requiredStatefulIds = [
    'filter-',
    'mode-slider',
    'mode-grid',
    'fav-front-',
    'fav-back-',
    'toggle-linked',
    'pick-btn',
    'logo-preview-',
    'qr-off',
    'qr-on',
    'fav-grid-',
  ];
  for (const idPrefix of requiredStatefulIds) {
    const tag = pressableTags.find((t) => t.includes(idPrefix));
    assert.ok(tag, `Expected Pressable matching "${idPrefix}"`);
    assert.match(tag, /accessibilityState=/, `Pressable "${idPrefix}" must define accessibilityState`);
  }
});

test('rendered Chrome CDP check: CardLogoChooser has >= 44px targets, grid star a11y, and zero overflow at 390px and 393px', async (t) => {
  if (!fs.existsSync(path.join(EXPO_DIST, 'index.html'))) {
    t.skip('expo/dist/index.html is not built — run `cd expo && bun run build` to enable rendered CDP check');
    return;
  }
  const chromeBin = findChromeBinary();
  if (!chromeBin) {
    t.skip('No local Chrome/Chromium binary available');
    return;
  }

  const srv = await startStaticServer(EXPO_DIST);
  const cdp = await launchChromeCdp(chromeBin);

  try {
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: OFFLINE_ADMIN_STUB });

    for (const width of [390, 393]) {
      await cdp.setViewport(width, 844);
      await cdp.send('Page.navigate', { url: `${srv.url}/admin/decisions` });

      // Wait for CardLogoChooser (#card-logo-options) to mount
      let mounted = false;
      for (let i = 0; i < 40; i++) {
        mounted = await cdp.evalJs('Boolean(document.getElementById("card-logo-options"))');
        if (mounted) break;
        await new Promise((r) => setTimeout(r, 250));
      }
      assert.equal(mounted, true, `CardLogoChooser (#card-logo-options) did not mount at ${width}px`);
      await new Promise((r) => setTimeout(r, 300));

      // 1. Slider mode checks: overflow and all control sizes >= 44x44
      const sliderAudit = await cdp.evalJs(`(() => {
        const root = document.getElementById('card-logo-options');
        const overflow = document.documentElement.scrollWidth - window.innerWidth;
        const buttons = Array.from(root.querySelectorAll('[role="button"], button'));
        const undersized = [];
        for (const el of buttons) {
          const rect = el.getBoundingClientRect();
          // Use layout offsetWidth/offsetHeight so scaled inactive slides (scale: 0.94) still verify >= 44px base target
          const w = el.offsetWidth || rect.width;
          const h = el.offsetHeight || rect.height;
          if (w < 44 || h < 44) {
            undersized.push({
              testId: el.getAttribute('data-testid') || '',
              label: el.getAttribute('aria-label') || (el.textContent || '').trim(),
              offsetW: Math.round(w),
              offsetH: Math.round(h),
              rectW: Math.round(rect.width),
              rectH: Math.round(rect.height),
            });
          }
        }
        const checkState = (id) => {
          const el = root.querySelector('[data-testid="' + id + '"]');
          return el ? {
            exists: true,
            role: el.getAttribute('role'),
            ariaSelected: el.getAttribute('aria-selected'),
            rectW: Math.round(el.getBoundingClientRect().width),
            rectH: Math.round(el.getBoundingClientRect().height),
          } : { exists: false };
        };
        return {
          overflow,
          buttonCount: buttons.length,
          undersized,
          filterAll: checkState('filter-all'),
          modeSlider: checkState('mode-slider'),
          modeGrid: checkState('mode-grid'),
          toggleLinked: checkState('toggle-linked'),
          pickBtn: checkState('pick-btn'),
          frontPrev: checkState('front-prev'),
          frontNext: checkState('front-next'),
          qrOff: checkState('qr-off'),
          qrOn: checkState('qr-on'),
        };
      })()`);

      assert.ok(
        sliderAudit.overflow <= 0,
        `CardLogoChooser slider mode at ${width}px overflowed horizontally by ${sliderAudit.overflow}px`
      );
      assert.deepEqual(
        sliderAudit.undersized,
        [],
        `Found sub-44px controls in slider mode at ${width}px: ${JSON.stringify(sliderAudit.undersized)}`
      );
      assert.equal(sliderAudit.filterAll.ariaSelected, 'true', 'filter-all should expose aria-selected="true"');
      assert.equal(sliderAudit.modeSlider.ariaSelected, 'true', 'mode-slider should expose aria-selected="true"');
      assert.equal(sliderAudit.modeGrid.ariaSelected, 'false', 'mode-grid should expose aria-selected="false"');
      assert.equal(sliderAudit.toggleLinked.ariaSelected, 'true', 'toggle-linked should expose aria-selected="true"');
      assert.equal(sliderAudit.pickBtn.ariaSelected, 'false', 'pick-btn should expose aria-selected="false"');
      assert.equal(sliderAudit.qrOn.ariaSelected, 'true', 'qr-on should expose aria-selected="true"');
      assert.equal(sliderAudit.qrOff.ariaSelected, 'false', 'qr-off should expose aria-selected="false"');

      // 2. Switch to Grid mode and verify grid star buttons + toggle interaction + zero overflow
      const gridAudit = await cdp.evalJs(`(async () => {
        const root = document.getElementById('card-logo-options');
        const gridBtn = root.querySelector('[data-testid="mode-grid"]');
        if (gridBtn) gridBtn.click();
        await new Promise((r) => setTimeout(r, 250));

        const overflow = document.documentElement.scrollWidth - window.innerWidth;
        const buttons = Array.from(root.querySelectorAll('[role="button"], button'));
        const undersized = [];
        for (const el of buttons) {
          const rect = el.getBoundingClientRect();
          if (rect.width < 44 || rect.height < 44) {
            undersized.push({
              testId: el.getAttribute('data-testid') || '',
              label: el.getAttribute('aria-label') || (el.textContent || '').trim(),
              rectW: Math.round(rect.width),
              rectH: Math.round(rect.height),
            });
          }
        }

        const gridStars = Array.from(root.querySelectorAll('[data-testid^="fav-grid-"]'));
        const firstStar = gridStars[0] || null;
        const before = firstStar ? {
          testId: firstStar.getAttribute('data-testid'),
          role: firstStar.getAttribute('role'),
          label: firstStar.getAttribute('aria-label'),
          selected: firstStar.getAttribute('aria-selected'),
          w: Math.round(firstStar.getBoundingClientRect().width),
          h: Math.round(firstStar.getBoundingClientRect().height),
        } : null;

        if (firstStar) firstStar.click();
        await new Promise((r) => setTimeout(r, 200));

        const afterEl = before ? root.querySelector('[data-testid="' + before.testId + '"]') : null;
        const after = afterEl ? {
          label: afterEl.getAttribute('aria-label'),
          selected: afterEl.getAttribute('aria-selected'),
        } : null;

        return {
          overflow,
          modeGridSelected: root.querySelector('[data-testid="mode-grid"]')?.getAttribute('aria-selected'),
          gridStarCount: gridStars.length,
          undersized,
          before,
          after,
        };
      })()`);

      assert.ok(
        gridAudit.overflow <= 0,
        `CardLogoChooser grid mode at ${width}px overflowed horizontally by ${gridAudit.overflow}px`
      );
      assert.equal(gridAudit.modeGridSelected, 'true', 'mode-grid should expose aria-selected="true" after click');
      assert.ok(gridAudit.gridStarCount > 0, `Expected fav-grid-* buttons in grid mode at ${width}px`);
      assert.deepEqual(
        gridAudit.undersized,
        [],
        `Found sub-44px controls in grid mode at ${width}px: ${JSON.stringify(gridAudit.undersized)}`
      );
      assert.equal(gridAudit.before?.role, 'button', 'Grid star must expose role="button"');
      assert.match(gridAudit.before?.label || '', /^Save grid star for /, 'Grid star must expose Save aria-label');
      assert.equal(gridAudit.before?.selected, 'false', 'Unstarred grid star must expose aria-selected="false"');
      assert.match(gridAudit.after?.label || '', /^Remove grid star for /, 'Starred grid star must expose Remove aria-label');
      assert.equal(gridAudit.after?.selected, 'true', 'Starred grid star must expose aria-selected="true"');
    }
  } finally {
    await cdp.close();
    await srv.close();
  }
});
