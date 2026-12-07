const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ts = require('typescript');

const source = path.resolve(__dirname, '../src/components/agentStreamGate.ts');
const bundleDir = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-stream-gate-'));
const output = ts.transpileModule(fs.readFileSync(source, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  fileName: source,
}).outputText;
const compiled = path.join(bundleDir, 'agentStreamGate.js');
fs.writeFileSync(compiled, output, 'utf8');
const gate = require(compiled);

test.after(() => fs.rmSync(bundleDir, { recursive: true, force: true }));

test('identifies tool and assistant-update phases that must suppress chat streaming', () => {
  assert.equal(gate.suppressesStream({ type: 'tool' }), true);
  assert.equal(gate.suppressesStream({ type: 'model_progress', progressKind: 'agent_update' }), true);
  assert.equal(gate.suppressesStream({ type: 'model_progress', progressKind: 'provider_reasoning' }), false);
  assert.equal(gate.suppressesStream({ type: 'model_progress', progressKind: 'reasoning_summary' }), false);
  assert.equal(gate.suppressesStream({ type: 'model_progress', progressKind: 'waiting' }), false);
  assert.equal(gate.suppressesStream({ type: 'stream' }), false);
});

test('only a stream reset restores the final-answer stream', () => {
  assert.equal(gate.restoresStream({ type: 'stream', phase: 'reset' }), true);
  assert.equal(gate.restoresStream({ type: 'stream', phase: 'delta' }), false);
  assert.equal(gate.restoresStream({ type: 'run_state', phase: 'complete' }), false);
});

test('stream keys are request-scoped', () => {
  assert.equal(gate.streamKey('task-a', 'request-1'), 'task-a:request-1');
  assert.notEqual(gate.streamKey('task-a', 'request-1'), gate.streamKey('task-a', 'request-2'));
});

test('duplicate activity text does not render a second streaming copy', () => {
  assert.equal(gate.streamIsDuplicate('I am checking the bridge.', 'I am checking the bridge.'), true);
  assert.equal(gate.streamIsDuplicate('I am checking', 'I am checking the bridge.'), true);
  assert.equal(gate.streamIsDuplicate('I am checking the bridge. The bridge is unavailable.', 'I am checking the bridge.'), false);
  assert.equal(gate.streamIsDuplicate('Final answer', 'A different update'), false);
});
