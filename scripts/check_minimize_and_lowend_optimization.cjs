const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('electron main: backgroundThrottling is disabled for continuous background task streaming', () => {
  const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'electron', 'main.cjs'), 'utf8');
  assert.match(mainSrc, /backgroundThrottling:\s*false/);
});

test('electron main: does not wipe session cache on minimize or hide', () => {
  const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'electron', 'main.cjs'), 'utf8');
  // window.on('minimize') should not call compactIdleMemory
  assert.doesNotMatch(mainSrc, /window\.on\(\s*['"]minimize['"]\s*,\s*\(\)\s*=>\s*compactIdleMemory/);
  assert.doesNotMatch(mainSrc, /window\.on\(\s*['"]hide['"]\s*,\s*\(\)\s*=>\s*compactIdleMemory/);
  // compactIdleMemory should not clear session cache
  assert.doesNotMatch(mainSrc, /session\.defaultSession\.clearCache/);
});

test('electron main: configures low-end memory limits and renderer process pooling', () => {
  const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'electron', 'main.cjs'), 'utf8');
  assert.match(mainSrc, /renderer-process-limit/);
  assert.match(mainSrc, /max-old-space-size/);
  assert.match(mainSrc, /optimize_for_size/);
});

test('renderer: AgentDashboard drains streams, tools, and progress continuously when document is hidden', () => {
  const dashboardSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'AgentDashboard.tsx'), 'utf8');
  
  // Verify document.hidden fallback exists for stream
  assert.match(dashboardSrc, /document\.hidden[\s\S]*?setTimeout\(flushStreamBatch/);
  
  // Verify document.hidden fallback exists for progress
  assert.match(dashboardSrc, /document\.hidden[\s\S]*?setTimeout\(flushProgressBatch/);
  
  // Verify document.hidden fallback exists for tool
  assert.match(dashboardSrc, /document\.hidden[\s\S]*?setTimeout\(flushToolBatch/);

  // Verify visibilitychange listener instantly flushes when restored
  assert.match(dashboardSrc, /visibilitychange[\s\S]*?flushStreamBatch\(\)[\s\S]*?flushProgressBatch\(\)[\s\S]*?flushToolBatch\(\)/);
});

test('electron main: startDesktopActivityMonitor is state-transition based and compacts idle memory at 30s', () => {
  const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'electron', 'main.cjs'), 'utf8');
  assert.match(mainSrc, /wasSystemIdle/);
  assert.match(mainSrc, /idleTime\s*>=\s*30\s*&&\s*!memoryCompactedInIdle/);
  assert.match(mainSrc, /compactIdleMemory\(\)/);
});
