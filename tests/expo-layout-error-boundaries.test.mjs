import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');

function read(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function walkTsFiles(dir, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      if (ent.name === 'node_modules' || ent.name === 'dist' || ent.name === '.expo') continue;
      walkTsFiles(p, out);
    } else if (/\.(ts|tsx)$/.test(ent.name) && !/\.test\.(ts|tsx)$/.test(ent.name)) {
      out.push(p);
    }
  }
  return out;
}

const LAYOUT_FILES = [
  'expo/app/_layout.tsx',
  'expo/app/(tabs)/_layout.tsx',
  'expo/app/(tabs)/_layout.web.tsx',
  'expo/app/admin/_layout.tsx',
];

test('shared error boundary component exists with pink-on-night tokens, plain copy, and >=44px Retry button', () => {
  const relPath = 'expo/components/error-boundary.tsx';
  assert.ok(fs.existsSync(path.join(ROOT, relPath)), `Missing shared error boundary component: ${relPath}`);
  const src = read(relPath);

  // Exports both Expo Router ErrorBoundary and React class AppErrorBoundary
  assert.match(src, /export\s+function\s+ErrorBoundary\b/, 'Must export Expo Router ErrorBoundary function');
  assert.match(src, /export\s+class\s+AppErrorBoundary\s+extends\s+Component\b/, 'Must export AppErrorBoundary class');
  assert.match(src, /static\s+getDerivedStateFromError\b/, 'AppErrorBoundary must implement getDerivedStateFromError');
  assert.match(src, /componentDidCatch\b/, 'AppErrorBoundary must implement componentDidCatch');

  // Uses pink-on-night design tokens from expo/lib/theme.ts
  assert.match(src, /from\s+["']@\/lib\/theme["']/, 'Must import theme tokens from @/lib/theme');
  assert.match(src, /night\.solid/, 'Must use night.solid (#000000) background');
  assert.match(src, /night\.ink/, 'Must use night.ink (#FFFFFF) foreground text');
  assert.match(src, /night\.pink/, 'Must use night.pink (#FF6BB5) for Retry CTA');
  assert.match(src, /palette\.dark\.card/, 'Must use palette.dark.card (#1D151B) card surface');

  // Retry action and >=44px touch target
  assert.match(src, /accessibilityRole="button"/, 'Retry Pressable must expose button role');
  assert.match(src, />\s*Retry\s*</, 'Fallback must render a plain Retry button label');
  const minHeightMatch = src.match(/minHeight:\s*(\d+)/);
  assert.ok(minHeightMatch && Number(minHeightMatch[1]) >= 44, 'Retry button minHeight must be >= 44px');

  // Oilgate design rules: no colored left border, no raw error message or stack trace rendered
  assert.doesNotMatch(src, /borderLeft(?:Width|Color)/, 'Fallback must not use a colored left border');
  assert.doesNotMatch(src, /error\.stack|error\.message/, 'Fallback must not display raw error messages or stack traces');
});

test('all four Expo layouts export ErrorBoundary and configure screenErrorBoundary isolation', () => {
  for (const relPath of LAYOUT_FILES) {
    const src = read(relPath);
    assert.match(
      src,
      /from\s+["']@\/components\/error-boundary["']/,
      `${relPath} must import from @/components/error-boundary`,
    );
    assert.match(
      src,
      /export\s*\{[^}]*\bErrorBoundary\b[^}]*\}/,
      `${relPath} must export ErrorBoundary for Expo Router`,
    );
    assert.match(
      src,
      /export\s+const\s+unstable_settings\s*=\s*\{[\s\S]*screenErrorBoundary:\s*ErrorBoundary/,
      `${relPath} must export unstable_settings.screenErrorBoundary for child screen isolation`,
    );
  }
});

test('RootShell wraps children in AppErrorBoundary and guards document with typeof document !== "undefined"', () => {
  const src = read('expo/app/_layout.tsx');

  // Document guard matching expo/lib/theme.ts
  assert.match(
    src,
    /typeof\s+document\s*!==\s*["']undefined["']/,
    'expo/app/_layout.tsx must guard document access with typeof document !== "undefined"',
  );

  // RootShell wraps its tree in AppErrorBoundary
  const rootShellMatch = src.match(/function\s+RootShell\s*\(\)\s*\{([\s\S]*?)\n\}/);
  assert.ok(rootShellMatch, 'Could not locate RootShell in expo/app/_layout.tsx');
  assert.match(
    rootShellMatch[1],
    /<AppErrorBoundary>[\s\S]*<Stack[\s\S]*<\/AppErrorBoundary>/,
    'RootShell must wrap its provider/stack tree in <AppErrorBoundary>',
  );
});

test('unused PreviewErrorBoundary is removed so only one error boundary class exists in expo/', () => {
  const reporterSrc = read('expo/components/lovable-preview-error-reporter.web.tsx');
  assert.doesNotMatch(
    reporterSrc,
    /class\s+PreviewErrorBoundary\b/,
    'PreviewErrorBoundary class must be removed from lovable-preview-error-reporter.web.tsx',
  );
  assert.match(
    reporterSrc,
    /AppErrorBoundary/,
    'LovablePreviewErrorReporter should delegate to the shared AppErrorBoundary',
  );

  const expoFiles = walkTsFiles(path.join(ROOT, 'expo'));
  const boundaryFiles = expoFiles
    .filter((f) => /getDerivedStateFromError/.test(fs.readFileSync(f, 'utf8')))
    .map((f) => path.relative(ROOT, f));

  assert.deepEqual(
    boundaryFiles,
    ['expo/components/error-boundary.tsx'],
    `Expected exactly one error boundary implementation in expo/, found: ${boundaryFiles.join(', ')}`,
  );
});

test('AdminLayout auth and role gates remain intact', () => {
  const src = read('expo/app/admin/_layout.tsx');
  assert.match(src, /const\s+auth\s*=\s*useAuth\(\);/);
  assert.match(src, /if\s*\(!auth\.loading\s*&&\s*!auth\.session\)\s*return\s*<Redirect\s+href="\/sign-in"\s*\/>;/);
  assert.match(src, /auth\.loading\s*\?/);
  assert.match(src, /!auth\.isAdmin\s*\?/);
});
