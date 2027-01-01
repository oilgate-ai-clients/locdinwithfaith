import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');

function read(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function extractFunctionBody(source, signature) {
  const start = source.indexOf(signature);
  assert.ok(start >= 0, `Could not find ${signature}`);
  const openBrace = source.indexOf('{', start + signature.length);
  assert.ok(openBrace >= 0, `Could not find opening brace for ${signature}`);
  let depth = 0;
  for (let i = openBrace; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(openBrace + 1, i);
    }
  }
  assert.fail(`Unclosed function body for ${signature}`);
}

test('sign-in.tsx redirects signed-in users, trims password email, and exposes aria-invalid, focus refs, and password toggle', async () => {
  const src = read('expo/app/sign-in.tsx');

  // 1. Redirect signed-in visitors away from /sign-in
  assert.match(
    src,
    /import\s+\{[^}]*\bRedirect\b[^}]*\}\s+from\s+["']expo-router["']/,
    'sign-in.tsx must import Redirect from expo-router'
  );
  assert.match(
    src,
    /if\s*\(\s*!auth\.loading\s*&&\s*auth\.session\s*\)\s*return\s*<Redirect\s+href=["']\/account["']\s*\/>/,
    'sign-in.tsx must redirect active sessions to /account when !auth.loading && auth.session'
  );

  // 2. submitPassword trims email before calling auth.signIn and auth.signUp
  const submitPasswordBody = extractFunctionBody(src, 'function submitPassword()');
  assert.match(
    submitPasswordBody,
    /const\s+to\s*=\s*email\.trim\(\)/,
    'submitPassword() must trim email into const to = email.trim()'
  );
  assert.match(
    submitPasswordBody,
    /auth\.signIn\(\s*to\s*,\s*password\s*\)/,
    'submitPassword() must pass trimmed email (to) to auth.signIn'
  );
  assert.match(
    submitPasswordBody,
    /auth\.signUp\(\s*to\s*,\s*password\s*\)/,
    'submitPassword() must pass trimmed email (to) to auth.signUp'
  );
  assert.doesNotMatch(
    submitPasswordBody,
    /auth\.sign(In|Up)\(\s*email\s*,/,
    'submitPassword() must not pass untrimmed email to auth.signIn or auth.signUp'
  );

  // 3. Execute submitPassword logic dynamically to prove trailing-space autofill email is trimmed
  const received = [];
  const fn = new Function(
    'email',
    'password',
    'mode',
    'emailLooksRight',
    'setInvalidField',
    'setProblem',
    'emailRef',
    'passwordRef',
    'run',
    'auth',
    'router',
    'setConfirm',
    'setMode',
    submitPasswordBody
  );
  await fn(
    '  client@example.com  ',
    'secretpass123',
    'in',
    (v) => /^\S+@\S+\.\S+$/.test(v.trim()),
    () => {},
    () => {},
    { current: { focus() {} } },
    { current: { focus() {} } },
    async (_doing, work) => {
      await work();
    },
    {
      signIn: async (e, p) => {
        received.push({ op: 'signIn', email: e, password: p });
      },
      signUp: async (e, p) => {
        received.push({ op: 'signUp', email: e, password: p });
        return false;
      },
    },
    { replace() {} },
    () => {},
    () => {}
  );
  assert.deepEqual(received, [{ op: 'signIn', email: 'client@example.com', password: 'secretpass123' }]);

  // 4. aria-invalid, error focus refs, and password visibility toggle
  const ariaInvalidMatches = src.match(/aria-invalid=/g) ?? [];
  assert.ok(
    ariaInvalidMatches.length >= 3,
    `Expected aria-invalid on code, email, and password inputs in sign-in.tsx (found ${ariaInvalidMatches.length})`
  );
  assert.match(src, /emailRef\.current\?\.focus\(\)/, 'sign-in.tsx must focus email input on email error');
  assert.match(src, /passwordRef\.current\?\.focus\(\)/, 'sign-in.tsx must focus password input on password error');
  assert.match(src, /codeRef\.current\?\.focus\(\)/, 'sign-in.tsx must focus code input on code error');
  assert.match(src, /secureTextEntry=\{\s*!showPassword\s*\}/, 'sign-in.tsx password input must toggle secureTextEntry');
  assert.match(src, /Show password|Hide password/, 'sign-in.tsx must provide an accessible password visibility toggle');
});

test('account.tsx guards auth.loading, validates name and phone on contact save, allows toggle saves, and labels loc photos', async () => {
  const src = read('expo/app/account.tsx');

  // 1. Loading guard before "Nothing booked yet"
  const loadingGuardIdx = src.indexOf('if (auth.loading)');
  const nothingBookedIdx = src.indexOf('Nothing booked yet');
  assert.ok(loadingGuardIdx > 0, 'account.tsx must guard auth.loading before rendering empty bookings');
  assert.ok(
    loadingGuardIdx < nothingBookedIdx,
    'account.tsx auth.loading guard must run before rendering Nothing booked yet'
  );
  const guardSlice = src.slice(loadingGuardIdx, loadingGuardIdx + 350);
  assert.match(guardSlice, /<Loading\s+rows=\{2\}\s*\/>/, 'account.tsx must render <Loading rows={2} /> while auth.loading is true');

  // 2. accessibilityLabel on uploaded loc photo Image
  assert.match(
    src,
    /<Image[^>]*accessibilityLabel=["']Uploaded loc photo["']/,
    'account.tsx uploaded loc photo <Image> must set accessibilityLabel="Uploaded loc photo"'
  );

  // 3. aria-invalid on Full name and Phone Field elements
  assert.match(
    src,
    /<Field[^>]*label=["']Full name["'][^>]*aria-invalid=/,
    'account.tsx Full name Field must expose aria-invalid'
  );
  assert.match(
    src,
    /<Field[^>]*label=["']Phone["'][^>]*aria-invalid=/,
    'account.tsx Phone Field must expose aria-invalid'
  );

  // 4. Execute save() dynamically to verify blank names and "abc" phones are rejected while notification toggles still save
  const saveBody = extractFunctionBody(
    src,
    'async function save(overrides?: { emailUpdates?: boolean; smsUpdates?: boolean })'
  );
  const runSave = async ({ name, phone, overrides }) => {
    let savedPayload = null;
    let problemText = undefined;
    let invalidField = undefined;
    const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
    const fn = new AsyncFunction(
      'overrides',
      'userId',
      'profile',
      'name',
      'phone',
      'emailUpdates',
      'smsUpdates',
      'setInvalidField',
      'setSaving',
      'setProblem',
      'setSettingsProblem',
      'saveMyProfile',
      'setEditingDetails',
      'toast',
      'setEmailUpdates',
      'setSmsUpdates',
      saveBody
    );
    await fn(
      overrides,
      '00000000-0000-0000-0000-000000000001',
      { loading: false, data: { preferred_service: '', sms_updates_opt_in: false, sms_consent_at: null } },
      name,
      phone,
      true,
      false,
      (v) => {
        invalidField = v;
      },
      () => {},
      (v) => {
        problemText = v;
      },
      () => {},
      async (payload) => {
        savedPayload = payload;
      },
      () => {},
      { show() {} },
      () => {},
      () => {}
    );
    return { savedPayload, problemText, invalidField };
  };

  // Blank name rejected
  const blankName = await runSave({ name: '   ', phone: '(555) 555-0100', overrides: undefined });
  assert.equal(blankName.savedPayload, null, 'save() must reject blank names');
  assert.ok(blankName.problemText, 'save() must set an error message for blank names');
  assert.equal(blankName.invalidField, 'name');

  // "abc" phone rejected
  const badPhone = await runSave({ name: 'Jordan Example', phone: 'abc', overrides: undefined });
  assert.equal(badPhone.savedPayload, null, 'save() must reject "abc" phones');
  assert.ok(badPhone.problemText, 'save() must set an error message for invalid phones');
  assert.equal(badPhone.invalidField, 'phone');

  // Valid international phone accepted
  const intlPhone = await runSave({ name: 'Jordan Example', phone: '+44 20 7946 0958', overrides: undefined });
  assert.ok(intlPhone.savedPayload, 'save() must accept valid international phone numbers');
  assert.equal(intlPhone.problemText, undefined);

  // Notification toggle save via overrides allowed even when phone is empty
  const toggleSave = await runSave({ name: 'Jordan Example', phone: '', overrides: { emailUpdates: false } });
  assert.ok(toggleSave.savedPayload, 'save(overrides) must allow email/SMS toggle saves without requiring a phone number');
  assert.equal(toggleSave.savedPayload.email_updates_opt_in, false);
});

test('book.tsx adds aria-invalid on mobile street address and visible labels above Step 4 inputs', () => {
  const src = read('expo/app/book.tsx');

  // 1. Mobile street address Input has aria-invalid={Boolean(show(problems.address))}
  assert.match(
    src,
    /<Input[\s\S]*?aria-invalid=\{Boolean\(show\(problems\.address\)\)\}[\s\S]*?accessibilityLabel="Mobile street address, required"/,
    'book.tsx mobile street address Input must pass aria-invalid={Boolean(show(problems.address))}'
  );

  // 2. Visible labels above Step 4 name, email, phone, and notes inputs
  const step4Start = src.indexOf('nativeID="book-name"');
  assert.ok(step4Start > 0, 'Could not locate Step 4 inputs in book.tsx');
  const step4Slice = src.slice(step4Start - 400, step4Start + 1800);

  assert.match(
    step4Slice,
    /<Text[^>]*>Full name<\/Text>[\s\S]*?nativeID="book-name"/,
    'Step 4 must render a visible "Full name" label above #book-name'
  );
  assert.match(
    step4Slice,
    /<Text[^>]*>Email address<\/Text>[\s\S]*?nativeID="book-email"/,
    'Step 4 must render a visible "Email address" label above #book-email'
  );
  assert.match(
    step4Slice,
    /<Text[^>]*>Phone number<\/Text>[\s\S]*?nativeID="book-phone"/,
    'Step 4 must render a visible "Phone number" label above #book-phone'
  );
  assert.match(
    step4Slice,
    /<Text[^>]*>Notes for Faith \(optional\)<\/Text>[\s\S]*?accessibilityLabel="Notes for Faith, optional"/,
    'Step 4 must render a visible "Notes for Faith (optional)" label above the notes input'
  );
});

test('admin/decisions.tsx rolls back optimistic decisions state on saveSetting failure and drops unused readDecisionAnswers fetch', async () => {
  const src = read('expo/app/admin/decisions.tsx');

  // 1. Unused readDecisionAnswers mount fetch removed
  assert.doesNotMatch(
    src,
    /readDecisionAnswers\s*\(/,
    'admin/decisions.tsx must remove the unused readDecisionAnswers() mount fetch'
  );
  assert.doesNotMatch(
    src,
    /\bdbAnswers\b/,
    'admin/decisions.tsx must not retain unused dbAnswers variable'
  );

  // 2. Concurrent decision switches disabled while savingKey is set
  assert.match(
    src,
    /<Switch[\s\S]*?disabled=\{Boolean\(savingKey\)\}/,
    'admin/decisions.tsx must disable decision switches while savingKey is set'
  );

  // 3. Execute persist() dynamically with a rejecting admin.saveSetting to prove rollback
  const persistBody = extractFunctionBody(
    src,
    'async function persist(key: string, next: AppDecisions, extraSettings: Record<string, string>, doneMessage: string)'
  );
  assert.match(persistBody, /const\s+previous\s*=\s*decisions/, 'persist() must capture const previous = decisions before optimistic update');
  assert.match(persistBody, /setDecisions\(\s*previous\s*\)/, 'persist() must restore setDecisions(previous) in catch');

  // Strip TypeScript casts so we can run persistBody directly in Node
  const runnableBody = persistBody.replace(/\s+as\s+unknown\s+as\s+Record<string,\s*string\s*\|\s*boolean>/g, '').replace(/\s+as\s+HandoffTaskKey/g, '');
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  const runPersist = new AsyncFunction(
    'key',
    'next',
    'extraSettings',
    'doneMessage',
    'decisions',
    'setSavingKey',
    'setProblem',
    'setDecisions',
    'admin',
    'SETTING',
    'saveDecisionAnswer',
    'auth',
    'studio',
    'toast',
    runnableBody
  );

  const initial = {
    logo: { brandLogoKey: 'logo-a' },
    handoff: { domain: { done: false, note: '' } },
  };
  const updated = {
    logo: { brandLogoKey: 'logo-a' },
    handoff: { domain: { done: true, note: '' } },
  };

  let current = initial;
  const states = [];
  let problemText = undefined;
  let savingKeyVal = undefined;

  await runPersist(
    'domain',
    updated,
    {},
    'Completed: Domain',
    current,
    (k) => {
      savingKeyVal = k;
    },
    (p) => {
      problemText = p;
    },
    (d) => {
      current = d;
      states.push(d);
    },
    {
      saveSetting: async () => {
        throw new Error('network down');
      },
    },
    { decisions: 'app_decisions_json' },
    async () => {},
    { email: 'admin@example.com' },
    { reload() {} },
    { show() {} }
  );

  assert.equal(states.length, 2, 'persist() should optimistically set next, then roll back to previous on error');
  assert.deepEqual(states[0], updated);
  assert.deepEqual(states[1], initial);
  assert.deepEqual(current, initial, 'decisions state must roll back to previous when admin.saveSetting rejects');
  assert.ok(problemText, 'persist() must surface an error message when saveSetting rejects');
  assert.equal(savingKeyVal, undefined, 'persist() must clear savingKey in finally');
});
