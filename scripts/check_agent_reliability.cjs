const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createEvidenceStore } = require('../electron/agent/evidence-store.cjs');
const { createExecutionMapStore } = require('../electron/agent/execution-map.cjs');
const { createContextManager } = require('../electron/agent/context-manager.cjs');
const { createAgentEngine } = require('../electron/agent/engine.cjs');
const { createProgressRecovery, taskRequiresMutation } = require('../electron/agent/progress-recovery.cjs');
const { createProjectMap } = require('../electron/agent/project-map.cjs');
const { createTaskStore } = require('../electron/agent/task-store.cjs');
const { createTools } = require('../electron/agent/tools.cjs');
const { auditReply } = require('./claim-audit.cjs');

async function fixtureReview({ purpose, history }) {
  const prompt = history.at(-1).content;
  let value;
  if (purpose === 'acceptance_planning') {
    const requirements = JSON.parse(/Requirements:\n([^\n]+)\nObserved project sources/.exec(prompt)[1]);
    value = { status: 'approved', criteria: requirements.map(item => ({ id: 'accept-' + item.id, requirementId: item.id, description: item.text, observable: 'Actual requested state observed', negativeCase: 'Invalid state remains rejected', method: item.verificationTypes.includes('research') ? 'observation' : 'command' })), missingRequirements: [], reason: 'Fixture criteria cover the request.' };
  } else value = { status: 'approved', reason: 'Fixture review observes an actual assertion against the application.' };
  return { text: JSON.stringify(value), calls: [] };
}

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-evidence-'));
  const app = { getPath: () => root };
  const evidence = createEvidenceStore(app);
  return { root, app, evidence, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

test('full evidence survives restart, pagination and checksum validation', async () => {
  const f = fixture();
  try {
    const text = 'first\n' + 'x'.repeat(90000) + '\nlast';
    const item = f.evidence.record('task', 'turn', { kind: 'tool', name: 'read_file' }, text);
    const restored = createEvidenceStore(f.app);
    let actual = '', offset = 0;
    do { const page = restored.read('task', 'turn', item.id, offset); actual += page.output; offset = page.nextOffset; } while (offset !== null);
    assert.equal(actual, text);
    assert.throws(() => restored.read('other', 'turn', item.id), /unavailable/);
    assert.throws(() => restored.read('task', '../turn', item.id), /Invalid/);
    for (let i = 0; i < 42; i++) restored.record('task', 'turn', { kind: 'tool', name: 'read_file' }, String(i));
    const first = await restored.list('task', 'turn');
    const second = await restored.list('task', 'turn', first.nextOffset);
    assert.equal(first.records.length, 40); assert.equal(second.records.length, 3); assert.equal(second.nextOffset, null);
    fs.appendFileSync(path.join(f.root, 'agent-evidence', 'task', 'blobs', item.outputHash + '.txt'), 'tampered');
    assert.throws(() => restored.read('task', 'turn', item.id), /checksum/);
  } finally { f.cleanup(); }
});

test('streamed command output retains early output beyond the model tail', async () => {
  const f = fixture();
  try {
    const controller = new AbortController();
    const tools = createTools({ register: async () => ({}), list: () => [], scan: async () => ({}) }, { assert: (_, value) => value, list: () => [f.root] }, {}, 'task', controller.signal,
      async () => 'host', null, () => {}, null, null, null, null, null, 'Full access', {
        commandCapture: args => f.evidence.commandCapture('task', 'turn', args),
        evidenceMatches: (id, text) => f.evidence.matches('task', 'turn', id, text),
      });
    const command = 'node -e "console.log(\'EARLY_ASSERTION\');console.log(\'x\'.repeat(50000));console.log(\'END\')"';
    const result = JSON.parse(await tools.call('verify_work', { directory: f.root, command, label: 'Full output assertion', phase: 'focused', expected_exit: 'zero', expected_output: 'EARLY_ASSERTION' }));
    assert.equal(result.status, 'passed');
    assert.ok(result.commandEvidenceId);
    assert.equal(f.evidence.matches('task', 'turn', result.commandEvidenceId, 'EARLY_ASSERTION'), true);
    assert.equal(f.evidence.matches('task', 'turn', result.commandEvidenceId, 'END'), true);
    assert.ok(f.evidence.metadata('task', 'turn', result.commandEvidenceId).outputBytes > 50000);
  } finally { f.cleanup(); }
});

test('execution dependencies reject cycles and unsupported completion atomically', () => {
  const f = fixture();
  try {
    const map = createExecutionMapStore(f.app, f.evidence);
    map.ensure('task', 'turn', 'Fix behavior', 'Full access');
    const requirement = { id: 'r1', text: 'Reject invalid input', verification_types: ['user_flow'] };
    map.update('task', 'turn', { replace_initial_goal: true, requirements: [requirement], actions: [
      { id: 'inspect', title: 'Inspect handler', kind: 'inspect', requirement_ids: ['r1'] },
      { id: 'edit', title: 'Repair handler', kind: 'edit', requirement_ids: ['r1'], depends_on: ['inspect'] },
    ] });
    const revision = map.read('task', 'turn').revision;
    assert.throws(() => map.update('task', 'turn', { actions: [{ id: 'inspect', title: 'Inspect handler', kind: 'inspect', requirement_ids: ['r1'], depends_on: ['edit'] }] }), /cycle/);
    assert.equal(map.read('task', 'turn').revision, revision);
    assert.throws(() => map.update('task', 'turn', { actions: [{ id: 'inspect', title: 'Inspect handler', kind: 'inspect', requirement_ids: ['r1'], state: 'done' }] }), /evidence/);
    const planned = f.evidence.record('task', 'turn', { kind: 'model', name: 'assistant_output' }, 'I did it');
    assert.throws(() => map.update('task', 'turn', { actions: [{ id: 'inspect', title: 'Inspect handler', kind: 'inspect', requirement_ids: ['r1'], state: 'done', evidence_ids: [planned.id] }] }), /Planning/);
    assert.throws(() => map.validateLinks(map.read('task', 'turn'), ['missing']), /Unknown/);
  } finally { f.cleanup(); }
});

test('verification is requirement-specific, fresh, and superseded by a failed rerun', () => {
  const f = fixture();
  try {
    const map = createExecutionMapStore(f.app, f.evidence);
    map.ensure('task', 'turn', 'Fix behavior', 'Full access');
    map.update('task', 'turn', { replace_initial_goal: true, requirements: [{ id: 'r1', text: 'Invalid input rejected', verification_types: ['user_flow'] }] });
    const observe = (phase, status, fingerprint = 'current') => { const proof = f.evidence.record('task', 'turn', { kind: 'verification', name: 'verify_work', requirementIds: ['r1'], phase, status, stateFingerprint: fingerprint, command: 'same', directory: 'root' }, status); map.observe('task', 'turn', proof); };
    observe('build', 'passed'); observe('reproduce', 'passed');
    assert.equal(map.view('task', 'turn', 'current').complete, false);
    observe('user_flow', 'passed'); assert.equal(map.view('task', 'turn', 'current').complete, true);
    assert.equal(map.view('task', 'turn', 'changed').requirements[0].status, 'stale');
    observe('user_flow', 'failed'); assert.equal(map.view('task', 'turn', 'current').requirements[0].status, 'failed');
    assert.equal(map.read('task', 'turn').proofs.filter(item => item.phase === 'user_flow').length, 1);
    assert.ok(auditReply('All requirements are complete.', { checks: [], requirements: map.view('task', 'turn', 'current').requirements }, false).length);
  } finally { f.cleanup(); }
});

test('research support requires source text, remains scoped, and invalidates after changes', () => {
  const f = fixture();
  try {
    const map = createExecutionMapStore(f.app, f.evidence);
    map.ensure('task', 'turn', 'Explain handler', 'Plan');
    const source = f.evidence.record('task', 'turn', { kind: 'tool', name: 'read_file', stateFingerprint: 'current' }, 'function validateInput() {}');
    assert.throws(() => map.support('task', 'turn', { evidence_id: source.id, requirement_ids: ['r-goal'], expected_text: 'made up' }), /not found/);
    map.support('task', 'turn', { evidence_id: source.id, requirement_ids: ['r-goal'], expected_text: 'function validateInput' });
    assert.equal(map.view('task', 'turn', 'current').requirements[0].status, 'supported');
    assert.equal(map.view('task', 'turn', 'changed').complete, false);
  } finally { f.cleanup(); }
});

test('progress recovery warns on repeated work and stops four identical calls', () => {
  let recovery = createProgressRecovery();
  assert.equal(recovery.observe('read_file', { b: 2, a: 1 }, 'same', 'e1', 'current'), null);
  assert.equal(recovery.observe('read_file', { a: 1, b: 2 }, 'same', 'e2', 'current'), null);
  recovery = createProgressRecovery(recovery.snapshot());
  const note = recovery.observe('read_file', { a: 1, b: 2 }, 'same', 'e3', 'current');
  assert.match(note.instruction, /Continue working/); assert.match(note.instruction, /read_evidence/); assert.equal(note.recovery, 1);
  const stop = recovery.observe('read_file', { a: 1, b: 2 }, 'same', 'e4', 'current');
  assert.equal(stop.stop, true); assert.match(stop.reason, /same read_file action/);
  recovery = createProgressRecovery();
  recovery.observe('verify_work', {}, '{"status":"failed"}', 'e1', 'current', false, true);
  assert.match(recovery.observe('verify_work', {}, '{"status":"failed"}', 'e2', 'current', false, true).reason, /failing/);
  const diverse = createProgressRecovery();
  for (let i = 0; i < 100; i++) assert.equal(diverse.observe('read_file', { file: i }, String(i), 'e' + i, 'current'), null);
  const writeGuard = createProgressRecovery({}, { requiresMutation: true });
  for (let i = 0; i < 40; i++) {
    assert.equal(writeGuard.observe('read_file', { file: i }, String(i), 'w' + i, 'same'), null,
      'long read-only preparation must not hit a source-write step cap');
  }
  assert.equal(writeGuard.snapshot().stopped, null);
  assert.equal(writeGuard.snapshot().sinceProgress, 40);
  assert.equal(taskRequiresMutation('Inspect the notes.', 'Full access'), false);
  assert.equal(taskRequiresMutation('Add a live client and wire it into app.py.', 'Full access'), true);
  assert.equal(taskRequiresMutation('Create two layout options only. Do not build a website.', 'Full access'), false);
  recovery = createProgressRecovery();
  recovery.observe('read_evidence', { evidence_id: 'bad-id' }, 'Error: Evidence bad-id is unavailable in this task.', 'ev1', 'current', false, true);
  const evNote = recovery.observe('read_evidence', { evidence_id: 'bad-id' }, 'Error: Evidence bad-id is unavailable in this task.', 'ev2', 'current', false, true);
  assert.match(evNote.instruction, /Do NOT call read_evidence with the same evidence_id again/);
  assert.doesNotMatch(evNote.instruction, /Reuse saved evidence with read_evidence/);
  recovery = createProgressRecovery();
  assert.equal(recovery.observe('fetch_webpage', { url: 'https://releases?tab=hub' }, '{"status":"unavailable"}', 'f1', 'current', false, true), null);
  const fetchWarn1 = recovery.observe('fetch_webpage', { url: 'https://releases?tab=hub' }, '{"status":"unavailable"}', 'f2', 'current', false, true);
  assert.match(fetchWarn1.instruction, /Do NOT call fetch_webpage with the same URL or query again/);
  assert.doesNotMatch(fetchWarn1.instruction, /Reuse saved evidence with read_evidence/);
  const fetchWarn2 = recovery.observe('fetch_webpage', { url: 'https://releases?tab=hub' }, '{"status":"unavailable"}', 'f3', 'current', false, true);
  assert.equal(fetchWarn2.stop, false, 'third call must emit final CRITICAL warning instead of being silenced by cooldown');
  assert.match(fetchWarn2.instruction, /one more identical call will abort the task/);
  const fetchStop = recovery.observe('fetch_webpage', { url: 'https://releases?tab=hub' }, '{"status":"unavailable"}', 'f4', 'current', false, true);
  assert.equal(fetchStop.stop, true);
});

test('project map refreshes symbols and import edges when dependencies appear or disappear', async () => {
  const f = fixture();
  try {
    const root = path.join(f.root, 'project'); fs.mkdirSync(root);
    fs.writeFileSync(path.join(root, 'package.json'), '{"scripts":{"test":"node test.js"}}');
    fs.writeFileSync(path.join(root, 'main.ts'), "import { handler } from './handler'; export const run = handler;");
    fs.writeFileSync(path.join(root, '.env'), 'ignored fixture');
    fs.mkdirSync(path.join(root, 'node_modules')); fs.writeFileSync(path.join(root, 'node_modules', 'hidden.ts'), 'export const hidden = 1;');
    const workspaces = { assert: (_, file) => { assert.ok(file === root || file.startsWith(root + path.sep)); return file; } };
    const map = createProjectMap(f.app); const signal = new AbortController().signal;
    await map.refresh(root, 'task', workspaces, signal);
    const before = map.fingerprint([root]);
    assert.equal(map.query(root, { action: 'files' }).results.length, 2);
    fs.writeFileSync(path.join(root, 'handler.ts'), 'export function handler() { return true; }');
    await map.refresh(root, 'task', workspaces, signal);
    assert.notEqual(map.fingerprint([root]), before);
    assert.equal(map.query(root, { action: 'symbol', query: 'handler' }).total, 1);
    assert.equal(map.query(root, { action: 'dependents', query: 'handler.ts' }).total, 1);
    fs.unlinkSync(path.join(root, 'handler.ts')); await map.refresh(root, 'task', workspaces, signal);
    assert.equal(map.query(root, { action: 'dependents', query: 'handler.ts' }).total, 0);
    assert.equal(map.fingerprint([root]), before);
  } finally { f.cleanup(); }
});

test('per-task history migrates legacy storage and saves beyond the old aggregate limit', () => {
  const f = fixture();
  let store, restoredStore, restored;
  try {
    const old = [{ id: 'task', turns: [{ id: 'turn', prompt: 'Keep prompt', reply: 'Keep reply', activity: [] }] }];
    fs.writeFileSync(path.join(f.root, 'agent-tasks.json'), JSON.stringify(old));
    store = createTaskStore(f.app); assert.deepEqual(store.read(), old);
    const tasks = Array.from({ length: 4 }, (_, i) => ({ id: 'task-' + i, turns: [{ id: 'turn', prompt: 'p'.repeat(8_000_000), reply: 'Exact reply ' + i, activity: [] }] }));
    store.write(tasks); restoredStore = createTaskStore(f.app); restored = restoredStore.read();
    assert.equal(restored.length, 5); assert.ok(restored.some(task => task.id === 'task'));
    assert.equal(restored.find(task => task.id === 'task-3').turns[0].prompt.length, 8_000_000);
    assert.equal(restored.find(task => task.id === 'task-3').turns[0].reply, 'Exact reply 3');
    assert.throws(() => store.write([{ id: '../bad', turns: [] }]), /Invalid/);
    assert.equal(store.read().length, 5);
  } finally {
    store?.close();
    restoredStore?.close();
    f.cleanup();
  }
});

test('project map uses configured TypeScript aliases and reports Python structure honestly', async () => {
  const f = fixture();
  try {
    const root = path.join(f.root, 'project'); fs.mkdirSync(path.join(root, 'src'), { recursive: true });
    fs.writeFileSync(path.join(root, 'tsconfig.json'), JSON.stringify({ compilerOptions: { baseUrl: '.', paths: { '@/*': ['src/*'] } } }));
    fs.writeFileSync(path.join(root, 'main.ts'), "import { handle } from '@/handler'; export const run = handle;");
    fs.writeFileSync(path.join(root, 'src', 'handler.ts'), 'export function handle() { return true; }');
    fs.writeFileSync(path.join(root, 'worker.py'), 'from helper import process\nclass Worker:\n    def perform(self):\n        return process()\n');
    fs.writeFileSync(path.join(root, 'helper.py'), 'def process():\n    return True\n');
    const map = createProjectMap(f.app); const workspaces = { assert: (_, file) => file };
    await map.refresh(root, 'task', workspaces, new AbortController().signal);
    assert.equal(map.query(root, { action: 'dependents', query: 'src/handler.ts' }).total, 1);
    const worker = map.query(root, { action: 'files', query: 'worker.py' }).results[0];
    if (worker.resolution === 'unavailable') assert.ok(worker.diagnostics.length);
    else {
      assert.equal(worker.resolution, 'python-ast');
      assert.ok(worker.symbols.some(item => item.name === 'Worker'));
      assert.ok(worker.symbols.some(item => item.name === 'perform'));
      assert.equal(worker.imports[0].resolution, 'python-static-candidate');
      assert.equal(map.query(root, { action: 'dependents', query: 'helper.py' }).total, 1);
    }
  } finally { f.cleanup(); }
});

test('engine executes a real edit and returns the model reply without final review', async () => {
  const f = fixture();
  const root = fs.mkdtempSync(path.join(__dirname, 'agent-fixture-'));
  const { createAgentEngine } = require('../electron/agent/engine.cjs');
  let engine;
  try {
    fs.writeFileSync(path.join(root, 'package.json'), '{"name":"agent-fixture"}');
    const file = path.join(root, 'handler.cjs');
    fs.writeFileSync(file, 'module.exports = n => false;');
    let step = 0;
    const events = [];
    const sequence = [
      ['open_workspace', { directory: root }],
      ['update_execution_map', { replace_initial_goal: true, requirements: [{ id: 'positive', text: 'Positive input accepted', verification_types: ['focused'] }], actions: [{ id: 'check', title: 'Verify positive input', kind: 'check', requirement_ids: ['positive'] }] }],
      ['read_file', { file }],
      ['write_file', { file, content: 'module.exports = n => n > 0;', expected_original: 'module.exports = n => false;', requirement_ids: ['positive'] }],
      ['verify_work', { directory: root, command: 'node -e "const f=require(\'./handler.cjs\');if(!f(1)||f(0))process.exit(1);console.log(\'Positive input accepted\')"', label: 'Positive input', phase: 'focused', expected_exit: 'zero', expected_output: 'Positive input accepted', requirement_ids: ['positive'], action_id: 'check' }],
    ];
    engine = createAgentEngine(f.app, { getKey: () => 'fixture-key' }, event => events.push(event), () => {}, { reviewModel: fixtureReview, requestModel: async ({ history }) => {
      let item = sequence[step];
      if (step === 5) {
        const last = history.filter(item => item.role === 'tool').at(-1).content;
        const id = /Saved evidence: ([\w-]+)/.exec(last)[1];
        item = ['update_execution_map', { actions: [{ id: 'check', title: 'Verify positive input', kind: 'check', state: 'done', requirement_ids: ['positive'], evidence_ids: [id] }] }];
      }
      step++;
      if (!item) return { text: 'Positive input is accepted; zero is rejected.', calls: [], route: 'chat', raw: { content: 'Positive input is accepted; zero is rejected.' }, usage: null };
      const [name, args] = item;
      const call = { id: 'call-' + step, name, args };
      return { text: '', calls: [call], route: 'chat', raw: { content: null, tool_calls: [{ id: call.id, type: 'function', function: { name, arguments: JSON.stringify(args) } }] }, usage: null };
    } });
    const result = await engine.run({ taskId: 'task', requestId: 'turn', modelId: 'opencode/big-pickle', accessMode: 'Full access', accessModeVersion: 2, messages: [{ role: 'user', content: 'Accept positive input and reject zero.' }] });
    assert.match(result.text, /Positive input is accepted/);
    assert.equal(fs.readFileSync(file, 'utf8'), 'module.exports = n => n > 0;');
    assert.equal(engine.taskMemory.read('task').status, 'completed');
    assert.equal(engine.execution.read('task', 'turn').projectSetup.profiles[0].projects[0].runtime.status, 'available', 'opening the workspace refreshes the initially empty runtime probe');
    assert.ok(events.some(event => event.type === 'execution'));
    assert.ok(events.filter(event => event.type === 'tool' && event.phase === 'completed').every(event => event.evidenceId));
    assert.equal(engine.journal.read('task'), null);
  } finally { engine?.shutdown(); fs.rmSync(root, { recursive: true, force: true }); f.cleanup(); }
});

test('engine stops a repeated read loop and returns a stalled summary', async () => {
  const f = fixture();
  const root = fs.mkdtempSync(path.join(__dirname, 'agent-stall-fixture-'));
  const { createAgentEngine } = require('../electron/agent/engine.cjs');
  let engine;
  try {
    fs.writeFileSync(path.join(root, 'package.json'), '{"name":"agent-stall-fixture"}');
    const file = path.join(root, 'app.py');
    fs.writeFileSync(file, Array.from({ length: 80 }, (_, index) => `line ${index + 1}`).join('\n'));
    let calls = 0;
    const events = [];
    engine = createAgentEngine(f.app, { getKey: () => 'fixture-key' }, event => events.push(event), () => {}, {
      reviewModel: fixtureReview,
      requestModel: async () => {
        calls++;
        const name = calls === 1 ? 'open_workspace' : 'read';
        const args = calls === 1 ? { directory: root } : { file, start_line: 1, end_line: 30 };
        return {
          text: '', calls: [{ id: 'stall-' + calls, name, args }], route: 'chat',
          raw: { content: null, tool_calls: [{ id: 'stall-' + calls, type: 'function', function: { name, arguments: JSON.stringify(args) } }] },
          usage: null,
        };
      },
    });
    const result = await engine.run({
      taskId: 'stall-task', requestId: 'turn', modelId: 'opencode/big-pickle',
      accessMode: 'Full access', accessModeVersion: 2,
      messages: [{ role: 'user', content: 'Add a live API client to app.py.' }],
    });
    assert.equal(result.stalled, true);
    assert.match(result.text, /Stopped before finishing/);
    assert.match(result.text, /same read action/);
    assert.ok(calls <= 5, `expected the guard to stop within five model calls, got ${calls}`);
    assert.ok(events.some(event => event.type === 'activity' && /No progress detected/.test(event.message)));
    assert.equal(engine.taskMemory.read('stall-task').status, 'stopped');
  } finally {
    engine?.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
    f.cleanup();
  }
});

test('stream capture redacts credentials split across chunks', () => {
  const f = fixture();
  try {
    const capture = f.evidence.commandCapture('task', 'turn', { command: 'fixture' });
    capture.append('API key: oc_sk_AbCd'); capture.append('Ef12345678901234567890\nDone');
    const saved = capture.finish({ status: 'passed' });
    const text = f.evidence.read('task', 'turn', saved.id).output;
    assert.match(text, /API key redacted/); assert.equal(text.includes('AbCd'), false); assert.match(text, /Done/);
  } finally { f.cleanup(); }
});

test('engine evidence survives compaction and a safe interrupted resume', async () => {
  const f = fixture();
  const root = fs.mkdtempSync(path.join(__dirname, 'agent-fixture-'));
  const { createAgentEngine } = require('../electron/agent/engine.cjs');
  let engine;
  try {
    fs.writeFileSync(path.join(root, 'package.json'), '{"name":"agent-fixture"}');
    const file = path.join(root, 'notes.txt');
    const full = 'Observed source\n' + 'x'.repeat(170000) + '\nFinal source line'; fs.writeFileSync(file, full);
    let step = 0; const events = [];
    engine = createAgentEngine(f.app, { getKey: () => 'fixture-key' }, event => events.push(event), () => {}, { reviewModel: fixtureReview, requestModel: async () => {
      if (step > 6) throw new Error('Fixture interruption');
      const name = step === 0 ? 'open_workspace' : 'read_file';
      const ranges = [{ start_line: 1, end_line: 2 }, { start_line: 2, end_line: 3 }, { start_line: 1, end_line: 3 }, { start_line: 3, end_line: 3 }, { start_line: 1, end_line: 1 }];
      const args = step === 0 ? { directory: root }
        : step === 1 ? { file }
          : { file, ...ranges[Math.min(ranges.length - 1, step - 2)] };
      step++;
      const call = { id: 'call-' + step, name, args };
      const usage = step === 4 ? { input_tokens: 200000 } : null;
      return { text: '', calls: [call], route: 'chat', raw: { content: null, tool_calls: [{ id: call.id, type: 'function', function: { name, arguments: JSON.stringify(args) } }] }, usage };
    } });
    const input = { taskId: 'task', requestId: 'turn', modelId: 'opencode/big-pickle', accessMode: 'Full access', accessModeVersion: 2, messages: [{ role: 'user', content: 'Inspect notes.' }] };
    await assert.rejects(engine.run(input), /Fixture interruption/);
    const checkpoint = engine.journal.read('task');
    assert.equal(checkpoint.safe, true); assert.equal(checkpoint.recovery.recoveries, 0);
    assert.ok(events.some(event => event.type === 'context' && event.compactions > 0));
    assert.equal(events.some(event => event.type === 'activity' && /Reconsidering/.test(event.message)), false);
    const records = (await engine.evidence.list('task', 'turn', 0, 100)).records;
    const source = records.find(item => item.kind === 'tool' && (item.name === 'read' || item.name === 'read_file'));
    assert.equal(engine.evidence.metadata('task', 'turn', source.id).outputChars, full.length);
    assert.equal(engine.evidence.matches('task', 'turn', source.id, 'Final source line'), true);
    assert.ok(records.some(item => item.kind === 'checkpoint'));
    engine.shutdown();
    engine = createAgentEngine(f.app, { getKey: () => 'fixture-key' }, () => {}, () => {}, { reviewModel: fixtureReview, requestModel: async ({ history }) => {
      assert.equal(history.some(item => String(item.content).includes('Progress recovery')), false);
      return { text: 'Inspected notes; verification remains pending.', calls: [], route: 'chat', raw: { content: 'Inspected notes; verification remains pending.' }, usage: null };
    } });
    const result = await engine.run({ ...input, resume: true });
    assert.equal(result.text, 'Inspected notes; verification remains pending.');
    assert.equal(engine.taskMemory.read('task').status, 'completed');
    assert.equal(engine.evidence.matches('task', 'turn', source.id, 'Final source line'), true);
  } finally { engine?.shutdown(); fs.rmSync(root, { recursive: true, force: true }); f.cleanup(); }
});

const SESSION_SUMMARY = `## Objective
- Continue the fixture task.

## Requirements
- Preserve the existing work.

## Decisions
- Keep the current plan.

## Work State
### Completed
- Earlier fixture work.

### Active
- Continue the task.

### Blocked
- (none)

## Next Move
1. Continue.

## Relevant Files
- \`fixture.txt\`: fixture file

## Important Context
- Fixture context.`;

test('engine restores the saved session across turns and process restarts', async () => {
  const f = fixture();
  const root = fs.mkdtempSync(path.join(__dirname, 'agent-session-fixture-'));
  let engine;
  try {
    fs.writeFileSync(path.join(root, 'package.json'), '{"name":"agent-session-fixture"}');
    fs.writeFileSync(path.join(root, 'notes.txt'), 'remembered line');
    let step = 0;
    const events = [];
    engine = createAgentEngine(f.app, { getKey: () => 'fixture-key' }, event => events.push(event), () => {}, {
      requestModel: async () => {
        step++;
        if (step === 1) {
          const args = { directory: root };
          return { text: '', calls: [{ id: 'session-open', name: 'open_workspace', args }], route: 'chat', raw: {}, usage: { input_tokens: 1000 } };
        }
        if (step === 2) {
          const args = { file: path.join(root, 'notes.txt') };
          return { text: '', calls: [{ id: 'session-read', name: 'read_file', args }], route: 'chat', raw: {}, usage: { input_tokens: 2000 } };
        }
        return { text: 'First saved reply', calls: [], route: 'chat', raw: { content: 'First saved reply' }, usage: { input_tokens: 4321 } };
      },
    });
    await engine.run({ taskId: 'session-task', requestId: 'turn-1', modelId: 'opencode/big-pickle', accessMode: 'Full access', accessModeVersion: 2, contextLimitTokens: 200000, messages: [{ role: 'user', content: 'Open the fixture and read its notes.' }] });
    const saved = engine.sessions.read('session-task');
    assert.ok(saved, 'a completed turn saves the continuing session');
    assert.equal(saved.context.lastInputTokens, 4321);
    assert.ok(saved.history.some(message => message.role === 'assistant' && message.content === 'First saved reply'));
    engine.shutdown();
    engine = null;

    let sawSession = false;
    const secondEvents = [];
    engine = createAgentEngine(f.app, { getKey: () => 'fixture-key' }, event => secondEvents.push(event), () => {}, {
      requestModel: async ({ history }) => {
        sawSession = history.some(message => message.role === 'assistant' && message.content === 'First saved reply')
          && history.some(message => message.role === 'tool')
          && history.some(message => message.role === 'user' && message.content === 'Second request.')
          && history.filter(message => message.role === 'user' && message.content === 'Open the fixture and read its notes.').length === 1;
        return { text: 'Second saved reply', calls: [], route: 'chat', raw: { content: 'Second saved reply' }, usage: { input_tokens: 5000 } };
      },
    });
    const result = await engine.run({ taskId: 'session-task', requestId: 'turn-2', modelId: 'opencode/big-pickle', accessMode: 'Full access', accessModeVersion: 2, contextLimitTokens: 200000,
      messages: [
        { role: 'user', content: 'Open the fixture and read its notes.' },
        { role: 'assistant', content: 'First saved reply' },
        { role: 'user', content: 'Second request.' },
      ] });
    assert.equal(result.text, 'Second saved reply');
    assert.equal(sawSession, true);
    assert.ok(secondEvents.some(event => event.type === 'context' && event.lastInputTokens === 4321 && event.contextSource === 'provider'), 'the next turn restores the provider context measurement');
    assert.equal(engine.journal.read('session-task'), null);
    assert.ok(engine.sessions.read('session-task'));
  } finally {
    engine?.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
    f.cleanup();
  }
});

test('an already summarized saved session is not summarized again without new growth', async () => {
  const f = fixture();
  const root = fs.mkdtempSync(path.join(__dirname, 'agent-summary-session-fixture-'));
  let engine;
  try {
    const history = [{ role: 'user', content: 'Start the fixture task.' }];
    for (let index = 0; index < 30; index++) {
      history.push({ role: 'assistant', content: 'Saved answer ' + index + '. ' + 'x'.repeat(700) });
      if (index < 29) history.push({ role: 'user', content: 'Saved request ' + index + '. ' + 'y'.repeat(200) });
    }
    history.push({ role: 'user', content: 'Current request: continue the fixture task.' });
    const context = createContextManager(history, [{ role: 'user', content: 'Current request: continue the fixture task.' }], null, () => 'Saved task context', {
      taskId: 'summary-session', modelId: 'opencode/big-pickle', contextLimitTokens: 4000,
      summarize: async () => ({ text: SESSION_SUMMARY, usage: { input_tokens: 100, output_tokens: 50 } }),
    });
    const compacted = await context.compactWithSummary({ force: true, workspaces: [], changes: [], verification: null });
    assert.equal(compacted.status, 'completed');
    assert.match(history[0].content, /^<conversation-checkpoint>/);

    let summaryCalls = 0;
    let mainCalls = 0;
    engine = createAgentEngine(f.app, { getKey: () => 'fixture-key' }, () => {}, () => {}, {
      requestModel: async ({ history: requestHistory, purpose }) => {
        if (purpose === 'compaction') {
          summaryCalls++;
          return { text: SESSION_SUMMARY, calls: [], route: 'chat', raw: { content: SESSION_SUMMARY }, usage: { input_tokens: 100, output_tokens: 50 } };
        }
        mainCalls++;
        assert.match(String(requestHistory[0]?.content ?? ''), /^<conversation-checkpoint>/);
        return { text: 'Continued without another summary.', calls: [], route: 'chat', raw: { content: 'Continued without another summary.' }, usage: { input_tokens: 1800 } };
      },
    });
    engine.sessions.write('summary-session', {
      modelId: 'opencode/big-pickle', accessMode: 'Full access', designProfile: 'normal',
      lastRequestId: 'turn-1', history, context: context.snapshot(),
    });
    const result = await engine.run({ taskId: 'summary-session', requestId: 'turn-2', modelId: 'opencode/big-pickle', accessMode: 'Full access', accessModeVersion: 2, contextLimitTokens: 4000,
      messages: [{ role: 'user', content: 'Follow up on the fixture task.' }] });
    assert.equal(result.text, 'Continued without another summary.');
    assert.equal(mainCalls, 1);
    assert.equal(summaryCalls, 0, 'the restored summary checkpoint must prevent a duplicate summary');
  } finally {
    engine?.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
    f.cleanup();
  }
});

