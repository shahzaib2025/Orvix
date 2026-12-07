const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createChangeStore } = require('../electron/agent/change-store.cjs');
const { createTurnReportStore } = require('../electron/agent/turn-report-store.cjs');
const { createEvidenceStore } = require('../electron/agent/evidence-store.cjs');
const { createTaskMemoryStore } = require('../electron/agent/task-memory-store.cjs');
const { runNativeAgent } = require('../electron/agent/opencode-agent.cjs');

function makeSandbox(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-native-loop-'));
  const project = path.join(root, 'project');
  const state = path.join(root, 'state');
  fs.mkdirSync(project, { recursive: true });
  fs.mkdirSync(state, { recursive: true });
  const app = { getPath: () => state };
  t.after(() => {
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    fs.rmSync(root, { recursive: true, force: true });
  });
  return { root, project, state, app };
}

function makeDeps(app, project) {
  const changes = createChangeStore(app);
  const turnReports = createTurnReportStore(app);
  const evidence = createEvidenceStore(app);
  const taskMemory = createTaskMemoryStore(app);
  const roots = new Set([project]);
  const workspaces = {
    list: () => [...roots],
    assert: (_taskId, target) => {
      const resolved = path.resolve(target);
      if (!resolved.toLowerCase().startsWith(project.toLowerCase())) {
        throw new Error('Outside project');
      }
    },
    open: async (_taskId, dir) => { roots.add(path.resolve(dir)); return { root: path.resolve(dir), declined: false }; },
    discovery: () => {},
  };
  const imageStore = { save: () => [], read: () => '' };
  return { changes, turnReports, evidence, taskMemory, workspaces, imageStore };
}

test('syncExternalBaseline prevents concurrent external workspace edits from being attributed to a later shell command', async t => {
  const { project, app } = makeSandbox(t);
  const store = createChangeStore(app);
  t.after(() => store.stop('task-sync'));

  const agentFile = path.join(project, 'agent-owned.js');
  const externalFile = path.join(project, 'external-sibling.tsx');
  fs.writeFileSync(agentFile, 'line1\n');
  fs.writeFileSync(externalFile, 'const orig = 1;\n');

  await store.register('task-sync', project);
  const baseline = store.capture('task-sync');

  // External process modifies external-sibling.tsx before the shell command runs
  fs.writeFileSync(externalFile, 'const orig = 1;\nconst addedExternally = 2;\n');

  // Calling syncExternalBaseline updates the root snapshot without recording externalFile in data.files
  await store.syncExternalBaseline('task-sync');

  // Now the shell command edits agent-owned.js
  fs.writeFileSync(agentFile, 'line1\nline2\n');
  await store.scan('task-sync');

  const list = store.list('task-sync');
  const delta = store.turnDelta('task-sync', baseline);
  assert.deepEqual(list.map(item => path.basename(item.path)), ['agent-owned.js']);
  assert.deepEqual(delta.map(item => [path.basename(item.path), item.added, item.deleted]), [['agent-owned.js', 1, 0]]);
});

test('runNativeAgent breaks repeated identical failing shell loops and does not sweep external edits on abort', async t => {
  const { project, app } = makeSandbox(t);
  const externalFile = path.join(project, 'AgentDashboard.tsx');
  const ownTest = path.join(project, 'sample.js');
  fs.writeFileSync(externalFile, 'export const a = 1;\n');
  fs.writeFileSync(ownTest, 'console.log("hi");\n');

  const deps = makeDeps(app, project);
  await deps.changes.register('task-loop', project);
  t.after(() => deps.changes.stop('task-loop'));

  const events = [];
  const abortController = new AbortController();
  const controller = { abort: () => abortController.abort() };

  let toolCalls = 0;
  await assert.rejects(
    runNativeAgent(
      {
        taskId: 'task-loop',
        requestId: 'turn-loop',
        modelId: 'opencode/big-pickle',
        accessMode: 'Full access',
        designProfile: 'none',
        messages: [{ role: 'user', content: 'Run the test script in this repo.' }],
      },
      {
        signal: abortController.signal,
        emit: event => events.push(event),
        approve: async () => true,
        ask: async () => null,
        ...deps,
        controller,
        runSession: async ({ signal, onPermission, onEvent }) => {
          await onEvent({ type: 'message.updated', properties: { info: { id: 'm1', role: 'assistant' } } });
          for (let i = 1; i <= 10; i++) {
            if (signal.aborted) throw new Error('Aborted by signal');
            // Simulate another editor touching AgentDashboard.tsx between failing checks
            if (i === 2) {
              fs.writeFileSync(externalFile, 'export const a = 1;\nexport const externalEdit = true;\n');
            }
            const cmd = `node sample.js | Select-String -First ${i <= 3 ? 20 : 20}`;
            const allowed = await onPermission({ permission: 'bash', metadata: { command: cmd }, patterns: [] }, project);
            if (!allowed) {
              // Simulate another editor saving while the loop breaker is aborting
              fs.writeFileSync(externalFile, 'export const a = 1;\nexport const externalEdit = true;\nexport const externalDuringAbort = true;\n');
              if (signal.aborted) throw new Error('Aborted after loop denial');
              continue;
            }
            toolCalls++;
            await onEvent({
              type: 'message.part.updated',
              properties: {
                part: {
                  id: `p-${i}`,
                  callID: `c-${i}`,
                  messageID: 'm1',
                  type: 'tool',
                  tool: 'bash',
                  state: { status: 'error', error: 'Exit 1', input: { command: cmd }, time: { start: Date.now() - 10, end: Date.now() } },
                },
              },
            });
          }
          return { text: 'Should not reach here', parts: [] };
        },
      },
    ),
    error => {
      assert.equal(error.stalled, true);
      assert.match(error.message, /repeated identical failing/i);
      return true;
    },
  );

  assert.ok(toolCalls <= 3, `expected loop breaker to halt retries by 2-3 failing executions, got ${toolCalls}`);
  assert.equal(abortController.signal.aborted, false, 'caller signal must remain un-aborted when internal loop breaker triggers');
  const report = await deps.turnReports.report('task-loop', 'turn-loop');
  assert.deepEqual(report?.changes ?? [], [], 'external concurrent edit must not be swept into failing test loop turn report');
});

test('runNativeAgent doom_loop permits productive reads, denies repeated failures, and resets streak on edits', async t => {
  const { project, app } = makeSandbox(t);
  const file = path.join(project, 'app.js');
  fs.writeFileSync(file, 'const x = 1;\n');
  const deps = makeDeps(app, project);
  t.after(() => deps.changes.stop('task-doom'));

  const abortController = new AbortController();
  const controller = { abort: () => abortController.abort() };

  const result = await runNativeAgent(
    {
      taskId: 'task-doom',
      requestId: 'turn-doom',
      modelId: 'opencode/big-pickle',
      accessMode: 'Full access',
      designProfile: 'none',
      messages: [{ role: 'user', content: 'Edit app.js safely.' }],
    },
    {
      signal: abortController.signal,
      emit: () => {},
      approve: async () => true,
      ask: async () => null,
      ...deps,
      controller,
      runSession: async ({ onPermission, onEvent }) => {
        await onEvent({ type: 'message.updated', properties: { info: { id: 'm1', role: 'assistant' } } });
        // 2 failing test checks -> productive edit resets streak -> 2 more passing checks + doom_loop on read stays permitted
        for (let i = 1; i <= 2; i++) {
          assert.equal(await onPermission({ permission: 'bash', metadata: { command: 'node app.js' }, patterns: [] }, project), true);
          await onEvent({
            type: 'message.part.updated',
            properties: {
              part: { id: `f-${i}`, callID: `f-${i}`, messageID: 'm1', type: 'tool', tool: 'bash', state: { status: 'error', error: 'Exit 1', input: { command: 'node app.js' }, time: { start: 1, end: 2 } } },
            },
          });
        }
        // Productive edit resets streak
        assert.equal(await onPermission({ permission: 'edit', patterns: [file] }, project), true);
        fs.writeFileSync(file, 'const x = 2;\n');
        await onEvent({
          type: 'message.part.updated',
          properties: {
            part: { id: 'ed-1', callID: 'ed-1', messageID: 'm1', type: 'tool', tool: 'edit', state: { status: 'completed', output: 'ok', input: { filePath: file }, time: { start: 3, end: 4 } } },
          },
        });
        // Productive multi-read + doom_loop stays allowed after edit reset
        assert.equal(await onPermission({ permission: 'doom_loop', patterns: [] }, project), true);
        assert.equal(await onPermission({ permission: 'bash', metadata: { command: 'node app.js' }, patterns: [] }, project), true);
        await onEvent({
          type: 'message.part.updated',
          properties: {
            part: { id: 'ok-1', callID: 'ok-1', messageID: 'm1', type: 'tool', tool: 'bash', state: { status: 'completed', output: 'ok', input: { command: 'node app.js' }, time: { start: 5, end: 6 } } },
          },
        });
        return { text: 'Fixed app.js.', parts: [] };
      },
    },
  );

  assert.equal(result.text, 'Fixed app.js.');
  assert.deepEqual(result.turnReport.changes.map(c => path.basename(c.path)), ['app.js']);
});
