import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const BASE = process.env.QA_BASE_URL || 'https://locdinwithfaith.oilgateai.com';
const ROUTES = ['/', '/services', '/gallery', '/book', '/account', '/sign-in'];
const FAILURES = [];

function walk(dir, exts, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      if (ent.name === 'node_modules' || ent.name === 'dist' || ent.name === '.expo') continue;
      walk(p, exts, out);
    } else if (exts.some(e => ent.name.endsWith(e))) {
      out.push(p);
    }
  }
  return out;
}

// Guardrail 1: No relative ../lib/ or ../components/ imports in expo/app/**/*.tsx
const appFiles = walk(path.join(ROOT, 'expo', 'app'), ['.ts', '.tsx']);
const relRe = /from\s+["'](?:\.\.\/)+(lib|components|integrations)\//g;
for (const file of appFiles) {
  const txt = fs.readFileSync(file, 'utf8');
  const lines = txt.split(/\r?\n/);
  lines.forEach((line, idx) => {
    if (relRe.test(line)) {
      FAILURES.push(`Relative import mismatch: ${path.relative(ROOT, file)}:${idx + 1}: ${line.trim()}`);
    }
    relRe.lastIndex = 0;
  });
}

// Guardrail 2: Built web bundle must have EXACTLY 1 AuthProvider/useAuth & 1 StudioProvider context instance
const jsDir = path.join(ROOT, 'expo', 'dist', '_expo', 'static', 'js', 'web');
if (fs.existsSync(jsDir)) {
  const jsFiles = fs.readdirSync(jsDir).filter(f => f.endsWith('.js'));
  let useAuthCount = 0;
  let useStudioCount = 0;
  for (const f of jsFiles) {
    const content = fs.readFileSync(path.join(jsDir, f), 'utf8');
    useAuthCount += (content.match(/useAuth needs AuthProvider/g) || []).length;
    useStudioCount += (content.match(/useStudio must be used inside StudioProvider|useStudio needs StudioProvider/g) || []).length;
  }
  console.log(`Bundle check: jsFiles=${jsFiles.length} useAuth_guard=${useAuthCount} useStudio_guard=${useStudioCount}`);
  if (useAuthCount !== 1) FAILURES.push(`Expected EXACTLY 1 "useAuth needs AuthProvider" in expo/dist JS bundles, found ${useAuthCount}`);
  if (useStudioCount > 1) FAILURES.push(`Expected <=1 StudioProvider guard in expo/dist JS bundles, found ${useStudioCount}`);
} else {
  console.log('Bundle check skipped (expo/dist JS dir not present)');
}

// Guardrail 2b: Static supply-chain & admin isolation security guardrail
const securityTargets = [
  path.join(ROOT, 'index.html'),
  ...walk(path.join(ROOT, 'assets'), ['.js', '.mjs']),
  ...walk(path.join(ROOT, 'supabase', 'functions'), ['.ts', '.js']),
];
const unpinnedEsmRe = /https:\/\/esm\.sh\/[^\s'"`]+@(?:2|\d+)(?:['"`/\s]|$)/g;
const extScriptTagRe = /<script\b[^>]*\bsrc=["']https?:\/\/[^"']+["'][^>]*>/gi;

for (const file of securityTargets) {
  if (!fs.existsSync(file)) continue;
  const rel = path.relative(ROOT, file);
  const txt = fs.readFileSync(file, 'utf8');
  if (unpinnedEsmRe.test(txt)) {
    FAILURES.push(`Unpinned esm.sh import in ${rel}`);
  }
  unpinnedEsmRe.lastIndex = 0;
  if (txt.includes('__FAITH_AUTH_CALLBACK__')) {
    FAILURES.push(`Global auth token stash __FAITH_AUTH_CALLBACK__ found in ${rel}`);
  }
  for (const match of txt.matchAll(extScriptTagRe)) {
    const tag = match[0];
    if (!/\bintegrity=["']sha(?:256|384|512)-/.test(tag) || !/\bcrossorigin=["']anonymous["']/i.test(tag)) {
      FAILURES.push(`External script without SRI and crossorigin in ${rel}: ${tag}`);
    }
  }
}

const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
if (indexHtml.includes('googletagmanager.com/gtag/js') && !indexHtml.includes('^#(admin|account)')) {
  FAILURES.push('index.html loads gtag without excluding #admin and auth callbacks');
}
for (const reqFile of [
  'supabase/functions/deno.json',
  'supabase/functions/deno.lock',
  'expo/public/_headers',
  'assets/vendor/supabase-js.mjs',
  'assets/vendor/oilgate-footer.js',
]) {
  if (!fs.existsSync(path.join(ROOT, reqFile))) {
    FAILURES.push(`Missing required security file: ${reqFile}`);
  }
}

// Guardrail 3: Live Playwright check across desktop & mobile (unless --skip-live)
if (!process.argv.includes('--skip-live')) {
  const pwCandidates = [
    path.join(ROOT, 'package.json'),
    'C:\\Oilgate\\wt\\klas-integrated-reconcile-20261222\\package.json',
  ];
  let chromium = null;
  for (const c of pwCandidates) {
    if (!fs.existsSync(c)) continue;
    try {
      const req = createRequire(c);
      ({ chromium } = req('@playwright/test'));
      if (chromium) break;
    } catch {}
  }
  if (!chromium) {
    FAILURES.push('Playwright @playwright/test not found');
  } else {
    const browser = await chromium.launch({ headless: true });
    try {
      for (const [label, vp] of [['desktop', { width: 1440, height: 900 }], ['mobile', { width: 390, height: 844 }]]) {
        const ctx = await browser.newContext({ viewport: vp });
        const page = await ctx.newPage();
        page.setDefaultTimeout(12000);
        const pageErrors = [];
        const consoleErrors = [];
        const netErrors = [];
        let curRoute = '';
        page.on('pageerror', e => pageErrors.push(`${curRoute}: ${e.message}`));
        page.on('console', m => { if (m.type() === 'error') consoleErrors.push(`${curRoute}: ${m.text()}`); });
        page.on('response', r => { if (r.status() >= 400) netErrors.push(`${curRoute}: ${r.status()} ${r.url()}`); });
        for (const r of ROUTES) {
          curRoute = `${label} ${r}`;
          await page.goto(BASE + r, { waitUntil: 'domcontentloaded' });
          await page.waitForLoadState('networkidle').catch(() => {});
          await page.waitForTimeout(700);
          const stats = await page.evaluate(() => ({
            len: (document.body?.innerText || '').trim().length,
            ov: Math.max(0, document.documentElement.scrollWidth - innerWidth),
            didit: /didit/gi.test(document.documentElement?.outerHTML || ''),
            tofu: ((document.body?.innerText || '').match(/\uFFFD/g) || []).length,
          }));
          if (stats.len <= 50) FAILURES.push(`${curRoute}: body text too short (${stats.len} chars)`);
          if (stats.ov > 1) FAILURES.push(`${curRoute}: horizontal overflow ${stats.ov}px`);
          if (stats.didit) FAILURES.push(`${curRoute}: Didit reference found`);
          if (stats.tofu > 0) FAILURES.push(`${curRoute}: ${stats.tofu} tofu replacement chars found`);
        }
        if (pageErrors.length) FAILURES.push(`${label} pageerrors: ${pageErrors.join(' | ')}`);
        if (consoleErrors.length) FAILURES.push(`${label} console errors: ${consoleErrors.join(' | ')}`);
        if (netErrors.length) FAILURES.push(`${label} 4xx/5xx: ${netErrors.join(' | ')}`);
        await ctx.close();
      }
    } finally {
      await browser.close();
    }
  }
}

if (FAILURES.length) {
  console.error('QA GUARDRAIL FAILED:\n- ' + FAILURES.join('\n- '));
  process.exit(1);
}
console.log('QA GUARDRAIL PASSED');
