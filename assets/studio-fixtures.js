// Loc'd In with Faith — Test Mode fixtures (client-side only).
// Realistic SAMPLE clients, pending bookings, payment-proof screenshots and before-hair photos.
// Nothing here is ever written to Supabase. Every image is watermarked SAMPLE.

const svgUrl = svg => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function watermark(color = 'rgba(0,0,0,0.08)') {
  return `<g transform="rotate(-28 195 420)" fill="${color}" font-family="Arial, Helvetica, sans-serif" font-weight="800" font-size="54" text-anchor="middle">
    <text x="195" y="300">SAMPLE</text><text x="195" y="470">SAMPLE</text><text x="195" y="640">SAMPLE</text></g>`;
}

function phoneChrome(fg = '#111') {
  return `<text x="28" y="34" font-family="Arial, Helvetica, sans-serif" font-size="15" font-weight="700" fill="${fg}">9:41</text>
    <rect x="322" y="22" width="26" height="12" rx="3" fill="none" stroke="${fg}" stroke-width="1.6"/><rect x="325" y="25" width="18" height="6" rx="1.5" fill="${fg}"/>`;
}

function fmtDate(d) {
  return d.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}

// Proof screenshots — styled after each app's "payment complete" screen, clearly marked SAMPLE.
export function proofScreenshot(kind, { amount = 20, to = '', from = '', when = new Date(), memo = 'Deposit 🎀' } = {}) {
  const amt = '$' + Number(amount).toFixed(2);
  const date = esc(fmtDate(when));
  if (kind === 'cashapp') {
    return svgUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="390" height="780" viewBox="0 0 390 780">
      <rect width="390" height="780" fill="#00D54B"/>${phoneChrome('#fff')}
      <circle cx="195" cy="170" r="44" fill="#fff"/><path d="M175 170l14 14 26-30" fill="none" stroke="#00D54B" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/>
      <text x="195" y="270" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="64" font-weight="800" fill="#fff">${esc(amt)}</text>
      <text x="195" y="312" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="19" fill="#eafff1">Payment sent to</text>
      <text x="195" y="342" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="22" font-weight="700" fill="#fff">${esc(to || '$YourCashTag')}</text>
      <rect x="28" y="390" width="334" height="250" rx="18" fill="#fff"/>
      <g font-family="Arial, Helvetica, sans-serif" font-size="16" fill="#555">
        <text x="48" y="430">From</text><text x="342" y="430" text-anchor="end" fill="#111" font-weight="700">${esc(from)}</text>
        <text x="48" y="474">For</text><text x="342" y="474" text-anchor="end" fill="#111">${esc(memo)}</text>
        <text x="48" y="518">Status</text><text x="342" y="518" text-anchor="end" fill="#00A63C" font-weight="700">Completed</text>
        <text x="48" y="562">Date</text><text x="342" y="562" text-anchor="end" fill="#111">${date}</text>
        <text x="48" y="606">Cash App ID</text><text x="342" y="606" text-anchor="end" fill="#111">#SAMPLE-4F2K</text>
      </g>
      <text x="195" y="720" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="26" font-weight="800" fill="#fff">Cash App</text>
      ${watermark('rgba(0,0,0,0.10)')}</svg>`);
  }
  if (kind === 'venmo') {
    return svgUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="390" height="780" viewBox="0 0 390 780">
      <rect width="390" height="780" fill="#fff"/><rect width="390" height="250" fill="#008CFF"/>${phoneChrome('#fff')}
      <text x="195" y="96" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="30" font-style="italic" font-weight="800" fill="#fff">venmo</text>
      <circle cx="195" cy="190" r="40" fill="#fff"/><text x="195" y="204" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="34" font-weight="800" fill="#008CFF">F</text>
      <text x="195" y="300" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="20" fill="#333">You paid ${esc(to || '@Your-Venmo')}</text>
      <text x="195" y="372" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="60" font-weight="800" fill="#111">${esc(amt)}</text>
      <text x="195" y="414" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="18" fill="#666">“${esc(memo)}”</text>
      <line x1="40" y1="452" x2="350" y2="452" stroke="#e6e6e6" stroke-width="2"/>
      <g font-family="Arial, Helvetica, sans-serif" font-size="16" fill="#666">
        <text x="40" y="494">From</text><text x="350" y="494" text-anchor="end" fill="#111" font-weight="700">${esc(from)}</text>
        <text x="40" y="536">Date</text><text x="350" y="536" text-anchor="end" fill="#111">${date}</text>
        <text x="40" y="578">Payment</text><text x="350" y="578" text-anchor="end" fill="#1a9e4b" font-weight="700">Complete</text>
        <text x="40" y="620">Transaction ID</text><text x="350" y="620" text-anchor="end" fill="#111">SAMPLE-38817</text>
      </g>
      ${watermark('rgba(0,140,255,0.10)')}</svg>`);
  }
  // Zelle
  return svgUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="390" height="780" viewBox="0 0 390 780">
    <rect width="390" height="780" fill="#F6F2FB"/><rect width="390" height="230" fill="#6D1ED4"/>${phoneChrome('#fff')}
    <text x="195" y="100" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="34" font-weight="800" fill="#fff">Zelle</text>
    <circle cx="195" cy="180" r="34" fill="#fff"/><path d="M180 180l10 10 20-22" fill="none" stroke="#6D1ED4" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>
    <text x="195" y="290" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="20" fill="#333">You sent</text>
    <text x="195" y="356" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="58" font-weight="800" fill="#2B0A57">${esc(amt)}</text>
    <text x="195" y="396" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="18" fill="#333">to FAITH CORDERO</text>
    <text x="195" y="424" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="16" fill="#666">${esc(to || '(480) 806-7675')}</text>
    <rect x="28" y="458" width="334" height="200" rx="16" fill="#fff"/>
    <g font-family="Arial, Helvetica, sans-serif" font-size="16" fill="#666">
      <text x="48" y="500">From</text><text x="342" y="500" text-anchor="end" fill="#111" font-weight="700">${esc(from)}</text>
      <text x="48" y="542">Memo</text><text x="342" y="542" text-anchor="end" fill="#111">${esc(memo)}</text>
      <text x="48" y="584">Sent</text><text x="342" y="584" text-anchor="end" fill="#111">${date}</text>
      <text x="48" y="626">Confirmation</text><text x="342" y="626" text-anchor="end" fill="#111">SAMPLE0X91</text>
    </g>
    ${watermark('rgba(109,30,212,0.10)')}</svg>`);
}

// Before-hair photos: illustrated stand-ins (never real client photos).
export function sampleHairPhoto(label = 'Crown · current locs', tone = 0) {
  const skins = ['#6B4226', '#8D5524', '#5A3825', '#7B4B2A'];
  const skin = skins[tone % skins.length];
  let locs = '';
  for (let i = 0; i < 15; i++) {
    const x = 95 + i * 14;
    const len = 210 + ((i * 37) % 70);
    locs += `<path d="M${x} 170 C ${x - 12} ${170 + len * 0.35}, ${x + 12} ${170 + len * 0.7}, ${x - 4} ${170 + len}" stroke="#1b1210" stroke-width="11" fill="none" stroke-linecap="round"/>`;
  }
  return svgUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="600" height="750" viewBox="0 0 600 750">
    <defs><linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f3e3ea"/><stop offset="1" stop-color="#d9c2cc"/></linearGradient></defs>
    <rect width="600" height="750" fill="url(#bg)"/>
    <g transform="translate(60 40)">
      <ellipse cx="240" cy="190" rx="150" ry="160" fill="#1b1210"/>
      <ellipse cx="240" cy="250" rx="110" ry="130" fill="${skin}"/>
      ${locs}
      <rect x="150" y="430" width="180" height="260" rx="60" fill="#2a1f24"/>
    </g>
    <rect x="0" y="660" width="600" height="90" fill="rgba(10,8,10,0.72)"/>
    <text x="300" y="702" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="26" font-weight="700" fill="#FFE3EE">${esc(label)}</text>
    <text x="300" y="734" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="17" fill="#FF9ECE">Sample before-photo · illustration</text>
    ${watermark('rgba(10,8,10,0.10)')}</svg>`);
}

// Seed data. Times are relative to "now" so the sample always looks current.
export function seedSampleBookings(handles = {}) {
  const now = Date.now();
  const day = 24 * 60 * 60 * 1000;
  const at = (days, hour, minute = 0) => {
    const d = new Date(now + days * day);
    const date = new Intl.DateTimeFormat('en-CA', { timeZone:'America/Phoenix',year:'numeric',month:'2-digit',day:'2-digit' }).format(d);
    return new Date(`${date}T${String(hour).padStart(2,'0')}:${String(minute).padStart(2,'0')}:00-07:00`).toISOString();
  };
  const ago = hours => new Date(now - hours * 60 * 60 * 1000).toISOString();
  return [
    {
      id: 'sample-0001', sample: true,
      client_name: 'Jasmine Carter', client_email: 'jasmine.sample@example.com', client_phone: '(480) 555-0142',
      service_name: 'Retwist + Style + Wash (+$15, +15 min)', appointment_time: at(2, 14), deposit_amount: 20,
      status: 'pending_deposit', source: 'site_request', notes: 'Shoulder-length locs, would love a barrel twist updo.',
      proof_path: 'sample:cashapp', proof_kind: 'cashapp', proof_to: handles.cashapp || '$YourCashTag', proof_uploaded_at: ago(3),
      hair_photo_paths: ['sample:hair:Crown · current locs:0'], hair_photo_received_at: ago(3), hair_photo_reminded_at: null,
      email_updates_opt_in: true, created_at: ago(4), confirmed_by: null, confirmed_at: null
    },
    {
      id: 'sample-0002', sample: true,
      client_name: 'Marcus Hill', client_email: 'marcus.sample@example.com', client_phone: '(602) 555-0177',
      service_name: 'Loc Reattachments · 6–10 Locs ($8/loc) + Wash (+$15)', appointment_time: at(3, 10), deposit_amount: 50,
      status: 'pending_deposit', source: 'site_request', notes: 'About 8 locs came loose at the nape.',
      proof_path: 'sample:zelle', proof_kind: 'zelle', proof_to: handles.zelle || '(480) 806-7675', proof_uploaded_at: ago(9),
      hair_photo_paths: [], hair_photo_received_at: null, hair_photo_reminded_at: null,
      email_updates_opt_in: true, created_at: ago(10), confirmed_by: null, confirmed_at: null
    },
    {
      id: 'sample-0003', sample: true,
      client_name: 'Aaliyah Brooks', client_email: 'aaliyah.sample@example.com', client_phone: '(623) 555-0108',
      service_name: 'All 3 (Best Value)', appointment_time: at(5, 18), deposit_amount: 20,
      status: 'pending_deposit', source: 'site_request', notes: '',
      proof_path: 'sample:venmo', proof_kind: 'venmo', proof_to: handles.venmo || '@Your-Venmo', proof_uploaded_at: ago(20),
      hair_photo_paths: ['sample:hair:Front · fresh grow-out:2'], hair_photo_received_at: ago(20), hair_photo_reminded_at: null,
      email_updates_opt_in: false, created_at: ago(22), confirmed_by: null, confirmed_at: null
    },
    {
      id: 'sample-0004', sample: true,
      client_name: 'Tasha Reed', client_email: 'tasha.sample@example.com', client_phone: '(480) 555-0199',
      service_name: 'Mobile Visit · Retwist + Style ($70) · Under 30 minutes away (+$20)', appointment_time: at(1, 11), deposit_amount: 20,
      status: 'confirmed', source: 'site_request', notes: 'Gate code shared after confirmation.',
      proof_path: 'sample:cashapp', proof_kind: 'cashapp', proof_to: handles.cashapp || '$YourCashTag', proof_uploaded_at: ago(30),
      hair_photo_paths: [], hair_photo_received_at: null, hair_photo_reminded_at: ago(5),
      email_updates_opt_in: true, created_at: ago(31), confirmed_by: 'Faith (sample)', confirmed_at: ago(26)
    },
    ...[
      { d: 4,  h: 13, name: 'Keisha Grant',   email: 'keisha.sample@example.com',  phone: '(480) 555-0164', svc: 'All 3 (Best Value)', dep: 20, kind: 'cashapp' },
      { d: 6,  h: 11, name: 'Devon Miles',    email: 'devon.sample@example.com',   phone: '(602) 555-0183', svc: 'Retwist + Style',    dep: 20, kind: 'zelle' },
      { d: 9,  h: 15, name: 'Tasha Reed',     email: 'tasha.sample@example.com',   phone: '(480) 555-0199', svc: 'Retwist + Style',    dep: 20, kind: 'cashapp' },
      { d: 12, h: 10, name: 'Nia Wallace',    email: 'nia.sample@example.com',     phone: '(623) 555-0129', svc: 'Full Head Reattachment', dep: 50, kind: 'zelle' },
      { d: 16, h: 14, name: 'Aaliyah Brooks', email: 'aaliyah.sample@example.com', phone: '(623) 555-0108', svc: 'All 3 (Best Value)', dep: 20, kind: 'venmo' },
      { d: 21, h: 12, name: 'Keisha Grant',   email: 'keisha.sample@example.com',  phone: '(480) 555-0164', svc: 'All 3 (Best Value)', dep: 20, kind: 'cashapp' },
      { d: 28, h: 14, name: 'Jasmine Carter', email: 'jasmine.sample@example.com', phone: '(480) 555-0142', svc: 'Retwist + Style',    dep: 20, kind: 'cashapp' },
      { d: 34, h: 16, name: 'Devon Miles',    email: 'devon.sample@example.com',   phone: '(602) 555-0183', svc: 'Loc Reattachments · 6-10 Locs ($8/loc)', dep: 50, kind: 'zelle' },
      { d: 41, h: 11, name: 'Tasha Reed',     email: 'tasha.sample@example.com',   phone: '(480) 555-0199', svc: 'Retwist + Style',    dep: 20, kind: 'cashapp' },
      { d: 42, h: 14, name: 'Jasmine Carter', email: 'jasmine.sample@example.com', phone: '(480) 555-0142', svc: 'Retwist + Style',    dep: 20, kind: 'cashapp' }
    ].map((x, i) => ({
      id: 'sample-history-' + i, sample: true,
      client_name: x.name, client_email: x.email, client_phone: x.phone,
      service_name: x.svc, appointment_time: at(-x.d, x.h), deposit_amount: x.dep,
      status: 'confirmed', source: 'site_request', notes: 'SAMPLE previous visit',
      proof_path: 'sample:' + x.kind, proof_kind: x.kind, proof_uploaded_at: at(-x.d - 2, 10),
      hair_photo_paths: ['sample:hair:Previous visit:' + (i % 3)], hair_photo_received_at: at(-x.d - 2, 10),
      email_updates_opt_in: true, created_at: at(-x.d - 3, 10), confirmed_by: 'Faith (sample)', confirmed_at: at(-x.d - 2, 11)
    }))
  ];
}

export function sampleProofUrl(row) {
  return proofScreenshot(row.proof_kind || 'cashapp', {
    amount: row.deposit_amount,
    to: row.proof_to,
    from: row.client_name,
    when: new Date(row.proof_uploaded_at || row.created_at || Date.now())
  });
}

export function sampleHairUrl(path) {
  // path format: sample:hair:<label>:<tone>  (or a data: URL saved locally in Test Mode)
  if (String(path).startsWith('data:')) return path;
  const parts = String(path).split(':');
  return sampleHairPhoto(parts[2] || 'Current locs', Number(parts[3]) || 0);
}
