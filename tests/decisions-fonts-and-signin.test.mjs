import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const ROOT = path.resolve(import.meta.dirname, '..');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
};

function startStaticServer(rootDir) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
      let pathname = decodeURIComponent(reqUrl.pathname);
      if (pathname.endsWith('/')) pathname += 'index.html';
      const filePath = path.resolve(rootDir, '.' + pathname);
      if (!filePath.startsWith(rootDir)) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }
      fs.stat(filePath, (err, stat) => {
        if (err || !stat.isFile()) {
          res.writeHead(404);
          res.end('Not Found');
          return;
        }
        const ext = path.extname(filePath).toLowerCase();
        res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
        fs.createReadStream(filePath).pipe(res);
      });
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

function findPlaywrightPython() {
  for (const bin of ['/opt/jules/playwright/bin/python', 'python3']) {
    try {
      execFileSync(bin, ['-c', 'import playwright'], { stdio: 'ignore' });
      return bin;
    } catch {
      // try next
    }
  }
  return null;
}

test('admin/decisions CSS references existing studio font assets with font-display: swap and defines --ui', () => {
  const cardsCss = fs.readFileSync(path.join(ROOT, 'admin/decisions/css/cards.css'), 'utf8');
  const appCss = fs.readFileSync(path.join(ROOT, 'admin/decisions/css/app.css'), 'utf8');

  const fontUrls = [...cardsCss.matchAll(/url\(([^)]+\.woff2[^)]*)\)/g)].map((m) =>
    m[1].trim().replace(/^['"]|['"]$/g, '')
  );
  assert.ok(fontUrls.length >= 3, 'Expected @font-face rules for studio woff2 assets in cards.css');

  for (const relUrl of fontUrls) {
    assert.ok(!relUrl.startsWith('../assets/fonts/'), `Broken font path remains in cards.css: ${relUrl}`);
    const resolved = path.resolve(ROOT, 'admin/decisions/css', relUrl.split('?')[0]);
    assert.ok(fs.existsSync(resolved), `Font file referenced by cards.css does not exist: ${relUrl} -> ${resolved}`);
  }

  assert.doesNotMatch(cardsCss, /font-display\s*:\s*block/, 'cards.css must not use font-display: block');
  assert.match(cardsCss, /font-display\s*:\s*swap/, 'cards.css must use font-display: swap');

  assert.match(appCss, /--ui\s*:\s*var\(--sans\)/, 'admin/decisions/css/app.css must define --ui: var(--sans)');
  assert.match(appCss, /--sans\s*:\s*["']DM Sans["']/, 'admin/decisions/css/app.css --sans must include DM Sans');
});

test('Playwright: /admin/decisions/ has zero font 404s, resolves --ui, and navigates #sign-in to /admin/', async (t) => {
  const pyBin = findPlaywrightPython();
  if (!pyBin) {
    t.skip('Playwright Python runtime not installed in this environment');
    return;
  }

  const { server, baseUrl } = await startStaticServer(ROOT);
  try {
    const pyScript = `
import json, sys
from playwright.sync_api import sync_playwright

base_url = sys.argv[1]
result = {}

with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)

    # 1. Signed-out view (mobile 390x844) + click #sign-in
    ctx = browser.new_context(viewport={"width": 390, "height": 844})
    page = ctx.new_page()
    signed_out_font_404s = []
    signed_out_font_200s = []
    admin_requests = []

    def on_response(resp):
        if ".woff2" in resp.url:
            if resp.status >= 400:
                signed_out_font_404s.append({"url": resp.url, "status": resp.status})
            else:
                signed_out_font_200s.append({"url": resp.url, "status": resp.status})

    def on_request(req):
        if "/admin/" in req.url and "/admin/decisions" not in req.url:
            admin_requests.append(req.url)

    page.on("response", on_response)
    page.on("request", on_request)

    page.goto(f"{base_url}/admin/decisions/", wait_until="networkidle")
    page.wait_for_selector("#sign-in", timeout=10000)

    ui_var = page.evaluate("getComputedStyle(document.documentElement).getPropertyValue('--ui').trim()")
    overflow_mobile_out = page.evaluate("document.documentElement.scrollWidth > window.innerWidth")

    # Click #sign-in and wait briefly to see either navigation or error alert
    err_visible_after_click = False
    navigated_to_admin = False
    try:
        with page.expect_navigation(timeout=4000):
            page.click("#sign-in")
        navigated_to_admin = ("/admin/" in page.url) or ("/#admin" in page.url) or len(admin_requests) > 0
    except Exception:
        err_visible_after_click = page.evaluate("""() => {
            const el = document.getElementById('sign-in-err');
            return Boolean(el && !el.hidden && el.textContent.trim().length > 0);
        }""")

    result["signed_out"] = {
        "font_404s": signed_out_font_404s,
        "font_200s": signed_out_font_200s,
        "ui_var": ui_var,
        "overflow_mobile": overflow_mobile_out,
        "navigated_to_admin": navigated_to_admin,
        "admin_requests": admin_requests,
        "final_url": page.url,
        "err_visible_after_click": err_visible_after_click,
    }
    ctx.close()

    # 2. Signed-in view (mobile 390x844 and desktop 1280x800) + embed mode
    ctx2 = browser.new_context(viewport={"width": 390, "height": 844})
    page2 = ctx2.new_page()
    signed_in_font_404s = []
    signed_in_font_200s = []

    def on_response2(resp):
        if ".woff2" in resp.url:
            if resp.status >= 400:
                signed_in_font_404s.append({"url": resp.url, "status": resp.status})
            else:
                signed_in_font_200s.append({"url": resp.url, "status": resp.status})

    page2.on("response", on_response2)

    # Mock Supabase is_studio_admin RPC so no live network call is made
    page2.route("**/rest/v1/rpc/is_studio_admin", lambda route: route.fulfill(
        status=200,
        content_type="application/json",
        body="true",
    ))

    # Seed synthetic admin session before loading page
    page2.add_init_script("""
        localStorage.setItem('faith-studio-auth', JSON.stringify({
            access_token: 'synthetic-admin-token',
            expires_at: Math.floor(Date.now() / 1000) + 3600,
            user: {
                email: 'admin@example.test',
                user_metadata: { full_name: 'Test Admin' }
            }
        }));
    """)

    page2.goto(f"{base_url}/admin/decisions/", wait_until="networkidle")
    page2.wait_for_selector(".card", timeout=10000)
    page2.wait_for_timeout(400)

    ui_var_in = page2.evaluate("getComputedStyle(document.documentElement).getPropertyValue('--ui').trim()")
    card_ui_font = page2.evaluate("""() => {
        const el = document.querySelector('.d03f, .d05f .inner, .d06f');
        return el ? getComputedStyle(el).fontFamily : '';
    }""")
    overflow_mobile_in = page2.evaluate("document.documentElement.scrollWidth > window.innerWidth")

    page2.set_viewport_size({"width": 1280, "height": 800})
    page2.wait_for_timeout(200)
    overflow_desktop_in = page2.evaluate("document.documentElement.scrollWidth > window.innerWidth")

    # Embed mode check
    page2.goto(f"{base_url}/admin/decisions/?embed=1", wait_until="networkidle")
    page2.wait_for_selector(".card", timeout=10000)
    page2.wait_for_timeout(200)

    result["signed_in"] = {
        "font_404s": signed_in_font_404s,
        "font_200s": signed_in_font_200s,
        "ui_var": ui_var_in,
        "card_ui_font": card_ui_font,
        "overflow_mobile": overflow_mobile_in,
        "overflow_desktop": overflow_desktop_in,
    }
    ctx2.close()
    browser.close()

print(json.dumps(result))
`;

    const { stdout: out } = await execFileAsync(pyBin, ['-c', pyScript, baseUrl], {
      encoding: 'utf8',
      timeout: 60000,
    });
    const data = JSON.parse(out);

    assert.equal(
      data.signed_out.font_404s.length,
      0,
      `Expected 0 font 404s when signed out, got: ${JSON.stringify(data.signed_out.font_404s)}`
    );
    assert.ok(data.signed_out.ui_var.length > 0, 'Expected --ui CSS variable to be defined when signed out');
    assert.equal(data.signed_out.overflow_mobile, false, 'Expected zero horizontal overflow at 390px signed out');
    assert.equal(
      data.signed_out.err_visible_after_click,
      false,
      'Clicking #sign-in must not show #sign-in-err alert'
    );
    assert.equal(
      data.signed_out.navigated_to_admin,
      true,
      `Clicking #sign-in must navigate to /admin/ (final_url=${data.signed_out.final_url}, requests=${JSON.stringify(data.signed_out.admin_requests)})`
    );

    assert.equal(
      data.signed_in.font_404s.length,
      0,
      `Expected 0 font 404s when signed in, got: ${JSON.stringify(data.signed_in.font_404s)}`
    );
    assert.ok(
      data.signed_in.font_200s.length >= 2,
      `Expected studio .woff2 fonts to load with HTTP 200, got: ${JSON.stringify(data.signed_in.font_200s)}`
    );
    assert.ok(data.signed_in.ui_var.length > 0, 'Expected --ui CSS variable to be defined when signed in');
    assert.match(
      data.signed_in.card_ui_font,
      /DM Sans/i,
      `Expected card var(--ui) element to compute DM Sans font family, got: ${data.signed_in.card_ui_font}`
    );
    assert.equal(data.signed_in.overflow_mobile, false, 'Expected zero horizontal overflow at 390px signed in');
    assert.equal(data.signed_in.overflow_desktop, false, 'Expected zero horizontal overflow at 1280px signed in');
  } finally {
    server.close();
  }
});
