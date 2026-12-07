const test = require('node:test');
const assert = require('node:assert/strict');
const { createDesignReview } = require('../electron/agent/design-review.cjs');
const { readSkill } = require('../electron/agent/skill-library.cjs');
const { selectTaskSkills } = require('../electron/agent/task-skill-router.cjs');

function design(brief, evidenceOverride) {
  const evidence = evidenceOverride ?? { record: () => ({ id: 'evidence' }), list: async () => ({ records: [], nextOffset: null }), read: async () => ({ output: '{}' }) };
  return createDesignReview({
    enabled: false,
    brief,
    mode: 'fast',
    profile: 'normal',
    acceptsImages: false,
    evidence,
    taskId: 'svg-authoring-gate',
    requestId: 'request',
    signal: new AbortController().signal,
    emit: () => {},
    review: async () => ({}),
  });
}

test('the svg_authoring skill contains the required construction rules', () => {
  const instructions = readSkill('svg_authoring').instructions;
  for (const phrase of ['transform-box', 'preserveAspectRatio', 'prefers-reduced-motion', 'currentColor', 'outer group owns static placement']) {
    assert.ok(instructions.includes(phrase), `svg_authoring must document ${phrase}`);
  }
});

test('SVG construction is blocked until svg_authoring is deliberately read', () => {
  const review = design('Create an inline SVG meadow icon with a grass tuft.');
  assert.throws(
    () => review.assertConstruction('write', { file: 'icon.svg' }),
    error => error.code === 'ERR_SVG_AUTHORING_REQUIRED' && /svg_authoring/.test(error.message),
  );
  assert.doesNotThrow(() => review.assertConstruction('read_skill', { id: 'svg_authoring' }));
  assert.doesNotThrow(() => review.assertConstruction('write', { file: 'icon.svg' }));
});

test('a non-SVG brief does not trigger the SVG authoring gate', () => {
  const review = design('Fix the checkout button label.');
  assert.doesNotThrow(() => review.assertConstruction('write', { file: 'checkout.html' }));
});

test('a direct SVG source write is gated even when the brief does not say SVG', () => {
  const review = design('Fix the grass foreground.');
  assert.throws(
    () => review.assertConstruction('write', { file: 'grass.svg', content: '<svg xmlns="http://www.w3.org/2000/svg"></svg>' }),
    error => error.code === 'ERR_SVG_AUTHORING_REQUIRED',
  );
  assert.doesNotThrow(() => review.assertConstruction('read_skill', { id: 'svg_authoring' }));
  assert.doesNotThrow(() => review.assertConstruction('write', { file: 'grass.svg', content: '<svg xmlns="http://www.w3.org/2000/svg"></svg>' }));
});

test('SVG task routing selects svg_authoring without selecting it for unrelated work', () => {
  const svg = selectTaskSkills('Create an inline SVG meadow icon with a grass tuft.', { designProfile: 'normal' });
  assert.ok(svg.some(item => item.id === 'svg_authoring'));
  const unrelated = selectTaskSkills('Fix the checkout button label.', { designProfile: 'normal' });
  assert.equal(unrelated.some(item => item.id === 'svg_authoring'), false);
});

test('an SVG explanation request does not trigger the construction gate', async () => {
  const review = design('Explain how SVG transforms work.');
  const result = await review.evaluate('fp');
  assert.equal(result.feedback, undefined);
});
