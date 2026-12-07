const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { synthesizeUniversalPlan } = require('./legacy/universal-plan.cjs');
const { createDecisionPlanner } = require('./legacy/decision-planning.cjs');
const { createEvidenceStore } = require('../electron/agent/evidence-store.cjs');
const { createExecutionMapStore } = require('../electron/agent/execution-map.cjs');

test('investigative inquiry: "still it disapeared why?" is recognized as defect with observable requirements', () => {
  const req = 'still it disapeared why?';
  const rawReqs = synthesizeUniversalPlan('execution_requirements', req);
  assert.ok(rawReqs, 'Requirements must be synthesized');
  const reqs = JSON.parse(rawReqs);

  assert.ok(Array.isArray(reqs.requirements), 'Requirements must be an array');
  assert.ok(reqs.requirements.length >= 1 && reqs.requirements.length <= 12, 'Requirements must have 1-12 items');
  assert.match(reqs.requirements[0].text, /surgically resolve issue/i);

  const rawAcceptance = synthesizeUniversalPlan('acceptance_planning', req, `Requirements:\n${JSON.stringify(reqs.requirements)}`);
  assert.ok(rawAcceptance, 'Acceptance must be synthesized');
  const acceptance = JSON.parse(rawAcceptance);
  assert.equal(acceptance.status, 'approved');
  assert.ok(acceptance.criteria.length >= 1, 'Must contain acceptance criteria for the requirements');
});

test('investigative inquiry: "why its still failing ?" generates defect repair requirements', () => {
  const req = 'why its still failing ?';
  const rawReqs = synthesizeUniversalPlan('execution_requirements', req);
  const reqs = JSON.parse(rawReqs);
  assert.ok(reqs.requirements.length >= 1 && reqs.requirements.length <= 12);
});

test('investigative inquiry: "still the car is working but not showing into the screen like its imvisible" generates defect repair requirements', () => {
  const req = 'still the car is working but not showing into the screen like its imvisible';
  const rawReqs = synthesizeUniversalPlan('execution_requirements', req);
  const reqs = JSON.parse(rawReqs);
  assert.ok(reqs.requirements.length >= 1 && reqs.requirements.length <= 12);
});

test('browser task: URL + fill request yields observation requirements, not coding verification', () => {
  const req = 'go to https://www.roboform.com/filling-test-all-fields and fill the form';

  const reqs = JSON.parse(synthesizeUniversalPlan('execution_requirements', req));
  assert.ok(reqs.requirements.some(item => /form fields contain the requested values/i.test(item.text)));
  assert.ok(reqs.requirements.every(item => !item.verification_types.includes('build')));
  assert.ok(reqs.requirements.every(item => !/compiles cleanly|diagnostic and verification check/i.test(item.text)));

  const acceptance = JSON.parse(synthesizeUniversalPlan('acceptance_planning', req, `Requirements:\n${JSON.stringify(reqs.requirements)}`));
  assert.equal(acceptance.status, 'approved');
  assert.ok(acceptance.criteria.every(item => item.method === 'observation'));
});

test('browser task: "Visit the RoboForm website" yields observation requirements without an explicit URL', () => {
  const req = 'Visit the RoboForm website';
  const reqs = JSON.parse(synthesizeUniversalPlan('execution_requirements', req));
  assert.ok(reqs.requirements.every(item => !item.verification_types.includes('build')));
  assert.ok(reqs.requirements.every(item => !/compiles cleanly|diagnostic and verification check/i.test(item.text)));
});

test('browser task: "Go to the RoboForm filling-test page" yields form requirements without a URL', () => {
  const req = 'Go to the RoboForm filling-test page, fill all requested fields, dismiss any cookie banner, verify the values, and leave the form unsubmitted.';
  const reqs = JSON.parse(synthesizeUniversalPlan('execution_requirements', req));
  assert.ok(reqs.requirements.some(item => /form fields contain the requested values/i.test(item.text)));
  assert.ok(reqs.requirements.every(item => !item.verification_types.includes('build')));
  assert.ok(reqs.requirements.every(item => !/compiles cleanly|diagnostic and verification check/i.test(item.text)));
});

test('browser task: read-only multi-tab comparison does not create a form-fill requirement', () => {
  const req = 'Open https://www.roboform.com/ and https://www.roboform.com/filling-test-all-fields in two Orvix browser tabs. Compare their page titles and main headings. Report both URLs and what each page is for. Do not fill, submit, or reset anything.';
  const reqs = JSON.parse(synthesizeUniversalPlan('execution_requirements', req));
  assert.ok(reqs.requirements.some(item => /requested browser page is open/i.test(item.text)));
  assert.ok(reqs.requirements.every(item => !/form fields contain/i.test(item.text)));
  assert.ok(reqs.requirements.every(item => !item.verification_types.includes('build')));
});

test('decision-planner: browser task preflight uses observable browser criteria without compile checks', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-browser-plan-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const app = { getPath: () => root };
  const evidence = createEvidenceStore(app);
  const execution = createExecutionMapStore(app, evidence);
  const objective = 'go to https://www.roboform.com/filling-test-all-fields and fill the form';
  execution.ensure('task-browser', 'req-browser', objective, 'Full access');

  const planner = createDecisionPlanner({
    execution,
    evidence,
    taskId: 'task-browser',
    requestId: 'req-browser',
    signal: new AbortController().signal,
    publish() {},
    review: async (purpose, prompt) => {
      const synthetic = synthesizeUniversalPlan(purpose, objective, prompt);
      if (synthetic) return synthetic;
      return JSON.stringify({ status: 'approved', criteria: [], missingRequirements: [] });
    }
  });

  const preflight = await planner.preflight({ files: [] });
  assert.equal(preflight.status, 'approved');
  const state = execution.read('task-browser', 'req-browser');
  assert.ok(state.requirements.every(item => !item.verificationTypes.includes('build')));
  assert.ok(state.requirements.some(item => /form fields contain the requested values/i.test(item.text)));
  assert.ok(state.acceptance.criteria.every(item => item.method === 'observation'));
});

test('decision-planner: preflight gracefully succeeds when processing investigative defect inquiries without lockout', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-defect-plan-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const app = { getPath: () => root };
  const evidence = createEvidenceStore(app);
  const execution = createExecutionMapStore(app, evidence);
  const objective = 'still it disapeared why?';

  execution.ensure('task-1', 'req-1', objective, 'Full access');

  const planner = createDecisionPlanner({
    execution,
    evidence,
    taskId: 'task-1',
    requestId: 'req-1',
    signal: new AbortController().signal,
    publish() {},
    review: async (purpose, prompt) => {
      const synthetic = synthesizeUniversalPlan(purpose, objective, prompt);
      if (synthetic) return synthetic;
      return JSON.stringify({ status: 'approved', criteria: [], missingRequirements: [] });
    }
  });

  const preflightResult = await planner.preflight({ files: [] });
  assert.equal(preflightResult.status, 'approved', 'Preflight must be approved without acceptance unavailable error');
  const storedAcceptance = execution.read('task-1', 'req-1').acceptance;
  assert.ok(storedAcceptance.criteria.length >= 1, 'Criteria must cover the synthesized requirements');
});
