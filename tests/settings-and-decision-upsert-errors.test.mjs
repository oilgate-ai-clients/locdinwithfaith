import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = path.resolve(import.meta.dirname, '..');
const STUDIO_JS_PATH = path.join(ROOT, 'assets', 'studio.js');
const STUDIO_SRC = fs.readFileSync(STUDIO_JS_PATH, 'utf8');

function extractFunctionSource(source, signature) {
  const start = source.indexOf(signature);
  assert.ok(start >= 0, `Could not find ${signature} in assets/studio.js`);
  const openBrace = source.indexOf('{', start + signature.length);
  assert.ok(openBrace >= 0, `Could not find opening brace for ${signature}`);
  let depth = 0;
  for (let i = openBrace; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  assert.fail(`Unclosed function body for ${signature}`);
}

const SAVE_SETTINGS_ROWS_SRC = extractFunctionSource(STUDIO_SRC, 'async function saveSettingsRows(rows)');
const SAVE_DECISION_ROW_SRC = extractFunctionSource(
  STUDIO_SRC,
  'async function saveDecisionRow(questionKey, payload, statusSelector)'
);

function createSettingsHarness({
  sb,
  session = { user: { email: 'admin@example.test' } },
  ogIdSession = null,
  isAdminVerified = true,
  initialSettings = {},
} = {}) {
  const postedMessages = [];
  const context = {
    sb,
    session,
    ogIdSession,
    isAdminVerified,
    settings: { ...initialSettings },
    menuChannel: { postMessage: (msg) => postedMessages.push(msg) },
  };
  vm.createContext(context);
  vm.runInContext(SAVE_SETTINGS_ROWS_SRC, context, { filename: 'assets/studio.js#saveSettingsRows' });
  return {
    saveSettingsRows: async (rows) => ({ ...(await context.saveSettingsRows(rows)) }),
    getSettings: () => ({ ...context.settings }),
    postedMessages,
  };
}

function createDecisionHarness({
  sb,
  session = { user: { email: 'admin@example.test' } },
  isAdminVerified = true,
  initialAnswers = {},
  initialVersion = 1,
  elements = {},
} = {}) {
  let renderAdminHomeCalls = 0;
  const context = {
    sb,
    session,
    isAdminVerified,
    decisionAnswers: { ...initialAnswers },
    decisionLoadVersion: initialVersion,
    $: (selector) => (Object.prototype.hasOwnProperty.call(elements, selector) ? elements[selector] : null),
    getDecisionsProgress: () => ({ done: Object.keys(context.decisionAnswers).length, total: 5 }),
    renderAdminHome: () => {
      renderAdminHomeCalls += 1;
    },
  };
  vm.createContext(context);
  vm.runInContext(SAVE_DECISION_ROW_SRC, context, { filename: 'assets/studio.js#saveDecisionRow' });
  return {
    saveDecisionRow: context.saveDecisionRow,
    getAnswers: () => context.decisionAnswers,
    bumpVersion: () => {
      context.decisionLoadVersion += 1;
      return context.decisionLoadVersion;
    },
    getRenderAdminHomeCalls: () => renderAdminHomeCalls,
  };
}

test('saveSettingsRows catches thrown network errors, returns sanitized message, and does not mutate state', async () => {
  const rawNetworkError = 'TypeError: Failed to fetch https://internal.db.invalid/rest/v1/site_settings';
  const sb = {
    from: () => ({
      upsert: async () => {
        throw new Error(rawNetworkError);
      },
    }),
  };
  const { saveSettingsRows, getSettings, postedMessages } = createSettingsHarness({
    sb,
    initialSettings: { active_logo: 'original-logo' },
  });

  const res = await saveSettingsRows([
    { key: 'active_logo', value: 'new-logo' },
    { key: 'services_json', value: '[]' },
  ]);

  assert.deepEqual(res, {
    ok: false,
    test: false,
    msg: 'Check your connection and try again.',
  });
  assert.doesNotMatch(res.msg, /Failed to fetch|internal\.db|site_settings/i);
  assert.deepEqual(getSettings(), { active_logo: 'original-logo' });
  assert.deepEqual(postedMessages, []);
});

test('saveSettingsRows sanitizes Supabase error responses without leaking raw database error text', async () => {
  const rawDbError = 'new row violates row-level security policy for table "site_settings" (SQLSTATE 42501)';
  const sb = {
    from: () => ({
      upsert: async () => ({ error: { message: rawDbError } }),
    }),
  };
  const { saveSettingsRows, getSettings, postedMessages } = createSettingsHarness({
    sb,
    initialSettings: { active_logo: 'original-logo' },
  });

  const res = await saveSettingsRows([{ key: 'active_logo', value: 'updated-logo' }]);

  assert.deepEqual(res, {
    ok: false,
    test: false,
    msg: 'Check your connection and try again.',
  });
  assert.doesNotMatch(res.msg, /row-level security|site_settings|42501/i);
  assert.deepEqual(getSettings(), { active_logo: 'original-logo' });
  assert.deepEqual(postedMessages, []);
});

test('saveSettingsRows preserves auth guards and updates settings + menuChannel on success', async () => {
  const unauth = createSettingsHarness({
    sb: { from: () => { throw new Error('should not query'); } },
    session: null,
    ogIdSession: { user: { id: 'og-1' } },
  });
  assert.deepEqual(await unauth.saveSettingsRows([{ key: 'active_logo', value: 'x' }]), {
    ok: false,
    test: false,
    msg: 'Use your studio email and password to save changes.',
  });

  const okHarness = createSettingsHarness({
    sb: { from: () => ({ upsert: async () => ({ error: null }) }) },
    initialSettings: { existing: '1' },
  });
  const res = await okHarness.saveSettingsRows([
    { key: 'active_logo', value: 'faith-new' },
    { key: 'services_json', value: '[{"key":"retwist"}]' },
  ]);
  assert.deepEqual(res, { ok: true, test: false });
  assert.deepEqual(okHarness.getSettings(), {
    existing: '1',
    active_logo: 'faith-new',
    services_json: '[{"key":"retwist"}]',
  });
  assert.deepEqual(okHarness.postedMessages, ['saved']);
});

test('saveDecisionRow catches thrown network errors, clears Saving… text, and does not mutate decisionAnswers', async () => {
  const statusEl = { textContent: '' };
  const sb = {
    from: () => ({
      upsert: async () => {
        assert.equal(statusEl.textContent, 'Saving…');
        throw new Error('ECONNRESET: upstream postgres timeout');
      },
    }),
  };
  const { saveDecisionRow, getAnswers, getRenderAdminHomeCalls } = createDecisionHarness({
    sb,
    initialAnswers: { brand_logo: { logo_id: 'old' } },
    elements: { '#dec-logo-status': statusEl },
  });

  const ok = await saveDecisionRow('brand_logo', { logo_id: 'new' }, '#dec-logo-status');

  assert.equal(ok, false);
  assert.equal(statusEl.textContent, 'Not saved: check your connection and try again.');
  assert.doesNotMatch(statusEl.textContent, /Saving…|ECONNRESET|postgres/i);
  assert.deepEqual(getAnswers(), { brand_logo: { logo_id: 'old' } });
  assert.equal(getRenderAdminHomeCalls(), 0);
});

test('saveDecisionRow sanitizes Supabase error responses without leaking raw database error text', async () => {
  const statusEl = { textContent: '' };
  const sb = {
    from: () => ({
      upsert: async () => ({
        error: { message: 'duplicate key value violates unique constraint "decision_answers_pkey"' },
      }),
    }),
  };
  const { saveDecisionRow, getAnswers, getRenderAdminHomeCalls } = createDecisionHarness({
    sb,
    initialAnswers: { studio_hours: { hours_mon: '9 AM – 5 PM' } },
    elements: { '#dec-hours-status': statusEl },
  });

  const ok = await saveDecisionRow('studio_hours', { hours_mon: '10 AM – 6 PM' }, '#dec-hours-status');

  assert.equal(ok, false);
  assert.equal(statusEl.textContent, 'Not saved: check your connection and try again.');
  assert.doesNotMatch(statusEl.textContent, /duplicate key|decision_answers_pkey/i);
  assert.deepEqual(getAnswers(), { studio_hours: { hours_mon: '9 AM – 5 PM' } });
  assert.equal(getRenderAdminHomeCalls(), 0);
});

test('saveDecisionRow guards missing status element and skips stale writes when decisionLoadVersion changes mid-flight', async () => {
  // Missing status element on throw and on error response
  const missingElThrow = createDecisionHarness({
    sb: { from: () => ({ upsert: async () => { throw new Error('offline'); } }) },
    elements: {},
  });
  assert.equal(await missingElThrow.saveDecisionRow('brand_logo', { logo_id: 'a' }, '#missing-el'), false);

  const missingElErr = createDecisionHarness({
    sb: { from: () => ({ upsert: async () => ({ error: { message: 'permission denied' } }) }) },
    elements: {},
  });
  assert.equal(await missingElErr.saveDecisionRow('brand_logo', { logo_id: 'a' }, '#missing-el'), false);

  // decisionLoadVersion incremented mid-flight during a thrown failure
  const statusElThrow = { textContent: '' };
  let harnessThrow;
  const sbThrow = {
    from: () => ({
      upsert: async () => {
        harnessThrow.bumpVersion();
        statusElThrow.textContent = 'Reloaded from server';
        throw new Error('network dropped');
      },
    }),
  };
  harnessThrow = createDecisionHarness({
    sb: sbThrow,
    elements: { '#dec-logo-status': statusElThrow },
  });
  assert.equal(await harnessThrow.saveDecisionRow('brand_logo', { logo_id: 'b' }, '#dec-logo-status'), false);
  assert.equal(statusElThrow.textContent, 'Reloaded from server');
  assert.deepEqual(harnessThrow.getAnswers(), {});

  // decisionLoadVersion incremented mid-flight during an error response
  const statusElErr = { textContent: '' };
  let harnessErr;
  const sbErr = {
    from: () => ({
      upsert: async () => {
        harnessErr.bumpVersion();
        statusElErr.textContent = 'Fresh status';
        return { error: { message: 'relation "decision_answers" does not exist' } };
      },
    }),
  };
  harnessErr = createDecisionHarness({
    sb: sbErr,
    elements: { '#dec-logo-status': statusElErr },
  });
  assert.equal(await harnessErr.saveDecisionRow('brand_logo', { logo_id: 'c' }, '#dec-logo-status'), false);
  assert.equal(statusElErr.textContent, 'Fresh status');
  assert.deepEqual(harnessErr.getAnswers(), {});
});

test('saveDecisionRow updates state, status text, progress, and home on success', async () => {
  const statusEl = { textContent: '' };
  const progressEl = { textContent: '' };
  const { saveDecisionRow, getAnswers, getRenderAdminHomeCalls } = createDecisionHarness({
    sb: { from: () => ({ upsert: async () => ({ error: null }) }) },
    elements: {
      '#dec-logo-status': statusEl,
      '#admin-decisions-progress': progressEl,
    },
  });

  const ok = await saveDecisionRow('brand_logo', { logo_id: 'faith-studio-signature' }, '#dec-logo-status');

  assert.equal(ok, true);
  assert.equal(statusEl.textContent, 'Saved!');
  assert.equal(progressEl.textContent, '1 / 5 answered');
  assert.deepEqual(getAnswers(), { brand_logo: { logo_id: 'faith-studio-signature' } });
  assert.equal(getRenderAdminHomeCalls(), 1);
});
