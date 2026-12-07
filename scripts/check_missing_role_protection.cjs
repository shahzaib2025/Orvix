const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { sanitizeChatMessages, messagesFor, requestBody, info } = require('../electron/agent/model-client.cjs');
const { compactionCheckpoint, isCorruptedSessionError } = require('../electron/agent/native-compaction-recovery.cjs');
const { configureOpenCodeCatalog } = require('../electron/agent/opencode-catalog.cjs');
const { configureOpenCodeModel, runOpenCodeSession } = require('../electron/agent/opencode-model.cjs');
const { recover } = require('../electron/agent/run-journal.cjs');
const { createAgentEngine } = require('../electron/agent/engine.cjs');

const MISSING_ROLE_MESSAGE = 'Upstream request failed: [invalid_request_error] missing role field at line 1 column 23155 (request_id: gw-48b109040e21-119e291)';
const MISSING_ROLE_ERROR_OBJECT = { name: 'APIError', data: { message: MISSING_ROLE_MESSAGE, statusCode: 400 } };
const MISSING_ROLE_ERROR = Object.assign(new Error(`${MISSING_ROLE_MESSAGE} (HTTP 400).`), { statusCode: 400 });

test('sanitizeChatMessages prunes missing/invalid roles and normalizes valid roles', () => {
  const cleaned = sanitizeChatMessages([
    { role: ' System ', content: 'sys' },
    { type: 'reasoning', summary: [{ type: 'summary_text', text: 'hidden' }] },
    { role: '', content: 'empty role' },
    { content: 'no role at all' },
    { role: 'bogus', content: 'unknown role' },
    { role: 'user', content: 'hi' },
    { role: ' Assistant ', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'read_file', arguments: '{"path":"a.txt"}' } }] },
    { type: 'function_call_output', call_id: 'c1', output: 'orphan without role' },
    { role: 'tool', tool_call_id: 'c1', content: 'file body' },
  ]);

  assert.equal(cleaned.every(m => typeof m.role === 'string' && m.role.length > 0), true);
  assert.deepEqual(cleaned.map(m => m.role), ['system', 'user', 'assistant', 'tool']);
});

test('messagesFor and requestBody strip cross-route role-less items on chat and messages routes', () => {
  const pollutedHistory = [
    { role: 'user', content: 'Analyze this' },
    { type: 'reasoning', summary: [{ type: 'summary_text', text: 'thought' }] },
    { type: 'function_call', call_id: 'fc-1', name: 'bash', arguments: '{"cmd":"ls"}' },
    { type: 'function_call_output', call_id: 'fc-1', output: 'ok' },
    { role: 'assistant', content: 'Done.' },
  ];

  const chat = messagesFor('chat', pollutedHistory, null, 'system prompt');
  assert.equal(chat.every(m => typeof m.role === 'string' && m.role.length > 0), true);
  assert.deepEqual(chat.map(m => m.role), ['system', 'user', 'assistant']);

  const model = info('opencode-go/deepseek-v4.1-flash');
  const body = requestBody(model, pollutedHistory, [], null, null);
  assert.equal(body.messages.every(m => typeof m.role === 'string' && m.role.length > 0), true);

  const anthropicMessages = messagesFor('messages', pollutedHistory, null, 'system prompt');
  assert.deepEqual(anthropicMessages.map(m => m.role), ['user', 'assistant']);
});

test('messagesFor translates chat-shaped tool history into Responses call/output pairs', () => {
  const chatHistory = [
    { role: 'user', content: 'Analyze this' },
    { role: 'assistant', content: 'Reading.', tool_calls: [
      { id: 'c1', type: 'function', function: { name: 'read', arguments: '{"file":"a.js"}' } },
      { id: 'c2', type: 'function', function: { name: 'grep', arguments: '{"query":"x"}' } },
    ] },
    { role: 'tool', tool_call_id: 'c1', content: 'a.js body' },
    { role: 'tool', tool_call_id: 'c2', content: 'grep hits' },
    { role: 'assistant', content: '', tool_calls: [{ id: 'c3', type: 'function', function: { name: 'write', arguments: '{"file":"b.js"}' } }] },
    { role: 'tool', tool_call_id: 'c3', content: 'wrote b.js' },
    { role: 'assistant', content: 'Done.' },
  ];

  const items = messagesFor('responses', chatHistory, null, 'system prompt');
  assert.equal(items.every(i => ['message', 'function_call', 'function_call_output'].includes(i.type)), true);
  assert.equal(items.some(i => i.role === 'tool'), false);
  assert.equal(items.some(i => 'tool_calls' in i), false);
  assert.deepEqual(items.map(i => i.type), [
    'message', 'message', 'function_call', 'function_call', 'function_call_output',
    'function_call_output', 'function_call', 'function_call_output', 'message',
  ]);
  assert.equal(items.some(i => i.type === 'message' && i.content === ''), false);
  const outputs = items.filter(i => i.type === 'function_call_output');
  assert.equal(outputs.length, 3);
  assert.equal(outputs.every(o => items.some(c => c.type === 'function_call' && c.call_id === o.call_id)), true);
});

test('isCorruptedSessionError matches missing role field 400 errors and rejects unrelated failures', () => {
  assert.equal(isCorruptedSessionError(MISSING_ROLE_ERROR), true);
  assert.equal(isCorruptedSessionError({ message: 'messages[12].role: required', statusCode: 422 }), true);
  assert.equal(isCorruptedSessionError(Object.assign(new Error('Invalid model parameter (HTTP 400).'), { statusCode: 400 })), false);
  assert.equal(isCorruptedSessionError(Object.assign(new Error('Authentication required'), { statusCode: 401 })), false);
  assert.equal(isCorruptedSessionError(Object.assign(new Error('Forbidden'), { statusCode: 403 })), false);
});

test('compactionCheckpoint allows settled missing-role failures and blocks running tools', () => {
  const settledAssistant = {
    info: { id: 'a1', role: 'assistant', agent: 'build', time: { created: 1, completed: 2 } },
    parts: [{ type: 'tool', tool: 'write', callID: 'w1', state: { status: 'completed', input: { filePath: 'a.js' }, output: 'Wrote a.js' } }],
  };
  const failedTurn = {
    info: { id: 'a2', role: 'assistant', agent: 'build', error: MISSING_ROLE_ERROR_OBJECT, time: { created: 3, completed: 4 } },
    parts: [],
  };
  const checkpoint = compactionCheckpoint([settledAssistant, failedTurn], MISSING_ROLE_ERROR);
  assert.ok(checkpoint);
  assert.match(checkpoint, /Wrote a\.js/);

  const runningTool = {
    info: { id: 'a3', role: 'assistant', agent: 'build' },
    parts: [{ type: 'tool', tool: 'bash', callID: 'b1', state: { status: 'running' } }],
  };
  assert.equal(compactionCheckpoint([settledAssistant, runningTool], MISSING_ROLE_ERROR), null);
  assert.equal(compactionCheckpoint([settledAssistant, failedTurn], MISSING_ROLE_ERROR, { b1: { status: 'running' } }), null);
  assert.equal(compactionCheckpoint([], MISSING_ROLE_ERROR), null);
});

async function runMissingRoleFixture(t, { resume = false, includeErrorInLast = true, pending = false, repeat = false } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-missing-role-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, 'opencode-free-catalog.json'), JSON.stringify({
    updatedAt: Date.now(),
    models: [{ id: 'opencode/deepseek-v4.1-flash-1017', name: 'DeepSeek V4.1 Flash 1017', route: 'chat', variants: [], input: ['text'] }],
  }));

  let stream;
  let sessions = 0;
  let failureCalls = 0;
  const prompts = [];
  const notices = [];
  const recoveryEvents = [];
  const checkpoints = [];
  const histories = new Map();

  const first = {
    info: { id: 'm1', role: 'assistant', agent: 'build', time: { created: 1, completed: 2 }, tokens: { input: 200, output: 20 } },
    parts: [{
      id: 'p1', messageID: 'm1', type: 'tool', tool: 'write', callID: 'write-1',
      state: { status: pending ? 'running' : 'completed', input: { filePath: path.join(root, 'app.tsx'), content: 'export const x = 1;' }, output: 'File updated' },
    }],
  };
  const failed = {
    info: {
      id: 'm2', role: 'assistant', agent: 'build',
      ...(includeErrorInLast ? { error: MISSING_ROLE_ERROR_OBJECT } : {}),
      time: { created: 3, completed: 4 },
    },
    parts: [],
  };
  if (resume) histories.set('session-poisoned', [first, failed]);

  const frame = event => Buffer.from('data: ' + JSON.stringify(event) + '\n\n');
  const runtime = {
    status: () => ({}),
    async exclusive(_, callback) {
      return callback({
        workdir: root,
        supportsAsyncPrompts: true,
        async api(endpoint, options = {}) {
          if (endpoint === '/session' && options.method === 'POST') return { id: 'session-' + ++sessions };
          if (endpoint === '/session/session-poisoned') return { id: 'session-poisoned' };
          if (endpoint.endsWith('/prompt_async')) {
            prompts.push(options.body);
            const id = endpoint.split('/')[2];
            const shouldFail = (!resume && prompts.length === 1) || repeat;
            const history = shouldFail
              ? (prompts.length === 1 ? [first, failed] : [failed])
              : [{ info: { id: 'done', role: 'assistant', agent: 'build', finish: 'stop', time: { created: 5, completed: 6 }, tokens: { input: 10, output: 5 } }, parts: [{ type: 'text', text: 'Recovered cleanly.' }] }];
            histories.set(id, history);
            queueMicrotask(() => {
              for (const item of histories.get(id)) {
                stream.enqueue(frame({ type: 'message.updated', properties: { info: { ...item.info, sessionID: id } } }));
                for (const part of item.parts) stream.enqueue(frame({ type: 'message.part.updated', properties: { part: { ...part, sessionID: id } } }));
              }
              if (shouldFail) {
                stream.enqueue(frame({ type: 'session.error', properties: { sessionID: id, error: MISSING_ROLE_ERROR_OBJECT } }));
              } else {
                stream.enqueue(frame({ type: 'session.idle', properties: { sessionID: id } }));
              }
            });
            return true;
          }
          if (endpoint === '/session/status') return {};
          if (endpoint === '/permission' || endpoint === '/question') return [];
          if (endpoint.includes('/message')) {
            const history = histories.get(endpoint.split('/')[2]) ?? [];
            return endpoint.includes('?') ? history : history.at(-1);
          }
          return true;
        },
        async events() { return { body: new ReadableStream({ start(value) { stream = value; } }) }; },
      });
    },
  };

  configureOpenCodeCatalog(root, runtime);
  configureOpenCodeModel(runtime);

  const run = () => runOpenCodeSession({
    taskId: 'test-missing-role',
    modelId: 'opencode/deepseek-v4.1-flash-1017',
    signal: new AbortController().signal,
    parts: [{ type: 'text', text: 'Finish building the dashboard.' }],
    timeoutMs: 4000,
    ...(resume ? {
      resumeSession: {
        sessionID: 'session-poisoned',
        directory: root,
        modelId: 'opencode/deepseek-v4.1-flash-1017',
        variant: null,
        failure: { kind: 'fatal', statusCode: 400, message: MISSING_ROLE_MESSAGE },
      },
    } : {}),
    onCompactionContext: () => 'Keep dashboard changes.',
    onCheckpoint: value => checkpoints.push(value),
    onFailure: () => failureCalls++,
    onRecovery: value => notices.push(value),
    onEvent: event => { if (event.type === 'orvix.compaction.recovered') recoveryEvents.push(event); },
  });

  return { run, prompts, notices, recoveryEvents, checkpoints, get failureCalls() { return failureCalls; } };
}

test('HTTP 400 missing role field rolls over automatically into a fresh session with context and usage intact', async t => {
  const f = await runMissingRoleFixture(t);
  const reply = await f.run();
  assert.equal(reply.text, 'Recovered cleanly.');
  assert.equal(f.prompts.length, 2);
  assert.equal(f.failureCalls, 0);
  assert.equal(f.recoveryEvents.length, 1);
  assert.equal(f.recoveryEvents[0].properties.reason, 'native_session_corrupted');
  assert.match(f.notices[0], /missing role field/i);
  assert.equal(reply.usage.input_tokens, 210);
  assert.ok(f.checkpoints.some(c => c.continuity?.sourceSessionID === 'session-1' && c.status === 'completed'));
});

test('explicit resume recovers poisoned session before resubmitting even when last message has no stored error', async t => {
  const f = await runMissingRoleFixture(t, { resume: true, includeErrorInLast: false });
  const reply = await f.run();
  assert.equal(reply.text, 'Recovered cleanly.');
  assert.equal(f.prompts.length, 1);
  assert.equal(f.recoveryEvents[0].properties.sourceSessionID, 'session-poisoned');
});

test('running tool blocks auto-rollover and repeat missing role stops without infinite spin', async t => {
  const unsettled = await runMissingRoleFixture(t, { pending: true });
  await assert.rejects(unsettled.run(), /missing role field/);
  assert.equal(unsettled.prompts.length, 1);

  const repeated = await runMissingRoleFixture(t, { repeat: true });
  await assert.rejects(repeated.run(), /missing role field/);
  assert.equal(repeated.prompts.length, 2);
});

test('run-journal allows explicit resume recovery on missing-role failure and engine clears poisoned session across turns', async t => {
  const journalRecovery = recover({
    taskId: 't1',
    history: [{ role: 'user', content: 'hi' }],
    nativeSession: { sessionID: 'ses_poisoned', failure: { kind: 'fatal', statusCode: 400, message: MISSING_ROLE_MESSAGE } },
  });
  assert.equal(journalRecovery.safe, true);
  assert.match(journalRecovery.reason, /missing role field/i);

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-engine-poison-'));
  const userData = path.join(root, 'userData');
  fs.mkdirSync(userData, { recursive: true });
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  fs.writeFileSync(path.join(userData, 'opencode-free-catalog.json'), JSON.stringify({
    updatedAt: Date.now(),
    models: [{ id: 'opencode/deepseek-v4.1-flash-1017', name: 'DeepSeek V4.1 Flash 1017', route: 'chat', variants: [], input: ['text'] }],
  }));
  configureOpenCodeCatalog(userData, null);

  let turn = 0;
  const seenContinueSessions = [];
  const engine = createAgentEngine(
    { getPath: () => userData },
    { getBaseUrl: () => null },
    () => {},
    () => {},
    {
      runNativeSession: async options => {
        turn++;
        seenContinueSessions.push(options.continueSession?.sessionID ?? null);
        if (turn === 1) {
          options.onCheckpoint?.({
            version: 1, sessionID: 'ses-healthy-1', directory: options.directory,
            modelId: options.modelId, variant: null, status: 'completed',
          });
          return { text: 'Phase 1 done.', usage: { input_tokens: 10, output_tokens: 5 }, parts: [{ type: 'text', text: 'Phase 1 done.' }] };
        }
        if (turn === 2) {
          options.onCheckpoint?.({
            version: 1, sessionID: 'ses-healthy-1', directory: options.directory,
            modelId: options.modelId, variant: null, status: 'failed',
            failure: { kind: 'fatal', statusCode: 400, message: MISSING_ROLE_MESSAGE },
          });
          throw MISSING_ROLE_ERROR;
        }
        options.onCheckpoint?.({
          version: 1, sessionID: 'ses-fresh-3', directory: options.directory,
          modelId: options.modelId, variant: null, status: 'completed',
        });
        return { text: 'Phase 2 done cleanly.', usage: { input_tokens: 12, output_tokens: 6 }, parts: [{ type: 'text', text: 'Phase 2 done cleanly.' }] };
      },
    }
  );

  await engine.run({
    taskId: 't-poison', requestId: 'r-1', modelId: 'opencode/deepseek-v4.1-flash-1017',
    goal: 'Build page', accessMode: 'Full access', messages: [{ role: 'user', content: 'Create the initial index.html heading.' }],
  });
  await assert.rejects(
    engine.run({
      taskId: 't-poison', requestId: 'r-2', modelId: 'opencode/deepseek-v4.1-flash-1017',
      goal: 'Build page', accessMode: 'Full access', messages: [
        { role: 'user', content: 'Create the initial index.html heading.' },
        { role: 'assistant', content: 'Phase 1 done.' },
        { role: 'user', content: 'Now add styles to index.html.' },
      ],
    }),
    /missing role field/
  );
  const third = await engine.run({
    taskId: 't-poison', requestId: 'r-3', modelId: 'opencode/deepseek-v4.1-flash-1017',
    goal: 'Build page', accessMode: 'Full access', messages: [
      { role: 'user', content: 'Create the initial index.html heading.' },
      { role: 'assistant', content: 'Phase 1 done.' },
      { role: 'user', content: 'continue' },
    ],
  });

  assert.equal(third.text, 'Phase 2 done cleanly.');
  assert.deepEqual(seenContinueSessions, [null, 'ses-healthy-1', null]);
});
