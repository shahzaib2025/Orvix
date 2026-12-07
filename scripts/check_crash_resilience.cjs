const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('crash diagnostics and event shielding verification', async (t) => {
  await t.test('main.cjs defines uncaught exception and unhandled rejection guards', () => {
    const mainContent = fs.readFileSync(path.join(__dirname, '..', 'electron', 'main.cjs'), 'utf8');
    assert.ok(mainContent.includes("process.on('uncaughtException'"), 'Should handle uncaughtException');
    assert.ok(mainContent.includes("process.on('unhandledRejection'"), 'Should handle unhandledRejection');
    assert.ok(mainContent.includes("appendCrashLog"), 'Should have appendCrashLog function');
    assert.ok(/--max-old-space-size=(?:2048|4096)/.test(mainContent), 'Should allocate at least 2048 MB memory for V8');
  });

  await t.test('render-process-gone handles abnormal exits and attempts recovery', () => {
    const mainContent = fs.readFileSync(path.join(__dirname, '..', 'electron', 'main.cjs'), 'utf8');
    assert.ok(mainContent.includes("render-process-gone"), 'Should listen for render-process-gone');
    assert.ok(mainContent.includes("crashed', 'oom', 'abnormal-exit"), 'Should handle oom and crash reasons');
  });

  await t.test('engine.cjs safely dispatches events without throwing into execution loop', () => {
    const engineContent = fs.readFileSync(path.join(__dirname, '..', 'electron', 'agent', 'engine.cjs'), 'utf8');
    assert.ok(engineContent.includes("function createAgentEngine(app, credentials, rawSend"), 'Should wrap rawSend');
    assert.ok(engineContent.includes("rawSend(event)"), 'Should invoke rawSend safely');
  });

  await t.test('start.bat differentiates setup/build failure from runtime exit', () => {
    const batContent = fs.readFileSync(path.join(__dirname, '..', 'start.bat'), 'utf8');
    assert.ok(batContent.includes(":failed_setup"), 'Should have :failed_setup label');
    assert.ok(batContent.includes(":failed_runtime"), 'Should have :failed_runtime label');
    assert.ok(batContent.includes("crash-diagnostics.log"), 'Should reference crash-diagnostics.log');
  });
});
