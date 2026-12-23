(function () {
  'use strict';
  const STORE = 'faith-decisions-hub-v5';
  const COPY = {
    WORDMARK: "LOC'D IN WITH FAITH",
    NAME: "Faith",
    NAME_A: "Loc'd In",
    NAME_B: "with Faith",
    ROLE: "Loctician & Loc Care Studio",
    TAGLINE: "Healthy locs, clean parting, timeless style",
    SERVICE: "Starter Locs \u00b7 Retwists \u00b7 Styling",
    WEB: "locdinwithfaith.oilgateai.com",
    EMAIL: "owner to confirm",
    PHONE: "owner to confirm",
    LOCATION: "Central Phoenix, AZ",
    AZ: "AZ",
    PORTRAIT_ALT: "Loc'd In with Faith featured look"
  };
  const DESIGNS = [
    { id: "d01", title: "Editorial Classic", palette: "Warm Ivory & Obsidian", orient: "landscape", qr: false, boards: 0, note: "Verified Central Phoenix label only — no street address." },
    { id: "d02", title: "Split Portrait", palette: "Taupe, Ivory & Charcoal", orient: "landscape", qr: true, boards: 1, note: "Portrait paired with clean service details." },
    { id: "d03", title: "Name First Editorial", palette: "Ivory & Black", orient: "landscape", qr: true, boards: 2, note: "Bold typographic front with QR back." },
    { id: "d04", title: "Terracotta Half Panel", palette: "Terracotta & Cream", orient: "landscape", qr: true, boards: 2, note: "Warm studio split panel layout." },
    { id: "d05", title: "Minimal Monogram", palette: "Deep Charcoal & Sand", orient: "landscape", qr: false, boards: 1, note: "Minimal clean monogram card." },
    { id: "d06", title: "Framed Studio", palette: "Linen & Espresso", orient: "landscape", qr: true, boards: 1, note: "Classic framed layout with booking QR." }
  ];
  const PROFILE = { name: "Faith", email: "locdinwithfaith.oilgateai.com" };
  function jsonResp(obj) { return new Response(JSON.stringify(obj), { status: 200, headers: { 'Content-Type': 'application/json' } }); }
  window.MT_AUTH = {
    configured: () => true,
    hasSession: () => true,
    token: () => 'local-preview',
    consumeCallback: () => null,
    checkAccess: async () => ({ state: 'open', profile: PROFILE }),
    startSignIn: () => ({ ok: true }),
    handleRedirect: async () => ({ ok: true }),
    signOut: async () => {},
    getToken: async () => 'local-preview',
    getProfile: () => PROFILE,
    api: async (path, opts) => {
      if (path === '/content/copy.json') return jsonResp(COPY);
      if (path === '/content/designs.json') return jsonResp(DESIGNS);
      if (path === '/content/portrait.jpg') return fetch('/assets/hero-locs.webp');
      if (path === '/content/qr-provisional.svg') {
        const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="#fff"/><rect x="10" y="10" width="26" height="26" fill="#000"/><rect x="64" y="10" width="26" height="26" fill="#000"/><rect x="10" y="64" width="26" height="26" fill="#000"/><rect x="46" y="46" width="16" height="16" fill="#000"/></svg>';
        return new Response(svg, { status: 200, headers: { 'Content-Type': 'image/svg+xml' } });
      }
      if (path === '/decisions') {
        if (opts && opts.method === 'PUT' && opts.body) {
          localStorage.setItem(STORE, opts.body);
          return jsonResp({ ok: true, updated_at: new Date().toISOString() });
        }
        try { return jsonResp(JSON.parse(localStorage.getItem(STORE) || '{}')); } catch { return jsonResp({}); }
      }
      return jsonResp({ ok: true, name: PROFILE.name, email: PROFILE.email, allowed: true });
    }
  };
})();