const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createAgentEngine } = require('../electron/agent/engine.cjs');
const { createContextManager } = require('../electron/agent/context-manager.cjs');

const summary = `## Objective
- Finish the fixture task.

## Requirements
- Preserve the requested behavior.

## Decisions
- Continue with the existing plan.

## Work State
### Completed
- Initial fixture work.

### Active
- Resume the task.

### Blocked
- (none)

## Next Move
1. Continue the task.

## Relevant Files
- \`notes.txt\`: fixture file

## Important Context
- Fixture context.`;

test('an engine at 90% prepares the summary in the background without delaying the model call', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-summary-background-'));
  const history = [{ role: 'user', content: 'Begin the long fixture task.' }];
  for (let index = 0; index < 12; index++) {
    history.push({ role: 'user', content: `Background request ${index}. ` + 'u'.repeat(900) });
    history.push({ role: 'assistant', content: `Background answer ${index}. ` + 'a'.repeat(900) });
  }
  const seed = createContextManager(history, [{ role: 'user', content: 'Continue the long fixture task.' }], null, () => 'Fixture task state', {
    modelId: 'opencode/big-pickle', contextLimitTokens: 20000,
  });
  seed.observeUsage({ input_tokens: 18500 });
  const seededContext = seed.snapshot();
  let summaryCalls = 0, mainCalls = 0, firstMainCheckpoint = null, secondMainCheckpoint = null;
  let releaseSummary, releaseMain;
  const summaryGate = new Promise(resolve => { releaseSummary = () => resolve({
    text: summary, calls: [], route: 'chat', raw: { content: summary }, usage: { input_tokens: 100, output_tokens: 50 },
  }); });
  const mainGate = new Promise(resolve => { releaseMain = resolve; });
  const engine = createAgentEngine({ getPath: () => root }, { getKey: () => 'fixture' }, () => {}, () => {}, {
    reviewModel,
    requestModel: async options => {
      if (options.purpose === 'compaction') { summaryCalls++; return summaryGate; }
      if (options.purpose === undefined) {
        mainCalls++;
        const checkpoint = String(options.history?.[0]?.content ?? '').startsWith('<conversation-checkpoint>');
        if (mainCalls === 1) { firstMainCheckpoint = checkpoint; await mainGate; }
        else secondMainCheckpoint = checkpoint;
      }
      return { text: 'Background fixture response.', calls: [], route: 'chat', raw: { content: 'Background fixture response.' }, usage: { input_tokens: 100, output_tokens: 10 } };
    },
  });
  const waitFor = async predicate => {
    for (let attempt = 0; attempt < 1000; attempt++) {
      if (predicate()) return;
      await new Promise(resolve => setImmediate(resolve));
    }
    throw new Error('The background summary did not start beside the main model request.');
  };
  try {
    const taskId = 'summary-background';
    engine.sessions.write(taskId, {
      modelId: 'opencode/big-pickle', accessMode: 'Full access', thinkingVariant: null, specialty: null,
      designProfile: 'normal', lastRequestId: 'turn-1', history, context: seededContext,
    });
    const firstRun = engine.run({
      taskId, requestId: 'turn-1', modelId: 'opencode/big-pickle', accessMode: 'Full access', accessModeVersion: 2,
      contextLimitTokens: 20000, messages: [{ role: 'user', content: 'Continue the long fixture task.' }],
    });
    await waitFor(() => summaryCalls === 1 && mainCalls === 1);
    assert.equal(firstMainCheckpoint, false, 'the 90% step continues without waiting for the summary');
    releaseSummary();
    await new Promise(resolve => setImmediate(resolve));
    releaseMain();
    const first = await firstRun;
    assert.match(first.text, /Background fixture response/);
    assert.equal(summaryCalls, 1);

    const second = await engine.run({
      taskId, requestId: 'turn-2', modelId: 'opencode/big-pickle', accessMode: 'Full access', accessModeVersion: 2,
      contextLimitTokens: 20000, messages: [{ role: 'user', content: 'Follow up on the long fixture task.' }],
    });
    assert.match(second.text, /Background fixture response/);
    assert.equal(secondMainCheckpoint, true, 'the prepared summary is applied at the next safe step');
    assert.equal(summaryCalls, 1, 'the prepared summary is reused instead of being generated again');
  } finally {
    engine.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

async function reviewModel({ purpose, history }) {
  const prompt = history.at(-1).content;
  let value;
  if (purpose === 'acceptance_planning') {
    const requirements = JSON.parse(/Requirements:\n([^\n]+)\nObserved project sources/.exec(prompt)[1]);
    value = { status: 'approved', criteria: requirements.map(item => ({ id: 'accept-' + item.id, requirementId: item.id, description: item.text, observable: 'Actual requested state observed', negativeCase: 'Invalid state remains rejected', method: item.verificationTypes.includes('research') ? 'observation' : 'command' })), missingRequirements: [], reason: 'Fixture criteria cover the request.' };
  } else value = { status: 'approved', reason: 'Fixture review observes the recorded result.' };
  return { text: JSON.stringify(value), calls: [] };
}

test('manual engine compaction summarizes a saved task and stores the checkpoint', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-summary-manual-'));
  let summaryCalls = 0;
  const engine = createAgentEngine({ getPath: () => root }, { getKey: () => 'fixture' }, () => {}, () => {}, {
    requestModel: async options => {
      if (options.purpose !== 'compaction') throw new Error('manual compaction must not run a normal model turn');
      summaryCalls++;
      return { text: summary, calls: [], route: 'chat', raw: { content: summary }, usage: { input_tokens: 100, output_tokens: 50 } };
    },
  });
  try {
    const taskId = 'manual-compact';
    engine.taskMemory.write(taskId, {
      goal: 'Keep the fixture task current', latestRequest: 'Continue the fixture task',
      status: 'completed', recentRequests: ['Begin the fixture task', 'Continue the fixture task'],
      workspaces: [], changedFiles: [], checks: [], loadedSkills: [],
    });
    const messages = [];
    for (let index = 0; index < 8; index++) {
      messages.push({ role: 'user', content: `Manual request ${index}. ` + 'x'.repeat(600) });
      messages.push({ role: 'assistant', content: `Manual answer ${index}. ` + 'y'.repeat(600) });
    }
    const result = await engine.compact({
      taskId, requestId: 'manual-1', modelId: 'opencode/big-pickle', accessMode: 'Full access',
      contextLimitTokens: 4000, messages,
    });
    assert.equal(result.status, 'completed');
    assert.equal(summaryCalls, 1);
    assert.ok(result.tailMessages >= 1);
    const saved = engine.taskMemory.read(taskId);
    assert.match(saved?.compaction?.summary ?? '', /## Objective/);
    assert.equal(saved?.compaction?.reason, 'manual');
    const savedSession = engine.sessions.read(taskId);
    assert.ok(savedSession, 'manual compaction updates the continuing session');
    assert.match(String(savedSession.history[0]?.content ?? ''), /^<conversation-checkpoint>/);
  } finally {
    engine.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('direct engine summarizes an over-budget resumed history before the next model request', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-summary-route-'));
  const history = [{ role: 'user', content: 'Begin the fixture task.' }];
  for (let index = 0; index < 24; index++) {
    history.push({ role: 'assistant', content: `Fixture answer ${index}. ` + 'x'.repeat(900) });
    history.push({ role: 'user', content: `Fixture follow-up ${index}. ` + 'y'.repeat(300) });
  }
  history.push({ role: 'user', content: 'Continue the fixture task.' });
  const context = createContextManager(history, [{ role: 'user', content: 'Continue the fixture task.' }], null, () => 'Saved task context', {
    modelId: 'opencode/big-pickle', contextLimitTokens: 4000,
  });
  let summaryCalls = 0;
  let mainRequest = 0;
  let sawCheckpoint = false;
  const engine = createAgentEngine({ getPath: () => root }, { getKey: () => 'fixture' }, () => {}, () => {}, {
    reviewModel,
    requestModel: async options => {
      if (options.purpose === 'compaction') {
        summaryCalls++;
        return { text: summary, calls: [], route: 'chat', raw: { content: summary }, usage: { input_tokens: 100, output_tokens: 50 } };
      }
      mainRequest++;
      sawCheckpoint = String(options.history?.[0]?.content ?? '').startsWith('<conversation-checkpoint>') &&
        String(options.history[0].content).includes('<summary>') &&
        String(options.history[0].content).includes('<orvix-task-state>');
      return { text: 'Resumed after summary.', calls: [], route: 'chat', raw: { content: 'Resumed after summary.' }, usage: { input_tokens: 100, output_tokens: 10 } };
    },
  });
  try {
    const taskId = 'summary-route';
    engine.journal.write({
      taskId, requestId: 'turn', modelId: 'opencode/big-pickle', accessMode: 'Full access', thinkingVariant: null,
      specialty: null, designProfile: 'normal', history, context: context.snapshot(), step: 0, safe: true,
    });
    const resumed = await engine.run({ taskId, requestId: 'turn', modelId: 'opencode/big-pickle', accessMode: 'Full access', accessModeVersion: 2,
      contextLimitTokens: 4000, resume: true, messages: [{ role: 'user', content: 'Continue the fixture task.' }] });
    assert.ok(summaryCalls >= 1, 'the compaction summarizer was called');
    assert.ok(mainRequest >= 1, 'the main model request still ran');
    assert.equal(sawCheckpoint, true, 'the main request received the summary checkpoint and authoritative task state');
    assert.match(resumed.text, /Resumed after summary/);
    const remembered = engine.taskMemory.read(taskId);
    assert.match(remembered?.compaction?.summary ?? '', /## Objective/);
    assert.ok(remembered?.compaction?.tailMessages >= 1);
    sawCheckpoint = false;
    const followUp = await engine.run({ taskId, requestId: 'turn-2', modelId: 'opencode/big-pickle', accessMode: 'Full access', accessModeVersion: 2,
      contextLimitTokens: 4000, messages: [{ role: 'user', content: 'Follow up on the fixture task.' }] });
    assert.equal(sawCheckpoint, true, 'a later user turn starts from the saved checkpoint');
    assert.match(followUp.text, /Resumed after summary/);
  } finally {
    engine.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
