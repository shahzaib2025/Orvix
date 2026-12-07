const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { rejectDestructiveProcessKill, resilientWriteFile } = require('../electron/agent/tools.cjs');

test('blocks destructive process termination targeting node, electron, or orvix', () => {
  const dangerous = [
    'taskkill /F /IM node.exe 2>$null; echo done',
    'taskkill /IM node.exe',
    'taskkill /F /T /IM node.exe',
    'taskkill /t /f /im node.exe',
    'taskkill /F /IM "node.exe"',
    'taskkill /F /IM \'node.exe\'',
    'taskkill /F /IM electron.exe',
    'taskkill /F /IM orvix.exe',
    'taskkill /fi "imagename eq node.exe"',
    'Stop-Process -Name node -Force',
    'Stop-Process -ProcessName electron',
    'Stop-Process -ProcessName "node"',
    'Get-Process node | Stop-Process',
    '(Get-Process node).Kill()',
    'killall node',
    'pkill -f node',
    'pkill electron',
    'wmic process where "name=\'node.exe\'" delete',
    `taskkill /PID ${process.pid}`,
    `Stop-Process -Id ${process.pid}`
  ];

  for (const cmd of dangerous) {
    assert.throws(
      () => rejectDestructiveProcessKill(cmd),
      /(?:Terminating host runtime|Terminating Orvix process PID)/,
      `Should have blocked: ${cmd}`
    );
  }
});

test('allows normal commands and process inspection without false positives', () => {
  const safe = [
    'node --check script.js',
    'npm test',
    'npm run build',
    'git status',
    'python -m http.server 3000',
    'taskkill /PID 9999999',
    'Get-Process -Name node',
    'Get-Process'
  ];

  for (const cmd of safe) {
    assert.doesNotThrow(() => rejectDestructiveProcessKill(cmd), `False positive on: ${cmd}`);
  }
});

test('resilientWriteFile succeeds even when open file handles cause renameSync EPERM', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-tool-write-test-'));
  const testFile = path.join(dir, 'script.js');
  fs.writeFileSync(testFile, 'initial content', 'utf8');

  const fd = fs.openSync(testFile, 'r');
  try {
    resilientWriteFile(testFile, 'updated content via tools resilientWriteFile');
    assert.equal(fs.readFileSync(testFile, 'utf8'), 'updated content via tools resilientWriteFile');
  } finally {
    fs.closeSync(fd);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
