const assert = require('node:assert');
const path = require('node:path');
const fs = require('node:fs');
const { createTools } = require('../electron/agent/tools.cjs');
const { createWorkspaceManager } = require('../electron/agent/workspace-manager.cjs');
const { createChangeStore } = require('../electron/agent/change-store.cjs');

console.log('--- Testing Granular Background Command Cancellation Flow ---');

const scratch = path.join(__dirname, '..', 'scratch');
fs.mkdirSync(scratch, { recursive: true });
const tempDir = fs.mkdtempSync(path.join(scratch, 'orvix-cmd-cancel-test-'));

(async () => {
  try {
    const taskId = 'test-cancel-task';
    const controller = new AbortController();
    const mockApp = { getPath: () => tempDir };
    const workspaces = createWorkspaceManager(mockApp);
    await workspaces.open(taskId, tempDir, async () => true);
    const changes = createChangeStore(mockApp);
    const sandbox = { run: async () => 'sandbox' };

    let lastEmitted = null;
    const emit = event => { lastEmitted = event; };

    const tools = createTools(
      changes,
      workspaces,
      sandbox,
      taskId,
      controller.signal,
      async () => true,
      async () => true,
      emit,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      'Full access'
    );

    assert.strictEqual(typeof tools.cancelCommand, 'function', 'tools must export cancelCommand');

    // Launch a 30-second long command
    const callId = 'test-call-12345';
    const commandPromise = tools.call(
      'run_command',
      { command: 'Start-Sleep -Seconds 30', directory: tempDir },
      true,
      { callId, name: 'run_command', detail: 'Start-Sleep -Seconds 30', startedAt: Date.now() }
    );

    // Give the process a moment to spawn and register
    setTimeout(() => {
      console.log('Cancelling command from Background Commands...');
      const cancelled = tools.cancelCommand(callId);
      assert.strictEqual(cancelled, true, 'cancelCommand must find and cancel active command');
    }, 400);

    const startTime = Date.now();
    const output = await commandPromise;
    const elapsed = Date.now() - startTime;
    console.log(`Command terminated in ${elapsed}ms (far before 30 seconds)`);
    assert.ok(elapsed < 10000, `Command should be cancelled quickly, took ${elapsed}ms`);
    assert.ok(output.includes('Exit 130'), 'Output must have exit code 130');
    assert.ok(output.includes('[Command was cancelled by user from Background Commands]'), 'Output must contain cancellation notice for the AI model');
    assert.ok(output.includes('Start-Sleep -Seconds 30'), 'Output should cite the cancelled command');
    assert.strictEqual(controller.signal.aborted, false, 'The parent agent turn signal must NOT be aborted');

    console.log('✓ Command was terminated cleanly via taskkill without crashing the session');
    console.log('✓ AI model context received the cancellation message with exit code 130');
    console.log('✓ Parent agent turn signal remains healthy and active');

    console.log('\n✅ All Background Command Cancellation tests PASSED successfully!');
  } catch (err) {
    console.error('❌ Test failed with error:', err);
    process.exit(1);
  } finally {
    try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch {}
  }
})();
