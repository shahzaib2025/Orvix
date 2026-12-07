const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ts = require('typescript');

const windowSource = path.resolve(__dirname, '../src/components/agentActivityWindow.ts');
const timelineSource = path.resolve(__dirname, '../src/components/AgentActivityTimeline.tsx');
const dashboardSource = path.resolve(__dirname, '../src/components/AgentDashboard.tsx');
const workspaceCss = path.resolve(__dirname, '../src/components/agent-workspace.css');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-window-'));
const compiled = path.join(tempDir, 'agentActivityWindow.js');
fs.writeFileSync(compiled, ts.transpileModule(fs.readFileSync(windowSource, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  fileName: windowSource,
}).outputText, 'utf8');
const { windowActivitySections, ACTIVITY_WINDOW_SECTIONS } = require(compiled);
test.after(() => fs.rmSync(tempDir, { recursive: true, force: true }));

const sections = count => Array.from({ length: count }, (_, index) => ({ key: `block-${index}` }));

test('disabled windowing mounts every section', () => {
  const all = sections(500);
  const { visible, hidden } = windowActivitySections(all, { enabled: false });
  assert.equal(visible.length, 500);
  assert.equal(hidden, 0);
  assert.equal(visible[0], all[0], 'original references preserved');
});

test('short histories are never windowed', () => {
  const { visible, hidden } = windowActivitySections(sections(ACTIVITY_WINDOW_SECTIONS - 1), { enabled: true });
  assert.equal(hidden, 0);
  assert.equal(visible.length, ACTIVITY_WINDOW_SECTIONS - 1);
});

test('long completed turns mount only the newest window and keep order', () => {
  const all = sections(400);
  const { visible, hidden } = windowActivitySections(all, { enabled: true });
  assert.equal(visible.length, ACTIVITY_WINDOW_SECTIONS);
  assert.equal(hidden, 400 - ACTIVITY_WINDOW_SECTIONS);
  assert.equal(visible.at(-1), all.at(-1), 'newest block stays mounted');
  assert.equal(visible[0], all[400 - ACTIVITY_WINDOW_SECTIONS], 'window starts at the computed offset');
});

test('expanding mounts everything without changing order', () => {
  const all = sections(400);
  const { visible, hidden } = windowActivitySections(all, { enabled: true, expanded: true });
  assert.equal(hidden, 0);
  assert.equal(visible.length, 400);
  assert.equal(visible[0], all[0]);
});

test('window limit is clamped to a positive count', () => {
  const zero = windowActivitySections(sections(10), { enabled: true, limit: 0 });
  assert.equal(zero.visible.length, 1, 'a zero limit still mounts the newest block instead of blanking the timeline');
  assert.equal(zero.hidden, 9);
  assert.equal(zero.visible[0].key, 'block-9', 'the newest block is the one kept');
  const negative = windowActivitySections(sections(5), { enabled: true, limit: -4 });
  assert.equal(negative.visible.length, 1);
  assert.equal(negative.hidden, 4);
});

test('empty input is safe', () => {
  assert.deepEqual(windowActivitySections([], { enabled: true }), { visible: [], hidden: 0 });
  assert.deepEqual(windowActivitySections(undefined, { enabled: true }), { visible: [], hidden: 0 });
});

test('off-screen turns and long tool blocks use browser-native containment', () => {
  const css = fs.readFileSync(workspaceCss, 'utf8');
  assert.match(css, /\.agent-turn\.is-historical\s*\{[^}]*content-visibility:\s*auto/, 'historical turns virtualize rendering');
  assert.match(css, /\.agent-turn\.is-historical\s*\{[^}]*contain-intrinsic-size:\s*auto/, 'turn size hint avoids scrollbar jumps');
  assert.match(css, /\.agent-tool-detail-section\s*\{[^}]*content-visibility:\s*auto/, 'long tool blocks virtualize rendering');
  assert.match(css, /\.agent-activity-window-note/, 'window notice is styled');
});

test('timeline windows completed turns and offers an explicit expand control', () => {
  const source = fs.readFileSync(timelineSource, 'utf8');
  assert.match(source, /windowActivitySections\(sections,\s*\{\s*enabled:\s*windowActivity\s*&&\s*!pending/, 'windowing is gated to completed turns');
  assert.match(source, /mountedSections\.map/, 'render uses the windowed list');
  assert.match(source, /Show \{hiddenSections\} earlier activit/, 'hidden rows are discoverable');
  assert.match(source, /setActivityExpanded\(true\)/, 'expanding is explicit');
});

test('dashboard only windows historical turns', () => {
  const threadSource = path.resolve(__dirname, '../src/components/AgentThread.tsx');
  const source = fs.readFileSync(threadSource, 'utf8');
  assert.match(source, /windowActivity=\{isHistorical && turn\.status !== ['"]pending['"]\}/, 'the live turn is never windowed');
});
