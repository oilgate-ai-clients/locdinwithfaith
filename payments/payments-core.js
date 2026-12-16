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

export function calculateDepositQuote(booking = {}) {
  const depositDollars = Math.max(0, Number(booking.depositAmount) || 20);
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

export function buildDepositPaymentIntentPayload({ booking = {}, clientName = '', clientEmail = '', clientPhone = '' } = {}) {
  const quote = calculateDepositQuote(booking);
  return {
    bookingId: String(booking.id || '').trim(),
    serviceName: quote.serviceName,
    appointmentTime: booking.timeIso || null,
    amountCents: quote.depositCents,
    currency: quote.currency,
    clientName: String(clientName || booking.name || '').trim(),
    clientEmail: String(clientEmail || booking.email || '').trim().toLowerCase(),
    clientPhone: String(clientPhone || booking.phone || '').trim()
  };
}

export function validatePaymentsConfig(config = {}, { testMode = false, depositAmount = 20 } = {}) {
  const pk = String(config.stripePublishableKey || '').trim();
  const endpoint = String(config.paymentIntentEndpoint || '').trim();
  const paymentLink = depositAmount >= 50
    ? String(config.stripePaymentLink50 || '').trim()
    : String(config.stripePaymentLink20 || '').trim();

  const hasElements = isValidStripePublishableKey(pk) && isValidHttpsEndpoint(endpoint);
  const hasPaymentLink = isValidStripePaymentLink(paymentLink);
  const paypalClientId = String(config.paypalVenmo?.clientId || '').trim();

  let checkoutMode = 'setup_required';
  if (testMode) {
    checkoutMode = 'test_preview';
  } else if (hasElements) {
    checkoutMode = 'stripe_elements';
  } else if (hasPaymentLink) {
    checkoutMode = 'stripe_payment_link';
  }

  return {
    checkoutMode,
    readyForElements: !testMode && hasElements,
    readyForPaymentLink: !testMode && hasPaymentLink,
    readyForPayPal: !testMode && Boolean(paypalClientId && config.paypalVenmo?.enabled),
    paymentLinkUrl: hasPaymentLink ? paymentLink : '',
    isLiveKey: pk.startsWith('pk_live_')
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
      applePay: 'auto',
      googlePay: 'auto'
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
      link: 'auto'
    }
  };
}
