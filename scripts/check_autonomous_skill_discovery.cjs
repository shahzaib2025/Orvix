const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { prepareTaskSkills, selectTaskSkills } = require('../electron/agent/task-skill-router.cjs');
const { createSkillPolicy } = require('../electron/agent/skill-policy.cjs');
const { designExecutionInstructions } = require('../electron/agent/design-review.cjs');
const { fastSyntaxCheck } = require('../electron/agent/verification.cjs');

test('autonomous JIT skill loading: standard turns do not pre-dump skills into prompt text', () => {
  const events = [];
  const policy = createSkillPolicy('normal', 'Build a modern responsive landing page for an architecture studio.');
  const result = prepareTaskSkills({
    request: 'Build a modern responsive landing page for an architecture studio.',
    designProfile: 'normal',
    policy,
    evidence: { record: () => ({ id: 'ev-1' }) },
    taskId: 'test-task',
    requestId: 'req-1',
    emit: event => events.push(event)
  });

  // Verify no skills are pre-dumped into prompt text
  assert.equal(result.loaded.length, 0, 'No skills should be pre-loaded by heuristic push on a standard turn');
  assert.equal(result.text, '', 'Prepared prompt text must be empty so model context remains lean');

  // Verify zero synthetic tool emission events at turn 0
  const syntheticToolEvents = events.filter(e => e.type === 'tool' && e.name === 'read_agent_skill');
  assert.equal(syntheticToolEvents.length, 0, 'Zero fake read_agent_skill tool calls must be emitted');
});

test('autonomous JIT skill loading: explicit skill requests are honored', () => {
  const events = [];
  const policy = createSkillPolicy('normal', 'Build a 3D interactive model using the threejs skill', { explicitIds: ['threejs'] }, { resume: true });
  const result = prepareTaskSkills({
    request: 'Build a 3D interactive model using the threejs skill',
    designProfile: 'normal',
    policy,
    evidence: { record: () => ({ id: 'ev-2' }) },
    taskId: 'test-task-2',
    requestId: 'req-2',
    emit: event => events.push(event)
  });

  assert.ok(result.loaded.some(s => s.id === 'threejs'), 'Explicitly requested threejs skill must be loaded');
  assert.ok(result.text.includes('<loaded_skills>'), 'Loaded skills context must be generated for explicitly requested skills');
});

test('default design mode: execution instructions allow direct construction without mandatory Option A/B competition', () => {
  const instructions = designExecutionInstructions('Create a website for a local bakery', 'Full access', 'normal');
  assert.ok(instructions.includes('For non-MAX profiles, build the code directly and use checks when useful; the Option A/B website competition runs only under website MAX and is unavailable here'));
  assert.ok(!instructions.includes('record Option A and Option B'), 'Default mode without explicit request must not mandate Option A and Option B');

  // The option competition is website-MAX-only: even explicit options language
  // under normal stays direct, while MAX engages the competition.
  const withOptions = designExecutionInstructions('Create a website for a local bakery with design options', 'Full access', 'normal');
  assert.ok(!withOptions.includes('Option A and Option B'), 'Option A/B stays unavailable outside website MAX');
  const maxOptions = designExecutionInstructions('Create a website for a local bakery with design options', 'Full access', 'max');
  assert.ok(maxOptions.includes('Option A and Option B'), 'Explicit options request engages the competition under website MAX');
});

test('fastSyntaxCheck: accurately validates clean JS and detects syntax errors', () => {
  const tempDir = path.join(__dirname, '../scratch');
  if (!fs.existsSync(tempDir)) fs.mkdirSync(tempDir, { recursive: true });

  const validJs = path.join(tempDir, 'temp_valid_probe.js');
  const invalidJs = path.join(tempDir, 'temp_invalid_probe.js');
  const validJson = path.join(tempDir, 'temp_valid_probe.json');
  const invalidJson = path.join(tempDir, 'temp_invalid_probe.json');

  fs.writeFileSync(validJs, 'const x = 1;\nfunction test() { return x + 2; }\nmodule.exports = test;\n', 'utf8');
  fs.writeFileSync(invalidJs, 'const x = 1;\nfunction test() {\n  return x +;\n}\n', 'utf8');
  fs.writeFileSync(validJson, '{"status": "ok", "count": 42}', 'utf8');
  fs.writeFileSync(invalidJson, '{"status": "ok", "count": 42,}', 'utf8');

  try {
    const validResult = fastSyntaxCheck(validJs);
    assert.equal(validResult.valid, true, 'Clean JS must pass fastSyntaxCheck');

    const invalidResult = fastSyntaxCheck(invalidJs);
    assert.equal(invalidResult.valid, false, 'Malformed JS must fail fastSyntaxCheck');
    assert.ok(invalidResult.error, 'Error message must be present for malformed JS');

    const validJsonResult = fastSyntaxCheck(validJson);
    assert.equal(validJsonResult.valid, true, 'Clean JSON must pass fastSyntaxCheck');

    const invalidJsonResult = fastSyntaxCheck(invalidJson);
    assert.equal(invalidJsonResult.valid, false, 'Trailing comma JSON must fail fastSyntaxCheck');
  } finally {
    try { fs.unlinkSync(validJs); } catch {}
    try { fs.unlinkSync(invalidJs); } catch {}
    try { fs.unlinkSync(validJson); } catch {}
    try { fs.unlinkSync(invalidJson); } catch {}
  }
});
