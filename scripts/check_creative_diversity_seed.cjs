const test = require('node:test');
const assert = require('node:assert/strict');
const { requestBody, instructionsFor, info } = require('../electron/agent/model-client.cjs');

test('requestBody assigns healthy temperature and randomized seed to chat models to prevent deterministic mode collapse', () => {
  const model = info('opencode-go/deepseek-v4.1-flash');
  const body1 = requestBody(model, [{ role: 'user', content: 'build a website' }], [], null, () => '');
  const body2 = requestBody(model, [{ role: 'user', content: 'build a website' }], [], null, () => '');

  assert.equal(body1.temperature, 0.7);
  assert.equal(typeof body1.seed, 'number');
  assert.ok(body1.seed >= 0);

  // Successive calls generate different seeds to break cross-session provider cache locks
  assert.notEqual(body1.seed, body2.seed);
});

test('requestBody uses low temperature for review and evaluation purposes', () => {
  const model = info('opencode-go/deepseek-v4.1-flash');
  const reviewBody = requestBody(model, [{ role: 'user', content: 'evaluate' }], [], null, () => '', false, false, null, 'Controlled', 'design_originality');
  assert.equal(reviewBody.temperature, 0.1);
});

test('requestBody omits temperature for o1/o3 reasoning models', () => {
  const o1Mock = { id: 'openai/o1-mini', name: 'o1-mini', route: 'chat', apiModelId: 'o1-mini' };
  const body = requestBody(o1Mock, [{ role: 'user', content: 'plan' }], [], null, () => '');
  assert.equal(body.temperature, undefined);
  assert.equal(typeof body.seed, 'number');
});

test('creative diversity and anti-trope branding guidance is present across all profiles including none', () => {
  for (const profile of ['none', 'normal', 'medium', 'max']) {
    const instructions = instructionsFor(null, 'Controlled', null, profile);
    assert.match(instructions, /Project branding & creative diversity policy:/);
    assert.match(instructions, /Never repeat cliché luxury tropes or recycled brand names/);
    assert.match(instructions, /"Sable", "Monolith", "Vanta"/);
    assert.match(instructions, /Never borrow names, concepts, or themes observed in unrelated folders on the desktop/);
  }
});
