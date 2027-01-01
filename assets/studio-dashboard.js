import { studioOverview } from './studio-overview.js?v=r23-20261216';
import { mountAdminCalendar } from './admin-calendar.js?v=r23-20261216';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = n => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(n);
const date = r => r?.appointment_time ? new Date(r.appointment_time).toLocaleString('en-US', { timeZone: 'America/Phoenix', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'No upcoming booking';
const button = (label, action, id = '') => `<button type="button" class="btn-admin-ghost" data-action="${action}" data-id="${esc(id)}">${label}</button>`;

function rowRevenue(r, priceFn) {
  const est = r?.estimated_total;
  if (est !== null && est !== undefined && est !== '' && Number.isFinite(Number(est)) && Number(est) >= 0) {
    return Number(est);
  }
  const parsed = priceFn ? priceFn(r?.service_name) : null;
  if (parsed !== null && parsed !== undefined && Number.isFinite(Number(parsed))) {
    return Number(parsed);
  }
  return Number(r?.deposit_amount) || 0;
}

function buildTrendSvg(rows, priceFn, now = Date.now()) {
  const weeks = [], DAY = 86400000;
  for (let w = 5; w >= 0; w--) {
    const end = now + (w === 0 ? 14 * DAY : -((w - 1) * 7 * DAY));
    const start = now - (w * 7 * DAY);
    const label = w === 0 ? 'This wk+' : w === 1 ? 'Last wk' : `${w}w ago`;
    const inWin = rows.filter(r => (r.status === 'confirmed' || r.status === 'completed') && new Date(r.appointment_time).getTime() >= start && new Date(r.appointment_time).getTime() < end);
    const rev = inWin.reduce((s, r) => s + rowRevenue(r, priceFn), 0);
    const deps = inWin.reduce((s, r) => s + (Number(r.deposit_amount) || 0), 0);
    weeks.push({ label, rev, deps, count: inWin.length });
  }
  const maxVal = Math.max(100, ...weeks.map(w => w.rev));
  const W = 520, H = 190, padL = 44, padR = 18, padT = 22, padB = 30, plotW = W - padL - padR, plotH = H - padT - padB;
  const pts = weeks.map((w, i) => ({ ...w, x: padL + (i / (weeks.length - 1)) * plotW, y: padT + plotH - (w.rev / maxVal) * plotH }));
  const line = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const area = `${line} L${pts[pts.length - 1].x.toFixed(1)},${(padT + plotH).toFixed(1)} L${pts[0].x.toFixed(1)},${(padT + plotH).toFixed(1)} Z`;
  const grid = [0, 0.5, 1].map(f => {
    const y = padT + plotH - f * plotH;
    return `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" class="chart-grid"/><text x="${padL - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" class="chart-axis">${money(Math.round(maxVal * f))}</text>`;
  }).join('');
  const nodes = pts.map(p => `<g class="chart-node"><circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="5" class="chart-dot"/><text x="${p.x.toFixed(1)}" y="${(p.y - 10).toFixed(1)}" text-anchor="middle" class="chart-val">${money(p.rev)}</text><text x="${p.x.toFixed(1)}" y="${H - 8}" text-anchor="middle" class="chart-axis">${p.label}</text><title>${p.label}: ${money(p.rev)} est. revenue (${p.count} bookings, ${money(p.deps)} deposits)</title></g>`).join('');
  return `<svg class="analytics-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Weekly estimated revenue trend"><defs><linearGradient id="faithRevGrad" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="var(--pink)" stop-opacity="0.34"/><stop offset="100%" stop-color="var(--pink)" stop-opacity="0.02"/></linearGradient></defs>${grid}<path d="${area}" fill="url(#faithRevGrad)"/><path d="${line}" fill="none" stroke="var(--pink)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>${nodes}</svg>`;
}

function buildWeekdaySvg(rows) {
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], counts = [0, 0, 0, 0, 0, 0, 0];
  rows.filter(r => r.status !== 'cancelled').forEach(r => { const t = new Date(r.appointment_time); if (!Number.isNaN(t.getTime())) counts[t.getDay()]++; });
  const maxC = Math.max(1, ...counts), peak = Math.max(...counts);
  const W = 380, H = 175, padX = 16, padT = 24, padB = 28, barSlot = (W - padX * 2) / 7, barW = Math.min(30, barSlot * 0.56), plotH = H - padT - padB;
  const bars = days.map((d, i) => {
    const c = counts[i], h = Math.max(4, (c / maxC) * plotH), x = padX + i * barSlot + (barSlot - barW) / 2, y = padT + plotH - h;
    return `<g><rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" rx="6" class="${c > 0 && c === peak ? 'chart-bar peak' : 'chart-bar'}"/><text x="${(x + barW / 2).toFixed(1)}" y="${(y - 6).toFixed(1)}" text-anchor="middle" class="chart-val">${c}</text><text x="${(x + barW / 2).toFixed(1)}" y="${H - 8}" text-anchor="middle" class="chart-axis">${d}</text></g>`;
  }).join('');
  return { svg: `<svg class="analytics-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Bookings by day of week">${bars}</svg>`, peakDay: peak > 0 ? days[counts.indexOf(peak)] : '—' };
}

function ringSvg(pct, label, sub) {
  const safe = Math.max(0, Math.min(100, Math.round(pct || 0))), r = 34, C = 2 * Math.PI * r;
  return `<div class="ring-card"><svg viewBox="0 0 84 84" class="ring-svg" aria-label="${esc(label)} ${safe}%"><circle cx="42" cy="42" r="${r}" class="ring-track"/><circle cx="42" cy="42" r="${r}" class="ring-fill" stroke-dasharray="${C.toFixed(1)}" stroke-dashoffset="${(C * (1 - safe / 100)).toFixed(1)}" transform="rotate(-90 42 42)"/><text x="42" y="46" text-anchor="middle" class="ring-num">${safe}%</text></svg><div><b>${esc(label)}</b><small>${esc(sub)}</small></div></div>`;
}

export function mountStudioDashboard(api) {
  const root = document.querySelector('#admin'), home = root.querySelector('#admin-panel-home'), setup = root.querySelector('#admin-panel-setup');
  const toast = document.querySelector('#dep-toast'); if (toast) root.append(toast);
  let toastTimer;
  function showToast(msg) {
    if (!toast) return;
    toast.textContent = msg;
    toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast.hidden = true; }, 4000);
    toastTimer?.unref?.();
  }

  // Move onboarding checklist & connections status inside Settings so Overview stays clean,
  // and merge all editable Settings cards directly into #admin-panel-settings.
  const moved = document.createElement('div');
  moved.className = 'setup-overview';
  while (home.firstChild) moved.append(home.firstChild);

  const nav = root.querySelector('#admin-tabs');
  const homeTab = nav.querySelector('[data-admin-tab="home"]');
  homeTab.textContent = 'Overview';
  homeTab.insertAdjacentHTML('afterend', '<button type="button" class="admin-tab" data-admin-tab="analytics">Analytics</button>');

  const settingsTab = nav.querySelector('[data-admin-tab="setup"]');
  settingsTab.dataset.adminTab = 'settings';
  settingsTab.textContent = 'Settings';
  settingsTab.insertAdjacentHTML('beforebegin', '<button type="button" class="admin-tab" data-admin-tab="clients">Clients</button>');

  // Populate #admin-panel-settings directly (removing the blank stub and retiring #admin-panel-setup)
  const settings = document.createElement('div');
  settings.id = 'admin-panel-settings';
  settings.className = 'admin-panel';

  const appearanceCard = document.createElement('div');
  appearanceCard.className = 'admin-card settings-nav-card';
  appearanceCard.id = 'setup-appearance';
  appearanceCard.innerHTML = `
    <div class="dep-filter-bar">
      <div>
        <h2>Studio Settings</h2>
        <p>Edit business hours, services &amp; deposits, Stripe &amp; Universal Payments, notifications, logo, and theme in one place.</p>
      </div>
      <span class="status-pill ok" id="admin-theme-badge">Light mode</span>
    </div>
    <div class="settings-jump-bar" role="navigation" aria-label="Settings sections">
      <button type="button" class="range-pill" data-settings-jump="setup-appearance">Appearance</button>
      <button type="button" class="range-pill" data-settings-jump="setup-pay">Payments &amp; Stripe</button>
      <button type="button" class="range-pill" data-settings-jump="setup-hours">Business Hours</button>
      <button type="button" class="range-pill" data-settings-jump="setup-services-quick">Services &amp; Deposits</button>
      <button type="button" class="range-pill" data-settings-jump="setup-notifications">Notifications &amp; Hair</button>
      <button type="button" class="range-pill" data-settings-jump="setup-logo">Brand Logo</button>
      <button type="button" class="range-pill" data-settings-jump="setup-calendar">Booking Controls</button>
    </div>
    <div class="appearance-toggle-row">
      <div>
        <b>Studio Admin Dark Mode</b>
        <small>Toggle Studio Admin between clean light mode and high-contrast obsidian dark mode. Saved on this device.</small>
      </div>
      <button type="button" id="admin-theme" class="btn-admin-ghost" aria-pressed="false">Switch to Dark Mode</button>
    </div>
  `;
  settings.append(appearanceCard);

  if (setup) {
    while (setup.firstChild) settings.append(setup.firstChild);
    setup.remove();
  }
  settings.append(moved);

  const clientsPanel = document.createElement('div');
  clientsPanel.id = 'admin-panel-clients';
  clientsPanel.className = 'admin-panel';
  clientsPanel.innerHTML = `<div class="admin-card"><div class="overview-heading"><div><small>CLIENT RELATIONSHIPS</small><h2>Your clients</h2></div><span id="crm-count"></span></div><div class="crm-tools"><label>Search clients<input type="search" id="crm-search" placeholder="Name, email or phone"></label><label>Show<select id="crm-filter"><option value="all">All clients</option><option value="upcoming">Upcoming appointment</option><option value="pending">Pending deposit</option><option value="hair">Needs hair photo</option><option value="repeat">Repeat clients</option></select></label></div><p id="crm-status" role="status"></p><div id="crm-error"></div><div class="crm-layout"><div id="crm-list"></div><div id="crm-detail" aria-live="polite"></div></div></div>`;

  const analyticsPanel = document.createElement('div');
  analyticsPanel.id = 'admin-panel-analytics';
  analyticsPanel.className = 'admin-panel';

  const calendarPanel = document.createElement('div');
  calendarPanel.id = 'admin-panel-calendar';
  calendarPanel.className = 'admin-panel';

  home.after(calendarPanel, analyticsPanel, clientsPanel, settings);
  homeTab.insertAdjacentHTML('afterend', '<button type="button" class="admin-tab" data-admin-tab="calendar">Calendar</button>');
  for (const key of ['home', 'calendar', 'clients', 'services', 'photos', 'reviews', 'analytics', 'settings']) {
    const tBtn = nav.querySelector(`[data-admin-tab="${key}"]`);
    if (tBtn) nav.append(tBtn);
  }
  const calendar = mountAdminCalendar(calendarPanel, api);

  // Dark mode toggle lives STRICTLY inside #admin-panel-settings (never in header or floating bar)
  const theme = settings.querySelector('#admin-theme');
  const themeBadge = settings.querySelector('#admin-theme-badge');
  const applyTheme = value => {
    const dark = value === 'dark';
    root.dataset.theme = dark ? 'dark' : 'light';
    if (theme) {
      theme.textContent = dark ? 'Switch to Light Mode' : 'Switch to Dark Mode';
      theme.setAttribute('aria-pressed', String(dark));
    }
    if (themeBadge) {
      themeBadge.textContent = dark ? 'Dark mode' : 'Light mode';
    }
  };
  let saved = 'light';
  try { saved = localStorage.getItem('faith_admin_theme') || 'light'; } catch {}
  applyTheme(saved === 'dark' ? 'dark' : 'light');
  if (theme) {
    theme.onclick = () => {
      const next = root.dataset.theme === 'dark' ? 'light' : 'dark';
      applyTheme(next);
      try { localStorage.setItem('faith_admin_theme', next); } catch {}
    };
  }

  settings.querySelectorAll('[data-settings-jump]').forEach(btn => {
    btn.addEventListener('click', () => {
      const target = document.getElementById(btn.dataset.settingsJump);
      if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  });

  let state, metrics, selected, rangeDays = 'all';
  const filterByRange = rows => rangeDays === 'all' ? rows : rows.filter(r => new Date(r.appointment_time).getTime() >= Date.now() - Number(rangeDays) * 86400000);
  const errorAlertBanner = (messages, action) => {
    const clean = messages.filter(Boolean);
    if (!clean.length) return '';
    return `<div class="slots-empty-state slots-error-state" role="alert" style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;padding:12px 14px;border-radius:10px;border:1px solid var(--line2);max-width:100%;box-sizing:border-box;margin:10px 0"><p style="margin:0;flex:1 1 200px;min-width:0;font-size:13.5px;line-height:1.45">${esc(clean.join(' '))}</p><button type="button" class="btn-admin-ghost" data-action="${action}">Retry</button></div>`;
  };

  function renderClients() {
    if (!metrics) return;
    const search = root.querySelector('#crm-search').value.trim().toLowerCase(), filter = root.querySelector('#crm-filter').value;
    const clients = metrics.clients.filter(c => `${c.name} ${c.email} ${c.phone}`.toLowerCase().includes(search)).filter(c => filter === 'all' || filter === 'upcoming' && c.next || filter === 'pending' && c.rows.some(r => r.status === 'pending_deposit') || filter === 'hair' && c.next && !c.next.hair_photo_paths?.length || filter === 'repeat' && c.visits >= 2);
    root.querySelector('#crm-count').textContent = `${metrics.clients.length} clients`;
    root.querySelector('#crm-status').textContent = `${clients.length} matching clients · ${state.status}`;
    const crmErr = root.querySelector('#crm-error');
    if (crmErr) crmErr.innerHTML = errorAlertBanner([state.profilesError, state.bookingsError], 'retry-clients');
    root.querySelector('#crm-list').innerHTML = clients.length ? clients.map(c => `<button type="button" class="crm-row ${selected === c.key ? 'selected' : ''}" data-action="client" data-id="${esc(c.key)}"><span><b>${esc(c.name)}</b><small>${esc(c.email || c.phone || 'No contact details')}</small><small>${esc(date(c.next))}</small></span><span class="crm-row-meta">${c.visits} visits<small>${c.rows.some(r => r.status === 'pending_deposit') ? 'Deposit pending' : 'No pending deposit'}</small><small>${c.next ? c.next.hair_photo_paths?.length ? 'Hair photo received' : 'Hair photo needed' : 'No upcoming photo needed'}</small></span></button>`).join('') : '<p class="overview-empty">No clients match. Clear search or choose All clients.</p>';
    const client = metrics.clients.find(c => c.key === selected), detail = root.querySelector('#crm-detail');
    detail.innerHTML = client ? `<h3>${esc(client.name)}</h3><p>${esc(client.email)}<br>${esc(client.phone)}</p><h4>Booking history · ${client.rows.length}</h4>${client.rows.length ? client.rows.map(r => `<article class="crm-history"><b>${esc(r.service_name)}</b><p>${esc(date(r))} · ${esc(r.status.replaceAll('_', ' '))}</p><p>Deposit ${money(Number(r.deposit_amount) || 0)} · ${r.hair_photo_paths?.length ? 'Hair photo received' : 'Hair photo not received'}</p><div class="overview-actions">${r.hair_photo_paths?.length ? button('Hair photo', 'hair', r.id) : ''}${r.status === 'pending_deposit' ? button('Mark deposit paid', 'approve', r.id) : ''}${button('Draft reminder', 'reminder', r.id)}</div><div class="crm-thumbnails" data-thumbnails="${esc(r.id)}"></div></article>`).join('') : '<p>No bookings yet.</p>'}` : '<p class="overview-empty">Select a client to inspect bookings, payment status, and hair photos.</p>';
    if (client) client.rows.forEach(async r => {
      const target = [...detail.querySelectorAll('[data-thumbnails]')].find(el => el.dataset.thumbnails === r.id);
      const path = r.hair_photo_paths?.[0];
      if (!path || !target) return;
      try {
        const url = await api.thumbnail(r, 'hair', path);
        if (!url || !target?.isConnected) return;
        const b = document.createElement('button');
        b.type = 'button';
        b.dataset.action = 'hair';
        b.dataset.id = r.id;
        b.innerHTML = `<img src="${esc(url)}" alt="Hair photo thumbnail">`;
        target.append(b);
      } catch {
        if (!target?.isConnected) return;
        const fallback = document.createElement('span');
        fallback.className = 'crm-thumb-fallback';
        fallback.textContent = 'Photo preview unavailable';
        target.append(fallback);
      }
    });
  }

  function renderOverview() {
    if (!state) return;
    metrics = studioOverview(state.rows, state.profiles, state.reviews);
    const m = metrics;
    const totalActive = m.paid.length + m.pending.length;
    const confirmPct = totalActive ? (m.paid.length / totalActive) * 100 : 0;
    const pendingReviews = state.reviews.filter(r => r.status === 'pending');
    const metric = (l, v, n, h = false) => `<article class="overview-metric ${h ? 'hero-metric' : ''}"><small>${l}</small><strong>${v}</strong><span>${n}</span></article>`;
    const nextFive = [...m.upcoming].sort((a, b) => new Date(a.appointment_time) - new Date(b.appointment_time)).slice(0, 5);
    const monthFormat = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Phoenix', year: 'numeric', month: '2-digit' });
    const month = monthFormat.format(new Date());
    const monthly = m.paid.filter(r => r.appointment_time && monthFormat.format(new Date(r.appointment_time)) === month);
    const pricedMonthly = monthly
      .map(r => (r.estimated_total !== null && r.estimated_total !== undefined && r.estimated_total !== '' && Number.isFinite(Number(r.estimated_total)))
        ? Number(r.estimated_total)
        : api.servicePrice(r.service_name))
      .filter(p => p !== null && Number.isFinite(Number(p)));
    const monthlyRevenue = pricedMonthly.reduce((n, p) => n + Number(p), 0);

    const overviewErr = errorAlertBanner([state.bookingsError, state.profilesError], 'retry-overview');
    home.innerHTML = `<div class="overview-heading"><div><small>DAILY OPERATIONS</small><h1>Studio Overview</h1><p>${esc(state.status)}</p></div><div class="overview-actions">${button('Open Analytics', 'analytics')}${button('View Clients', 'clients')}</div></div>${overviewErr}
      <div class="overview-metrics" aria-live="polite">${metric('Upcoming Bookings', m.upcoming.length, `${m.ready} of ${m.upcoming.length} hair photos ready`, true)}${metric('Est. Monthly Revenue', money(monthlyRevenue), `${monthly.length} confirmed · avg ticket ${money(pricedMonthly.length ? monthlyRevenue / pricedMonthly.length : 0)}${monthly.length > pricedMonthly.length ? ' · ' + (monthly.length - pricedMonthly.length) + ' consult totals pending' : ''}`)}${metric('Pending Deposits', money(m.outstanding), `${m.pending.length} awaiting payment`)}${metric('Deposits Collected', money(m.collected), `${m.paid.length} paid bookings`)}${metric('Repeat Client Rate', `${m.clients.length ? Math.round(m.repeat / m.clients.length * 100) : 0}%`, `${m.repeat} returning · ${m.clients.length} total clients`)}${metric('Studio Rating', m.rating === null ? '—' : `${m.rating.toFixed(1)} ★`, `${m.ratingCount} published reviews`)}</div>
      <div class="overview-grid"><section class="admin-card"><h2>Upcoming schedule</h2><p>Next confirmed &amp; pending appointments</p>${nextFive.length ? nextFive.map(r => `<article class="queue-row"><div><b>${esc(r.client_name)} · ${esc(r.service_name)}</b><small>${esc(date(r))} · ${r.status === 'pending_deposit' ? 'Pending deposit' : 'Confirmed'} · ${r.hair_photo_paths?.length ? 'Hair photo ready' : 'Needs hair photo'}</small></div><div class="overview-actions">${r.hair_photo_paths?.length ? button('Hair photo', 'hair', r.id) : ''}${r.status === 'pending_deposit' ? button('Mark paid', 'approve', r.id) : ''}</div></article>`).join('') : '<p class="overview-empty">No upcoming appointments yet.</p>'}</section>
      <section class="admin-card"><h2>Action queue</h2><p>Pending deposits &amp; reviews needing your OK</p><div class="deposit-pipeline" aria-label="${m.paid.length} paid and ${m.pending.length} pending"><span style="width:${confirmPct}%"></span></div><div class="pipeline-legend"><b>Paid ${m.paid.length} · ${money(m.collected)}</b><span>Pending ${m.pending.length} · ${money(m.outstanding)}</span></div>${m.pending.map(r => `<article class="queue-row"><div><b>${esc(r.client_name)}</b><small>${money(Number(r.deposit_amount) || 0)} deposit · ${esc(date(r))}</small></div><div class="overview-actions">${r.hair_photo_paths?.length ? button('Hair photo', 'hair', r.id) : ''}${button('Mark deposit paid', 'approve', r.id)}</div></article>`).join('') || '<p class="overview-empty">All deposits are up to date.</p>'}<div class="queue-row"><div><b>${pendingReviews.length} pending reviews</b><small>Review before publishing</small></div>${button('Open reviews', 'reviews')}</div><div class="overview-actions" style="margin-top:12px">${button('All deposits', 'deposits')}${button('Full Analytics', 'analytics')}</div></section></div>`;

    const scopedRows = filterByRange(state.rows), am = studioOverview(scopedRows, state.profiles, state.reviews);
    const estRevenue = am.paid.reduce((sum, r) => sum + rowRevenue(r, api.servicePrice), 0);
    const avgTicket = am.paid.length ? Math.round(estRevenue / am.paid.length) : 0;
    const amActive = am.paid.length + am.pending.length;
    const amConfirmPct = amActive ? (am.paid.length / amActive) * 100 : 0;
    const amHairPct = am.upcoming.length ? (am.ready / am.upcoming.length) * 100 : 100;
    const amRepeatPct = am.clients.length ? (am.repeat / am.clients.length) * 100 : 0;
    const weekday = buildWeekdaySvg(scopedRows), trendSvg = buildTrendSvg(state.rows, api.servicePrice);
    const maxSvc = Math.max(1, ...am.services.map(s => s.count)), totSvc = Math.max(1, am.services.reduce((n, s) => n + s.count, 0));
    const rangeBtn = (val, label) => `<button type="button" class="range-pill ${String(rangeDays) === String(val) ? 'on' : ''}" data-action="range" data-id="${val}">${label}</button>`;

    analyticsPanel.innerHTML = `<div class="overview-heading"><div><small>PERFORMANCE &amp; REVENUE</small><h1>Studio Analytics</h1><p>Real-time revenue estimates, booking pace, deposit conversion, and client retention</p></div><div class="range-bar" role="group" aria-label="Analytics timeframe">${rangeBtn('7', '7D')}${rangeBtn('30', '30D')}${rangeBtn('90', '90D')}${rangeBtn('all', 'All time')}</div></div>
      <div class="overview-metrics" aria-live="polite">${metric('Est. studio revenue', money(estRevenue), `${am.paid.length} confirmed · avg ${money(avgTicket)}/visit`, true)}${metric('Deposits collected', money(am.collected), `${am.paid.length} paid · ${Math.round(amConfirmPct)}% confirmed`)}${metric('Pending deposits', money(am.outstanding), `${am.pending.length} awaiting confirmation`)}${metric('Busiest booking day', weekday.peakDay, `${scopedRows.filter(r => r.status !== 'cancelled').length} bookings in window`)}${metric('Repeat client rate', `${Math.round(amRepeatPct)}%`, `${am.repeat} of ${am.clients.length} clients returned 2+ times`)}${metric('Avg rating & hair prep', am.rating === null ? '—' : `${am.rating.toFixed(1)} ★`, `${am.ratingCount} reviews · ${Math.round(amHairPct)}% hair ready`)}</div>
      <div class="overview-grid analytics-charts"><section class="admin-card chart-card"><div class="chart-head"><div><h2>Revenue trend</h2><p>Estimated studio earnings across the last 6 weeks</p></div><span class="chart-chip">${money(estRevenue)} total</span></div>${trendSvg}</section><section class="admin-card chart-card"><div class="chart-head"><div><h2>Busiest days</h2><p>Bookings by day of week (helps dial in studio hours)</p></div><span class="chart-chip">Peak: ${weekday.peakDay}</span></div>${weekday.svg}</section></div>
      <section class="admin-card rings-card"><div class="chart-head"><div><h2>Studio health &amp; conversion</h2><p>Operational rates across deposits, hair prep, and repeat clients</p></div></div><div class="rings-grid">${ringSvg(amConfirmPct, 'Deposit confirmation', `${am.paid.length} of ${amActive} active paid`)}${ringSvg(amHairPct, 'Hair photo readiness', `${am.ready} of ${am.upcoming.length} upcoming received`)}${ringSvg(amRepeatPct, 'Repeat client rate', `${am.repeat} of ${am.clients.length} returned 2+ times`)}</div></section>
      <section class="admin-card"><h2>Top services mix</h2><p>Booking share &amp; estimated menu revenue per service</p>${am.services.length ? am.services.map(s => { const p = api.servicePrice(s.name), sh = Math.round((s.count / totSvc) * 100), w = Math.max(8, Math.round((s.count / maxSvc) * 100)); return `<div class="svc-bar-row"><div class="svc-bar-top"><b>${esc(s.name)}</b><span>${s.count} (${sh}%) · ${p === null ? 'consult' : money(p * s.count)}</span></div><div class="svc-bar-track"><span style="width:${w}%"></span></div></div>`; }).join('') : '<p class="overview-empty">Service trends appear after the first booking.</p>'}</section>`;
  }

  root.querySelector('#crm-search').oninput = renderClients;
  root.querySelector('#crm-filter').onchange = renderClients;
  root.addEventListener('click', async event => {
    const b = event.target.closest('[data-action]'); if (!b) return;
    const action = b.dataset.action;
    if (action === 'retry-overview' || action === 'retry-clients') {
      if (b.disabled) return;
      b.disabled = true;
      try {
        await Promise.all([
          state?.bookingsError ? api.retryBookings?.() : null,
          state?.profilesError ? api.retryProfiles?.() : null
        ]);
      } finally {
        if (b.isConnected) b.disabled = false;
      }
      return;
    }
    if (action === 'range') { rangeDays = b.dataset.id; renderOverview(); return; }
    if (action === 'client') { selected = b.dataset.id; renderClients(); return; }
    if (action === 'deposits') {
      const filterEl = root.querySelector('#crm-filter');
      const searchEl = root.querySelector('#crm-search');
      if (filterEl) filterEl.value = (metrics?.pending?.length ?? 0) > 0 ? 'pending' : 'all';
      if (searchEl) searchEl.value = '';
      renderClients();
      api.setTab('clients');
      return;
    }
    if (action === 'setup') { api.setTab('settings'); return; }
    if (['settings', 'reviews', 'clients', 'analytics', 'services'].includes(action)) { api.setTab(action); return; }
    const r = state?.rows.find(r => r.id === b.dataset.id); if (!r) return;
    if (action === 'hair') api.hair(r);
    if (action === 'approve') {
      b.disabled = true;
      try {
        await api.approve(r);
      } catch {
        showToast('Could not mark deposit paid. Please try again.');
      } finally {
        b.disabled = false;
      }
    }
    if (action === 'reminder') {
      const text = `Hi ${r.client_name || 'there'}, a reminder about your ${r.service_name} appointment on ${date(r)}. ${r.status === 'pending_deposit' ? 'Please complete your deposit online to confirm your spot.' : 'Your booking is confirmed.'} ${r.hair_photo_paths?.length ? '' : 'Please upload a current hair photo in My Account.'}`;
      const box = document.createElement('p'); box.className = 'reminder-draft'; box.textContent = `Draft only — nothing sent: ${text}`;
      b.closest('.crm-history').querySelector('.reminder-draft')?.remove(); b.closest('.crm-history').append(box);
    }
  });
  return { render(next) { state = next; renderOverview(); renderClients(); calendar.render(next.rows); } };
}
