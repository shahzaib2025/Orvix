const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const nav = require('../electron/agent/code-navigation.cjs');
const { listWorkspaceFiles } = require('../electron/agent/project-map.cjs');

function fixture(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-rg-'));
  fs.writeFileSync(path.join(directory, 'sample.txt'), 'alpha\nneedle\nomega\n');
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return directory;
}

test('the bundled ripgrep binary executes instead of crashing', async () => {
  const { rgPath } = await import('@vscode/ripgrep');
  const version = execFileSync(rgPath, ['--version'], { encoding: 'utf8', windowsHide: true });
  assert.match(version, /ripgrep \d+\.\d+\.\d+/);
});

test('agent content and file search work through the bundled ripgrep', async t => {
  const directory = fixture(t);
  const controller = new AbortController();
  const workspaces = { assert: () => true };
  const result = JSON.parse(await nav.searchContent(directory, 'needle', false, workspaces, 'fixture', controller.signal));
  assert.equal(result.results.length, 1);
  assert.match(result.results[0].text, /needle/);

  const files = await listWorkspaceFiles(directory, controller.signal);
  assert.deepEqual(files.map(file => path.basename(file)), ['sample.txt']);
});
