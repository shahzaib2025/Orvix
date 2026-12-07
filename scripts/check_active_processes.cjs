const assert = require('node:assert');
const path = require('node:path');
const fs = require('node:fs');
const { EventEmitter } = require('node:events');
const { createPreviewServer } = require('../electron/agent/preview-server.cjs');
const { createFileDelivery } = require('../electron/agent/file-delivery.cjs');
const { createWorkspaceManager } = require('../electron/agent/workspace-manager.cjs');

console.log('--- Testing Background Processes & Preview Grounding ---');

(async () => {
  const scratch = path.join(__dirname, '..', 'scratch');
  fs.mkdirSync(scratch, { recursive: true });
  const rawTemp = fs.mkdtempSync(path.join(scratch, 'orvix-proc-grounding-test-'));
  const tempDir = fs.realpathSync(rawTemp);

  try {
    const controller = new AbortController();

    // 1. Test previewServer.inspect with OS grounding and live URL
    let child1;
    const server1 = createPreviewServer(controller.signal, {
      startupMs: 500,
      spawn() {
        child1 = new EventEmitter();
        Object.assign(child1, {
          pid: process.pid, // Use current living process for process.kill(pid, 0) check
          exitCode: null,
          stdout: new EventEmitter(),
          stderr: new EventEmitter()
        });
        return child1;
      }
    });

    const pending1 = server1.start('node server.cjs', tempDir);
    child1.stdout.emit('data', 'PREVIEW_URL=http://127.0.0.1:1800/\n');
    const res1 = await pending1;
    assert.strictEqual(res1.url, 'http://127.0.0.1:1800/');

    const inspected = server1.inspect();
    assert.strictEqual(inspected.length, 1, 'Inspected servers should have 1 active entry');
    assert.strictEqual(inspected[0].url, 'http://127.0.0.1:1800/');
    assert.strictEqual(inspected[0].running, true);
    assert.strictEqual(inspected[0].pid, process.pid);
    console.log('✓ previewServer.inspect accurately reports live server URL, PID, and running state');

    // 2. Test fileDelivery.listActiveServers
    const mockApp = { getPath: () => tempDir };
    const workspaces = createWorkspaceManager(mockApp);
    await workspaces.open('task-test-1', tempDir, async () => true);
    fs.writeFileSync(path.join(tempDir, 'index.html'), '<!doctype html><html><body>Test</body></html>');

    const fileDelivery = createFileDelivery(workspaces);
    const delSrv = await fileDelivery.startPreviewServer('task-test-1', tempDir, () => {});
    assert.strictEqual(delSrv.ok, true);

    const activeDel = fileDelivery.listActiveServers();
    assert.strictEqual(activeDel.length, 1);
    assert.strictEqual(activeDel[0].taskId, 'task-test-1');
    assert.strictEqual(activeDel[0].running, true);
    assert.strictEqual(typeof activeDel[0].port, 'number');
    console.log('✓ fileDelivery.listActiveServers correctly reports workspace preview servers');

    fileDelivery.stopAllPreviewServers();
    assert.strictEqual(fileDelivery.listActiveServers().length, 0);
    console.log('✓ fileDelivery.stopAllPreviewServers cleans up active servers');

    console.log('\n✅ All Background Process Grounding tests PASSED!');
  } finally {
    try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch {}
  }
})();
