// All appointment dates and times use the studio timezone, irrespective of device timezone.
export const phoenixDate = (value = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Phoenix', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(value));
export const appointmentIso = (day, time) => `${day}T${time}:00-07:00`;
export function durationMinutes(text, fallback = 120) {
  const value = String(text || '').toLowerCase();
  const hours = Number(value.match(/(\d+(?:\.\d+)?)\s*h/)?.[1] || 0);
  const mins = [...value.matchAll(/(\d+)\s*min/g)].map(m => Number(m[1]));
  return hours * 60 + (mins.length ? Math.max(...mins) : 0) || fallback;
}
export function availableSlots(day, hours, duration, busy = [], now = Date.now()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day < phoenixDate(now) || !hours || hours.closed || !Number.isFinite(duration) || duration <= 0) return [];
  const slots = [];
  for (let min = Math.ceil(hours.startMin / 15) * 15; min + duration <= hours.endMin; min += 15) {
    const time = `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
    const start = Date.parse(appointmentIso(day, time)), end = start + duration * 60000;
    if (start <= now || busy.some(b => start < Date.parse(b.end) && end > Date.parse(b.start))) continue;
    slots.push(time);
  }
  return slots;
}
export function monthGrid(month) {
  const [year, m] = month.split('-').map(Number), first = new Date(Date.UTC(year, m - 1, 1));
  const offset = first.getUTCDay(), count = new Date(Date.UTC(year, m, 0)).getUTCDate();
  return [...Array(offset).fill(null), ...Array.from({ length: count }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`)];
}
export const phoenixISO = appointmentIso;
export const clock = minutes => new Date(Date.UTC(2000, 0, 1, 0, minutes)).toLocaleTimeString('en-US', { timeZone:'UTC', hour:'numeric', minute:'2-digit' });
export const dayOfWeek = day => new Date(`${day}T12:00:00Z`).getUTCDay();
export function openSlots(day, hours, duration, busy = [], now = Date.now()) {
  return availableSlots(day, hours, duration, busy.map(b => ({start:b.starts_at,end:b.ends_at})), now)
    .map(time => ({time,label:clock(Number(time.slice(0,2))*60 + Number(time.slice(3)))}));
}
export function shiftMonth(month, amount) {
  const [y,m] = month.split('-').map(Number);
  return new Date(Date.UTC(y,m-1+amount,1)).toISOString().slice(0,7);
}
export function calendarMarkup(month, selected, renderDay, admin = false) {
  const title = new Date(`${month}-01T12:00:00Z`).toLocaleDateString('en-US',{timeZone:'UTC',month:'long',year:'numeric'});
  return `<div class="calendar-heading"><button type="button" data-month="-1" aria-label="Previous month" ${!admin && month <= phoenixDate().slice(0,7) ? 'disabled' : ''}>←</button><h3>${title}</h3><button type="button" data-month="1" aria-label="Next month" ${!admin && month >= shiftMonth(phoenixDate().slice(0,7),23) ? 'disabled' : ''}>→</button></div><div class="calendar-grid">${['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map(d => `<span class="calendar-weekday">${d}</span>`).join('')}${monthGrid(month).map(day => day ? renderDay(day,day===selected) : '<span></span>').join('')}</div>`;
}
