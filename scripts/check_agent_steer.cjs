const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createAgentEngine } = require('../electron/agent/engine.cjs');

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-steer-'));
  const app = { getPath: () => root };
  const project = fs.mkdtempSync(path.join(__dirname, 'agent-steer-fixture-'));
  fs.writeFileSync(path.join(project, 'package.json'), '{"name":"steer-fixture"}');
  return {
    root, project, app,
    cleanup: () => {
      fs.rmSync(project, { recursive: true, force: true });
      fs.rmSync(root, { recursive: true, force: true });
    }
  };
}

test('steer validation rejects empty instructions or inactive tasks', () => {
  const f = fixture();
  let engine;
  try {
    engine = createAgentEngine(f.app, { getKey: () => 'key' }, () => {}, () => {});
    assert.throws(() => engine.steer('non-existent', 'Do something'), /no active run/);
    assert.throws(() => engine.steer('non-existent', ''), /empty/);
  } finally {
    engine?.shutdown();
    f.cleanup();
  }
});

test('mid-flight steer allows current batch actions to complete and injects prioritized directive into next step', async () => {
  const f = fixture();
  let engine, step = 0;
  const events = [];
  const choiceFile = path.join(f.project, 'choice.txt');
  const steerFile = path.join(f.project, 'steered.txt');

  const call = (name, args, id) => ({ id, name, args });
  const answer = calls => ({
    text: '', calls, route: 'chat',
    raw: { content: null, tool_calls: calls.map(item => ({ id: item.id, type: 'function', function: { name: item.name, arguments: JSON.stringify(item.args) } })) }
  });

  try {
    engine = createAgentEngine(
      f.app,
      { getKey: () => 'fixture-key' },
      event => {
        events.push(event);
        if (event.type === 'tool' && event.callId === 'first-write' && event.phase === 'completed') {
          engine.steer('task-steer', 'Stop writing choice.txt immediately! Write steered.txt instead with content: STEERED_SUCCESS');
        }
      },
      () => {},
      {
        nativeSnapshot: async () => ({ status: 'unavailable', reason: 'Fixture' }),
        reviewModel: async ({ purpose, history }) => {
          let value;
          if (purpose === 'acceptance_planning') {
            const reqMatch = /Requirements:\n([^\n]+)\nObserved project sources/.exec(history[0].content);
            const requirements = reqMatch ? JSON.parse(reqMatch[1]) : [];
            value = { status: 'approved', criteria: requirements.map(req => ({ id: 'c-' + req.id, requirementId: req.id, description: 'File created', observable: 'exists', negativeCase: 'The requested file is absent.', method: 'observation' })), missingRequirements: [] };
          } else {
            value = { status: 'approved', reason: 'Approved' };
          }
          return { text: JSON.stringify(value), calls: [] };
        },
        requestModel: async ({ history }) => {
          if (step++ === 0) {
            return answer([call('open_workspace', { directory: f.project }, 'open')]);
          }
          if (step === 2) {
            return answer([
              call('write_file', { file: choiceFile, content: 'Initial text' }, 'first-write'),
              call('write_file', { file: choiceFile, content: 'Second unwanted text' }, 'second-write')
            ]);
          }
          if (step === 3) {
            const steerMsg = history.find(item => item.role === 'user' && typeof item.content === 'string' && item.content.includes('USER STEER DIRECTIVE — CRITICAL MANDATE'));
            assert.ok(steerMsg, 'Must find steer directive in history');
            assert.match(steerMsg.content, /STEERED_SUCCESS/);

            const toolResults = history.filter(item => item.role === 'tool');
            const secondResult = toolResults.find(item => item.tool_call_id === 'second-write');
            assert.ok(secondResult, 'Second tool call must complete normally without being halted');
            assert.doesNotMatch(secondResult.content, /Execution halted before this tool/);

            return answer([call('write_file', { file: steerFile, content: 'STEERED_SUCCESS' }, 'steer-write')]);
          }
          return { text: 'Acknowledged and fulfilled the steer directive.', calls: [], route: 'chat', raw: { content: 'Done' } };
        }
      }
    );

    const result = await engine.run({
      taskId: 'task-steer',
      requestId: 'turn-1',
      modelId: 'opencode/big-pickle',
      accessMode: 'Full access',
      accessModeVersion: 2,
      messages: [{ role: 'user', content: 'Create choice.txt' }]
    });

    assert.ok(result);
    assert.equal(fs.existsSync(steerFile), true);
    assert.equal(fs.readFileSync(steerFile, 'utf8'), 'STEERED_SUCCESS');

    const steerEvent = events.find(e => e.type === 'steer');
    assert.ok(steerEvent, 'Must emit steer event');
    assert.match(steerEvent.steerText, /STEERED_SUCCESS/);

    const memory = engine.taskMemory.read('task-steer');
    assert.ok(memory.recentActions.some(action => action.includes('Steered:')));
  } finally {
    engine?.shutdown();
    f.cleanup();
  }
});

test('steer with ordinary words preserves running background command and updates runState cleanly', async () => {
  const f = fixture();
  let engine, step = 0, steered = false;
  const events = [];

  try {
    engine = createAgentEngine(
      f.app,
      { getKey: () => 'fixture-key' },
      event => {
        events.push(event);
        if (!steered && event.type === 'activity' && /Background command started/i.test(event.message ?? '')) {
          steered = true;
          engine.steer('task-steer-bg', 'Add a cancel button at the end of the page');
        }
      },
      () => {},
      {
        nativeSnapshot: async () => ({ status: 'unavailable', reason: 'Fixture' }),
        requestModel: async ({ history }) => {
          const i = step++;
          if (i === 0) {
            return { text: '', calls: [{ id: 'open', name: 'open_workspace', args: { directory: f.project } }], route: 'chat' };
          }
          if (i === 1) {
            return {
              text: '',
              calls: [{
                id: 'bg-cmd',
                name: 'shell',
                args: { command: 'node -e "setTimeout(() => console.log(\'BG_OK\'), 250)"', directory: f.project, background: true }
              }],
              route: 'chat'
            };
          }
          if (i === 2) {
            // Delay slightly if needed or wait until background completes
            return { text: 'Waiting for completion.', calls: [], route: 'chat' };
          }
          const bgCompleted = history.some(m => m.role === 'user' && typeof m.content === 'string' && m.content.includes('BG_OK'));
          assert.ok(bgCompleted, 'Background command must survive steer and deliver BG_OK');
          return { text: 'Finished with background command intact.', calls: [], route: 'chat' };
        }
      }
    );

    const result = await engine.run({
      taskId: 'task-steer-bg',
      requestId: 'turn-bg',
      modelId: 'opencode/big-pickle',
      accessMode: 'Full access',
      accessModeVersion: 2,
      messages: [{ role: 'user', content: 'Run background script' }]
    });

    assert.equal(result.text, 'Finished with background command intact.');
    const bgEvent = events.find(e => e.type === 'background_command' && e.phase === 'completed');
    assert.ok(bgEvent, 'Must emit completed background_command event');
    assert.equal(bgEvent.status, 'completed');
    assert.equal(bgEvent.failed, false);

    const steerRunState = events.find(e => e.type === 'run_state' && e.run?.phase === 'planning');
    assert.ok(steerRunState, 'Steer must update runState phase to planning');
  } finally {
    engine?.shutdown();
    f.cleanup();
  }
});

test('steer during streamed tool input does not interrupt in-flight model call and applies on next step', async () => {
  const f = fixture();
  let engine, step = 0;
  const events = [];

  try {
    engine = createAgentEngine(
      f.app,
      { getKey: () => 'fixture-key' },
      event => events.push(event),
      () => {},
      {
        nativeSnapshot: async () => ({ status: 'unavailable', reason: 'Fixture' }),
        requestModel: async ({ signal, onDelta, onToolInput, history }) => {
          const i = step++;
          if (i === 0) {
            onDelta?.('Working on initial plan...');
            onToolInput?.({ id: 'partial-call-1', name: 'write_file', arguments: '{"file":"a.txt"' });
            engine.steer('task-steer-stream', 'Pivot to b.txt instead');
            assert.equal(signal.aborted, false, 'Normal steer must not abort in-flight model request');
            return { text: 'Finished initial step.', calls: [], route: 'chat' };
          }
          assert.ok(history.some(m => m.role === 'user' && String(m.content).includes('Pivot to b.txt instead')));
          return { text: 'Pivoted cleanly.', calls: [], route: 'chat' };
        }
      }
    );

    const result = await engine.run({
      taskId: 'task-steer-stream',
      requestId: 'turn-stream',
      modelId: 'opencode/big-pickle',
      accessMode: 'Full access',
      accessModeVersion: 2,
      messages: [{ role: 'user', content: 'Write a.txt' }]
    });

    assert.equal(result.text, 'Pivoted cleanly.');
    const interrupted = events.find(e => e.type === 'tool' && e.callId === 'partial-call-1' && e.phase === 'completed' && /Interrupted by user steering/.test(e.output ?? ''));
    assert.equal(interrupted, undefined, 'Normal steer must not emit Interrupted by user steering before execution');
  } finally {
    engine?.shutdown();
    f.cleanup();
  }
});

test('non-report steer unblocks pending approval without deadlocking', async () => {
  const f = fixture();
  let engine, step = 0;
  const events = [];

  try {
    engine = createAgentEngine(
      f.app,
      { getKey: () => 'fixture-key' },
      event => {
        events.push(event);
        if (event.type === 'approval' && event.phase !== 'remove') {
          engine.steer('task-steer-approval', 'Do not write that file; just say done');
        }
      },
      () => {},
      {
        nativeSnapshot: async () => ({ status: 'unavailable', reason: 'Fixture' }),
        requestModel: async ({ history }) => {
          const i = step++;
          if (i === 0) {
            return { text: '', calls: [{ id: 'open', name: 'open_workspace', args: { directory: f.project } }], route: 'chat' };
          }
          if (i === 1) {
            return { text: '', calls: [{ id: 's1', name: 'shell', args: { command: 'node -e "console.log(1)"', directory: f.project } }], route: 'chat' };
          }
          assert.ok(history.some(m => m.role === 'user' && String(m.content).includes('Do not write that file')));
          return { text: 'Done without running command.', calls: [], route: 'chat' };
        }
      }
    );

    const result = await engine.run({
      taskId: 'task-steer-approval',
      requestId: 'turn-approval',
      modelId: 'opencode/big-pickle',
      accessMode: 'Controlled',
      accessModeVersion: 2,
      messages: [{ role: 'user', content: 'Run check in workspace' }]
    });

    assert.equal(result.text, 'Done without running command.');
    assert.ok(events.some(e => e.type === 'approval' && e.phase === 'remove'), 'Pending approval must be removed on steer');
  } finally {
    engine?.shutdown();
    f.cleanup();
  }
});
