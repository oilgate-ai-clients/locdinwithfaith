import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  DEV_ONLY_FORBIDDEN_FLAGS,
  EXPECTED_TARGETS,
  listSupabaseFunctionDirs,
  parseSimpleToml,
  runPreflightChecks,
  scanProductionSettings,
} from '../scripts/check-required-settings.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');

function makeTempRepoCopy() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'locdinwithfaith-settings-'));
  fs.mkdirSync(path.join(dir, 'supabase', 'functions', 'sample-fn'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'expo', 'functions', 'api'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'expo', 'lib'), { recursive: true });

  fs.writeFileSync(
    path.join(dir, 'supabase', 'functions', 'sample-fn', 'index.ts'),
    'const url = Deno.env.get("SUPABASE_URL") ?? "";\n',
  );
  fs.writeFileSync(
    path.join(dir, 'expo', 'functions', 'api', 'sample.ts'),
    'export function run(env: { AI: unknown }) { return env.AI; }\n',
  );
  fs.writeFileSync(
    path.join(dir, 'expo', 'lib', 'sample.ts'),
    'export const u = process.env.EXPO_PUBLIC_SUPABASE_URL;\n',
  );
  fs.writeFileSync(
    path.join(dir, 'required-settings.json'),
    JSON.stringify(
      {
        version: 1,
        targets: {
          'supabase-edge': [
            { name: 'SUPABASE_URL', kind: 'env', required: true, secret: false, default: null, devOnly: false, forbiddenInProduction: false },
          ],
          'cloudflare-pages': [
            { name: 'AI', kind: 'binding', required: true, secret: false, default: null, devOnly: false, forbiddenInProduction: false },
          ],
          'expo-build': [
            { name: 'EXPO_PUBLIC_SUPABASE_URL', kind: 'env', required: false, secret: false, default: 'https://example.supabase.co', devOnly: false, forbiddenInProduction: false },
          ],
        },
      },
      null,
      2,
    ),
  );
  fs.writeFileSync(
    path.join(dir, 'wrangler.toml'),
    'name = "sample"\ncompatibility_date = "2026-01-01"\n\n[ai]\nbinding = "AI"\n',
  );
  fs.writeFileSync(
    path.join(dir, 'supabase', 'config.toml'),
    'project_id = "sample"\n\n[functions.sample-fn]\nverify_jwt = false\n',
  );
  return dir;
}

test('required-settings.json exists and declares every Deno.env.get, getEnv, env.*, and EXPO_PUBLIC_* key in production source', () => {
  const manifestPath = path.join(ROOT, 'required-settings.json');
  assert.equal(fs.existsSync(manifestPath), true, 'required-settings.json must exist at repository root');

  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  assert.ok(manifest.targets && typeof manifest.targets === 'object', 'manifest must have targets object');

  const discovered = scanProductionSettings(ROOT);
  for (const target of EXPECTED_TARGETS) {
    assert.ok(Array.isArray(manifest.targets[target]), `manifest must list target "${target}"`);
    const declaredNames = new Set(manifest.targets[target].map((item) => item.name));
    for (const [key, files] of discovered[target].entries()) {
      assert.equal(
        declaredNames.has(key),
        true,
        `Missing ${target}:${key} in required-settings.json (referenced in ${[...files].join(', ')})`,
      );
    }
  }

  for (const flag of DEV_ONLY_FORBIDDEN_FLAGS) {
    const edgeEntry = manifest.targets['supabase-edge'].find((item) => item.name === flag);
    assert.ok(edgeEntry, `supabase-edge must document dev-only flag ${flag}`);
    assert.equal(edgeEntry.devOnly, true, `${flag} must have devOnly: true`);
    assert.equal(edgeEntry.forbiddenInProduction, true, `${flag} must have forbiddenInProduction: true`);
    assert.equal(edgeEntry.default, null, `${flag} must default to null`);
  }

  for (const ogIdKey of ['EXPO_PUBLIC_OGID_SUPABASE_URL', 'EXPO_PUBLIC_OGID_ANON_KEY']) {
    const expoEntry = manifest.targets['expo-build'].find((item) => item.name === ogIdKey);
    assert.ok(expoEntry, `expo-build must declare ${ogIdKey}`);
    assert.equal(expoEntry.required, false, `${ogIdKey} must have required: false`);
    assert.equal(expoEntry.secret, false, `${ogIdKey} must have secret: false`);
    assert.ok(
      Array.isArray(expoEntry.sources) && expoEntry.sources.includes('expo/lib/ogid.ts'),
      `${ogIdKey} must include expo/lib/ogid.ts in sources`,
    );
  }
});

test('wrangler.toml exists and declares the Workers AI binding used by expo/functions/api/polish-message.ts', () => {
  const wranglerPath = path.join(ROOT, 'wrangler.toml');
  assert.equal(fs.existsSync(wranglerPath), true, 'wrangler.toml must exist at repository root');

  const parsed = parseSimpleToml(fs.readFileSync(wranglerPath, 'utf8'));
  assert.equal(parsed.ai?.binding, 'AI', 'wrangler.toml must declare [ai] binding = "AI"');
  assert.ok(parsed.vars?.AI_MODEL, 'wrangler.toml [vars] should document non-secret AI_MODEL');
  assert.ok(parsed.vars?.SITE_URL, 'wrangler.toml [vars] should document non-secret SITE_URL');
});

test('supabase/config.toml exists and explicitly configures verify_jwt for every Edge Function directory', () => {
  const configPath = path.join(ROOT, 'supabase', 'config.toml');
  assert.equal(fs.existsSync(configPath), true, 'supabase/config.toml must exist');

  const parsed = parseSimpleToml(fs.readFileSync(configPath, 'utf8'));
  const functionDirs = listSupabaseFunctionDirs(ROOT);
  assert.equal(functionDirs.length, 7, 'Expected 7 Supabase Edge Function directories');

  for (const fnName of functionDirs) {
    const section = parsed[`functions.${fnName}`];
    assert.ok(section, `supabase/config.toml must declare [functions.${fnName}]`);
    assert.equal(
      typeof section.verify_jwt,
      'boolean',
      `[functions.${fnName}] must set explicit boolean verify_jwt`,
    );
  }
});

test('preflight passes on repository in production mode and fails when dev-only bypass flags are enabled', () => {
  const cleanResult = runPreflightChecks({ rootDir: ROOT, mode: 'production', env: {} });
  assert.equal(cleanResult.ok, true, `Expected clean preflight pass, got errors:\n${cleanResult.errors.join('\n')}`);

  for (const flag of DEV_ONLY_FORBIDDEN_FLAGS) {
    const failResult = runPreflightChecks({
      rootDir: ROOT,
      mode: 'production',
      env: { [flag]: 'true' },
    });
    assert.equal(failResult.ok, false, `Expected production preflight to fail when ${flag}=true`);
    assert.ok(
      failResult.errors.some((msg) => msg.includes(flag)),
      `Error list must mention ${flag}`,
    );

    const devResult = runPreflightChecks({
      rootDir: ROOT,
      mode: 'development',
      env: { [flag]: 'true' },
    });
    assert.equal(devResult.ok, true, `Expected development preflight to allow ${flag}=true`);
  }
});

test('preflight scanner rejects undeclared production env keys while ignoring test files and build caches', () => {
  const tmpDir = makeTempRepoCopy();
  try {
    // Test files and build caches with synthetic env keys must be ignored
    fs.writeFileSync(
      path.join(tmpDir, 'supabase', 'functions', 'sample-fn', 'index.test.ts'),
      'const synthetic = Deno.env.get("SYNTHETIC_TEST_ONLY_KEY");\n',
    );
    fs.mkdirSync(path.join(tmpDir, 'expo', 'dist'), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, 'expo', 'dist', 'bundle.js'),
      'const cached = process.env.EXPO_PUBLIC_DIST_CACHE_ONLY;\n',
    );

    const baseline = runPreflightChecks({ rootDir: tmpDir, mode: 'production', env: {} });
    assert.equal(baseline.ok, true, `Expected temp repo to pass, got: ${baseline.errors.join('; ')}`);

    // Adding an undeclared key to real production source must fail
    fs.writeFileSync(
      path.join(tmpDir, 'supabase', 'functions', 'sample-fn', 'extra.ts'),
      'export const leak = Deno.env.get("UNDECLARED_PROD_KEY");\n',
    );
    const failed = runPreflightChecks({ rootDir: tmpDir, mode: 'production', env: {} });
    assert.equal(failed.ok, false, 'Expected undeclared production key to fail preflight');
    assert.ok(
      failed.errors.some((msg) => msg.includes('UNDECLARED_PROD_KEY')),
      'Error output must name UNDECLARED_PROD_KEY',
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('scripts/check-required-settings.mjs CLI exits 0 cleanly and exits non-zero when ALLOW_UNVERIFIED_TURNSTILE=true', () => {
  const scriptPath = path.join(ROOT, 'scripts', 'check-required-settings.mjs');
  const stdout = execFileSync(process.execPath, [scriptPath], {
    cwd: ROOT,
    env: { ...process.env, ALLOW_UNVERIFIED_TURNSTILE: '', ALLOW_LOCALHOST_CORS: '' },
    encoding: 'utf8',
  });
  assert.match(stdout, /REQUIRED SETTINGS PREFLIGHT PASSED/);

  assert.throws(
    () =>
      execFileSync(process.execPath, [scriptPath], {
        cwd: ROOT,
        env: { ...process.env, ALLOW_UNVERIFIED_TURNSTILE: 'true', ALLOW_LOCALHOST_CORS: '' },
        encoding: 'utf8',
        stdio: 'pipe',
      }),
    /ALLOW_UNVERIFIED_TURNSTILE/,
  );
});
