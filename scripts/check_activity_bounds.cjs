const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ts = require('typescript');

const source = path.resolve(__dirname, '../src/components/agentActivityBounds.ts');
const secrets = path.resolve(__dirname, '../src/components/agentSecrets.ts');
const dashboardSource = path.resolve(__dirname, '../src/components/AgentDashboard.tsx');

// Compile the real helper modules with the project's TypeScript install so the
// test exercises shipped code, not a copy. Avoids spawning a bundler binary.
const bundleDir = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-bounds-'));
function transpile(from, to) {
  const text = fs.readFileSync(from, 'utf8');
  const output = ts.transpileModule(text, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
    fileName: from,
  }).outputText;
  fs.writeFileSync(to, output, 'utf8');
}
transpile(secrets, path.join(bundleDir, 'agentSecrets.js'));
transpile(source, path.join(bundleDir, 'agentActivityBounds.js'));
const bounds = require(path.join(bundleDir, 'agentActivityBounds.js'));
test.after(() => fs.rmSync(bundleDir, { recursive: true, force: true }));

const BIG = 'x'.repeat(12_000);

function toolRow(id, output = BIG) {
  return { kind: 'tool', id, name: 'shell', status: 'completed', detail: 'Run command', input: 'node -v', output };
}

test('compactActivityItem keeps the same reference when nothing changes', () => {
  const small = toolRow('a', 'short output');
  assert.equal(bounds.compactActivityItem(small), small, 'small row untouched');
  const message = 'Reading files';
  assert.equal(bounds.compactActivityItem(message), message, 'short message untouched');
  const steer = { kind: 'steer', id: 's1', text: 'do this', at: 1 };
  assert.equal(bounds.compactActivityItem(steer), steer, 'steer rows untouched');
});

test('compactActivityItem caps oversized output and reports truncation', () => {
  const row = toolRow('big');
  const compacted = bounds.compactActivityItem(row);
  assert.notEqual(compacted, row, 'oversized row is replaced');
  assert.ok(compacted.output.length <= 8_000, `output capped (${compacted.output.length})`);
  assert.ok(compacted.output.includes('earlier details condensed'), 'marker present');
  assert.equal(compacted.truncated, true, 'marked truncated');
  assert.equal(row.output.length, 12_000, 'original row is never mutated');
});

test('appendActivityItem never re-scans or recreates existing rows', () => {
  const history = Array.from({ length: 5_000 }, (_, index) => toolRow(`row-${index}`, 'kept'));
  const appended = bounds.appendActivityItem(history, toolRow('new', BIG));
  assert.equal(appended.length, history.length + 1);
  for (let index = 0; index < history.length; index++) {
    assert.equal(appended[index], history[index], `row ${index} keeps identity`);
  }
  assert.ok(appended.at(-1).output.length <= 8_000, 'only the new row is compacted');
});

test('replaceActivityItem changes one row and preserves the rest', () => {
  const history = Array.from({ length: 1_000 }, (_, index) => toolRow(`row-${index}`, 'kept'));
  const replacement = toolRow('row-500', BIG);
  const next = bounds.replaceActivityItem(history, 500, replacement);
  assert.notEqual(next, history, 'array replaced');
  for (let index = 0; index < history.length; index++) {
    if (index === 500) continue;
    assert.equal(next[index], history[index], `row ${index} keeps identity`);
  }
  assert.ok(next[500].output.length <= 8_000, 'replacement compacted');
  assert.equal(next[500].id, 'row-500');
});

test('replaceActivityItem appends when the index is absent and skips work for identical references', () => {
  const history = [toolRow('a', 'kept')];
  const appended = bounds.replaceActivityItem(history, -1, toolRow('b', 'kept'));
  assert.equal(appended.length, 2);
  assert.equal(appended[0], history[0], 'existing row untouched');
  assert.equal(bounds.replaceActivityItem(history, 0, history[0]), history, 'identical reference keeps the array');
  const distinct = toolRow('a', 'kept');
  const replaced = bounds.replaceActivityItem(history, 0, distinct);
  assert.notEqual(replaced, history, 'a distinct row object replaces the array');
  assert.equal(replaced[0], distinct, 'the provided row object is stored');
});

test('per-event appends stay fast on a huge retained history', () => {
  const history = Array.from({ length: 20_000 }, (_, index) => toolRow(`row-${index}`, 'kept'));
  const startedAt = process.hrtime.bigint();
  let activity = history;
  for (let index = 0; index < 200; index++) activity = bounds.appendActivityItem(activity, toolRow(`new-${index}`, BIG));
  const elapsedMs = Number(process.hrtime.bigint() - startedAt) / 1e6;
  assert.equal(activity.length, 20_200);
  // The old wrapper re-compacted every retained row on every event: ~170ms each
  // at this size, so 200 events cost ~35s. Incremental appends must be ~flat.
  assert.ok(elapsedMs < 400, `200 appends over 20k rows took ${elapsedMs.toFixed(1)}ms (budget 400ms)`);
});

test('dashboard keeps full-history bounding off the per-event path', () => {
  const sourceText = fs.readFileSync(dashboardSource, 'utf8');
  assert.ok(!/setTasksState\(current => boundTaskHistory/.test(sourceText), 'setTasks must not wrap every update in boundTaskHistory');
  assert.ok(/setTasksState\(current => typeof update === "function" \? update\(current\) : update\)/.test(sourceText), 'setTasks is a passthrough');
  for (const helper of ['appendActivityItem', 'appendActivityItems', 'replaceActivityItem']) {
    assert.ok(sourceText.includes(helper), `${helper} is used on ingestion paths`);
  }
  const remaining = (sourceText.match(/boundActivity\(/g) || []).length;
  assert.ok(remaining <= 2, `boundActivity only remains on hydration paths (found ${remaining})`);
});
