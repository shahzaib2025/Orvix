const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createPetSettings } = require('../electron/pet-settings.cjs');

console.log('--- Testing Pet Settings Engine ---');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-pet-settings-test-'));
const settingsFile = path.join(tempDir, 'pet-settings.json');

try {
  let petOpened = false;
  let petClosed = false;
  let lastNotifiedState = null;

  const mockApp = { getPath: () => tempDir };

  // 1. Initial State (no file exists yet) -> Defaults to enabled: true
  const manager = createPetSettings({
    app: mockApp,
    file: settingsFile,
    openPet: () => { petOpened = true; },
    closePet: () => { petClosed = true; },
    onStateChange: state => { lastNotifiedState = state; },
  });

  const initialState = manager.getState();
  assert.strictEqual(initialState.enabled, true, 'Default enabled should be true');
  assert.strictEqual(initialState.status, 'on', 'Default status should be on');
  assert.strictEqual(manager.isEnabled(), true);
  console.log('✓ Initial state defaults to enabled: true, status: on');

  // 2. Turning Pet OFF
  petClosed = false;
  lastNotifiedState = null;
  const offPromise = manager.setEnabled(false);

  offPromise.then(offState => {
    assert.strictEqual(offState.enabled, false);
    assert.strictEqual(offState.status, 'off');
    assert.strictEqual(manager.isEnabled(), false);
    assert.strictEqual(petClosed, true, 'closePet() should have been called');
    assert.strictEqual(lastNotifiedState?.enabled, false, 'onStateChange should notify with enabled: false');

    // Verify written to disk
    assert.ok(fs.existsSync(settingsFile), 'pet-settings.json must exist');
    const diskContent = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
    assert.strictEqual(diskContent.enabled, false);
    console.log('✓ setEnabled(false) closes pet window, persists false to disk, and emits change event');

    // 3. Persistent reload across restarts
    const reloadedManager = createPetSettings({
      app: mockApp,
      file: settingsFile,
    });
    assert.strictEqual(reloadedManager.isEnabled(), false, 'Should remember enabled: false on reload');
    assert.strictEqual(reloadedManager.getState().status, 'off');
    console.log('✓ Reopening/reloading remembers enabled: false from disk');

    // 4. Turning Pet back ON
    petOpened = false;
    lastNotifiedState = null;
    return manager.setEnabled(true).then(onState => {
      assert.strictEqual(onState.enabled, true);
      assert.strictEqual(onState.status, 'on');
      assert.strictEqual(manager.isEnabled(), true);
      assert.strictEqual(petOpened, true, 'openPet() should have been called');
      assert.strictEqual(lastNotifiedState?.enabled, true, 'onStateChange should notify with enabled: true');

      const reloadedContent = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
      assert.strictEqual(reloadedContent.enabled, true);
      console.log('✓ setEnabled(true) opens pet window, persists true to disk, and emits change event');

      console.log('\n✅ All Pet Settings tests PASSED successfully!');
    });
  }).catch(err => {
    console.error('❌ Pet Settings test failed:', err);
    process.exit(1);
  });

} finally {
  // tempDir cleaned up on process exit or in test teardown
  process.on('exit', () => {
    try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch {}
  });
}
