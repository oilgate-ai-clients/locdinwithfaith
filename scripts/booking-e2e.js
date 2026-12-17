async page => {
  // Read-only E2E against the real site (no Test Mode, no sample data): never submits a booking or writes to Supabase.
  const width = page.viewportSize().width, origin = await page.evaluate(() => location.origin);
  const errors = [], writes = [], results = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('request', r => {
    if (r.url().includes('.supabase.co/') && ['POST','PATCH','PUT','DELETE'].includes(r.method()) && !r.url().includes('/rpc/booking_busy_intervals')) writes.push(`${r.method()} ${r.url().split('.supabase.co')[1].split('?')[0]}`);
  });
  const check = (ok, label) => { if (!ok) throw Error(label); results.push(label); };
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  const ready = () => page.waitForFunction(() => document.documentElement.dataset.faithReady === 'true');
  // Visible-or-not, every Sign out control must live inside an Account Circle menu; no session/dev copy anywhere.
  const sweep = () => page.evaluate(() => ({
    robotic: /session saved|session stays signed in|og-id live|signed in as|stripe onboarding pending|design concept/i.test(document.body.textContent),
    strayOut: [...document.querySelectorAll('button, a, [role="button"], [role="menuitem"]')]
      .filter(el => /^sign\s*(in|out)$/i.test(el.textContent.trim()) && !el.closest('[id$="-acct-menu"]')).map(el => el.id || el.textContent.trim())
  }));

  // Full-site sweep: no robotic session copy, no standalone account actions outside the Account Circle menus.
  for (const hash of ['#home', '#services', '#book', '#account', '#admin']) {
    await page.goto(origin + '/' + hash);
    await ready();
    const s = await sweep();
    check(!s.robotic, `${hash}: no robotic session copy`);
    check(s.strayOut.length === 0, `${hash}: no standalone account actions (${s.strayOut.join(', ')})`);
    check(await overflow() <= 0, `${hash}: 0px horizontal overflow`);
  }
  check(await page.locator('#mnav a').evaluateAll(as => as.every(a => !/sign\s*(in|out)/i.test(a.textContent))), '#mnav: navigation links only, no Sign in / Sign out');
  check(await page.locator('#mnav button').count() === 0, '#mnav: no buttons');

  // Public header: universal Account Circle opens its dropdown on every public page.
  for (const hash of ['#home', '#services', '#book', '#account']) {
    await page.goto(origin + '/' + hash);
    await ready();
    if (await page.locator('#mnav').evaluate(el => el.classList.contains('open'))) await page.locator('#menubtn').click();
    await page.locator('#header-account-btn').click();
    check(await page.locator('#site-acct-menu').isVisible(), `${hash}: public Account Circle opens its menu`);
    check(await page.locator('#header-account-btn').getAttribute('aria-expanded') === 'true', `${hash}: Account Circle aria-expanded`);
    check(await overflow() <= 0, `${hash}: 0px overflow with Account menu open`);
    await page.keyboard.press('Escape');
    check(!(await page.locator('#site-acct-menu').isVisible()), `${hash}: Escape closes the Account menu`);
  }
  if (width < 980) {
    await page.locator('#menubtn').click();
    check(await page.locator('#mnav').isVisible(), '#mnav: mobile drawer opens');
    const s = await sweep();
    check(s.strayOut.length === 0 && !s.robotic, '#mnav open: no standalone account actions, no robotic copy');
    await page.locator('#menubtn').click();
  }
  await page.goto(origin + '/#home');
  await ready();
  await page.locator('#header-account-btn').click();
  check(await page.locator('#site-acct-account').isVisible() && (await page.locator('#site-acct-account').innerText()).trim() === 'Sign in', 'public menu (signed out): clean Sign in entry');
  check(!(await page.locator('#site-signout').isVisible()) && !(await page.locator('#site-acct-switch').isVisible()), 'public menu (signed out): no Sign out, no admin switch');
  await page.locator('#site-acct-account').click();
  await page.waitForFunction(() => location.hash === '#account');
  check(true, 'public menu: Sign in routes to #account');

  // Admin: universal Account Circle, no Test Mode, no standalone Deposits tab or Sign out button.
  await page.goto(origin + '/#admin');
  await page.waitForFunction(() => document.documentElement.dataset.faithReady === 'true');
  const tabs = await page.locator('#admin-tabs button').allTextContents();
  check(tabs.map(t => t.replace(/\d+/g,'').trim()).join('|') === 'Overview|Calendar|Clients|Services|Photos|Reviews|Analytics|Settings', 'admin: exact tab order, no Deposits tab');
  check(await page.locator('#admin-panel-deposits, [data-admin-tab="deposits"]').count() === 0, 'admin: Deposits panel removed');
  check(await page.locator('#devbar, #decision-mode-banner, .dep-test-bar, #admin-back-to-sample, #client-sample-btn').count() === 0, 'admin: Test Mode UI removed');
  check(!/test mode/i.test(await page.locator('body').innerText()), 'admin: no Test Mode copy');
  check(await page.locator('.admin-topbar-right > #admin-acct #admin-acct-btn').isVisible(), 'admin: top-right Account Circle visible');
  check(await page.locator('#signout').evaluate(el => !!el.closest('#admin-acct-menu')), 'admin: Sign out lives inside the Account Circle menu');
  await page.locator('#admin-acct-btn').click();
  check(await page.locator('#admin-acct-menu').isVisible(), 'admin: Account Circle opens its menu');
  check(await page.locator('#admin-acct-menu [data-acct-view="public"]').isVisible() && await page.locator('#admin-acct-menu [data-acct-view="admin"]').isVisible(), 'admin: Public / Admin switch in menu');
  check(await page.locator('#admin-acct-menu [data-acct-view="setup"]').count() === 1 && await page.locator('#admin-acct-menu [data-acct-view="decisions"]').count() === 1, 'admin: Setup and Decisions in menu');
  check(await page.locator('#admin-acct-menu [data-acct-view="account"]').count() === 1 && await page.locator('#site-acct-menu [data-acct-view="account"]').count() === 1, 'parity: My Locs & Bookings in both Account Circle menus');
  check(await page.locator('#site-acct-menu [data-acct-view="setup"]').count() === 1 && await page.locator('#site-acct-menu [data-acct-view="decisions"]').count() === 1 && await page.locator('#site-acct-menu [data-acct-signout]').count() === 1, 'parity: public menu carries Setup, Decisions and Sign out');
  check(await page.locator('#admin-signin-gate').isVisible(), 'admin: signed-out visitors see the real sign-in gate (no sample admin)');
  check(await overflow() <= 0, 'admin: 0px horizontal overflow');
  await page.locator('#admin-acct-menu [data-acct-view="public"]').click();
  await page.waitForFunction(() => !location.hash.startsWith('#admin'));
  check(true, 'admin: Public site switch leaves Admin');

  // Booking: real service totals, mobile option, real availability (Supabase RPC read only).
  await page.goto(origin + '/#book');
  await page.waitForFunction(() => document.documentElement.dataset.faithReady === 'true');
  check((await page.locator('#book-studio-btn').innerText()).includes('17 West Vernon Avenue, Phoenix, AZ 85003'), 'book: verified location label');
  const steps = await page.locator('.booking-step h2').allTextContents();
  check(steps.join('|') === '1. Location|2. Services|3. Date & Time|4. Your Info & Checkout', 'book: four numbered sections');
  check(await page.locator('#step-location :is(#book-studio-btn,#book-mobile-btn,#estimate-travel)').count() === 3 &&
    await page.locator('#step-location :is(.book-choice,#booking-calendar,#book-name)').count() === 0, 'book: visit and drive estimate in Location only');
  const menuOrder = await page.locator('#services .service-cards > [data-svc-card]:not([hidden])').evaluateAll(cards => cards.map(c => c.dataset.svcCard));
  const bookingOrder = await page.locator('#book-choices [data-pick-service]').evaluateAll(cards => cards.map(c => c.dataset.pickService));
  check(menuOrder.filter(k => k !== 'mobile').join('|') === bookingOrder.join('|') && bookingOrder.length > 0, 'book: matches published service order');
  for (const step of [2, 3, 4, 1]) {
    await page.locator(`[data-bstep="${step}"]`).click();
    await page.waitForFunction(n => document.querySelector('.book-step-pill[aria-current="step"]')?.dataset.bstep === String(n), step);
    check(await page.locator('.booking-step h2').nth(step - 1).evaluate(el => document.activeElement === el), `book: focus follows step ${step}`);
  }
  await page.locator('[data-pick-service="retwist"]').click();
  check(await page.locator('#booking-total').innerText() === '$70', 'book: Retwist base total $70');
  await page.locator('input[name="fp_addon"][data-price="15"]').check();
  check(await page.locator('#booking-total').innerText() === '$85', 'book: Wash updates total to $85');
  check(await page.locator('#booking-deposit').innerText() === '$20' && await page.locator('#booking-balance').innerText() === '$65', 'book: deposit $20 and remaining balance $65');
  await page.locator('#book-mobile-btn').click();
  check(await page.locator('#book-address').evaluate(el => el.required && !el.checkValidity()), 'book: blank mobile address blocks HTML validation');
  check(await page.locator('#booking-total').innerText() === '$105', 'book: travel fee included in running total');
  await page.locator('#book-studio-btn').click();
  check(!(await page.locator('#mobile-visit-fields').isVisible()) && await page.locator('#booking-total').innerText() === '$85', 'book: Studio removes travel fee and keeps add-on');
  check(await page.locator('#book-time').getAttribute('type') === 'hidden', 'book: no freeform time input');
  await page.waitForFunction(() => document.querySelectorAll('[data-book-day]').length > 0);
  check(await page.locator('[data-book-day][disabled]').count() > 0, 'book: past or unavailable dates disabled');
  for (let i = 0; i < 3 && !(await page.locator('[data-book-day]:not(:disabled)').count()); i++) await page.locator('#booking-calendar [data-month="1"]').click();
  await page.locator('[data-book-day]:not(:disabled)').first().click();
  check(await page.locator('[data-book-time]').count() > 0 && await page.locator('[data-book-time="23:00"]').count() === 0, 'book: real duration-aware time pills');
  await page.locator('[data-book-time]').first().click();
  check(await page.locator('#universal-deposit-checkout').count() === 1, 'book: Universal checkout mount present');
  check(await overflow() <= 0, 'book: 0px horizontal overflow');
  check(writes.length === 0, 'zero Supabase writes');
  check(errors.length === 0, `zero console/page errors (${errors.join('; ')})`);
  return {environment: origin.includes('127.0.0.1') ? 'local' : 'live', width, results, errors, writes};
}
