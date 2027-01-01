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

test('account.tsx renders LoadFailed with Retry when myPhotos.failed is true while keeping upload controls visible', () => {
  const src = read('expo/app/account.tsx');

  const photosGroupStart = src.indexOf('<Group title="My Loc Photos">');
  assert.ok(photosGroupStart >= 0, 'Could not locate My Loc Photos group in expo/app/account.tsx');
  const photosGroupEnd = src.indexOf('</Group>', photosGroupStart);
  assert.ok(photosGroupEnd > photosGroupStart, 'Could not locate closing </Group> for My Loc Photos');
  const photosSection = src.slice(photosGroupStart, photosGroupEnd);

  const loadingIdx = photosSection.indexOf('myPhotos.loading ?');
  const failedIdx = photosSection.indexOf('myPhotos.failed ?');
  const dataIdx = photosSection.indexOf('myPhotos.data?.length ?');
  const emptyIdx = photosSection.indexOf('No photos uploaded yet.');

  assert.ok(loadingIdx >= 0, 'My Loc Photos must check myPhotos.loading');
  assert.ok(failedIdx > loadingIdx, 'My Loc Photos must check myPhotos.failed after myPhotos.loading');
  assert.ok(dataIdx > failedIdx, 'My Loc Photos must check myPhotos.failed before myPhotos.data?.length');
  assert.ok(emptyIdx > dataIdx, 'My Loc Photos must render empty state after myPhotos.data?.length');

  assert.match(
    photosSection,
    /<LoadFailed\s+what=["']Your photos["']\s+onRetry=\{myPhotos\.reload\}\s*\/>/,
    'My Loc Photos must render <LoadFailed what="Your photos" onRetry={myPhotos.reload} /> on failure'
  );
  assert.match(
    photosSection,
    /<Problem>\{photoProblem\}<\/Problem>/,
    'My Loc Photos must keep <Problem>{photoProblem}</Problem> visible'
  );
  assert.match(
    photosSection,
    /onPress=\{pickAndUploadPhoto\}/,
    'My Loc Photos must keep the photo upload button visible'
  );
});

test('account.tsx mounts Problem for settingsProblem inside Settings below the Email and SMS toggles', () => {
  const src = read('expo/app/account.tsx');

  assert.match(
    src,
    /const\s+\[settingsProblem,\s*setSettingsProblem\]\s*=\s*useState<string\s*\|\s*undefined>\(\)/,
    'account.tsx must declare settingsProblem state alongside problem'
  );

  const settingsStart = src.indexOf('<Group title="Settings">');
  assert.ok(settingsStart >= 0, 'Could not locate Settings group in expo/app/account.tsx');
  const settingsEnd = src.indexOf('</Group>', settingsStart);
  assert.ok(settingsEnd > settingsStart, 'Could not locate closing </Group> for Settings');
  const settingsSection = src.slice(settingsStart, settingsEnd);

  const emailToggleIdx = settingsSection.indexOf('Email me about my appointments');
  const smsToggleIdx = settingsSection.indexOf('Text me about my appointments');
  const settingsProblemIdx = settingsSection.indexOf('<Problem>{settingsProblem}</Problem>');

  assert.ok(emailToggleIdx >= 0, 'Settings must render Email toggle');
  assert.ok(smsToggleIdx > emailToggleIdx, 'Settings must render SMS toggle after Email toggle');
  assert.ok(
    settingsProblemIdx > smsToggleIdx,
    'Settings must mount <Problem>{settingsProblem}</Problem> below the Email and SMS Toggle controls'
  );
  assert.doesNotMatch(
    settingsSection,
    /\beditingDetails\b/,
    'Settings error banner must not be gated behind editingDetails'
  );
});

test('account.tsx save() routes toggle save errors to settingsProblem, clears on next toggle/success, and isolates form errors in problem', async () => {
  const src = read('expo/app/account.tsx');
  const saveBody = extractFunctionBody(
    src,
    'async function save(overrides?: { emailUpdates?: boolean; smsUpdates?: boolean })'
  );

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

  const runSave = async ({
    name = 'Jordan Example',
    phone = '5555550100',
    emailUpdates = true,
    smsUpdates = false,
    overrides,
    initialProblem = undefined,
    initialSettingsProblem = undefined,
    shouldFail = false,
  }) => {
    let problem = initialProblem;
    let settingsProblem = initialSettingsProblem;
    let invalidField = undefined;
    let currentEmail = emailUpdates;
    let currentSms = smsUpdates;
    let savedPayload = null;
    const settingsProblemHistory = [];

    await fn(
      overrides,
      '00000000-0000-0000-0000-000000000001',
      { loading: false, data: { preferred_service: '', sms_updates_opt_in: false, sms_consent_at: null } },
      name,
      phone,
      emailUpdates,
      smsUpdates,
      (v) => {
        invalidField = v;
      },
      () => {},
      (v) => {
        problem = v;
      },
      (v) => {
        settingsProblem = v;
        settingsProblemHistory.push(v);
      },
      async (payload) => {
        if (shouldFail) throw new Error('network error');
        savedPayload = payload;
      },
      () => {},
      { show() {} },
      (v) => {
        currentEmail = v;
      },
      (v) => {
        currentSms = v;
      }
    );

    return {
      problem,
      settingsProblem,
      settingsProblemHistory,
      invalidField,
      currentEmail,
      currentSms,
      savedPayload,
    };
  };

  // 1. Toggle save failure reverts toggle and writes error to settingsProblem without touching problem
  const failedEmailToggle = await runSave({
    emailUpdates: true,
    smsUpdates: false,
    overrides: { emailUpdates: false },
    shouldFail: true,
  });
  assert.equal(failedEmailToggle.currentEmail, true, 'Failed email toggle save must revert emailUpdates');
  assert.ok(failedEmailToggle.settingsProblem, 'Failed toggle save must set settingsProblem');
  assert.equal(failedEmailToggle.problem, undefined, 'Failed toggle save must not write to form problem');
  assert.equal(
    failedEmailToggle.settingsProblemHistory[0],
    undefined,
    'Toggle save must clear any previous settingsProblem before attempting save'
  );

  // 2. Subsequent successful toggle save clears settingsProblem
  const retriedToggle = await runSave({
    emailUpdates: true,
    smsUpdates: false,
    overrides: { smsUpdates: true },
    initialSettingsProblem: 'Previous settings error',
    shouldFail: false,
  });
  assert.ok(retriedToggle.savedPayload, 'Successful toggle save must persist payload');
  assert.equal(retriedToggle.settingsProblem, undefined, 'Successful toggle save must clear settingsProblem');

  // 3. Contact form validation error writes to problem and leaves settingsProblem untouched
  const invalidForm = await runSave({
    name: '   ',
    phone: '5555550100',
    overrides: undefined,
    initialSettingsProblem: undefined,
  });
  assert.ok(invalidForm.problem, 'Blank name validation must set problem');
  assert.equal(invalidForm.invalidField, 'name');
  assert.equal(invalidForm.settingsProblem, undefined, 'Form validation error must not leak into settingsProblem');
  assert.equal(invalidForm.settingsProblemHistory.length, 0, 'Form validation error must not touch settingsProblem');

  // 4. Contact form save failure writes to problem and leaves settingsProblem untouched
  const failedFormSave = await runSave({
    overrides: undefined,
    shouldFail: true,
  });
  assert.ok(failedFormSave.problem, 'Failed contact form save must set problem');
  assert.equal(failedFormSave.settingsProblem, undefined, 'Failed contact form save must not set settingsProblem');

  // 5. Successful contact form save clears stale settingsProblem
  const succeededFormSave = await runSave({
    overrides: undefined,
    initialSettingsProblem: 'Stale settings error',
    shouldFail: false,
  });
  assert.ok(succeededFormSave.savedPayload, 'Successful contact form save must persist payload');
  assert.equal(succeededFormSave.settingsProblem, undefined, 'Successful save must clear stale settingsProblem');
});
