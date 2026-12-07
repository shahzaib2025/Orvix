const test = require('node:test');
const assert = require('node:assert/strict');
const { createPreviewBudget } = require('../electron/agent/preview-budget.cjs');

test('an unchanged source state is bounded; a source edit starts a fresh allowance', () => {
  const budget = createPreviewBudget({ perState: 3, maxStates: 8 });
  for (let i = 0; i < 3; i++) {
    assert.equal(budget.begin('state-a').allowed, true, String(i));
    budget.record('state-a', true);
  }
  const blocked = budget.begin('state-a');
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.reason, 'state');
  assert.equal(blocked.calls, 3);

  // The final post-edit capture is the whole point: a new fingerprint is allowed.
  assert.equal(budget.begin('state-b').allowed, true);
  budget.record('state-b', true);
  assert.deepEqual(budget.snapshot(), { fingerprint: 'state-b', calls: 1, total: 4, states: 2, perState: 3, maxStates: 8, maxTotal: 12 });
});

test('failed, declined, or empty captures do not consume the allowance', () => {
  const budget = createPreviewBudget({ perState: 2, maxStates: 8 });
  assert.equal(budget.begin('state-a').allowed, true);
  budget.record('state-a', false);
  assert.equal(budget.begin('state-a').allowed, true);
  budget.record('state-a', true);
  assert.equal(budget.begin('state-a').allowed, true);
  budget.record('state-a', true);
  assert.equal(budget.begin('state-a').allowed, false);
  assert.equal(budget.snapshot().states, 1);
});

test('a task-wide state ceiling stops a runaway edit and capture cycle', () => {
  const budget = createPreviewBudget({ perState: 2, maxStates: 8 });
  for (let i = 0; i < 8; i++) {
    assert.equal(budget.begin(`state-${i}`).allowed, true, String(i));
    budget.record(`state-${i}`, true);
  }
  const blocked = budget.begin('state-8');
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.reason, 'states');
  assert.equal(blocked.maxStates, 8);

  // A previously captured state may still be revisited within its own allowance.
  assert.equal(budget.begin('state-3').allowed, true);
  budget.record('state-3', true);
  assert.equal(budget.begin('state-3').allowed, false);
  assert.equal(budget.begin('state-3').reason, 'state');
});

test('without a source fingerprint the legacy per-turn call cap still applies', () => {
  const budget = createPreviewBudget({ perState: 3, maxStates: 8 });
  for (let i = 0; i < 3; i++) {
    assert.equal(budget.begin('').allowed, true, String(i));
    budget.record('', true);
  }
  const blocked = budget.begin('');
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.reason, 'calls');
  assert.equal(budget.snapshot().states, 0);
});

test('the tool refuses a fourth capture of the same source but allows the post-edit capture', async t => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { createTools } = require('../electron/agent/tools.cjs');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-preview-budget-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  fs.writeFileSync(path.join(directory, 'index.html'), '<!doctype html><html><body>fixture</body></html>');

  let fingerprint = 'state-a';
  let previews = 0;
  const changes = { list: () => [], register: async () => {}, markFile: () => {}, capture: () => ({ files: {} }) };
  const workspaces = { assert: (_taskId, file) => path.resolve(file), list: () => [directory], open: async () => ({}) };
  const tools = createTools(changes, workspaces, {}, 'task', new AbortController().signal,
    async () => true, async () => true, () => {}, {}, async () => true, () => ({}),
    async () => {
      previews++;
      return { url: 'http://127.0.0.1:1/', views: [{ width: 1440, height: 900, metrics: {} }] };
    },
    {}, 'Full access', {
      getSourceFingerprint: () => fingerprint,
      validatePreview: async () => ({ status: 'unchecked' })
    });

  const capture = async () => JSON.parse(await tools.call('preview_website', { directory, url: 'http://127.0.0.1:1/', screenshots: true }, true));
  for (let i = 0; i < 3; i++) assert.equal((await capture()).views.length, 1, String(i));

  const blocked = await capture();
  assert.deepEqual(blocked.views, []);
  assert.equal(blocked.reviewStatus, 'not_run');
  assert.equal(blocked.budget.exhausted, true);
  assert.equal(blocked.budget.reason, 'state');
  assert.equal(previews, 3);

  fingerprint = 'state-b';
  assert.equal((await capture()).views.length, 1);
  assert.equal(previews, 4);
});
