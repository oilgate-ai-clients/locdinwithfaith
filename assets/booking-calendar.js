// All appointment dates and times use the studio timezone, irrespective of device timezone.
export const phoenixDate = (value = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Phoenix', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(value));
export const appointmentIso = (day, time) => `${day}T${time}:00-07:00`;

export function durationMinutes(text, fallback = 120) {
  const value = String(text || '').toLowerCase();
  const hours = Number(value.match(/(\d+(?:\.\d+)?)\s*h/)?.[1] || 0);
  const mins = [...value.matchAll(/(\d+)\s*min/g)].map(m => Number(m[1]));
  return hours * 60 + (mins.length ? Math.max(...mins) : 0) || fallback;
}

export function slotStepMinutes(duration, step) {
  if (Number.isFinite(step) && step > 0) return step;
  return duration >= 180 ? 60 : 30;
}

export function availableSlots(day, hours, duration, busy = [], now = Date.now(), step) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day < phoenixDate(now) || !hours || hours.closed || !Number.isFinite(duration) || duration <= 0) return [];
  const stepMin = slotStepMinutes(duration, step);
  const slots = [];
  for (let min = Math.ceil(hours.startMin / stepMin) * stepMin; min + duration <= hours.endMin; min += stepMin) {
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
export const clock = minutes => new Date(Date.UTC(2000, 0, 1, 0, minutes)).toLocaleTimeString('en-US', { timeZone: 'UTC', hour: 'numeric', minute: '2-digit' });
export const dayOfWeek = day => new Date(`${day}T12:00:00Z`).getUTCDay();

export function slotPeriod(minutes) {
  if (minutes < 720) return 'morning';
  if (minutes < 1020) return 'afternoon';
  return 'evening';
}

export function openSlots(day, hours, duration, busy = [], now = Date.now(), step) {
  return availableSlots(day, hours, duration, busy.map(b => ({ start: b.starts_at, end: b.ends_at })), now, step)
    .map(time => {
      const minutes = Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
      return { time, label: clock(minutes), minutes, period: slotPeriod(minutes) };
    });
}

const PERIOD_META = [
  { key: 'morning', label: 'Morning' },
  { key: 'afternoon', label: 'Afternoon' },
  { key: 'evening', label: 'Evening' }
];

export function groupSlotsByPeriod(slots = []) {
  return PERIOD_META
    .map(meta => ({ ...meta, slots: slots.filter(s => (s.period || slotPeriod(s.minutes)) === meta.key) }))
    .filter(group => group.slots.length > 0);
}

export function formatSelectedDay(day) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(day || ''))) return '';
  return new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', {
    timeZone: 'UTC',
    weekday: 'long',
    month: 'short',
    day: 'numeric'
  });
}

export function shiftMonth(month, amount) {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + amount, 1)).toISOString().slice(0, 7);
}

export function calendarMarkup(month, selected, renderDay, admin = false) {
  const title = new Date(`${month}-01T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'long', year: 'numeric' });
  return `<div class="calendar-heading"><button type="button" class="cal-nav-btn" data-month="-1" aria-label="Previous month" ${!admin && month <= phoenixDate().slice(0, 7) ? 'disabled' : ''}>←</button><h3>${title}</h3><button type="button" class="cal-nav-btn" data-month="1" aria-label="Next month" ${!admin && month >= shiftMonth(phoenixDate().slice(0, 7), 23) ? 'disabled' : ''}>→</button></div><div class="calendar-grid">${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(d => `<span class="calendar-weekday">${d}</span>`).join('')}${monthGrid(month).map(day => day ? renderDay(day, day === selected) : '<span class="calendar-pad" aria-hidden="true"></span>').join('')}</div>`;
}
