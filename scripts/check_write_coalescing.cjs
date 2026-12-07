const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const durable = require('../electron/agent/durable-store.cjs');
const { createRunState } = require('../electron/agent/run-state.cjs');
const { createExecutionMapStore } = require('../electron/agent/execution-map.cjs');
const { createEvidenceStore } = require('../electron/agent/evidence-store.cjs');

test('coalescedWrite defers disk writes and flushes latest-wins', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-coalesce-'));
  try {
    const target = path.join(dir, 'state.json');
    durable.coalescedWrite(target, { v: 1 });
    durable.coalescedWrite(target, { v: 2 });
    durable.coalescedWrite(target, { v: 3 });
    assert.equal(fs.existsSync(target), false, 'nothing hits disk before flush');
    const out = durable.flushCoalesced();
    assert.equal(out.flushed, 1, 'three rapid updates collapse to one write');
    assert.equal(out.failed, 0);
    assert.deepEqual(JSON.parse(fs.readFileSync(target, 'utf8')), { v: 3 });
    assert.deepEqual(durable.flushCoalesced(), { flushed: 0, failed: 0 });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('run-state persist defers disk but serves cache; finish is durable', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-coalesce-rs-'));
  try {
    const app = { getPath: () => dir };
    const runs = createRunState(app);
    const recDir = path.join(dir, 'agent-attempts');
    const id = runs.begin({ taskId: 'task-1', requestId: 'req-1', modelId: 'm', accessMode: 'Controlled', messages: [] });
    assert.ok(runs.latest('task-1', 'req-1'), 'cache serves the running record');
    runs.update(id, { phase: 'working' });
    runs.update(id, { phase: 'working-2' });
    const files = fs.existsSync(recDir) ? fs.readdirSync(recDir) : [];
    assert.ok(!files.some(f => f.endsWith('.json') && !f.endsWith('.tools.jsonl')), 'no record file before flush');
    const done = runs.finish(id, { result: { text: 'ok' } });
    assert.ok(done, 'finish returns the record');
    assert.ok(fs.existsSync(path.join(recDir, `${id}.json`)), 'record file durable at finish');
    assert.ok(fs.existsSync(path.join(recDir, `${id}.result.json`)), 'result file durable at finish');
    assert.deepEqual(durable.flushCoalesced(), { flushed: 0, failed: 0 });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('execution-map save defers disk but serves cache', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-coalesce-em-'));
  try {
    const app = { getPath: () => dir };
    const store = createExecutionMapStore(app, { metadata: () => ({}) });
    store.ensure('task-1', 'req-1', 'do things', 'Controlled');
    assert.ok(store.read('task-1', 'req-1'), 'cache serves the map');
    durable.flushCoalesced();
    assert.ok(store.read('task-1', 'req-1'), 'map survives a flush cycle');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('evidence entry JSON defers but metadata + blob stay usable', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-coalesce-ev-'));
  try {
    const app = { getPath: () => dir };
    const store = createEvidenceStore(app);
    const entry = store.record('task-1', 'req-1', { kind: 'tool', name: 'read' }, 'hello evidence');
    assert.ok(store.metadata('task-1', 'req-1', entry.id), 'metadata served from cache');
    assert.ok(store.read('task-1', 'req-1', entry.id).output.includes('hello'), 'blob readable synchronously');
    durable.flushCoalesced();
    assert.ok(store.metadata('task-1', 'req-1', entry.id), 'metadata survives flush');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
