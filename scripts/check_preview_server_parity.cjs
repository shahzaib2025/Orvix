const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');

const { createPreviewServer } = require('../electron/agent/preview-server.cjs');

// Fake process spawn: no real server, no ports, no kills. A child with
// exitCode null looks alive (our own pid passes the liveness check); a child
// with exitCode set simulates a server that died mid-run.
function makeSpawn(spawned, exitCode = null) {
  return () => {
    spawned.count++;
    return {
      pid: process.pid,
      exitCode,
      orvixOutput: '',
      stdout: { on() {} },
      stderr: { on() {} },
      on() {},
      once() {},
    };
  };
}

test('ensure reports a live server without restarting it', async () => {
  const spawned = { count: 0 };
  const server = createPreviewServer(new AbortController().signal, {
    spawn: makeSpawn(spawned), startupMs: 150,
  });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-prev-'));
  try {
    await server.start('serve -l 9999', dir);
    assert.equal(spawned.count, 1);
    const out = await server.ensure(dir);
    assert.equal(out.restarted, false);
    assert.equal(out.running, true);
    assert.equal(spawned.count, 1, 'no second process while one is live');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('ensure revives a dead server with the recorded command', async () => {
  const spawned = { count: 0 };
  const server = createPreviewServer(new AbortController().signal, {
    spawn: makeSpawn(spawned, 1), startupMs: 150, // every child is born dead
  });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-prev-'));
  try {
    await server.start('serve -l 9999', dir);
    assert.equal(server.inspect().length, 0, 'dead server is not listed as live');
    const out = await server.ensure(dir);
    assert.equal(out.restarted, true);
    assert.equal(out.command, 'serve -l 9999');
    assert.equal(spawned.count, 2, 'exactly one replacement process');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('ensure reports unknown-command when nothing ever ran', async () => {
  const server = createPreviewServer(new AbortController().signal, {
    spawn: makeSpawn({ count: 0 }), startupMs: 150,
  });
  const out = await server.ensure(path.join(os.tmpdir(), 'orvix-never-ran-xyz'));
  assert.equal(out.restarted, false);
  assert.equal(out.reason, 'unknown-command');
});
