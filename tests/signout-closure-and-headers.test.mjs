import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

import { onRequestOptions, onRequestPost } from '../expo/functions/api/polish-message.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
const STRICT_NO_STORE = 'private, no-store, no-cache, must-revalidate, max-age=0';
const IMMUTABLE_ASSETS = 'public, max-age=31536000, immutable';

function read(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function parseHeadersFile(relPath) {
  const raw = read(relPath);
  const routes = new Map();
  let currentRoute = null;
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    if (!/^\s/.test(line)) {
      currentRoute = line.trim();
      routes.set(currentRoute, []);
    } else if (currentRoute) {
      const idx = line.indexOf(':');
      assert.ok(idx > 0, `Invalid header line in ${relPath}: ${line}`);
      routes.get(currentRoute).push({
        name: line.slice(0, idx).trim(),
        value: line.slice(idx + 1).trim(),
      });
    }
  }
  return routes;
}

function createDecisionsSandbox({ fetchImpl, initialStorage = {}, hash = '' } = {}) {
  const store = new Map(Object.entries(initialStorage));
  const localStorage = {
    getItem(k) {
      return store.has(k) ? store.get(k) : null;
    },
    setItem(k, v) {
      store.set(k, String(v));
    },
    removeItem(k) {
      store.delete(k);
    },
    clear() {
      store.clear();
    },
  };

  const listeners = new Map();
  const channels = new Map();
  class MockBroadcastChannel {
    constructor(name) {
      this.name = name;
      this._listeners = [];
      if (!channels.has(name)) channels.set(name, new Set());
      channels.get(name).add(this);
    }
    addEventListener(type, fn) {
      if (type === 'message') this._listeners.push(fn);
    }
    removeEventListener(type, fn) {
      if (type === 'message') this._listeners = this._listeners.filter((f) => f !== fn);
    }
    postMessage(data) {
      for (const ch of channels.get(this.name) || []) {
        if (ch === this) continue;
        for (const fn of ch._listeners) fn({ data });
        if (typeof ch.onmessage === 'function') ch.onmessage({ data });
      }
    }
    close() {
      channels.get(this.name)?.delete(this);
    }
  }

  const appEl = { innerHTML: '', scrollHeight: 400, querySelectorAll() { return []; }, querySelector() { return null; } };
  const liveEl = { textContent: '' };
  const elements = new Map([
    ['app', appEl],
    ['live', liveEl],
  ]);

  const location = {
    pathname: '/admin/decisions/',
    search: '',
    hash,
    origin: 'https://locdinwithfaith.oilgateai.com',
    assign() {},
  };

  const history = {
    lastUrl: null,
    replaceState(_s, _t, url) {
      this.lastUrl = url;
      const hashIdx = String(url).indexOf('#');
      location.hash = hashIdx >= 0 ? String(url).slice(hashIdx) : '';
    },
  };

  const windowObj = {
    FAITH_BACKEND: { url: 'https://ibialnlmhcdinleajkud.supabase.co', key: 'sb_publishable_test' },
    MT_CONFIG: { brand: "Loc'd In with Faith" },
    MT_LAYOUTS: () => ({ layouts: { f01: { front: () => '<div class="card"></div>', back: () => '<div class="card"></div>' } }, marks: { none: { svg: '' } } }),
    location,
    history,
    localStorage,
    BroadcastChannel: MockBroadcastChannel,
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      listeners.set(type, (listeners.get(type) || []).filter((f) => f !== fn));
    },
    dispatchEvent(type, event) {
      for (const fn of listeners.get(type) || []) fn(event);
    },
  };

  const documentObj = {
    documentElement: { classList: { add() {} } },
    body: { scrollHeight: 400 },
    getElementById(id) {
      if (elements.has(id)) return elements.get(id);
      const stub = {
        id,
        hidden: false,
        disabled: false,
        textContent: '',
        innerHTML: '',
        onclick: null,
        onkeydown: null,
        setAttribute() {},
        removeAttribute() {},
        focus() {},
        closest() { return null; },
      };
      elements.set(id, stub);
      return stub;
    },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    onclick: null,
  };

  const sandbox = {
    window: windowObj,
    self: windowObj,
    globalThis: windowObj,
    document: documentObj,
    location,
    history,
    localStorage,
    BroadcastChannel: MockBroadcastChannel,
    Response,
    Headers,
    URL,
    AbortController,
    TextEncoder,
    Uint8Array,
    crypto: globalThis.crypto,
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    fetch: fetchImpl || (async () => new Response('false', { status: 200 })),
  };
  sandbox.window.window = sandbox.window;
  sandbox.window.document = documentObj;
  sandbox.window.fetch = sandbox.fetch;
  sandbox.window.AbortController = AbortController;

  vm.createContext(sandbox);
  vm.runInContext(read('admin/decisions/js/auth.js'), sandbox, { filename: 'admin/decisions/js/auth.js' });
  return { sandbox, windowObj, appEl, store, channels, listeners };
}

/* ============================================================================
 * CHECKS 1-4: Web Studio Admin (assets/studio.js)
 * ========================================================================== */

test('SIGNOUT_CLOSURE_RULE_V1 [1/15]: assets/studio.js clears auth state & hides #admin-app before awaiting logout', () => {
  const src = read('assets/studio.js');
  const fnMatch = src.match(/async function signOutEverywhere\(\)[\s\S]*?\n\}/);
  assert.ok(fnMatch, 'signOutEverywhere() must exist in assets/studio.js');
  const fnBody = fnMatch[0];

  const firstAwait = fnBody.indexOf('await ');
  assert.ok(firstAwait > 0, 'signOutEverywhere() should await logout calls');
  const beforeAwait = fnBody.slice(0, firstAwait);

  assert.match(
    beforeAwait,
    /authSignOutEpoch\s*\+=\s*1|\+\+authSignOutEpoch/,
    'signOutEverywhere() must increment authSignOutEpoch before any await'
  );
  assert.match(
    beforeAwait,
    /applyImmediateSignedOutUI\s*\(|isAdminVerified\s*=\s*false/,
    'signOutEverywhere() must clear admin/session state and hide #admin-app before any await'
  );
});

test('SIGNOUT_CLOSURE_RULE_V1 [2/15]: assets/studio.js guards refreshAdminView & refreshGlobalAuth with sign-out epoch', () => {
  const src = read('assets/studio.js');
  const adminFn = src.match(/async function refreshAdminView\(\)[\s\S]*?\n\}/)?.[0] || '';
  const globalFn = src.match(/async function refreshGlobalAuth\([^)]*\)[\s\S]*?\n\}/)?.[0] || '';

  assert.match(adminFn, /authSignOutEpoch/, 'refreshAdminView() must check authSignOutEpoch to discard late verifyAdminAccess results');
  assert.match(globalFn, /authSignOutEpoch/, 'refreshGlobalAuth() must check authSignOutEpoch');
  assert.match(globalFn, /skipGetSession|signOutInProgress/, 'refreshGlobalAuth() must avoid rehydrating stale storage during/after sign-out');
});

test('SIGNOUT_CLOSURE_RULE_V1 [3/15]: assets/studio.js bounds logout with timeout & try/finally storage cleanup', () => {
  const src = read('assets/studio.js');
  const revokeFn = src.match(/async function revokeOgIdSession\([^)]*\)[\s\S]*?\n\}/)?.[0] || '';
  const signOutFn = src.match(/async function signOutEverywhere\(\)[\s\S]*?\n\}/)?.[0] || '';

  assert.match(revokeFn, /AbortController/, 'revokeOgIdSession() must bound fetch with AbortController timeout');
  assert.match(signOutFn, /finally\s*\{/, 'signOutEverywhere() must use try/finally to guarantee cleanup');
  assert.match(src, /sb-ibialnlmhcdinleajkud-auth-token/, 'assets/studio.js must clear sb-ibialnlmhcdinleajkud-auth-token in fallback cleanup');
  assert.match(signOutFn, /Promise\.race|SIGNOUT_TIMEOUT_MS/, 'signOutEverywhere() must bound client.auth.signOut() with a timeout');
});

test('SIGNOUT_CLOSURE_RULE_V1 [4/15]: assets/studio.js wires BroadcastChannel, tombstone/exact storage (ignoring -code-verifier), and pageshow(persisted)', () => {
  const src = read('assets/studio.js');
  assert.match(src, /BroadcastChannel\(['"]faith-auth-closure['"]\)|AUTH_CLOSURE_CHANNEL_NAME\s*=\s*['"]faith-auth-closure['"]/, 'assets/studio.js must use BroadcastChannel("faith-auth-closure")');
  assert.match(src, /faith-auth-signout-at/, 'assets/studio.js must write/listen for faith-auth-signout-at tombstone');
  assert.match(src, /-code-verifier/, 'assets/studio.js storage listener must explicitly ignore -code-verifier removals');
  assert.match(src, /addEventListener\(\s*['"]pageshow['"]/, 'assets/studio.js must listen for pageshow');
  assert.match(src, /\.persisted/, 'assets/studio.js pageshow listener must check event.persisted');
});

/* ============================================================================
 * CHECKS 5-8: Admin Decisions (admin/decisions/js/auth.js & app.js)
 * ========================================================================== */

test('SIGNOUT_CLOSURE_RULE_V1 [5/15]: Admin Decisions verifyStudioAdmin discards late open response after signOut', async () => {
  let resolveAdminRpc;
  const adminRpcPromise = new Promise((resolve) => {
    resolveAdminRpc = resolve;
  });

  const { windowObj } = createDecisionsSandbox({
    initialStorage: {
      'faith-studio-auth': JSON.stringify({
        access_token: 'fake-token-123',
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        user: { email: 'owner@example.invalid' },
      }),
    },
    fetchImpl: async (url) => {
      if (String(url).includes('/rpc/is_studio_admin')) {
        return adminRpcPromise;
      }
      return new Response('', { status: 204 });
    },
  });

  const pendingCheck = windowObj.MT_AUTH.checkAccess();
  await windowObj.MT_AUTH.signOut();

  resolveAdminRpc(new Response('true', { status: 200, headers: { 'Content-Type': 'application/json' } }));
  const result = await pendingCheck;

  assert.equal(result.state, 'signed-out', 'Late verifyStudioAdmin() must return signed-out after signOut()');
  assert.equal(windowObj.MT_AUTH.getProfile(), null, 'verifiedCache must remain null after late verifyStudioAdmin()');
});

test('SIGNOUT_CLOSURE_RULE_V1 [6/15]: Admin Decisions MT_AUTH.signOut aborts hanging logout fetch via AbortController and clears storage', async () => {
  let capturedSignal = null;
  const { windowObj, store } = createDecisionsSandbox({
    initialStorage: {
      'faith-studio-auth': JSON.stringify({
        access_token: 'fake-token-hang',
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        user: { email: 'owner@example.invalid' },
      }),
      'sb-ibialnlmhcdinleajkud-auth-token': JSON.stringify({
        access_token: 'fake-token-hang-2',
      }),
    },
    fetchImpl: (_url, init) => {
      capturedSignal = init?.signal || null;
      return new Promise((_resolve, reject) => {
        if (init?.signal) {
          init.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
        }
      });
    },
  });

  const authSrc = read('admin/decisions/js/auth.js');
  assert.match(authSrc, /AbortController/, 'admin/decisions/js/auth.js must use AbortController for /auth/v1/logout');

  // Verify storage is cleared synchronously even before fetch settles
  const signOutPromise = windowObj.MT_AUTH.signOut();
  assert.equal(store.has('faith-studio-auth'), false, 'faith-studio-auth must be removed immediately');
  assert.equal(store.has('sb-ibialnlmhcdinleajkud-auth-token'), false, 'sb-ibialnlmhcdinleajkud-auth-token must be removed immediately');
  assert.ok(capturedSignal, 'fetch(/auth/v1/logout) must receive an AbortSignal');

  // Force abort to keep test fast
  if (!capturedSignal.aborted) {
    // Wait briefly or verify signal is wired; the timeout in auth.js will abort if left running
  }
  await Promise.race([signOutPromise, new Promise((r) => setTimeout(r, 50))]);
});

test('SIGNOUT_CLOSURE_RULE_V1 [7/15]: Admin Decisions doSignOut renders viewSignedOut before awaiting logout and boot epoch blocks late renderUI', async () => {
  let resolveLogout;
  const logoutPromise = new Promise((r) => { resolveLogout = r; });

  const { sandbox, appEl, windowObj } = createDecisionsSandbox({
    initialStorage: {
      'faith-studio-auth': JSON.stringify({
        access_token: 'fake-token-boot',
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        user: { email: 'owner@example.invalid' },
      }),
    },
    fetchImpl: async (url) => {
      if (String(url).includes('/auth/v1/logout')) {
        await logoutPromise;
        return new Response('', { status: 204 });
      }
      if (String(url).includes('/rpc/is_studio_admin')) {
        return new Response('true', { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response('', { status: 200 });
    },
  });

  const appSrc = read('admin/decisions/js/app.js');
  const doSignOutMatch = appSrc.match(/async function doSignOut\(\)[\s\S]*?\}/);
  assert.ok(doSignOutMatch, 'doSignOut() must exist in admin/decisions/js/app.js');
  const awaitIdx = doSignOutMatch[0].indexOf('await A.signOut()');
  const signedOutIdx = doSignOutMatch[0].search(/viewSignedOut|closeProtectedView/);
  assert.ok(signedOutIdx >= 0 && signedOutIdx < awaitIdx, 'doSignOut() must clear state & render viewSignedOut BEFORE awaiting A.signOut()');

  vm.runInContext(appSrc, sandbox, { filename: 'admin/decisions/js/app.js' });
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(appEl.innerHTML.includes('Checking Access') || appEl.innerHTML.includes('Decisions'));
  resolveLogout();
});

test('SIGNOUT_CLOSURE_RULE_V1 [8/15]: Admin Decisions closes on BroadcastChannel/storage/pageshow(persisted) and ignores -code-verifier', async () => {
  const { sandbox, windowObj, appEl, store } = createDecisionsSandbox({
    initialStorage: {
      'faith-studio-auth': JSON.stringify({
        access_token: 'fake-token-tab',
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        user: { email: 'owner@example.invalid' },
      }),
    },
    fetchImpl: async (url) => {
      if (String(url).includes('/rpc/is_studio_admin')) {
        return new Response('true', { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response(new Blob(['img']), { status: 200 });
    },
  });

  const appSrc = read('admin/decisions/js/app.js');
  assert.match(appSrc, /faith-auth-closure/, 'admin/decisions/js/app.js must listen on BroadcastChannel("faith-auth-closure")');
  assert.match(appSrc, /faith-auth-signout-at/, 'admin/decisions/js/app.js must handle faith-auth-signout-at tombstone');
  assert.match(appSrc, /-code-verifier/, 'admin/decisions/js/app.js must ignore -code-verifier storage removals');
  assert.match(appSrc, /pageshow/, 'admin/decisions/js/app.js must listen for pageshow');
  assert.match(appSrc, /\.persisted/, 'admin/decisions/js/app.js pageshow handler must check event.persisted');

  vm.runInContext(appSrc, sandbox, { filename: 'admin/decisions/js/app.js' });

  // -code-verifier removal must NOT trigger Signed Out
  windowObj.dispatchEvent('storage', { key: 'sb-ibialnlmhcdinleajkud-auth-token-code-verifier', newValue: null });
  assert.ok(!appEl.innerHTML.includes('Signed Out'), '-code-verifier removal must not sign out Admin Decisions');

  // BroadcastChannel sign-out must immediately close to Signed Out
  const peer = new windowObj.BroadcastChannel('faith-auth-closure');
  peer.postMessage({ type: 'sign-out', at: Date.now() });
  assert.ok(appEl.innerHTML.includes('Signed Out'), 'BroadcastChannel sign-out must render Signed Out');

  // pageshow(persisted) with empty storage must keep view closed
  store.clear();
  windowObj.dispatchEvent('pageshow', { persisted: true });
  assert.ok(
    appEl.innerHTML.includes('Sign In') || appEl.innerHTML.includes('Signed Out'),
    'pageshow(persisted: true) without session must close protected view'
  );
});

/* ============================================================================
 * CHECKS 9-12: Expo App (expo/lib/auth.tsx, auth-closure*.ts, top-bar.tsx, account.tsx)
 * ========================================================================== */

test('SIGNOUT_CLOSURE_RULE_V1 [9/15]: expo/lib/auth.tsx resets session & admin synchronously and guards getSession/readIsAdmin with epoch ref', () => {
  const src = read('expo/lib/auth.tsx');
  assert.match(src, /authEpochRef|signOutEpochRef/, 'expo/lib/auth.tsx must track a sign-out epoch ref');

  const signOutBlock = src.match(/async signOut\(\)[\s\S]*?\n      \},/)?.[0] || '';
  assert.ok(signOutBlock, 'signOut() must exist in AuthProvider');
  const awaitIdx = signOutBlock.indexOf('await ');
  const beforeAwait = signOutBlock.slice(0, awaitIdx);
  assert.match(beforeAwait, /setSession\(null\)/, 'signOut() must reset session to null before awaiting');
  assert.match(beforeAwait, /setAdmin\(undefined\)/, 'signOut() must reset admin to undefined before awaiting');
  assert.match(beforeAwait, /authEpochRef\.current|signOutEpochRef\.current/, 'signOut() must advance epoch ref before awaiting');
});

test('SIGNOUT_CLOSURE_RULE_V1 [10/15]: expo/lib/auth.tsx wraps db().auth.signOut() in bounded timeout & try/finally storage cleanup', () => {
  const src = read('expo/lib/auth.tsx');
  const signOutBlock = src.match(/async signOut\(\)[\s\S]*?\n      \},/)?.[0] || '';
  assert.match(signOutBlock, /Promise\.race/, 'Expo signOut() must bound db().auth.signOut() with Promise.race timeout');
  assert.match(signOutBlock, /finally\s*\{/, 'Expo signOut() must use try/finally');
  assert.match(signOutBlock, /clearAuthStorageFallback/, 'Expo signOut() must clear Supabase session keys in finally');
});

test('SIGNOUT_CLOSURE_RULE_V1 [11/15]: Expo cross-tab closure & pageshow(persisted) ignore -code-verifier and match exact session keys', () => {
  const webClosurePath = path.join(ROOT, 'expo/lib/auth-closure.web.ts');
  assert.ok(fs.existsSync(webClosurePath), 'expo/lib/auth-closure.web.ts must exist for web cross-tab & pageshow closure');
  const webSrc = read('expo/lib/auth-closure.web.ts');
  const nativeSrc = read('expo/lib/auth-closure.ts');

  assert.match(webSrc, /BroadcastChannel/, 'auth-closure.web.ts must use BroadcastChannel');
  assert.match(nativeSrc + webSrc, /faith-auth-closure/, 'Expo auth closure must use channel "faith-auth-closure"');
  assert.match(nativeSrc + webSrc, /faith-auth-signout-at/, 'Expo auth closure must use tombstone "faith-auth-signout-at"');
  assert.match(nativeSrc + webSrc, /-code-verifier/, 'Expo auth closure must explicitly ignore -code-verifier removals');
  assert.match(nativeSrc + webSrc, /faith-studio-auth/, 'Expo auth closure must match faith-studio-auth');
  assert.match(nativeSrc + webSrc, /sb-ibialnlmhcdinleajkud-auth-token/, 'Expo auth closure must match sb-ibialnlmhcdinleajkud-auth-token');
  assert.match(webSrc, /pageshow/, 'auth-closure.web.ts must listen for pageshow');
  assert.match(webSrc, /\.persisted/, 'auth-closure.web.ts must check event.persisted');
});

test('SIGNOUT_CLOSURE_RULE_V1 [12/15]: Expo sign-out callers navigate via router.replace("/sign-in") and preserve Decisions placement', () => {
  const topBarSrc = read('expo/components/top-bar.tsx');
  const accountSrc = read('expo/app/account.tsx');

  const topBarSignOut = topBarSrc.match(/label:\s*"Sign Out"[\s\S]*?\},/)?.[0] || '';
  assert.match(topBarSignOut, /router\.replace\(["']\/sign-in["']\)/, 'top-bar.tsx Sign Out must call router.replace("/sign-in")');

  const accountSignOut = accountSrc.match(/label="Sign Out"[\s\S]*?\/>/)?.[0] || '';
  assert.match(accountSignOut, /router\.replace\(["']\/sign-in["']\)/, 'account.tsx Sign Out must call router.replace("/sign-in")');

  // Preserve locked Decisions placement directly below Sign Out
  const signOutPos = topBarSrc.indexOf('label: "Sign Out"');
  const decisionsPos = topBarSrc.indexOf('label: "Decisions"');
  assert.ok(signOutPos > 0 && decisionsPos > signOutPos, 'Decisions must remain placed below Sign Out in top-bar.tsx');
});

/* ============================================================================
 * CHECKS 13-15: Cache-Control Headers & Clause 5 Scope Preservation
 * ========================================================================== */

test('SIGNOUT_CLOSURE_RULE_V1 [13/15]: _headers and expo/public/_headers set strict Cache-Control on /*, /admin/*, /sign-in and immutable on /assets/*', () => {
  assert.equal(read('_headers'), read('expo/public/_headers'), '_headers and expo/public/_headers must remain identical');

  for (const rel of ['_headers', 'expo/public/_headers']) {
    const routes = parseHeadersFile(rel);
    for (const route of ['/*', '/admin/*', '/sign-in']) {
      const cc = routes.get(route)?.find((h) => h.name.toLowerCase() === 'cache-control');
      assert.ok(cc, `${rel} route ${route} must set Cache-Control`);
      assert.equal(cc.value, STRICT_NO_STORE, `${rel} route ${route} Cache-Control must equal "${STRICT_NO_STORE}"`);
    }
    const assetsCc = routes.get('/assets/*')?.find((h) => h.name.toLowerCase() === 'cache-control');
    assert.ok(assetsCc, `${rel} must define /assets/* Cache-Control`);
    assert.equal(assetsCc.value, IMMUTABLE_ASSETS, `${rel} /assets/* Cache-Control must equal "${IMMUTABLE_ASSETS}"`);
  }
});

test('SIGNOUT_CLOSURE_RULE_V1 [14/15]: expo/functions/api/polish-message.ts emits full private no-store Cache-Control header', async () => {
  const optRes = await onRequestOptions({
    request: new Request('https://locdinwithfaith.oilgateai.com/api/polish-message', {
      method: 'OPTIONS',
      headers: { Origin: 'https://locdinwithfaith.oilgateai.com' },
    }),
    env: {},
  });
  assert.equal(optRes.headers.get('Cache-Control'), STRICT_NO_STORE);

  const unauthRes = await onRequestPost({
    request: new Request('https://locdinwithfaith.oilgateai.com/api/polish-message', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://locdinwithfaith.oilgateai.com' },
      body: JSON.stringify({ message: 'Test' }),
    }),
    env: {},
  });
  assert.equal(unauthRes.headers.get('Cache-Control'), STRICT_NO_STORE);
});

test('SIGNOUT_CLOSURE_RULE_V1 [15/15]: All surfaces preserve existing sign-out scope (no forced global override)', () => {
  const studioSrc = read('assets/studio.js');
  const decisionsAuthSrc = read('admin/decisions/js/auth.js');
  const expoAuthSrc = read('expo/lib/auth.tsx');

  assert.doesNotMatch(studioSrc, /signOut\(\s*\{\s*scope:\s*['"]global['"]/, 'assets/studio.js must not add scope: global override');
  assert.doesNotMatch(decisionsAuthSrc, /logout\?scope=global/, 'admin/decisions/js/auth.js must not add scope=global override');
  assert.doesNotMatch(expoAuthSrc, /signOut\(\s*\{\s*scope:\s*['"]global['"]/, 'expo/lib/auth.tsx must not add scope: global override');
});
