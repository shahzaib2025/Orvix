const test = require('node:test');
const assert = require('node:assert/strict');
const { createContextManager, getContextBudget } = require('../electron/agent/context-manager.cjs');
const { buildSummaryPrompt, summaryShape, cleanSummary, transcriptHistory, NUDGE } = require('../electron/agent/session-compaction.cjs');
const { instructionsFor } = require('../electron/agent/model-client.cjs');

const summary = `## Objective
- Finish the requested task.

## Requirements
- Keep the current request.

## Decisions
- Use the existing plan.

## Work State
### Completed
- Earlier work.

### Active
- Current request.

### Blocked
- (none)

## Next Move
1. Continue.

## Relevant Files
- \`fixture.txt\`: fixture

## Important Context
- (none)`;

function longHistory() {
  const history = [];
  for (let index = 0; index < 30; index++) {
    history.push({ role: 'user', content: `Request ${index}: ` + 'x'.repeat(500) });
    history.push({ role: 'assistant', content: `Answer ${index}: ` + 'y'.repeat(500) });
  }
  history.push({ role: 'user', content: 'Current request: finish the task.' });
  return history;
}

function manager(history, summarize, restored) {
  return createContextManager(history, [{ role: 'user', content: 'Current request: finish the task.' }], restored, () => 'Saved task context', {
    taskId: 'task',
    modelId: 'fixture',
    contextLimitTokens: 4000,
    summarize,
    authoritativeState: () => 'Access mode: Full access\nDesign profile: Medium',
  });
}

test('summary prompt carries the required structure and update mode', () => {
  const fresh = buildSummaryPrompt();
  for (const heading of ['## Objective', '## Requirements', '## Decisions', '## Work State', '## Next Move', '## Relevant Files', '## Important Context']) {
    assert.ok(fresh.includes(heading), heading);
  }
  assert.match(instructionsFor('', 'Full access', 'compaction'), /independent conversation summarizer/);
  assert.match(fresh, /Do not continue the task or call tools/);
  const update = buildSummaryPrompt(summary);
  assert.match(update, /Update the existing checkpoint/);
  assert.match(update, /Newer history always takes precedence/);
  assert.ok(update.includes(summary));
  assert.equal(summaryShape(summary), true);
  assert.equal(summaryShape('## Objective\n- only one heading'), false);
  assert.equal(cleanSummary('```markdown\n' + summary + '\n```'), summary);
  assert.equal(cleanSummary('Here is the summary.\n\n' + summary), summary);
  assert.match(NUDGE, /exact section headings/);
});

test('transcript shortening keeps the newest entries and records what was omitted', () => {
  const history = [];
  for (let index = 0; index < 12; index++) {
    history.push({ role: 'user', content: `user-${index} ` + 'u'.repeat(300) });
    history.push({ role: 'assistant', content: `assistant-${index} ` + 'a'.repeat(300) });
  }
  const text = transcriptHistory(history, 1200);
  assert.match(text, /older entries omitted/);
  assert.match(text, /assistant-11/);
  assert.doesNotMatch(text, /user-0 /);
});

test('direct context manager replaces old history with a summary checkpoint and keeps the recent tail', async () => {
  const history = longHistory();
  const context = manager(history, async () => ({ text: summary, usage: { input_tokens: 10, output_tokens: 20 } }));
  assert.equal(context.summaryDue(), true);
  const result = await context.compactWithSummary({ workspaces: [], changes: [], verification: null });
  assert.equal(result.status, 'completed');
  assert.match(history[0].content, /^<conversation-checkpoint>/);
  assert.match(history[0].content, /## Objective/);
  assert.match(history[0].content, /<orvix-task-state>/);
  assert.match(history[0].content, /Access mode: Full access/);
  assert.match(history[0].content, /Design profile: Medium/);
  assert.equal(history.at(-1).content, 'Current request: finish the task.');
  assert.ok(result.afterBytes < result.beforeBytes);
  assert.ok(result.tailMessages > 0);
  assert.equal(context.metrics().summaryCompactions, 1);
  assert.equal(context.metrics().summaryCheckpoint.tailMessages, result.tailMessages);
  assert.equal(context.summaryDue(), false, 'a checkpoint with no new work must not summarize again');

  const restored = manager(history.map(item => ({ ...item })), async () => ({ text: summary }), context.snapshot());
  assert.equal(restored.metrics().summaryCompactions, 1);
  assert.equal(restored.metrics().summaryCheckpoint.tailMessages, result.tailMessages);
  assert.equal(restored.summaryDue(), false);
});

test('a summary that misses the template gets one nudge, then succeeds', async () => {
  const history = longHistory();
  let calls = 0;
  const context = manager(history, async ({ history: requestHistory }) => {
    calls++;
    assert.equal(requestHistory.at(-1).role, 'user');
    return { text: calls === 1 ? 'I will summarize the task.' : summary };
  });
  const result = await context.compactWithSummary({ workspaces: [], changes: [], verification: null });
  assert.equal(result.status, 'completed');
  assert.equal(calls, 2);
});

test('a failed summary leaves history intact and reports the failure for fallback', async () => {
  const history = longHistory();
  const before = JSON.stringify(history);
  let calls = 0;
  const context = manager(history, async () => { calls++; return { text: 'not a summary' }; });
  const result = await context.compactWithSummary({ workspaces: [], changes: [], verification: null });
  assert.equal(result.status, 'failed');
  assert.equal(calls, 2);
  assert.equal(JSON.stringify(history), before);
  assert.equal(context.metrics().summaryFailures, 1);
  context.observeUsage({ input_tokens: 3900 });
  const fallback = context.compactIfNeeded([], [], null);
  assert.ok(fallback, 'the byte-based memory compactor still runs after a summary failure');
  assert.match(history[0].content, /Orvix saved task context/);
  assert.doesNotMatch(history[0].content, /<conversation-checkpoint>/);
  assert.equal(context.metrics().summaryCheckpoint, null);
});

test('no summarizer or no older exchange leaves the memory compactor in charge', async () => {
  const history = longHistory();
  const disabled = manager(history, null);
  assert.equal(disabled.summaryDue(), false);
  assert.equal((await disabled.compactWithSummary({ workspaces: [], changes: [], verification: null })).status, 'skipped');
  const tiny = manager([{ role: 'user', content: 'one exchange' }, { role: 'assistant', content: 'ok' }], async () => ({ text: summary }));
  assert.equal((await tiny.compactWithSummary({ workspaces: [], changes: [], verification: null })).status, 'skipped');
  const manual = manager([{ role: 'user', content: 'one exchange' }, { role: 'assistant', content: 'ok' }], async () => ({ text: summary }));
  const compacted = await manual.compactWithSummary({ force: true, workspaces: [], changes: [], verification: null });
  assert.equal(compacted.status, 'completed');
  assert.match(manual.snapshot().segments[0].kind, /memory/);
  assert.equal(compacted.tailMessages, 0);
});

test('the model window drives the 90% trigger without a fixed smaller cap', () => {
  const million = getContextBudget('fixture-large', 1_000_000, 'model');
  assert.equal(million.contextLimitTokens, 1_000_000);
  assert.equal(million.summaryTriggerTokens, 900_000);
  assert.equal(million.summaryCriticalTokens, 970_000);
  assert.equal(million.budgetSource, 'model');
  const half = getContextBudget('fixture-half', 500_000, 'model');
  assert.equal(half.contextLimitTokens, 500_000);
  assert.equal(half.summaryTriggerTokens, 450_000);
  const standard = getContextBudget('fixture-standard', 200_000, 'model');
  assert.equal(standard.contextLimitTokens, 200_000);
  assert.equal(standard.summaryTriggerTokens, 180_000);
});

test('a session below 90% never prepares or runs a summary', async () => {
  const history = longHistory();
  let calls = 0;
  const context = createContextManager(history, [{ role: 'user', content: 'Current request: finish the task.' }], null, () => 'Saved task context', {
    taskId: 'below-threshold', modelId: 'fixture-large', contextLimitTokens: 1_000_000,
    summarize: async () => { calls++; return { text: summary }; },
  });
  assert.equal(context.summaryDue(), false);
  assert.equal((await context.prepareSummary()).status, 'skipped');
  assert.equal((await context.compactWithSummary({ workspaces: [], changes: [], verification: null })).status, 'skipped');
  assert.equal(calls, 0);
  assert.equal(context.metrics().summaryCompactions, 0);
});

test('a background summary is prepared once and applied without a second model call', async () => {
  const history = longHistory();
  let calls = 0;
  const context = manager(history, async () => {
    calls++;
    return { text: summary, usage: { input_tokens: 10, output_tokens: 20 } };
  });
  const prepared = await context.prepareSummary();
  assert.equal(prepared.status, 'completed');
  assert.equal(calls, 1);
  assert.equal(context.metrics().summaryPrepared, true);
  const unchanged = JSON.stringify(history);
  assert.equal(JSON.stringify(history), unchanged, 'preparation must not mutate conversation history');
  assert.doesNotMatch(history[0].content, /^<conversation-checkpoint>/);

  history.push({ role: 'user', content: 'New instruction after preparation.' });
  const result = await context.compactWithSummary({ workspaces: [], changes: [], verification: null });
  assert.equal(result.status, 'completed');
  assert.equal(result.source, 'prepared');
  assert.equal(calls, 1, 'the prepared summary is reused instead of calling the model twice');
  assert.match(history[0].content, /^<conversation-checkpoint>/);
  assert.equal(history.at(-1).content, 'New instruction after preparation.');
  assert.equal(context.metrics().summaryPrepared, false);
  assert.equal((await context.prepareSummary()).status, 'skipped', 'a just-compacted session has no new work to prepare');
});

test('a prepared summary survives pruning of tool result bodies', async () => {
  const history = longHistory();
  history.splice(2, 0, { role: 'tool', content: `Original tool output. ${'z'.repeat(600)}` });
  let calls = 0;
  const context = manager(history, async () => {
    calls++;
    return { text: summary };
  });
  assert.equal((await context.prepareSummary()).status, 'completed');
  history[2].content = '[... Output folded for context efficiency. Full original read archived in evidence ...]';
  const result = await context.compactWithSummary({ workspaces: [], changes: [], verification: null });
  assert.equal(result.status, 'completed');
  assert.equal(result.source, 'prepared');
  assert.equal(calls, 1, 'folding a tool body keeps the richer prepared summary usable');
});

test('a prepared summary is rejected if the summarized prefix changed', async () => {
  const history = longHistory();
  let calls = 0;
  const context = manager(history, async () => {
    calls++;
    return { text: summary };
  });
  assert.equal((await context.prepareSummary()).status, 'completed');
  assert.equal(calls, 1);
  history[1].content = `${history[1].content} changed after preparation`;
  const result = await context.compactWithSummary({ workspaces: [], changes: [], verification: null });
  assert.equal(result.status, 'completed');
  assert.equal(result.source, 'generated');
  assert.equal(calls, 2, 'stale prepared work is discarded rather than risking an inaccurate summary');
});
