// Read-only in production. Only the availability RPC goes through. Booking inserts are intercepted.
let chromium;
try {
  ({ chromium } = require('playwright'));
} catch {
  ({ chromium } = require(
    require('node:path').join(
      process.env.APPDATA,
      'npm/node_modules/@playwright/cli/node_modules/playwright',
    ),
  ));
}
const path = require('node:path');
const assert = require('node:assert/strict');
const origin = process.argv[2] || 'http://127.0.0.1:18952';
const out = process.argv[3] || 'local';
const pathForShots = process.argv[4];
(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    for (const [width, height] of [
      [390, 844],
      [1440, 900],
    ]) {
      const page = await browser.newPage({ viewport: { width, height }, timezoneId: 'America/Phoenix' });
      page.setDefaultTimeout(15000);
      const errors = [],
        writes = [],
        bad = [],
        pages = [];
      page.on('pageerror', (e) => pages.push(e.message.substring(0, 120)));
      page.on('console', (m) => {
        if (m.type() === 'error') errors.push(m.text().slice(0, 110));
      });
      page.on('response', (r) => {
        if (r.status() >= 400) bad.push([new URL(r.url()).pathname.slice(0, 55), r.status()]);
      });
      await page.route('**/*', async (route) => {
        const req = route.request(),
          u = new URL(req.url());
        if (req.method() === 'POST' && u.pathname === '/rest/v1/bookings') {
          const request = req.postDataJSON();
          assert.equal(request.deposit_amount, 20);
          assert.ok(
            request.id && request.appointment_time && request.client_email === 'checkout@example.invalid',
          );
          writes.push(request.status);
          return route.fulfill({
            status: 201,
            body: '',
            headers: { 'access-control-allow-origin': '*' },
          });
        }
        if (
          !['OPTIONS', 'HEAD', 'GET'].includes(req.method()) &&
          u.hostname.endsWith('.supabase.co') &&
          !u.pathname.endsWith('/rpc/booking_busy_intervals')
        )
          return route.abort();
        return route.continue();
      });
      await page.goto(origin + '/#book', { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => document.documentElement.dataset.faithReady === 'true');
      await page.locator('[data-pick-service="retwist"]').click();
      await page.waitForFunction(() => document.querySelectorAll('[data-book-day]').length > 0);
      for (let m = 0; m < 3 && !(await page.locator('[data-book-day]:not(:disabled)').count()); m++)
        await page.locator('#booking-calendar [data-month="1"]').click();
      await page.locator('[data-book-day]:not(:disabled)').first().click();
      await page.locator('[data-book-time]').first().click();
      for (const [sel, val] of [
        ['#book-name', 'Checkout Review'],
        ['#book-email', 'checkout@example.invalid'],
        ['#book-phone', '6025550100'],
      ])
        await page.locator(sel).fill(val);
      await page.locator('#book-request-submit').scrollIntoViewIfNeeded();
      const pos = () =>
        page.evaluate(() => ({
          scroll: scrollY,
          focus: document.activeElement.id || document.activeElement.tagName,
          top: document.querySelector('#deposit-proof-step').getBoundingClientRect().top,
          action: document
            .querySelector('#universal-deposit-checkout .up-submit-btn')
            ?.getBoundingClientRect().bottom,
          overflow: document.documentElement.scrollWidth - innerWidth,
        }));
      const before = await pos();
      await page.locator('#book-request-submit').click();
      await page.locator('[data-up-request]').waitFor();
      const immediate = await pos();
      await page.waitForTimeout(900);
      const after = await pos();
      const text = await page.locator('#universal-deposit-checkout').innerText();
      console.log(
        JSON.stringify({
          width,
          before,
          immediate,
          after,
          writes,
          errors,
          pages,
          bad,
          pending: /onboarding/i.test(text),
          status: await page.locator('#book-request-status').textContent(),
        }),
      );
      if (pathForShots)
        await page.screenshot({ path: path.join(pathForShots, out + '-' + width + '.png') });

      assert.equal(before.overflow, 0);
      assert.equal(after.overflow, 0);
      assert.ok(after.scroll >= before.scroll, 'Checkout scrolled back up');
      assert.equal(after.focus, 'checkout-heading');
      assert.ok(after.top >= 65 && after.action < height, 'Checkout action outside viewport');
      assert.ok(Math.abs(immediate.top - after.top) < 3, 'Checkout shifted after loading');
      assert.ok(!/onboarding|settings|preview|design concept/i.test(text));
      assert.equal(writes.length, 0);
      const marks = await page
        .locator('.up-marks img')
        .evaluateAll((imgs) =>
          imgs.map((i) => (i.complete && i.naturalWidth && i.src.endsWith('.svg') ? i.alt : null)),
        );
      for (const alt of [
        'Visa',
        'Mastercard',
        'American Express',
        'Apple Pay',
        'Google Pay',
        'Cash App Pay',
      ])
        assert.ok(marks.includes(alt), alt);
      await page.locator('#edit-request').click();
      assert.equal(await page.locator('#book-name').inputValue(), 'Checkout Review');
      await page.locator('#book-request-submit').click();
      const submit = page.locator('[data-up-request]');
      await submit.waitFor();
      assert.equal(writes.length, 0);
      await submit.evaluate((b) => {
        b.click();
        b.click();
      });
      await page.getByRole('heading', { name: 'Request sent', exact: true }).waitFor();
      assert.deepEqual(writes, ['pending_deposit']);
      assert.ok(
        (await page.locator('#request-summary-status').textContent()).includes('No payment was taken'),
      );
      assert.ok(await page.locator('#proof-book-another').isVisible());
      assert.ok(await page.locator('#hair-photo-step').isVisible());
      if (pathForShots)
        await page.screenshot({ path: path.join(pathForShots, out + '-sent-' + width + '.png') });
      await page.locator('#proof-book-another').click();
      assert.ok(await page.locator('#book-request-submit').isEnabled());
      const sweep = async () =>
        page.evaluate(() => ({
          copy: /session saved|signed in as|stripe onboarding pending|design concept/i.test(
            document.body.textContent,
          ),
          buttons: [...document.querySelectorAll('a,button,[role=button],[role=menuitem]')].filter(
            (e) => /^sign\s*(in|out)$/i.test(e.textContent.trim()) && !e.closest('[id$="-acct-menu"]'),
          ).length,
          overflow: document.documentElement.scrollWidth - innerWidth,
        }));
      const clean = { copy: false, buttons: 0, overflow: 0 };
      let routes = 0;
      for (const hash of [
        'home',
        'services',
        'gallery',
        'about',
        'policies',
        'account',
        'book',
        'admin',
      ]) {
        await page.goto(origin + '/#' + hash, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(
          (h) => location.hash === '#' + h && document.getElementById(h)?.getClientRects().length > 0,
          hash,
        );
        assert.deepEqual(await sweep(), clean, hash);
        routes++;
        if (hash !== 'admin') {
          const footer = page.locator('#' + hash + ' .foot');
          assert.match(
            await footer.locator('address').textContent(),
            /17 West Vernon Avenue, Phoenix, AZ 85003/,
          );
          const [left, right] = await footer
            .locator('h5')
            .evaluateAll((h) =>
              h.map((el) => ({
                top: el.getBoundingClientRect().y,
                x: el.getBoundingClientRect().x,
                w: el.offsetWidth,
              })),
            );
          assert.ok(Math.abs(left.top - right.top) < 2 && left.x + left.w <= right.x);
          assert.equal(
            (await footer.locator('.studio-instagram').innerText()).trim(),
            '@locd.inwithfaith',
          );
          if (hash === 'home') {
            await footer.scrollIntoViewIfNeeded();
            await page.waitForFunction(
              () => document.querySelector('#home .studio-instagram img').naturalWidth > 0,
            );
            console.log({ footerHeight: (await footer.boundingBox()).height, width });
            if (pathForShots)
              await footer.screenshot({
                path: path.join(pathForShots, out + '-footer-' + width + '.png'),
              });
            if (width < 980) {
              await page.locator('#menubtn').click();
              await page.locator('#mnav').waitFor();
              assert.deepEqual(await sweep(), clean);
              await page.locator('#menubtn').click();
            }
          }
        }
      }
      console.log(JSON.stringify({ routes, marks, errors, pages, bad, intercepted: writes, width }));
      assert.deepEqual(errors, []);
      assert.deepEqual(pages, []);
      assert.deepEqual(bad, []);
      await page.close();
    }
  } finally {
    await browser.close();
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
