const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createEvidenceStore } = require('../electron/agent/evidence-store.cjs');
const { createExecutionMapStore } = require('../electron/agent/execution-map.cjs');

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-requirement-kinds-'));
  const app = { getPath: () => root };
  const evidence = createEvidenceStore(app);
  return { app, evidence, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

test('a source-only focused check cannot satisfy an integration requirement', () => {
  const f = fixture();
  try {
    const map = createExecutionMapStore(f.app, f.evidence);
    map.ensure('task', 'turn', 'First entry creates its table', 'Full access');
    map.update('task', 'turn', {
      replace_initial_goal: true,
      requirements: [{ id: 'r-db', text: 'First entry creates the students table and row', verification_types: ['integration'] }],
    });
    const focused = f.evidence.record('task', 'turn', {
      kind: 'verification', name: 'verify_work', phase: 'focused', status: 'passed',
      requirementIds: ['r-db'], stateFingerprint: 'current', command: 'php -l db.php',
    }, 'syntax ok');
    map.observe('task', 'turn', focused);
    assert.notEqual(map.view('task', 'turn', 'current').requirements.find(item => item.id === 'r-db').status, 'verified');

    const integration = f.evidence.record('task', 'turn', {
      kind: 'verification', name: 'verify_work', phase: 'integration', status: 'passed',
      requirementIds: ['r-db'], stateFingerprint: 'current', command: 'php probe.php',
    }, 'table and row observed');
    map.observe('task', 'turn', integration);
    assert.equal(map.view('task', 'turn', 'current').requirements.find(item => item.id === 'r-db').status, 'verified');
  } finally {
    f.cleanup();
  }
});

test('requirement kinds are accepted by the execution map', () => {
  const f = fixture();
  try {
    const map = createExecutionMapStore(f.app, f.evidence);
    map.ensure('task', 'turn', 'Database delivery', 'Full access');
    map.update('task', 'turn', {
      replace_initial_goal: true,
      requirements: [
        { id: 'r-integration', text: 'Real database round trip', verification_types: ['integration'] },
        { id: 'r-environment', text: 'Required PHP driver exists', verification_types: ['environment'] },
        { id: 'r-delivery', text: 'Upload package is clean', verification_types: ['delivery'] },
      ],
    });
    const types = map.view('task', 'turn', 'current').requirements.map(item => item.verificationTypes[0]);
    assert.deepEqual(types, ['integration', 'environment', 'delivery']);
  } finally {
    f.cleanup();
  }
});
