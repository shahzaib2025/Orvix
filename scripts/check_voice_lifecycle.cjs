const test = require('node:test');
const assert = require('node:assert/strict');
const { startVoiceService, stopVoiceService, checkVoiceHealth } = require('../electron/voice-service.cjs');

test('Voice Daemon lifecycle: boots on-demand, serves health, and stops cleanly', async () => {
  // 1. Ensure initially stopped
  await stopVoiceService();
  const initial = await checkVoiceHealth(600);
  assert.equal(initial.ok, false, 'Voice daemon must be stopped by default');

  // 2. Start voice service
  const started = await startVoiceService();
  assert.equal(started.running, true);
  assert.equal(typeof started.pid, 'number');

  // 3. Verify health probe
  const health = await checkVoiceHealth(800);
  assert.equal(health.ok, true);
  assert.equal(health.data?.daemon, 'orvix-voice');
  assert.equal(health.data?.status, 'ready');

  // 4. Stop voice service
  const stopped = await stopVoiceService();
  assert.equal(stopped.stopped, true);

  // 5. Verify stopped
  const finalHealth = await checkVoiceHealth(600);
  assert.equal(finalHealth.ok, false, 'Voice daemon must be completely stopped after teardown');
});
