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
  const listeners = new Map();

  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(String(ev.data));
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
      else resolve(msg.result);
    } else if (msg.method && listeners.has(msg.method)) {
      for (const fn of listeners.get(msg.method)) fn(msg.params);
    }
  });

  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });

  const on = (method, fn) => {
    if (!listeners.has(method)) listeners.set(method, new Set());
    listeners.get(method).add(fn);
    return () => listeners.get(method)?.delete(fn);
  };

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

  return { send, on, evalJs, setViewport, goto, close };
}

test('source checks: VisitBlock typo, SiteFooter branding, ScreenTitle subtext, and shared Skeleton', () => {
  const brandTsx = read('expo/components/brand.tsx');
  assert.doesNotMatch(
    brandTsx,
    /Home Studio \? Central Phoenix/,
    'VisitBlock must not contain the literal "?" typo in "Home Studio ? Central Phoenix"'
  );
  assert.match(
    brandTsx,
    /Home Studio · Central Phoenix/,
    'VisitBlock must render "Home Studio · Central Phoenix"'
  );
  assert.match(
    brandTsx,
    /Exact address sent after booking/,
    'VisitBlock must render "Exact address sent after booking"'
  );
  assert.doesNotMatch(
    brandTsx,
    /visibility\.showAddress\s*\?\s*\(\s*privateArea\s*\?/,
    'VisitBlock must not nest privateArea inside a visibility.showAddress truthy branch'
  );

  const footerTsx = read('expo/components/brand-footer.tsx');
  assert.doesNotMatch(
    footerTsx,
    /oilgate-brand-footer/i,
    'SiteFooter must not render <oilgate-brand-footer>'
  );
  assert.doesNotMatch(
    footerTsx,
    /Oilgate/i,
    'SiteFooter must not include Oilgate brand text'
  );

  const adminTsx = read('expo/components/admin.tsx');
  assert.match(
    adminTsx,
    /@\/components\/ui\/Skeleton/,
    'Loading in expo/components/admin.tsx must use the shared Skeleton component'
  );
  const indexTsx = read('expo/app/(tabs)/index.tsx');
  assert.match(
    indexTsx,
    /@\/components\/ui\/Skeleton/,
    'Home screen auth loading state must use the shared Skeleton component'
  );
  assert.match(
    indexTsx,
    /DESKTOP_MAX_WIDTH/,
    'Home screen desktop hero image alignment must use DESKTOP_MAX_WIDTH'
  );
});

test('rendered Expo web build passes responsive layout and Oilgate design rules across 390px, 393px, and 1440px', async (t) => {
  assert.ok(
    fs.existsSync(path.join(EXPO_DIST, 'index.html')),
    'expo/dist/index.html is missing — run `cd expo && bun run build` first'
  );
  const chromeBin = findChromeBinary();
  if (!chromeBin) {
    t.skip('No local Chrome/Chromium binary available');
    return;
  }

  const srv = await startStaticServer(EXPO_DIST);
  const cdp = await launchChromeCdp(chromeBin);

  try {
    // 1. Mobile 390px and 393px on `/`
    for (const width of [390, 393]) {
      await cdp.setViewport(width, 844);
      await cdp.goto(`${srv.url}/`);

      const homeStats = await cdp.evalJs(`(() => {
        const overflow = document.documentElement.scrollWidth - window.innerWidth;
        const oilgateFooterCount = document.querySelectorAll('oilgate-brand-footer').length;
        const bodyText = document.body.innerText || '';
        const hasOilgateText = /Powered by Oilgate|Oilgate AI|Oilgate Crew/i.test(bodyText);
        const hasTypo = bodyText.includes('Home Studio ? Central Phoenix');
        const allEls = Array.from(document.querySelectorAll('*'));
        const locEl = allEls.find(el => el.children.length === 0 && (el.textContent || '').trim() === 'Location');
        const hoursEl = allEls.find(el => el.children.length === 0 && (el.textContent || '').trim() === 'Hours');
        const locRect = locEl ? locEl.getBoundingClientRect() : null;
        const hoursRect = hoursEl ? hoursEl.getBoundingClientRect() : null;
        return {
          overflow,
          oilgateFooterCount,
          hasOilgateText,
          hasTypo,
          locRect: locRect ? { top: locRect.top, bottom: locRect.bottom, left: locRect.left, width: locRect.width } : null,
          hoursRect: hoursRect ? { top: hoursRect.top, bottom: hoursRect.bottom, left: hoursRect.left, width: hoursRect.width } : null,
        };
      })()`);

      assert.ok(
        homeStats.overflow <= 0,
        `Home / at ${width}px has horizontal overflow: ${homeStats.overflow}px`
      );
      assert.equal(homeStats.oilgateFooterCount, 0, 'SiteFooter must render zero <oilgate-brand-footer> elements');
      assert.equal(homeStats.hasOilgateText, false, 'SiteFooter must render zero Oilgate brand text');
      assert.equal(homeStats.hasTypo, false, 'Home / must not render "Home Studio ? Central Phoenix"');
      if (homeStats.locRect && homeStats.hoursRect) {
        assert.ok(
          homeStats.hoursRect.top >= homeStats.locRect.bottom - 2,
          `VisitBlock at ${width}px must stack Hours below Location (loc bottom=${homeStats.locRect.bottom}, hours top=${homeStats.hoursRect.top})`
        );
      }
    }

    // 2. Desktop 1440x900 on `/` — hero CTA width < 520px, no overlap with portrait, portrait aligned to DESKTOP_MAX_WIDTH = 1160
    await cdp.setViewport(1440, 900);
    await cdp.goto(`${srv.url}/`);

    const desktopHero = await cdp.evalJs(`(() => {
      const overflow = document.documentElement.scrollWidth - window.innerWidth;
      const buttons = Array.from(document.querySelectorAll('[role="button"], button'));
      const cta = buttons.find(el => /Book (a )?Retwist|Book with Faith/i.test(el.innerText || ''));
      const img = document.querySelector('img[alt="Faith retwisting a client\\'s locs"]')
        || document.querySelector('[aria-label="Faith retwisting a client\\'s locs"]');
      const ctaRect = cta ? cta.getBoundingClientRect() : null;
      const imgRect = img ? img.getBoundingClientRect() : null;
      const wideContainer = Array.from(document.querySelectorAll('div'))
        .find(d => Math.abs(d.getBoundingClientRect().width - 1160) <= 1);
      const wideRect = wideContainer ? wideContainer.getBoundingClientRect() : null;
      return {
        overflow,
        wideRect: wideRect ? { left: wideRect.left, right: wideRect.right, width: wideRect.width } : null,
        ctaRect: ctaRect ? { left: ctaRect.left, right: ctaRect.right, width: ctaRect.width, top: ctaRect.top, bottom: ctaRect.bottom } : null,
        imgRect: imgRect ? { left: imgRect.left, right: imgRect.right, width: imgRect.width, top: imgRect.top, bottom: imgRect.bottom } : null,
      };
    })()`);

    assert.ok(desktopHero.overflow <= 0, `Home / at 1440px has horizontal overflow: ${desktopHero.overflow}px`);
    assert.ok(desktopHero.ctaRect, 'Desktop hero CTA button not found');
    assert.ok(desktopHero.imgRect, 'Desktop hero portrait image not found');
    assert.ok(desktopHero.wideRect, 'Desktop DESKTOP_MAX_WIDTH=1160 container not found');
    assert.ok(
      desktopHero.ctaRect.width < 520,
      `Desktop hero CTA width must be < 520px, got ${Math.round(desktopHero.ctaRect.width)}px`
    );
    assert.ok(
      desktopHero.ctaRect.right <= desktopHero.imgRect.left + 1,
      `Desktop hero CTA (right=${Math.round(desktopHero.ctaRect.right)}) must not overlap portrait image (left=${Math.round(desktopHero.imgRect.left)})`
    );
    assert.ok(
      Math.abs(desktopHero.imgRect.right - desktopHero.wideRect.right) <= 2,
      `Desktop hero portrait right edge (${desktopHero.imgRect.right}) must align with DESKTOP_MAX_WIDTH=1160 container right edge (${desktopHero.wideRect.right})`
    );

    // 3. Home auth layout shift check (measure "From the chair" top while auth loads vs after settled)
    await cdp.setViewport(1440, 900);
    await cdp.send('Page.navigate', { url: `${srv.url}/` });
    const ySamples = [];
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 100));
      const y = await cdp.evalJs(`(() => {
        const el = Array.from(document.querySelectorAll('[role="heading"], h1, h2, div'))
          .find(n => n.children.length === 0 && (n.textContent || '').trim() === 'From the chair');
        return el ? el.getBoundingClientRect().top : null;
      })()`);
      if (typeof y === 'number') ySamples.push(y);
    }
    assert.ok(ySamples.length >= 2, 'Expected "From the chair" section to render during home load');
    const maxShift = Math.max(...ySamples) - Math.min(...ySamples);
    assert.ok(
      maxShift <= 16,
      `Home screen shifted vertically by ${Math.round(maxShift)}px during auth load (samples: ${ySamples.map((n) => Math.round(n)).join(', ')})`
    );

    // 4. ScreenTitle zero visible subtext on /services and /gallery
    await cdp.setViewport(393, 844);
    await cdp.goto(`${srv.url}/services`);
    const servicesCheck = await cdp.evalJs(`(() => ({
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      hasSubtext: (document.body.innerText || '').includes('At the studio or mobile across the Phoenix metro'),
    }))()`);
    assert.ok(servicesCheck.overflow <= 0, `/services at 393px overflowed by ${servicesCheck.overflow}px`);
    assert.equal(servicesCheck.hasSubtext, false, 'ScreenTitle on /services must not render visible detail subtext');

    await cdp.goto(`${srv.url}/gallery`);
    const galleryCheck = await cdp.evalJs(`(() => ({
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      hasSubtext: (document.body.innerText || '').includes("Faith's own work, from the chair"),
    }))()`);
    assert.ok(galleryCheck.overflow <= 0, `/gallery at 393px overflowed by ${galleryCheck.overflow}px`);
    assert.equal(galleryCheck.hasSubtext, false, 'ScreenTitle on /gallery must not render visible detail subtext');

    // 5. Mobile 390px and 393px on `/book`: step bar clipping, Step 4 full-row clickable >= 44px, and long address SummaryRow wrap
    for (const width of [390, 393]) {
      await cdp.setViewport(width, 844);
      await cdp.goto(`${srv.url}/book`);

      const bookCheck = await cdp.evalJs(`(() => {
        const overflow = document.documentElement.scrollWidth - window.innerWidth;
        const tablist = document.querySelector('[role="tablist"]');
        const tabs = tablist ? Array.from(tablist.querySelectorAll('[role="tab"]')) : [];
        const dateTab = tabs.find(t => (t.textContent || '').includes('Date & Time'));
        let dateLabelClipped = true;
        if (dateTab) {
          const textNode = Array.from(dateTab.querySelectorAll('*'))
            .find(el => el.children.length === 0 && (el.textContent || '').trim() === 'Date & Time');
          if (textNode) {
            dateLabelClipped = textNode.scrollWidth > textNode.clientWidth + 1;
          }
        }
        const buttons = Array.from(document.querySelectorAll('[role="button"], button'));
        const accountRowBtn = buttons.find(b => (b.innerText || '').includes('Create a free account') && (b.innerText || '').includes('Sign up'));
        const signUpBtn = buttons.find(b => (b.innerText || '').trim() === 'Sign up');
        return {
          overflow,
          tabCount: tabs.length,
          hasDateTab: Boolean(dateTab),
          dateLabelClipped,
          accountRowClickable: Boolean(accountRowBtn),
          accountRowHeight: accountRowBtn ? accountRowBtn.getBoundingClientRect().height : 0,
          signUpOnlyHeight: signUpBtn ? signUpBtn.getBoundingClientRect().height : null,
        };
      })()`);

      assert.ok(bookCheck.overflow <= 0, `/book at ${width}px has horizontal overflow: ${bookCheck.overflow}px`);
      assert.equal(bookCheck.tabCount, 4, `Expected 4 booking step tabs at ${width}px`);
      assert.equal(bookCheck.hasDateTab, true, `Expected "Date & Time" step tab at ${width}px`);
      assert.equal(bookCheck.dateLabelClipped, false, `"Date & Time" step tab must not clip at ${width}px`);
      assert.equal(
        bookCheck.accountRowClickable,
        true,
        `Step 4 "Create a free account" card must be full-row clickable at ${width}px`
      );
      assert.ok(
        bookCheck.accountRowHeight >= 44,
        `Step 4 account card touch target must be >= 44px, got ${bookCheck.accountRowHeight}px`
      );
    }

    // Verify long mobile visit address wraps cleanly in SummaryRow at 393px
    await cdp.setViewport(393, 844);
    await cdp.goto(`${srv.url}/book?location=mobile&service=retwist`);
    const reviewOverflow = await cdp.evalJs(`(async () => {
      const setNativeValue = (el, val) => {
        const proto = Object.getPrototypeOf(el);
        const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
        if (setter) setter.call(el, val);
        else el.value = val;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      };
      const addr = document.querySelector('input[placeholder="Street, city, ZIP"]');
      if (addr) setNativeValue(addr, '12345 North Scottsdale Superlongavenue Boulevard Apartment 402B, Phoenix, AZ 85004');
      await new Promise(r => setTimeout(r, 200));
      // Pick first enabled date radio option (contains open times)
      const dayBtn = Array.from(document.querySelectorAll('[role="radio"]'))
        .find(b => /open times/i.test(b.getAttribute('aria-label') || '') && b.getAttribute('aria-disabled') !== 'true');
      if (dayBtn) dayBtn.click();
      await new Promise(r => setTimeout(r, 250));
      // Pick first time slot radio option (e.g. AM/PM)
      const timeBtn = Array.from(document.querySelectorAll('[role="radio"]'))
        .find(b => /^\\d{1,2}:\\d{2}\\s*(AM|PM)$/i.test((b.innerText || '').trim()));
      if (timeBtn) timeBtn.click();
      await new Promise(r => setTimeout(r, 200));
      const nameInput = document.querySelector('#book-name');
      const emailInput = document.querySelector('#book-email');
      const phoneInput = document.querySelector('#book-phone');
      if (nameInput) setNativeValue(nameInput, 'Test Client');
      if (emailInput) setNativeValue(emailInput, 'client@example.com');
      if (phoneInput) setNativeValue(phoneInput, '5555550100');
      await new Promise(r => setTimeout(r, 200));
      const reviewBtn = Array.from(document.querySelectorAll('[role="button"]'))
        .find(b => /Review appointment/i.test(b.innerText || ''));
      if (reviewBtn) reviewBtn.click();
      await new Promise(r => setTimeout(r, 350));
      return {
        hasReviewHeading: (document.body.innerText || '').includes('Review your booking'),
        hasAddressInSummary: (document.body.innerText || '').includes('Superlongavenue'),
        overflow: document.documentElement.scrollWidth - window.innerWidth,
      };
    })()`);

    assert.equal(reviewOverflow.hasReviewHeading, true, 'Expected to reach Review your booking summary');
    assert.equal(reviewOverflow.hasAddressInSummary, true, 'Expected long visit address in SummaryRow');
    assert.ok(
      reviewOverflow.overflow <= 0,
      `Booking review summary with long mobile address overflowed by ${reviewOverflow.overflow}px at 393px`
    );
  } finally {
    await cdp.close();
    await srv.close();
  }
});

test('VisitBlock renders private studio notice when showAddress is false (including when showPhone and showHours are false)', async (t) => {
  assert.ok(
    fs.existsSync(path.join(EXPO_DIST, 'index.html')),
    'expo/dist/index.html is missing — run `cd expo && bun run build` first'
  );
  const chromeBin = findChromeBinary();
  if (!chromeBin) {
    t.skip('No local Chrome/Chromium binary available');
    return;
  }

  const srv = await startStaticServer(EXPO_DIST);

  const runWithVisibility = async (visibility, width, height) => {
    const cdp = await launchChromeCdp(chromeBin);
    try {
      const payload = JSON.stringify([
        { key: 'app_visibility_json', value: JSON.stringify(visibility) },
      ]);
      await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
        source: `(() => {
          const origFetch = window.fetch.bind(window);
          window.fetch = async (input, init) => {
            const url = typeof input === 'string' ? input : (input && input.url) || '';
            if (url.includes('/rest/v1/site_settings')) {
              return new Response(${JSON.stringify(payload)}, {
                status: 200,
                headers: { 'Content-Type': 'application/json' },
              });
            }
            return origFetch(input, init);
          };
        })();`,
      });
      await cdp.setViewport(width, height);
      await cdp.goto(`${srv.url}/`, 1800);
      return await cdp.evalJs(`(() => {
        const overflow = document.documentElement.scrollWidth - window.innerWidth;
        const bodyText = document.body.innerText || '';
        const allEls = Array.from(document.querySelectorAll('*'));
        const locEl = allEls.find(el => el.children.length === 0 && (el.textContent || '').trim() === 'Location');
        const hoursEl = allEls.find(el => el.children.length === 0 && (el.textContent || '').trim() === 'Hours');
        const mapLink = document.querySelector('[aria-label^="Open map for"]');
        const callLink = document.querySelector('[aria-label^="Call "]');
        const locRect = locEl ? locEl.getBoundingClientRect() : null;
        const hoursRect = hoursEl ? hoursEl.getBoundingClientRect() : null;
        return {
          overflow,
          hasLocationHeading: Boolean(locEl),
          hasHoursHeading: Boolean(hoursEl),
          hasPrivateTitle: bodyText.includes('Home Studio · Central Phoenix'),
          hasPrivateNote: bodyText.includes('Exact address sent after booking'),
          hasMapLink: Boolean(mapLink),
          hasCallLink: Boolean(callLink),
          locRect: locRect ? { top: locRect.top, bottom: locRect.bottom, left: locRect.left } : null,
          hoursRect: hoursRect ? { top: hoursRect.top, bottom: hoursRect.bottom, left: hoursRect.left } : null,
        };
      })()`);
    } finally {
      await cdp.close();
    }
  };

  try {
    // Private mode with phone & hours visible: 390px stacked and 1440px side-by-side
    const mobilePrivate = await runWithVisibility(
      { showAddress: false, showPhone: true, showHours: true },
      390,
      844
    );
    assert.ok(mobilePrivate.overflow <= 0, `Private mode at 390px overflowed by ${mobilePrivate.overflow}px`);
    assert.equal(mobilePrivate.hasLocationHeading, true, 'Private mode must render Location heading at 390px');
    assert.equal(mobilePrivate.hasPrivateTitle, true, 'Private mode must render "Home Studio · Central Phoenix" at 390px');
    assert.equal(mobilePrivate.hasPrivateNote, true, 'Private mode must render "Exact address sent after booking" at 390px');
    assert.equal(mobilePrivate.hasMapLink, false, 'Private mode must not render clickable street address map link');
    assert.ok(
      mobilePrivate.locRect && mobilePrivate.hoursRect && mobilePrivate.hoursRect.top >= mobilePrivate.locRect.bottom - 2,
      'Private mode at 390px must stack Hours below Location'
    );

    const desktopPrivate = await runWithVisibility(
      { showAddress: false, showPhone: true, showHours: true },
      1440,
      900
    );
    assert.ok(desktopPrivate.overflow <= 0, `Private mode at 1440px overflowed by ${desktopPrivate.overflow}px`);
    assert.equal(desktopPrivate.hasLocationHeading, true, 'Private mode must render Location heading at 1440px');
    assert.equal(desktopPrivate.hasPrivateTitle, true, 'Private mode must render "Home Studio · Central Phoenix" at 1440px');
    assert.equal(desktopPrivate.hasPrivateNote, true, 'Private mode must render "Exact address sent after booking" at 1440px');
    assert.equal(desktopPrivate.hasMapLink, false, 'Private mode must not render clickable street address map link at 1440px');

    // Edge case: showAddress, showPhone, and showHours all false
    const allOff = await runWithVisibility(
      { showAddress: false, showPhone: false, showHours: false },
      390,
      844
    );
    assert.ok(allOff.overflow <= 0, `All-off private mode at 390px overflowed by ${allOff.overflow}px`);
    assert.equal(allOff.hasLocationHeading, true, 'Location heading must remain visible when showAddress, showPhone, and showHours are all false');
    assert.equal(allOff.hasPrivateTitle, true, '"Home Studio · Central Phoenix" must render when showAddress, showPhone, and showHours are all false');
    assert.equal(allOff.hasPrivateNote, true, '"Exact address sent after booking" must render when showAddress, showPhone, and showHours are all false');
    assert.equal(allOff.hasMapLink, false, 'No map link should render when showAddress is false');
    assert.equal(allOff.hasCallLink, false, 'No phone link should render when showPhone is false');
    assert.equal(allOff.hasHoursHeading, false, 'No Hours heading should render when showHours is false');
  } finally {
    await srv.close();
  }
});
