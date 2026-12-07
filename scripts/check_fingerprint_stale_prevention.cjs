const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { fingerprint, summarizeVerification } = require('../electron/agent/verification.cjs');

test('fingerprint: ignores dot-folders, .orvix-* test fixtures, and scratch files from invalidating project fingerprint', () => {
  const store = {
    fingerprintRevision: () => 1,
    capture: () => ({ files: {} }),
    diff: () => ({ before: 'old code', after: 'new code' })
  };

  // 1. Base project changes (production source file modified)
  const baseChanges = [
    { path: 'C:\\Users\\HP\\Desktop\\florianbd\\seller.florianbd.com\\styles\\seller-studio.css', kind: 'modified', directory: false }
  ];
  const baseFingerprint = fingerprint(baseChanges, store, 'task-1');
  assert.ok(baseFingerprint, 'Base fingerprint must be computed');

  // 2. Agent creates test fixture files in .orvix-drawer-verify/
  const changesWithFixture = [
    ...baseChanges,
    { path: 'C:\\Users\\HP\\Desktop\\florianbd\\.orvix-drawer-verify\\check.js', kind: 'created', directory: false },
    { path: 'C:\\Users\\HP\\Desktop\\florianbd\\.orvix-drawer-verify\\build.js', kind: 'created', directory: false },
    { path: 'C:\\Users\\HP\\Desktop\\florianbd\\.orvix-drawer-verify\\drawer-open.html', kind: 'created', directory: false },
    { path: 'C:\\Users\\HP\\Desktop\\florianbd\\scratch\\test.js', kind: 'created', directory: false }
  ];

  const fixtureFingerprint = fingerprint(changesWithFixture, store, 'task-1');

  // Must match exactly! The fixture files must NOT change the project fingerprint!
  assert.equal(
    fixtureFingerprint,
    baseFingerprint,
    'Diagnostic test harnesses and scratch files must NOT alter the project state fingerprint'
  );

  // 3. Verification check recorded with baseFingerprint must stay passed (not stale)
  const checks = [
    {
      phase: 'focused',
      directory: 'C:\\Users\\HP\\Desktop\\florianbd',
      command: 'node check.js',
      label: 'Drawer verification',
      status: 'passed',
      stateFingerprint: baseFingerprint
    }
  ];

  const summary = summarizeVerification(checks, null, true, fixtureFingerprint);
  assert.equal(summary.status, 'passed', 'Verification summary must remain passed, not not_run or stale');
  assert.equal(summary.checks[0].stale, undefined, 'Check must not be marked stale');
});
