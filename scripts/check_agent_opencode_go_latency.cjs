const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { pruneOlderObservations, createContextManager } = require('../electron/agent/context-manager.cjs');
const { request } = require('../electron/agent/model-client.cjs');
const { requestWithRetry } = require('../electron/agent/model-retry.cjs');
const { details } = require('../electron/agent/provider-failure.cjs');
const { createProjectMap } = require('../electron/agent/project-map.cjs');
const { createWorkspaceManager } = require('../electron/agent/workspace-manager.cjs');

const VALID_SUMMARY = [
  '## Objective',
  '- Fix slow OpenCode Go turns and timeouts.',
  '## Requirements',
  '- Keep payloads bounded and prefix cacheable.',
  '## Decisions',
  '- Use operational compaction threshold and batch pruning.',
  '## Work State',
  '### Completed',
  '- Audited logs.',
  '### Active',
  '- Implementing fixes.',
  '### Blocked',
  '- (none)',
  '## Next Move',
  '1. Run verification tests.',
  '## Relevant Files',
  '- `electron/agent/context-manager.cjs`: compaction limits.',
  '## Important Context',
  '- OpenCode Go exposes 1M context window.',
].join('\n');

test('pruneOlderObservations preserves prompt prefix until batch savings meet minSavingsBytes', () => {
  const history = [{ role: 'user', content: 'Inspect files' }];
  for (let step = 0; step < 5; step++) {
    history.push({ role: 'assistant', content: `step ${step}`, tool_calls: [{ id: `c${step}`, type: 'function', function: { name: 'read', arguments: '{}' } }] });
    history.push({ role: 'tool', tool_call_id: `c${step}`, content: `line-${step}\n`.repeat(120) });
  }
  const snapshotBefore = JSON.stringify(history);
  // 2 older steps (~2.8 KB savings) must NOT trigger mutation when minSavingsBytes is 20 KB.
  const skipped = pruneOlderObservations(history, 3, 400, { minSavingsBytes: 20 * 1024 });
  assert.equal(skipped, 0);
  assert.equal(JSON.stringify(history), snapshotBefore, 'prefix must remain byte-identical below batch threshold');

  // Once threshold drops or bloat accumulates enough, batch pruning folds them together.
  const applied = pruneOlderObservations(history, 3, 400, { minSavingsBytes: 1000 });
  assert.equal(applied, 2);
});

test('does not prematurely summarize at 6%-23%, compacts >420 KB 1M turns once, and enforces cooldown', async () => {
  // 1. 200k-context model at ~23% (~185 KB / 130 msgs) must NOT summarize early.
  const midHistory = [{ role: 'user', content: 'Inspect repo' }];
  for (let i = 0; i < 65; i++) {
    midHistory.push({ role: 'assistant', content: `Step ${i}` });
    midHistory.push({ role: 'tool', tool_call_id: `t-${i}`, content: 'x'.repeat(2600) });
  }
  const midCtx = createContextManager(midHistory, [{ role: 'user', content: 'Inspect repo' }], null, () => 'Saved state', {
    taskId: 'no-early-200k',
    modelId: 'fixture-200k',
    contextLimitTokens: 200000,
    operationalTriggerBytes: 420000,
    operationalTriggerMessages: 520,
    operationalMaxTailMessages: 28,
    summarize: async () => ({ text: VALID_SUMMARY }),
  });
  assert.equal(midCtx.summaryDue(), false, '200k model must not summarize at ~23% usage');

  // 2. 1M-context model at ~6% (~200 KB / 130 msgs) must NOT summarize early.
  const sixPctCtx = createContextManager(midHistory.map(item => ({ ...item })), [{ role: 'user', content: 'Inspect repo' }], null, () => 'Saved state', {
    taskId: 'no-early-1m',
    modelId: 'opencode-go/deepseek-v4.1-flash',
    operationalTriggerBytes: 420000,
    operationalTriggerMessages: 520,
    operationalMaxTailMessages: 28,
    summarize: async () => ({ text: VALID_SUMMARY }),
  });
  assert.equal(sixPctCtx.summaryDue(), false, '1M model must not summarize at ~6% / 130 msgs');

  // 3. 1M-context single-turn bloated session (>420 KB) compacts cleanly once and cools down.
  const history = [{ role: 'user', content: 'Fix slow OpenCode Go runtime in Orvix' }];
  for (let step = 0; step < 90; step++) {
    history.push({ role: 'assistant', content: `Analyzing step ${step}`, tool_calls: [{ id: `call-${step}`, type: 'function', function: { name: 'shell', arguments: '{}' } }] });
    history.push({ role: 'tool', tool_call_id: `call-${step}`, content: `Result ${step}: ` + 'x'.repeat(5200) });
  }
  let summarizeCalls = 0;
  let capturedInputBytes = 0;
  const ctx = createContextManager(history, [{ role: 'user', content: 'Fix slow OpenCode Go runtime' }], null, () => 'Saved state', {
    taskId: 'opencode-go-long-turn',
    modelId: 'opencode-go/deepseek-v4.1-flash',
    operationalTriggerBytes: 420000,
    operationalTriggerMessages: 520,
    operationalMaxTailMessages: 28,
    summarize: async ({ history: summaryInput }) => {
      summarizeCalls++;
      capturedInputBytes = Buffer.byteLength(JSON.stringify(summaryInput));
      return { text: VALID_SUMMARY, usage: { input_tokens: 100, output_tokens: 50 } };
    },
  });

  assert.equal(ctx.summaryDue(), true, 'operational ceiling triggers summary compaction above 420 KB on 1M model');
  assert.equal(ctx.summaryCritical(), true, 'critical trigger compacts before sending >480 KB');
  const res = await ctx.compactWithSummary({ workspaces: [], changes: [], verification: null });
  assert.equal(res.status, 'completed');
  assert.equal(summarizeCalls, 1);
  assert.ok(capturedInputBytes <= 190000, `compaction summarizer input stays bounded (got ${capturedInputBytes})`);
  assert.match(history[0].content, /^<conversation-checkpoint>/);
  assert.ok(history.length <= 29, `kept tail respects 28 maxTailMessages (got ${history.length})`);
  assert.ok(Buffer.byteLength(JSON.stringify(history)) < 150000, 'compacted history shrinks well under ceiling');
  assert.equal(ctx.summaryDue(), false, 'post-compaction history does not immediately re-trigger compaction');

  // Adding a couple small tool calls right after compaction must NOT re-trigger.
  history.push({ role: 'assistant', content: 'Next step' });
  history.push({ role: 'tool', tool_call_id: 'next-1', content: 'short output' });
  assert.equal(ctx.summaryDue(), false, 'cooldown prevents immediate repeat summary on next few steps');
});

test('request enforces pre-header timeout and stream idle timeout cleanly', async t => {
  const originalFetch = global.fetch;
  t.after(() => { global.fetch = originalFetch; });

  // 1. Pre-header stall aborts promptly at headerTimeoutMs instead of waiting 300s.
  global.fetch = (_url, { signal }) => new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(Object.assign(new Error('Aborted'), { name: 'AbortError' })), { once: true });
  });
  await assert.rejects(
    request({
      modelId: 'opencode-go/deepseek-v4.1-flash',
      history: [{ role: 'user', content: 'hi' }],
      tools: [],
      key: 'fixture-key',
      sessionId: 'hdr-timeout',
      signal: new AbortController().signal,
      timeoutMs: 30000,
      headerTimeoutMs: 80,
    }),
    err => {
      assert.match(err.message, /timed out waiting for response headers/i);
      assert.equal(details(err).kind, 'transient', 'pre-header timeout classifies as retryable transient failure');
      return true;
    },
  );

  // 2. Stalled SSE body stream aborts cleanly at streamIdleTimeoutMs.
  global.fetch = async (_url, { signal }) => {
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"hello"}}]}\n\n'));
        signal.addEventListener('abort', () => controller.error(new Error('stream aborted')), { once: true });
      },
    });
    return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  };
  await assert.rejects(
    request({
      modelId: 'opencode-go/deepseek-v4.1-flash',
      history: [{ role: 'user', content: 'hi' }],
      tools: [],
      key: 'fixture-key',
      sessionId: 'stream-idle',
      signal: new AbortController().signal,
      timeoutMs: 30000,
      headerTimeoutMs: 5000,
      streamIdleTimeoutMs: 80,
    }),
    /stream idle/i,
  );
});

test('requestWithRetry resets connection and invokes onBeforeRetry to shrink payload', async () => {
  const seen = [];
  const res = await requestWithRetry({
    signal: new AbortController().signal,
    payloadTag: 'large',
    retryPolicy: { maxRetries: 2, baseDelayMs: 0, maxDelayMs: 0 },
    onBeforeRetry: async ({ attempt }) => {
      assert.equal(attempt, 1);
      return { payloadTag: 'shrunk' };
    },
  }, () => {}, async opts => {
    seen.push({ fresh: Boolean(opts.freshConnection), tag: opts.payloadTag });
    if (seen.length === 1) throw new Error('fetch failed');
    return { text: 'ok', calls: [] };
  });

  assert.equal(res.text, 'ok');
  assert.deepEqual(seen, [
    { fresh: false, tag: 'large' },
    { fresh: true, tag: 'shrunk' },
  ]);
});

test('project-map refresh skips disk write when files and tree are unchanged', async t => {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-projmap-state-'));
  const projectDir = fs.mkdtempSync(path.join(__dirname, 'agent-projmap-fixture-'));
  fs.writeFileSync(path.join(projectDir, 'index.js'), 'export const ok = true;\n');
  t.after(() => {
    fs.rmSync(stateDir, { recursive: true, force: true });
    fs.rmSync(projectDir, { recursive: true, force: true });
  });

  const maps = createProjectMap({ getPath: () => stateDir });
  const workspaces = createWorkspaceManager({ getPath: () => stateDir });
  await workspaces.open('t1', projectDir, async () => true);

  await maps.refresh(projectDir, 't1', workspaces, new AbortController().signal, 'initial');
  const mapDir = path.join(stateDir, 'agent-project-maps');
  const mapFiles = fs.readdirSync(mapDir);
  assert.equal(mapFiles.length, 1);
  const mapPath = path.join(mapDir, mapFiles[0]);
  const firstMtime = fs.statSync(mapPath).mtimeMs;

  await new Promise(resolve => setTimeout(resolve, 25));
  await maps.refresh(projectDir, 't1', workspaces, new AbortController().signal, 'second-noop');
  const secondMtime = fs.statSync(mapPath).mtimeMs;
  assert.equal(secondMtime, firstMtime, 'unchanged project-map refresh must not rewrite disk JSON');
});

test('engine skips auto-compaction below 90% on 1M-window OpenCode Go turns, compacts on manual /compact and >=90%', async t => {
  const { createAgentEngine } = require('../electron/agent/engine.cjs');
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-engine-go-state-'));
  const projectDir = fs.mkdtempSync(path.join(__dirname, 'agent-engine-go-fixture-'));
  fs.writeFileSync(path.join(projectDir, 'package.json'), '{"name":"go-fixture"}');
  fs.writeFileSync(path.join(projectDir, 'app.js'), 'export const ready = true;\n');

  let summaryCalled = 0;
  const engine = createAgentEngine(
    { getPath: () => stateDir },
    { getKey: () => 'fixture-go-key' },
    () => {},
    () => {},
    {
      summaryCompaction: async ({ history }) => {
        summaryCalled++;
        assert.ok(Array.isArray(history) && history.length > 0);
        return { text: VALID_SUMMARY, usage: { input_tokens: 100, output_tokens: 40 } };
      },
      requestModel: async options => {
        if (options.purpose === 'compaction') {
          summaryCalled++;
          return { text: VALID_SUMMARY, calls: [] };
        }
        return { text: 'Completed cleanly without premature compaction.', calls: [], usage: { input_tokens: 120000, output_tokens: 30 } };
      },
    },
  );
  t.after(async () => {
    await engine.shutdown();
    fs.rmSync(stateDir, { recursive: true, force: true });
    fs.rmSync(projectDir, { recursive: true, force: true });
  });

  const taskId = 'task-go-90pct';
  await engine.workspaces.open(taskId, projectDir, async () => true);

  // Build ~498 KB history (~12% of 1M window): must NOT auto-compact below 90%.
  const midHistory = [{ role: 'user', content: `Inspect and summarize ${projectDir}` }];
  for (let i = 0; i < 6; i++) {
    midHistory.push({ role: 'assistant', content: `Checked batch ${i}: ` + 'b'.repeat(42000) });
    midHistory.push({ role: 'user', content: `Follow-up context ${i}: ` + 'a'.repeat(42000) });
  }
  const result = await engine.run({
    taskId,
    requestId: 'req-go-1',
    modelId: 'opencode-go/deepseek-v4.1-flash',
    accessMode: 'Full access',
    accessModeVersion: 2,
    messages: midHistory,
  });

  assert.equal(result.text, 'Completed cleanly without premature compaction.');
  assert.equal(summaryCalled, 0, 'engine must NOT auto-compact below 90% on 1M Go model');

  // Manual /compact still works at any usage percentage.
  const manual = await engine.compact({
    taskId,
    requestId: 'req-go-manual',
    modelId: 'opencode-go/deepseek-v4.1-flash',
    accessMode: 'Full access',
  });
  assert.equal(manual.status, 'completed', 'manual /compact must succeed below 90%');
  assert.equal(summaryCalled, 1);

  // Reaching >= 90% of contextLimitTokens triggers automatic summary compaction.
  const highTaskId = 'task-go-high';
  await engine.workspaces.open(highTaskId, projectDir, async () => true);
  await engine.run({
    taskId: highTaskId,
    requestId: 'req-go-2',
    modelId: 'opencode-go/deepseek-v4.1-flash',
    contextLimitTokens: 120000,
    accessMode: 'Full access',
    accessModeVersion: 2,
    messages: midHistory,
  });
  assert.equal(summaryCalled, 2, 'engine must auto-compact once history reaches >=90% of context limit');
});
