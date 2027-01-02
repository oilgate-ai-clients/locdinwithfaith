import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');

test('expo/public/favicon.ico exists, is non-empty, and matches root favicon.ico byte-for-byte', () => {
  const rootFaviconPath = path.join(ROOT, 'favicon.ico');
  const expoPublicFaviconPath = path.join(ROOT, 'expo/public/favicon.ico');

  assert.ok(fs.existsSync(rootFaviconPath), 'Root favicon.ico must exist');
  assert.ok(
    fs.existsSync(expoPublicFaviconPath),
    'expo/public/favicon.ico must exist so Expo web builds emit /favicon.ico'
  );

  const rootBytes = fs.readFileSync(rootFaviconPath);
  const expoPublicBytes = fs.readFileSync(expoPublicFaviconPath);

  assert.ok(rootBytes.length > 0, 'Root favicon.ico must be non-empty');
  assert.ok(expoPublicBytes.length > 0, 'expo/public/favicon.ico must be non-empty');
  assert.equal(
    Buffer.compare(rootBytes, expoPublicBytes),
    0,
    'expo/public/favicon.ico must match root favicon.ico byte-for-byte'
  );
});

test('expo/dist/favicon.ico exists and matches root favicon.ico when expo/dist is present', (t) => {
  const expoDistDir = path.join(ROOT, 'expo/dist');
  if (!fs.existsSync(expoDistDir)) {
    t.skip('expo/dist is not built in this workspace');
    return;
  }

  const rootFaviconPath = path.join(ROOT, 'favicon.ico');
  const expoDistFaviconPath = path.join(expoDistDir, 'favicon.ico');

  assert.ok(
    fs.existsSync(expoDistFaviconPath),
    'expo/dist/favicon.ico must be emitted by expo export --platform web'
  );

  const rootBytes = fs.readFileSync(rootFaviconPath);
  const expoDistBytes = fs.readFileSync(expoDistFaviconPath);

  assert.ok(expoDistBytes.length > 0, 'expo/dist/favicon.ico must be non-empty');
  assert.equal(
    Buffer.compare(rootBytes, expoDistBytes),
    0,
    'expo/dist/favicon.ico must match root favicon.ico byte-for-byte'
  );
});
