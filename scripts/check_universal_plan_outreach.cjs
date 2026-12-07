const test = require('node:test');
const assert = require('node:assert/strict');
const { synthesizeUniversalPlan } = require('./legacy/universal-plan.cjs');

test('universal plan execution requirements and acceptance planning support outreach', () => {
  const req = 'Send whatsapp message to cafe owners';
  const rawReqs = synthesizeUniversalPlan('execution_requirements', req);
  const reqs = JSON.parse(rawReqs);
  assert.ok(Array.isArray(reqs.requirements));
  assert.match(reqs.requirements[0].text, /outreach copy/i);

  const rawAcceptance = synthesizeUniversalPlan('acceptance_planning', req);
  const acceptance = JSON.parse(rawAcceptance);
  assert.equal(acceptance.status, 'approved');
  assert.ok(acceptance.criteria.length >= 2);
});
