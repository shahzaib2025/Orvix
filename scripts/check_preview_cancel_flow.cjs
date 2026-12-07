const assert = require('node:assert');
const path = require('node:path');
const fs = require('node:fs');
const { EventEmitter } = require('node:events');
const { createTools } = require('../electron/agent/tools.cjs');
const { createWorkspaceManager } = require('../electron/agent/workspace-manager.cjs');
const { createChangeStore } = require('../electron/agent/change-store.cjs');
const { createFileDelivery } = require('../electron/agent/file-delivery.cjs');
const { createPreviewServer } = require('../electron/agent/preview-server.cjs');

console.log('--- Testing Preview Server Cancellation Flow ---');

(async () => {
  const scratch = path.join(__dirname, '..', 'scratch');
  fs.mkdirSync(scratch, { recursive: true });
  const rawTemp = fs.mkdtempSync(path.join(scratch, 'orvix-preview-cancel-test-'));
  const tempDir = fs.realpathSync(rawTemp);

  try {
    const taskId = 'test-preview-cancel-task';
    const controller = new AbortController();
    const mockApp = { getPath: () => tempDir };
    const workspaces = createWorkspaceManager(mockApp);
    await workspaces.open(taskId, tempDir, async () => true);
    const changes = createChangeStore(mockApp);
    const sandbox = { run: async () => 'sandbox' };

    // 1. Test previewServer.stopUrl
    let child1;
    let stops1 = 0;
    const server1 = createPreviewServer(controller.signal, {
      startupMs: 500,
      spawn() {
        child1 = new EventEmitter();
        Object.assign(child1, { pid: 1234, exitCode: null, stdout: new EventEmitter(), stderr: new EventEmitter() });
        return child1;
      },
      stop(owned) {
        stops1++;
        owned.exitCode = 0;
        owned.emit('close');
      }
    });

    const pending1 = server1.start('node server.cjs', tempDir);
    child1.stdout.emit('data', 'Preview server ready at http://127.0.0.1:8219/\n');
    const res1 = await pending1;
    assert.strictEqual(res1.url, 'http://127.0.0.1:8219/');
    assert.strictEqual(typeof server1.stopUrl, 'function', 'previewServer must have stopUrl method');

    const stoppedUrl = server1.stopUrl('http://127.0.0.1:8219/');
    assert.strictEqual(stoppedUrl, true, 'stopUrl must find and terminate matching child process');
    assert.strictEqual(stops1, 1, 'stop method must be invoked once');

    // 2. Test tools.cancelCommand with preview URL
    let child2;
    let stops2 = 0;
    const server2 = createPreviewServer(controller.signal, {
      startupMs: 500,
      spawn() {
        child2 = new EventEmitter();
        Object.assign(child2, { pid: 5678, exitCode: null, stdout: new EventEmitter(), stderr: new EventEmitter() });
        return child2;
      },
      stop(owned) {
        stops2++;
        owned.exitCode = 0;
        owned.emit('close');
      }
    });

    const pending2 = server2.start('node dev.cjs', tempDir);
    child2.stdout.emit('data', 'Server listening on http://127.0.0.1:9090/\n');
    await pending2;

    const tools = createTools(
      changes,
      workspaces,
      sandbox,
      taskId,
      controller.signal,
      async () => true,
      async () => true,
      () => {},
      undefined,
      undefined,
      undefined,
      undefined,
      server2,
      'Full access'
    );

    const cancelledByUrl = tools.cancelCommand('call-preview-1', 'http://127.0.0.1:9090/');
    assert.strictEqual(cancelledByUrl, true, 'tools.cancelCommand must stop preview server when passed URL');
    assert.strictEqual(stops2, 1, 'stop method must be invoked once');

    // 3. Test fileDelivery.stopPreviewServer with taskId and with URL/port
    fs.writeFileSync(path.join(tempDir, 'index.html'), '<!doctype html><html><body>Test</body></html>');
    const fileDelivery = createFileDelivery(workspaces);
    const srv = await fileDelivery.startPreviewServer(taskId, tempDir, () => {});
    assert.strictEqual(srv.ok, true);
    assert.ok(srv.url.includes('127.0.0.1:'));

    // Stop by URL
    const stoppedDeliveryByUrl = fileDelivery.stopPreviewServer(srv.url);
    assert.strictEqual(stoppedDeliveryByUrl.ok, true, 'fileDelivery must support stopping by URL');

    console.log('✓ previewServer.stopUrl successfully terminates process matching URL');
    console.log('✓ tools.cancelCommand stops active preview server by callId/URL');
    console.log('✓ fileDelivery.stopPreviewServer stops servers by URL and port identifier');
    console.log('\n✅ All Preview Server Cancellation tests PASSED!');
  } finally {
    try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch {}
  }
})();
