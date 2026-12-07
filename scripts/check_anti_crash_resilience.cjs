const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');

test('Anti-crash fix 1: Electron V8 heap limit is raised to 4096 MB in main.cjs', () => {
  const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'electron', 'main.cjs'), 'utf8');
  assert.match(mainSrc, /--max-old-space-size=4096/, 'main.cjs must configure 4GB V8 heap');
});

test('Anti-crash fix 2: In-run periodic GC and in-step compaction in engine.cjs', () => {
  const engineSrc = fs.readFileSync(path.join(__dirname, '..', 'electron', 'agent', 'engine.cjs'), 'utf8');
  assert.match(engineSrc, /inStepCompacted\s*=\s*await compactHistory\([^)]*\{[^}]*defer:\s*true/, 'engine.cjs must perform in-step compaction without blocking on an avoidable summary');
  assert.match(engineSrc, /typeof global\.gc === 'function'/, 'engine.cjs must invoke proactive garbage collection sweeps');
});

test('Anti-crash fix 3: Workspace browser handles ENOENT safely without throwing', async () => {
  const { createWorkspaceBrowser } = require('../electron/agent/workspace-browser.cjs');
  const dummyWorkspaces = { assert: (_taskId, file) => file };
  const browser = createWorkspaceBrowser(dummyWorkspaces);
  const result = await browser.read('dummy-task', path.join(__dirname, 'non_existent_file_xyz_123.tmp'));
  assert.equal(result.exists, false, 'Non-existent file must return exists: false');
  assert.equal(result.content, null, 'Non-existent file must return content: null');
});

test('Anti-crash fix 4: Evidence store bounds metadata cache to prevent memory ballooning', () => {
  const evidenceSrc = fs.readFileSync(path.join(__dirname, '..', 'electron', 'agent', 'evidence-store.cjs'), 'utf8');
  assert.match(evidenceSrc, /metadataCache\.size\s*>=\s*200/, 'evidence store must prune oldest cache entries');
});

test('Anti-crash fix 5: Renderer process recovery preserves running agents in main.cjs', () => {
  const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'electron', 'main.cjs'), 'utf8');
  assert.match(mainSrc, /isAgentActive/, 'main.cjs must detect running agent tasks on render-process-gone and window close');
  assert.match(mainSrc, /window-all-closed.*isAgentActive/s, 'window-all-closed must prevent quit if agent is active');
});
