const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createAgentEngine } = require('../electron/agent/engine.cjs');
const { MAX_STEPS_PROMPT, normalizeAgentSteps, isFinalStep } = require('../electron/agent/agent-steps.cjs');

function reply(calls, text = '') {
  return {
    text,
    calls,
    route: 'chat',
    raw: {
      content: text,
      ...(calls.length ? { tool_calls: calls.map(item => ({ id: item.id, type: 'function', function: { name: item.name, arguments: JSON.stringify(item.args) } })) } : {}),
    },
  };
}

test('agent steps are optional, positive and absent means no finite cap', () => {
  assert.equal(normalizeAgentSteps(undefined), Infinity);
  assert.equal(normalizeAgentSteps(null), Infinity);
  assert.equal(normalizeAgentSteps(1), 1);
  assert.equal(normalizeAgentSteps(8), 8);
  for (const value of [0, -1, 1.5, '8', NaN]) assert.throws(() => normalizeAgentSteps(value), /positive integer/);
  assert.equal(isFinalStep(Infinity, 300), false);
  assert.equal(isFinalStep(3, 1), false);
  assert.equal(isFinalStep(3, 2), true);
  assert.match(MAX_STEPS_PROMPT, /CRITICAL - MAXIMUM STEPS REACHED/);
  assert.match(MAX_STEPS_PROMPT, /Do NOT make any tool calls/);
});

test('an opened workspace outranks the process cwd for a this-project request', async () => {
  const project = fs.mkdtempSync(path.join(os.homedir(), 'Desktop', 'orvix-workspace-selection-'));
  const root = fs.mkdtempSync(path.join(__dirname, 'agent-workspace-fixture-'));
  let seen;
  let engine;
  try {
    engine = createAgentEngine({ getPath: () => path.join(root, 'data') }, { getKey: () => '' }, () => {}, () => {}, {
      runNativeSession: async options => { seen = options.directory; return { text: 'Workspace task completed.', usage: null }; },
    });
    await engine.workspaces.open('task', project, async () => true);
    const result = await engine.run({
      taskId: 'task', requestId: 'turn', modelId: 'opencode/mimo-v2.6-flash-free',
      accessMode: 'Full access', accessModeVersion: 2,
      messages: [{ role: 'user', content: 'Build a website in this project.' }],
    });
    assert.equal(path.resolve(seen), path.resolve(project));
    assert.equal(result.text, 'Workspace task completed.');
  } finally {
    engine?.shutdown();
    assert.equal(path.dirname(project), path.join(os.homedir(), 'Desktop'));
    assert.equal(path.dirname(root), __dirname);
    fs.rmSync(project, { recursive: true, force: true });
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a configured agent limit removes tools on the final step and returns the model summary', async () => {
  const root = fs.mkdtempSync(path.join(__dirname, 'agent-steps-fixture-'));
  const requests = [];
  let calls = 0;
  let engine;
  try {
    engine = createAgentEngine({ getPath: () => path.join(root, 'data') }, { getKey: () => 'fixture-key' }, () => {}, () => {}, {
      reviewModel: async () => { throw new Error('The step limit must not introduce a review stage.'); },
      requestModel: async options => {
        calls++;
        requests.push({
          tools: options.tools.map(tool => tool.name),
          lastRole: options.history.at(-1)?.role,
          lastContent: options.history.at(-1)?.content,
        });
        if (calls === 1) {
          const checkpoint = engine.journal.read('task');
          assert.equal(checkpoint.agentSteps, 3, 'the allowance is checkpointed for resume');
          assert.equal(checkpoint.stepAllowanceStart, 0);
        }
        if (!options.tools.length) {
          assert.match(options.history.at(-1).content, /CRITICAL - MAXIMUM STEPS REACHED/);
          return reply([], 'Maximum steps for this agent have been reached.\n\nSummary: listed available skills.\nRemaining: none.');
        }
        return reply([{ id: `skills-${calls}`, name: 'list_skills', args: {} }], 'Inspecting available skills.');
      },
    });
    const result = await engine.run({
      taskId: 'task', requestId: 'turn', modelId: 'opencode/big-pickle',
      accessMode: 'Full access', accessModeVersion: 2, steps: 3,
      messages: [{ role: 'user', content: 'Inspect the requested file.' }],
    });
    assert.equal(calls, 3, 'the model gets exactly the configured number of model steps');
    assert.ok(requests[0].tools.length > 0);
    assert.ok(requests[1].tools.length > 0);
    assert.equal(requests[2].tools.length, 0, 'tools are removed on the final step');
    assert.equal(requests[2].lastRole, 'assistant');
    assert.match(requests[2].lastContent, /CRITICAL - MAXIMUM STEPS REACHED/);
    assert.match(result.text, /Maximum steps for this agent have been reached/);
    assert.match(result.text, /listed available skills/);
    assert.doesNotMatch(result.text, /Step budget reached|Finalizing response/);
  } finally {
    engine?.shutdown();
    assert.equal(path.dirname(root), __dirname);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('new user input resets the allowance instead of retaining the previous turn limit', async () => {
  const root = fs.mkdtempSync(path.join(__dirname, 'agent-steps-fixture-'));
  const toolsSeen = [];
  let calls = 0;
  let engine;
  try {
    engine = createAgentEngine({ getPath: () => path.join(root, 'data') }, { getKey: () => 'fixture-key' }, () => {}, () => {}, {
      requestModel: async options => {
        calls++;
        toolsSeen.push(options.tools.length);
        if (!options.tools.length) return reply([], 'Maximum steps for this agent have been reached.');
        if (calls === 2) return reply([{ id: `skills-${calls}`, name: 'list_skills', args: {} }], 'Inspecting.');
        return reply([], 'Second request complete.');
      },
    });
    await engine.run({
      taskId: 'task', requestId: 'turn-1', modelId: 'opencode/big-pickle',
      accessMode: 'Full access', accessModeVersion: 2, steps: 1,
      messages: [{ role: 'user', content: 'First request.' }],
    });
    const second = await engine.run({
      taskId: 'task', requestId: 'turn-2', modelId: 'opencode/big-pickle',
      accessMode: 'Full access', accessModeVersion: 2,
      messages: [{ role: 'user', content: 'Second request.' }],
    });
    assert.equal(toolsSeen[0], 0);
    assert.ok(toolsSeen.slice(1).every(count => count > 0), 'the next user input receives fresh tools');
    assert.equal(second.text, 'Second request complete.');
  } finally {
    engine?.shutdown();
    assert.equal(path.dirname(root), __dirname);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('repeated identical tool calls stop with a summary when no step limit is configured', async () => {
  const root = fs.mkdtempSync(path.join(__dirname, 'agent-steps-fixture-'));
  let calls = 0;
  let engine;
  try {
    engine = createAgentEngine({ getPath: () => path.join(root, 'data') }, { getKey: () => 'fixture-key' }, () => {}, () => {}, {
      requestModel: async options => {
        calls++;
        if (calls <= 6) return reply([{ id: `skills-${calls}`, name: 'list_skills', args: {} }], 'Inspecting.');
        assert.ok(options.tools.length > 0);
        return reply([], 'No further tool calls are needed.');
      },
    });
    const result = await engine.run({
      taskId: 'task', requestId: 'turn', modelId: 'opencode/big-pickle',
      accessMode: 'Full access', accessModeVersion: 2,
      messages: [{ role: 'user', content: 'Inspect available skills repeatedly.' }],
    });
    assert.equal(calls, 4, 'four identical calls are treated as a stalled loop');
    assert.equal(result.stalled, true);
    assert.match(result.text, /Stopped before finishing/);
    assert.match(result.text, /same list_skills action/);
  } finally {
    engine?.shutdown();
    assert.equal(path.dirname(root), __dirname);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a final-step response cannot execute tools even if the provider returns a call', async () => {
  const root = fs.mkdtempSync(path.join(__dirname, 'agent-steps-fixture-'));
  let calls = 0;
  let engine;
  try {
    engine = createAgentEngine({ getPath: () => path.join(root, 'data') }, { getKey: () => 'fixture-key' }, () => {}, () => {}, {
      requestModel: async options => {
        calls++;
        if (!options.tools.length) {
          return reply([{ id: 'late-write', name: 'write', args: { file: path.join(root, 'late.txt'), content: 'must not run' } }],
            'Maximum steps for this agent have been reached. Summary: no further tools were available.');
        }
        return reply([{ id: `skills-${calls}`, name: 'list_skills', args: {} }], 'Inspecting.');
      },
    });
    const result = await engine.run({
      taskId: 'task', requestId: 'turn', modelId: 'opencode/big-pickle',
      accessMode: 'Full access', accessModeVersion: 2, steps: 2,
      messages: [{ role: 'user', content: 'Inspect the requested file.' }],
    });
    assert.equal(calls, 2);
    assert.equal(fs.existsSync(path.join(root, 'late.txt')), false);
    assert.match(result.text, /Summary: no further tools were available/);
  } finally {
    engine?.shutdown();
    assert.equal(path.dirname(root), __dirname);
    fs.rmSync(root, { recursive: true, force: true });
  }
});
