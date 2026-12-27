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
  function isLocalhost() {
    try {
      const host = String(window?.location?.hostname || '').toLowerCase();
      return host === 'localhost' || host === '127.0.0.1' || host === '::1';
    } catch {
      return false;
    }
  }
  function jsonResp(obj, status = 200) {
    return new Response(JSON.stringify(obj), {
      status,
      headers: { 'Content-Type': 'application/json' }
    });
  }
  window.MT_AUTH = {
    configured: () => false,
    hasSession: () => false,
    token: () => null,
    consumeCallback: () => null,
    checkAccess: async () => ({ state: 'denied', profile: null }),
    startSignIn: () => ({ ok: false, error: 'legacy_decisions_disabled' }),
    handleRedirect: async () => ({ ok: false, error: 'legacy_decisions_disabled' }),
    signOut: async () => {},
    getToken: async () => null,
    getProfile: () => null,
    api: async (path, opts) => {
      const method = String(opts?.method || 'GET').toUpperCase();
      const isWrite = method !== 'GET' && method !== 'HEAD';
      if (isWrite && !isLocalhost()) {
        return jsonResp(
          { ok: false, error: 'Legacy decisions writes are disabled outside localhost. Use /admin/decisions.' },
          403
        );
      }
      if (path === '/content/copy.json') return jsonResp(COPY);
      if (path === '/content/designs.json') return jsonResp(DESIGNS);
      if (path === '/content/portrait.jpg') return fetch('/assets/hero-locs.webp');
      if (path === '/content/qr-provisional.svg') {
        const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="#fff"/><rect x="10" y="10" width="26" height="26" fill="#000"/><rect x="64" y="10" width="26" height="26" fill="#000"/><rect x="10" y="64" width="26" height="26" fill="#000"/><rect x="46" y="46" width="16" height="16" fill="#000"/></svg>';
        return new Response(svg, { status: 200, headers: { 'Content-Type': 'image/svg+xml' } });
      }
      if (path === '/decisions') {
        if (!isLocalhost()) {
          return jsonResp({ ok: false, error: 'access_denied' }, 403);
        }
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
