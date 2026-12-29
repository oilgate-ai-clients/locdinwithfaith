import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('mobile hamburger trigger (#menubtn) and full-screen drawer (#mnav) are removed', () => {
  const html = read('index.html');
  const previewCss = read('assets/preview.css');
  const dashCss = read('assets/studio-dashboard.css');

  assert.doesNotMatch(html, /\bid=["']menubtn["']/i, 'index.html must not contain #menubtn');
  assert.doesNotMatch(html, /\bid=["']mnav["']/i, 'index.html must not contain #mnav');
  assert.doesNotMatch(html, /\.mnav\b/, 'index.html must not define .mnav CSS rules or selectors');
  assert.doesNotMatch(html, /\.menu-btn\b/, 'index.html must not define .menu-btn CSS rules');
  assert.doesNotMatch(previewCss, /\.mnav\b/, 'assets/preview.css must not define .mnav rules');
  assert.doesNotMatch(previewCss, /\.menu-btn\b/, 'assets/preview.css must not define .menu-btn rules');
  assert.doesNotMatch(dashCss, /\.mnav\b/, 'assets/studio-dashboard.css must not define .mnav rules');
});

test('primary navigation (.snav) is always visible as a scrollable tab bar with overflow-only chevrons', () => {
  const html = read('index.html');
  const previewCss = read('assets/preview.css');

  assert.doesNotMatch(
    html,
    /\.snav\s*\{[^}]*display\s*:\s*none/i,
    'index.html inline styles must not hide .snav on mobile'
  );
  assert.match(html, /class=["']snav-wrap["']/, 'index.html must wrap .snav in .snav-wrap');
  assert.match(
    html,
    /<button[^>]*class=["'][^"']*snav-chev-prev[^"']*["'][^>]*\bhidden\b/,
    'left scroll chevron must be hidden by default'
  );
  assert.match(
    html,
    /<button[^>]*class=["'][^"']*snav-chev-next[^"']*["'][^>]*\bhidden\b/,
    'right scroll chevron must be hidden by default'
  );
  assert.match(previewCss, /\.site-h\s+\.snav\s*\{[^}]*overflow-x\s*:\s*auto/s, 'preview.css must allow horizontal scrolling on .snav');
  assert.match(previewCss, /\.site-h\s+\.snav\s+a\s*\{[^}]*min-height\s*:\s*44px/s, 'preview.css must enforce >=44px tap targets on .snav links');
});

test('account menu in assets/studio.js supports WAI-ARIA Menu Button keyboard navigation', () => {
  const studioJs = read('assets/studio.js');
  const start = studioJs.indexOf('function getVisibleMenuItems(');
  const end = studioJs.indexOf('/* ---------------- Route Listener ---------------- */');
  assert.ok(start !== -1, 'assets/studio.js must define getVisibleMenuItems()');
  assert.ok(end > start, 'account menu block must precede Route Listener');

  const block = studioJs.slice(start, end);
  assert.match(block, /\[role="menuitem"\]/, 'must query role="menuitem" items');
  assert.match(block, /ArrowDown/, 'must handle ArrowDown navigation');
  assert.match(block, /ArrowUp/, 'must handle ArrowUp navigation');
  assert.match(block, /Home/, 'must handle Home key navigation');
  assert.match(block, /End/, 'must handle End key navigation');
  assert.match(block, /Escape/, 'must handle Escape key to close and restore focus');
  assert.match(block, /Tab/, 'must handle Tab key to close menu cleanly');
});
