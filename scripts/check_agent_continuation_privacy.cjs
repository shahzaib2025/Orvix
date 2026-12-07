const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createTools, redactSecrets } = require('../electron/agent/tools.cjs');
const { createAgentEngine } = require('../electron/agent/engine.cjs');

test('credential literals are redacted from read and evidence text', () => {
  const source = [
    "define('DB_PASS', 'Mahdis@16097#');",
    "define('ADMIN_SETUP_KEY', 'Orvix');",
    "DB_PASSWORD=super-secret",
    '{"api_key":"sk-live-secret-value"}',
  ].join('\n');
  const redacted = redactSecrets(source);
  assert.doesNotMatch(redacted, /Mahdis@16097#/);
  assert.doesNotMatch(redacted, /super-secret/);
  assert.doesNotMatch(redacted, /sk-live-secret-value/);
  assert.match(redacted, /\[redacted\]/);
});

test('cross-session tools refuse an ambiguous bare continuation', async () => {
  const tools = createTools(
    { register: async () => ({}), scan: async () => ({}), list: () => [], markFile() {}, markBatch() {} },
    { assert: (_taskId, file) => file, list: () => [] },
    null,
    'task',
    new AbortController().signal,
    null,
    null,
    () => {},
    null,
    null,
    null,
    null,
    null,
    'Full access',
    { assertCrossSessionAllowed: () => { throw new Error('A bare "continue" has no current task context. Do not search other sessions; ask the user which task to continue.'); } },
  );
  await assert.rejects(tools.call('list_sessions', {}), /bare "continue"/);
  await assert.rejects(tools.call('query_session', { target: 'old task' }), /bare "continue"/);
});

test('a new bare continuation gets a guard instead of silently scanning history', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-continuation-guard-'));
  let engine;
  try {
    engine = createAgentEngine({ getPath: () => root }, { getKey: () => 'fixture' }, () => {}, () => {}, {
      reviewModel: async ({ purpose, history }) => {
        const value = purpose === 'acceptance_planning'
          ? { status: 'approved', missingRequirements: [], criteria: [{ id: 'c', requirementId: 'r-goal', description: 'The task continues', observable: 'Observed task outcome', negativeCase: 'No task context', method: 'observation' }], reason: 'Context is required.' }
          : { status: 'reviewed', coveredIds: [], unsupportedClaims: [], replyEvidence: [], reason: 'No task context was supplied.' };
        return { text: JSON.stringify(value), calls: [] };
      },
      requestModel: async ({ history }) => {
        const prompt = history.map(item => String(item.content ?? '')).join('\n');
        assert.match(prompt, /Continuation guard/);
        return { text: 'Which task should I continue?', calls: [], route: 'chat', raw: { content: 'Which task should I continue?' } };
      },
    });
    const result = await engine.run({ taskId: 'task', requestId: 'turn', modelId: 'opencode/big-pickle', accessMode: 'Full access', accessModeVersion: 2, messages: [{ role: 'user', content: 'continue' }] });
    assert.match(result.text, /Which task should I continue/i);
  } finally {
    engine?.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
