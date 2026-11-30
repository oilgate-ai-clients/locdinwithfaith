import { studioOverview } from './studio-overview.js?v=r10-20261129';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const money = n => new Intl.NumberFormat('en-US', { style:'currency', currency:'USD', maximumFractionDigits:0 }).format(n);
const date = r => r?.appointment_time ? new Date(r.appointment_time).toLocaleString('en-US', { timeZone:'America/Phoenix', month:'short', day:'numeric', hour:'numeric', minute:'2-digit' }) : 'No upcoming booking';
const button = (label, action, id = '') => `<button type="button" class="btn-admin-ghost" data-action="${action}" data-id="${esc(id)}">${label}</button>`;

export function mountStudioDashboard(api) {
  const root = document.querySelector('#admin');
  const home = root.querySelector('#admin-panel-home');
  const setup = root.querySelector('#admin-panel-setup');
  const toast = document.querySelector('#dep-toast');
  if (toast) root.append(toast);
  const moved = document.createElement('div');
  moved.className = 'setup-overview';
  while (home.firstChild) moved.append(home.firstChild);
  setup.prepend(moved);
  // Decisions keep their original IDs, forms and event handlers.
  const nav = root.querySelector('#admin-tabs');
  nav.querySelector('[data-admin-tab="home"]').textContent = 'Overview';
  const settingsTab = nav.querySelector('[data-admin-tab="setup"]');
  settingsTab.dataset.adminTab = 'settings'; settingsTab.textContent = 'Settings';
  settingsTab.insertAdjacentHTML('beforebegin', '<button type="button" class="admin-tab" data-admin-tab="clients">Clients</button>');
  const settings = document.createElement('div');
  settings.id = 'admin-panel-settings'; settings.className = 'admin-panel';
  settings.innerHTML = `<div class="admin-card"><h2>Studio settings</h2><p>Manage your calendar, logo, hours, deposits and studio decisions.</p>${button('Studio Setup &amp; Decisions', 'setup')}</div>`;
  const clientsPanel = document.createElement('div');
  clientsPanel.id = 'admin-panel-clients'; clientsPanel.className = 'admin-panel';
  clientsPanel.innerHTML = `<div class="admin-card"><div class="overview-heading"><div><small>CLIENT RELATIONSHIPS</small><h2>Your clients</h2></div><span id="crm-count"></span></div><div class="crm-tools"><label>Search clients<input type="search" id="crm-search" placeholder="Name, email or phone"></label><label>Show<select id="crm-filter"><option value="all">All clients</option><option value="upcoming">Upcoming appointment</option><option value="pending">Pending deposit</option><option value="hair">Needs hair photo</option><option value="repeat">Repeat clients</option></select></label></div><p id="crm-status" role="status"></p><div class="crm-layout"><div id="crm-list"></div><div id="crm-detail" aria-live="polite"></div></div></div>`;
  home.after(clientsPanel, settings);
  const theme = document.createElement('button');
  theme.type = 'button'; theme.id = 'admin-theme'; theme.className = 'btn-admin-ghost';
  const applyTheme = value => { root.dataset.theme = value; theme.textContent = value === 'dark' ? 'Light mode' : 'Dark mode'; theme.setAttribute('aria-pressed', String(value === 'dark')); };
  let saved = 'light'; try { saved = localStorage.getItem('faith_admin_theme') || 'light'; } catch {}
  applyTheme(saved === 'dark' ? 'dark' : 'light');
  theme.onclick = () => { const next = root.dataset.theme === 'dark' ? 'light' : 'dark'; applyTheme(next); try { localStorage.setItem('faith_admin_theme', next); } catch {} };
  root.querySelector('.admin-topbar-right').prepend(theme);
  const publicLink = root.querySelector('.admin-topbar-right > a[href="#home"]');
  if (publicLink) publicLink.hidden = api.preview;
  let state, metrics, selected;
  function renderClients() {
    if (!metrics) return;
    const search = root.querySelector('#crm-search').value.trim().toLowerCase();
    const filter = root.querySelector('#crm-filter').value;
    const clients = metrics.clients.filter(c => `${c.name} ${c.email} ${c.phone}`.toLowerCase().includes(search)).filter(c => filter === 'all' || filter === 'upcoming' && c.next || filter === 'pending' && c.rows.some(r => r.status === 'pending_deposit') || filter === 'hair' && c.next && !c.next.hair_photo_paths?.length || filter === 'repeat' && c.visits >= 2);
    root.querySelector('#crm-count').textContent = `${metrics.clients.length} clients`;
    root.querySelector('#crm-status').textContent = `${clients.length} matching clients · ${state.status}`;
    root.querySelector('#crm-list').innerHTML = clients.length ? clients.map(c => `<button type="button" class="crm-row ${selected === c.key ? 'selected' : ''}" data-action="client" data-id="${esc(c.key)}"><span><b>${esc(c.name)}</b><small>${esc(c.email || c.phone || 'No contact details')}</small><small>${esc(date(c.next))}</small></span><span class="crm-row-meta">${c.visits} visits<small>${c.rows.some(r => r.status === 'pending_deposit') ? 'Deposit pending' : 'No pending deposit'}</small><small>${c.next ? c.next.hair_photo_paths?.length ? 'Hair photo received' : 'Hair photo needed' : 'No upcoming photo needed'}</small></span></button>`).join('') : '<p class="overview-empty">No clients match. Clear search or choose All clients.</p>';
    const client = metrics.clients.find(c => c.key === selected);
    const detail = root.querySelector('#crm-detail');
    detail.innerHTML = client ? `<h3>${esc(client.name)}</h3><p>${esc(client.email)}<br>${esc(client.phone)}</p><h4>Booking history · ${client.rows.length}</h4>${client.rows.length ? client.rows.map(r => `<article class="crm-history"><b>${esc(r.service_name)}</b><p>${esc(date(r))} · ${esc(r.status.replaceAll('_', ' '))}</p><p>Deposit ${money(Number(r.deposit_amount) || 0)} · ${r.hair_photo_paths?.length ? 'Hair photo received' : 'Hair photo not received'}</p><div class="overview-actions">${r.proof_path ? button('Deposit proof', 'proof', r.id) : ''}${r.hair_photo_paths?.length ? button('Hair photo', 'hair', r.id) : ''}${r.status === 'pending_deposit' ? button('Mark deposit paid', 'approve', r.id) : ''}${button('Draft reminder', 'reminder', r.id)}</div><div class="crm-thumbnails" data-thumbnails="${esc(r.id)}"></div></article>`).join('') : '<p>No bookings yet.</p>'}` : '<p class="overview-empty">Select a client to inspect bookings, deposit proofs and hair photos.</p>';
    if (client) client.rows.forEach(async r => {
      const target = [...detail.querySelectorAll('[data-thumbnails]')].find(el => el.dataset.thumbnails === r.id);
      for (const [kind, path] of [['proof', r.proof_path], ['hair', r.hair_photo_paths?.[0]]]) {
        if (!path) continue;
        const url = await api.thumbnail(r, kind, path);
        if (!url || !target?.isConnected) continue;
        const b = document.createElement('button'); b.type = 'button'; b.dataset.action = kind; b.dataset.id = r.id;
        b.innerHTML = `<img src="${esc(url)}" alt="${kind === 'proof' ? 'Deposit proof' : 'Hair photo'} thumbnail">`; target.append(b);
      }
    });
  }
  root.querySelector('#crm-search').oninput = renderClients;
  root.querySelector('#crm-filter').onchange = renderClients;
  root.addEventListener('click', async event => {
    const b = event.target.closest('[data-action]'); if (!b) return;
    const action = b.dataset.action;
    if (action === 'client') { selected = b.dataset.id; renderClients(); return; }
    if (['setup','deposits','reviews','clients'].includes(action)) { api.setTab(action); return; }
    const r = state?.rows.find(r => r.id === b.dataset.id); if (!r) return;
    if (action === 'proof') api.proof(r);
    if (action === 'hair') api.hair(r);
    if (action === 'approve') { b.disabled = true; try { await api.approve(r); } finally { b.disabled = false; } }
    if (action === 'reminder') {
      const text = `Hi ${r.client_name || 'there'}, a reminder about your ${r.service_name} appointment on ${date(r)}. ${r.status === 'pending_deposit' ? 'Please send your deposit proof.' : 'Your booking is confirmed.'} ${r.hair_photo_paths?.length ? '' : 'Please upload a current hair photo in My Account.'}`;
      const box = document.createElement('p'); box.className = 'reminder-draft'; box.textContent = `Draft only — nothing sent: ${text}`;
      b.closest('.crm-history').querySelector('.reminder-draft')?.remove(); b.closest('.crm-history').append(box);
    }
  });
  return { render(next) {
    state = next; metrics = studioOverview(next.rows, next.profiles, next.reviews);
    const m = metrics;
    const metric = (label, value, note, hero = false) => `<article class="overview-metric ${hero ? 'hero-metric' : ''}"><small>${label}</small><strong>${value}</strong><span>${note}</span></article>`;
    const total = m.paid.length + m.pending.length;
    const pendingReviews = next.reviews.filter(r => r.status === 'pending');
    home.innerHTML = `<div class="overview-heading"><div><small>STUDIO AT A GLANCE</small><h1>Analytics &amp; Studio Overview</h1><p>${esc(next.status)}</p></div>${button('View clients', 'clients')}</div><div class="overview-metrics" aria-live="polite">${metric('Deposits collected', money(m.collected), `${m.paid.length} paid bookings`, true)}${metric('Pending deposits', money(m.outstanding), `${m.pending.length} awaiting confirmation`)}${metric('Upcoming appointments', m.upcoming.length, 'Future bookings · Phoenix time')}${metric('Total clients', m.clients.length, `${m.repeat} repeat clients · 2+ completed visits`)}${metric('Hair photo readiness', m.upcoming.length ? Math.round(m.ready / m.upcoming.length * 100) + '%' : '—', `${m.ready} of ${m.upcoming.length} upcoming bookings`)}${metric('Average review rating', m.rating === null ? '—' : m.rating.toFixed(1) + ' / 5', `${m.ratingCount} published reviews`)}</div><div class="overview-grid"><section class="admin-card"><h2>Top services</h2><p>Bookings across all dates · estimated menu value, not collected revenue. Add-ons and consultations may change totals.</p>${m.services.length ? m.services.map(s => `<div class="service-breakdown"><div><b>${esc(s.name)}</b><span>${s.count} bookings · ~${api.servicePrice(s.name) === null ? 'consultation estimate' : money(api.servicePrice(s.name) * s.count)}</span></div><meter min="0" max="${Math.max(...m.services.map(s => s.count))}" value="${s.count}" aria-label="${esc(s.name)} bookings">${s.count}</meter></div>`).join('') : '<p class="overview-empty">Service trends appear after the first booking.</p>'}</section><section class="admin-card"><h2>Deposit pipeline</h2><p>Active bookings · cancelled bookings excluded</p><div class="deposit-pipeline" aria-label="${m.paid.length} paid and ${m.pending.length} pending"><span style="width:${total ? m.paid.length / total * 100 : 0}%"></span></div><div class="pipeline-legend"><b>Paid ${m.paid.length} · ${money(m.collected)}</b><span>Pending ${m.pending.length} · ${money(m.outstanding)}</span></div><h3>Action queue</h3>${m.pending.map(r => `<article class="queue-row"><div><b>${esc(r.client_name)}</b><small>${money(Number(r.deposit_amount)||0)} deposit · ${esc(date(r))}</small></div><div class="overview-actions">${r.proof_path ? button('View proof', 'proof', r.id) : ''}${button('Mark deposit paid', 'approve', r.id)}</div></article>`).join('') || '<p class="overview-empty">All deposits are up to date.</p>'}<div class="queue-row"><div><b>${pendingReviews.length} pending reviews</b><small>Review before publishing</small></div>${button('Open reviews', 'reviews')}</div>${button('All deposits', 'deposits')}</section></div>`;
    renderClients();
  } };
}
