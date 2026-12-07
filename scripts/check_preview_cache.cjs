const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { previewKey, createPreviewCache } = require('../electron/agent/preview-cache.cjs');
const { previewTelemetry } = require('../electron/agent/preview-cache.cjs');
const { renderedChanges, renderedContentFingerprint } = require('../electron/agent/verification.cjs');

test('preview key is stable across object key order and state changes', () => {
  const first = previewKey({
    directory: 'C:/site', url: 'http://127.0.0.1:3000/', viewports: [{ width: 1440, height: 900 }],
    workflow: [{ action: 'click', selector: '#open' }, { action: 'assert', assertion: { expected: 'Open', selector: '#panel' } }],
  }, 'fingerprint-a');
  const reordered = previewKey({
    url: 'http://127.0.0.1:3000/', directory: 'C:/site', viewports: [{ width: 1440, height: 900 }],
    workflow: [{ selector: '#open', action: 'click' }, { action: 'assert', assertion: { selector: '#panel', expected: 'Open' } }],
  }, 'fingerprint-a');
  assert.equal(reordered, first, 'same request keeps the same cache key');

  assert.notEqual(previewKey({ directory: 'C:/site', url: 'http://127.0.0.1:3000/' }, 'fingerprint-b'), first, 'source change misses');
  assert.notEqual(previewKey({ directory: 'C:/site', url: 'http://127.0.0.1:3000/', screenshots: false }, 'fingerprint-a'), first, 'snapshot and visual requests differ');
  assert.notEqual(previewKey({ directory: 'C:/site', url: 'http://127.0.0.1:3000/', full_page: true }, 'fingerprint-a'), first, 'full-page and viewport requests differ');
  assert.notEqual(previewKey({ directory: 'C:/site', url: 'http://127.0.0.1:3000/', viewports: [{ width: 390, height: 844 }] }, 'fingerprint-a'), first, 'viewport changes miss');
});

test('cache returns a defensive copy with cached evidence metadata', () => {
  const cache = createPreviewCache({ limit: 2 });
  const result = { url: 'http://127.0.0.1:3000/', views: [{ label: 'desktop', image: { file: 'shot.jpg' } }], note: 'Captured.' };
  cache.set('key-a', result);
  assert.equal(result.cached, undefined, 'stored result is not mutated');

  const hit = cache.get('key-a');
  assert.equal(hit.cached, true);
  assert.equal(hit.cachedAt > 0, true);
  assert.match(hit.note, /reused the previous preview/);
  hit.views[0].label = 'changed';
  hit.note = 'changed';
  const second = cache.get('key-a');
  assert.equal(second.views[0].label, 'desktop', 'each hit is an isolated copy');
  assert.match(second.note, /Captured\./);
});

test('cache evicts the least recently used entry and clears by task lifecycle', () => {
  const cache = createPreviewCache({ limit: 2 });
  cache.set('a', { views: [] });
  cache.set('b', { views: [] });
  cache.get('a');
  cache.set('c', { views: [] });
  assert.equal(cache.get('b'), null, 'b was the oldest entry');
  assert.ok(cache.get('a'));
  assert.ok(cache.get('c'));
  assert.equal(cache.size(), 2);
  cache.clear();
  assert.equal(cache.size(), 0);
});

test('telemetry records preview counts without image payloads', () => {
  const original = console.info;
  let logged;
  console.info = (...args) => { logged = args; };
  try {
    const record = previewTelemetry({
      taskId: 'task-1', requestId: 'request-1', cached: true, durationMs: 2.6,
      fullPage: true, screenshots: false, fingerprint: 'abcdef1234567890',
      result: { views: [{ image: { file: 'a.jpg' } }, { image: null }, {}] },
      state: { total: 3 },
    });
    assert.equal(record.op, 'preview');
    assert.equal(record.cached, true);
    assert.equal(record.ms, 3);
    assert.equal(record.views, 3);
    assert.equal(record.images, 1);
    assert.equal(record.fullPage, true);
    assert.equal(record.screenshots, false);
    assert.equal(record.fingerprint, 'abcdef123456');
    assert.deepEqual(record.state, { total: 3 });
    assert.equal(logged[0], '[Orvix perf]');
    assert.deepEqual(JSON.parse(logged[1]), record);
    assert.equal(JSON.stringify(record).includes('a.jpg'), false, 'no image paths or bytes in the log');
  } finally {
    console.info = original;
  }
});

test('rendered changes include site source and assets but not docs, launchers or capture artifacts', () => {
  const paths = renderedChanges([
    { path: 'index.html', kind: 'file' }, { path: 'styles.css', kind: 'file' },
    { path: 'main.js', kind: 'file' }, { path: 'package.json', kind: 'file' },
    { path: 'assets/hero.webp', kind: 'file' }, { path: 'README.md', kind: 'file' },
    { path: 'Start-Preview.bat', kind: 'file' }, { path: 'screenshots/desktop.png', kind: 'file' },
    { path: 'node_modules/pkg/index.js', kind: 'file' }, { path: '.orvix-cache/value.json', kind: 'file' },
  ]).map(item => item.path);
  assert.deepEqual(paths, ['index.html', 'styles.css', 'main.js', 'package.json', 'assets/hero.webp']);
});

test('rendered content fingerprint follows final bytes and ignores edit baselines', () => {
  const changes = [{ path: 'index.html', kind: 'file' }, { path: 'README.md', kind: 'file' }];
  const store = (beforeHash, afterHash) => ({
    capture: () => ({ files: { 'index.html': { beforeHash, afterHash } } }),
    diff: () => ({ after: '' }),
  });
  const first = renderedContentFingerprint(changes, store('baseline-a', 'same-final'), 'task');
  const rebased = renderedContentFingerprint(changes, store('baseline-b', 'same-final'), 'task');
  assert.equal(first, rebased, 'a change-store rebase with the same final bytes keeps the fingerprint');
  assert.notEqual(first, renderedContentFingerprint(changes, store('baseline-a', 'different-final'), 'task'), 'changed rendered bytes invalidate');
});

test('OpenCode preview checks the cache before spending budget', () => {
  const source = fs.readFileSync(path.resolve(__dirname, '../electron/agent/opencode-agent.cjs'), 'utf8');
  assert.match(source, /previewCache\.get\(cacheKey\)/, 'preview branch reads the cache');
  assert.match(source, /previewCache\.set\(cacheKey, result\)/, 'successful captures populate the cache');
  assert.match(source, /previewCached/, 'cached results skip duplicate design/verification records');
  const cacheLookup = source.indexOf('previewCache.get(cacheKey)');
  const budgetBegin = source.indexOf('budgetStore.begin(previewFingerprint)', cacheLookup);
  assert.ok(cacheLookup >= 0 && budgetBegin > cacheLookup, 'cache lookup precedes budget consumption');
  assert.match(source, /const budgetStore = wantsScreenshots \? visualPreviewBudget : snapshotPreviewBudget/, 'snapshot checks use a separate budget');
  assert.match(source, /screenshots: wantsScreenshots/, 'snapshot-first mode is forwarded to the capture');
  assert.match(source, /const renderFingerprint = \(\) => renderedContentFingerprint\(changes\.list\(taskId\), changes, taskId\)/, 'preview freshness uses rendered source');
  assert.match(source, /design\.capture\(result, args, renderFingerprint\(\)\)/, 'design capture uses rendered source');
  assert.match(source, /design\.snapshot\(renderFingerprint\)/, 'persisted design state uses rendered source');
  assert.match(source, /design\.evaluate\(renderFingerprint\(\)\)/, 'design evaluation uses rendered source');
});
