import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

import {
  DEFAULT_CHECKOUT_FUNCTION_URL,
  assertNoClientSideCapture,
  mountFaithUniversalPayments,
  startServerGuardedCheckout
} from '../payments/universal-payments.js';

const ROOT = path.resolve(import.meta.dirname, '..');

function loadAuthModule(hostname) {
  const code = fs.readFileSync(path.join(ROOT, 'admin/decisions/js/auth.js'), 'utf8');
  const store = new Map();
  const localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
    removeItem: (k) => { store.delete(k); },
    clear: () => { store.clear(); }
  };
  const windowObj = {
    location: { hostname }
  };
  const sandbox = {
    window: windowObj,
    localStorage,
    Response,
    fetch: async () => new Response('', { status: 200 })
  };
  vm.runInNewContext(code, sandbox, { filename: 'admin/decisions/js/auth.js' });
  return { auth: windowObj.MT_AUTH, store };
}

function createMockRoot() {
  const msgEl = { textContent: '', className: '' };
  const actionArea = {
    innerHTML: '',
    querySelector: () => null
  };
  return {
    innerHTML: '',
    msgEl,
    actionArea,
    querySelector(selector) {
      if (selector === '[data-up-msg]') return msgEl;
      if (selector === '[data-up-action-area]') return actionArea;
      return null;
    }
  };
}

async function testDecisionsAuthFailClosed() {
  // 1. Production / non-localhost must fail closed and reject writes
  const prod = loadAuthModule('locdinwithfaith.oilgateai.com');
  assert.equal(prod.auth.configured(), false, 'configured() must be false outside localhost');
  assert.equal(prod.auth.hasSession(), false, 'hasSession() must be false outside localhost');
  assert.equal(prod.auth.token(), null, 'token() must be null outside localhost');
  assert.equal(await prod.auth.getToken(), null, 'getToken() must be null outside localhost');
  assert.equal(prod.auth.getProfile(), null, 'getProfile() must be null outside localhost');
  assert.deepEqual(
    { ...(await prod.auth.checkAccess()) },
    { state: 'denied', profile: null },
    'checkAccess() must return denied outside localhost'
  );
  assert.equal(prod.auth.startSignIn().ok, false, 'startSignIn() must not succeed');

  const putRes = await prod.auth.api('/decisions', {
    method: 'PUT',
    body: JSON.stringify({ note: 'unauthorized write' })
  });
  assert.equal(putRes.ok, false, 'PUT /decisions must be rejected outside localhost');
  assert.equal(putRes.status, 403, 'PUT /decisions must return 403 outside localhost');
  assert.equal(prod.store.size, 0, 'PUT /decisions outside localhost must not write to localStorage');

  const getDecisionsRes = await prod.auth.api('/decisions');
  assert.equal(getDecisionsRes.status, 403, 'GET /decisions must return 403 outside localhost');

  const fallbackRes = await prod.auth.api('/me');
  assert.equal(fallbackRes.status, 403, 'Unknown API routes must return 403 outside localhost');

  // 2. Localhost still fails closed for session/access by default, while permitting local preview writes
  const local = loadAuthModule('localhost');
  assert.equal(local.auth.hasSession(), false, 'hasSession() must remain false by default on localhost');
  assert.deepEqual(
    { ...(await local.auth.checkAccess()) },
    { state: 'denied', profile: null },
    'checkAccess() must remain denied by default on localhost'
  );
  const localPut = await local.auth.api('/decisions', {
    method: 'PUT',
    body: JSON.stringify({ note: 'local preview' })
  });
  assert.equal(localPut.status, 200, 'PUT /decisions may succeed on localhost');
  assert.equal(local.store.size, 1, 'Localhost PUT writes to localStorage');
}

async function testUniversalPaymentsGuards() {
  // 1. Direct guard assertions
  assert.throws(
    () => assertNoClientSideCapture({ checkoutMode: 'stripe_elements' }),
    /create-booking-checkout/i
  );
  assert.throws(
    () => assertNoClientSideCapture({ paymentIntentEndpoint: 'https://example.com/pi' }),
    /create-booking-checkout/i
  );
  assert.throws(
    () => assertNoClientSideCapture({ readyForPayPal: true }),
    /PayPal/i
  );
  assert.doesNotThrow(() =>
    assertNoClientSideCapture({ checkoutMode: 'setup_required', readyForPayPal: false })
  );

  // 2. Reject unverified client-side Stripe PaymentIntent mode & render fallback checkout link
  const stripeRoot = createMockRoot();
  await assert.rejects(
    () =>
      mountFaithUniversalPayments({
        root: stripeRoot,
        booking: { id: '11111111-1111-1111-1111-111111111111', depositAmount: 20, savedToDb: true },
        settings: {
          stripe_publishable_key: 'pk_live_1234567890abcdef',
          stripe_payment_intent_endpoint: 'https://example.com/create-payment-intent'
        },
        submitRequest: async () => {},
        isCurrent: () => true,
        setStatus: () => {}
      }),
    /Stripe PaymentIntent.*disabled.*create-booking-checkout/i
  );
  assert.match(
    stripeRoot.actionArea.innerHTML,
    /https:\/\/locdinwithfaith\.oilgateai\.com\/book/,
    'Legacy Stripe Elements fallback must render a link to server-guarded booking checkout'
  );

  // 3. Reject unverified client-side PayPal capture & render fallback checkout link
  const paypalRoot = createMockRoot();
  await assert.rejects(
    () =>
      mountFaithUniversalPayments({
        root: paypalRoot,
        booking: { id: '22222222-2222-2222-2222-222222222222', depositAmount: 20, savedToDb: true },
        settings: {
          paypal_client_id: 'paypal-client-id-123'
        },
        submitRequest: async () => {},
        isCurrent: () => true,
        setStatus: () => {}
      }),
    /PayPal capture.*disabled.*create-booking-checkout/i
  );
  assert.match(
    paypalRoot.actionArea.innerHTML,
    /https:\/\/locdinwithfaith\.oilgateai\.com\/book/,
    'Legacy PayPal fallback must render a link to server-guarded booking checkout'
  );

  // 4. Server-guarded checkout sends only { bookingId, paymentChoice, saveCardOnFile } (never depositCents)
  let capturedUrl = '';
  let capturedBody = null;
  const redirectResult = await startServerGuardedCheckout({
    bookingId: '33333333-3333-3333-3333-333333333333',
    paymentChoice: 'deposit',
    saveCardOnFile: false,
    fetchImpl: async (url, init) => {
      capturedUrl = url;
      capturedBody = JSON.parse(init.body);
      return new Response(
        JSON.stringify({ mode: 'stripe_redirect', sessionId: 'cs_test_1', url: 'https://checkout.stripe.com/c/pay/cs_test_1' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
  });
  assert.equal(capturedUrl, DEFAULT_CHECKOUT_FUNCTION_URL);
  assert.deepEqual(capturedBody, {
    bookingId: '33333333-3333-3333-3333-333333333333',
    paymentChoice: 'deposit',
    saveCardOnFile: false
  });
  assert.equal('depositCents' in capturedBody, false, 'Must never send client-computed depositCents');
  assert.equal('amountCents' in capturedBody, false, 'Must never send client-computed amountCents');
  assert.equal(redirectResult.mode, 'stripe_redirect');
  assert.equal(redirectResult.url, 'https://checkout.stripe.com/c/pay/cs_test_1');

  // 5. Reject non-create-booking-checkout endpoints
  await assert.rejects(
    () =>
      startServerGuardedCheckout({
        bookingId: '33333333-3333-3333-3333-333333333333',
        checkoutEndpoint: 'https://evil.example/steal-payment'
      }),
    /create-booking-checkout/i
  );
}

function testStaticInvariants() {
  const studioJs = fs.readFileSync(path.join(ROOT, 'assets/studio.js'), 'utf8');
  assert.equal(
    studioJs.includes("from('client-photos').getPublicUrl"),
    false,
    'assets/studio.js must not call getPublicUrl for client-photos'
  );
  assert.equal(
    studioJs.includes('p.public_url'),
    false,
    'assets/studio.js must not render p.public_url'
  );
  assert.equal(
    studioJs.includes('item.public_url'),
    false,
    'assets/studio.js must not render item.public_url'
  );
  assert.match(
    studioJs,
    /from\('client-photos'\)\.createSignedUrl\(/,
    'assets/studio.js must use createSignedUrl for client-photos'
  );

  const migrationSql = fs.readFileSync(
    path.join(ROOT, 'supabase/migrations/20261227_harden_site_settings_and_client_photos.sql'),
    'utf8'
  );
  assert.match(migrationSql, /DROP POLICY IF EXISTS "public read settings" ON public\.site_settings;/);
  assert.match(migrationSql, /DROP POLICY IF EXISTS "public read stripe payment links" ON public\.site_settings;/);
  assert.equal(
    migrationSql.includes("'app_decisions_json'"),
    false,
    'Migration must not include app_decisions_json in site_settings_public_read'
  );
  assert.match(migrationSql, /ADD CONSTRAINT client_photos_public_url_check/);
}

await testDecisionsAuthFailClosed();
await testUniversalPaymentsGuards();
testStaticInvariants();
console.log('LEGACY GATES & HARDENING CHECKS PASSED');
