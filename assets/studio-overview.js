// Shared, deterministic calculations for the live studio (real Supabase booking rows).
export function studioOverview(rows, profiles = [], reviews = [], now = Date.now()) {
  const active = rows.filter(r => r.status !== 'cancelled');
  const upcoming = active.filter(r => new Date(r.appointment_time).getTime() > now);
  const paid = active.filter(r => r.status === 'confirmed' || r.status === 'completed');
  const pending = active.filter(r => r.status === 'pending_deposit');
  const amount = list => list.reduce((n, r) => n + (Number(r.deposit_amount) || 0), 0);
  const clients = new Map();
  const key = r => r.client_user_id || r.user_id || (r.client_email || '').trim().toLowerCase() || (r.client_phone || r.phone || '').replace(/\D/g, '') || r.id;
  profiles.forEach(p => clients.set(key(p), { key: key(p), name: p.full_name || 'Client', email: p.email || '', phone: p.phone || '', rows: [] }));
  rows.forEach(r => {
    const k = key(r);
    const c = clients.get(k) || { key: k, name: r.client_name || 'Client', email: r.client_email || '', phone: r.client_phone || '', rows: [] };
    c.email ||= r.client_email || ''; c.phone ||= r.client_phone || ''; c.rows.push(r); clients.set(k, c);
  });
  const list = [...clients.values()].map(c => ({ ...c,
    visits: c.rows.filter(r => ['confirmed', 'completed'].includes(r.status) && new Date(r.appointment_time).getTime() <= now).length,
    next: c.rows.filter(r => r.status !== 'cancelled' && new Date(r.appointment_time).getTime() > now).sort((a,b) => new Date(a.appointment_time) - new Date(b.appointment_time))[0]
  }));
  const services = new Map();
  active.forEach(r => { const name = r.service_name || 'Other service'; const item = services.get(name) || { name, count: 0 }; item.count++; services.set(name, item); });
  const rated = reviews.filter(r => r.status === 'approved' || r.source === 'glossgenius_import').filter(r => Number(r.rating) >= 1 && Number(r.rating) <= 5);
  return { paid, pending, upcoming, collected: amount(paid), outstanding: amount(pending), clients: list,
    repeat: list.filter(c => c.visits >= 2).length,
    ready: upcoming.filter(r => r.hair_photo_paths?.length || r.hair_photo_received_at).length,
    rating: rated.length ? rated.reduce((n,r) => n + Number(r.rating), 0) / rated.length : null,
    ratingCount: rated.length, services: [...services.values()].sort((a,b) => b.count - a.count) };
}
