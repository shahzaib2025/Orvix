const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createAgentEngine } = require('../electron/agent/engine.cjs');
const { createTools } = require('../electron/agent/tools.cjs');
const { createWriteLease } = require('../electron/agent/write-lease.cjs');
const { resolveAgent } = require('../electron/agent/subagent-registry.cjs');

function surface() {
  return createTools({
    changes: {}, workspaces: { list: () => [], assert: (_id, file) => file },
    taskId: 'surface', signal: new AbortController().signal,
    approve: async () => true, emit: () => {},
    accessMode: 'Full access',
    capabilities: {},
  });
}

test('subagent registry, tool surface and write lease enforce boundaries', () => {
  const general = resolveAgent('general');
  const explore = resolveAgent('explore');
  assert.equal(general.allowTool('write'), true);
  assert.equal(general.allowTool('shell'), true);
  assert.equal(general.allowTool('subagent'), false);
  assert.equal(general.allowTool('send_email'), false);
  assert.equal(explore.allowTool('write'), false);
  assert.equal(explore.allowTool('read'), true);
  assert.equal(explore.allowTool('browser'), true);

  const definitions = surface().definitions('Full access');
  const names = definitions.map(tool => tool.name);
  assert.ok(names.includes('subagent'));
  assert.ok(names.includes('merge_subagent'));
  assert.equal(general.allowTool('merge_subagent'), false);
  assert.equal(surface().definitions('Controlled').some(tool => tool.name === 'subagent'), false);
  const subagentTool = definitions.find(tool => tool.name === 'subagent');
  assert.equal(subagentTool.parameters.properties.background, undefined, 'background orchestration is parent-owned');
  assert.equal(subagentTool.parameters.properties.max_steps, undefined, 'child steps are not capped');
  assert.equal(general.timeoutMs, undefined, 'general children have no time limit');
  assert.equal(general.maxSteps, undefined, 'general children have no step limit');
  assert.equal(explore.timeoutMs, undefined, 'explore children have no time limit');
  assert.equal(explore.maxSteps, undefined, 'explore children have no step limit');

  const lease = createWriteLease();
  const root = path.resolve(os.tmpdir(), 'orvix-lease-fixture');
  lease.acquire(root, 'sub-child', 'General child');
  assert.throws(() => lease.assertAvailable([root], 'parent:task', 'write'), /leased by General child/);
  assert.doesNotThrow(() => lease.assertAvailable([root], 'sub-child', 'write'));
  assert.equal(lease.release('sub-child'), 1);
  assert.doesNotThrow(() => lease.assertAvailable([root], 'parent:task', 'write'));
});

async function engineFixture(requestModel, events = [], openParentWorkspace = true) {
  const root = fs.mkdtempSync(path.join(__dirname, 'subagent-fixture-'));
  const user = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-subagent-user-'));
  fs.writeFileSync(path.join(root, 'package.json'), '{"name":"subagent-fixture"}');
  const engine = createAgentEngine({ getPath: () => user }, { getKey: () => 'fixture-key' }, event => events.push(event), () => {}, { requestModel });
  if (openParentWorkspace) await engine.workspaces.open('parent-task', root, async () => true);
  return {
    root, user, engine,
    cleanup() {
      engine.shutdown();
      fs.rmSync(root, { recursive: true, force: true });
      fs.rmSync(user, { recursive: true, force: true });
    },
  };
}

test('general subagent writes in its assigned workspace and returns a compact handoff', async () => {
  let parentStep = 0;
  const childSteps = new Map();
  const fixture = await engineFixture(async ({ sessionId }) => {
    if (sessionId === 'parent-task') {
      parentStep++;
      if (parentStep === 1) {
        return {
          text: '', calls: [{ id: 'delegate', name: 'subagent', args: {
            agent: 'general', description: 'Create child file',
            prompt: 'Create child.txt in the workspace with the text hello-child. Do not edit anything else.',
          } }], route: 'chat', raw: {}, usage: { input_tokens: 100 },
        };
      }
      return { text: 'Parent finished after the child.', calls: [], route: 'chat', raw: { content: 'Parent finished after the child.' }, usage: { input_tokens: 200 } };
    }
    const step = (childSteps.get(sessionId) ?? 0) + 1;
    childSteps.set(sessionId, step);
    if (step === 1) {
      return {
        text: '', calls: [{ id: 'child-write', name: 'write', args: { file: path.join(fixture.root, 'child.txt'), content: 'hello-child' } }],
        route: 'chat', raw: {}, usage: { input_tokens: 50 },
      };
    }
    return { text: 'Child wrote the file.', calls: [], route: 'chat', raw: { content: 'Child wrote the file.' }, usage: { input_tokens: 80 } };
  });
  try {
    const result = await fixture.engine.run({
      taskId: 'parent-task', requestId: 'parent-turn', modelId: 'opencode/big-pickle',
      accessMode: 'Full access', accessModeVersion: 2,
      messages: [{ role: 'user', content: 'Create child.txt via a general subagent.' }],
    });
    assert.equal(result.text, 'Parent finished after the child.');
    assert.equal(fs.readFileSync(path.join(fixture.root, 'child.txt'), 'utf8'), 'hello-child');
    const children = fixture.engine.subagents.list('parent-task');
    assert.equal(children.length, 1);
    assert.equal(children[0].agentId, 'general');
    assert.equal(children[0].status, 'completed');
    assert.equal(children[0].background, true, 'the parent starts the child in the background');
    assert.match(children[0].summary, /Child wrote the file/);
    assert.equal(children[0].writeLease, 'none');
    assert.ok(fixture.engine.sessions.read(children[0].id)?.history?.length, 'the child session keeps its full transcript');
    assert.deepEqual(fixture.engine.writeLease.snapshot(), []);
  } finally { fixture.cleanup(); }
});

test('parent works in parallel, then waits for the child before writing its report', async () => {
  let parentStep = 0;
  let childFinishedAt = 0;
  let parentContinuedAt = 0;
  const childSteps = new Map();
  const events = [];
  const fixture = await engineFixture(async ({ sessionId }) => {
    if (sessionId === 'parent-task') {
      parentStep++;
      if (parentStep === 1) {
        return {
          text: 'I will start the child and continue my own work.',
          calls: [{ id: 'delegate', name: 'subagent', args: {
            agent: 'general', description: 'Create delayed child', prompt: 'Create child.txt with hello after a delay.',
          } }], route: 'chat', raw: {}, usage: null,
        };
      }
      if (parentStep === 2) {
        return {
          text: 'I will wait for the child before writing the combined report.',
          calls: [], route: 'chat', raw: { content: 'I will wait for the child before writing the combined report.' }, usage: null,
        };
      }
      parentContinuedAt = Date.now();
      return {
        text: 'Parent report includes the child handoff.',
        calls: [], route: 'chat', raw: { content: 'Parent report includes the child handoff.' }, usage: null,
      };
    }
    const step = (childSteps.get(sessionId) ?? 0) + 1;
    childSteps.set(sessionId, step);
    if (step === 1) {
      await new Promise(resolve => setTimeout(resolve, 600));
      return {
        text: '', calls: [{ id: 'child-write', name: 'write', args: { file: path.join(fixture.root, 'child.txt'), content: 'hello-child' } }],
        route: 'chat', raw: {}, usage: null,
      };
    }
    childFinishedAt = Date.now();
    return { text: 'Delayed child finished.', calls: [], route: 'chat', raw: { content: 'Delayed child finished.' }, usage: null };
  }, events);
  try {
    const result = await fixture.engine.run({
      taskId: 'parent-task', requestId: 'parent-turn', modelId: 'opencode/big-pickle',
      accessMode: 'Full access', accessModeVersion: 2,
      messages: [{ role: 'user', content: 'Create the child file with a general subagent, wait, then report.' }],
    });
    assert.equal(result.text, 'Parent report includes the child handoff.');
    assert.equal(parentStep, 3, 'the final parent report is written after the child handoff is injected');
    assert.ok(childFinishedAt > 0, 'the child finished');
    assert.ok(parentContinuedAt >= childFinishedAt, 'the parent waited for the child before the final report');
    assert.ok(events.some(event => event.type === 'activity' && /Waiting for 1 subagent/.test(event.message)), 'the parent emitted a waiting message');
    assert.equal(fs.readFileSync(path.join(fixture.root, 'child.txt'), 'utf8'), 'hello-child');
    const child = fixture.engine.subagents.list('parent-task')[0];
    assert.equal(child.status, 'completed');
    assert.equal(child.writeLease, 'none');
    assert.deepEqual(fixture.engine.writeLease.snapshot(), []);
  } finally { fixture.cleanup(); }
});

test('custom profiles apply prompt, model, temperature and tool boundaries', async () => {
  let parentStep = 0;
  let childOptions = null;
  const fixture = await engineFixture(async options => {
    if (options.sessionId === 'parent-task') {
      parentStep++;
      if (parentStep === 1) {
        return {
          text: '',
          calls: [{ id: 'delegate', name: 'subagent', args: { agent: 'reviewer', description: 'Review pricing', prompt: 'Review the source and return findings.' } }],
          route: 'chat', raw: {}, usage: null,
        };
      }
      return { text: parentStep === 2 ? 'Waiting for the reviewer.' : 'Combined review.', calls: [], route: 'chat', raw: {}, usage: null };
    }
    childOptions = options;
    return { text: 'Reviewer handoff.', calls: [], route: 'chat', raw: {}, usage: null };
  }, [], false);
  try {
    await fixture.engine.subagentProfiles.save({
      id: 'reviewer',
      label: 'Reviewer',
      description: 'Reviews sources without editing.',
      prompt: 'You are a read-only review specialist. Report evidence and caveats.',
      accessMode: 'Plan',
      tools: ['read', 'grep', 'web_search'],
      modelId: 'opencode/big-pickle',
      thinkingVariant: 'low',
      temperature: 0.1,
      color: '#8f9ad6',
    });
    await fixture.engine.run({
      taskId: 'parent-task', requestId: 'parent-turn', modelId: 'opencode/big-pickle',
      accessMode: 'Full access', accessModeVersion: 2,
      messages: [{ role: 'user', content: 'Use the reviewer profile.' }],
    });
    const custom = resolveAgent('reviewer');
    assert.equal(custom.allowTool('read'), true);
    assert.equal(custom.allowTool('grep'), true);
    assert.equal(custom.allowTool('shell'), false);
    assert.equal(custom.allowTool('edit'), false);
    assert.equal(childOptions?.purpose, 'subagent');
    assert.equal(childOptions?.modelId, 'opencode/big-pickle');
    assert.equal(childOptions?.variant, 'low');
    assert.equal(childOptions?.temperature, 0.1);
    assert.match(JSON.stringify(childOptions?.history ?? []), /read-only review specialist/);
    const child = fixture.engine.subagents.list('parent-task')[0];
    assert.equal(child.agentId, 'reviewer');
    assert.equal(child.agentLabel, 'Reviewer');
    assert.equal(child.agentColor, '#8f9ad6');
    assert.equal(child.modelId, 'opencode/big-pickle');
  } finally { fixture.cleanup(); }
});

test('isolated staging children write separately and merge into the parent workspace', async () => {
  let parentStep = 0;
  let childWorkspace = '';
  const fixture = await engineFixture(async options => {
    if (options.sessionId === 'parent-task') {
      parentStep++;
      if (parentStep === 1) {
        return {
          text: '',
          calls: [{ id: 'delegate', name: 'subagent', args: {
            agent: 'page-builder', description: 'Isolated page', prompt: 'Create the products page in isolation.',
          } }],
          route: 'chat', raw: {}, usage: null,
        };
      }
      if (parentStep === 2) return { text: 'Waiting for the isolated page.', calls: [], route: 'chat', raw: {}, usage: null };
      if (parentStep === 3) {
        const child = fixture.engine.subagents.list('parent-task')[0];
        return {
          text: '', calls: [{ id: 'merge-page', name: 'merge_subagent', args: { session_id: child.id } }],
          route: 'chat', raw: {}, usage: null,
        };
      }
      return { text: 'Combined isolated page.', calls: [], route: 'chat', raw: {}, usage: null };
    }
    childWorkspace = fixture.engine.workspaces.list(options.sessionId)[0] ?? '';
    assert.ok(childWorkspace, 'the child received an isolated workspace');
    fs.writeFileSync(path.join(childWorkspace, 'products.html'), '<h1>Isolated products</h1>');
    return { text: 'ISOLATED-PAGE-HANDOFF', calls: [], route: 'chat', raw: {}, usage: null };
  }, [], true);
  try {
    await fixture.engine.subagentProfiles.save({
      id: 'page-builder', label: 'Page Builder', description: 'Builds one page in an isolated copy.',
      prompt: 'Build only the requested page.', accessMode: 'Full access', isolation: 'staging',
      tools: ['read', 'write', 'edit', 'glob', 'grep'], modelId: 'opencode/big-pickle',
      thinkingVariant: null, temperature: null, color: '#9fc8a8',
    });
    await fixture.engine.run({
      taskId: 'parent-task', requestId: 'parent-turn', modelId: 'opencode/big-pickle',
      accessMode: 'Full access', accessModeVersion: 2,
      messages: [{ role: 'user', content: 'Build the products page in isolation.' }],
    });
    const child = fixture.engine.subagents.list('parent-task')[0];
    assert.equal(child.isolation, 'staging');
    assert.equal(child.mergeStatus, 'merged');
    assert.equal(child.workspace, fixture.root);
    assert.equal(fs.existsSync(path.join(fixture.root, 'products.html')), true, 'the parent merge tool applied the isolated page');
    const merged = fixture.engine.subagents.read(child.id);
    assert.equal(merged.mergeStatus, 'merged');
    assert.equal(fs.readFileSync(path.join(fixture.root, 'products.html'), 'utf8'), '<h1>Isolated products</h1>');
  } finally { fixture.cleanup(); }
});

test('two isolated page children write concurrently and both merge', async () => {
  let parentStep = 0;
  const fixture = await engineFixture(async options => {
    if (options.sessionId === 'parent-task') {
      parentStep++;
      if (parentStep === 1) {
        return {
          text: '', calls: [
            { id: 'page-a', name: 'subagent', args: { agent: 'page-builder', description: 'Page A', prompt: 'Build page A.' } },
            { id: 'page-b', name: 'subagent', args: { agent: 'page-builder', description: 'Page B', prompt: 'Build page B.' } },
          ], route: 'chat', raw: {}, usage: null,
        };
      }
      return { text: parentStep === 2 ? 'Waiting for both pages.' : 'Both pages are ready.', calls: [], route: 'chat', raw: {}, usage: null };
    }
    const workspace = fixture.engine.workspaces.list(options.sessionId)[0] ?? '';
    assert.ok(workspace);
    const page = JSON.stringify(options.history ?? []).includes('page A') ? 'page-a.html' : 'page-b.html';
    fs.writeFileSync(path.join(workspace, page), page);
    return { text: `BUILT-${page}`, calls: [], route: 'chat', raw: {}, usage: null };
  }, [], true);
  try {
    await fixture.engine.subagentProfiles.save({
      id: 'page-builder', label: 'Page Builder', description: 'Builds one page in an isolated copy.',
      prompt: 'Build only the requested page.', accessMode: 'Full access', isolation: 'staging',
      tools: ['read', 'write', 'edit'], modelId: 'opencode/big-pickle',
      thinkingVariant: null, temperature: null, color: '#9fc8a8',
    });
    await fixture.engine.run({
      taskId: 'parent-task', requestId: 'parent-turn', modelId: 'opencode/big-pickle',
      accessMode: 'Full access', accessModeVersion: 2,
      messages: [{ role: 'user', content: 'Build two independent pages in isolation.' }],
    });
    const children = fixture.engine.subagents.list('parent-task');
    assert.equal(children.length, 2);
    assert.deepEqual(children.map(child => child.isolation), ['staging', 'staging']);
    assert.deepEqual(children.map(child => child.mergeStatus), ['pending', 'pending']);
    assert.equal(fs.existsSync(path.join(fixture.root, 'page-a.html')), false);
    assert.equal(fs.existsSync(path.join(fixture.root, 'page-b.html')), false);
    for (const child of children) {
      const result = await fixture.engine.subagents.merge(child.id);
      assert.equal(result.merge.status, 'merged');
    }
    assert.equal(fs.readFileSync(path.join(fixture.root, 'page-a.html'), 'utf8'), 'page-a.html');
    assert.equal(fs.readFileSync(path.join(fixture.root, 'page-b.html'), 'utf8'), 'page-b.html');
  } finally { fixture.cleanup(); }
});

test('isolated staging survives an engine restart and can still merge', async () => {
  let parentStep = 0;
  let childId = '';
  const fixture = await engineFixture(async options => {
    if (options.sessionId === 'parent-task') {
      parentStep++;
      if (parentStep === 1) {
        return {
          text: '', calls: [{ id: 'delegate', name: 'subagent', args: {
            agent: 'page-builder', description: 'Restart page', prompt: 'Create a restart page.',
          } }], route: 'chat', raw: {}, usage: null,
        };
      }
      return { text: parentStep === 2 ? 'Waiting for the restart page.' : 'Restart page handoff.', calls: [], route: 'chat', raw: {}, usage: null };
    }
    childId = options.sessionId;
    const workspace = fixture.engine.workspaces.list(options.sessionId)[0] ?? '';
    fs.writeFileSync(path.join(workspace, 'restart.html'), 'restart-page');
    return { text: 'RESTART-PAGE-HANDOFF', calls: [], route: 'chat', raw: {}, usage: null };
  }, [], true);
  let second = null;
  try {
    await fixture.engine.subagentProfiles.save({
      id: 'page-builder', label: 'Page Builder', description: 'Builds one page in an isolated copy.',
      prompt: 'Build only the requested page.', accessMode: 'Full access', isolation: 'staging',
      tools: ['read', 'write', 'edit'], modelId: 'opencode/big-pickle',
      thinkingVariant: null, temperature: null, color: '#9fc8a8',
    });
    await fixture.engine.run({
      taskId: 'parent-task', requestId: 'parent-turn', modelId: 'opencode/big-pickle',
      accessMode: 'Full access', accessModeVersion: 2,
      messages: [{ role: 'user', content: 'Create a page that must survive a restart.' }],
    });
    assert.ok(childId);
    assert.equal(fs.existsSync(path.join(fixture.root, 'restart.html')), false);
    fixture.engine.shutdown();
    second = createAgentEngine({ getPath: () => fixture.user }, { getKey: () => 'fixture-key' }, () => {}, () => {}, { requestModel: async () => ({ text: 'unused', calls: [], route: 'chat', raw: {}, usage: null }) });
    const result = await second.subagents.merge(childId);
    assert.equal(result.merge.status, 'merged');
    assert.equal(fs.readFileSync(path.join(fixture.root, 'restart.html'), 'utf8'), 'restart-page');
  } finally {
    second?.shutdown();
    fixture.cleanup();
  }
});

test('staging merge refuses to overwrite a source file changed after the child started', async () => {
  let parentStep = 0;
  let stagingRoot = '';
  const fixture = await engineFixture(async options => {
    if (options.sessionId === 'parent-task') {
      parentStep++;
      if (parentStep === 1) {
        return {
          text: '',
          calls: [{ id: 'delegate', name: 'subagent', args: {
            agent: 'page-builder', description: 'Conflict page', prompt: 'Change the page in isolation.',
          } }],
          route: 'chat', raw: {}, usage: null,
        };
      }
      return { text: parentStep === 2 ? 'Waiting for the conflicted page.' : 'Conflict reported.', calls: [], route: 'chat', raw: {}, usage: null };
    }
    stagingRoot = fixture.engine.workspaces.list(options.sessionId)[0] ?? '';
    assert.ok(stagingRoot);
    fs.writeFileSync(path.join(stagingRoot, 'index.html'), 'child-version');
    return { text: 'CONFLICT-CHILD-HANDOFF', calls: [], route: 'chat', raw: {}, usage: null };
  }, [], true);
  try {
    fs.writeFileSync(path.join(fixture.root, 'index.html'), 'base-version');
    await fixture.engine.subagentProfiles.save({
      id: 'page-builder', label: 'Page Builder', description: 'Builds one page in an isolated copy.',
      prompt: 'Build only the requested page.', accessMode: 'Full access', isolation: 'staging',
      tools: ['read', 'write', 'edit'], modelId: 'opencode/big-pickle',
      thinkingVariant: null, temperature: null, color: '#9fc8a8',
    });
    await fixture.engine.run({
      taskId: 'parent-task', requestId: 'parent-turn', modelId: 'opencode/big-pickle',
      accessMode: 'Full access', accessModeVersion: 2,
      messages: [{ role: 'user', content: 'Change the page in isolation.' }],
    });
    fs.writeFileSync(path.join(fixture.root, 'index.html'), 'parent-version');
    const child = fixture.engine.subagents.list('parent-task')[0];
    const result = await fixture.engine.subagents.merge(child.id);
    assert.equal(result.merge.status, 'conflict');
    assert.equal(result.record.mergeStatus, 'conflict');
    assert.equal(fs.readFileSync(path.join(fixture.root, 'index.html'), 'utf8'), 'parent-version');
    assert.ok(fs.existsSync(child.stagingWorkspace), 'conflicted staging is retained for review');
  } finally {
    try { fs.rmSync(stagingRoot, { recursive: true, force: true }); } catch {}
    try { fs.rmSync(path.join(os.homedir(), '.orvix', 'subagent-staging', `${fixture.engine.subagents.list('parent-task')[0]?.id ?? 'none'}.manifest.json`), { force: true }); } catch {}
    fixture.cleanup();
  }
});

test('child runs use the compact child prompt without parent task-planning criteria', async () => {
  let parentStep = 0;
  let childOptions = null;
  const fixture = await engineFixture(async options => {
    if (options.sessionId === 'parent-task') {
      parentStep++;
      if (parentStep === 1) {
        return {
          text: '',
          calls: [{ id: 'delegate', name: 'subagent', args: { agent: 'explore', description: 'Compact child', prompt: 'Return a compact child handoff.' } }],
          route: 'chat', raw: {}, usage: null,
        };
      }
      return { text: parentStep === 2 ? 'Waiting for the child.' : 'Combined report.', calls: [], route: 'chat', raw: {}, usage: null };
    }
    childOptions = options;
    return { text: 'Child handoff.', calls: [], route: 'chat', raw: {}, usage: null };
  }, [], false);
  try {
    await fixture.engine.run({
      taskId: 'parent-task', requestId: 'parent-turn', modelId: 'opencode/big-pickle',
      accessMode: 'Full access', accessModeVersion: 2,
      messages: [{ role: 'user', content: 'Run a compact child.' }],
    });
    assert.equal(childOptions?.purpose, 'subagent');
    const childHistory = JSON.stringify(childOptions?.history ?? []);
    assert.doesNotMatch(childHistory, /Task criteria to refine from observed evidence/);
    assert.match(childHistory, /Return a compact child handoff/);
    const child = fixture.engine.subagents.list('parent-task')[0];
    const savedHistory = fixture.engine.sessions.read(child.id)?.history ?? [];
    assert.doesNotMatch(JSON.stringify(savedHistory), /Task criteria to refine from observed evidence/);
  } finally { fixture.cleanup(); }
});

test('stopping a child saves and returns its partial handoff', async () => {
  let parentStep = 0;
  const childSteps = new Map();
  const fixture = await engineFixture(async options => {
    if (options.sessionId === 'parent-task') {
      parentStep++;
      if (parentStep === 1) {
        return {
          text: '',
          calls: [{ id: 'delegate', name: 'subagent', args: { agent: 'explore', description: 'Partial child', prompt: 'Find something and stop when interrupted.' } }],
          route: 'chat', raw: {}, usage: null,
        };
      }
      return { text: parentStep === 2 ? 'Waiting for the partial child.' : 'Combined report with partial findings.', calls: [], route: 'chat', raw: {}, usage: null };
    }
    const step = (childSteps.get(options.sessionId) ?? 0) + 1;
    childSteps.set(options.sessionId, step);
    if (step === 1) {
      return {
        text: 'PARTIAL-FINDING-FROM-CHILD',
        calls: [{ id: 'roots', name: 'list_roots', args: {} }],
        route: 'chat', raw: { content: 'PARTIAL-FINDING-FROM-CHILD' }, usage: null,
      };
    }
    await new Promise(resolve => setTimeout(resolve, 5000));
    return { text: 'SHOULD-NOT-FINISH', calls: [], route: 'chat', raw: {}, usage: null };
  }, [], false);
  try {
    const runPromise = fixture.engine.run({
      taskId: 'parent-task', requestId: 'parent-turn', modelId: 'opencode/big-pickle',
      accessMode: 'Full access', accessModeVersion: 2,
      messages: [{ role: 'user', content: 'Run a child and stop it early.' }],
    });
    let child = null;
    for (let attempt = 0; attempt < 100 && !child; attempt++) {
      child = fixture.engine.subagents.list('parent-task')[0] ?? null;
      if (!child) await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.ok(child, 'child was created');
    for (let attempt = 0; attempt < 100; attempt++) {
      const history = fixture.engine.sessions.read(child.id)?.history ?? [];
      if (history.some(message => message?.role === 'assistant' && /PARTIAL-FINDING-FROM-CHILD/.test(String(message.content ?? '')))) break;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    const cancelled = fixture.engine.subagents.cancel(child.id);
    const result = await runPromise;
    assert.equal(result.text, 'Combined report with partial findings.');
    assert.equal(cancelled?.status, 'cancelled');
    assert.equal(cancelled?.partial, true);
    assert.match(cancelled?.summary ?? '', /PARTIAL-FINDING-FROM-CHILD/);
    assert.doesNotMatch(cancelled?.summary ?? '', /SHOULD-NOT-FINISH/);
  } finally { fixture.cleanup(); }
});

test('resuming a stopped child keeps its session and produces a final handoff', async () => {
  let parentStep = 0;
  const childSteps = new Map();
  const fixture = await engineFixture(async options => {
    if (options.sessionId === 'parent-task') {
      parentStep++;
      if (parentStep === 1) {
        return {
          text: '',
          calls: [{ id: 'delegate', name: 'subagent', args: { agent: 'explore', description: 'Resume child', prompt: 'Start a child that can be resumed.' } }],
          route: 'chat', raw: {}, usage: null,
        };
      }
      return { text: parentStep === 2 ? 'Waiting.' : 'Parent final after resume.', calls: [], route: 'chat', raw: {}, usage: null };
    }
    const step = (childSteps.get(options.sessionId) ?? 0) + 1;
    childSteps.set(options.sessionId, step);
    if (step === 1) return { text: 'FIRST-CHILD-PART', calls: [], route: 'chat', raw: {}, usage: null };
    return { text: 'RESUMED-CHILD-FINAL', calls: [], route: 'chat', raw: {}, usage: null };
  }, [], false);
  try {
    const first = await fixture.engine.run({
      taskId: 'parent-task', requestId: 'parent-turn', modelId: 'opencode/big-pickle',
      accessMode: 'Full access', accessModeVersion: 2,
      messages: [{ role: 'user', content: 'Run a resumable child.' }],
    });
    assert.equal(first.text, 'Parent final after resume.');
    const child = fixture.engine.subagents.list('parent-task')[0];
    await fixture.engine.subagents.cancel(child.id);
    const resumed = await fixture.engine.subagents.resume(child.id, 'Continue and finish.');
    assert.equal(resumed?.status, 'running');
    await fixture.engine.subagents.wait(child.id);
    const final = fixture.engine.subagents.read(child.id);
    assert.equal(final?.status, 'completed');
    assert.match(final?.summary ?? '', /RESUMED-CHILD-FINAL/);
    const session = fixture.engine.sessions.read(child.id);
    assert.match(JSON.stringify(session?.history ?? []), /Continue and finish/);
  } finally { fixture.cleanup(); }
});

test('child activity and stream text are persisted for replay', async () => {
  let parentStep = 0;
  const fixture = await engineFixture(async options => {
    if (options.sessionId === 'parent-task') {
      parentStep++;
      if (parentStep === 1) {
        return {
          text: '',
          calls: [{ id: 'delegate', name: 'subagent', args: { agent: 'explore', description: 'Trace child', prompt: 'Return a traced handoff.' } }],
          route: 'chat', raw: {}, usage: null,
        };
      }
      return { text: parentStep === 2 ? 'Waiting.' : 'Combined trace report.', calls: [], route: 'chat', raw: {}, usage: null };
    }
    return { text: 'TRACE-HANDOFF-TEXT', calls: [], route: 'chat', raw: {}, usage: null };
  }, [], false);
  try {
    await fixture.engine.run({
      taskId: 'parent-task', requestId: 'parent-turn', modelId: 'opencode/big-pickle',
      accessMode: 'Full access', accessModeVersion: 2,
      messages: [{ role: 'user', content: 'Run a trace child.' }],
    });
    const child = fixture.engine.subagents.list('parent-task')[0];
    const trace = fixture.engine.subagentTrace.read(child.id);
    assert.ok(trace.activity.some(item => typeof item === 'string' && /Working with/.test(item)), 'activity trace is persisted');
    assert.match(trace.streamText, /TRACE-HANDOFF-TEXT/, 'stream text is persisted');
  } finally { fixture.cleanup(); }
});

test('concurrent children keep their own model responses', async () => {
  const parentSteps = new Map();
  const fixture = await engineFixture(async ({ sessionId, history }) => {
    if (sessionId === 'parent-task') {
      const step = (parentSteps.get(sessionId) ?? 0) + 1;
      parentSteps.set(sessionId, step);
      if (step === 1) {
        return {
          text: '',
          calls: [
            { id: 'delegate-a', name: 'subagent', args: { agent: 'explore', description: 'Child A', prompt: 'Return the Child A handoff.' } },
            { id: 'delegate-b', name: 'subagent', args: { agent: 'explore', description: 'Child B', prompt: 'Return the Child B handoff.' } },
          ],
          route: 'chat', raw: {}, usage: null,
        };
      }
      if (step === 2) {
        return { text: 'Parent is waiting for both children.', calls: [], route: 'chat', raw: {}, usage: null };
      }
      return { text: 'Combined parent report from both children.', calls: [], route: 'chat', raw: { content: 'Combined parent report from both children.' }, usage: null };
    }
    const isChildA = JSON.stringify(history ?? []).includes('Child A');
    await new Promise(resolve => setTimeout(resolve, isChildA ? 120 : 320));
    return { text: isChildA ? 'CHILD-A-ONLY' : 'CHILD-B-ONLY', calls: [], route: 'chat', raw: {}, usage: null };
  });
  try {
    const result = await fixture.engine.run({
      taskId: 'parent-task', requestId: 'parent-turn', modelId: 'opencode/big-pickle',
      accessMode: 'Full access', accessModeVersion: 2,
      messages: [{ role: 'user', content: 'Run two isolated research children and combine their reports.' }],
    });
    assert.equal(result.text, 'Combined parent report from both children.');
    const children = fixture.engine.subagents.list('parent-task');
    assert.equal(children.length, 2);
    for (const child of children) {
      const history = fixture.engine.sessions.read(child.id).history;
      const lastAssistant = [...history].reverse().find(message => message.role === 'assistant' && typeof message.content === 'string' && message.content.trim());
      const expected = child.title === 'Child A' ? 'CHILD-A-ONLY' : 'CHILD-B-ONLY';
      assert.match(lastAssistant?.content ?? '', new RegExp(expected), `${child.title} received its own response`);
      assert.match(child.summary, new RegExp(expected), `${child.title} stored its own summary`);
    }
  } finally { fixture.cleanup(); }
});

test('a child can run without a parent workspace for independent research', async () => {
  let parentStep = 0;
  const fixture = await engineFixture(async ({ sessionId }) => {
    if (sessionId === 'parent-task') {
      parentStep++;
      if (parentStep === 1) {
        return {
          text: '',
          calls: [{ id: 'delegate', name: 'subagent', args: {
            agent: 'explore', description: 'Research without workspace', prompt: 'Research the topic and return a compact handoff.',
          } }], route: 'chat', raw: {}, usage: null,
        };
      }
      if (parentStep === 2) {
        return { text: 'Waiting for the child handoff.', calls: [], route: 'chat', raw: {}, usage: null };
      }
      return { text: 'Parent combined the workspace-free research.', calls: [], route: 'chat', raw: { content: 'Parent combined the workspace-free research.' }, usage: null };
    }
    return { text: 'Workspace-free research handoff.', calls: [], route: 'chat', raw: { content: 'Workspace-free research handoff.' }, usage: null };
  }, [], false);
  try {
    const result = await fixture.engine.run({
      taskId: 'parent-task', requestId: 'parent-turn', modelId: 'opencode/big-pickle',
      accessMode: 'Full access', accessModeVersion: 2,
      messages: [{ role: 'user', content: 'Research this topic with an explore subagent without a workspace.' }],
    });
    assert.equal(result.text, 'Parent combined the workspace-free research.');
    const child = fixture.engine.subagents.list('parent-task')[0];
    assert.equal(child.status, 'completed');
    assert.equal(child.workspace, '');
    assert.equal(child.writeLease, 'none');
    assert.match(child.summary, /Workspace-free research handoff/);
    assert.deepEqual(fixture.engine.writeLease.snapshot(), []);
  } finally { fixture.cleanup(); }
});

test('startup marks interrupted running children as resumable', () => {
  const user = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-subagent-orphan-'));
  const id = `sub-${crypto.randomUUID()}`;
  const directory = path.join(user, 'agent-subagents');
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, `${id}.json`), JSON.stringify({
    version: 1, id, parentTaskId: 'parent-task', parentRequestId: 'parent-turn',
    agentId: 'explore', agentLabel: 'Explore', title: 'Interrupted child', description: 'Interrupted child',
    status: 'running', accessMode: 'Plan', modelId: 'opencode/big-pickle', thinkingVariant: null,
    temperature: null, workspace: '', writeLease: 'none', startedAt: Date.now() - 10_000,
    completedAt: null, summary: '', partial: false, error: null, usage: null, changes: [],
    sessionId: id, requestId: 'turn-interrupted', background: true,
  }));
  const engine = createAgentEngine({ getPath: () => user }, { getKey: () => 'fixture-key' }, () => {});
  try {
    const recovered = engine.subagents.read(id);
    assert.equal(recovered?.status, 'failed');
    assert.match(recovered?.error ?? '', /closed while this child was running/);
    assert.equal(recovered?.writeLease, 'none');
  } finally {
    engine.shutdown();
    fs.rmSync(user, { recursive: true, force: true });
  }
});

test('explore cannot use the write tool and returns without changing the workspace', async () => {
  let parentStep = 0;
  const childSteps = new Map();
  const fixture = await engineFixture(async ({ sessionId }) => {
    if (sessionId === 'parent-task') {
      parentStep++;
      if (parentStep === 1) {
        return {
          text: '', calls: [{ id: 'delegate', name: 'subagent', args: {
            agent: 'explore', description: 'Inspect only', prompt: 'Inspect the workspace but do not edit.',
          } }], route: 'chat', raw: {}, usage: null,
        };
      }
      return { text: 'Parent reviewed the explorer result.', calls: [], route: 'chat', raw: { content: 'Parent reviewed the explorer result.' }, usage: null };
    }
    const step = (childSteps.get(sessionId) ?? 0) + 1;
    childSteps.set(sessionId, step);
    if (step === 1) {
      return {
        text: '', calls: [{ id: 'child-write', name: 'write', args: { file: path.join(fixture.root, 'explore.txt'), content: 'no' } }],
        route: 'chat', raw: {}, usage: null,
      };
    }
    return { text: 'Explorer finished without writing.', calls: [], route: 'chat', raw: { content: 'Explorer finished without writing.' }, usage: null };
  });
  try {
    const result = await fixture.engine.run({
      taskId: 'parent-task', requestId: 'parent-turn', modelId: 'opencode/big-pickle',
      accessMode: 'Full access', accessModeVersion: 2,
      messages: [{ role: 'user', content: 'Use explore only.' }],
    });
    assert.equal(result.text, 'Parent reviewed the explorer result.');
    assert.equal(fs.existsSync(path.join(fixture.root, 'explore.txt')), false);
    const child = fixture.engine.subagents.list('parent-task')[0];
    assert.equal(child.agentId, 'explore');
    assert.equal(child.accessMode, 'Plan');
    assert.equal(child.writeLease, 'none');
    assert.equal(child.status, 'completed');
  } finally { fixture.cleanup(); }
});
