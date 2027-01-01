import { phoenixDate, dayOfWeek, calendarMarkup, shiftMonth } from './booking-calendar.js?v=r18-20261207';
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function mountAdminCalendar(root, api) {
  let month = phoenixDate().slice(0, 7), selected = phoenixDate(), rows = [], detailId = null, detailError = '';
  const byDay = day => rows.filter(r => r.appointment_time && phoenixDate(r.appointment_time) === day && ['confirmed','pending_deposit','completed'].includes(r.status));
  function render() {
    const hours = api.hours(dayOfWeek(selected));
    root.innerHTML = `<div class="admin-card"><h1>Studio Calendar</h1><p><span class="calendar-legend confirmed">C · Confirmed</span> <span class="calendar-legend pending_deposit">P · Pending Deposit</span> · Phoenix time</p><div class="studio-calendar-layout"><div>${calendarMarkup(month, selected, (day, on) => {
      const list = byDay(day), h = api.hours(dayOfWeek(day));
      return `<button type="button" class="calendar-day ${on ? 'selected' : ''}" data-day="${day}" aria-pressed="${on}"><b>${Number(day.slice(-2))}</b><small>${h.closed ? 'Closed' : esc(h.text)}</small>${list.map(r => `<span class="calendar-booking ${r.status}" data-booking="${esc(r.id)}">${esc(r.client_name)} · ${r.status === 'pending_deposit' ? 'Pending' : 'Confirmed'}</span>`).join('')}</button>`;
    }, true)}</div><section class="calendar-agenda"><h2>${esc(selected)}</h2><p>${hours.closed ? 'Studio closed' : esc(hours.text)}</p>${byDay(selected).sort((a,b) => new Date(a.appointment_time)-new Date(b.appointment_time)).map(r => `<button type="button" class="agenda-booking ${r.status}" data-booking="${esc(r.id)}"><b>${new Date(r.appointment_time).toLocaleTimeString('en-US',{timeZone:'America/Phoenix',hour:'numeric',minute:'2-digit'})} · ${esc(r.client_name)}</b><span>${esc(r.service_name)}</span><small>${r.status === 'pending_deposit' ? 'Pending Deposit' : 'Confirmed'}</small></button>`).join('') || '<p>No appointments on this day.</p>'}<div id="calendar-booking-detail" aria-live="polite"></div></section></div></div>`;
    const r = rows.find(r => r.id === detailId);
    if (r) root.querySelector('#calendar-booking-detail').innerHTML = `<article class="calendar-detail"><h3>${esc(r.client_name)}</h3><p>${esc(r.client_email)}<br>${esc(r.client_phone)}</p><p>${esc(r.service_name)} · $${Number(r.deposit_amount) || 0} deposit</p><p>${esc(r.notes || '')}</p><div class="overview-actions">${r.proof_path ? '<button type="button" data-detail="proof">View deposit proof</button>' : '<span>No deposit proof uploaded</span>'}${r.hair_photo_paths?.length ? '<button type="button" data-detail="hair">View hair photo</button>' : '<span>No hair photo uploaded</span>'}${r.status === 'pending_deposit' ? '<button type="button" data-detail="approve">Mark deposit paid</button>' : '<b>Deposit paid</b>'}</div>${detailError ? `<p class="calendar-detail-error" role="alert">${esc(detailError)}</p>` : ''}</article>`;
  }
  root.addEventListener('click', async e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.month) { detailError = ''; month = shiftMonth(month, Number(b.dataset.month)); render(); }
    if (b.dataset.day) { detailError = ''; selected = b.dataset.day; detailId = e.target.closest('[data-booking]')?.dataset.booking || null; render(); }
    if (b.dataset.booking) { detailError = ''; detailId = b.dataset.booking; render(); }
    if (b.dataset.detail) {
      const r = rows.find(r => r.id === detailId); if (!r) return;
      const action = b.dataset.detail;
      const handler = api?.[action];
      detailError = '';
      if (typeof handler !== 'function') {
        detailError = `This action (${action}) is currently unavailable.`;
        render();
        return;
      }
      b.disabled = true;
      try {
        await handler(r);
      } catch (err) {
        detailError = (err && typeof err.message === 'string' && err.message.trim())
          ? err.message.trim()
          : 'Could not complete this action. Please try again.';
      } finally {
        render();
      }
    }
  });
  return { render(next) { rows = next; render(); } };
}
