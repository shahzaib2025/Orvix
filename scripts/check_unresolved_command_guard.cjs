const test = require('node:test');
const assert = require('node:assert/strict');
const {
  normalizeCommandFamily,
  isBenignDiscoveryCommand,
  findUnresolvedCommandFailures
} = require('../electron/agent/verification.cjs');
const { auditReply, removeUnsupportedClaims } = require('./claim-audit.cjs');

test('normalizeCommandFamily correctly identifies command families', () => {
  assert.equal(
    normalizeCommandFamily('node C:\\Users\\HP\\Desktop\\Orvix-Project-v2\\node_modules\\oxlint\\bin\\oxlint -D correctness --threads=1 js/main.js'),
    'tool:oxlint'
  );
  assert.equal(
    normalizeCommandFamily('node tools/check-structure.js'),
    'script:check-structure.js'
  );
  assert.equal(
    normalizeCommandFamily('node --check js/main.js'),
    'script:main.js'
  );
  assert.equal(
    normalizeCommandFamily('npm test'),
    'pkg:test'
  );
  assert.equal(
    normalizeCommandFamily('npx tsc --noEmit'),
    'tool:tsc'
  );
});

test('isBenignDiscoveryCommand distinguishes benign lookups from tests/linters', () => {
  assert.equal(isBenignDiscoveryCommand('grep -r "test" .'), true);
  assert.equal(isBenignDiscoveryCommand('which python'), true);
  assert.equal(isBenignDiscoveryCommand('where git'), true);
  assert.equal(isBenignDiscoveryCommand('git status'), true);

  assert.equal(isBenignDiscoveryCommand('oxlint -D correctness'), false);
  assert.equal(isBenignDiscoveryCommand('node tools/sweep.js'), false);
  assert.equal(isBenignDiscoveryCommand('npm test'), false);
  assert.equal(isBenignDiscoveryCommand('node web-runtime-check.cjs'), false);
});

test('findUnresolvedCommandFailures detects unhealed command failures', () => {
  // Scenario matching the user's run:
  const toolOutcomes = [
    { name: 'run_command', command: 'node --check js/main.js', status: 'completed', exitCode: 0 },
    { name: 'run_command', command: 'node --check js/pages.js', status: 'completed', exitCode: 0 },
    { name: 'run_command', command: 'node tools/check-structure.js', status: 'completed', exitCode: 0 },
    { name: 'run_command', command: 'node tools/drive.js', status: 'completed', exitCode: 0 },
    { name: 'run_command', command: 'node tools/sweep.js', status: 'completed', exitCode: 0 },
    { name: 'run_command', command: 'node C:\\path\\to\\oxlint -D correctness js/main.js', status: 'failed', exitCode: 1, reason: '15 errors' },
    { name: 'run_command', command: 'node web-runtime-check.cjs --dir .', status: 'completed', exitCode: 0 }
  ];

  const unresolved = findUnresolvedCommandFailures(toolOutcomes);
  assert.equal(unresolved.length, 1);
  assert.equal(unresolved[0].family, 'tool:oxlint');
  assert.equal(unresolved[0].exitCode, 1);
});

test('findUnresolvedCommandFailures marks commands as resolved when successfully re-run', () => {
  const toolOutcomes = [
    { name: 'run_command', command: 'node C:\\path\\to\\oxlint -D correctness js/main.js', status: 'failed', exitCode: 1, reason: '15 errors' },
    { name: 'run_command', command: 'node web-runtime-check.cjs --dir .', status: 'completed', exitCode: 0 },
    // Agent heals the code and re-runs oxlint:
    { name: 'run_command', command: 'node C:\\path\\to\\oxlint -D correctness js/main.js js/pages.js', status: 'completed', exitCode: 0 }
  ];

  const unresolved = findUnresolvedCommandFailures(toolOutcomes);
  assert.equal(unresolved.length, 0);
});

test('auditReply and removeUnsupportedClaims strip "Everything passes" when unresolved failures exist', () => {
  const verificationWithFailure = {
    checks: [],
    unresolvedFailures: [{ family: 'tool:oxlint', exitCode: 1 }]
  };

  const replyText = "Everything passes.\nUpdating the README to document the shared smooth-scroll layer.";
  const issues = auditReply(replyText, verificationWithFailure, true);
  assert.ok(issues.length > 0);
  assert.ok(issues.some(i => i.includes('passing-check claim is unsupported')));

  const cleaned = removeUnsupportedClaims(replyText, verificationWithFailure, true);
  assert.equal(cleaned, "Updating the README to document the shared smooth-scroll layer.");
});
