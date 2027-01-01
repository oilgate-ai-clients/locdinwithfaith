(function () {
  'use strict';
  const STORE = 'faith-decisions-hub-v6';
  const COPY = {
    WORDMARK: "Loc'd In with Faith",
    NAME: "Faith Cordero",
    NAME_A: "Loc'd In",
    NAME_B: "with Faith",
    ROLE: "Loctician & Loc Care Studio",
    TAGLINE: "Healthy locs, clean parting, timeless style",
    SERVICE: "Starter Locs \u00b7 Retwists \u00b7 Styling",
    WEB: "locdinwithfaith.oilgateai.com",
    EMAIL: "@locd.inwithfaith",
    PHONE: "(480) 806-7675",
    LOCATION: "Central Phoenix, AZ",
    AZ: "AZ",
    PORTRAIT_ALT: "Loc'd In with Faith featured look",
    LOGO_DARK_URL: "/assets/brand/logo-faith-dark.png",
    LOGO_LIGHT_URL: "/assets/brand/logo-faith-light.png",
    FLOW_FRONT_URL: "/assets/cards/faith-flow-front-01.webp",
    FLOW_BACK_URL: "/assets/cards/faith-flow-back-01.webp"
  };
  const DESIGNS = [
    { id: "f01", title: "Flow Concept", palette: "Warm Alabaster, Terracotta & Obsidian", orient: "landscape", qr: false, boards: 0, note: "Full-bleed edge-to-edge Google Flow surface with verified Loc'd In with Faith details." },
    { id: "d01", title: "Editorial Classic", palette: "Warm Ivory & Obsidian", orient: "landscape", qr: false, boards: 0, note: "Verified Central Phoenix location label." },
    { id: "d02", title: "Split Portrait", palette: "Taupe, Ivory & Charcoal", orient: "landscape", qr: true, boards: 1, note: "Portrait paired with clean service details." },
    { id: "d03", title: "Name First Editorial", palette: "Ivory & Black", orient: "landscape", qr: true, boards: 2, note: "Bold typographic front with QR back." },
    { id: "d04", title: "Terracotta Half Panel", palette: "Terracotta & Cream", orient: "landscape", qr: true, boards: 2, note: "Warm studio split panel layout." },
    { id: "d05", title: "Minimal Monogram", palette: "Deep Charcoal & Sand", orient: "landscape", qr: false, boards: 1, note: "Minimal clean monogram card." },
    { id: "d06", title: "Framed Studio", palette: "Linen & Espresso", orient: "landscape", qr: true, boards: 1, note: "Classic framed layout with booking QR." }
  ];
  const SUPABASE_URL = String(
    (window.FAITH_BACKEND && window.FAITH_BACKEND.url) || 'https://ibialnlmhcdinleajkud.supabase.co'
  ).replace(/\/+$/, '');
  const SUPABASE_KEY = String(
    (window.FAITH_BACKEND && window.FAITH_BACKEND.key) || 'sb_publishable_Uu6KTW2t7ptj-xUihW2YnQ_PpdlOSzF'
  );
  const AUTH_STORAGE_KEYS = [
    'faith-studio-auth',
    'sb-ibialnlmhcdinleajkud-auth-token'
  ];
  const AUTH_CLOSURE_CHANNEL_NAME = 'faith-auth-closure';
  const AUTH_SIGNOUT_TOMBSTONE_KEY = 'faith-auth-signout-at';
  const LOGOUT_TIMEOUT_MS = 4000;

  let verifiedCache = null;
  let authEpoch = 0;

  function broadcastClosure() {
    try {
      if (typeof BroadcastChannel === 'function') {
        const ch = new BroadcastChannel(AUTH_CLOSURE_CHANNEL_NAME);
        ch.postMessage({ type: 'sign-out', at: Date.now() });
        ch.close();
      }
    } catch {
      // ignore channel errors
    }
    try {
      localStorage.setItem(AUTH_SIGNOUT_TOMBSTONE_KEY, String(Date.now()));
    } catch {
      // ignore storage errors
    }
  }

  function readStoredSession() {
    for (const storageKey of AUTH_STORAGE_KEYS) {
      let raw = null;
      try {
        raw = localStorage.getItem(storageKey);
      } catch {
        continue;
      }
      if (!raw) continue;
      let parsed = null;
      try {
        parsed = JSON.parse(raw);
      } catch {
        continue;
      }
      const sess = (parsed && (parsed.currentSession || parsed.session || parsed)) || null;
      const accessToken = sess && typeof sess.access_token === 'string' ? sess.access_token.trim() : '';
      if (!accessToken) continue;
      if (typeof sess.expires_at === 'number' && sess.expires_at * 1000 <= Date.now()) {
        continue;
      }
      return {
        storageKey,
        accessToken,
        user: sess.user && typeof sess.user === 'object' ? sess.user : null
      };
    }
    return null;
  }

  function buildProfile(user) {
    const meta = user && typeof user.user_metadata === 'object' && user.user_metadata ? user.user_metadata : {};
    const name = String(meta.full_name || meta.name || 'Studio Admin').trim() || 'Studio Admin';
    const email = user && typeof user.email === 'string' ? user.email.trim() : '';
    return { name, email };
  }

  async function verifyStudioAdmin() {
    const epoch = authEpoch;
    const sess = readStoredSession();
    if (!sess) {
      verifiedCache = null;
      return { state: 'signed-out', profile: null };
    }
    if (verifiedCache && verifiedCache.accessToken === sess.accessToken && verifiedCache.epoch === epoch) {
      return verifiedCache.result;
    }
    try {
      const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/is_studio_admin`, {
        method: 'POST',
        headers: {
          apikey: SUPABASE_KEY,
          Authorization: `Bearer ${sess.accessToken}`,
          'Content-Type': 'application/json',
          Accept: 'application/json'
        },
        body: '{}'
      });
      if (epoch !== authEpoch) {
        verifiedCache = null;
        return { state: 'signed-out', profile: null };
      }
      if (res.status === 401) {
        verifiedCache = null;
        return { state: 'signed-out', profile: null };
      }
      if (res.status === 403) {
        verifiedCache = null;
        return { state: 'denied', profile: null };
      }
      if (!res.ok) {
        verifiedCache = null;
        return { state: 'error', profile: null, reason: 'access_check_http_' + res.status };
      }
      const allowed = (await res.json()) === true;
      if (epoch !== authEpoch) {
        verifiedCache = null;
        return { state: 'signed-out', profile: null };
      }
      if (!allowed) {
        verifiedCache = null;
        return { state: 'denied', profile: null };
      }
      const result = { state: 'open', profile: buildProfile(sess.user) };
      verifiedCache = { accessToken: sess.accessToken, epoch, result };
      return result;
    } catch {
      if (epoch !== authEpoch) {
        verifiedCache = null;
        return { state: 'signed-out', profile: null };
      }
      verifiedCache = null;
      return { state: 'error', profile: null, reason: 'access_check_network_error' };
    }
  }

  function jsonResp(obj, status = 200) {
    return new Response(JSON.stringify(obj), {
      status,
      headers: { 'Content-Type': 'application/json' }
    });
  }

  window.MT_AUTH = {
    configured: () => Boolean(SUPABASE_URL && SUPABASE_KEY),
    hasSession: () => Boolean(readStoredSession()),
    token: () => {
      const sess = readStoredSession();
      return sess ? sess.accessToken : null;
    },
    invalidate: () => {
      authEpoch += 1;
      verifiedCache = null;
    },
    consumeCallback: () => null,
    checkAccess: async () => verifyStudioAdmin(),
    startSignIn: () => ({ ok: false, error: 'admin_sign_in_required', url: '/admin/' }),
    handleRedirect: async () => ({ ok: false, error: 'admin_sign_in_required' }),
    signOut: async () => {
      authEpoch += 1;
      const sess = readStoredSession();
      verifiedCache = null;
      for (const storageKey of AUTH_STORAGE_KEYS) {
        try {
          localStorage.removeItem(storageKey);
        } catch {
          // ignore storage errors
        }
      }
      broadcastClosure();
      if (sess && sess.accessToken) {
        const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
        const timer = ctrl ? setTimeout(() => ctrl.abort(), LOGOUT_TIMEOUT_MS) : null;
        try {
          await fetch(`${SUPABASE_URL}/auth/v1/logout`, {
            method: 'POST',
            headers: {
              apikey: SUPABASE_KEY,
              Authorization: `Bearer ${sess.accessToken}`
            },
            signal: ctrl ? ctrl.signal : undefined
          });
        } catch {
          // ignore network errors or timeout on sign-out
        } finally {
          if (timer) clearTimeout(timer);
        }
      }
    },
    getToken: async () => {
      const sess = readStoredSession();
      return sess ? sess.accessToken : null;
    },
    getProfile: () => {
      const sess = readStoredSession();
      if (!sess || !verifiedCache || verifiedCache.accessToken !== sess.accessToken) {
        return null;
      }
      return verifiedCache.result.state === 'open' ? verifiedCache.result.profile : null;
    },
    api: async (path, opts) => {
      const access = await verifyStudioAdmin();
      if (access.state !== 'open') {
        if (access.state === 'signed-out') {
          return jsonResp({ ok: false, allowed: false, error: 'signed_out' }, 401);
        }
        if (access.state === 'denied') {
          return jsonResp({ ok: false, allowed: false, error: 'access_denied' }, 403);
        }
        return jsonResp({ ok: false, allowed: false, error: access.reason || 'access_check_failed' }, 503);
      }
      const method = String(opts?.method || 'GET').toUpperCase();
      if (path === '/content/copy.json') return jsonResp(COPY);
      if (path === '/content/designs.json') return jsonResp(DESIGNS);
      if (path === '/content/portrait.jpg') return fetch('/assets/hero-locs.webp');
      if (path === '/content/qr-provisional.svg') {
        const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="#fff"/><rect x="10" y="10" width="26" height="26" fill="#000"/><rect x="64" y="10" width="26" height="26" fill="#000"/><rect x="10" y="64" width="26" height="26" fill="#000"/><rect x="46" y="46" width="16" height="16" fill="#000"/></svg>';
        return new Response(svg, { status: 200, headers: { 'Content-Type': 'image/svg+xml' } });
      }
      if (path === '/decisions') {
        if (method === 'PUT' && opts && opts.body) {
          localStorage.setItem(STORE, opts.body);
          return jsonResp({ ok: true, updated_at: new Date().toISOString() });
        }
        try { return jsonResp(JSON.parse(localStorage.getItem(STORE) || '{}')); } catch { return jsonResp({}); }
      }
      return jsonResp({ ok: false, allowed: false, error: 'access_denied' }, 403);
    }
  };
})();
