const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { searchContent } = require('../electron/agent/code-navigation.cjs');
const { createWorkspaceBrowser } = require('../electron/agent/workspace-browser.cjs');
const { isReadOnlyCommand } = require('../electron/agent/read-only-command.cjs');
const { ensureValidJsonArguments, messagesFor } = require('../electron/agent/model-client.cjs');
const { tryParsePartialJson } = require('../electron/agent/engine.cjs');
const { shouldUsePowerShell, normalizeCmdCommand } = require('../electron/agent/tools.cjs');

test('searchContent handles single file path as directory target without spawn ENOENT', async t => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-test-search-'));
  t.after(() => { fs.rmSync(tmpDir, { recursive: true, force: true }); });

  const testFile = path.join(tmpDir, 'style.css');
  fs.writeFileSync(testFile, '.sidebar { color: green; }\n.header { font-size: 16px; }', 'utf8');

  const mockWorkspaces = {
    assert: (_taskId, val) => val,
  };

  // Searching using the file itself as the target (the exact thing that caused ENOENT in the log)
  const resultJson = await searchContent(testFile, 'sidebar', false, mockWorkspaces, 'task-1', new AbortController().signal);
  const result = JSON.parse(resultJson);

  assert.ok(Array.isArray(result.results), 'Results should be an array');
  assert.equal(result.results.length, 1, 'Should find 1 match for sidebar');
  assert.equal(result.results[0].line, 1);
  assert.match(result.results[0].text, /sidebar/);
});

test('workspaceBrowser.read returns isDirectory: true without throwing when target is a folder', async t => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-test-ws-'));
  t.after(() => { fs.rmSync(tmpDir, { recursive: true, force: true }); });

  const mockWorkspaces = {
    assert: (_taskId, val) => val,
  };

  const browser = createWorkspaceBrowser(mockWorkspaces);
  const result = await browser.read('task-1', tmpDir);

  assert.equal(result.isDirectory, true, 'Must identify folder as directory');
  assert.equal(result.content, null);
});

test('isReadOnlyCommand correctly detects Select-String and inspection commands', () => {
  assert.equal(isReadOnlyCommand('Select-String -Path style.css -Pattern "sidebar"'), true);
  assert.equal(isReadOnlyCommand('php -v'), true);
  assert.equal(isReadOnlyCommand('where php'), true);
  assert.equal(isReadOnlyCommand('Get-Content index.php'), true);
  assert.equal(isReadOnlyCommand('cat style.css'), true);
  assert.equal(isReadOnlyCommand('rm -rf folder'), false);
  assert.equal(isReadOnlyCommand('npm install express'), false);
});

test('ensureValidJsonArguments heals truncated/malformed tool call arguments without throwing', () => {
  // 1. Valid JSON passes through intact
  assert.equal(ensureValidJsonArguments('{"key": "value"}'), '{"key": "value"}');

  // 2. Truncated string with open quote and brace gets closed
  const truncated1 = '{"summary":"Draft options for you';
  const healed1 = ensureValidJsonArguments(truncated1);
  assert.doesNotThrow(() => JSON.parse(healed1));
  const parsed1 = JSON.parse(healed1);
  assert.equal(parsed1.summary, 'Draft options for you');

  // 3. Truncated nested structure
  const truncated2 = '{"options":[{"title":"Option A","desc":"Clean minimalist';
  const healed2 = ensureValidJsonArguments(truncated2);
  assert.doesNotThrow(() => JSON.parse(healed2));

  // 4. Completely invalid or empty arguments fall back to valid JSON
  const invalid = ensureValidJsonArguments('!!!not json at all!!!');
  assert.doesNotThrow(() => JSON.parse(invalid));

  // 5. Undefined or empty string returns empty object
  assert.equal(ensureValidJsonArguments(''), '{}');
  assert.equal(ensureValidJsonArguments(null), '{}');
});

test('tryParsePartialJson recovers structured arguments even when JSON stream cuts off', () => {
  const partial = '{"action":"set_design_brief","theme":"dark-glass","ratio":1.5';
  const parsed = tryParsePartialJson(partial);
  assert.equal(parsed.action, 'set_design_brief');
  assert.equal(parsed.theme, 'dark-glass');
  assert.equal(parsed.ratio, 1.5);
});

test('shouldUsePowerShell and normalizeCmdCommand run standard CLI commands in cmd.exe without .NET CLR overhead', () => {
  if (process.platform === 'win32') {
    // 1. Single quotes in standard commands MUST NOT elevate to PowerShell
    assert.equal(shouldUsePowerShell("git commit -m 'feat: update styling'"), false);
    assert.equal(shouldUsePowerShell("npm test -- -t 'homepage'"), false);
    assert.equal(shouldUsePowerShell("node -e 'console.log(1 + 2)'"), false);
    assert.equal(shouldUsePowerShell("git log -n 1 --format='%h - %s'"), false);

    // 2. Genuine PowerShell syntax and cmdlets MUST elevate to PowerShell
    assert.equal(shouldUsePowerShell('Get-Process | Select-Object -First 5'), true);
    assert.equal(shouldUsePowerShell('Test-Path C:\\Windows'), true);
    assert.equal(shouldUsePowerShell('$ProgressPreference = "SilentlyContinue"'), true);
    assert.equal(shouldUsePowerShell('powershell -Command "dir"'), true);
    assert.equal(shouldUsePowerShell('./run-setup.ps1'), true);
    assert.equal(shouldUsePowerShell('node script.cjs 2>&1 | Out-String -Width 200'), true);
    assert.equal(shouldUsePowerShell('node script.cjs | Select-String -Pattern "PASS"'), true);

    // 3. normalizeCmdCommand converts single-quoted args into valid double-quoted cmd.exe args
    assert.equal(normalizeCmdCommand("git commit -m 'feat: update'"), 'git commit -m "feat: update"');
    assert.equal(normalizeCmdCommand("npm test -- -t 'my test'"), 'npm test -- -t "my test"');
  }
});
