const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { isExecutionRequest } = require('./legacy/decision-planning.cjs');

test('execution requests with "tell me" are not forced into answer-only mode', () => {
  assert.equal(isExecutionRequest("Run Start-Sleep -Seconds 150; Write-Output 'long-command-finished' and tell me when it completes."), true);
  assert.equal(isExecutionRequest('Tell me when npm test finishes.'), true);
  assert.equal(isExecutionRequest('Tell me how to run npm test.'), false);
  assert.equal(isExecutionRequest('Plan how to run npm test.'), false);
  assert.equal(isExecutionRequest('Explain why the build failed.'), false);
  assert.equal(isExecutionRequest('What data do you have about me?'), false);
});

test('a background shell command resumes the same task with its result', async () => {
  const parent = __dirname;
  const root = fs.mkdtempSync(path.join(parent, 'orvix-background-flow-'));
  const inheritedTestContext = process.env.NODE_TEST_CONTEXT;
  delete process.env.NODE_TEST_CONTEXT;
  let calls = 0;
  let completionObserved = false;
  let activeCommandObserved = false;
  let requirementsPlanned = false;
  let acceptancePlanned = false;
  const reply = (callsList, text = '') => ({
    text,
    calls: callsList,
    route: 'chat',
    raw: { content: text, tool_calls: callsList.map(item => ({ id: item.id, type: 'function', function: { name: item.name, arguments: JSON.stringify(item.args) } })) },
  });
  const requestModel = async ({ history }) => {
    calls++;
    if (calls === 1) {
      return reply([{
        id: 'bg-call',
        name: 'shell',
        args: {
          command: 'node -e "setTimeout(() => console.log(\\"bg-finished\\"), 350)"',
          background: true,
        },
      }]);
    }
    if (history.some(message => typeof message.content === 'string' && message.content.includes('[BACKGROUND COMMAND COMPLETED]'))) {
      completionObserved = true;
      return reply([], 'The background command completed: bg-finished.');
    }
    if (calls === 2) {
      activeCommandObserved = engine.getActiveProcesses('bg-task').some(item => item.name === 'shell');
      return reply([], 'I launched the command and will wait for it.');
    }
    return reply([], 'Reported.');
  };
  const reviewModel = async ({ purpose }) => {
    if (purpose === 'execution_requirements') {
      requirementsPlanned = true;
      return { text: '{}', calls: [] };
    }
    if (purpose === 'acceptance_planning' || purpose === 'acceptance_planning_repair') {
      acceptancePlanned = true;
      return { text: '{}', calls: [] };
    }
    return { text: JSON.stringify({ status: 'approved', coveredIds: [], reason: 'Observed command output' }), calls: [] };
  };
  const { createAgentEngine } = require('../electron/agent/engine.cjs');
  const engine = createAgentEngine({ getPath: () => root }, { getKey: () => 'fixture' }, () => {}, () => {}, { requestModel, reviewModel });
  try {
    const result = await engine.run({
      taskId: 'bg-task',
      requestId: 'bg-turn',
      modelId: 'opencode/big-pickle',
      accessMode: 'Full access',
      accessModeVersion: 2,
      messages: [{ role: 'user', content: "Run Start-Sleep -Seconds 1; Write-Output 'bg-finished' and tell me when it completes." }],
    });
    assert.match(result.text, /bg-finished/);
    assert.equal(activeCommandObserved, true, 'the running background command was visible to the engine before completion');
    assert.equal(completionObserved, true, 'the completion result was injected into the same history');
    assert.equal(calls, 3, 'the task continued after the command without a new user turn');
    assert.equal(requirementsPlanned, false, 'a direct host command does not need model-invented requirements');
    assert.equal(acceptancePlanned, false, 'a direct host command does not need model acceptance planning');
    assert.doesNotMatch(result.text, /Unresolved Verification Failures/);
    assert.equal(engine.runState.latest('bg-task', 'bg-turn').status, 'completed');
    assert.deepEqual(engine.getActiveProcesses('bg-task'), []);
  } finally {
    engine.shutdown();
    if (inheritedTestContext !== undefined) process.env.NODE_TEST_CONTEXT = inheritedTestContext;
    fs.rmSync(root, { recursive: true, force: true });
  }
});
