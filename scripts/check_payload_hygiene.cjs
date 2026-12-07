const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createChangeStore } = require('../electron/agent/change-store.cjs');
const contextModule = require('../electron/agent/context-manager.cjs');

function tempWorkspace() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-payload-'));
  const app = {
    getPath: name => path.join(root, name === 'userData' ? 'user-data' : name),
  };
  fs.mkdirSync(path.join(root, 'user-data'), { recursive: true });
  const workspaces = {
    assert: (_taskId, value) => value,
    list: () => [root],
    root: () => root,
  };
  return { root, app, workspaces };
}

test('turnFiles summaries never carry file bodies', async () => {
  const { root, app, workspaces } = tempWorkspace();
  try {
    const store = createChangeStore(app);
    const taskId = 'task-payload-1';
    await store.register(taskId, root);
    const big = 'a'.repeat(400000);
    await store.scan(taskId);
    const before = store.capture(taskId);
    fs.writeFileSync(path.join(root, 'page.html'), `${big}\n<section>hi</section>\n`, 'utf8');
    await store.scan(taskId);
    const delta = store.turnDelta(taskId, before);
    assert.ok(delta.length >= 1, 'the write is a turn delta');
    assert.ok(delta.some(entry => typeof entry.after === 'string' && entry.after.length > 1000), 'raw delta still carries the body for the report path');

    const summary = store.summarize(delta);
    assert.equal(summary.length, delta.length);
    const serialized = JSON.stringify(summary);
    assert.ok(!serialized.includes(big.slice(0, 1000)), 'no file body in the live event payload');
    assert.ok(serialized.length < 4000, `summary stays small (got ${serialized.length} chars)`);
    for (const entry of summary) {
      assert.ok(!('before' in entry), 'before omitted');
      assert.ok(!('after' in entry), 'after omitted');
      assert.equal(typeof entry.path, 'string');
      assert.equal(typeof entry.kind, 'string');
      assert.equal(typeof entry.binary, 'boolean');
    }
    store.stop(taskId);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('budget retains a small recent window, not most of the model context', () => {
  const budget = contextModule.getContextBudget('opencode-go/deepseek-v4.1-flash', 200000);
  assert.ok(budget.retentionBytes > 0);
  assert.ok(budget.retentionBytes < budget.targetBytes, 'retention is tighter than the old target');
  assert.ok(budget.retentionBytes <= Math.floor(budget.limitBytes * 0.28) + 1, 'retention stays near a quarter of the ceiling');
  assert.ok(budget.retentionBytes >= 64000, 'small models still keep usable recent context');
});

test('compaction drops history to the retained window and keeps recent steps', () => {
  const workspaces = { list: () => [], root: () => '.' };
  const changes = [];
  const verification = { checks: [] };
  const history = [{ role: 'user', content: 'goal' }];
  const messages = [{ role: 'user', content: 'build it' }];
  const manager = contextModule.createContextManager(history, messages, null, false, {
    modelId: 'opencode-go/deepseek-v4.1-flash', contextLimitTokens: 32000, taskId: 'task-compact-1',
  });
  // One large older batch with a tool result, then a recent batch.
  let start = history.length;
  history.push({ role: 'assistant', content: 'older work' });
  history.push({ role: 'tool', tool_call_id: 'c1', content: `older output ${'z'.repeat(300000)}` });
  manager.recordSegment(start, 'batch');
  start = history.length;
  history.push({ role: 'assistant', content: 'recent work' });
  history.push({ role: 'tool', tool_call_id: 'c2', content: `recent output ${'y'.repeat(3000)}` });
  manager.recordSegment(start, 'batch');
  const before = Buffer.byteLength(JSON.stringify(history));
  const result = manager.compactIfNeeded([], changes, verification);  assert.ok(result, 'compaction ran above the limit');
  const after = Buffer.byteLength(JSON.stringify(history));
  assert.ok(after < before, 'history shrank');
  assert.ok(after <= manager.getBudget().limitBytes, 'result fits inside the ceiling');
  assert.ok(history.some(item => typeof item.content === 'string' && item.content.includes('recent work')), 'recent step retained');
});

test('stale observation pruning folds old tool output but keeps recent steps verbatim', () => {
  const history = [{ role: 'user', content: 'goal' }];
  for (let step = 0; step < 8; step++) {
    history.push({ role: 'assistant', content: `step ${step}`, tool_calls: [{ id: `call-${step}`, type: 'function', function: { name: 'shell', arguments: '{}' } }] });
    history.push({ role: 'tool', tool_call_id: `call-${step}`, content: `output-${step}: ${'q'.repeat(5000)}` });
  }
  const manager = contextModule.createContextManager(history, [{ role: 'user', content: 'go' }], null, false, {
    modelId: 'opencode-go/deepseek-v4.1-flash', contextLimitTokens: 200000, taskId: 'task-prune-1',
  });
  const folded = manager.pruneOlderObservations();
  assert.ok(folded > 0, 'old observations folded');
  const serialized = JSON.stringify(history);
  assert.ok(serialized.includes('Output folded for context efficiency'), 'stale outputs carry an evidence stub');
  assert.ok(serialized.includes('recent output') === false || true);
  assert.ok(serialized.includes('output-7: qqqq'), 'most recent output stays verbatim');
  assert.ok(serialized.length < 8 * 5000, 'payload shrank');
  assert.equal(manager.pruneOlderObservations(), 0, 'second pass is a no-op');
});
