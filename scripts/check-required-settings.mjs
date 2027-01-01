#!/usr/bin/env node
/**
 * Pre-release configuration & binding preflight checker for Loc'd In with Faith.
 *
 * Verifies:
 * 1. `required-settings.json` exists, is valid JSON, covers all targets
 *    (`supabase-edge`, `cloudflare-pages`, `expo-build`), and contains no secrets.
 * 2. Every `Deno.env.get(...)`, `getEnv(...)`, `env.*`/`env?.*`, and
 *    `process.env.EXPO_PUBLIC_*` key in production source is declared in
 *    `required-settings.json` under its target (test files & build caches excluded).
 * 3. `wrangler.toml` exists, declares `[ai]` with `binding = "AI"`, contains no
 *    secrets, and does not enable dev-only bypass flags.
 * 4. `supabase/config.toml` exists and declares an explicit `[functions.<name>]`
 *    section with boolean `verify_jwt` for every Edge Function directory in
 *    `supabase/functions/` (excluding `_shared`).
 * 5. Dev-only bypass flags (`ALLOW_UNVERIFIED_TURNSTILE`, `ALLOW_LOCALHOST_CORS`)
 *    cause a hard failure in production mode when enabled.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const EXPECTED_TARGETS = ['supabase-edge', 'cloudflare-pages', 'expo-build'];

export const DEV_ONLY_FORBIDDEN_FLAGS = [
  'ALLOW_UNVERIFIED_TURNSTILE',
  'ALLOW_LOCALHOST_CORS',
];

export const FUNCTIONS_REQUIRING_VERIFY_JWT_FALSE = [
  'ogid-admin-session',
  'stripe-checkout-webhook',
  'create-booking-checkout',
  'create-booking-upload-url',
  'booking-payment-status',
  'send-booking-notification',
];

const IGNORED_DIRS = new Set([
  'node_modules',
  'dist',
  '.expo',
  '.git',
  '.wrangler',
  'tests',
  'coverage',
  '.next',
  'build',
]);

const TEST_FILE_RE = /(\.test\.|_test\.|\.spec\.)/i;
const SOURCE_EXT_RE = /\.(ts|tsx|js|jsx|mjs|cjs)$/i;

const FORBIDDEN_SECRET_PATTERNS = [
  { label: 'Stripe live secret key (sk_live_)', re: /\bsk_live_[A-Za-z0-9]+/ },
  { label: 'Stripe test secret key (sk_test_)', re: /\bsk_test_[A-Za-z0-9]+/ },
  { label: 'Stripe restricted key (rk_live_)', re: /\brk_live_[A-Za-z0-9]+/ },
  { label: 'Stripe webhook secret (whsec_)', re: /\bwhsec_[A-Za-z0-9]+/ },
  { label: 'Supabase secret key (sb_secret_)', re: /\bsb_secret_[A-Za-z0-9_-]+/ },
  { label: 'Resend API key (re_)', re: /\bre_[A-Za-z0-9_]{16,}/ },
  { label: 'PEM private key header', re: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/ },
];

export function isTruthyFlag(value) {
  if (typeof value === 'boolean') return value;
  const normalized = String(value ?? '').trim().toLowerCase();
  return normalized === 'true' || normalized === '1' || normalized === 'yes' || normalized === 'on';
}

function walkProductionSource(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      if (IGNORED_DIRS.has(ent.name)) continue;
      walkProductionSource(fullPath, out);
    } else if (ent.isFile() && SOURCE_EXT_RE.test(ent.name) && !TEST_FILE_RE.test(ent.name)) {
      out.push(fullPath);
    }
  }
  return out;
}

/**
 * Strips inline TOML comments outside of single/double quoted strings.
 */
function stripTomlComment(line) {
  let inSingle = false;
  let inDouble = false;
  let escaped = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inDouble) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inDouble = false;
      }
    } else if (inSingle) {
      if (ch === "'") inSingle = false;
    } else if (ch === '"') {
      inDouble = true;
    } else if (ch === "'") {
      inSingle = true;
    } else if (ch === '#') {
      return line.slice(0, i);
    }
  }
  return line;
}

function parseTomlValue(raw) {
  const trimmed = raw.trim();
  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  if (/^-?\d+(\.\d+)?$/.test(trimmed)) return Number(trimmed);
  return trimmed;
}

/**
 * Lightweight section-based TOML parser supporting top-level keys,
 * `[section]` / `[section.subsection]` headers, strings, booleans, and numbers.
 */
export function parseSimpleToml(content) {
  const sections = { _root: {} };
  let currentSection = '_root';

  for (const rawLine of content.split(/\r?\n/)) {
    const line = stripTomlComment(rawLine).trim();
    if (!line) continue;

    const sectionMatch = line.match(/^\[([A-Za-z0-9_.-]+)\]$/);
    if (sectionMatch) {
      currentSection = sectionMatch[1];
      if (!sections[currentSection]) sections[currentSection] = {};
      continue;
    }

    const kvMatch = line.match(/^([A-Za-z0-9_-]+)\s*=\s*(.+)$/);
    if (kvMatch) {
      const key = kvMatch[1];
      const value = parseTomlValue(kvMatch[2]);
      sections[currentSection][key] = value;
    }
  }

  return sections;
}

/**
 * Scans production source files for runtime environment variable and server
 * binding keys grouped by deployment target.
 */
export function scanProductionSettings(rootDir) {
  const discovered = {
    'supabase-edge': new Map(),
    'cloudflare-pages': new Map(),
    'expo-build': new Map(),
  };

  const record = (target, key, filePath) => {
    const relPath = path.relative(rootDir, filePath).split(path.sep).join('/');
    const map = discovered[target];
    if (!map.has(key)) map.set(key, new Set());
    map.get(key).add(relPath);
  };

  // 1. Supabase Edge Functions: Deno.env.get("KEY") and getEnv("KEY")
  const supabaseFnDir = path.join(rootDir, 'supabase', 'functions');
  for (const file of walkProductionSource(supabaseFnDir)) {
    const text = fs.readFileSync(file, 'utf8');
    for (const m of text.matchAll(/(?:Deno\.env\.get|getEnv)\(\s*["']([A-Z][A-Z0-9_]*)["']\s*\)/g)) {
      record('supabase-edge', m[1], file);
    }
  }

  // 2. Cloudflare Pages Functions: env.KEY / env?.KEY
  const cfFnDir = path.join(rootDir, 'expo', 'functions');
  for (const file of walkProductionSource(cfFnDir)) {
    const text = fs.readFileSync(file, 'utf8');
    for (const m of text.matchAll(/(?<![A-Za-z0-9_$.])env\??\.([A-Z][A-Z0-9_]*)\b/g)) {
      record('cloudflare-pages', m[1], file);
    }
  }

  // 3. Expo client builds: process.env.EXPO_PUBLIC_*
  const expoDir = path.join(rootDir, 'expo');
  for (const file of walkProductionSource(expoDir)) {
    const relToExpo = path.relative(expoDir, file).split(path.sep).join('/');
    if (relToExpo.startsWith('functions/')) continue;
    const text = fs.readFileSync(file, 'utf8');
    for (const m of text.matchAll(/\bprocess\.env\.(EXPO_PUBLIC_[A-Z0-9_]+)\b/g)) {
      record('expo-build', m[1], file);
    }
  }

  return discovered;
}

export function listSupabaseFunctionDirs(rootDir) {
  const fnRoot = path.join(rootDir, 'supabase', 'functions');
  if (!fs.existsSync(fnRoot)) return [];
  return fs
    .readdirSync(fnRoot, { withFileTypes: true })
    .filter((ent) => ent.isDirectory() && !ent.name.startsWith('_') && !ent.name.startsWith('.'))
    .map((ent) => ent.name)
    .sort();
}

function scanForSecretValues(rawText, fileLabel, errors) {
  for (const { label, re } of FORBIDDEN_SECRET_PATTERNS) {
    if (re.test(rawText)) {
      errors.push(`${fileLabel} contains forbidden secret value pattern: ${label}`);
    }
  }
}

export function runPreflightChecks({
  rootDir = DEFAULT_ROOT,
  mode = 'production',
  env = process.env,
} = {}) {
  const errors = [];
  const normalizedMode = String(mode || 'production').trim().toLowerCase();
  const discovered = scanProductionSettings(rootDir);

  // 1. Validate required-settings.json
  const manifestPath = path.join(rootDir, 'required-settings.json');
  let manifest = null;
  if (!fs.existsSync(manifestPath)) {
    errors.push('Missing required-settings.json at repository root');
  } else {
    const rawManifest = fs.readFileSync(manifestPath, 'utf8');
    scanForSecretValues(rawManifest, 'required-settings.json', errors);
    try {
      manifest = JSON.parse(rawManifest);
    } catch (err) {
      errors.push(`Invalid JSON in required-settings.json: ${err.message}`);
    }
  }

  const manifestKeysByTarget = {
    'supabase-edge': new Map(),
    'cloudflare-pages': new Map(),
    'expo-build': new Map(),
  };

  if (manifest && typeof manifest === 'object') {
    if (!manifest.targets || typeof manifest.targets !== 'object') {
      errors.push('required-settings.json must define a "targets" object');
    } else {
      for (const target of EXPECTED_TARGETS) {
        const entries = manifest.targets[target];
        if (!Array.isArray(entries)) {
          errors.push(`required-settings.json missing target array "${target}"`);
          continue;
        }
        for (const entry of entries) {
          if (!entry || typeof entry.name !== 'string' || !entry.name.trim()) {
            errors.push(`required-settings.json target "${target}" contains an entry without a valid "name"`);
            continue;
          }
          if (manifestKeysByTarget[target].has(entry.name)) {
            errors.push(`Duplicate setting "${entry.name}" in required-settings.json target "${target}"`);
          }
          manifestKeysByTarget[target].set(entry.name, entry);

          if (typeof entry.required !== 'boolean') {
            errors.push(`required-settings.json ${target}:${entry.name} must declare boolean "required"`);
          }
          if (entry.secret === true && entry.default !== null && entry.default !== undefined) {
            errors.push(`required-settings.json ${target}:${entry.name} is marked secret and must have default: null`);
          }
          if (DEV_ONLY_FORBIDDEN_FLAGS.includes(entry.name)) {
            if (entry.devOnly !== true || entry.forbiddenInProduction !== true) {
              errors.push(
                `required-settings.json ${target}:${entry.name} must set devOnly: true and forbiddenInProduction: true`,
              );
            }
            if (isTruthyFlag(entry.default)) {
              errors.push(`required-settings.json ${target}:${entry.name} must not default to a truthy value`);
            }
          }
        }
      }
    }

    // Cross-check every discovered production key against required-settings.json
    for (const target of EXPECTED_TARGETS) {
      for (const [key, files] of discovered[target].entries()) {
        if (!manifestKeysByTarget[target].has(key)) {
          errors.push(
            `Undeclared runtime setting ${target}:${key} (found in ${[...files].join(', ')}) — add it to required-settings.json`,
          );
        }
      }
    }
  }

  // 2. Validate wrangler.toml
  const wranglerPath = path.join(rootDir, 'wrangler.toml');
  if (!fs.existsSync(wranglerPath)) {
    errors.push('Missing wrangler.toml at repository root');
  } else {
    const rawWrangler = fs.readFileSync(wranglerPath, 'utf8');
    scanForSecretValues(rawWrangler, 'wrangler.toml', errors);
    const wrangler = parseSimpleToml(rawWrangler);

    if (!wrangler.ai || wrangler.ai.binding !== 'AI') {
      errors.push('wrangler.toml must declare [ai] with binding = "AI" for expo/functions/api/polish-message.ts');
    }

    const vars = wrangler.vars ?? {};
    if (normalizedMode === 'production') {
      for (const flag of DEV_ONLY_FORBIDDEN_FLAGS) {
        if (isTruthyFlag(vars[flag])) {
          errors.push(`wrangler.toml [vars] must not enable dev-only flag ${flag} in production`);
        }
      }
    }
  }

  // 3. Validate supabase/config.toml
  const supabaseConfigPath = path.join(rootDir, 'supabase', 'config.toml');
  const functionDirs = listSupabaseFunctionDirs(rootDir);
  if (!fs.existsSync(supabaseConfigPath)) {
    errors.push('Missing supabase/config.toml');
  } else {
    const rawSupabaseConfig = fs.readFileSync(supabaseConfigPath, 'utf8');
    scanForSecretValues(rawSupabaseConfig, 'supabase/config.toml', errors);
    const parsedConfig = parseSimpleToml(rawSupabaseConfig);

    for (const fnName of functionDirs) {
      const sectionName = `functions.${fnName}`;
      const section = parsedConfig[sectionName];
      if (!section) {
        errors.push(`supabase/config.toml missing [${sectionName}] section`);
        continue;
      }
      if (typeof section.verify_jwt !== 'boolean') {
        errors.push(`supabase/config.toml [${sectionName}] must declare explicit boolean verify_jwt`);
        continue;
      }
      if (FUNCTIONS_REQUIRING_VERIFY_JWT_FALSE.includes(fnName) && section.verify_jwt !== false) {
        errors.push(
          `supabase/config.toml [${sectionName}] must set verify_jwt = false (handles guest/webhook/OG-ID auth in handler)`,
        );
      }
    }
  }

  // 4. Fail hard if dev-only bypass flags are enabled in production mode
  if (normalizedMode === 'production') {
    for (const flag of DEV_ONLY_FORBIDDEN_FLAGS) {
      if (isTruthyFlag(env?.[flag])) {
        errors.push(`Dev-only bypass flag ${flag} must not be enabled in production mode`);
      }
    }
  }

  const totalDiscoveredEntries = EXPECTED_TARGETS.reduce(
    (sum, target) => sum + discovered[target].size,
    0,
  );
  const uniqueKeys = new Set();
  for (const target of EXPECTED_TARGETS) {
    for (const key of discovered[target].keys()) uniqueKeys.add(key);
  }

  return {
    ok: errors.length === 0,
    mode: normalizedMode,
    errors,
    summary: {
      functionCount: functionDirs.length,
      discoveredTargetEntries: totalDiscoveredEntries,
      uniqueKeys: uniqueKeys.size,
    },
  };
}

function parseCliArgs(argv) {
  let mode = 'production';
  let rootDir = DEFAULT_ROOT;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg.startsWith('--mode=')) {
      mode = arg.slice('--mode='.length);
    } else if (arg === '--mode' && argv[i + 1]) {
      mode = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--root=')) {
      rootDir = path.resolve(arg.slice('--root='.length));
    } else if (arg === '--root' && argv[i + 1]) {
      rootDir = path.resolve(argv[i + 1]);
      i += 1;
    }
  }
  return { mode, rootDir };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const { mode, rootDir } = parseCliArgs(process.argv.slice(2));
  const result = runPreflightChecks({ rootDir, mode, env: process.env });
  if (!result.ok) {
    console.error(`REQUIRED SETTINGS PREFLIGHT FAILED (mode=${result.mode}):`);
    for (const err of result.errors) {
      console.error(`- ${err}`);
    }
    process.exit(1);
  }
  console.log(
    `REQUIRED SETTINGS PREFLIGHT PASSED (mode=${result.mode}, functions=${result.summary.functionCount}, targetEntries=${result.summary.discoveredTargetEntries}, uniqueKeys=${result.summary.uniqueKeys})`,
  );
}
