/**
 * Oilgate Universal Online Payments — Loc'd In with Faith Adapter
 *
 * Security-hardened:
 * - Client-computed Stripe PaymentIntent (`stripe_elements`) and client-side PayPal
 *   order capture (`quote.depositCents`) are retired and rejected.
 * - All online card/wallet checkouts route through the server-guarded
 *   `create-booking-checkout` Edge Function, which re-derives amounts server-side.
 */

import {
  formatCurrency,
  calculateDepositQuote,
  validatePaymentsConfig,
  isValidStripePaymentLink
} from './payments-core.js?v=r24-20261216';

export const DEFAULT_CHECKOUT_FUNCTION_URL =
  'https://ibialnlmhcdinleajkud.supabase.co/functions/v1/create-booking-checkout';

export const SERVER_BOOKING_CHECKOUT_URL =
  'https://locdinwithfaith.oilgateai.com/book';

let cachedBaseConfig = null;

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function loadBaseConfig() {
  if (cachedBaseConfig) return cachedBaseConfig;
  try {
    const res = await fetch(new URL('./payments-config.json', import.meta.url), {
      cache: 'no-store',
      signal: AbortSignal.timeout(6000)
    });
    if (res.ok) {
      cachedBaseConfig = await res.json();
      return cachedBaseConfig;
    }
  } catch { /* fallback below */ }
  cachedBaseConfig = {
    enabled: true,
    mode: 'setup_required',
    brandName: "Loc'd In with Faith",
    currency: 'usd',
    stripePublishableKey: '',
    paymentIntentEndpoint: '',
    checkoutEndpoint: DEFAULT_CHECKOUT_FUNCTION_URL,
    returnUrl: SERVER_BOOKING_CHECKOUT_URL,
    stripeOnboardingUrl: 'https://dashboard.stripe.com/register',
    wallets: { cards: true, applePay: true, googlePay: true, cashAppPay: true, paypal: true, venmo: true },
    paypalVenmo: { enabled: false, clientId: '', fundingSources: ['paypal', 'venmo'] }
  };
  return cachedBaseConfig;
}

function paymentMarks(wallets = {}) {
  const methods = [
    ['cards', 'visa', 'Visa'],
    ['cards', 'mastercard', 'Mastercard'],
    ['cards', 'amex', 'American Express'],
    ['applePay', 'apple-pay', 'Apple Pay'],
    ['googlePay', 'google-pay', 'Google Pay'],
    ['cashAppPay', 'cash-app-pay', 'Cash App Pay'],
    ['paypal', 'paypal', 'PayPal'],
    ['venmo', 'venmo', 'Venmo']
  ];
  return methods.filter(([key]) => wallets[key] !== false).map(([, file, label]) => {
    const src = new URL('./brands/' + file + '.svg', import.meta.url);
    return `<img class="up-mark" src="${src}" alt="${label}" width="40" height="26">`;
  }).join('');
}

/**
 * Rejects any attempt to initialize unverified client-side Stripe PaymentIntent
 * or client-side PayPal capture that trusts browser-computed amounts.
 */
export function assertNoClientSideCapture({
  checkoutMode = '',
  paymentIntentEndpoint = '',
  readyForPayPal = false,
  paypalClientId = ''
} = {}) {
  if (checkoutMode === 'stripe_elements' || String(paymentIntentEndpoint || '').trim()) {
    throw new Error(
      'Unverified client-side Stripe PaymentIntent capture is disabled. Route checkout through create-booking-checkout.'
    );
  }
  if (readyForPayPal || String(paypalClientId || '').trim()) {
    throw new Error(
      'Unverified client-side PayPal capture is disabled. Route checkout through create-booking-checkout.'
    );
  }
}

/**
 * Starts a server-guarded Stripe Checkout Session via `create-booking-checkout`.
 * Sends only `{ bookingId, paymentChoice, saveCardOnFile }` — never client-computed cents.
 */
export async function startServerGuardedCheckout({
  bookingId,
  paymentChoice = 'deposit',
  saveCardOnFile = false,
  checkoutEndpoint = DEFAULT_CHECKOUT_FUNCTION_URL,
  apikey = '',
  fetchImpl = fetch
} = {}) {
  const id = String(bookingId || '').trim();
  if (!id) {
    throw new Error('A persisted bookingId is required to start server-guarded checkout.');
  }
  const endpoint = String(checkoutEndpoint || DEFAULT_CHECKOUT_FUNCTION_URL).trim();
  if (!endpoint.includes('/create-booking-checkout')) {
    throw new Error('Checkout endpoint must target the server-guarded create-booking-checkout function.');
  }
  const headers = { 'Content-Type': 'application/json' };
  if (apikey) {
    headers.apikey = apikey;
    headers.Authorization = `Bearer ${apikey}`;
  }
  const res = await fetchImpl(endpoint, {
    method: 'POST',
    headers,
    signal: AbortSignal.timeout(15000),
    body: JSON.stringify({
      bookingId: id,
      paymentChoice: paymentChoice === 'full' ? 'full' : 'deposit',
      saveCardOnFile: Boolean(saveCardOnFile)
    })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || data.message || 'Server-guarded checkout could not be initialized.');
  }
  if (data.url && typeof data.url === 'string') {
    return { mode: 'stripe_redirect', url: data.url, sessionId: data.sessionId || '' };
  }
  return {
    mode: 'pending_setup',
    message: data.message || 'Your booking request is saved. Online card checkout is finalizing setup — no card was charged.'
  };
}

export async function mountFaithUniversalPayments({
  root,
  booking = {},
  settings = {},
  submitRequest,
  isCurrent = () => true,
  setStatus = () => {}
} = {}) {
  if (!root) return null;
  const base = await loadBaseConfig();
  if (!isCurrent()) return null;

  let savedWallets = {};
  try {
    if (settings.universal_payments_wallets_json) {
      savedWallets = JSON.parse(settings.universal_payments_wallets_json) || {};
    }
  } catch { savedWallets = {}; }

  const resolvedConfig = {
    ...base,
    stripePublishableKey: String(settings.stripe_publishable_key || base.stripePublishableKey || '').trim(),
    paymentIntentEndpoint: String(settings.stripe_payment_intent_endpoint || base.paymentIntentEndpoint || '').trim(),
    checkoutEndpoint: String(settings.create_booking_checkout_endpoint || base.checkoutEndpoint || DEFAULT_CHECKOUT_FUNCTION_URL).trim(),
    supabasePublishableKey: String(settings.supabase_publishable_key || '').trim(),
    stripePaymentLink20: String(settings.stripe_deposit_20_url || '').trim(),
    stripePaymentLink50: String(settings.stripe_deposit_50_url || '').trim(),
    wallets: { ...base.wallets, ...savedWallets },
    paypalVenmo: {
      ...(base.paypalVenmo || {}),
      clientId: String(settings.paypal_client_id || base.paypalVenmo?.clientId || '').trim(),
      enabled: Boolean(settings.paypal_client_id || base.paypalVenmo?.clientId)
    }
  };

  const quote = calculateDepositQuote(booking);
  const depositDollars = Math.round(quote.depositCents / 100);
  const validation = validatePaymentsConfig(resolvedConfig, { depositAmount: depositDollars });

  root.innerHTML = `
    <div class="up-faith-shell">
      <div class="up-marks" role="group" aria-label="Payment methods">${paymentMarks(resolvedConfig.wallets)}</div>
      <div data-up-action-area></div>
      <p class="up-form-msg" data-up-msg role="status"></p>
    </div>`;

  const state = {};
  const msgEl = root.querySelector('[data-up-msg]');
  const actionArea = root.querySelector('[data-up-action-area]');

  // Reject unverified client-side Stripe Elements PaymentIntent or PayPal capture.
  // Render a clean redirect/fallback to the server-guarded booking checkout first.
  const hasLegacyClientCapture =
    validation.checkoutMode === 'stripe_elements' ||
    Boolean(resolvedConfig.paymentIntentEndpoint) ||
    validation.readyForPayPal ||
    Boolean(resolvedConfig.paypalVenmo?.clientId);

  if (hasLegacyClientCapture) {
    const fallbackUrl = booking.id
      ? `${SERVER_BOOKING_CHECKOUT_URL}?booking=${encodeURIComponent(booking.id)}`
      : SERVER_BOOKING_CHECKOUT_URL;
    if (msgEl) {
      msgEl.textContent = 'Client-side payment capture has been retired. Continue to the secure booking checkout to complete your deposit.';
    }
    if (actionArea) {
      actionArea.innerHTML = `
        <a class="btn btn-primary up-submit-btn" href="${esc(fallbackUrl)}">
          Continue to secure booking checkout
        </a>`;
    }
    setStatus('Continue to the secure booking checkout to complete your deposit.');
    assertNoClientSideCapture({
      checkoutMode: validation.checkoutMode,
      paymentIntentEndpoint: resolvedConfig.paymentIntentEndpoint,
      readyForPayPal: validation.readyForPayPal,
      paypalClientId: resolvedConfig.paypalVenmo?.clientId
    });
  }

  // Keep the booking ID stable across retries. A failed save must never open payment.
  const requestOnly = validation.checkoutMode === 'setup_required';
  async function save() {
    if (msgEl) msgEl.textContent = '';
    if (actionArea) {
      actionArea.innerHTML = '<button type="button" class="btn btn-primary up-submit-btn" disabled>Sending request…</button>';
    }
    try {
      await submitRequest();
      return true;
    } catch {
      if (!isCurrent()) return false;
      if (msgEl) msgEl.textContent = 'We couldn’t save your request. Check your time and try again.';
      showSubmit();
      actionArea?.querySelector('button')?.focus?.({ preventScroll: true });
      return false;
    }
  }

  function renderServerCheckoutButton() {
    if (!actionArea) return;
    actionArea.innerHTML = `
      <button type="button" class="btn btn-primary up-submit-btn" data-up-server-checkout>
        Continue to secure checkout
      </button>`;
    const btn = actionArea.querySelector('[data-up-server-checkout]');
    if (!btn) return;
    btn.onclick = async () => {
      if (btn.disabled || !isCurrent()) return;
      btn.disabled = true;
      if (msgEl) msgEl.textContent = 'Opening secure checkout…';
      try {
        const result = await startServerGuardedCheckout({
          bookingId: booking.id,
          paymentChoice: 'deposit',
          saveCardOnFile: false,
          checkoutEndpoint: resolvedConfig.checkoutEndpoint,
          apikey: resolvedConfig.supabasePublishableKey
        });
        if (!isCurrent()) return;
        if (result.mode === 'stripe_redirect' && result.url) {
          window.location.assign(result.url);
          return;
        }
        setStatus(result.message);
        if (msgEl) msgEl.textContent = result.message;
        actionArea.innerHTML = `<a class="btn btn-primary up-submit-btn" href="${esc(SERVER_BOOKING_CHECKOUT_URL)}">View booking checkout</a>`;
      } catch {
        if (!isCurrent()) return;
        if (msgEl) msgEl.textContent = 'Your request is saved. Open the secure booking checkout or contact Faith about your deposit.';
        actionArea.innerHTML = `<a class="btn btn-primary up-submit-btn" href="${esc(SERVER_BOOKING_CHECKOUT_URL)}">Open secure booking checkout</a>`;
      }
    };
  }

  function showSubmit() {
    if (!actionArea) return;
    actionArea.innerHTML = '<button type="button" class="btn btn-primary up-submit-btn" data-up-request>Submit appointment request</button>';
    const submit = actionArea.querySelector('button');
    if (!submit) return;
    submit.onclick = async () => {
      if (submit.disabled || !isCurrent()) return;
      submit.disabled = true;
      if (!await save() || !isCurrent()) return;
      if (requestOnly) {
        setStatus('No payment was taken. Faith will confirm your time after the deposit.');
        root.innerHTML = '<a class="btn btn-primary up-submit-btn" href="sms:+14808067675">Text Faith about my deposit</a>';
      } else {
        await mountFaithUniversalPayments({ root, booking, settings, submitRequest, isCurrent, setStatus });
      }
    };
  }

  if (requestOnly) {
    setStatus('No payment is taken when you submit this request.');
    showSubmit();
    return { state, validation, quote };
  }

  // Payment links and server-guarded checkout require a persisted booking reference.
  if (!booking.savedToDb && !await save()) return null;
  if (!isCurrent()) return null;

  if (validation.checkoutMode === 'stripe_payment_link' && isValidStripePaymentLink(validation.paymentLinkUrl)) {
    const u = new URL(validation.paymentLinkUrl);
    if (booking.id) u.searchParams.set('client_reference_id', booking.id);
    if (booking.email) u.searchParams.set('prefilled_email', booking.email);
    if (actionArea) {
      actionArea.innerHTML = `
        <a class="btn btn-primary up-submit-btn" href="${esc(u.href)}" target="_blank" rel="noopener">
          Pay ${esc(formatCurrency(quote.depositCents))} deposit with Stripe ↗
        </a>
      `;
    }
    return { state, validation, quote };
  }

  renderServerCheckoutButton();
  return { state, validation, quote };
}
