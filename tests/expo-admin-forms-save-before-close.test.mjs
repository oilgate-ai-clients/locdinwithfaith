import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');

function read(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function extractFunctionBody(source, signatureRegex, label) {
  const match = signatureRegex.exec(source);
  assert.ok(match, `Could not find ${label}`);
  const openBrace = source.indexOf('{', match.index + match[0].length - 1);
  assert.ok(openBrace >= 0, `Could not find opening brace for ${label}`);
  let depth = 0;
  for (let i = openBrace; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(openBrace + 1, i);
    }
  }
  assert.fail(`Unclosed function body for ${label}`);
}

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test('photos.tsx persist returns Promise<boolean> and saveDraft awaits persist before closing', async () => {
  const src = read('expo/app/admin/photos.tsx');

  const persistBody = extractFunctionBody(
    src,
    /async function persist\([^)]*\)(?:\s*:\s*Promise<boolean>)?\s*\{/,
    'async function persist'
  );
  const saveDraftBody = extractFunctionBody(
    src,
    /async function saveDraft\([^)]*\)\s*\{/,
    'async function saveDraft'
  );

  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  const buildHarness = ({ saveSettingImpl, initialDraft, initialSaving = false, blocked = false }) => {
    let open = 'portfolio_1';
    let saving = initialSaving;
    let problem = undefined;
    const savingHistory = [];
    const toasts = [];
    let reloadCount = 0;
    let saveSettingCalls = 0;
    const draft = { ...initialDraft };
    const portfolioLoad = { loading: false, failed: false, blocked };
    const portfolio = [
      {
        slot: 'portfolio_1',
        url: 'https://example.com/photo.jpg',
        caption: 'Old caption',
        instagram: '',
        service: '',
        featured: false,
        hidden: false,
        aspect: 1,
      },
    ];

    const persistFn = new AsyncFunction(
      'next',
      'done',
      'portfolioLoad',
      'setProblem',
      'admin',
      'SETTING',
      'images',
      'toast',
      persistBody
    );

    const saveDraftFn = new AsyncFunction(
      'photo',
      'saving',
      'portfolioLoad',
      'setSaving',
      'draft',
      'setProblem',
      'setOpen',
      'persist',
      'portfolio',
      saveDraftBody
    );

    const admin = {
      saveSetting: (payload) => {
        saveSettingCalls += 1;
        return saveSettingImpl(payload);
      },
    };
    const SETTING = { portfolio: 'portfolio_json' };
    const images = {
      reload() {
        reloadCount += 1;
      },
    };
    const toast = {
      show(entry) {
        toasts.push(entry);
      },
    };
    const setProblem = (v) => {
      problem = v;
    };
    const setOpen = (v) => {
      open = v;
    };
    const setSaving = (v) => {
      saving = v;
      savingHistory.push(v);
    };

    const persist = (next, done) => persistFn(next, done, portfolioLoad, setProblem, admin, SETTING, images, toast);
    const saveDraft = (photo = portfolio[0]) =>
      saveDraftFn(photo, saving, portfolioLoad, setSaving, draft, setProblem, setOpen, persist, portfolio);

    return {
      saveDraft,
      getState: () => ({ open, saving, savingHistory, problem, toasts, reloadCount, saveSettingCalls, draft }),
    };
  };

  // 1. Rejected save keeps editor open, preserves draft, shows problem, and resets saving in finally
  {
    const deferred = createDeferred();
    const h = buildHarness({
      saveSettingImpl: () => deferred.promise,
      initialDraft: { caption: 'Fresh retwist', instagram: 'https://www.instagram.com/p/abc/', service: 'retwist' },
    });

    const pending = h.saveDraft();
    assert.equal(h.getState().saving, true, 'saveDraft must set saving=true while request is in flight');
    assert.equal(h.getState().open, 'portfolio_1', 'Editor must remain open while save is pending');

    // Re-entrant call while saving must be ignored
    await h.saveDraft();
    assert.equal(h.getState().saveSettingCalls, 1, 'Re-entrant saveDraft call must not trigger a duplicate save');

    deferred.reject(new Error('network drop'));
    await pending;

    const state = h.getState();
    assert.equal(state.open, 'portfolio_1', 'Failed save must keep photo editor open');
    assert.equal(state.draft.caption, 'Fresh retwist', 'Failed save must preserve typed draft');
    assert.equal(state.saving, false, 'Failed save must reset saving to false in finally');
    assert.ok(state.problem, 'Failed save must set problem banner');
    assert.equal(state.toasts.length, 0, 'Failed save must not show success toast');
  }

  // 2. Synchronous throw from admin.saveSetting still keeps editor open and resets saving
  {
    const h = buildHarness({
      saveSettingImpl: () => {
        throw new Error('sync failure');
      },
      initialDraft: { caption: 'Sync error test', instagram: '', service: '' },
    });

    await h.saveDraft();
    const state = h.getState();
    assert.equal(state.open, 'portfolio_1', 'Synchronous throw must keep photo editor open');
    assert.equal(state.saving, false, 'Synchronous throw must reset saving to false so Faith can retry');
    assert.ok(state.problem, 'Synchronous throw must set problem banner');
  }

  // 3. Invalid Instagram URL sets problem immediately without toggling saving or closing
  {
    const h = buildHarness({
      saveSettingImpl: async () => {},
      initialDraft: { caption: 'Bad link', instagram: 'http://example.com/not-ig', service: '' },
    });

    await h.saveDraft();
    const state = h.getState();
    assert.equal(state.open, 'portfolio_1', 'Invalid Instagram link must keep photo editor open');
    assert.deepEqual(state.savingHistory, [], 'Invalid Instagram link must not toggle saving');
    assert.equal(state.saveSettingCalls, 0, 'Invalid Instagram link must not call admin.saveSetting');
    assert.ok(state.problem, 'Invalid Instagram link must set problem');
  }

  // 4. Resolved save closes editor and resets saving
  {
    const deferred = createDeferred();
    const h = buildHarness({
      saveSettingImpl: () => deferred.promise,
      initialDraft: { caption: 'Saved caption', instagram: '', service: 'retwist' },
    });

    const pending = h.saveDraft();
    assert.equal(h.getState().open, 'portfolio_1', 'Editor must stay open until saveSetting resolves');
    assert.equal(h.getState().saving, true, 'saving must be true while pending');

    deferred.resolve();
    await pending;

    const state = h.getState();
    assert.equal(state.open, undefined, 'Resolved save must close photo editor');
    assert.equal(state.saving, false, 'Resolved save must reset saving to false');
    assert.equal(state.reloadCount, 1, 'Resolved save must reload images');
    assert.equal(state.toasts.length, 1, 'Resolved save must show confirmation toast');
  }
});

test('photos.tsx disables Save details and Cancel while saving and shows Saving... label', () => {
  const src = read('expo/app/admin/photos.tsx');

  assert.match(
    src,
    /const\s+\[saving,\s*setSaving\]\s*=\s*useState\(false\)/,
    'photos.tsx must declare saving state initialized to false'
  );
  assert.match(
    src,
    /<Button\s+[^>]*disabled=\{saving\}[^>]*onPress=\{\(\)\s*=>\s*saveDraft\(p\)\}[^>]*>\{saving\s*\?\s*["']Saving\.\.\.["']\s*:\s*["']Save details["']\}<\/Button>/,
    'Save details button must be disabled while saving and show "Saving..."'
  );
  assert.match(
    src,
    /<Button\s+[^>]*variant=["']ghost["'][^>]*disabled=\{saving\}[^>]*onPress=\{\(\)\s*=>\s*setOpen\(undefined\)\}[^>]*>Cancel<\/Button>/,
    'Cancel button in photos.tsx must be disabled while saving'
  );
});

test('reviews.tsx attempt/setMeta returns Promise<boolean> and saveReply awaits setMeta before closing', async () => {
  const src = read('expo/app/admin/reviews.tsx');

  const attemptBody = extractFunctionBody(
    src,
    /async function attempt\(action:\s*\(\)\s*=>\s*Promise<void>,\s*done:\s*string\):\s*Promise<boolean>\s*\{/,
    'async function attempt'
  );
  const saveReplyBody = extractFunctionBody(
    src,
    /async function saveReply\([^)]*\)\s*\{/,
    'async function saveReply'
  );

  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  const buildHarness = ({ saveSettingImpl, initialReply = 'Thank you so much!', blocked = false }) => {
    let replying = 'rev_1';
    let savingReply = false;
    const toasts = [];
    let saveSettingCalls = 0;
    const reply = initialReply;
    const meta = {};
    const reviewsLoad = { loading: false, failed: false, blocked };
    const SETTING = { reviewMeta: 'review_meta_json' };

    const attemptFn = new AsyncFunction('action', 'done', 'toast', attemptBody);
    const saveReplyFn = new AsyncFunction(
      'id',
      'savingReply',
      'reviewsLoad',
      'setSavingReply',
      'setMeta',
      'reply',
      'setReplying',
      saveReplyBody
    );

    const admin = {
      saveSetting: (payload) => {
        saveSettingCalls += 1;
        return saveSettingImpl(payload);
      },
    };
    const toast = {
      show(entry) {
        toasts.push(entry);
      },
    };
    const attempt = (action, done) => attemptFn(action, done, toast);
    const setMeta = (id, patch, done) =>
      attempt(
        () => admin.saveSetting({ [SETTING.reviewMeta]: JSON.stringify({ ...meta, [id]: { ...meta[id], ...patch } }) }),
        done
      );
    const setReplying = (v) => {
      replying = v;
    };
    const setSavingReply = (v) => {
      savingReply = v;
    };

    const saveReply = (id = 'rev_1') =>
      saveReplyFn(id, savingReply, reviewsLoad, setSavingReply, setMeta, reply, setReplying);

    return {
      saveReply,
      getState: () => ({ replying, savingReply, toasts, saveSettingCalls, reply }),
    };
  };

  // 1. Rejected save keeps reply editor open, preserves typed reply, blocks re-entry, and resets savingReply
  {
    const deferred = createDeferred();
    const h = buildHarness({
      saveSettingImpl: () => deferred.promise,
      initialReply: 'Appreciate you coming in!',
    });

    const pending = h.saveReply('rev_1');
    assert.equal(h.getState().savingReply, true, 'saveReply must set savingReply=true while in flight');
    assert.equal(h.getState().replying, 'rev_1', 'Reply editor must remain open while save is pending');

    await h.saveReply('rev_1');
    assert.equal(h.getState().saveSettingCalls, 1, 'Re-entrant saveReply call must not trigger a duplicate save');

    deferred.reject(new Error('network drop'));
    await pending;

    const state = h.getState();
    assert.equal(state.replying, 'rev_1', 'Failed reply save must keep reply editor open');
    assert.equal(state.reply, 'Appreciate you coming in!', 'Failed reply save must preserve typed reply');
    assert.equal(state.savingReply, false, 'Failed reply save must reset savingReply to false in finally');
    assert.equal(state.toasts.length, 1, 'Failed reply save must show error toast');
    assert.equal(state.toasts[0].symbol, 'exclamationmark.triangle');
  }

  // 2. Synchronous throw from admin.saveSetting keeps editor open and resets savingReply
  {
    const h = buildHarness({
      saveSettingImpl: () => {
        throw new Error('sync failure');
      },
      initialReply: 'Retryable reply',
    });

    await h.saveReply('rev_1');
    const state = h.getState();
    assert.equal(state.replying, 'rev_1', 'Synchronous throw must keep reply editor open');
    assert.equal(state.savingReply, false, 'Synchronous throw must reset savingReply to false');
  }

  // 3. Resolved save closes reply editor and resets savingReply
  {
    const deferred = createDeferred();
    const h = buildHarness({
      saveSettingImpl: () => deferred.promise,
      initialReply: 'See you next month!',
    });

    const pending = h.saveReply('rev_1');
    assert.equal(h.getState().replying, 'rev_1', 'Reply editor must stay open until saveSetting resolves');
    assert.equal(h.getState().savingReply, true, 'savingReply must be true while pending');

    deferred.resolve();
    await pending;

    const state = h.getState();
    assert.equal(state.replying, undefined, 'Resolved reply save must close reply editor');
    assert.equal(state.savingReply, false, 'Resolved reply save must reset savingReply to false');
    assert.equal(state.toasts.length, 1, 'Resolved reply save must show confirmation toast');
    assert.equal(state.toasts[0].symbol, 'checkmark.circle');
  }
});

test('reviews.tsx disables Save reply and Cancel while saving and shows Saving... label', () => {
  const src = read('expo/app/admin/reviews.tsx');

  assert.match(
    src,
    /const\s+\[savingReply,\s*setSavingReply\]\s*=\s*useState\(false\)/,
    'reviews.tsx must declare savingReply state initialized to false'
  );
  assert.match(
    src,
    /<Button\s+[^>]*disabled=\{savingReply\}[^>]*onPress=\{\(\)\s*=>\s*saveReply\(r\.id\)\}[^>]*>\{savingReply\s*\?\s*["']Saving\.\.\.["']\s*:\s*["']Save reply["']\}<\/Button>/,
    'Save reply button must be disabled while saving and show "Saving..."'
  );
  assert.match(
    src,
    /<Button\s+[^>]*variant=["']ghost["'][^>]*disabled=\{savingReply\}[^>]*onPress=\{\(\)\s*=>\s*setReplying\(undefined\)\}[^>]*>Cancel<\/Button>/,
    'Cancel button in reviews.tsx must be disabled while savingReply'
  );
});
