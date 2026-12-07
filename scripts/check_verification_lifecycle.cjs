const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('verification and reporting lifecycle', async (t) => {
  await t.test('model-client.cjs leaves verification and repair optional', () => {
    const content = fs.readFileSync(path.join(__dirname, '..', 'electron', 'agent', 'model-client.cjs'), 'utf8');
    assert.equal(content.includes('VERIFICATION AND REPORTING LIFECYCLE:'), false);
    assert.equal(content.includes('TESTING NOTICE:'), false);
    assert.equal(content.includes('SELF-HEALING'), false);
    assert.equal(content.includes('PRE-COMPLETION CLEANUP & FINAL REPORT:'), false);
    assert.match(content, /Verification, preview, and project commands are optional aids/i);
    assert.match(content, /Do not claim a check passed unless it actually ran/i);
  });

  await t.test('native prompt leaves repair and final verification optional', () => {
    const content = fs.readFileSync(path.join(__dirname, '..', 'electron', 'agent', 'opencode-agent.cjs'), 'utf8');
    assert.equal(content.includes('SELF-HEALING & VERIFICATION'), false);
    assert.equal(content.includes('Bounded Targeted Repair'), false);
    assert.equal(content.includes('After a package operation, verify'), false);
    assert.match(content, /Repair Discipline:/);
  });

  await t.test('engine.cjs does not inject self-healing directives or automatic repair prompts', () => {
    const content = fs.readFileSync(path.join(__dirname, '..', 'electron', 'agent', 'engine.cjs'), 'utf8');
    assert.equal(content.includes('Website preview detected issues'), false);
    assert.equal(content.includes('[SELF-HEALING DIRECTIVE] The check failed'), false);
    assert.equal(content.includes('The project verification checks failed. Acknowledge the specific failure'), false);
    assert.match(content, /OpenCode loop parity/);
  });
});
