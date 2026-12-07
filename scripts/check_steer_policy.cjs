const test = require('node:test'), assert = require('node:assert/strict');
const {
  isReportOnlySteer,
  isExplicitCommandStopSteer,
  extractSteerConstraints,
  reconcileSteerContract,
  buildSteerDirectivePayload,
  checkSteerViolation
} = require('../electron/agent/steer-policy.cjs');

test('work followed by a terminal report stays an actionable request', () => {
  for (const request of [
    'Create a premium website. Preview at desktop and mobile, report observed results, and stop.',
    'Build the website, then give a report only.',
    'Please fix the API, test it, summarize the results and stop.',
    'Research the official docs, report the findings and stop.',
    'Inspect the website and give me only a report.',
    'Make at most one targeted correction if needed, report observed results, and stop.',
    'Give a status update, then continue working.',
  ]) assert.equal(isReportOnlySteer(request), false, request);
});

test('immediate report-only steering remains a stop even with prior work mentioned', () => {
  for (const request of [
    'Stop now and give a report only.',
    'Give a report only. No more tools.',
    'Give a report only. Do not do any other work.',
    'I asked you to build a website. Give me a report and stop.',
    'Do not fix anything. Report what happened and stop.',
    'Build a website. Stop now and report the current results.',
    'Fix the website. Do not continue; give a report.',
    'Fix the website. No need to do anything else, just give a report.',
    'Fix the website. Do not do other work. Give a report only.',
  ]) assert.equal(isReportOnlySteer(request), true, request);
});

test('extractSteerConstraints extracts blocked files, deletions, and installs accurately', () => {
  const c1 = extractSteerConstraints("Don't touch App.tsx and avoid editing src/header.css");
  assert.equal(c1.blockedFiles.length, 2);
  assert.ok(c1.blockedFiles.includes('App.tsx'));
  assert.ok(c1.blockedFiles.includes('src/header.css'));

  const c2 = extractSteerConstraints("Stop editing App.tsx, keep config.json as is, and don't delete any files");
  assert.ok(c2.blockedFiles.includes('App.tsx'));
  assert.ok(c2.blockedFiles.includes('config.json'));
  assert.equal(c2.blockDeletions, true);

  const c3 = extractSteerConstraints("Stop! No new packages and leave utils.ts alone");
  assert.ok(c3.blockedFiles.includes('utils.ts'));
  assert.equal(c3.blockInstalls, true);
});

test('reconcileSteerContract updates objective, acceptance, and constraints', () => {
  const initial = {
    objective: 'Build a dashboard',
    acceptance: ['Dashboard shows charts', 'Zero errors'],
    constraints: ['Use TypeScript']
  };
  const reconciled = reconcileSteerContract(initial, "Don't touch styles.css and do not delete any files");

  assert.ok(reconciled.objective.includes('Build a dashboard (Steered:'));
  assert.equal(reconciled.acceptance[0], "Steer Requirement: Don't touch styles.css and do not delete any files");
  assert.ok(reconciled.constraints.includes('Do not touch or modify styles.css'));
  assert.ok(reconciled.constraints.includes('Do not delete any files'));
});

test('buildSteerDirectivePayload builds strict mandate payload with protected files', () => {
  const payload = buildSteerDirectivePayload('Pivot to dark theme', {
    blockedFiles: ['App.tsx'],
    blockDeletions: true,
    blockInstalls: true
  });

  assert.ok(payload.includes('MANDATORY BEHAVIORAL PROTOCOL (ZERO-DRIFT PIVOT)'));
  assert.ok(payload.includes('App.tsx (MUST NOT BE EDITED, OVERWRITTEN, OR DELETED)'));
  assert.ok(payload.includes('FILE DELETIONS PROHIBITED'));
  assert.ok(payload.includes('PACKAGE INSTALLATIONS PROHIBITED'));
});

test('checkSteerViolation blocks protected resource violations at runtime', () => {
  const steerConstraints = {
    blockedFiles: ['App.tsx', 'styles.css'],
    blockDeletions: true,
    blockInstalls: true
  };

  const v1 = checkSteerViolation('write_file', { file: 'C:\\src\\App.tsx' }, steerConstraints);
  assert.ok(v1 && v1.includes('strictly forbidden'));

  const v2 = checkSteerViolation('delete_file', { file: 'temp.txt' }, steerConstraints);
  assert.ok(v2 && v2.includes('File deletion is strictly blocked'));

  const v3 = checkSteerViolation('run_command', { command: 'npm install axios' }, steerConstraints);
  assert.ok(v3 && v3.includes('Package installation is strictly blocked'));

  const v4 = checkSteerViolation('run_command', { command: 'npm test' }, steerConstraints);
  assert.equal(v4, null);
});

test('isExplicitCommandStopSteer distinguishes execution stops from normal code/UI steers', () => {
  for (const text of [
    'Add a cancel button at the end of the form',
    "Don't stop the server, use port 4000",
    'Stop editing App.tsx and leave styles.css intact',
    'Without stopping the build, add a kill switch label',
    'Handle the abort signal edge case at the end of submit()',
  ]) {
    assert.equal(isExplicitCommandStopSteer(text), false, text);
  }
  for (const text of [
    'stop',
    'Cancel now!',
    'Stop the running build',
    'Kill the dev server',
    'Stop now and give a report only.',
  ]) {
    assert.equal(isExplicitCommandStopSteer(text), true, text);
  }
});
