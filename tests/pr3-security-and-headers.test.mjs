import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');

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
      const name = line.slice(0, idx).trim();
      const value = line.slice(idx + 1).trim();
      routes.get(currentRoute).push({ name, value });
    }
  }
  return routes;
}

function parseCspDirectives(cspValue) {
  const directives = new Map();
  for (const part of cspValue.split(';')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const [name, ...sources] = trimmed.split(/\s+/);
    directives.set(name.toLowerCase(), new Set(sources));
  }
  return directives;
}

test('pinned and vendored browser & Edge Function dependencies are present and used', () => {
  for (const reqFile of [
    'assets/vendor/supabase-js.mjs',
    'assets/vendor/oilgate-footer.js',
    'supabase/functions/deno.json',
    'supabase/functions/deno.lock',
  ]) {
    const abs = path.join(ROOT, reqFile);
    assert.ok(fs.existsSync(abs), `Missing required vendored/pinned file: ${reqFile}`);
    assert.ok(fs.statSync(abs).size > 0, `Expected non-empty file: ${reqFile}`);
  }

  const studioJs = read('assets/studio.js');
  assert.match(
    studioJs,
    /import\(['"]\.\/vendor\/supabase-js\.mjs\?v=2\.120\.1['"]\)/,
    'assets/studio.js must import the vendored Supabase client'
  );
  assert.doesNotMatch(
    studioJs,
    /https:\/\/esm\.sh\/@supabase\/supabase-js@2/,
    'assets/studio.js must not import unpinned esm.sh @supabase/supabase-js@2'
  );

  const denoJson = JSON.parse(read('supabase/functions/deno.json'));
  assert.equal(denoJson.lock, './deno.lock');
  assert.equal(
    denoJson.imports?.['@supabase/supabase-js'],
    undefined,
    'supabase/functions/deno.json must not define a shared @supabase/supabase-js alias'
  );

  for (const fnName of [
    'create-booking-checkout',
    'create-booking-upload-url',
    'send-booking-notification',
  ]) {
    const fnSrc = read(`supabase/functions/${fnName}/index.ts`);
    assert.match(
      fnSrc,
      /from\s+["']npm:@supabase\/supabase-js@2\.120\.1["']/,
      `${fnName} must directly import npm:@supabase/supabase-js@2.120.1`
    );
    assert.doesNotMatch(
      fnSrc,
      /from\s+["']@supabase\/supabase-js["']/,
      `${fnName} must not import @supabase/supabase-js through a shared alias`
    );
    assert.doesNotMatch(
      fnSrc,
      /https:\/\/esm\.sh\/@supabase\/supabase-js@2/,
      `${fnName} must not import unpinned esm.sh`
    );
  }

  const indexHtml = read('index.html');
  assert.match(
    indexHtml,
    /assets\/vendor\/oilgate-footer\.js/,
    'index.html must reference vendored assets/vendor/oilgate-footer.js'
  );
  assert.doesNotMatch(
    indexHtml,
    /<script\b[^>]*\bsrc=["']https:\/\/oilgateai\.com\/brand\/footer\.js["']/i,
    'index.html must not unconditionally load external footer.js script tag'
  );
});

const REQUIRED_SECURITY_HEADERS = [
  ['referrers', 'referrer-policy', 'no-referrer'],
  ['nosniff', 'x-content-type-options', 'nosniff'],
  ['hsts', 'strict-transport-security', 'max-age=31536000; includeSubDomains'],
  ['xfo', 'x-frame-options', 'DENY'],
  ['permissions', 'permissions-policy', 'camera=(), microphone=(), geolocation=()'],
];

test('_headers and expo/public/_headers are byte-for-byte identical with pure-LF line endings', () => {
  const rootBytes = fs.readFileSync(path.join(ROOT, '_headers'));
  const expoBytes = fs.readFileSync(path.join(ROOT, 'expo/public/_headers'));
  assert.equal(
    rootBytes.includes(0x0d),
    false,
    '_headers must use pure-LF line endings (CR=0)'
  );
  assert.equal(
    expoBytes.includes(0x0d),
    false,
    'expo/public/_headers must use pure-LF line endings (CR=0)'
  );
  assert.equal(
    Buffer.compare(rootBytes, expoBytes),
    0,
    '_headers and expo/public/_headers must remain byte-for-byte identical'
  );
});

for (const headersPath of ['_headers', 'expo/public/_headers']) {
  test(`${headersPath} enforces Content-Security-Policy with frame-ancestors and all 6 security headers on all routes`, () => {
    const routes = parseHeadersFile(headersPath);
    for (const expectedRoute of ['/*', '/admin/*', '/sign-in']) {
      assert.ok(routes.has(expectedRoute), `${headersPath} must configure route ${expectedRoute}`);
      const headers = routes.get(expectedRoute);
      const enforcing = headers.filter((h) => h.name.toLowerCase() === 'content-security-policy');
      const reportOnly = headers.filter((h) => h.name.toLowerCase() === 'content-security-policy-report-only');
      assert.equal(
        enforcing.length,
        1,
        `${headersPath} route ${expectedRoute} must send enforcing Content-Security-Policy`
      );
      assert.equal(
        reportOnly.length,
        0,
        `${headersPath} route ${expectedRoute} must not send Content-Security-Policy-Report-Only`
      );

      for (const [, headerName, expectedValue] of REQUIRED_SECURITY_HEADERS) {
        const matches = headers.filter((h) => h.name.toLowerCase() === headerName);
        assert.equal(
          matches.length,
          1,
          `${headersPath} route ${expectedRoute} must explicitly send ${headerName}`
        );
        assert.equal(
          matches[0].value,
          expectedValue,
          `${headersPath} route ${expectedRoute} ${headerName} must equal "${expectedValue}"`
        );
      }

      const directives = parseCspDirectives(enforcing[0].value);
      assert.ok(
        directives.get('frame-ancestors')?.has("'none'"),
        `${headersPath} route ${expectedRoute} CSP must include frame-ancestors 'none'`
      );
      assert.ok(
        directives.get('object-src')?.has("'none'"),
        `${headersPath} route ${expectedRoute} CSP must include object-src 'none'`
      );
    }
  });

  test(`${headersPath} allows Stripe, PayPal, and Cloudflare Turnstile origins`, () => {
    const routes = parseHeadersFile(headersPath);
    const rootCsp = routes
      .get('/*')
      .find((h) => h.name.toLowerCase() === 'content-security-policy').value;
    const directives = parseCspDirectives(rootCsp);

    for (const origin of [
      'https://js.stripe.com',
      'https://hooks.stripe.com',
      'https://checkout.stripe.com',
      'https://m.stripe.network',
      'https://www.paypal.com',
      'https://www.sandbox.paypal.com',
      'https://*.paypal.com',
      'https://*.paypalobjects.com',
      'https://challenges.cloudflare.com',
    ]) {
      assert.ok(
        directives.get('script-src')?.has(origin),
        `${headersPath} /* script-src must allow ${origin}`
      );
    }

    for (const origin of [
      'https://js.stripe.com',
      'https://hooks.stripe.com',
      'https://checkout.stripe.com',
      'https://m.stripe.network',
      'https://www.paypal.com',
      'https://www.sandbox.paypal.com',
      'https://*.paypal.com',
      'https://challenges.cloudflare.com',
    ]) {
      assert.ok(
        directives.get('frame-src')?.has(origin),
        `${headersPath} /* frame-src must allow ${origin}`
      );
    }

    for (const origin of [
      'https://api.stripe.com',
      'https://js.stripe.com',
      'https://hooks.stripe.com',
      'https://checkout.stripe.com',
      'https://m.stripe.network',
      'https://www.paypal.com',
      'https://www.sandbox.paypal.com',
      'https://*.paypal.com',
      'https://*.paypalobjects.com',
      'https://challenges.cloudflare.com',
    ]) {
      assert.ok(
        directives.get('connect-src')?.has(origin),
        `${headersPath} /* connect-src must allow ${origin}`
      );
    }

    for (const origin of [
      'https://*.stripe.com',
      'https://www.paypal.com',
      'https://www.sandbox.paypal.com',
      'https://*.paypal.com',
      'https://*.paypalobjects.com',
    ]) {
      assert.ok(
        directives.get('img-src')?.has(origin),
        `${headersPath} /* img-src must allow ${origin}`
      );
    }

    for (const route of ['/admin/*', '/sign-in']) {
      const csp = routes
        .get(route)
        .find((h) => h.name.toLowerCase() === 'content-security-policy').value;
      const d = parseCspDirectives(csp);
      assert.ok(
        d.get('script-src')?.has('https://challenges.cloudflare.com'),
        `${headersPath} ${route} script-src must allow Cloudflare Turnstile`
      );
      assert.ok(
        d.get('frame-src')?.has('https://challenges.cloudflare.com'),
        `${headersPath} ${route} frame-src must allow Cloudflare Turnstile`
      );
      assert.ok(
        d.get('connect-src')?.has('https://challenges.cloudflare.com'),
        `${headersPath} ${route} connect-src must allow Cloudflare Turnstile`
      );
    }
  });
}

test('root _headers script-src SHA-256 hashes match all inline scripts in index.html', () => {
  const routes = parseHeadersFile('_headers');
  const rootCsp = routes
    .get('/*')
    .find((h) => h.name.toLowerCase() === 'content-security-policy').value;
  const scriptSrc = parseCspDirectives(rootCsp).get('script-src');
  const html = read('index.html');
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;

  let inlineCount = 0;
  for (const m of html.matchAll(re)) {
    const attrs = m[1];
    const body = m[2];
    if (/\bsrc=/i.test(attrs) || /\btype=["']application\/ld\+json["']/i.test(attrs)) continue;
    inlineCount += 1;
    const digest = crypto.createHash('sha256').update(body, 'utf8').digest('base64');
    const token = `'sha256-${digest}'`;
    assert.ok(
      scriptSrc?.has(token),
      `Root _headers /* script-src is missing hash ${token} for index.html inline script #${inlineCount}`
    );
  }
  assert.ok(inlineCount >= 2, 'Expected at least 2 inline scripts in index.html');
});

test('_headers and expo/public/_headers script-src SHA-256 hashes match all inline scripts in admin/index.html', () => {
  const staleHash = "'sha256-Seb2cq37/9Ob4ZYOCLmUB9RGSDLe66M9+QshUNDpMi0='";
  const html = read('admin/index.html');
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;

  const tokens = [];
  for (const m of html.matchAll(re)) {
    const attrs = m[1];
    const body = m[2];
    if (/\bsrc=/i.test(attrs) || /\btype=["']application\/ld\+json["']/i.test(attrs)) continue;
    const digest = crypto.createHash('sha256').update(body, 'utf8').digest('base64');
    tokens.push(`'sha256-${digest}'`);
  }

  assert.ok(tokens.length >= 1, 'Expected at least 1 inline script in admin/index.html');

  for (const headersPath of ['_headers', 'expo/public/_headers']) {
    const routes = parseHeadersFile(headersPath);
    for (const route of ['/*', '/admin/*']) {
      const csp = routes
        .get(route)
        .find((h) => h.name.toLowerCase() === 'content-security-policy').value;
      const scriptSrc = parseCspDirectives(csp).get('script-src');
      assert.equal(
        scriptSrc?.has(staleHash),
        false,
        `${headersPath} ${route} script-src must not contain stale hash ${staleHash}`
      );
      tokens.forEach((token, idx) => {
        assert.ok(
          scriptSrc?.has(token),
          `${headersPath} ${route} script-src is missing hash ${token} for admin/index.html inline script #${idx + 1}`
        );
      });
    }
  }
});

test('sign-in link reading in index.html and assets/studio.js matches main behavior', () => {
  const indexHtml = read('index.html');
  assert.ok(
    indexHtml.includes(
      `window.__FAITH_AUTH_CALLBACK__ = {\n      target: resolvedTarget,\n      rawHash: curHash,\n      rawSearch: curSearch\n    };`
    ),
    'index.html must preserve window.__FAITH_AUTH_CALLBACK__ initialization from main'
  );
  assert.ok(
    indexHtml.includes(
      `function route() {\n    if (window.__FAITH_AUTH_CALLBACK__) {\n      showScreen(window.__FAITH_AUTH_CALLBACK__.target);\n      return;\n    }`
    ),
    'index.html route() must preserve window.__FAITH_AUTH_CALLBACK__ routing from main'
  );
  assert.ok(
    indexHtml.includes(`sessionStorage.getItem('faith_auth_target')`),
    'index.html must preserve faith_auth_target storage lookup from main'
  );

  const studioJs = read('assets/studio.js');
  assert.ok(
    studioJs.includes(
      `async function processAuthCallbackOnBoot() {\n  if (!live) return;\n  const cb = window.__FAITH_AUTH_CALLBACK__;\n  const rawHash = cb?.rawHash ?? location.hash ?? '';\n  const rawSearch = cb?.rawSearch ?? location.search ?? '';`
    ),
    'assets/studio.js processAuthCallbackOnBoot must read window.__FAITH_AUTH_CALLBACK__ as on main'
  );
  assert.ok(
    studioJs.includes(`const hasCallback = !!cb ||`),
    'assets/studio.js processAuthCallbackOnBoot must check !!cb as on main'
  );
  assert.ok(
    studioJs.includes(`let target = cb?.target || '';`),
    'assets/studio.js processAuthCallbackOnBoot must read cb?.target as on main'
  );
  assert.ok(
    studioJs.includes(`window.__FAITH_AUTH_CALLBACK__ = null;`),
    'assets/studio.js processAuthCallbackOnBoot must clear window.__FAITH_AUTH_CALLBACK__ in finally as on main'
  );
});
