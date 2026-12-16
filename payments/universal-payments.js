/**
 * Oilgate Universal Online Payments — Loc'd In with Faith Adapter
 *
 * Mounts interactive payment method selection (Card, Apple Pay, Google Pay,
 * Cash App Pay, Venmo, PayPal) + Stripe Payment Element / Payment Link / Test Preview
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
} from './payments-core.js?v=r21-20261216';

let stripeScriptPromise = null;
let paypalScriptPromise = null;
let cachedBaseConfig = null;

const METHOD_META = Object.freeze({
  card: {
    label: 'Card',
    hint: 'Pay securely with debit or credit card (Visa, Mastercard, Amex, Discover) via Stripe.'
  },
  'apple-pay': {
    label: 'Apple Pay',
    hint: 'Express one-tap Apple Pay checkout on Safari / iOS / macOS via Stripe.'
  },
  'google-pay': {
    label: 'Google Pay',
    hint: 'Express one-tap Google Pay checkout on supported browsers & Android via Stripe.'
  },
  cashapp: {
    label: 'Cash App',
    hint: 'Cash App Pay powered directly through Stripe — instant confirmation, no screenshot needed.'
  },
  venmo: {
    label: 'Venmo',
    hint: 'Pay deposit directly with Venmo — verified automatically at checkout.'
  },
  paypal: {
    label: 'PayPal',
    hint: 'Pay deposit directly with PayPal — verified automatically at checkout.'
  }
});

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
    const existing = document.querySelector(`script[src="${src}"]`);
    if (existing) {
      if (cacheKey === 'stripe' && window.Stripe) return resolve(window.Stripe);
      if (cacheKey === 'paypal' && window.paypal) return resolve(window.paypal);
      existing.addEventListener('load', () => resolve(cacheKey === 'stripe' ? window.Stripe : window.paypal), { once: true });
      existing.addEventListener('error', () => reject(new Error(`Unable to load ${src}`)), { once: true });
      return;
    }
    const s = document.createElement('script');
    s.src = src;
    s.async = true;
    s.onload = () => resolve(cacheKey === 'stripe' ? window.Stripe : window.paypal);
    s.onerror = () => reject(new Error(`Unable to load ${src}`));
    document.head.appendChild(s);
  });

  if (cacheKey === 'stripe') stripeScriptPromise = p;
  if (cacheKey === 'paypal') paypalScriptPromise = p;
  return p;
}

async function loadBaseConfig() {
  if (cachedBaseConfig) return cachedBaseConfig;
  try {
    const res = await fetch('payments/payments-config.json?v=r21-20261216', { cache: 'no-store' });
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

function methodButtonsMarkup(wallets = {}) {
  const buttons = [];
  if (wallets.cards !== false) {
    buttons.push(`
      <button type="button" class="up-method-btn is-active" data-method="card" aria-pressed="true" aria-label="Pay with Card">
        <span class="up-method-card-marks" aria-hidden="true">
          <svg viewBox="0 0 36 22"><rect width="36" height="22" rx="4" fill="#1A1F71"/><text x="18" y="14.5" text-anchor="middle" fill="#FFF" font-family="Arial,sans-serif" font-size="9" font-weight="800" font-style="italic">VISA</text></svg>
          <svg viewBox="0 0 32 22"><rect width="32" height="22" rx="4" fill="#252026"/><circle cx="13" cy="11" r="6" fill="#EB001B"/><circle cx="19" cy="11" r="6" fill="#F79E1B" opacity=".9"/></svg>
        </span>
        <span class="up-method-card-label">Card</span>
      </button>
    `);
  }
  if (wallets.applePay !== false) {
    buttons.push(`
      <button type="button" class="up-method-btn" data-method="apple-pay" aria-pressed="false" aria-label="Apple Pay">
        <svg viewBox="0 0 68 24" aria-hidden="true"><rect width="68" height="24" rx="5" fill="#0A080A"/><text x="34" y="15.5" text-anchor="middle" fill="#FFFFFF" font-family="-apple-system,BlinkMacSystemFont,sans-serif" font-size="11" font-weight="700"> Pay</text></svg>
      </button>
    `);
  }
  if (wallets.googlePay !== false) {
    buttons.push(`
      <button type="button" class="up-method-btn" data-method="google-pay" aria-pressed="false" aria-label="Google Pay">
        <svg viewBox="0 0 68 24" aria-hidden="true"><rect width="68" height="24" rx="5" fill="#FFFFFF"/><text x="23" y="15.5" text-anchor="middle" fill="#4285F4" font-family="Arial,sans-serif" font-size="11.5" font-weight="800">G</text><text x="44" y="15.5" text-anchor="middle" fill="#1F2937" font-family="Arial,sans-serif" font-size="11" font-weight="700">Pay</text></svg>
      </button>
    `);
  }
  if (wallets.cashAppPay !== false) {
    buttons.push(`
      <button type="button" class="up-method-btn" data-method="cashapp" aria-pressed="false" aria-label="Cash App Pay">
        <svg viewBox="0 0 88 26" aria-hidden="true"><rect width="88" height="26" rx="5" fill="#00D632"/><text x="15" y="17.5" text-anchor="middle" fill="#06280E" font-family="Arial,sans-serif" font-size="13" font-weight="900">$</text><text x="53" y="17" text-anchor="middle" fill="#06280E" font-family="Arial,sans-serif" font-size="10.5" font-weight="800">Cash App</text></svg>
      </button>
    `);
  }
  if (wallets.venmo !== false) {
    buttons.push(`
      <button type="button" class="up-method-btn" data-method="venmo" aria-pressed="false" aria-label="Venmo">
        <svg viewBox="0 0 72 24" aria-hidden="true"><rect width="72" height="24" rx="5" fill="#008CFF"/><text x="36" y="16" text-anchor="middle" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="11.5" font-weight="800" font-style="italic">venmo</text></svg>
      </button>
    `);
  }
  if (wallets.paypal !== false) {
    buttons.push(`
      <button type="button" class="up-method-btn" data-method="paypal" aria-pressed="false" aria-label="PayPal">
        <svg viewBox="0 0 76 24" aria-hidden="true"><rect width="76" height="24" rx="5" fill="#FFC439"/><text x="38" y="15.5" text-anchor="middle" fill="#003087" font-family="Arial,sans-serif" font-size="11" font-weight="800" font-style="italic">PayPal</text></svg>
      </button>
    `);
  }
  return buttons.join('');
}

export async function mountFaithUniversalPayments({
  root,
  booking = {},
  settings = {},
  testMode = false,
  onPreviewOpen = null
} = {}) {
  if (!root) return null;
  const base = await loadBaseConfig();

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
  const validation = validatePaymentsConfig(resolvedConfig, { testMode, depositAmount: depositDollars });

  const modeBadge = validation.checkoutMode === 'test_preview'
    ? '<span class="up-mode-pill is-test">Test Mode Preview</span>'
    : (validation.checkoutMode === 'setup_required'
      ? '<span class="up-mode-pill is-warn">Stripe Onboarding Pending</span>'
      : '<span class="up-mode-pill is-live">Universal Checkout Live</span>');

  root.innerHTML = `
    <div class="up-faith-shell" data-up-mode="${esc(validation.checkoutMode)}">
      <div class="up-panel-head">
        <div>
          <h3 class="up-faith-title">Oilgate Universal Deposit Checkout</h3>
          <p class="up-faith-sub">Choose your preferred payment method — Card, Apple Pay, Google Pay, Cash App Pay, Venmo, or PayPal.</p>
        </div>
        ${modeBadge}
      </div>

      <div class="up-method-grid" role="group" aria-label="Universal payment methods">
        ${methodButtonsMarkup(resolvedConfig.wallets)}
      </div>
      <p class="up-method-hint" data-up-hint role="status">${esc(METHOD_META.card.hint)}</p>

      <div class="up-express-wrap" data-up-express-wrap hidden>
        <div data-up-express-slot></div>
      </div>

      <div class="up-payment-element" data-up-payment-element hidden></div>

      <div class="up-paypal-slot" data-up-paypal-slot hidden>
        <div id="up-faith-paypal-btn"></div>
      </div>

      <div class="up-action-area" data-up-action-area></div>
      <p class="up-form-msg" data-up-msg role="status" aria-live="polite"></p>

      <ul class="up-policy-bullets">
        <li><b>${esc(formatCurrency(quote.depositCents))}</b> deposit goes directly toward your service total.</li>
        <li>Deposits are automatically verified through Stripe / online checkout — no manual payment screenshots required.</li>
        <li>Refundable with 24+ hours notice per Faith’s studio policy.</li>
      </ul>
    </div>
  `;

  const state = {
    selectedMethod: 'card',
    stripeInstance: null,
    elements: null
  };

  const hintEl = root.querySelector('[data-up-hint]');
  const msgEl = root.querySelector('[data-up-msg]');
  const actionArea = root.querySelector('[data-up-action-area]');
  const expressWrap = root.querySelector('[data-up-express-wrap]');
  const expressSlot = root.querySelector('[data-up-express-slot]');
  const paymentElMount = root.querySelector('[data-up-payment-element]');
  const paypalSlot = root.querySelector('[data-up-paypal-slot]');

  function selectMethod(method) {
    state.selectedMethod = method;
    root.querySelectorAll('.up-method-btn').forEach(btn => {
      const active = btn.dataset.method === method;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
    if (hintEl) {
      hintEl.textContent = METHOD_META[method]?.hint || METHOD_META.card.hint;
    }
    if (validation.readyForElements) {
      const isExpress = method === 'apple-pay' || method === 'google-pay';
      const isPayPalFamily = method === 'paypal' || method === 'venmo';
      expressWrap.classList.toggle('is-highlighted', isExpress);
      paypalSlot.classList.toggle('is-highlighted', isPayPalFamily);
      paymentElMount.classList.toggle('is-highlighted', method === 'card' || method === 'cashapp');
    }
  }

  root.querySelectorAll('.up-method-btn').forEach(btn => {
    btn.addEventListener('click', () => selectMethod(btn.dataset.method || 'card'));
  });

  if (validation.checkoutMode === 'test_preview') {
    actionArea.innerHTML = `
      <div class="up-preview-box">
        <p class="up-preview-title">Interactive Checkout Preview (Test Mode)</p>
        <p class="up-preview-copy">Selected deposit: <b>${esc(formatCurrency(quote.depositCents))}</b> for ${esc(quote.serviceName)}. No real payment is taken in Test Mode.</p>
        <button type="button" id="stripe-preview-open" class="btn btn-primary">Preview Universal Deposit Checkout (${esc(formatCurrency(quote.depositCents))})</button>
      </div>
    `;
    const btn = actionArea.querySelector('#stripe-preview-open');
    if (btn) {
      btn.onclick = () => {
        if (typeof onPreviewOpen === 'function') onPreviewOpen(quote, state.selectedMethod);
      };
    }
    return { state, validation, quote };
  }

  if (validation.checkoutMode === 'stripe_payment_link' && isValidStripePaymentLink(validation.paymentLinkUrl)) {
    const u = new URL(validation.paymentLinkUrl);
    if (booking.id) u.searchParams.set('client_reference_id', booking.id);
    if (booking.email) u.searchParams.set('prefilled_email', booking.email);
    actionArea.innerHTML = `
      <a class="btn btn-primary up-submit-btn" href="${esc(u.href)}" target="_blank" rel="noopener">
        Pay ${esc(formatCurrency(quote.depositCents))} Deposit with Stripe Checkout ↗
      </a>
      <p class="up-summary-note">Supports Card, Apple Pay, Google Pay &amp; Cash App Pay on Stripe’s secure checkout. Your slot stays reserved while Faith confirms.</p>
    `;
    return { state, validation, quote };
  }

  if (validation.checkoutMode === 'stripe_elements') {
    actionArea.innerHTML = `<button type="button" class="btn btn-primary up-submit-btn" data-up-pay-submit>Pay ${esc(formatCurrency(quote.depositCents))} Deposit Now</button>`;
    const payBtn = actionArea.querySelector('[data-up-pay-submit]');
    try {
      msgEl.textContent = 'Connecting secure Stripe checkout…';
      const payload = buildDepositPaymentIntentPayload({ booking });
      const piRes = await fetch(resolvedConfig.paymentIntentEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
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

      expressWrap.hidden = false;
      paymentElMount.hidden = false;

      const expressEl = state.elements.create('expressCheckout', buildExpressCheckoutOptions({ wallets: resolvedConfig.wallets }));
      expressEl.mount(expressSlot);
      expressEl.on('confirm', async () => {
        const { error } = await state.stripeInstance.confirmPayment({
          elements: state.elements,
          confirmParams: { return_url: resolvedConfig.returnUrl || window.location.href.split('#')[0] + '#book' }
        });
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
      paymentElement.mount(paymentElMount);
      msgEl.textContent = '';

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
        } finally {
          payBtn.disabled = false;
        }
      };
    } catch (err) {
      msgEl.className = 'up-form-msg is-error';
      msgEl.textContent = err?.message || 'Stripe checkout could not load right now.';
    }

    if (validation.readyForPayPal) {
      try {
        const paypal = await loadExternalScript(
          `https://www.paypal.com/sdk/js?client-id=${encodeURIComponent(resolvedConfig.paypalVenmo.clientId)}&currency=USD&enable-funding=venmo`,
          'paypal'
        );
        if (paypal?.Buttons) {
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

  // Setup required mode (live site before Faith connects Stripe in Settings)
  actionArea.innerHTML = `
    <div class="up-preview-box">
      <p class="up-preview-title">Online Stripe Checkout — Onboarding Pending</p>
      <p class="up-preview-copy">Your appointment request is saved as <b>Pending confirmation &amp; deposit</b>. Online card, Apple Pay, Google Pay, and Cash App Pay checkout activates as soon as Faith finishes Stripe onboarding in Studio Settings.</p>
      <a href="#admin?tab=settings" class="btn btn-dark btn-sm">Studio Owner? Connect Stripe in Settings →</a>
    </div>
  `;
  return { state, validation, quote };
}
