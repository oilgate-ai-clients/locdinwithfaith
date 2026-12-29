import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const QA_SCRIPT = path.join(ROOT, 'scripts', 'check-live-public-qa.mjs');

function runQa(args) {
  return spawnSync(process.execPath, [QA_SCRIPT, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
  });
}

function createTempBundle(extraFiles = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'faith-qa-bundle-'));
  const jsDir = path.join(dir, '_expo', 'static', 'js', 'web');
  const cssDir = path.join(dir, '_expo', 'static', 'css');
  fs.mkdirSync(jsDir, { recursive: true });
  fs.mkdirSync(cssDir, { recursive: true });

  const cleanJs = [
    'export function useAuth() { throw new Error("useAuth needs AuthProvider"); }',
    'export function useStudio() { throw new Error("useStudio must be used inside StudioProvider"); }',
    'export const PUBLIC_CFG = { key: "sb_publishable_synthetic_public_key_0001" };',
    'export const sdkGuard = (t) => t.startsWith("sb_publishable_") || t.startsWith("sb_secret_");',
  ].join('\n');

  fs.writeFileSync(path.join(jsDir, 'entry-clean.js'), cleanJs, 'utf8');
  fs.writeFileSync(path.join(cssDir, 'app.css'), 'body { color: #fff; }\n', 'utf8');

  for (const [relPath, content] of Object.entries(extraFiles)) {
    const abs = path.join(dir, relPath);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, 'utf8');
  }
  return dir;
}

test('qa:bundle passes on a clean bundle with public keys and Supabase SDK prefix check', () => {
  const distDir = createTempBundle();
  try {
    const res = runQa(['--skip-live', '--require-dist', '--dist-dir', distDir]);
    assert.equal(res.status, 0, `Expected clean bundle to pass:\nSTDOUT:\n${res.stdout}\nSTDERR:\n${res.stderr}`);
    assert.match(res.stdout, /QA GUARDRAIL PASSED/);
  } finally {
    fs.rmSync(distDir, { recursive: true, force: true });
  }
});

test('qa:bundle fails closed when dist is missing by default and with --require-dist, passes with --allow-missing-dist', () => {
  const missingDir = path.join(os.tmpdir(), `faith-qa-missing-${Date.now()}-${Math.random().toString(16).slice(2)}`);

  const defaultRes = runQa(['--skip-live', '--dist-dir', missingDir]);
  assert.notEqual(defaultRes.status, 0, 'Expected default qa:bundle to fail closed when dist is missing');
  assert.match(defaultRes.stderr, /QA GUARDRAIL FAILED/);

  const strictRes = runQa(['--skip-live', '--require-dist', '--dist-dir', missingDir]);
  assert.notEqual(strictRes.status, 0, 'Expected --require-dist to fail when dist is missing');

  const overrideRes = runQa(['--skip-live', '--allow-missing-dist', '--require-dist', '--dist-dir', missingDir]);
  assert.notEqual(overrideRes.status, 0, 'Expected --require-dist to take precedence over --allow-missing-dist');

  const allowRes = runQa(['--skip-live', '--allow-missing-dist', '--dist-dir', missingDir]);
  assert.equal(allowRes.status, 0, `Expected --allow-missing-dist to pass:\nSTDOUT:\n${allowRes.stdout}\nSTDERR:\n${allowRes.stderr}`);
});

test('qa:bundle fails when a bundle contains a synthetic secret token and does not print the raw secret', () => {
  const syntheticSecret = ['sk', 'live', 'SYNTHETIC_TEST_TOKEN_987654321'].join('_');
  const distDir = createTempBundle({
    '_expo/static/js/web/leaked-secret.js': `export const bad = "${syntheticSecret}";\n`,
  });
  try {
    const res = runQa(['--skip-live', '--require-dist', '--dist-dir', distDir]);
    assert.notEqual(res.status, 0, 'Expected sk_live_ secret in bundle to fail qa:bundle');
    assert.match(res.stderr, /QA GUARDRAIL FAILED/);
    assert.ok(!res.stderr.includes(syntheticSecret), 'Error output must not echo the raw secret value');
  } finally {
    fs.rmSync(distDir, { recursive: true, force: true });
  }
});

test('qa:bundle fails on additional secret prefixes, backend secret names, and PEM private keys', () => {
  const cases = [
    ['sk_test_ token', `export const k = "${['sk', 'test', 'SYNTHETIC_001'].join('_')}";\n`],
    ['rk_live_ token', `export const k = "${['rk', 'live', 'SYNTHETIC_001'].join('_')}";\n`],
    ['sb_secret_ token', `export const k = "${['sb', 'secret', 'SYNTHETIC_001'].join('_')}";\n`],
    ['service_role marker', 'export const role = "service_role";\n'],
    ['RESEND_API_KEY', 'export const env = "RESEND_API_KEY";\n'],
    ['TWILIO_AUTH_TOKEN', 'export const env = "TWILIO_AUTH_TOKEN";\n'],
    ['LITELLM_FREE_API_KEY', 'export const env = "LITELLM_FREE_API_KEY";\n'],
    ['PEM private key header', `export const pem = "-----${['BEGIN', 'PRIVATE', 'KEY'].join(' ')}-----";\n`],
  ];

  for (const [label, content] of cases) {
    const distDir = createTempBundle({
      '_expo/static/js/web/leaked.js': content,
    });
    try {
      const res = runQa(['--skip-live', '--require-dist', '--dist-dir', distDir]);
      assert.notEqual(res.status, 0, `Expected ${label} in bundle to fail qa:bundle`);
      assert.match(res.stderr, /QA GUARDRAIL FAILED/);
    } finally {
      fs.rmSync(distDir, { recursive: true, force: true });
    }
  }
});

test('qa:bundle fails when a .map source map file exists in the bundle', () => {
  const distDir = createTempBundle({
    '_expo/static/js/web/entry-clean.js.map': '{"version":3,"sources":[]}\n',
  });
  try {
    const res = runQa(['--skip-live', '--require-dist', '--dist-dir', distDir]);
    assert.notEqual(res.status, 0, 'Expected .map file in bundle to fail qa:bundle');
    assert.match(res.stderr, /\.map/i);
  } finally {
    fs.rmSync(distDir, { recursive: true, force: true });
  }
});

test('qa:bundle fails when a JS or CSS file contains sourceMappingURL=', () => {
  for (const [relPath, content] of [
    ['_expo/static/js/web/with-map-comment.js', 'console.log("ok");\n//# sourceMappingURL=entry.js.map\n'],
    ['_expo/static/css/with-map-comment.css', 'body{}\n/*# sourceMappingURL=app.css.map */\n'],
  ]) {
    const distDir = createTempBundle({ [relPath]: content });
    try {
      const res = runQa(['--skip-live', '--require-dist', '--dist-dir', distDir]);
      assert.notEqual(res.status, 0, `Expected sourceMappingURL= in ${relPath} to fail qa:bundle`);
      assert.match(res.stderr, /sourceMappingURL/i);
    } finally {
      fs.rmSync(distDir, { recursive: true, force: true });
    }
  }
});

test('qa:bundle fails when a bundle contains lovable-preview debug hooks', () => {
  for (const marker of ['lovable-preview-error-reporter', 'lovable-preview']) {
    const distDir = createTempBundle({
      '_expo/static/js/web/preview-hook.js': `export const dbg = "${marker}";\n`,
    });
    try {
      const res = runQa(['--skip-live', '--require-dist', '--dist-dir', distDir]);
      assert.notEqual(res.status, 0, `Expected ${marker} in bundle to fail qa:bundle`);
      assert.match(res.stderr, /lovable-preview/i);
    } finally {
      fs.rmSync(distDir, { recursive: true, force: true });
    }
  }
});
