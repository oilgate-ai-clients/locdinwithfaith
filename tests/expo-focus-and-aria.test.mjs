import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');

function read(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function relativeLuminance(r, g, b) {
  const [rs, gs, bs] = [r, g, b].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * rs + 0.7152 * gs + 0.0722 * bs;
}

function contrastRatio(rgbA, rgbB) {
  const l1 = relativeLuminance(...rgbA);
  const l2 = relativeLuminance(...rgbB);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function parseHex(hex) {
  const clean = hex.replace('#', '');
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function parseCssRgbVar(css, blockRegex, varName) {
  const blockMatch = css.match(blockRegex);
  assert.ok(blockMatch, `Expected CSS block matching ${blockRegex}`);
  const varMatch = blockMatch[1].match(new RegExp(`${varName}\\s*:\\s*(\\d+)\\s+(\\d+)\\s+(\\d+)`));
  assert.ok(varMatch, `Expected ${varName} inside CSS block`);
  return [Number(varMatch[1]), Number(varMatch[2]), Number(varMatch[3])];
}

test('expo/global.css defines unified high-contrast :focus-visible rings without suppressing them', () => {
  const css = read('expo/global.css');

  // Must not suppress :focus-visible with outline: none or box-shadow: none
  assert.doesNotMatch(
    css,
    /\[role="tab"\]:focus-visible[^{]*\{[^}]*outline\s*:\s*none/is,
    'expo/global.css must not suppress :focus-visible outline on [role="tab"]'
  );
  assert.doesNotMatch(
    css,
    /\.faith-avatar-btn:focus-visible[^{]*\{[^}]*(outline\s*:\s*none|box-shadow\s*:\s*none)/is,
    'expo/global.css must not suppress :focus-visible outline or box-shadow on .faith-avatar-btn'
  );

  // Must not use the low-contrast 0.55-alpha pink focus shadow
  assert.doesNotMatch(
    css,
    /rgba\(\s*255\s*,\s*107\s*,\s*181\s*,\s*0\.55\s*\)/,
    'expo/global.css must not use low-contrast rgba(255, 107, 181, 0.55) focus shadow'
  );

  // Must define :focus-visible outline for all required interactive roles and .faith-avatar-btn
  const requiredSelectors = [
    '[role="tab"]:focus-visible',
    '[role="switch"]:focus-visible',
    '[role="radio"]:focus-visible',
    '[role="checkbox"]:focus-visible',
    '[role="button"]:focus-visible',
    '[role="link"]:focus-visible',
    '[role="menuitem"]:focus-visible',
    '.faith-avatar-btn:focus-visible',
  ];

  // Match the light-mode :focus-visible rule block
  const lightRule = css.match(
    /(\[role="tab"\]:focus-visible[\s\S]*?\.faith-avatar-btn:focus-visible)\s*\{([^}]*)\}/
  );
  assert.ok(lightRule, 'expo/global.css must define a unified :focus-visible rule for interactive roles and .faith-avatar-btn');
  for (const sel of requiredSelectors) {
    assert.ok(lightRule[1].includes(sel), `Unified :focus-visible rule must include ${sel}`);
  }
  assert.match(
    lightRule[2],
    /outline\s*:\s*2px\s+solid\s+rgb\(var\(--primary\)\)/i,
    'Light-mode :focus-visible rule must use outline: 2px solid rgb(var(--primary))'
  );
  assert.match(
    lightRule[2],
    /outline-offset\s*:\s*2px/i,
    'Light-mode :focus-visible rule must set outline-offset: 2px'
  );

  // Verify light-mode contrast >= 3.0:1 against light background and card
  const lightPrimary = parseCssRgbVar(css, /:root\s*\{([^}]*)\}/, '--primary');
  const lightBg = parseCssRgbVar(css, /:root\s*\{([^}]*)\}/, '--background');
  const lightCard = parseCssRgbVar(css, /:root\s*\{([^}]*)\}/, '--card');
  assert.ok(
    contrastRatio(lightPrimary, lightBg) >= 3.0,
    `Light focus ring contrast vs background must be >= 3.0:1 (got ${contrastRatio(lightPrimary, lightBg).toFixed(2)})`
  );
  assert.ok(
    contrastRatio(lightPrimary, lightCard) >= 3.0,
    `Light focus ring contrast vs card must be >= 3.0:1 (got ${contrastRatio(lightPrimary, lightCard).toFixed(2)})`
  );

  // Verify dark-mode :focus-visible rule exists with >= 3.0:1 contrast
  const darkRule = css.match(
    /(\.dark\s+\[role="tab"\]:focus-visible[\s\S]*?\.dark\s+\.faith-avatar-btn:focus-visible)\s*\{([^}]*)\}/
  );
  assert.ok(darkRule, 'expo/global.css must define a dark-mode :focus-visible rule');
  const darkColorMatch = darkRule[2].match(/outline\s*:\s*2px\s+solid\s+(#[0-9a-fA-F]{6})/i);
  assert.ok(darkColorMatch, 'Dark-mode :focus-visible rule must specify a 2px solid hex outline color');
  const darkRingRgb = parseHex(darkColorMatch[1]);
  const darkBg = parseCssRgbVar(css, /\.dark:root\s*\{([^}]*)\}/, '--background');
  const darkCard = parseCssRgbVar(css, /\.dark:root\s*\{([^}]*)\}/, '--card');
  assert.ok(
    contrastRatio(darkRingRgb, darkBg) >= 3.0,
    `Dark focus ring contrast vs background must be >= 3.0:1 (got ${contrastRatio(darkRingRgb, darkBg).toFixed(2)})`
  );
  assert.ok(
    contrastRatio(darkRingRgb, darkCard) >= 3.0,
    `Dark focus ring contrast vs card must be >= 3.0:1 (got ${contrastRatio(darkRingRgb, darkCard).toFixed(2)})`
  );
});

test('top-bar and admin screens contain no inline NO_FOCUS_BOX or NO_OUTLINE outlineStyle overrides', () => {
  for (const relPath of [
    'expo/components/top-bar.tsx',
    'expo/app/admin/_layout.tsx',
    'expo/app/admin/decisions.tsx',
  ]) {
    const src = read(relPath);
    assert.doesNotMatch(src, /\bNO_FOCUS_BOX\b/, `${relPath} must not define or use NO_FOCUS_BOX`);
    assert.doesNotMatch(src, /\bNO_OUTLINE\b/, `${relPath} must not define or use NO_OUTLINE`);
    assert.doesNotMatch(
      src,
      /outlineStyle\s*:\s*["']none["']/,
      `${relPath} must not set inline outlineStyle: "none"`
    );
  }
});

test('AccountCircle in expo/components/top-bar.tsx renders backdrop as sibling of menu with Escape dismissal', () => {
  const src = read('expo/components/top-bar.tsx');
  const modalMatch = src.match(/<Modal\b[\s\S]*?<\/Modal>/);
  assert.ok(modalMatch, 'AccountCircle must render a Modal');
  const modalSrc = modalMatch[0];

  // Must not wrap accessibilityRole="menu" inside an accessibilityRole="button" backdrop
  assert.doesNotMatch(
    modalSrc,
    /<Pressable[^>]*accessibilityRole="button"[^>]*>[\s\S]*accessibilityRole="menu"/,
    'AccountCircle backdrop must not be an ancestor Pressable with accessibilityRole="button" wrapping the menu'
  );

  // Must render a self-closing sibling backdrop Pressable before the menu View
  assert.match(
    modalSrc,
    /<Pressable[\s\S]*?\/>\s*<View[\s\S]*?accessibilityRole="menu"/,
    'AccountCircle must render the dismiss backdrop as a sibling element before accessibilityRole="menu"'
  );

  // Must handle Escape key dismissal and focus return
  assert.match(src, /Escape/, 'AccountCircle must handle Escape key to dismiss the menu');
  assert.match(src, /\.focus\?\.\(/, 'AccountCircle must return focus to the trigger when dismissed');
});

test('Step 3 date cards and time slot pills in expo/app/book.tsx use radio role and aria-checked inside radiogroups', () => {
  const src = read('expo/app/book.tsx');

  // Extract Step 3 section
  const step3Match = src.match(/<StepHeading number=\{3\}[\s\S]*?<StepHeading number=\{4\}/);
  assert.ok(step3Match, 'Could not locate Step 3 section in expo/app/book.tsx');
  const step3 = step3Match[0];

  // Must not pair aria-selected with button in Step 3
  assert.doesNotMatch(
    step3,
    /aria-selected=/,
    'Step 3 date cards and time slot pills must not use aria-selected'
  );

  // Must have at least two radiogroup wrappers (date cards and time slots)
  const radioGroups = step3.match(/accessibilityRole="radiogroup"/g) ?? [];
  assert.ok(
    radioGroups.length >= 2,
    `Expected at least 2 radiogroup wrappers in Step 3 (date and time), found ${radioGroups.length}`
  );

  // Must have radio role + aria-checked={selected} for both date cards and time slots
  const radioCheckedMatches = step3.match(/accessibilityRole="radio"[\s\S]{0,80}?aria-checked=\{selected\}/g) ?? [];
  assert.ok(
    radioCheckedMatches.length >= 2,
    `Expected both date cards and time slot pills to use accessibilityRole="radio" with aria-checked={selected}, found ${radioCheckedMatches.length}`
  );
});

test('Problem components in admin.tsx and book.tsx render alert role, assertive live region, and non-color cue', () => {
  for (const relPath of ['expo/components/admin.tsx', 'expo/app/book.tsx']) {
    const src = read(relPath);
    const problemMatch = src.match(/function Problem\b[\s\S]*?^\}/m);
    assert.ok(problemMatch, `Could not locate Problem component in ${relPath}`);
    const fn = problemMatch[0];

    assert.match(
      fn,
      /accessibilityRole="alert"/,
      `Problem in ${relPath} must set accessibilityRole="alert"`
    );
    assert.match(
      fn,
      /accessibilityLiveRegion="assertive"/,
      `Problem in ${relPath} must set accessibilityLiveRegion="assertive"`
    );
    assert.ok(
      /SymbolView|SymbolIcon|Error:/.test(fn),
      `Problem in ${relPath} must render a non-color error indicator (warning icon or "Error: " prefix)`
    );
  }
});

test('centered Signature in expo/components/top-bar.tsx is wrapped in an accessible Home link targeting "/"', () => {
  const src = read('expo/components/top-bar.tsx');
  const logoSlotMatch = src.match(/nativeID="faith-header-logo"[\s\S]*?<\/View>/);
  assert.ok(logoSlotMatch, 'Could not locate faith-header-logo slot in expo/components/top-bar.tsx');
  const logoSlot = logoSlotMatch[0];

  assert.match(
    logoSlot,
    /<Pressable[\s\S]*?accessibilityRole="link"[\s\S]*?accessibilityLabel="Loc'd In with Faith, Home"[\s\S]*?onPress=\{\(\)\s*=>\s*router\.(dismissTo|replace)\("\/"\)\}[\s\S]*?<Signature\b/,
    'Centered Signature must be wrapped in a Pressable with accessibilityRole="link", accessibilityLabel="Loc\'d In with Faith, Home", and navigation to "/"'
  );
});
