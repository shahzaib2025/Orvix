const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const path = require('node:path');

// These packages are large and only needed after a specific operation starts.
// Keep them out of the main-process module graph so app launch stays light.
const deferred = [
  '/node_modules/typescript/',
  '/node_modules/@google/genai/',
  '/node_modules/@babel/parser/',
];

test('agent engine startup does not load the heavy on-demand toolchains', () => {
  const root = path.join(__dirname, '..');
  const script = `
    const path = require('node:path');
    const root = ${JSON.stringify(root)};
    require(path.join(root, 'electron/agent/engine.cjs'));
    require(path.join(root, 'electron/live-auth.cjs'));
    require(path.join(root, 'electron/fast-worker.cjs'));
    require(path.join(root, 'electron/fast-grounding.cjs'));
    const loaded = Object.keys(require.cache).map(file => file.replace(/\\\\/g, '/'));
    const deferred = ${JSON.stringify(deferred)};
    const found = deferred.flatMap(marker => loaded.filter(file => file.includes(marker)).map(file => marker + ' -> ' + file));
    if (found.length) {
      console.error(found.join('\\n'));
      process.exit(1);
    }
  `;
  assert.doesNotThrow(() => execFileSync(process.execPath, ['-e', script], { cwd: root, encoding: 'utf8', stdio: 'pipe' }));
});
