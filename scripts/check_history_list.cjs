const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ts = require('typescript');

const source = path.resolve(__dirname, '../src/components/agentHistoryList.ts');
const dashboardSource = path.resolve(__dirname, '../src/components/AgentDashboard.tsx');
const dashboardCss = path.resolve(__dirname, '../src/components/agent-dashboard.css');
const bundleDir = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-history-list-'));

const output = ts.transpileModule(fs.readFileSync(source, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  fileName: source,
}).outputText;
const compiled = path.join(bundleDir, 'agentHistoryList.js');
fs.writeFileSync(compiled, output, 'utf8');
const history = require(compiled);

test.after(() => fs.rmSync(bundleDir, { recursive: true, force: true }));

function turn(status = 'done', extra = {}) {
  return { id: `turn-${Math.random().toString(36).slice(2)}`, status, createdAt: 1_700_000_000_000, ...extra };
}

function task(id, updatedAt, extra = {}) {
  return {
    id,
    title: `Task ${id}`,
    createdAt: updatedAt - 60_000,
    updatedAt,
    turns: [turn()],
    ...extra,
  };
}

function build(tasks, previous = [], overrides = {}) {
  return history.buildAgentHistoryItems({
    tasks,
    previous,
    approvalTaskIds: new Set(),
    questions: {},
    runningRequests: {},
    modelNameFor: modelId => `model:${modelId ?? 'none'}`,
    ...overrides,
  });
}

test('projects newest sessions first', () => {
  const items = build([task('old', 10), task('new', 30), task('middle', 20)]);
  assert.deepEqual(items.map(item => item.id), ['new', 'middle', 'old']);
  assert.equal(items[0].title, 'Task new');
});

test('reuses the array and rows when only activity changes', () => {
  const tasks = [task('a', 10), task('b', 20)];
  let modelLookups = 0;
  const modelNameFor = modelId => {
    modelLookups += 1;
    return `model:${modelId ?? 'none'}`;
  };
  const first = build(tasks, [], { modelNameFor });
  assert.equal(modelLookups, 2, 'initial projection resolves each model once');

  const withActivity = tasks.map(item => item.id === 'b'
    ? { ...item, turns: [{ ...item.turns[0], activity: [{ kind: 'tool', id: 'tool-1' }] }] }
    : item);
  const second = build(withActivity, first, { modelNameFor });
  assert.equal(second, first, 'array identity is preserved');
  assert.equal(modelLookups, 2, 'tool activity never re-resolves model names');
  assert.equal(second[0].status, 'Completed');
});

test('rebuilds only the row whose visible fields changed', () => {
  const tasks = [task('a', 10), task('b', 20), task('c', 30)];
  let modelLookups = 0;
  const modelNameFor = modelId => {
    modelLookups += 1;
    return `model:${modelId ?? 'none'}`;
  };
  const first = build(tasks, [], { modelNameFor });
  const renamed = tasks.map(item => item.id === 'b' ? { ...item, title: 'Renamed', updatedAt: 40 } : item);
  const second = build(renamed, first, { modelNameFor });

  assert.notEqual(second, first, 'a real change produces a new array');
  assert.equal(second[0].id, 'b', 'new time moves the row to the top');
  assert.equal(second[0].title, 'Renamed');
  assert.equal(modelLookups, 4, 'only the rebuilt row resolves its model');
  assert.equal(second.find(item => item.id === 'a'), first.find(item => item.id === 'a'), 'untouched row keeps identity');
  assert.equal(second.find(item => item.id === 'c'), first.find(item => item.id === 'c'), 'untouched row keeps identity');
});

test('status precedence matches the previous inline logic', () => {
  const base = task('status', 10);
  const status = overrides => history.agentHistoryStatus(base, {
    approvalTaskIds: new Set(),
    questions: {},
    runningRequests: {},
    ...overrides,
  });
  assert.equal(status({ approvalTaskIds: new Set(['status']) }), 'Needs approval');
  assert.equal(status({ approvalTaskIds: new Set(['status']), questions: { status: 'q' } }), 'Needs approval');
  assert.equal(status({ questions: { status: 'q' } }), 'Waiting');
  assert.equal(status({ runningRequests: { status: 'request' } }), 'Working');
  assert.equal(status({ runningRequests: { status: 'request' }, questions: { status: 'q' } }), 'Waiting');

  const waiting = { ...base, turns: [turn('pending', { runState: { phase: 'waiting for input' } })] };
  assert.equal(history.agentHistoryStatus(waiting, { approvalTaskIds: new Set(), questions: {}, runningRequests: {} }), 'Waiting');

  const waitingWorkspace = { ...base, turns: [turn('pending', { runState: { phase: 'waiting for workspace' } })] };
  assert.equal(history.agentHistoryStatus(waitingWorkspace, { approvalTaskIds: new Set(), questions: {}, runningRequests: {} }), 'Waiting for workspace');

  assert.equal(history.agentHistoryStatus({ ...base, turns: [turn('error')] }, { approvalTaskIds: new Set(), questions: {}, runningRequests: {} }), 'Failed');
  assert.equal(history.agentHistoryStatus(base, { approvalTaskIds: new Set(), questions: {}, runningRequests: {} }), 'Completed');
  assert.equal(history.agentHistoryStatus({ ...base, turns: [] }, { approvalTaskIds: new Set(), questions: {}, runningRequests: {} }), 'Ready');
});

test('uses the last turn model and the first turn time when task fields are absent', () => {
  const item = build([{
    id: 'legacy',
    title: 'Legacy',
    updatedAt: 50,
    turns: [{ id: 't1', createdAt: 5, status: 'done', modelId: 'opencode/legacy-model' }],
  }])[0];
  assert.equal(item.createdAt, 5);
  assert.equal(item.modelId, 'opencode/legacy-model');
  assert.equal(item.modelName, 'model:opencode/legacy-model');
});

test('unread and active-visible fields survive projection', () => {
  const items = build([task('a', 10, { unreadCompletion: true })]);
  assert.equal(items[0].unreadCompletion, true);
});

test('windows at 50 rows and reports what remains', () => {
  const items = Array.from({ length: 120 }, (_, index) => ({ id: `t${index}` }));
  const first = history.windowAgentHistoryItems(items, null, 50);
  assert.equal(first.items.length, 50);
  assert.equal(first.remaining, 70);
  assert.equal(first.items[0].id, 't0');

  const withActive = history.windowAgentHistoryItems(items, 't80', 50);
  assert.equal(withActive.items.length, 81, 'the open session is never hidden');
  assert.equal(withActive.remaining, 39);

  const small = Array.from({ length: 10 }, (_, index) => ({ id: `t${index}` }));
  const all = history.windowAgentHistoryItems(small, null, 50);
  assert.equal(all.items, small, 'short lists keep their identity');
  assert.equal(all.remaining, 0);

  assert.equal(history.windowAgentHistoryItems(items, null, 0).items.length, 1, 'invalid limits stay positive');
  assert.equal(history.windowAgentHistoryItems(items, null, Number.NaN).items.length, 50, 'NaN falls back to one window');
});

test('history rows use native containment for off-screen work', () => {
  const css = fs.readFileSync(dashboardCss, 'utf8');
  const block = /\.agent-history-entry\s*\{([^}]*)\}/.exec(css);
  assert.ok(block, '.agent-history-entry rule exists');
  assert.match(block[1], /content-visibility:\s*auto/, 'off-screen rows skip rendering');
  assert.match(block[1], /contain-intrinsic-size:\s*auto\s+56px/, 'rows keep a stable scroll estimate');
  assert.match(block[1], /contain:\s*layout\s+paint/, 'row paint/layout stays local');
});

test('dashboard consumes the isolated list instead of mapping tasks in root render', () => {
  const text = fs.readFileSync(dashboardSource, 'utf8');
  assert.match(text, /const AgentHistoryList = memo\(/, 'list is memoized');
  assert.match(text, /<AgentHistoryList[\s\S]*?items=\{historyItems\}/, 'list is fed the stable projection');
  assert.equal(/visibleTasks\.map\(/.test(text), false, 'root render no longer maps every task');
  assert.match(text, /buildAgentHistoryItems\(\{/, 'projection reuses rows');
});
