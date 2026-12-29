import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');

function read(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function hexToRgb(hex) {
  const clean = hex.trim().replace(/^#/, '');
  assert.match(clean, /^[0-9a-fA-F]{6}$/, `Expected 6-digit hex color, got: ${hex}`);
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function rgbChannelsToHex(channelsStr) {
  const parts = channelsStr.trim().split(/\s+/).map(Number);
  assert.equal(parts.length, 3, `Expected 3 RGB channels, got: ${channelsStr}`);
  return '#' + parts.map((n) => n.toString(16).padStart(2, '0')).join('').toUpperCase();
}

function parseRgba(str) {
  const m = str.match(/rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([\d.]+)\s*\)/i);
  assert.ok(m, `Could not parse rgba() color: ${str}`);
  return { rgb: [Number(m[1]), Number(m[2]), Number(m[3])], alpha: Number(m[4]) };
}

function blend(fg, alpha, bg) {
  return fg.map((c, i) => c * alpha + bg[i] * (1 - alpha));
}

function relativeLuminance([r, g, b]) {
  const [rs, gs, bs] = [r, g, b].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * rs + 0.7152 * gs + 0.0722 * bs;
}

function contrastRatio(rgb1, rgb2) {
  const l1 = relativeLuminance(rgb1);
  const l2 = relativeLuminance(rgb2);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function parsePaletteBlock(themeSrc, blockName) {
  const re = new RegExp(`${blockName}:\\s*\\{([\\s\\S]*?)\\n\\s*\\},`);
  const match = themeSrc.match(re);
  assert.ok(match, `Could not locate palette.${blockName} in expo/lib/theme.ts`);
  const tokens = {};
  for (const m of match[1].matchAll(/(\w+):\s*"(#[0-9A-Fa-f]{6})"/g)) {
    tokens[m[1]] = m[2].toUpperCase();
  }
  return tokens;
}

function parseCssBlock(cssSrc, selectorRegex) {
  const match = cssSrc.match(selectorRegex);
  assert.ok(match, `Could not locate CSS block matching ${selectorRegex}`);
  const vars = {};
  for (const m of match[1].matchAll(/--([a-z-]+):\s*(\d+\s+\d+\s+\d+)\s*;/g)) {
    vars[m[1]] = rgbChannelsToHex(m[2]);
  }
  return vars;
}

test('dark theme separates --muted from --card in theme.ts and global.css and SegmentedControl active pill meets 3.0:1', () => {
  const themeSrc = read('expo/lib/theme.ts');
  const cssSrc = read('expo/global.css');
  const segSrc = read('expo/components/native/SegmentedControl.tsx');

  const darkPalette = parsePaletteBlock(themeSrc, 'dark');
  const darkCss = parseCssBlock(cssSrc, /\.dark:root\s*\{([\s\S]*?)\}/);

  assert.equal(darkPalette.card, darkCss.card, 'dark --card must match between theme.ts and global.css');
  assert.equal(darkPalette.muted, darkCss.muted, 'dark --muted must match between theme.ts and global.css');
  assert.notEqual(
    darkPalette.card,
    darkPalette.muted,
    `dark --card (${darkPalette.card}) and --muted (${darkPalette.muted}) must not be identical`
  );

  const selectedLine = segSrc.match(/selected\s*(?:\?|&&)\s*["']([^"']*bg-card[^"']*)["']/);
  assert.ok(selectedLine, 'SegmentedControl selected state must apply bg-card');
  const borderMatch = selectedLine[1].match(/border-foreground\/(\d+)/);
  assert.ok(
    borderMatch,
    `SegmentedControl selected pill must include a high-contrast border-foreground/<alpha>, got: ${selectedLine[1]}`
  );
  const borderAlpha = Number(borderMatch[1]) / 100;
  const darkFg = hexToRgb(darkPalette.foreground);
  const darkMuted = hexToRgb(darkPalette.muted);
  const blendedBorder = blend(darkFg, borderAlpha, darkMuted);
  const ratio = contrastRatio(blendedBorder, darkMuted);
  assert.ok(
    ratio >= 3.0,
    `SegmentedControl dark active pill border contrast (${ratio.toFixed(2)}:1) must be >= 3.0:1`
  );
});

test('LogoMark respects explicit onNight={false} in dark mode and Signature adapts when TopBar uses default onNight', () => {
  const logoSrc = read('expo/components/logo-gallery.tsx');
  const brandSrc = read('expo/components/brand.tsx');
  const decisionsSrc = read('expo/app/admin/decisions.tsx');

  const sigMatch = logoSrc.match(/export function LogoMark\(\{([^}]*)\}/);
  assert.ok(sigMatch, 'Could not find LogoMark function signature');
  assert.doesNotMatch(
    sigMatch[1],
    /onNight\s*=\s*false/,
    'LogoMark must not default onNight = false so omitted onNight can fall back to useAppColorScheme()'
  );
  assert.doesNotMatch(
    logoSrc,
    /useAppColorScheme\(\)\s*===\s*["']dark["']\s*\|\|\s*onNight/,
    'LogoMark must not override explicit onNight={false} with || onNight'
  );
  assert.match(
    logoSrc,
    /const dark\s*=\s*onNight\s*\?\?/,
    'LogoMark must resolve dark via nullish coalescing (onNight ?? ...)'
  );

  // Light header preview in decisions.tsx uses #FBF8F4 cream with onNight={false} -> #12080D ink
  assert.match(
    decisionsSrc,
    /backgroundColor:\s*["']#FBF8F4["'][\s\S]*?<LogoMark[^>]*onNight=\{false\}/,
    'decisions.tsx light header preview must pass onNight={false} on #FBF8F4 cream'
  );
  const lightInkMatch = logoSrc.match(/const ink\s*=\s*dark\s*\?\s*["'](#[0-9A-Fa-f]{6})["']\s*:\s*["'](#[0-9A-Fa-f]{6})["']/);
  assert.ok(lightInkMatch, 'Could not find ink colors in LogoMark');
  const creamRatio = contrastRatio(hexToRgb(lightInkMatch[2]), hexToRgb('#FBF8F4'));
  assert.ok(
    creamRatio >= 4.5,
    `Light header preview ink (${lightInkMatch[2]}) on #FBF8F4 cream (${creamRatio.toFixed(2)}:1) must be >= 4.5:1`
  );

  // Signature wraps LogoMark for TopBar (which defaults onNight=false on bg-background)
  assert.match(
    brandSrc,
    /onNight=\{onNight\s*\?\s*true\s*:\s*undefined\}/,
    'Signature must pass onNight={onNight ? true : undefined} so TopBar adapts to dark mode'
  );
});

test('admin decisions pending badge meets WCAG AA 4.5:1 contrast in light and dark modes', () => {
  const themeSrc = read('expo/lib/theme.ts');
  const decisionsSrc = read('expo/app/admin/decisions.tsx');

  const lightPalette = parsePaletteBlock(themeSrc, 'light');
  const darkPalette = parsePaletteBlock(themeSrc, 'dark');

  assert.match(
    decisionsSrc,
    /pending === 0 \? ["']#1F6E43["'] : colors\.primary[\s\S]*?style=\{\{\s*color:\s*pending === 0 \? ["']#FFFFFF["'] : colors\.primaryForeground\s*\}\}/,
    'decisions.tsx pending badge must use colors.primaryForeground when pending > 0'
  );

  const readyRatio = contrastRatio(hexToRgb('#FFFFFF'), hexToRgb('#1F6E43'));
  const darkPendingRatio = contrastRatio(hexToRgb(darkPalette.primaryForeground), hexToRgb(darkPalette.primary));
  const lightPendingRatio = contrastRatio(hexToRgb(lightPalette.primaryForeground), hexToRgb(lightPalette.primary));

  assert.ok(readyRatio >= 4.5, `Ready badge contrast (${readyRatio.toFixed(2)}:1) must be >= 4.5:1`);
  assert.ok(darkPendingRatio >= 4.5, `Dark pending badge contrast (${darkPendingRatio.toFixed(2)}:1) must be >= 4.5:1`);
  assert.ok(lightPendingRatio >= 4.5, `Light pending badge contrast (${lightPendingRatio.toFixed(2)}:1) must be >= 4.5:1`);
});

test('dark-mode FloatingTabBar active 11px web tab label meets WCAG AA 4.5:1 contrast', () => {
  const tabBarSrc = read('expo/components/floating-tab-bar.web.tsx');

  const glassMatch = tabBarSrc.match(/backgroundColor:\s*dark\s*\?\s*["'](rgba\([^"']+\))["']/);
  assert.ok(glassMatch, 'Could not find dark glass backgroundColor in floating-tab-bar.web.tsx');
  const glass = parseRgba(glassMatch[1]);

  const pillMatch = tabBarSrc.match(/backgroundColor:\s*focused[\s\S]*?\?\s*dark[\s\S]*?\?\s*["'](rgba\([^"']+\))["']/);
  assert.ok(pillMatch, 'Could not find dark focused pill backgroundColor in floating-tab-bar.web.tsx');
  const pill = parseRgba(pillMatch[1]);

  const darkTintMatch = tabBarSrc.match(/["'](#FF9ECF|#[0-9A-Fa-f]{6})["']/);
  assert.ok(
    tabBarSrc.includes('#FF9ECF'),
    'floating-tab-bar.web.tsx must use high-contrast dark active tint #FF9ECF'
  );
  const activeRgb = hexToRgb('#FF9ECF');

  // Verify over both dark (#000000) and worst-case bright (#FFFFFF) scrolled content behind the translucent bar
  for (const [name, backdrop] of [
    ['#000000', [0, 0, 0]],
    ['#FFFFFF', [255, 255, 255]],
  ]) {
    const capsuleSurface = blend(glass.rgb, glass.alpha, backdrop);
    const activePillSurface = blend(pill.rgb, pill.alpha, capsuleSurface);
    const ratio = contrastRatio(activeRgb, activePillSurface);
    assert.ok(
      ratio >= 4.5,
      `Dark FloatingTabBar active label (#FF9ECF) on pill over ${name} (${ratio.toFixed(2)}:1) must be >= 4.5:1`
    );
  }
  assert.ok(darkTintMatch);
});

test('Input and Toggle unchecked borders meet WCAG 2.2 SC 1.4.11 (3.0:1) in light and dark modes', () => {
  const themeSrc = read('expo/lib/theme.ts');
  const inputSrc = read('expo/components/ui/Input.tsx');
  const toggleSrc = read('expo/components/native/Toggle.tsx');

  const lightPalette = parsePaletteBlock(themeSrc, 'light');
  const darkPalette = parsePaletteBlock(themeSrc, 'dark');

  // Input border
  const inputBorderMatch = inputSrc.match(/border-foreground\/(\d+)/);
  assert.ok(inputBorderMatch, 'Could not find border-foreground/<alpha> in Input.tsx');
  const inputAlpha = Number(inputBorderMatch[1]) / 100;

  const lightInputBorder = blend(hexToRgb(lightPalette.foreground), inputAlpha, hexToRgb(lightPalette.input));
  const darkInputBorder = blend(hexToRgb(darkPalette.foreground), inputAlpha, hexToRgb(darkPalette.input));

  const lightInputRatio = contrastRatio(lightInputBorder, hexToRgb(lightPalette.input));
  const darkInputRatio = contrastRatio(darkInputBorder, hexToRgb(darkPalette.input));
  assert.ok(lightInputRatio >= 3.0, `Light Input border contrast (${lightInputRatio.toFixed(2)}:1) must be >= 3.0:1`);
  assert.ok(darkInputRatio >= 3.0, `Dark Input border contrast (${darkInputRatio.toFixed(2)}:1) must be >= 3.0:1`);

  // Toggle offBorder
  const toggleBorderMatch = toggleSrc.match(
    /const offBorder\s*=\s*dark\s*\?\s*["'](rgba\([^"']+\))["']\s*:\s*["'](rgba\([^"']+\))["']/
  );
  assert.ok(toggleBorderMatch, 'Could not find offBorder rgba() values in Toggle.tsx');
  const darkOffBorder = parseRgba(toggleBorderMatch[1]);
  const lightOffBorder = parseRgba(toggleBorderMatch[2]);

  const darkToggleVsCard = contrastRatio(
    blend(darkOffBorder.rgb, darkOffBorder.alpha, hexToRgb(darkPalette.card)),
    hexToRgb(darkPalette.card)
  );
  const lightToggleVsCard = contrastRatio(
    blend(lightOffBorder.rgb, lightOffBorder.alpha, hexToRgb(lightPalette.card)),
    hexToRgb(lightPalette.card)
  );
  const lightToggleVsBg = contrastRatio(
    blend(lightOffBorder.rgb, lightOffBorder.alpha, hexToRgb(lightPalette.background)),
    hexToRgb(lightPalette.background)
  );

  assert.ok(darkToggleVsCard >= 3.0, `Dark Toggle offBorder vs card (${darkToggleVsCard.toFixed(2)}:1) must be >= 3.0:1`);
  assert.ok(lightToggleVsCard >= 3.0, `Light Toggle offBorder vs card (${lightToggleVsCard.toFixed(2)}:1) must be >= 3.0:1`);
  assert.ok(lightToggleVsBg >= 3.0, `Light Toggle offBorder vs bg (${lightToggleVsBg.toFixed(2)}:1) must be >= 3.0:1`);
});

test(
  'optional: protected top-bar.tsx and book.tsx contrast fixes (enable with CHECK_PROTECTED_CONTRAST=1 after approval)',
  { skip: process.env.CHECK_PROTECTED_CONTRAST !== '1' },
  () => {
    const topBarSrc = read('expo/components/top-bar.tsx');
    const bookSrc = read('expo/app/book.tsx');

    assert.doesNotMatch(
      topBarSrc,
      /badge:\s*pendingDecisionsCount > 0 \? `\$\{pendingDecisionsCount\} left` : ["']Ready["']/,
      'top-bar.tsx should omit badge when pendingDecisionsCount === 0 (Unslop Rule 6)'
    );
    const bookBorderMatch = bookSrc.match(/selected \? ["']border-primary bg-primary["'] : ["']border-foreground\/(\d+)["']/);
    assert.ok(bookBorderMatch && Number(bookBorderMatch[1]) >= 60, 'book.tsx unchecked border should be >= border-foreground/60');
  }
);
