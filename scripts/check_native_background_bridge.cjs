const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { runOpenCodeSession } = require('../electron/agent/opencode-model.cjs');
const { configureOpenCodeCatalog } = require('../electron/agent/opencode-catalog.cjs');
const { configureOpenCodeModel } = require('../electron/agent/opencode-model.cjs');

test('native OpenCode background shell completion is consumed inside the same run', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-native-background-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, 'opencode-free-catalog.json'), JSON.stringify({
    updatedAt: Date.now(),
    models: [{ id: 'opencode/fixture-free', name: 'Fixture', route: 'chat', variants: [], input: ['text'] }],
  }));
  let stream;
  let jobPolls = 0;
  let messagePolls = 0;
  const send = event => stream.enqueue(Buffer.from('data: ' + JSON.stringify(event) + '\n\n'));
  const runtime = {
    status: () => ({}),
    async exclusive(signal, callback) {
      return callback({
        workdir: root,
        supportsAsyncPrompts: true,
        async api(endpoint) {
          if (endpoint === '/session') return { id: 'native-bg' };
          if (endpoint.endsWith('/prompt_async')) {
            send({ type: 'session.status', properties: { sessionID: 'native-bg', status: { type: 'busy' } } });
            send({ type: 'message.updated', properties: { info: { id: 'initial', role: 'assistant', sessionID: 'native-bg', time: { created: 1 } } } });
            setTimeout(() => send({ type: 'session.idle', properties: { sessionID: 'native-bg' } }), 10);
            return null;
          }
          if (endpoint.startsWith('/api/experimental/job')) {
            jobPolls += 1;
            return { data: jobPolls === 1 ? [{ id: 'job-1' }] : [] };
          }
          if (endpoint === '/session/status') return { 'native-bg': { type: 'idle' } };
          if (endpoint.includes('/session/native-bg/message')) {
            messagePolls += 1;
            if (messagePolls === 1) {
              return [{ info: { id: 'initial', role: 'assistant', time: { completed: 1 } }, parts: [{ type: 'text', text: 'I launched the command.' }] }];
            }
            return [{ info: { id: 'final', role: 'assistant', time: { completed: 2 } }, parts: [{ type: 'text', text: 'The background command completed: native-done.' }] }];
          }
          return undefined;
        },
        async events() {
          return { body: new ReadableStream({ start(controller) { stream = controller; } }) };
        },
      });
    },
  };
  configureOpenCodeCatalog(root, runtime);
  configureOpenCodeModel(runtime);
  const result = await runOpenCodeSession({ taskId: 'native-task', modelId: 'opencode/fixture-free', parts: [{ type: 'text', text: 'run a background command' }] });
  assert.match(result.text, /native-done/);
  assert.equal(jobPolls, 2);
  assert.equal(messagePolls, 2);
});
