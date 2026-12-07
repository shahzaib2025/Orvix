const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createPcMonitorSettings } = require('../electron/pc-monitor-settings.cjs');

test('PC Monitor settings defaults to enabled and supports toggling', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-pc-monitor-test-'));
  const file = path.join(dir, 'pc-monitor-settings.json');
  const states = [];

  const settings = createPcMonitorSettings({
    app: { getPath: () => dir },
    file,
    onStateChange: state => states.push(state),
  });

  assert.equal(settings.isEnabled(), true);
  const initial = settings.getState();
  assert.equal(initial.enabled, true);
  assert.equal(initial.status, 'on');

  // Toggle off
  const turnedOff = await settings.setEnabled(false);
  assert.equal(turnedOff.enabled, false);
  assert.equal(turnedOff.status, 'off');
  assert.equal(settings.isEnabled(), false);
  assert.equal(states.length, 1);
  assert.equal(states[0].enabled, false);

  // Verify persisted on disk
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(data.enabled, false);

  // New instance reads persisted off state
  const restoredSettings = createPcMonitorSettings({
    app: { getPath: () => dir },
    file,
  });
  assert.equal(restoredSettings.isEnabled(), false);
  assert.equal(restoredSettings.getState().status, 'off');

  // Toggle back on
  const turnedOn = await settings.setEnabled(true);
  assert.equal(turnedOn.enabled, true);
  assert.equal(turnedOn.status, 'on');
  assert.equal(settings.isEnabled(), true);

  // Reject non-boolean
  await assert.rejects(() => settings.setEnabled('invalid'), /Choose whether PC Monitor is enabled/);

  // Clean up
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {}
});
