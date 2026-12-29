/**
 * Oilgate Universal Online Payments — Loc'd In with Faith Adapter
 *
 * Routes legacy web booking checkout through the server-authoritative
 * `create-booking-checkout` Supabase Edge Function and hides live payment
 * badges whenever checkout is in request-only or pending_setup mode.
 */

import {
  calculateDepositQuote,
  buildBookingCheckoutPayload,
  validatePaymentsConfig,
  isValidCheckoutRedirectUrl
} from './payments-core.js?v=r28-20261228';

export async function mountFaithUniversalPayments({
  root,
  booking = {},
  settings = {},
  submitRequest,
  isCurrent,
  setStatus,
  bookingAccessToken = null,
  sessionAccessToken = null,
  supabaseUrl = '',
  supabaseAnonKey = '',
  fetchImpl = globalThis.fetch,
  redirect = url => window.location.assign(url)
} = {}) {
  if (!root) return null;

  const checkCurrent = typeof isCurrent === 'function' ? isCurrent : () => true;
  const updateStatus = typeof setStatus === 'function' ? setStatus : () => {};
  if (!checkCurrent()) return null;

  const backendCfg = (typeof window !== 'undefined' && window.FAITH_BACKEND) ? window.FAITH_BACKEND : {};
  const resolvedSupabaseUrl = String(supabaseUrl || backendCfg.url || '').trim();
  const resolvedAnonKey = String(supabaseAnonKey || backendCfg.key || '').trim();
  const resolvedAccessToken = String(bookingAccessToken ?? booking.accessToken ?? '').trim() || null;
  const resolvedSessionToken = String(sessionAccessToken || '').trim() || null;

  const quote = calculateDepositQuote(booking);
  const validation = validatePaymentsConfig({ supabaseUrl: resolvedSupabaseUrl });

  root.innerHTML = `
    <div class="up-faith-shell">
      <div class="up-marks" role="group" aria-label="Payment methods" hidden></div>
      <div data-up-action-area></div>
      <p class="up-form-msg" data-up-msg role="status"></p>
    </div>`;

  const marksEl = root.querySelector('.up-marks');
  const msgEl = root.querySelector('[data-up-msg]');
  const actionArea = root.querySelector('[data-up-action-area]');

  function hidePaymentMarks() {
    if (marksEl) marksEl.hidden = true;
  }

  function showPendingSetup() {
    hidePaymentMarks();
    updateStatus('No payment was taken. Faith will confirm your time after the deposit.');
    msgEl.className = 'up-form-msg';
    msgEl.textContent = '';
    actionArea.innerHTML = '<a class="btn btn-primary up-submit-btn" href="sms:+14808067675">Text Faith about my deposit</a>';
  }

  function showRetryableError(message) {
    hidePaymentMarks();
    msgEl.className = 'up-form-msg is-error';
    msgEl.textContent = (typeof message === 'string' && message.trim())
      ? message.trim()
      : 'Your request is saved. Please retry payment or contact Faith about your deposit.';
    actionArea.innerHTML = '<button type="button" class="btn btn-primary up-submit-btn" data-up-retry>Retry checkout</button>';
    const retryBtn = actionArea.querySelector('[data-up-retry]');
    if (retryBtn) {
      retryBtn.onclick = async () => {
        if (retryBtn.disabled || !checkCurrent()) return;
        retryBtn.disabled = true;
        await startServerCheckout();
      };
    }
  }

  async function save() {
    msgEl.className = 'up-form-msg';
    msgEl.textContent = '';
    actionArea.innerHTML = '<button type="button" class="btn btn-primary up-submit-btn" disabled>Sending request…</button>';
    try {
      await submitRequest();
      return true;
    } catch {
      if (!checkCurrent()) return false;
      msgEl.className = 'up-form-msg is-error';
      msgEl.textContent = 'We couldn’t save your request. Check your time and try again.';
      showSubmit();
      actionArea.querySelector('button')?.focus?.({ preventScroll: true });
      return false;
    }
  }

  async function startServerCheckout() {
    if (!checkCurrent()) return null;
    hidePaymentMarks();

    if (!validation.checkoutEndpoint || typeof fetchImpl !== 'function') {
      showPendingSetup();
      return { mode: 'pending_setup', validation, quote };
    }

    msgEl.className = 'up-form-msg';
    msgEl.textContent = 'Checking online checkout…';
    actionArea.innerHTML = '<button type="button" class="btn btn-primary up-submit-btn" disabled>Checking online checkout…</button>';

    const payload = buildBookingCheckoutPayload({
      booking,
      bookingAccessToken: resolvedAccessToken
    });
    const headers = { 'Content-Type': 'application/json' };
    if (resolvedAnonKey) headers.apikey = resolvedAnonKey;
    if (resolvedSessionToken) headers.Authorization = `Bearer ${resolvedSessionToken}`;

    try {
      const res = await fetchImpl(validation.checkoutEndpoint, {
        method: 'POST',
        headers,
        signal: AbortSignal.timeout(15000),
        body: JSON.stringify(payload)
      });

      let data = null;
      try {
        data = await res.json();
      } catch {
        data = null;
      }

      if (!checkCurrent()) return null;

      if (res.ok && data?.mode === 'stripe_redirect' && isValidCheckoutRedirectUrl(data.url)) {
        msgEl.className = 'up-form-msg';
        msgEl.textContent = 'Opening Stripe Checkout…';
        redirect(data.url);
        return {
          mode: 'stripe_redirect',
          url: data.url,
          sessionId: data.sessionId || null,
          validation,
          quote
        };
      }

      if (res.ok && data?.mode === 'pending_setup') {
        showPendingSetup();
        return {
          mode: 'pending_setup',
          reason: data.reason || null,
          message: data.message || '',
          validation,
          quote
        };
      }

      const errMsg = data?.message || data?.error || '';
      showRetryableError(errMsg);
      return { mode: 'error', message: errMsg, validation, quote };
    } catch {
      if (!checkCurrent()) return null;
      showRetryableError();
      return { mode: 'error', message: '', validation, quote };
    }
  }

  function showSubmit() {
    hidePaymentMarks();
    actionArea.innerHTML = '<button type="button" class="btn btn-primary up-submit-btn" data-up-request>Submit appointment request</button>';
    const submit = actionArea.querySelector('button');
    submit.onclick = async () => {
      if (submit.disabled || !checkCurrent()) return;
      submit.disabled = true;
      if (!await save() || !checkCurrent()) return;
      await startServerCheckout();
    };
  }

  if (!booking.savedToDb) {
    hidePaymentMarks();
    updateStatus('No payment is taken when you submit this request.');
    showSubmit();
    return { mode: 'request_only', validation, quote };
  }

  return await startServerCheckout();
}
