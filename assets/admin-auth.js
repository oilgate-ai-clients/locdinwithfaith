// Studio Admin sign-in & session verification helpers.
// Ensures all three admin sign-in flows (magic link, email/password, Oilgate ID)
// establish a real Supabase session verified via public.is_studio_admin(),
// and remain compatible regardless of site vs. database deploy order.

function classifyExchangeHttpError(status, data) {
  const code = typeof data?.code === 'string' ? data.code : '';
  const appError = typeof data?.error === 'string' ? data.error.trim() : '';
  const gatewayDetail = String(data?.message || data?.msg || appError || '').trim();

  if (status === 401) {
    const isExpiredOgId =
      code === 'ogid_session_expired' ||
      (appError.length > 0 && /oilgate id|og-id/i.test(appError));
    if (isExpiredOgId) {
      return {
        ok: false,
        invalidToken: true,
        reason: 'expired_signin',
        error: 'Your Oilgate ID sign-in expired. Please sign in again.'
      };
    }
    return {
      ok: false,
      gatewayRefused: true,
      reason: 'gateway_refusal',
      status,
      error: gatewayDetail
        ? `Studio sign-in gateway refused the request (HTTP ${status}: ${gatewayDetail}).`
        : `Studio sign-in gateway refused the request (HTTP ${status}).`
    };
  }

  if (status === 403) {
    if (code === 'email_not_confirmed' || (appError.length > 0 && /confirm/i.test(appError))) {
      return {
        ok: false,
        unauthorized: true,
        emailUnconfirmed: true,
        reason: 'email_not_confirmed',
        error: appError || 'Confirm your Oilgate ID email address before signing in to Studio Admin.'
      };
    }
    if (code === 'not_authorized' || (appError.length > 0 && /not authorized/i.test(appError))) {
      return {
        ok: false,
        unauthorized: true,
        reason: 'not_authorized',
        error: "That email isn't authorized for Studio Admin."
      };
    }
    return {
      ok: false,
      gatewayRefused: true,
      reason: 'gateway_refusal',
      status,
      error: gatewayDetail
        ? `Studio sign-in gateway refused the request (HTTP ${status}: ${gatewayDetail}).`
        : `Studio sign-in gateway refused the request (HTTP ${status}).`
    };
  }

  return {
    ok: false,
    unavailable: true,
    reason: 'unavailable',
    status,
    error: appError || gatewayDetail || 'Could not establish a studio session.'
  };
}

export async function exchangeOgIdForStudioSession({
  sb,
  ogIdAccessToken,
  supabaseUrl,
  supabaseAnonKey,
  fetchImpl = globalThis.fetch,
}) {
  const token = String(ogIdAccessToken || '').trim();
  if (!sb || !token) {
    return {
      ok: false,
      invalidToken: true,
      reason: 'expired_signin',
      error: 'Your Oilgate ID sign-in expired or is missing. Please sign in again.'
    };
  }

  let status = 0;
  let data = null;

  if (supabaseUrl && supabaseAnonKey && typeof fetchImpl === 'function') {
    try {
      const headers = {
        apikey: supabaseAnonKey,
        'Content-Type': 'application/json'
      };
      if (!String(supabaseAnonKey).startsWith('sb_publishable_')) {
        headers.Authorization = `Bearer ${supabaseAnonKey}`;
      }
      const res = await fetchImpl(`${String(supabaseUrl).replace(/\/+$/, '')}/functions/v1/ogid-admin-session`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ access_token: token })
      });
      status = res.status;
      data = await res.json().catch(() => null);
    } catch {
      return { ok: false, unavailable: true, reason: 'unavailable', error: 'Could not reach studio session exchange.' };
    }
  } else if (sb.functions && typeof sb.functions.invoke === 'function') {
    try {
      const invoked = await sb.functions.invoke('ogid-admin-session', {
        body: { access_token: token }
      });
      if (invoked.error) {
        status = invoked.error?.context?.status || invoked.error?.status || 503;
        if (typeof invoked.error?.context?.json === 'function') {
          data = await invoked.error.context.json().catch(() => null);
        } else if (invoked.data && typeof invoked.data === 'object') {
          data = invoked.data;
        }
      } else {
        status = 200;
        data = invoked.data;
      }
    } catch {
      return { ok: false, unavailable: true, reason: 'unavailable', error: 'Could not reach studio session exchange.' };
    }
  } else {
    return { ok: false, unavailable: true, reason: 'unavailable', error: 'Studio session exchange is unavailable.' };
  }

  if (status !== 200 || !data?.token_hash) {
    return classifyExchangeHttpError(status, data);
  }

  const verifyRes = await sb.auth.verifyOtp({
    token_hash: data.token_hash,
    type: data.type || 'magiclink'
  });
  if (verifyRes?.error) {
    return { ok: false, error: verifyRes.error.message || 'Could not verify studio session.' };
  }

  let nextSession = verifyRes?.data?.session || null;
  if (!nextSession && sb.auth && typeof sb.auth.getSession === 'function') {
    try {
      nextSession = (await sb.auth.getSession())?.data?.session || null;
    } catch {
      nextSession = null;
    }
  }
  if (!nextSession) {
    return { ok: false, error: 'Studio session was not established.' };
  }
  return { ok: true, session: nextSession };
}

export async function submitAdminMagicLink({ sb, email, redirectTo }) {
  const cleanEmail = String(email || '').trim();
  if (!cleanEmail) return { ok: false, error: 'Enter your email address.' };
  const { error } = await sb.auth.signInWithOtp({
    email: cleanEmail,
    options: {
      emailRedirectTo: redirectTo,
      shouldCreateUser: true
    }
  });
  if (error) return { ok: false, error };
  return {
    ok: true,
    message: `If ${cleanEmail} is authorized for Studio Admin, a sign-in link has been sent. Open the email on this device to continue.`
  };
}

export async function submitAdminPassword({ sb, email, password }) {
  const cleanEmail = String(email || '').trim();
  if (!cleanEmail || !password) return { ok: false, error: 'Enter your email and password.' };
  const { data, error } = await sb.auth.signInWithPassword({ email: cleanEmail, password });
  if (error) return { ok: false, error };
  return { ok: true, session: data?.session || null, message: 'Signed in!' };
}

export async function submitAdminOgIdPassword({
  email,
  password,
  signInOgIdPassword,
  exchangeOgId,
  clearOgIdSession,
  setSession,
  sb
}) {
  const cleanEmail = String(email || '').trim();
  if (!cleanEmail || !password) return { ok: false, error: 'Enter your OG-ID email and password.' };

  const res = await signInOgIdPassword(cleanEmail, password);
  if (res.error) return { ok: false, error: res.error };

  const ogToken = res.session?.access_token;
  if (ogToken && typeof exchangeOgId === 'function') {
    const exchanged = await exchangeOgId(ogToken);
    if (exchanged.ok && exchanged.session) {
      if (typeof setSession === 'function') setSession(exchanged.session);
      if (typeof clearOgIdSession === 'function') clearOgIdSession();
      return { ok: true, session: exchanged.session, via: 'supabase_session', message: 'Signed in with OG-ID!' };
    }
    if (exchanged.unauthorized) {
      if (typeof clearOgIdSession === 'function') clearOgIdSession();
      return {
        ok: false,
        unauthorized: true,
        emailUnconfirmed: Boolean(exchanged.emailUnconfirmed),
        reason: exchanged.reason || 'not_authorized',
        error: exchanged.error || "That email isn't authorized for Studio Admin."
      };
    }
    if (exchanged.gatewayRefused) {
      if (typeof clearOgIdSession === 'function') clearOgIdSession();
      return {
        ok: false,
        gatewayRefused: true,
        reason: 'gateway_refusal',
        status: exchanged.status,
        error: exchanged.error || 'Studio sign-in gateway refused the request.'
      };
    }
    if (exchanged.invalidToken) {
      if (typeof clearOgIdSession === 'function') clearOgIdSession();
      return {
        ok: false,
        invalidToken: true,
        reason: 'expired_signin',
        error: exchanged.error || 'Your Oilgate ID sign-in expired. Please sign in again.'
      };
    }
    // Transitional fallback if the Edge Function has not been deployed yet:
    // try establishing a studio session directly if credentials match.
    if (exchanged.unavailable && sb?.auth?.signInWithPassword) {
      try {
        const direct = await sb.auth.signInWithPassword({ email: cleanEmail, password });
        if (!direct.error && direct.data?.session) {
          if (typeof setSession === 'function') setSession(direct.data.session);
          if (typeof clearOgIdSession === 'function') clearOgIdSession();
          return { ok: true, session: direct.data.session, via: 'supabase_session', message: 'Signed in with OG-ID!' };
        }
      } catch { /* fall through to transitional session check */ }
    }
  }

  return { ok: true, session: null, ogIdSession: res.session || null, via: 'ogid_pending', message: 'Signed in with OG-ID!' };
}

export async function verifyAdminAccess({
  sb,
  session,
  ogIdSession,
  exchangeOgId,
  fetchOgIdUser,
  clearOgIdSession,
  setSession
}) {
  let activeSession = session || null;
  let exchangeUnavailable = false;

  if (!activeSession && ogIdSession?.access_token && sb && typeof exchangeOgId === 'function') {
    const exchanged = await exchangeOgId(ogIdSession.access_token);
    if (exchanged.ok && exchanged.session) {
      activeSession = exchanged.session;
      if (typeof setSession === 'function') setSession(activeSession);
      if (typeof clearOgIdSession === 'function') clearOgIdSession();
    } else if (exchanged.unauthorized) {
      if (exchanged.emailUnconfirmed && typeof clearOgIdSession === 'function') clearOgIdSession();
      return {
        allowed: false,
        session: null,
        via: 'ogid_denied',
        reason: exchanged.reason || 'not_authorized',
        error: exchanged.error || "That email isn't authorized for Studio Admin."
      };
    } else if (exchanged.gatewayRefused) {
      if (typeof clearOgIdSession === 'function') clearOgIdSession();
      return {
        allowed: false,
        session: null,
        via: 'ogid_gateway_refused',
        reason: 'gateway_refusal',
        status: exchanged.status,
        error: exchanged.error || 'Studio sign-in gateway refused the request.'
      };
    } else if (exchanged.invalidToken) {
      if (typeof clearOgIdSession === 'function') clearOgIdSession();
      return {
        allowed: false,
        session: null,
        via: 'ogid_invalid',
        reason: 'expired_signin',
        error: exchanged.error || 'Your Oilgate ID sign-in expired. Please sign in again.'
      };
    } else if (exchanged.unavailable) {
      exchangeUnavailable = true;
    }
  }

  if (activeSession && sb) {
    try {
      const { data, error } = await sb.rpc('is_studio_admin');
      return { allowed: !error && data === true, session: activeSession, via: 'supabase_session' };
    } catch {
      return { allowed: false, session: activeSession, via: 'supabase_session' };
    }
  }

  // Transitional fallback only when the Edge Function is not yet deployed and the DB migration
  // has not yet revoked anon access to admin_email_allowed. Fails closed once anon is revoked.
  if (exchangeUnavailable && ogIdSession?.access_token && sb && typeof fetchOgIdUser === 'function') {
    try {
      const verifiedUser = await fetchOgIdUser(ogIdSession.access_token);
      if (verifiedUser?.email) {
        const { data, error } = await sb.rpc('admin_email_allowed', { p_email: verifiedUser.email });
        return { allowed: !error && data === true, session: null, via: 'transitional_fallback' };
      }
      if (typeof clearOgIdSession === 'function') clearOgIdSession();
    } catch {
      return { allowed: false, session: null, via: 'transitional_fallback' };
    }
  }

  return { allowed: false, session: null, via: 'none' };
}
