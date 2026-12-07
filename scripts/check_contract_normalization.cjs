const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { createTools, normalizeToolInput } = require('../electron/agent/tools.cjs');
const { createWorkspaceManager } = require('../electron/agent/workspace-manager.cjs');
const { createChangeStore } = require('../electron/agent/change-store.cjs');

test('update_task_contract: normalizeToolInput converts string acceptance into array', () => {
  const rawInput = {
    objective: 'Build seedling website',
    acceptance: 'Responsive layout and functional shop grid'
  };

  const { input } = normalizeToolInput('update_task_contract', rawInput, 'task-1', null);
  assert.ok(Array.isArray(input.acceptance), 'acceptance must be normalized to an array');
  assert.deepEqual(input.acceptance, ['Responsive layout and functional shop grid']);
});

test('update_task_contract: normalizeToolInput handles multiline strings and aliases', () => {
  const rawInput = {
    goal: 'Build greenhouse site',
    acceptance_criteria: '- Hero split with arch\n- Shop grid cards\n- Mobile responsive',
    constraint: 'No external photo URLs; must use SVG',
    workspace: 'C:/Users/HP/Desktop/Seedbed'
  };

  const { input } = normalizeToolInput('update_task_contract', rawInput, 'task-1', null);
  assert.equal(input.objective, 'Build greenhouse site');
  assert.deepEqual(input.acceptance, ['Hero split with arch', 'Shop grid cards', 'Mobile responsive']);
  assert.deepEqual(input.constraints, ['No external photo URLs', 'must use SVG']);
  assert.deepEqual(input.workspaces, ['C:/Users/HP/Desktop/Seedbed']);
});

test('update_task_contract: normalizeToolInput extracts text from array of objects', () => {
  const rawInput = {
    objective: 'Refactor navbar',
    acceptance: [
      { text: 'Sticky navigation on scroll' },
      { description: 'Mobile drawer opens smoothly' }
    ]
  };

  const { input } = normalizeToolInput('update_task_contract', rawInput, 'task-1', null);
  assert.deepEqual(input.acceptance, [
    'Sticky navigation on scroll',
    'Mobile drawer opens smoothly'
  ]);
});

test('update_task_contract: end-to-end tool execution and validation with plain string acceptance', async () => {
  const root = fs.mkdtempSync(path.join(__dirname, 'contract-fixture-'));
  const app = { getPath: () => path.join(root, 'data') };
  const project = path.join(root, 'project');
  fs.mkdirSync(project, { recursive: true });
  const workspaces = createWorkspaceManager(app);
  await workspaces.open('task-contract', project, async () => true);
  const changes = createChangeStore(app);

  let recordedContract = null;
  const updateContract = update => {
    recordedContract = update;
    return update;
  };

  const tools = createTools(
    changes,
    workspaces,
    null,
    'task-contract',
    new AbortController().signal,
    async () => true,
    async () => true,
    () => {},
    null,
    null,
    updateContract,
    null,
    null,
    'Full access'
  );

  try {
    // This exact call previously threw "Error: update_task_contract.acceptance must be array."
    const result = await tools.call('update_task_contract', {
      objective: 'Seedbed seedling website',
      acceptance: 'Responsive layout and accessible seedling shop'
    });

    assert.ok(result, 'Tool execution must succeed');
    assert.ok(recordedContract, 'Contract must be recorded');
    assert.deepEqual(recordedContract.acceptance, ['Responsive layout and accessible seedling shop']);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
