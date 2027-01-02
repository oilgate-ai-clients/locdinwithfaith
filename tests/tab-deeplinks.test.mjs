import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function extractRouterInlineScript(html) {
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  for (const m of html.matchAll(re)) {
    const attrs = m[1];
    const body = m[2];
    if (/\bsrc=/i.test(attrs) || /\btype=["']application\/ld\+json["']/i.test(attrs)) continue;
    if (body.includes('const PUBLIC_SCREENS') && body.includes('function route()')) {
      return body;
    }
  }
  throw new Error('Could not find inline router script in index.html');
}

function makeClassList(initial = []) {
  const set = new Set(initial);
  return {
    add: (...cls) => cls.forEach((c) => set.add(c)),
    remove: (...cls) => cls.forEach((c) => set.delete(c)),
    toggle: (c, force) => {
      if (force === undefined) {
        if (set.has(c)) { set.delete(c); return false; }
        set.add(c); return true;
      }
      if (force) set.add(c); else set.delete(c);
      return !!force;
    },
    contains: (c) => set.has(c),
  };
}

function runLegacyRouter({ search = '', hash = '', storage = {} } = {}) {
  const html = read('index.html');
  const scriptSrc = extractRouterInlineScript(html);

  const screenIds = ['home', 'services', 'book', 'gallery', 'about', 'policies', 'account', 'admin'];
  const screens = new Map();
  for (const id of screenIds) {
    screens.set(id, {
      id,
      classList: makeClassList(['screen']),
      matches: (sel) => sel === '.screen',
      focus: () => {},
    });
  }

  const navLinks = screenIds
    .filter((id) => id !== 'admin')
    .map((id) => ({
      dataset: { s: id },
      hash: `#${id}`,
      attrs: new Map(),
      classList: makeClassList(),
      closest: (sel) => (sel === '.snav' && id !== 'account' ? {} : null),
      setAttribute(k, v) { this.attrs.set(k, v); },
      removeAttribute(k) { this.attrs.delete(k); },
      scrollIntoView: () => {},
    }));

  const siteHeader = { style: { display: '' } };
  const stickyBar = { hidden: false };
  const storageMap = new Map(Object.entries(storage));

  const locationObj = { search, hash };
  const historyCalls = [];
  const listeners = new Map();

  const documentMock = {
    body: { classList: makeClassList() },
    getElementById: (id) => screens.get(id) || null,
    querySelector: (sel) => {
      if (sel === '#siteh') return siteHeader;
      if (sel === '#mobile-sticky-bar') return stickyBar;
      if (sel === '.screen.on') {
        for (const s of screens.values()) {
          if (s.classList.contains('on')) return s;
        }
        return null;
      }
      return null;
    },
    querySelectorAll: (sel) => {
      if (sel === '.screen') return [...screens.values()];
      if (sel === '.snav a, #header-account-btn') return navLinks;
      return [];
    },
  };

  const windowMock = {
    addEventListener: (ev, fn) => {
      if (!listeners.has(ev)) listeners.set(ev, []);
      listeners.get(ev).push(fn);
    },
    scrollTo: () => {},
    __FAITH_AUTH_CALLBACK__: undefined,
    FAITH_NAVIGATE: undefined,
  };

  const sandbox = {
    window: windowMock,
    document: documentMock,
    location: locationObj,
    URLSearchParams,
    ResizeObserver: undefined,
    sessionStorage: {
      getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
      setItem: (k, v) => storageMap.set(k, String(v)),
    },
    history: {
      replaceState: (_state, _title, url) => {
        historyCalls.push(url);
        const parsed = new URL(url, 'https://example.test');
        locationObj.search = parsed.search;
        locationObj.hash = parsed.hash;
      },
    },
  };

  vm.runInNewContext(scriptSrc, sandbox);

  const activeScreen = () => {
    for (const s of screens.values()) {
      if (s.classList.contains('on')) return s.id;
    }
    return null;
  };

  return {
    activeScreen,
    authCallback: windowMock.__FAITH_AUTH_CALLBACK__,
    historyCalls,
    headerDisplay: () => siteHeader.style.display,
    triggerHashChange: (nextHash, nextSearch) => {
      locationObj.hash = nextHash;
      if (nextSearch !== undefined) locationObj.search = nextSearch;
      for (const fn of listeners.get('hashchange') || []) fn();
    },
  };
}

test('legacy index.html route() resolves all PUBLIC_SCREENS via ?tab= when hash is empty', () => {
  const publicScreens = ['home', 'services', 'book', 'gallery', 'about', 'policies', 'account'];
  for (const slug of publicScreens) {
    const res = runLegacyRouter({ search: `?tab=${slug}` });
    assert.equal(
      res.activeScreen(),
      slug,
      `GET /?tab=${slug} should activate screen "${slug}"`
    );
  }
});

test('legacy index.html route() normalizes mixed-case/whitespace ?tab= and falls back to home for unknown or non-public values', () => {
  assert.equal(runLegacyRouter({ search: '?tab=SERVICES' }).activeScreen(), 'services');
  assert.equal(runLegacyRouter({ search: '?tab=%20Gallery%20' }).activeScreen(), 'gallery');
  assert.equal(runLegacyRouter({ search: '?tab=services', hash: '#' }).activeScreen(), 'services');

  assert.equal(runLegacyRouter({ search: '?tab=invalid' }).activeScreen(), 'home');
  assert.equal(runLegacyRouter({ search: '?tab=' }).activeScreen(), 'home');
  assert.equal(runLegacyRouter({ search: '?tab=admin' }).activeScreen(), 'home');
  assert.equal(runLegacyRouter({ search: '', hash: '' }).activeScreen(), 'home');
  assert.equal(runLegacyRouter({ search: '', hash: '#' }).activeScreen(), 'home');
});

test('legacy index.html route() gives explicit hash routes precedence over ?tab=', () => {
  assert.equal(runLegacyRouter({ hash: '#services' }).activeScreen(), 'services');
  assert.equal(runLegacyRouter({ search: '?tab=gallery', hash: '#services' }).activeScreen(), 'services');
  assert.equal(runLegacyRouter({ hash: '#admin?tab=bookings' }).activeScreen(), 'admin');
  assert.equal(runLegacyRouter({ search: '?tab=services', hash: '#admin?tab=bookings' }).activeScreen(), 'admin');
});

test('legacy index.html route() preserves auth callback handling ahead of ?tab=', () => {
  const accountCb = runLegacyRouter({ search: '?tab=services&code=abc123&auth_target=account' });
  assert.equal(accountCb.authCallback?.target, 'account');
  assert.equal(accountCb.activeScreen(), 'account');

  const adminCb = runLegacyRouter({ search: '?tab=gallery&code=abc123&auth_target=admin' });
  assert.equal(adminCb.authCallback?.target, 'admin');
  assert.equal(adminCb.activeScreen(), 'admin');

  const tokenHash = runLegacyRouter({ search: '?tab=services', hash: '#access_token=tok123' });
  assert.equal(tokenHash.authCallback?.target, 'admin');
  assert.equal(tokenHash.activeScreen(), 'admin');
});

test('expo web tab resolver maps all seven public screens and ignores admin and unknown values', async () => {
  const tabsMod = await import(new URL('../expo/lib/tabs.ts', import.meta.url));
  assert.equal(typeof tabsMod.resolveTabQueryRoute, 'function', 'expo/lib/tabs.ts must export resolveTabQueryRoute');

  assert.equal(tabsMod.resolveTabQueryRoute('home'), '/');
  assert.equal(tabsMod.resolveTabQueryRoute('services'), '/services');
  assert.equal(tabsMod.resolveTabQueryRoute('gallery'), '/gallery');
  assert.equal(tabsMod.resolveTabQueryRoute('book'), '/book');
  assert.equal(tabsMod.resolveTabQueryRoute('account'), '/account');
  assert.equal(tabsMod.resolveTabQueryRoute('about'), '/about');
  assert.equal(tabsMod.resolveTabQueryRoute('policies'), '/policies');

  assert.equal(tabsMod.resolveTabQueryRoute('SERVICES'), '/services');
  assert.equal(tabsMod.resolveTabQueryRoute('  Gallery  '), '/gallery');
  assert.equal(tabsMod.resolveTabQueryRoute('  BOOK '), '/book');
  assert.equal(tabsMod.resolveTabQueryRoute('Account'), '/account');
  assert.equal(tabsMod.resolveTabQueryRoute('\tAbout\n'), '/about');
  assert.equal(tabsMod.resolveTabQueryRoute('POLICIES'), '/policies');
  assert.equal(tabsMod.resolveTabQueryRoute(['services', 'gallery']), '/services');
  assert.equal(tabsMod.resolveTabQueryRoute(['book', 'home']), '/book');

  assert.equal(tabsMod.resolveTabQueryRoute('invalid'), null);
  assert.equal(tabsMod.resolveTabQueryRoute('admin'), null);
  assert.equal(tabsMod.resolveTabQueryRoute('  ADMIN  '), null);
  assert.equal(tabsMod.resolveTabQueryRoute('sign-in'), null);
  assert.equal(tabsMod.resolveTabQueryRoute(''), null);
  assert.equal(tabsMod.resolveTabQueryRoute('   '), null);
  assert.equal(tabsMod.resolveTabQueryRoute(undefined), null);
});

test('expo/app/(tabs)/_layout.web.tsx reads tab query param and calls router.replace without redirect loops', () => {
  const layoutWeb = read('expo/app/(tabs)/_layout.web.tsx');
  assert.match(
    layoutWeb,
    /use(?:Global|Local)SearchParams/,
    '_layout.web.tsx must read search params via expo-router'
  );
  assert.match(
    layoutWeb,
    /resolveTabQueryRoute/,
    '_layout.web.tsx must resolve tab query values via resolveTabQueryRoute'
  );
  assert.match(
    layoutWeb,
    /router\.replace\(/,
    '_layout.web.tsx must navigate using router.replace'
  );
});
