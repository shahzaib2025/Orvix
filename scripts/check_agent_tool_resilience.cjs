const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createTools } = require('../electron/agent/tools.cjs');
const { createChangeStore } = require('../electron/agent/change-store.cjs');
const { createExecutionMapStore } = require('../electron/agent/execution-map.cjs');
const { createBackgroundCommands } = require('../electron/agent/background-commands.cjs');
const { cleanProgress, stripControlTokens } = require('../electron/agent/provider-progress.cjs');

function makeHarness(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-tool-resilience-'));
  const userData = path.join(root, 'userData');
  const workspace = path.join(root, 'workspace');
  fs.mkdirSync(userData, { recursive: true });
  fs.mkdirSync(workspace, { recursive: true });
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const app = { getPath: () => userData };
  const changes = createChangeStore(app);
  const execution = createExecutionMapStore(app, { record: () => ({ id: 'ev-1' }) });
  const backgroundCommands = createBackgroundCommands();
  const workspaces = {
    list: () => [workspace],
    assert: (_id, target) => (target ? path.resolve(workspace, target) : workspace),
  };
  const rememberedReadFiles = new Map();
  const executionState = execution.ensure('task-1', 'req-1', 'Fix UI', 'Full access');

  const makeTools = () => createTools(
    changes,
    workspaces,
    { status: () => ({ available: false }) },
    'task-1',
    new AbortController().signal,
    async () => true,
    async () => true,
    async () => {},
    null,
    undefined,
    undefined,
    undefined,
    undefined,
    'Full access',
    {
      requestId: 'req-1',
      backgroundCommands,
      rememberedReadFiles,
      validateLinks: (ids, actionId) => execution.validateLinks(executionState, ids, actionId),
    },
  );

  return { workspace, execution, makeTools };
}

test('unregistered action_id/requirement_ids are dropped on write/edit while still enforced on verify', async t => {
  const { workspace, makeTools } = makeHarness(t);
  const tools = makeTools();
  const cssFile = path.join(workspace, 'style.css');

  const writeRes = await tools.call('write', {
    file: cssFile,
    content: '.card {\n  display: flex;\n  flex-direction: column;\n  gap: 3px;\n}\n',
    action_id: 'invented-action-id',
    requirement_ids: ['invented-req'],
  });
  assert.match(writeRes, /Created/);
  assert.match(fs.readFileSync(cssFile, 'utf8'), /display: flex/);

  const editRes = await tools.call('edit', {
    file: cssFile,
    old_text: '.card {\n  display: flex;\n  flex-direction: column;\n  gap: 3px;\n}',
    new_text: '.card {\n  display: grid;\n  gap: 4px;\n}',
    action_id: 'another-fake-action',
  });
  assert.match(editRes, /Edited/);
  assert.match(fs.readFileSync(cssFile, 'utf8'), /display: grid/);

  await assert.rejects(
    tools.call('verify', {
      directory: workspace,
      command: 'node -e "console.log(1)"',
      phase: 'focused',
      expected_exit: 'zero',
      label: 'Test check',
      action_id: 'invented-verify-action',
    }),
    /Unknown action ID/i,
  );
});

test('multi-turn rememberedReadFiles persists across turns unless file changes externally', async t => {
  const { workspace, makeTools } = makeHarness(t);
  const appFile = path.join(workspace, 'app.js');
  fs.writeFileSync(appFile, 'const a = 1;\nconst b = 2;\nconst c = 3;\nconst d = 4;\n');

  const turn1Tools = makeTools();
  await turn1Tools.call('read', { file: appFile });

  const turn2Tools = makeTools();
  const edited = await turn2Tools.call('edit', {
    file: appFile,
    old_text: 'const a = 1;\nconst b = 2;\nconst c = 3;\nconst d = 4;',
    new_text: 'const a = 10;\nconst b = 2;\nconst c = 3;\nconst d = 4;',
  });
  assert.match(edited, /Edited/);

  // Simulate external disk modification with bumped mtime
  fs.writeFileSync(appFile, 'const external = true;\n' + 'const line = 1;\n'.repeat(10));
  const bump = new Date(Date.now() + 5000);
  fs.utimesSync(appFile, bump, bump);

  const turn3Tools = makeTools();
  await assert.rejects(
    turn3Tools.call('edit', {
      file: appFile,
      old_text: 'nonexistent block to force read check',
      new_text: 'updated',
    }),
    /Read-before-edit requirement/i,
  );
});

test('edit matches collapsed-whitespace multi-line CSS blocks cleanly and preserves indentation', async t => {
  const { workspace, makeTools } = makeHarness(t);
  const cssFile = path.join(workspace, 'agent.css');
  fs.writeFileSync(cssFile, [
    '.wrapper {',
    '  .agent-history-details {',
    '    display: flex;',
    '    flex-direction: column;',
    '    gap: 3px;',
    '    opacity: 0;',
    '  }',
    '}',
  ].join('\n'));

  const tools = makeTools();
  await tools.call('read', { file: cssFile });
  const res = await tools.call('edit', {
    file: cssFile,
    old_text: '  .agent-history-details { display: flex; flex-direction: column; gap: 3px; opacity: 0; }',
    new_text: '.agent-history-details {\n  position: fixed;\n  z-index: 60;\n}',
  });
  assert.match(res, /Edited/);
  const updated = fs.readFileSync(cssFile, 'utf8');
  assert.match(updated, /position: fixed/);
  assert.doesNotMatch(updated, /flex-direction: column/);
});

test('finite build/check shell commands run synchronously even when background:true is passed', async t => {
  const { workspace, makeTools } = makeHarness(t);
  fs.writeFileSync(path.join(workspace, 'sample.js'), 'const x = 1;\n');
  const tools = makeTools();
  const out = await tools.call('shell', {
    directory: workspace,
    command: 'node --check sample.js',
    background: true,
  });
  assert.match(out, /^Exit 0/m);
  assert.doesNotMatch(out, /Background command started/i);
});

test('stripControlTokens removes leaked Harmony tokens without eating normal prose or tags', () => {
  const leaked = 'No reasoning available.<|constrain|><|constrain|>assistant to=grep<|channel|>analysis <|constrain|>xml<|message|>Use <div class="popup">';
  const cleaned = stripControlTokens(leaked);
  assert.doesNotMatch(cleaned, /<\|constrain\|>|<\|channel\|>|<\|message\|>/);
  assert.match(cleaned, /Use <div class="popup">/);
  assert.equal(cleanProgress('<|constrain|>assistant to=edit<|channel|>analysis Actual answer'), 'Actual answer');
});
