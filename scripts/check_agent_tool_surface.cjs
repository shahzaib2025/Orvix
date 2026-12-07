const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createTools } = require('../electron/agent/tools.cjs');
const { resolveToolName, healToolArguments } = require('../electron/agent/self-healing-tools.cjs');

function surface(accessMode = 'Full access', preview = async () => ({})) {
  return createTools({
    changes: {}, workspaces: { list: () => [], assert: (_id, file) => file },
    sandbox: {}, taskId: 'task', signal: new AbortController().signal,
    approve: async () => true, approveWorkspace: async () => true, emit: () => {},
    semantic: {}, approveRename: async () => true, updateContract: () => ({}),
    preview, previewServer: {}, accessMode,
    capabilities: {
      designProfile: 'normal', readMap: () => ({}), updateMap: () => ({}),
      browser: async input => ({ status: 'ok', action: input.action, taskId: input.taskId, tabId: input.tabId ?? input.tab_id }),
      browserApprove: async () => true,
      browserReadOnly: () => accessMode === 'Plan',
      desktop: {
        observe: async input => ({ status: 'ok', action: 'observe', requestId: input.requestId, scope: input.scope ?? null, controls: [] }),
        act: async input => ({ status: 'ok', action: input.action, requestId: input.requestId, args: input.args ?? null, verified: true }),
      },
      desktopApprove: async () => true,
      recordDesktopEvidence: async () => ({ id: 'desktop-evidence' }),
    },
  });
}

test('canonical coding names resolve from the established Orvix aliases', () => {
  const expected = {
    read_file: 'read', read_file_range: 'read', set_design_brief: 'design_brief', read_agent_skill: 'read_skill', list_agent_skills: 'list_skills', preview_website: 'preview', start_preview_server: 'preview_server', verify_work: 'verify', verify_native_workflow: 'verify_native', update_task_contract: 'task_contract', test_workflow: 'test_page', get_relevant_context: 'get_context', find_visual_assets: 'find_images', read_visual_asset: 'read_image',
    write_file: 'write', apply_edit: 'edit', edit_file: 'edit',
    search_files: 'glob', search_content: 'grep', run_command: 'shell',
    bash: 'shell', mkdir: 'create_folder', rm: 'delete_file',
  };
  for (const [alias, canonical] of Object.entries(expected)) {
    assert.equal(resolveToolName(alias), canonical, alias);
  }
  assert.equal(resolveToolName('read_file_ranges'), 'read_file_ranges');
});

test('removed request-understanding and clarification tools are not exposed', () => {
  const names = new Set(surface().definitions('Full access').map(tool => tool.name));
  for (const name of ['request_understanding', 'clarify_request', 'review_acceptance_plan']) assert.equal(names.has(name), false, name);
  assert.equal(resolveToolName('read_request_understanding'), 'read_request_understanding');
});

test('the normal loop has no acceptance preflight', () => {
  const source = fs.readFileSync(path.resolve(__dirname, '../electron/agent/engine.cjs'), 'utf8');
  assert.doesNotMatch(source, /const needsAcceptance =/);
  assert.doesNotMatch(source, /await ensureAcceptance\(\)/);
});

test('the model sees one canonical core coding surface and no legacy duplicates', () => {
  const names = new Set(surface().definitions('Full access').map(tool => tool.name));
  for (const name of ['read', 'glob', 'grep', 'edit', 'write', 'shell']) {
    assert.equal(names.has(name), true, name);
  }
  for (const legacy of ['read_file', 'read_file_range', 'read_file_ranges', 'write_file', 'apply_edit', 'edit_file', 'search_files', 'search_content', 'run_command']) {
    assert.equal(names.has(legacy), false, legacy);
  }
});

test('browser tool uses explicit tabs and blocks mutation in Plan', async () => {
  const tools = surface('Full access');
  assert.equal(tools.definitions('Full access').some(tool => tool.name === 'browser'), true);
  const result = JSON.parse(await tools.call('browser', { action: 'tabs.list' }));
  assert.equal(result.status, 'ok');
  assert.equal(result.action, 'tabs.list');
  const snake = JSON.parse(await tools.call('browser', { action: 'snapshot', tab_id: 'tab_snake' }));
  assert.equal(snake.tabId, 'tab_snake');
  const camel = JSON.parse(await tools.call('browser', { action: 'snapshot', tabId: 'tab_camel' }));
  assert.equal(camel.tabId, 'tab_camel');
  const plan = surface('Plan');
  await assert.rejects(
    plan.call('browser', { action: 'click', tab_id: 'tab_test', ref: '@e1' }),
    /observation and navigation only/i,
  );
  await assert.rejects(
    tools.call('test_page', { directory: 'C:\\tmp', url: 'https://example.com', steps: [{ action: 'click', selector: '#x' }] }),
    /browser tool for external/i,
  );
});

test('desktop tools use observed refs and block mutation in Plan', async () => {
  const tools = surface('Full access');
  const names = new Set(tools.definitions('Full access').map(tool => tool.name));
  assert.equal(names.has('desktop_observe'), true);
  assert.equal(names.has('desktop_act'), true);
  const observed = JSON.parse(await tools.call('desktop_observe', { scope: 'windows' }));
  assert.equal(observed.status, 'ok');
  assert.equal(observed.action, 'observe');
  const acted = JSON.parse(await tools.call('desktop_act', {
    action: 'invoke',
    target: 'Calculator',
    ref: 'session:control:1:42',
  }));
  assert.equal(acted.status, 'ok');
  assert.equal(acted.args.ref, 'session:control:1:42');
  const plan = surface('Plan');
  assert.equal(plan.definitions('Plan').some(tool => tool.name === 'desktop_observe'), true);
  assert.equal(plan.definitions('Plan').some(tool => tool.name === 'desktop_act'), false);
  await assert.rejects(plan.call('desktop_act', { action: 'invoke', ref: 'session:control:1:42' }), /Plan mode/i);
});

test('visual preview defaults to one desktop viewport without an audit', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-preview-defaults-'));
  fs.writeFileSync(path.join(directory, 'index.html'), '<main>fixture</main>');
  let seen = null;
  try {
    const tools = surface('Full access', async input => { seen = input; return { status: 'ok', views: [] }; });
    await tools.call('preview', { directory, url: 'http://localhost:3000', screenshots: true });
    assert.deepEqual(seen.viewports, [{ width: 1440, height: 900 }]);
    assert.equal(seen.audit, false);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('domain tools remain visible while map-management tools stay hidden but compatible', async () => {
  const tools = surface();
  const names = new Set(tools.definitions('Full access', new Set(['visual_design', 'communications', 'task_planning'])).map(tool => tool.name));
  for (const name of ['browser', 'design_brief', 'test_page', 'send_email', 'whatsapp_send_message', 'read_skill', 'task_contract', 'list_evidence']) {
    assert.equal(names.has(name), true, name);
  }
  for (const hidden of ['read_execution_map', 'update_execution_map']) {
    assert.equal(names.has(hidden), false, hidden);
    assert.doesNotThrow(() => tools.validate(hidden, {}), `${hidden} remains callable internally`);
  }
  for (const hidden of ['preview', 'preview_server']) {
    assert.equal(names.has(hidden), false, hidden);
    assert.equal(resolveToolName(hidden), hidden);
  }
  assert.deepEqual(JSON.parse(await tools.call('read_execution_map', {})), {});
  assert.deepEqual(JSON.parse(await tools.call('update_execution_map', {})), {});
});

test('browser opens a local project through the internal preview server', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-browser-local-'));
  fs.writeFileSync(path.join(directory, 'index.html'), '<main>Local site</main>');
  const started = [];
  let browserInput = null;
  try {
    const tools = createTools({
      changes: {}, workspaces: { list: () => [], assert: (_id, file) => file },
      taskId: 'task', signal: new AbortController().signal,
      approve: async () => true, emit: () => {},
      previewServer: { approvedServers: new Set(), start: async (command, root) => { started.push({ command, root }); return { running: true, url: 'http://127.0.0.1:4567/', command, directory: root }; } },
      accessMode: 'Full access',
      capabilities: {
        browser: async input => { browserInput = input; return { status: 'ok', action: input.action, url: input.url, tabs: [], focusedTabId: 'tab' }; },
        browserApprove: async () => true,
        browserReadOnly: () => false,
      },
    });
    const result = JSON.parse(await tools.call('browser', { action: 'tabs.open', directory, command: 'static' }));
    assert.equal(started.length, 1);
    assert.equal(started[0].command, 'static');
    assert.equal(result.localPreview.url, 'http://127.0.0.1:4567/');
    assert.equal(browserInput.url, 'http://127.0.0.1:4567/');
    assert.equal(tools.definitions('Full access').some(tool => tool.name === 'preview'), false);
    assert.equal(tools.definitions('Full access').some(tool => tool.name === 'preview_server'), false);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('OpenCode-style common input aliases are normalized without changing tool names', () => {
  const tools = surface();
  const definitions = new Map(tools.definitions('Full access').map(tool => [tool.name, tool]));
  const search = healToolArguments({ pattern: 'needle', path: 'src' }, definitions.get('grep').parameters);
  assert.equal(search.query, 'needle');
  assert.equal(search.directory, 'src');
  const shell = healToolArguments({ command: 'node --version', workdir: 'C:/project' }, definitions.get('shell').parameters);
  assert.equal(shell.command, 'node --version');
  assert.equal(shell.directory, 'C:/project');
  const read = healToolArguments({ path: 'src/index.js', start_line: 2, end_line: 4 }, definitions.get('read').parameters);
  assert.equal(read.file, 'src/index.js');
  assert.equal(read.start_line, 2);
  assert.equal(read.end_line, 4);
});

test('verify allows chained project check commands in a single invocation', async () => {
  let ranCommand = null;
  const tools = createTools({
    changes: {}, workspaces: { list: () => [], assert: (_id, file) => file },
    sandbox: { run: async ({ command }) => { ranCommand = command; return 'Exit 0\nok'; } },
    taskId: 'task', signal: new AbortController().signal,
    approve: async () => 'sandbox', approveWorkspace: async () => true, emit: () => {},
    semantic: {}, approveRename: async () => true, updateContract: () => ({}),
    preview: async () => ({}), previewServer: {}, accessMode: 'Controlled',
    capabilities: { designProfile: 'normal', readMap: () => ({}), updateMap: () => ({}) },
  });
  const result = JSON.parse(await tools.call('verify_work', {
    command: 'npm run build && npm test',
    label: 'Build and test',
    phase: 'build',
    expected_exit: 'zero',
  }));
  assert.equal(ranCommand, 'npm run build && npm test');
  assert.equal(result.status, 'passed');
  assert.equal(result.exitCode, 0);
});

test('the normal loop does not inject synthetic step status', () => {
  const source = fs.readFileSync(path.join(__dirname, '../electron/agent/engine.cjs'), 'utf8');
  assert.match(source, /OpenCode loop parity/);
  assert.doesNotMatch(source, /Step ' \+ \(step \+ 1\) \+ ' task status/);
  assert.doesNotMatch(source, /no manual map management/);
});
