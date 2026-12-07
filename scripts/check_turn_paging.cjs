const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ts = require('typescript');

const source = path.resolve(__dirname, '../src/components/agentTurnPaging.ts');
const dashboardSource = path.resolve(__dirname, '../src/components/AgentDashboard.tsx');
const bundleDir = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-turn-paging-'));

const output = ts.transpileModule(fs.readFileSync(source, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  fileName: source,
}).outputText;
const compiled = path.join(bundleDir, 'agentTurnPaging.js');
fs.writeFileSync(compiled, output, 'utf8');
const paging = require(compiled);

test.after(() => fs.rmSync(bundleDir, { recursive: true, force: true }));

test('loads the newest page, never the whole history', () => {
  assert.deepEqual(paging.latestTurnPage(200), { offset: 180, limit: 20, total: 200 });
  assert.deepEqual(paging.latestTurnPage(200, 6), { offset: 194, limit: 6, total: 200 });
  assert.deepEqual(paging.latestTurnPage(21), { offset: 1, limit: 20, total: 21 });
});

test('loads everything when the history is shorter than a page', () => {
  assert.deepEqual(paging.latestTurnPage(5), { offset: 0, limit: 5, total: 5 });
  assert.deepEqual(paging.latestTurnPage(20), { offset: 0, limit: 20, total: 20 });
});

test('unknown totals keep the best-effort recovery page', () => {
  assert.deepEqual(paging.latestTurnPage(0), { offset: 0, limit: 20, total: 0 });
  assert.deepEqual(paging.latestTurnPage(Number.NaN), { offset: 0, limit: 20, total: 0 });
  assert.deepEqual(paging.latestTurnPage(-4), { offset: 0, limit: 20, total: 0 });
});

test('invalid page sizes fall back to the initial page', () => {
  assert.deepEqual(paging.latestTurnPage(100, 0), { offset: 80, limit: 20, total: 100 });
  assert.deepEqual(paging.latestTurnPage(100, Number.NaN), { offset: 80, limit: 20, total: 100 });
});

test('session switch uses the latest page helper', () => {
  const text = fs.readFileSync(dashboardSource, 'utf8');
  assert.match(text, /latestTurnPage\(total, INITIAL_TURN_PAGE\)/, 'switch path asks for the latest page');
  assert.equal(/Math\.max\(total, INITIAL_VISIBLE_TURNS, 20\)/.test(text), false, 'switch path no longer requests the full history');
  assert.match(text, /getTurnsFromHistory\(activeTaskId, page\.offset, page\.limit\)/, 'page offset is forwarded to the store');
});

test('long sessions cap visible turns at 3, load 3 per batch, and auto-hide without deleting turns', () => {
  assert.equal(paging.VISIBLE_TURNS_CAP, 3);
  assert.equal(paging.LOAD_EARLIER_BATCH_SIZE, 3);

  // Expanding earlier turns loads 3 at a time cleanly without overflowing total
  assert.equal(paging.expandVisibleTurnCount(3, 3, 10), 6);
  assert.equal(paging.expandVisibleTurnCount(6, 3, 10), 9);
  assert.equal(paging.expandVisibleTurnCount(9, 3, 10), 10);

  // Appending new turns while working near bottom keeps mounted turns capped at 3 (auto-hides older turns)
  assert.equal(paging.nextVisibleTurnCountOnAppend(3, 4, 3, true), 3);
  assert.equal(paging.nextVisibleTurnCountOnAppend(10, 11, 9, true), 3);

  // Appending a turn while scrolled up reading earlier history preserves expanded count temporarily
  assert.equal(paging.nextVisibleTurnCountOnAppend(10, 11, 9, false), 10);

  const dashboardText = fs.readFileSync(dashboardSource, 'utf8');
  assert.match(dashboardText, /VISIBLE_TURNS_CAP/);
  assert.match(dashboardText, /LOAD_EARLIER_BATCH_SIZE/);
  assert.match(dashboardText, /handleCollapseEarlier/);
  assert.match(dashboardText, /userScrolledUpRef/);
});
