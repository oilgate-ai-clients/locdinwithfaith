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
    SERVICE: "Starter Locs · Retwists · Styling",
    WEB: "locdinwithfaith.oilgateai.com",
    EMAIL: "owner to confirm",
    PHONE: "owner to confirm",
    LOCATION: "Central Phoenix, AZ",
    AZ: "AZ",
    PORTRAIT_ALT: "Loc'd In with Faith featured look"
  };
  const DESIGNS = [
    { id: "editorial", title: "Editorial", orient: "land", qr: true, note: "Verified Central Phoenix label only — no street address." },
    { id: "split", title: "Split Portrait", orient: "land", qr: true, note: "Portrait + clean service card." },
    { id: "monogram", title: "Monogram", orient: "land", qr: false, note: "Minimal monogram layout." },
    { id: "band", title: "Top Band", orient: "land", qr: true, note: "Bold header band layout." },
    { id: "frame", title: "Framed", orient: "land", qr: true, note: "Classic framed card." },
    { id: "vertical", title: "Vertical", orient: "port", qr: true, note: "Portrait card layout." }
  ];
  function jsonResp(obj) { return new Response(JSON.stringify(obj), { status: 200, headers: { 'Content-Type': 'application/json' } }); }
  window.MT_AUTH = {
    configured: () => true,
    hasSession: () => true,
    startSignIn: () => ({ ok: true }),
    handleRedirect: async () => ({ ok: true }),
    signOut: async () => {},
    getToken: async () => 'local-preview',
    getProfile: () => ({ name: "Faith", email: "locdinwithfaith.oilgateai.com" }),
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
      return jsonResp({ ok: true, name: "Faith", email: "locdinwithfaith.oilgateai.com", allowed: true });
    }
  };
})();
