// site_settings.services_json is an ordered array. Older menus can omit newer defaults.
export function inMenuOrder(items, saved) {
  const rank = new Map(saved.map(({ key }, i) => [key, i]));
  return items.sort((a, b) => (rank.get(a.key) ?? saved.length) - (rank.get(b.key) ?? saved.length));
}

export function orderControls(name) {
  return `<div class="svc-order">
    <span class="svc-grip" title="Drag to reorder" aria-hidden="true">
      <svg width="20" height="24" viewBox="0 0 20 24" fill="currentColor">
        <circle cx="6" cy="5" r="2"/><circle cx="14" cy="5" r="2"/>
        <circle cx="6" cy="12" r="2"/><circle cx="14" cy="12" r="2"/>
        <circle cx="6" cy="19" r="2"/><circle cx="14" cy="19" r="2"/>
      </svg>
    </span>
    <b>${name}</b>
    ${['up','down'].map(dir => `<button type="button" data-move="${dir}" aria-label="Move ${name} ${dir}">
      <svg aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
        <path d="M10 16V4m-6 6 6-6 6 6"/>
      </svg>
    </button>`).join('')}
  </div>`;
}

// Keep the same field nodes while moving, including focus and unsaved edits.
export function wireServiceOrder(list, onMove) {
  let drag;
  const cards = () => Array.from(list.children);
  const move = (row, to, focus) => {
    const rows = cards(), from = rows.indexOf(row);
    if (from < 0 || to < 0 || to >= rows.length || to === from) return;
    if (from < to) rows[to].after(row);
    else rows[to].before(row);
    cards().forEach((el, i) => {
      el.querySelector('[data-move="up"]').disabled = !i;
      el.querySelector('[data-move="down"]').disabled = i === rows.length - 1;
    });
    onMove(from, to);
    if (focus) {
      const next = focus.disabled ? row.querySelector('[data-move]:enabled') : focus;
      next.focus({ preventScroll: true });
      next.scrollIntoView({ block: 'nearest' });
    }
  };
  list.addEventListener('click', e => {
    const button = e.target.closest('[data-move]');
    if (drag || !button) return;
    const row = button.closest('.svc-edit');
    move(row, cards().indexOf(row) + (button.dataset.move === 'up' ? -1 : 1), button);
  });
  function track() {
    const { row, y } = drag;
    const edge = 90;
    const dy = y < edge ? y - edge : Math.max(0, y - innerHeight + edge);
    if (dy && drag.moved) window.scrollBy({ top: Math.max(-18, Math.min(18, dy / 4)), behavior: 'instant' });
    const others = cards().filter(el => el !== row);
    const before = others.find(el => {
      const box = el.getBoundingClientRect();
      return y < box.top + Math.min(60, box.height / 2);
    });
    const to = before ? others.indexOf(before) : others.length;
    if (drag.to !== to) {
      drag.indicator?.classList.remove('drop-before', 'drop-after');
      drag.to = to;
      if (to !== cards().indexOf(row)) {
        const down = to > cards().indexOf(row);
        drag.indicator = down ? others[to - 1] : before;
        drag.indicator.classList.add(down ? 'drop-after' : 'drop-before');
      }
    }
    drag.frame = requestAnimationFrame(track);
  }
  function finish(commit) {
    if (!drag) return;
    const { row, to, indicator, frame, grip, id } = drag;
    drag = null;
    cancelAnimationFrame(frame);
    row.classList.remove('is-dragging');
    indicator?.classList.remove('drop-before', 'drop-after');
    if (grip.hasPointerCapture(id)) grip.releasePointerCapture(id);
    if (commit && row.parentElement === list) move(row, to);
  }
  list.addEventListener('pointerdown', e => {
    const grip = e.target.closest('.svc-grip');
    if (!grip || drag || !e.isPrimary || e.button !== 0) return;
    e.preventDefault();
    const row = grip.closest('.svc-edit');
    grip.setPointerCapture(e.pointerId);
    row.classList.add('is-dragging');
    drag = { row, grip, id: e.pointerId, y: e.clientY };
    track();
  });
  list.addEventListener('pointermove', e => {
    if (drag?.id === e.pointerId) {
      drag.y = e.clientY;
      drag.moved = true;
    }
  });
  list.addEventListener('pointerup', e => {
    if (drag?.id !== e.pointerId) return;
    cancelAnimationFrame(drag.frame);
    drag.y = e.clientY;
    track();
    finish(true);
  });
  for (const type of ['pointercancel', 'lostpointercapture']) {
    list.addEventListener(type, e => { if (drag?.id === e.pointerId) finish(false); });
  }
  window.addEventListener('blur', () => finish(false));
  document.addEventListener('keydown', e => { if (e.key === 'Escape') finish(false); });
}
