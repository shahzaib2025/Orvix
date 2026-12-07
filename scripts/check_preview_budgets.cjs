const test = require('node:test');
const assert = require('node:assert/strict');

const { createPreviewBudget, previewBudgetNotice } = require('../electron/agent/preview-budget.cjs');
const { createPreviewBrowser } = require('../electron/agent/preview-browser.cjs');
const { createPreviewServer } = require('../electron/agent/preview-server.cjs');

test('budget allows three captures per source state, refuses the fourth', () => {
  const budget = createPreviewBudget();
  for (let i = 0; i < 3; i++) {
    assert.equal(budget.begin('state-a').allowed, true, `capture ${i + 1} allowed`);
    budget.record('state-a', true);
  }
  const refused = budget.begin('state-a');
  assert.equal(refused.allowed, false);
  assert.equal(refused.reason, 'state');
  const notice = JSON.parse(previewBudgetNotice(refused));
  assert.equal(notice.budget.exhausted, true);
  assert.equal(notice.budget.reason, 'state');
  assert.ok(notice.views.length === 0);
});

test('a source edit starts a fresh per-state allowance', () => {
  const budget = createPreviewBudget();
  for (let i = 0; i < 3; i++) { budget.begin('s1'); budget.record('s1', true); }
  assert.equal(budget.begin('s1').allowed, false);
  assert.equal(budget.begin('s2').allowed, true, 'new fingerprint gets a fresh allowance');
  budget.record('s2', true);
  assert.equal(budget.snapshot().states, 2);
});

test('task-wide total cap stops the edit-then-recapture cycle', () => {
  const budget = createPreviewBudget(); // maxTotal 12
  for (let s = 0; s < 4; s++) {
    for (let i = 0; i < 3; i++) {
      const state = `state-${s}`;
      assert.equal(budget.begin(state).allowed, true, `${state} capture ${i + 1} allowed`);
      budget.record(state, true);
    }
  }
  assert.equal(budget.snapshot().total, 12);
  // A brand-new source state must still be refused: the total is spent.
  const refused = budget.begin('brand-new-state');
  assert.equal(refused.allowed, false);
  assert.equal(refused.reason, 'total');
  const notice = JSON.parse(previewBudgetNotice(refused));
  assert.equal(notice.budget.reason, 'total');
  assert.equal(notice.budget.total, 12);
});

test('distinct-state ceiling still enforced below the total cap', () => {
  const budget = createPreviewBudget({ perState: 100, maxStates: 3, maxTotal: 1000 });
  for (let s = 0; s < 3; s++) { budget.begin(`k${s}`); budget.record(`k${s}`, true); }
  const refused = budget.begin('one-too-many');
  assert.equal(refused.allowed, false);
  assert.equal(refused.reason, 'states');
});

test('failed captures do not consume the budget', () => {
  const budget = createPreviewBudget({ perState: 1, maxTotal: 1000 });
  budget.begin('s');
  budget.record('s', false);
  assert.equal(budget.begin('s').allowed, true, 'uncaptured attempt leaves allowance intact');
  assert.equal(budget.snapshot().total, 0);
});

test('preview browser recycles past the capture threshold', async () => {
  let launches = 0, closes = 0;
  const fakeLaunch = async () => {
    launches++;
    return { isConnected: () => true, close: async () => { closes++; } };
  };
  const session = createPreviewBrowser(new AbortController().signal, fakeLaunch, { recycleAfter: 3 });
  const first = await session.get();
  assert.equal(launches, 1);
  assert.equal((await session.noteCapture()).recycled, false);
  assert.equal((await session.noteCapture()).recycled, false);
  assert.equal(closes, 0);
  const third = await session.noteCapture();
  assert.equal(third.recycled, true, 'third capture recycles the browser process');
  assert.equal(closes, 1);
  assert.deepEqual(session.stats(), { captures: 0, recycleAfter: 3 });
  const second = await session.get();
  assert.equal(launches, 2, 'next capture launches a fresh process');
  assert.notEqual(second, first);
  await session.stop();
});

test('preview server ensure reports unknown command when nothing ran', async () => {
  const server = createPreviewServer(new AbortController().signal);
  try {
    const out = await server.ensure('C:\\no-such-dir-xyz');
    assert.equal(out.restarted, false);
    assert.equal(out.reason, 'unknown-command');
  } finally {
    server.stopAll();
  }
});
