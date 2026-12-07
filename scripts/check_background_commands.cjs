const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { createBackgroundCommands } = require('../electron/agent/background-commands.cjs');

function nodeChild(source) {
  return spawn(process.execPath, ['-e', source], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
}

test('a background command completes once and retains its output tail', async () => {
  let done;
  const completed = new Promise(resolve => { done = resolve; });
  const manager = createBackgroundCommands({ onComplete: record => done(record) });
  const record = manager.start({
    taskId: 'task-1',
    requestId: 'request-1',
    callId: 'call-1',
    command: 'node -e "console.log(\\"background-ok\\")"',
    child: nodeChild('console.log("background-ok")'),
    background: true,
    formatResult: value => `Exit ${value.exitCode ?? 1}\n${value.tail}`,
  });
  const result = await completed;
  assert.equal(result, record);
  assert.equal(result.status, 'completed');
  assert.equal(result.failed, false);
  assert.match(result.tail, /background-ok/);
  assert.equal(manager.get(record.id), record);
  assert.equal(manager.active('task-1', 'request-1').length, 0);
});

test('a foreground command is promoted instead of being killed at its wait window', async () => {
  const manager = createBackgroundCommands();
  const record = manager.start({
    taskId: 'task-2',
    requestId: 'request-2',
    callId: 'call-2',
    command: 'node -e "setTimeout(() => console.log(\\"late\\"), 250)"',
    child: nodeChild('setTimeout(() => console.log("late"), 250)'),
    foregroundTimeoutMs: 40,
  });
  const promoted = await record.promotedPromise;
  assert.equal(promoted, record);
  assert.equal(record.background, true);
  assert.equal(record.status, 'running');
  const result = await record.done;
  assert.equal(result.status, 'completed');
  assert.match(result.tail, /late/);
});

test('cancelling a background command stops its process and reports stopped', async () => {
  const manager = createBackgroundCommands();
  const record = manager.start({
    taskId: 'task-3',
    requestId: 'request-3',
    callId: 'call-3',
    command: 'node -e "setTimeout(() => {}, 5000)"',
    child: nodeChild('setTimeout(() => {}, 5000)'),
    background: true,
  });
  assert.equal(manager.active('task-3', 'request-3').length, 1);
  assert.equal(manager.cancel(record.id), true);
  const result = await record.done;
  assert.equal(result.status, 'stopped');
  assert.equal(result.cancelled, true);
  assert.equal(manager.active('task-3', 'request-3').length, 0);
});

test('a background timeout is a stopped command with a timeout reason', async () => {
  const manager = createBackgroundCommands();
  const record = manager.start({
    taskId: 'task-4',
    requestId: 'request-4',
    callId: 'call-4',
    command: 'node -e "setTimeout(() => {}, 5000)"',
    child: nodeChild('setTimeout(() => {}, 5000)'),
    background: true,
    timeout: 40,
  });
  const result = await record.done;
  assert.equal(result.status, 'timed_out');
  assert.equal(result.timedOut, true);
  assert.equal(manager.active('task-4', 'request-4').length, 0);
});

test('command capture is finished once with the final status', async () => {
  const chunks = [];
  let finishes = 0;
  const capture = {
    append: value => chunks.push(value),
    finish: result => {
      finishes += 1;
      assert.equal(result.background, true);
      return { id: 'evidence-1', status: result.status };
    },
  };
  const manager = createBackgroundCommands();
  const record = manager.start({
    taskId: 'task-5',
    requestId: 'request-5',
    callId: 'call-5',
    command: 'node -e "console.log(\\"capture-ok\\")"',
    child: nodeChild('console.log("capture-ok")'),
    background: true,
    capture,
  });
  await record.done;
  assert.equal(finishes, 1);
  assert.equal(record.evidenceId, 'evidence-1');
  assert.match(chunks.join(''), /capture-ok/);
});

test('a command can only be registered once', () => {
  const manager = createBackgroundCommands();
  const child = nodeChild('setTimeout(() => {}, 1000)');
  manager.start({ id: 'duplicate', taskId: 'task-6', requestId: 'request-6', child, background: true, command: 'test' });
  const duplicateChild = nodeChild('setTimeout(() => {}, 1000)');
  assert.throws(() => manager.start({ id: 'duplicate', taskId: 'task-6', requestId: 'request-6', child: duplicateChild, background: true, command: 'test' }), /already registered/);
  try { duplicateChild.kill(); } catch {}
  manager.cancelTask('task-6');
});
