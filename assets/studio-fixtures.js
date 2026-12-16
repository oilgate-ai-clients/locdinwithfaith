// Loc'd In with Faith — Realistic SAMPLE clients, bookings & hair photos (no manual deposit proofs).

// Before-hair photos: illustrated stand-ins (never real client photos).
export function sampleHairPhoto(label = 'Crown · current locs', tone = 0) {
  const palettes = [
    ['#2b1e25', '#5a3a47', '#ff9ece'],
    ['#1d171c', '#4b313d', '#f8b8c8'],
    ['#241921', '#694052', '#ff86c4']
  ];
  const [bg, mid, hi] = palettes[tone % palettes.length];
  const clean = String(label).replace(/[<>&]/g, '');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 440">
    <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${bg}"/><stop offset="1" stop-color="#110c10"/></linearGradient></defs>
    <rect width="360" height="440" fill="url(#g)"/>
    <circle cx="180" cy="180" r="96" fill="${mid}"/>
    <g stroke="${hi}" stroke-width="7" stroke-linecap="round" opacity=".82">
      <path d="M132 110c-8 44-4 92 2 140M156 96c-4 50 0 105 4 162M180 92v170M204 96c4 50 0 105-4 162M228 110c8 44 4 92-2 140"/>
    </g>
    <rect x="24" y="346" width="312" height="68" rx="14" fill="#0a080a" stroke="${hi}" stroke-opacity=".45"/>
    <text x="180" y="375" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="13" font-weight="700" fill="${hi}">SAMPLE HAIR PHOTO</text>
    <text x="180" y="397" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="13" fill="#fff5f9">${clean}</text>
  </svg>`;
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
}

// Seed data. Times are relative to "now" so the sample always looks current.
export function seedSampleBookings() {
  const now = Date.now();
  const day = 24 * 60 * 60 * 1000;
  const at = (days, hour, minute = 0) => {
    const d = new Date(now + days * day);
    const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Phoenix', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
    return new Date(`${date}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00-07:00`).toISOString();
  };
  const ago = hours => new Date(now - hours * 60 * 60 * 1000).toISOString();
  return [
    {
      id: 'sample-0001', sample: true,
      client_name: 'Jasmine Carter', client_email: 'jasmine.sample@example.com', client_phone: '(480) 555-0142',
      service_name: 'Retwist + Style + Wash (+$15, +15 min)', appointment_time: at(2, 14), deposit_amount: 20,
      status: 'pending_deposit', source: 'site_request', payment_method: 'apple_pay',
      notes: 'Shoulder-length locs, would love a barrel twist updo.',
      hair_photo_paths: ['sample:hair:Crown · current locs:0'], hair_photo_received_at: ago(3), hair_photo_reminded_at: null,
      email_updates_opt_in: true, created_at: ago(4), confirmed_by: null, confirmed_at: null
    },
    {
      id: 'sample-0002', sample: true,
      client_name: 'Marcus Hill', client_email: 'marcus.sample@example.com', client_phone: '(602) 555-0177',
      service_name: 'Loc Reattachments · 6–10 Locs ($8/loc) + Wash (+$15)', appointment_time: at(3, 10), deposit_amount: 50,
      status: 'pending_deposit', source: 'site_request', payment_method: 'card',
      notes: 'About 8 locs came loose at the nape.',
      hair_photo_paths: [], hair_photo_received_at: null, hair_photo_reminded_at: null,
      email_updates_opt_in: true, created_at: ago(10), confirmed_by: null, confirmed_at: null
    },
    {
      id: 'sample-0003', sample: true,
      client_name: 'Aaliyah Brooks', client_email: 'aaliyah.sample@example.com', client_phone: '(623) 555-0108',
      service_name: 'All 3 (Best Value)', appointment_time: at(5, 18), deposit_amount: 20,
      status: 'pending_deposit', source: 'site_request', payment_method: 'cashapp_pay',
      notes: '',
      hair_photo_paths: ['sample:hair:Front · fresh grow-out:2'], hair_photo_received_at: ago(20), hair_photo_reminded_at: null,
      email_updates_opt_in: false, created_at: ago(22), confirmed_by: null, confirmed_at: null
    },
    {
      id: 'sample-0004', sample: true,
      client_name: 'Tasha Reed', client_email: 'tasha.sample@example.com', client_phone: '(480) 555-0199',
      service_name: 'Mobile Visit · Retwist + Style ($70) · Under 30 minutes away (+$20)', appointment_time: at(1, 11), deposit_amount: 20,
      status: 'confirmed', source: 'site_request', payment_method: 'apple_pay',
      notes: 'Gate code shared after confirmation.',
      hair_photo_paths: [], hair_photo_received_at: null, hair_photo_reminded_at: ago(5),
      email_updates_opt_in: true, created_at: ago(31), confirmed_by: 'Faith (sample)', confirmed_at: ago(26)
    },
    ...[
      { d: 4,  h: 13, name: 'Keisha Grant',   email: 'keisha.sample@example.com',  phone: '(480) 555-0164', svc: 'All 3 (Best Value)', dep: 20, kind: 'apple_pay' },
      { d: 6,  h: 11, name: 'Devon Miles',    email: 'devon.sample@example.com',   phone: '(602) 555-0183', svc: 'Retwist + Style',    dep: 20, kind: 'card' },
      { d: 9,  h: 15, name: 'Tasha Reed',     email: 'tasha.sample@example.com',   phone: '(480) 555-0199', svc: 'Retwist + Style',    dep: 20, kind: 'cashapp_pay' },
      { d: 12, h: 10, name: 'Nia Wallace',    email: 'nia.sample@example.com',     phone: '(623) 555-0129', svc: 'Full Head Reattachment', dep: 50, kind: 'google_pay' },
      { d: 16, h: 14, name: 'Aaliyah Brooks', email: 'aaliyah.sample@example.com', phone: '(623) 555-0108', svc: 'All 3 (Best Value)', dep: 20, kind: 'venmo' },
      { d: 21, h: 12, name: 'Keisha Grant',   email: 'keisha.sample@example.com',  phone: '(480) 555-0164', svc: 'All 3 (Best Value)', dep: 20, kind: 'card' },
      { d: 28, h: 14, name: 'Jasmine Carter', email: 'jasmine.sample@example.com', phone: '(480) 555-0142', svc: 'Retwist + Style',    dep: 20, kind: 'apple_pay' },
      { d: 34, h: 16, name: 'Devon Miles',    email: 'devon.sample@example.com',   phone: '(602) 555-0183', svc: 'Loc Reattachments · 6-10 Locs ($8/loc)', dep: 50, kind: 'paypal' },
      { d: 41, h: 11, name: 'Tasha Reed',     email: 'tasha.sample@example.com',   phone: '(480) 555-0199', svc: 'Retwist + Style',    dep: 20, kind: 'card' },
      { d: 42, h: 14, name: 'Jasmine Carter', email: 'jasmine.sample@example.com', phone: '(480) 555-0142', svc: 'Retwist + Style',    dep: 20, kind: 'apple_pay' }
    ].map((x, i) => ({
      id: 'sample-history-' + i, sample: true,
      client_name: x.name, client_email: x.email, client_phone: x.phone,
      service_name: x.svc, appointment_time: at(-x.d, x.h), deposit_amount: x.dep,
      status: 'confirmed', source: 'site_request', payment_method: x.kind,
      notes: 'SAMPLE previous visit',
      hair_photo_paths: ['sample:hair:Previous visit:' + (i % 3)], hair_photo_received_at: at(-x.d - 2, 10),
      email_updates_opt_in: true, created_at: at(-x.d - 3, 10), confirmed_by: 'Faith (sample)', confirmed_at: at(-x.d - 2, 11)
    }))
  ];
}

export function sampleHairUrl(path) {
  // path format: sample:hair:<label>:<tone>  (or a data: URL saved locally in Test Mode)
  if (String(path).startsWith('data:')) return path;
  const parts = String(path).split(':');
  return sampleHairPhoto(parts[2] || 'Current locs', Number(parts[3]) || 0);
}
