import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import * as paymentsCore from '../payments/payments-core.js';
import { mountFaithUniversalPayments } from '../payments/universal-payments.js';

const ROOT = path.resolve(import.meta.dirname, '..');

function read(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

/** Minimal DOM stub for exercising mountFaithUniversalPayments in Node without a browser. */
function createDomRoot() {
  const createEl = (tag = 'div') => ({
    tagName: tag.toUpperCase(),
    hidden: false,
    disabled: false,
    className: '',
    textContent: '',
    _html: '',
    onclick: null,
    focus() {},
    _button: null,
    set innerHTML(val) {
      this._html = String(val);
      if (/<button\b/i.test(this._html)) {
        const btn = createEl('button');
        btn.disabled = /\bdisabled\b/i.test(this._html);
        btn.dataset = {};
        if (/data-up-request/i.test(this._html)) btn.dataset.upRequest = '';
        if (/data-up-retry/i.test(this._html)) btn.dataset.upRetry = '';
        this._button = btn;
      } else {
        this._button = null;
      }
    },
    get innerHTML() {
      return this._html;
    },
    querySelector(sel) {
      if (sel === 'button' || sel === '[data-up-request]' || sel === '[data-up-retry]') {
        return this._button;
      }
      return null;
    }
  });

  const marksEl = createEl('div');
  const actionArea = createEl('div');
  const msgEl = createEl('p');

  return {
    _html: '',
    marksEl,
    actionArea,
    msgEl,
    set innerHTML(val) {
      this._html = String(val);
      marksEl.hidden = /class="up-marks"[^>]*\bhidden\b/i.test(this._html);
    },
    get innerHTML() {
      return this._html;
    },
    querySelector(sel) {
      if (sel === '.up-marks') return marksEl;
      if (sel === '[data-up-action-area]') return actionArea;
      if (sel === '[data-up-msg]') return msgEl;
      return null;
    }
  };
}

test('parseDepositAmount and calculateDepositQuote preserve $0 and custom deposits without $20 coercion', () => {
  assert.equal(paymentsCore.parseDepositAmount(0, 20), 0);
  assert.equal(paymentsCore.parseDepositAmount('0', 20), 0);
  assert.equal(paymentsCore.parseDepositAmount('0', 50), 0);
  assert.equal(paymentsCore.parseDepositAmount(35, 20), 35);
  assert.equal(paymentsCore.parseDepositAmount('35', 20), 35);
  assert.equal(paymentsCore.parseDepositAmount('', 20), 20);
  assert.equal(paymentsCore.parseDepositAmount(null, 50), 50);
  assert.equal(paymentsCore.parseDepositAmount(undefined, 20), 20);
  assert.equal(paymentsCore.parseDepositAmount('not-a-number', 20), 20);
  assert.equal(paymentsCore.parseDepositAmount(-10, 20), 0);

  const zeroQuote = paymentsCore.calculateDepositQuote({ depositAmount: 0, estimatedTotal: 70 });
  assert.equal(zeroQuote.depositCents, 0);
  assert.equal(zeroQuote.estimatedTotalCents, 7000);
  assert.equal(zeroQuote.remainingCents, 7000);

  const zeroStringQuote = paymentsCore.calculateDepositQuote({ depositAmount: '0' });
  assert.equal(zeroStringQuote.depositCents, 0);

  const customQuote = paymentsCore.calculateDepositQuote({ depositAmount: 35, estimatedTotal: 85 });
  assert.equal(customQuote.depositCents, 3500);
  assert.equal(customQuote.remainingCents, 5000);

  const defaultQuote = paymentsCore.calculateDepositQuote({});
  assert.equal(defaultQuote.depositCents, 2000);
});

test('payments-core removes client-computed amountCents payloads and two-bucket Stripe Payment Link mapping', () => {
  assert.equal(paymentsCore.buildDepositPaymentIntentPayload, undefined);

  const guestPayload = paymentsCore.buildBookingCheckoutPayload({
    booking: {
      id: '00000000-0000-0000-0000-000000000001',
      depositAmount: 35,
      email: 'guest@example.com'
    },
    bookingAccessToken: 'tok_guest_1234567890'
  });
  assert.deepEqual(guestPayload, {
    bookingId: '00000000-0000-0000-0000-000000000001',
    paymentChoice: 'deposit',
    bookingAccessToken: 'tok_guest_1234567890'
  });
  assert.equal('amountCents' in guestPayload, false);

  const signedInPayload = paymentsCore.buildBookingCheckoutPayload({
    booking: { id: '00000000-0000-0000-0000-000000000002', depositAmount: 20 }
  });
  assert.deepEqual(signedInPayload, {
    bookingId: '00000000-0000-0000-0000-000000000002',
    paymentChoice: 'deposit'
  });

  const cfg = paymentsCore.validatePaymentsConfig({
    supabaseUrl: 'https://example.supabase.co',
    stripePaymentLink20: 'https://buy.stripe.com/live20',
    stripePaymentLink50: 'https://buy.stripe.com/live50',
    paymentIntentEndpoint: 'https://example.invalid/pi'
  });
  assert.equal(cfg.checkoutMode, 'server_checkout');
  assert.equal(cfg.checkoutEndpoint, 'https://example.supabase.co/functions/v1/create-booking-checkout');
  assert.equal(cfg.showPaymentMarks, false);
  assert.equal(cfg.paymentLinkUrl, undefined);
  assert.equal(cfg.readyForPayPal, undefined);
});

test('mountFaithUniversalPayments hides .up-marks in request-only and pending_setup modes and sends guest token without amountCents', async () => {
  const root = createDomRoot();
  const statuses = [];
  const fetchCalls = [];
  let submitCount = 0;
  const booking = {
    id: '00000000-0000-0000-0000-000000000001',
    service: 'Retwist + Style',
    depositAmount: 20,
    savedToDb: false,
    accessToken: 'guest-access-token-abc'
  };

  await mountFaithUniversalPayments({
    root,
    booking,
    submitRequest: async () => {
      submitCount += 1;
      booking.savedToDb = true;
    },
    isCurrent: () => true,
    setStatus: msg => statuses.push(msg),
    bookingAccessToken: booking.accessToken,
    sessionAccessToken: null,
    supabaseUrl: 'https://example.supabase.co',
    supabaseAnonKey: 'sb_publishable_test',
    fetchImpl: async (url, init) => {
      fetchCalls.push({ url, init });
      return {
        ok: true,
        status: 200,
        json: async () => ({
          mode: 'pending_setup',
          reason: 'launch_gate_incomplete',
          message: 'Online card checkout is not open yet.'
        })
      };
    }
  });

  assert.equal(root.marksEl.hidden, true, '.up-marks must be hidden on review step');
  assert.equal(submitCount, 0, 'booking must not save before user submits');
  assert.equal(fetchCalls.length, 0, 'checkout must not run before user submits');
  assert.equal(statuses.at(-1), 'No payment is taken when you submit this request.');

  const submitBtn = root.actionArea.querySelector('button');
  assert.ok(submitBtn, 'Submit appointment request button should render');
  await submitBtn.onclick();

  assert.equal(submitCount, 1);
  assert.equal(fetchCalls.length, 1);
  assert.equal(fetchCalls[0].url, 'https://example.supabase.co/functions/v1/create-booking-checkout');
  assert.equal(fetchCalls[0].init.method, 'POST');
  assert.equal(fetchCalls[0].init.headers.apikey, 'sb_publishable_test');
  assert.equal(fetchCalls[0].init.headers.Authorization, undefined);
  assert.deepEqual(JSON.parse(fetchCalls[0].init.body), {
    bookingId: '00000000-0000-0000-0000-000000000001',
    paymentChoice: 'deposit',
    bookingAccessToken: 'guest-access-token-abc'
  });

  assert.equal(root.marksEl.hidden, true, '.up-marks must stay hidden in pending_setup mode');
  assert.match(statuses.at(-1), /No payment was taken.*Faith will confirm/i);
  assert.match(root.actionArea.innerHTML, /sms:\+14808067675/);
});

test('mountFaithUniversalPayments sends bearer JWT for signed-in users and redirects on stripe_redirect', async () => {
  const root = createDomRoot();
  const fetchCalls = [];
  const redirects = [];
  const booking = {
    id: '00000000-0000-0000-0000-000000000002',
    service: 'All 3 (Best Value)',
    depositAmount: 35,
    savedToDb: false,
    accessToken: null
  };

  await mountFaithUniversalPayments({
    root,
    booking,
    submitRequest: async () => { booking.savedToDb = true; },
    isCurrent: () => true,
    setStatus: () => {},
    bookingAccessToken: null,
    sessionAccessToken: 'jwt_user_session_token',
    supabaseUrl: 'https://example.supabase.co',
    supabaseAnonKey: 'sb_publishable_test',
    fetchImpl: async (url, init) => {
      fetchCalls.push({ url, init });
      return {
        ok: true,
        status: 200,
        json: async () => ({
          mode: 'stripe_redirect',
          sessionId: 'cs_test_123',
          url: 'https://checkout.stripe.com/c/pay/cs_test_123'
        })
      };
    },
    redirect: url => redirects.push(url)
  });

  await root.actionArea.querySelector('button').onclick();

  assert.equal(fetchCalls.length, 1);
  assert.equal(fetchCalls[0].init.headers.Authorization, 'Bearer jwt_user_session_token');
  assert.deepEqual(JSON.parse(fetchCalls[0].init.body), {
    bookingId: '00000000-0000-0000-0000-000000000002',
    paymentChoice: 'deposit'
  });
  assert.deepEqual(redirects, ['https://checkout.stripe.com/c/pay/cs_test_123']);
});

test('mountFaithUniversalPayments shows retryable error on mode=error and retries without duplicating booking save', async () => {
  const root = createDomRoot();
  const redirects = [];
  let submitCount = 0;
  let attempt = 0;
  const booking = {
    id: '00000000-0000-0000-0000-000000000003',
    service: 'Retwist + Style',
    depositAmount: 20,
    savedToDb: false,
    accessToken: 'guest-token-retry'
  };

  await mountFaithUniversalPayments({
    root,
    booking,
    submitRequest: async () => {
      submitCount += 1;
      booking.savedToDb = true;
    },
    isCurrent: () => true,
    setStatus: () => {},
    bookingAccessToken: booking.accessToken,
    supabaseUrl: 'https://example.supabase.co',
    supabaseAnonKey: 'sb_publishable_test',
    fetchImpl: async () => {
      attempt += 1;
      if (attempt === 1) {
        return {
          ok: false,
          status: 502,
          json: async () => ({
            mode: 'error',
            message: 'Unable to open card checkout right now. Your booking request is saved with Faith — no card was charged.'
          })
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          mode: 'stripe_redirect',
          sessionId: 'cs_test_retry',
          url: 'https://checkout.stripe.com/c/pay/cs_test_retry'
        })
      };
    },
    redirect: url => redirects.push(url)
  });

  await root.actionArea.querySelector('button').onclick();
  assert.equal(submitCount, 1);
  assert.equal(attempt, 1);
  assert.equal(root.marksEl.hidden, true);
  assert.match(root.msgEl.textContent, /saved with Faith/i);

  const retryBtn = root.actionArea.querySelector('[data-up-retry]');
  assert.ok(retryBtn, 'Retry checkout button should render on error');
  await retryBtn.onclick();

  assert.equal(submitCount, 1, 'retry must not re-insert the booking');
  assert.equal(attempt, 2);
  assert.deepEqual(redirects, ['https://checkout.stripe.com/c/pay/cs_test_retry']);
});

test('legacy checkout files never invoke PayPal/Venmo client capture, paymentIntentEndpoint, or $20/$50 payment links, and site_settings RLS stays hardened', () => {
  const universalJs = read('payments/universal-payments.js');
  const coreJs = read('payments/payments-core.js');
  const studioJs = read('assets/studio.js');
  const rlsSql = read('supabase/migrations/20261227190600_harden_site_settings_rls.sql');

  for (const forbidden of [
    /actions\.order\.create/,
    /actions\.order\.capture/,
    /paypal\.com\/sdk\/js/,
    /paymentIntentEndpoint/,
    /stripePaymentLink20/,
    /stripePaymentLink50/,
    /buildDepositPaymentIntentPayload/
  ]) {
    assert.doesNotMatch(universalJs, forbidden, `payments/universal-payments.js must not match ${forbidden}`);
    assert.doesNotMatch(coreJs, forbidden, `payments/payments-core.js must not match ${forbidden}`);
  }

  assert.match(studioJs, /bookingAccessToken:\s*info\.accessToken/);
  assert.match(studioJs, /sessionAccessToken:\s*session\?\.access_token/);
  assert.doesNotMatch(studioJs, /Number\(\$\('#set-dep-retwist'\)\?\.value\)\s*\|\|\s*20/);
  assert.doesNotMatch(studioJs, /Number\(\$\('#set-dep-reattach'\)\?\.value\)\s*\|\|\s*50/);

  for (const privateKey of [
    'stripe_publishable_key',
    'stripe_payment_intent_endpoint',
    'paypal_client_id',
    'universal_payments_wallets_json'
  ]) {
    assert.doesNotMatch(
      rlsSql,
      new RegExp(`'${privateKey}'`),
      `site_settings_public_read migration must not expose ${privateKey}`
    );
  }
});
