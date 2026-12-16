// Loc'd In with Faith — Logo-driven favicon + app icon engine.
// Derives a crisp icon (mark + palette) from whichever of the 24 logos is active,
// renders 16/32/48/180/192/512 PNGs on canvas, and swaps the page's icon links.
// Runs on every `faith-logo-change` (fired by logos.js apply()).
(function () {
  'use strict';

  const MARKS = {
    spark: { w: 24, h: 24, d: 'M12 1.5c.8 6.4 3.1 8.7 9.5 9.5-6.4.8-8.7 3.1-9.5 9.5-.8-6.4-3.1-8.7-9.5-9.5 6.4-.8 8.7-3.1 9.5-9.5z', mode: 'fill' },
    heart: { w: 24, h: 24, d: 'M12 20.5C7 16.5 3.2 12.8 3.2 8.6A4.7 4.7 0 0 1 7.9 3.9c1.9 0 3.4 1 4.1 2.4.7-1.4 2.2-2.4 4.1-2.4a4.7 4.7 0 0 1 4.7 4.7c0 4.2-3.8 7.9-8.8 11.9z', mode: 'fill' },
    bow: { w: 48, h: 30, d: 'M24 13.5C18.5 5 6.5 1 3.2 6.2.6 10.4 4.8 17.6 24 15.2zM24 13.5C29.5 5 41.5 1 44.8 6.2c2.6 4.2-1.6 11.4-20.8 9z', mode: 'fill', knot: true },
    crown: { w: 28, h: 18, d: 'M3 14.5 5 5l6 4.5L14 3l3 6.5L23 5l2 9.5z', mode: 'stroke' },
    loc: { w: 28, h: 28, d: 'M9 4c4 3 4 7 0 10s-4 7 0 10M19 4c-4 3-4 7 0 10s4 7 0 10M14 3v22', mode: 'stroke' }
  };
  const MARK_CLASSES = [
    ['spark', 'fl-spark'],
    ['heart', 'fl-heart'],
    ['bow', 'fl-bow'],
    ['crown', 'fl-crown'],
    ['loc', 'fl-loc']
  ];
  const COLORS = {
    night: '#0A080A',
    char: '#1D151B',
    pink: '#FF6BB5',
    bright: '#FF86C4',
    chrome: '#FF9ECE',
    soft: '#F8B8C8',
    pale: '#FFE3EE',
    ink: '#12080D'
  };
  const cache = new Map();

  function logos() { return (window.FAITH_LOGOS || []); }
  function findLogo(id) {
    const list = logos();
    return list.find(l => l.id === id) || list[0] || null;
  }

  // Build an icon spec from the logo's own markup: its first glyph, its tone, and any monogram letters.
  function specFor(id) {
    const logo = findLogo(id);
    const html = logo && typeof logo.render === 'function' ? String(logo.render()) : '';
    let mark = 'mono';
    let best = Infinity;
    MARK_CLASSES.forEach(([key, cls]) => {
      const at = html.indexOf(cls);
      if (at !== -1 && at < best) { best = at; mark = key; }
    });
    let letters = 'F';
    const mono = html.match(/class="fl-(?:seal|diamond)"[^>]*>(?:<span>)?([^<]{1,3})</);
    if (mono && mono[1].trim()) letters = mono[1].trim().slice(0, 2);
    const solid = /fl-foil-box|fl-solid-bar|fl-mark-round|fl-tag-bar/.test(html);
    let tone = 'chrome';
    if (/fl-pink-soft|fl-stamp-box/.test(html)) tone = 'soft';
    else if (/fl-pink-glow|fl-pink-bright/.test(html)) tone = 'bright';
    return { id: logo ? logo.id : String(id || ''), name: logo ? logo.name : '', mark, letters, solid, tone };
  }

  function roundRect(g, x, y, w, h, r) {
    g.beginPath();
    g.moveTo(x + r, y);
    g.arcTo(x + w, y, x + w, y + h, r);
    g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r);
    g.arcTo(x, y, x + w, y, r);
    g.closePath();
  }

  function markPaint(g, size, spec) {
    if (spec.solid) return COLORS.ink;
    const grad = g.createLinearGradient(0, size * 0.18, 0, size * 0.82);
    if (spec.tone === 'soft') {
      grad.addColorStop(0, COLORS.pale); grad.addColorStop(1, COLORS.soft);
    } else if (spec.tone === 'bright') {
      grad.addColorStop(0, COLORS.chrome); grad.addColorStop(1, COLORS.pink);
    } else {
      grad.addColorStop(0, COLORS.pale); grad.addColorStop(0.48, COLORS.bright); grad.addColorStop(1, '#F8B4C4');
    }
    return grad;
  }

  // Draw one icon. Small sizes get rounded corners and a bolder mark; app sizes are full-bleed (iOS/Android round them).
  function draw(id, size) {
    const spec = specFor(id);
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const g = c.getContext('2d');
    const small = size <= 48;
    const radius = small ? size * 0.2 : 0;

    roundRect(g, 0, 0, size, size, radius);
    g.save();
    g.clip();
    if (spec.solid) {
      const bg = g.createLinearGradient(0, 0, size, size);
      bg.addColorStop(0, COLORS.chrome); bg.addColorStop(0.55, COLORS.pink); bg.addColorStop(1, COLORS.soft);
      g.fillStyle = bg;
      g.fillRect(0, 0, size, size);
    } else {
      g.fillStyle = COLORS.night;
      g.fillRect(0, 0, size, size);
      const glow = g.createRadialGradient(size * 0.7, size * 0.22, 0, size * 0.7, size * 0.22, size * 0.85);
      glow.addColorStop(0, 'rgba(255,107,181,0.38)');
      glow.addColorStop(1, 'rgba(255,107,181,0)');
      g.fillStyle = glow;
      g.fillRect(0, 0, size, size);
    }
    g.restore();

    if (!small && !spec.solid) {
      g.strokeStyle = 'rgba(255,134,196,0.42)';
      g.lineWidth = Math.max(2, size * 0.016);
      roundRect(g, size * 0.06, size * 0.06, size * 0.88, size * 0.88, size * 0.18);
      g.stroke();
    }

    const paint = markPaint(g, size, spec);
    if (spec.mark === 'mono') {
      const fontPx = Math.round(size * (spec.letters.length > 1 ? 0.5 : 0.72));
      g.fillStyle = paint;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.font = `italic 700 ${fontPx}px "Cormorant", "Cormorant Garamond", Georgia, serif`;
      g.fillText(spec.letters, size / 2, size * 0.53);
      return c;
    }

    const m = MARKS[spec.mark];
    const fill = small ? 0.8 : 0.6;
    const scale = (size * fill) / Math.max(m.w, m.h);
    const ox = (size - m.w * scale) / 2;
    const oy = (size - m.h * scale) / 2;
    g.save();
    g.translate(ox, oy);
    g.scale(scale, scale);
    const p = new Path2D(m.d);
    if (m.mode === 'fill') {
      g.fillStyle = paint;
      g.fill(p);
      if (m.knot) {
        g.beginPath();
        g.ellipse(24, 14.3, 3.4, 3, 0, 0, Math.PI * 2);
        g.fill();
      }
    } else {
      g.strokeStyle = paint;
      g.lineCap = 'round';
      g.lineJoin = 'round';
      g.lineWidth = small ? 3.2 : 2.2;
      g.stroke(p);
    }
    g.restore();
    return c;
  }

  function dataUrl(id, size) {
    const key = `${id}|${size}`;
    if (cache.has(key)) return cache.get(key);
    let url = '';
    try { url = draw(id, size).toDataURL('image/png'); } catch { url = ''; }
    if (url) cache.set(key, url);
    return url;
  }

  function blob(id, size) {
    return new Promise(resolve => {
      try { draw(id, size).toBlob(b => resolve(b), 'image/png'); } catch { resolve(null); }
    });
  }

  function ensureLink(idAttr, rel, sizes, type) {
    let el = document.getElementById(idAttr);
    if (!el) {
      el = document.createElement('link');
      el.id = idAttr;
      el.rel = rel;
      if (sizes) el.setAttribute('sizes', sizes);
      if (type) el.type = type;
      document.head.appendChild(el);
    }
    return el;
  }

  const STATIC_SIGNATURE_ICONS = {
    u16: 'assets/icons/favicon-16.png?v=r21-20261216',
    u32: 'assets/icons/favicon-32.png?v=r21-20261216',
    u180: 'assets/icons/apple-touch-icon.png?v=r21-20261216',
    u192: 'assets/icons/icon-192.png?v=r21-20261216',
    u512: 'assets/icons/icon-512.png?v=r21-20261216'
  };

  let currentId = '';
  let manifestUrl = '';
  function apply(id) {
    const spec = specFor(id);
    if (!spec.id) return null;
    currentId = spec.id;
    const isSig = spec.id === 'faith-studio-signature';
    const u32 = isSig ? STATIC_SIGNATURE_ICONS.u32 : dataUrl(spec.id, 32);
    const u16 = isSig ? STATIC_SIGNATURE_ICONS.u16 : dataUrl(spec.id, 16);
    const u180 = isSig ? STATIC_SIGNATURE_ICONS.u180 : dataUrl(spec.id, 180);
    if (u32) ensureLink('faith-icon-32', 'icon', '32x32', 'image/png').href = u32;
    if (u16) ensureLink('faith-icon-16', 'icon', '16x16', 'image/png').href = u16;
    const hosted = window.FAITH_BRAND_ICON_URLS;
    const apple = ensureLink('faith-apple-icon', 'apple-touch-icon', '180x180');
    if (hosted && hosted.logo === spec.id && hosted.u180) apple.href = hosted.u180;
    else if (u180) apple.href = u180;
    const manifest = document.querySelector('link[rel="manifest"]');
    if (manifest) {
      const icons = [192, 512].map(size => ({
        src: isSig
          ? new URL(STATIC_SIGNATURE_ICONS['u' + size], location.origin + '/').href
          : (hosted && hosted.logo === spec.id && hosted['u' + size] || dataUrl(spec.id, size)),
        sizes: `${size}x${size}`, type: 'image/png', purpose: 'any'
      }));
      const nextUrl = URL.createObjectURL(new Blob([JSON.stringify({
        id: location.origin + '/', name: "Loc'd In with Faith", short_name: "Loc'd In",
        start_url: location.origin + '/', scope: location.origin + '/', display: 'standalone',
        background_color: COLORS.night, theme_color: COLORS.night, icons
      })], { type: 'application/manifest+json' }));
      manifest.href = nextUrl;
      if (manifestUrl) URL.revokeObjectURL(manifestUrl);
      manifestUrl = nextUrl;
    }
    document.documentElement.dataset.faithIcon = spec.id;
    window.dispatchEvent(new CustomEvent('faith-icon-change', { detail: { id: spec.id, mark: spec.mark } }));
    return spec;
  }

  function previewHtml(id) {
    const isSig = id === 'faith-studio-signature';
    const a = isSig ? STATIC_SIGNATURE_ICONS.u16 : dataUrl(id, 16);
    const b = isSig ? STATIC_SIGNATURE_ICONS.u32 : dataUrl(id, 32);
    const c = isSig ? STATIC_SIGNATURE_ICONS.u180 : dataUrl(id, 180);
    return `<span class="icon-prev"><img src="${a}" width="16" height="16" alt="16px browser tab icon"><small>16</small></span>` +
      `<span class="icon-prev"><img src="${b}" width="32" height="32" alt="32px browser tab icon"><small>32</small></span>` +
      `<span class="icon-prev icon-prev-app"><img src="${c}" width="60" height="60" alt="Phone home-screen icon"><small>180 · phone</small></span>`;
  }

  window.FAITH_ICON_API = {
    specFor,
    dataUrl,
    blob,
    apply,
    previewHtml,
    refresh: () => apply(currentId || (window.FAITH_LOGO_API && window.FAITH_LOGO_API.getActiveId()) || 'faith-studio-signature'),
    get currentId() { return currentId; }
  };

  window.addEventListener('faith-logo-change', e => apply(e?.detail?.id));

  function boot() {
    const id = window.FAITH_ACTIVE_LOGO || (window.FAITH_LOGO_API && window.FAITH_LOGO_API.getActiveId()) || 'faith-studio-signature';
    apply(id);
    // Cormorant may finish loading after first paint; redraw monogram icons once fonts are ready.
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => {
        if (specFor(currentId).mark === 'mono') {
          [...cache.keys()].filter(k => k.startsWith(currentId + '|')).forEach(k => cache.delete(k));
          apply(currentId);
        }
      }).catch(() => {});
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
