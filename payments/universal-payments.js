/**
 * Oilgate Universal Online Payments — Loc'd In with Faith Adapter
 *
 * Mounts payment marks (Card, Apple Pay, Google Pay,
 * Cash App Pay, Venmo, PayPal) + Stripe Payment Element / Payment Link / request-only checkout
 * with zero manual payment screenshot proofs.
 */

import {
  formatCurrency,
  calculateDepositQuote,
  buildDepositPaymentIntentPayload,
  validatePaymentsConfig,
  buildStripeAppearance,
  buildPaymentElementOptions,
  buildExpressCheckoutOptions,
  isValidStripePaymentLink
} from './payments-core.js?v=r24-20261216';

let stripeScriptPromise = null;
let paypalScriptPromise = null;
let cachedBaseConfig = null;

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function loadExternalScript(src, cacheKey) {
  if (cacheKey === 'stripe' && stripeScriptPromise) return stripeScriptPromise;
  if (cacheKey === 'paypal' && paypalScriptPromise) return paypalScriptPromise;

  const p = new Promise((resolve, reject) => {
    const current = () => cacheKey === 'stripe' ? window.Stripe : window.paypal;
    if (current()) return resolve(current());
    const script = document.createElement('script');
    const fail = () => {
      clearTimeout(timer);
      script.remove();
      if (cacheKey === 'stripe') stripeScriptPromise = null;
      else paypalScriptPromise = null;
      reject(new Error('Payment service unavailable.'));
    };
    const timer = setTimeout(fail, 15000);
    script.src = src;
    script.async = true;
    script.onload = () => {
      clearTimeout(timer);
      if (current()) resolve(current());
      else fail();
    };
    script.onerror = fail;
    document.head.appendChild(script);
  });

  if (cacheKey === 'stripe') stripeScriptPromise = p;
  if (cacheKey === 'paypal') paypalScriptPromise = p;
  return p;
}

async function loadBaseConfig() {
  if (cachedBaseConfig) return cachedBaseConfig;
  try {
    const res = await fetch(new URL('./payments-config.json', import.meta.url), { cache: 'no-store', signal: AbortSignal.timeout(6000) });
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
    returnUrl: 'https://locdinwithfaith.oilgateai.com/#book',
    stripeOnboardingUrl: 'https://dashboard.stripe.com/register',
    wallets: { cards: true, applePay: true, googlePay: true, cashAppPay: true, paypal: true, venmo: true },
    paypalVenmo: { enabled: true, clientId: '', fundingSources: ['paypal', 'venmo'] }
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

export async function mountFaithUniversalPayments({
  root,
  booking = {},
  settings = {},
  submitRequest,
  isCurrent,
  setStatus
} = {}) {
  if (!root) return null;
  const base = await loadBaseConfig();
  if (!isCurrent()) return;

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
      <div class="up-express-wrap" data-up-express-wrap hidden><div data-up-express-slot></div></div>
      <div class="up-payment-element" data-up-payment-element hidden></div>
      <div class="up-paypal-slot" data-up-paypal-slot hidden><div id="up-faith-paypal-btn"></div></div>
      <div data-up-action-area></div>
      <p class="up-form-msg" data-up-msg role="status"></p>
    </div>`;

  const state = {};
  const msgEl = root.querySelector('[data-up-msg]');
  const actionArea = root.querySelector('[data-up-action-area]');
  const expressWrap = root.querySelector('[data-up-express-wrap]');
  const expressSlot = root.querySelector('[data-up-express-slot]');
  const paymentElMount = root.querySelector('[data-up-payment-element]');
  const paypalSlot = root.querySelector('[data-up-paypal-slot]');

  // Keep the booking ID stable across retries. A failed save must never open payment.
  const requestOnly = validation.checkoutMode === 'setup_required';
  async function save() {
    msgEl.textContent = '';
    actionArea.innerHTML = '<button type="button" class="btn btn-primary up-submit-btn" disabled>Sending request…</button>';
    try {
      await submitRequest();
      return true;
    } catch {
      if (!isCurrent()) return false;
      msgEl.textContent = 'We couldn’t save your request. Check your time and try again.';
      showSubmit();
      actionArea.querySelector('button').focus({ preventScroll: true });
      return false;
    }
  }

  function showSubmit() {
    actionArea.innerHTML = '<button type="button" class="btn btn-primary up-submit-btn" data-up-request>Submit appointment request</button>';
    const submit = actionArea.querySelector('button');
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
    return;
  }

  // Payment links and intents require a persisted booking reference.
  if (!booking.savedToDb && !await save()) return;
  if (!isCurrent()) return;

  function paymentUnavailable() {
    if (!isCurrent()) return;
    paymentElMount.hidden = true;
    expressWrap.hidden = true;
    msgEl.textContent = 'Your request is saved. Please retry payment or contact Faith about your deposit.';
    actionArea.innerHTML = '<button type="button" class="btn btn-primary up-submit-btn">Retry payment</button>';
    const retry = actionArea.querySelector('button');
    retry.onclick = () => {
      if (retry.disabled || !isCurrent()) return;
      retry.disabled = true;
      mountFaithUniversalPayments({ root, booking, settings, submitRequest, isCurrent, setStatus });
    };
  }

  if (validation.checkoutMode === 'stripe_payment_link' && isValidStripePaymentLink(validation.paymentLinkUrl)) {
    const u = new URL(validation.paymentLinkUrl);
    if (booking.id) u.searchParams.set('client_reference_id', booking.id);
    if (booking.email) u.searchParams.set('prefilled_email', booking.email);
    actionArea.innerHTML = `
      <a class="btn btn-primary up-submit-btn" href="${esc(u.href)}" target="_blank" rel="noopener">
        Pay ${esc(formatCurrency(quote.depositCents))} deposit with Stripe ↗
      </a>
    `;
    return { state, validation, quote };
  }

  if (validation.checkoutMode === 'stripe_elements') {
    actionArea.innerHTML = `<button type="button" class="btn btn-primary up-submit-btn" data-up-pay-submit>Pay ${esc(formatCurrency(quote.depositCents))} deposit</button>`;
    const payBtn = actionArea.querySelector('[data-up-pay-submit]');
    payBtn.disabled = true;
    try {
      msgEl.textContent = 'Preparing payment options…';
      const payload = buildDepositPaymentIntentPayload({ booking });
      const piRes = await fetch(resolvedConfig.paymentIntentEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(15000),
        body: JSON.stringify(payload)
      });
      const piData = await piRes.json();
      if (!piRes.ok || !piData.clientSecret) {
        throw new Error(piData.error || 'Could not initialize payment intent.');
      }
      const StripeFn = await loadExternalScript('https://js.stripe.com/v3/', 'stripe');
      state.stripeInstance = StripeFn(resolvedConfig.stripePublishableKey);
      state.elements = state.stripeInstance.elements({
        clientSecret: piData.clientSecret,
        appearance: buildStripeAppearance()
      });

      if (!isCurrent()) return;
      paymentElMount.hidden = false;

      const expressEl = state.elements.create('expressCheckout', buildExpressCheckoutOptions({ wallets: resolvedConfig.wallets }));
      expressEl.on('ready', ({ availablePaymentMethods }) => {
        expressWrap.hidden = !availablePaymentMethods;
      });
      expressEl.mount(expressSlot);
      expressEl.on('confirm', async () => {
        const { error } = await state.stripeInstance.confirmPayment({
          elements: state.elements,
          confirmParams: { return_url: resolvedConfig.returnUrl || window.location.href.split('#')[0] + '#book' }
        }).catch(() => ({ error: { message: 'Check your wallet details and try again.' } }));
        if (error) {
          msgEl.className = 'up-form-msg is-error';
          msgEl.textContent = error.message || 'Check your wallet details and try again.';
        }
      });

      const paymentElement = state.elements.create('payment', buildPaymentElementOptions({
        clientName: booking.name,
        clientEmail: booking.email,
        clientPhone: booking.phone
      }));
      paymentElement.on('ready', () => { payBtn.disabled = false; msgEl.textContent = ''; });
      paymentElement.on('loaderror', paymentUnavailable);
      paymentElement.mount(paymentElMount);

      payBtn.onclick = async () => {
        payBtn.disabled = true;
        msgEl.className = 'up-form-msg';
        msgEl.textContent = 'Confirming payment…';
        try {
          const { error } = await state.stripeInstance.confirmPayment({
            elements: state.elements,
            confirmParams: { return_url: resolvedConfig.returnUrl || window.location.href.split('#')[0] + '#book' }
          });
          if (error) {
            msgEl.className = 'up-form-msg is-error';
            msgEl.textContent = error.message || 'Check your payment details and try again.';
          }
        } catch {
          msgEl.textContent = 'Check your payment details and try again.';
        } finally {
          payBtn.disabled = false;
        }
      };
    } catch {
      paymentUnavailable();
    }

    if (validation.readyForPayPal) {
      try {
        const paypal = await loadExternalScript(
          `https://www.paypal.com/sdk/js?client-id=${encodeURIComponent(resolvedConfig.paypalVenmo.clientId)}&currency=USD&enable-funding=venmo`,
          'paypal'
        );
        if (isCurrent() && paypal?.Buttons) {
          paypalSlot.hidden = false;
          paypal.Buttons({
            createOrder: (_data, actions) => actions.order.create({
              purchase_units: [{
                description: `${quote.serviceName} Deposit`,
                amount: { value: (quote.depositCents / 100).toFixed(2) }
              }]
            }),
            onApprove: async (_data, actions) => {
              await actions.order.capture();
              msgEl.className = 'up-form-msg is-success';
              msgEl.textContent = 'PayPal / Venmo deposit completed! Faith will confirm your appointment shortly.';
            }
          }).render('#up-faith-paypal-btn');
        }
      } catch { /* optional PayPal/Venmo button */ }
    }
    return { state, validation, quote };
  }

}
