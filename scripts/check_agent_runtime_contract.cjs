const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  TASK_STATUS,
  TASK_PHASE,
  ERROR_KINDS,
  PROGRESS_SIGNALS,
  DEFAULT_MAX_AUTONOMOUS_STEPS,
  isTerminalStatus,
} = require('../electron/agent/runtime-contract.cjs');
const { createProgressRecovery } = require('../electron/agent/progress-recovery.cjs');
const { requestWithRetry } = require('../electron/agent/model-retry.cjs');
const { createRunState } = require('../electron/agent/run-state.cjs');

test('runtime contract exposes the frozen task, phase, failure and progress vocabulary', () => {
  assert.equal(isTerminalStatus(TASK_STATUS.COMPLETED), true);
  assert.equal(isTerminalStatus(TASK_STATUS.RUNNING), false);
  assert.equal(DEFAULT_MAX_AUTONOMOUS_STEPS, Infinity);
  assert.equal(TASK_PHASE.RECOVERING, 'recovering');
  assert.equal(ERROR_KINDS.INVOCATION, 'invocation');
  assert.equal(ERROR_KINDS.ENVIRONMENT, 'environment');
  assert.ok(PROGRESS_SIGNALS.includes('file_changed'));
  assert.ok(PROGRESS_SIGNALS.includes('finding_resolved'));
});

test('the native engine has no hidden finite default step cap and keeps its recovery foundations', () => {
  const source = fs.readFileSync(path.join(__dirname, '../electron/agent/engine.cjs'), 'utf8');
  assert.match(source, /MAX_AUTONOMOUS_STEPS = envSteps !== undefined && !isNaN\(envSteps\) \? envSteps : Infinity/);
  assert.match(source, /createProgressRecovery/);
  assert.match(source, /compactIfNeeded/);
  assert.match(source, /createRunJournal/);
  assert.match(source, /phase: TASK_PHASE\.WAITING_PROVIDER/);
  assert.match(source, /OpenCode loop parity/);
  assert.doesNotMatch(source, /Reconsidering the approach instead of stopping the task/);
  assert.doesNotMatch(source, /MAX_AUTONOMOUS_STEPS = 30\b/);
});

test('provider retries resume the same request without losing the completed result', async () => {
  let calls = 0;
  const retries = [];
  const result = await requestWithRetry({
    signal: new AbortController().signal,
    retryPolicy: { maxRetries: 1, baseDelayMs: 0, maxDelayMs: 0 },
  }, event => retries.push(event), async () => {
    calls++;
    if (calls === 1) throw new Error('fetch failed');
    return { text: 'recovered', calls: [] };
  });
  assert.equal(result.text, 'recovered');
  assert.equal(calls, 2);
  assert.equal(retries.length, 1);
  assert.equal(retries[0].attempt, 1);
});

test('progress recovery survives a checkpoint, reports a repeated failure, and never ends the run', () => {
  let recovery = createProgressRecovery();
  assert.equal(recovery.observe('read_file', { a: 1 }, 'same', 'e1', 'current'), null);
  recovery = createProgressRecovery(recovery.snapshot());
  const note = recovery.observe('read_file', { a: 1 }, 'same', 'e2', 'current');
  assert.equal(note, null);
  const repeated = recovery.observe('read_file', { a: 1 }, 'same', 'e3', 'current');
  assert.match(repeated.instruction, /Continue working/);
  assert.match(repeated.instruction, /change the hypothesis/i);
  assert.equal(repeated.recovery, 1);
});

test('run state exposes no-progress and recovery observations without changing terminal semantics', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-runtime-contract-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const runState = createRunState({ getPath: () => root });
  const id = runState.begin({
    taskId: 'task', requestId: 'turn', modelId: 'fixture/model', accessMode: 'Full access', messages: [],
  });
  runState.update(id, { phase: TASK_PHASE.RECOVERING, sinceProgress: 3, recoveries: 2 });
  const state = runState.latest('task', 'turn');
  assert.equal(state.phase, TASK_PHASE.RECOVERING);
  assert.equal(state.sinceProgress, 3);
  assert.equal(state.recoveries, 2);
  assert.equal(state.status, TASK_STATUS.RUNNING);
  runState.finish(id, { result: { text: 'done' }, verified: true });
  assert.equal(runState.latest('task', 'turn').status, TASK_STATUS.COMPLETED);
  const stalledId = runState.begin({ taskId: 'task', requestId: 'stalled', modelId: 'fixture/model', accessMode: 'Full access', messages: [] });
  runState.finish(stalledId, { result: { text: 'stopped', stalled: true, stopReason: 'No progress' } });
  const stalled = runState.latest('task', 'stalled');
  assert.equal(stalled.stalled, true);
  assert.equal(stalled.stopReason, 'No progress');
  assert.equal(stalled.status, TASK_STATUS.COMPLETED);
  runState.forget('task');
});
