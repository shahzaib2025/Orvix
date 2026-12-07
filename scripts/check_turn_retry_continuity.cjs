const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { recover } = require('../electron/agent/run-journal.cjs');
const { freshWebsite } = require('../electron/agent/design-diversity.cjs');

test('run-journal recover grants workspace continuity when worker session is expired or unavailable', () => {
  const expiredNativeState = {
    taskId: 'task-123',
    requestId: 'req-456',
    modelId: 'opencode/test-model',
    history: [{ role: 'user', content: 'build a 3d driving game' }],
    turnBaseline: [{ path: 'C:/project/game.js', hash: 'abc' }],
    nativeSession: {
      sessionID: 'invalid_or_expired!!!',
      status: 'idle',
    },
  };

  const recovery = recover(expiredNativeState);
  assert.equal(recovery.safe, true, 'Recovery must be safe for workspace continuity');
  assert.equal(recovery.kind, 'workspace_continuity');
  assert.match(recovery.reason, /resuming from workspace files/i);
});

test('run-journal recover grants workspace continuity when pendingBatch has no durable results but baseline exists', () => {
  const batchInterruptedState = {
    taskId: 'task-123',
    requestId: 'req-456',
    modelId: 'opencode/test-model',
    history: [{ role: 'user', content: 'create website' }],
    turnBaseline: [{ path: 'C:/project/index.html', hash: 'xyz' }],
    pendingBatch: null,
  };

  const recovery = recover(batchInterruptedState);
  assert.equal(recovery.safe, true, 'Recovery must be safe for workspace continuity');
  assert.equal(recovery.kind, 'workspace_continuity');
  assert.match(recovery.reason, /resuming from workspace files/i);
});

test('freshWebsite returns false for retries, recovery notices, and continuations', () => {
  const normalPrompt = 'create a modern landing page for a coffee shop';
  assert.equal(freshWebsite(normalPrompt), true, 'Standard brand new website is considered fresh');

  const retryPrompt = `${normalPrompt}\n\n[System Recovery Notice: This is a retry of an interrupted turn. Previous error or stopping point: Interrupted. Important: Do not restart the project from scratch or wipe existing files; inspect the existing workspace files on disk and continue from where work stopped.]`;
  assert.equal(freshWebsite(retryPrompt), false, 'Retried turn must not be classified as fresh website');

  const recoveryText = 'System Recovery Notice: resuming work';
  assert.equal(freshWebsite(recoveryText), false, 'Direct recovery text must not be fresh website');

  const gamePrompt = 'i want a car to drive got it in some view got it so make a 3d world and make the car more realistic got it and add dryving functionality and game type got it';
  assert.equal(freshWebsite(gamePrompt), false, 'Games and driving simulations are never forced into fresh website A/B gate');
});

test('retry notice does not duplicate upon multiple retries', () => {
  const rawPrompt = 'build a todo app';
  const notice = '\n\n[System Recovery Notice: This is a retry of an interrupted turn. Previous error or stopping point: Timeout. Important: Do not restart the project from scratch or wipe existing files; inspect the existing workspace files on disk and continue from where work stopped.]';
  
  // First retry
  const turn1Content = `${rawPrompt}${notice}`;
  // Clean base extraction
  const baseContent1 = turn1Content.replace(/\n\n\[System Recovery Notice:[\s\S]*?\]$/i, '').trim();
  assert.equal(baseContent1, rawPrompt);

  // Second retry should produce exactly identical single notice
  const turn2Content = `${baseContent1}${notice}`;
  assert.equal(turn2Content, turn1Content);
});
