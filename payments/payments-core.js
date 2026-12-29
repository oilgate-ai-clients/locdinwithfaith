/**
 * Oilgate Universal Online Payments — Faith Studio Core Logic
 *
 * Pure, dependency-free validation, quote building, and Stripe configuration
 * helpers ported from Oilgate Vacation Rentals Universal Payments.
 */

export const SUPPORTED_WALLET_KEYS = Object.freeze([
  'cards',
  'applePay',
  'googlePay',
  'cashAppPay',
  'paypal',
  'venmo'
]);

export function formatCurrency(cents) {
  const value = Math.max(0, Number(cents) || 0) / 100;
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: value % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2
  }).format(value);
}

export function isValidStripePublishableKey(key) {
  const value = String(key || '').trim();
  return /^pk_(test|live)_[A-Za-z0-9]{10,}$/.test(value);
}

export function isValidStripePaymentLink(raw) {
  try {
    const u = new URL(String(raw || '').trim());
    return u.protocol === 'https:' && u.hostname === 'buy.stripe.com' && !u.username && !u.password;
  } catch {
    return false;
  }
}

export function isValidHttpsEndpoint(raw) {
  try {
    const u = new URL(String(raw || '').trim());
    return u.protocol === 'https:' && !u.username && !u.password;
  } catch {
    return false;
  }
}

export function parseDepositAmount(raw, fallback = 20) {
  if (raw === null || raw === undefined || (typeof raw === 'string' && raw.trim() === '')) {
    return fallback;
  }
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? Math.max(0, parsed) : fallback;
}

export function isValidCheckoutRedirectUrl(raw) {
  try {
    const u = new URL(String(raw || '').trim());
    return u.protocol === 'https:' && !u.username && !u.password;
  } catch {
    return false;
  }
}

export function calculateDepositQuote(booking = {}) {
  const depositDollars = parseDepositAmount(booking.depositAmount, 20);
  const depositCents = Math.round(depositDollars * 100);
  const estimatedTotalDollars = booking.estimatedTotal !== null && booking.estimatedTotal !== undefined && Number.isFinite(Number(booking.estimatedTotal))
    ? Math.max(depositDollars, Number(booking.estimatedTotal))
    : null;
  const estimatedTotalCents = estimatedTotalDollars !== null ? Math.round(estimatedTotalDollars * 100) : null;
  const remainingCents = estimatedTotalCents !== null ? Math.max(0, estimatedTotalCents - depositCents) : null;

  return {
    ok: true,
    serviceName: String(booking.service || 'Appointment').trim() || 'Appointment',
    timeLabel: String(booking.timeLabel || '').trim(),
    depositCents,
    estimatedTotalCents,
    remainingCents,
    currency: 'usd'
  };
}

export function buildBookingCheckoutPayload({ booking = {}, bookingAccessToken = null } = {}) {
  const payload = {
    bookingId: String(booking.id || '').trim(),
    paymentChoice: 'deposit'
  };
  const token = String(bookingAccessToken ?? booking.accessToken ?? '').trim();
  if (token) payload.bookingAccessToken = token;
  return payload;
}

export function validatePaymentsConfig(config = {}) {
  const supabaseUrl = String(config.supabaseUrl || '').trim();
  const hasServerCheckout = isValidHttpsEndpoint(supabaseUrl);

  return {
    checkoutMode: hasServerCheckout ? 'server_checkout' : 'pending_setup',
    checkoutEndpoint: hasServerCheckout
      ? `${supabaseUrl.replace(/\/+$/, '')}/functions/v1/create-booking-checkout`
      : '',
    showPaymentMarks: false
  };
}

export function buildStripeAppearance() {
  return {
    theme: 'night',
    variables: {
      colorPrimary: '#FF6BB5',
      colorBackground: '#130E12',
      colorText: '#FFF5F9',
      colorTextSecondary: '#DFD2DA',
      colorDanger: '#FF8F8F',
      fontFamily: '"DM Sans", system-ui, -apple-system, sans-serif',
      borderRadius: '10px',
      spacingUnit: '4px'
    },
    rules: {
      '.Input': {
        border: '1px solid rgba(255, 227, 238, 0.24)',
        backgroundColor: '#1D151B',
        boxShadow: 'none'
      },
      '.Input:focus': {
        borderColor: '#FF6BB5',
        boxShadow: '0 0 0 2px rgba(255, 107, 181, 0.28)'
      }
    }
  };
}

export function buildPaymentElementOptions({ clientName = '', clientEmail = '', clientPhone = '' } = {}) {
  return {
    layout: {
      type: 'tabs',
      defaultCollapsed: false
    },
    defaultValues: {
      billingDetails: {
        name: clientName || undefined,
        email: clientEmail || undefined,
        phone: clientPhone || undefined
      }
    },
    wallets: {
      applePay: 'never',
      googlePay: 'never'
    }
  };
}

export function buildExpressCheckoutOptions({ wallets = {} } = {}) {
  return {
    buttonType: {
      applePay: 'book',
      googlePay: 'book'
    },
    buttonTheme: {
      applePay: 'black',
      googlePay: 'black'
    },
    paymentMethods: {
      applePay: wallets.applePay === false ? 'never' : 'auto',
      googlePay: wallets.googlePay === false ? 'never' : 'auto',
      link: 'never'
    }
  };
}
