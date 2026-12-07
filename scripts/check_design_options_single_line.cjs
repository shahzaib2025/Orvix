const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const vm = require('node:vm');
const { buildSync } = require('esbuild');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

// Sample storyboard from actual user conversation where it failed:
const sampleSingleLineStoryboard = 'Option A — Greenhouse arch odyssey: arched frames carry seedling through sections. Option B — Underground to canopy: roots to leaves vertical climb. Selection reason: arches suit black premium + polyhouse identity and give clean pin geometry. Selected layout blueprint: 1 Hero (split, arch visual, entrance + floating leaves, settled headline visible) | 2 Proof strip (counters animate) | 3 Since 2015 story (scroll-progressive text) | 4 Seed-to-harvest journey 4 stages connected carry (seed→tray→house→harvest) | 5 Soilless tech (pinned steps, SVG media draw) | 6 Seedling shop grid (cards + cart drawer) | 7 Protected farming (poly/net/shade cards) | 8 Training (schedule + form) | 9 Mission 2026 pinned counters | 10 Grower voices | 11 FAQ + Contact + footer. Connected range sections 3-6: sprout incoming small → growing → housed → harvest-ready. Handoffs feed next incoming.';

test('single-line storyboard parses into interactive Option A and Option B cards', () => {
  const bundled = buildSync({
    entryPoints: [path.join(__dirname, '../src/components/designOptionsPresentation.ts')],
    bundle: true,
    write: false,
    platform: 'node',
    format: 'cjs'
  });
  const context = { module: { exports: {} }, exports: {} };
  context.exports = context.module.exports;
  vm.runInNewContext(bundled.outputFiles[0].text, context);
  const parse = context.module.exports.designOptionsPresentation;

  const result = parse(sampleSingleLineStoryboard);
  assert.ok(result, 'presentation result must not be null for single-line storyboard');
  assert.equal(result.options.length, 2);
  assert.equal(result.options[0].label, 'A');
  assert.equal(result.options[0].title, 'Greenhouse arch odyssey');
  assert.match(result.options[0].body, /arched frames carry seedling/);
  assert.equal(result.options[1].label, 'B');
  assert.equal(result.options[1].title, 'Underground to canopy');
  assert.match(result.options[1].body, /roots to leaves vertical climb/);
  assert.match(result.reason, /arches suit black premium/);
  assert.ok(result.blueprint, 'blueprint should be extracted even when inline after colon');
  assert.match(result.blueprint, /1 Hero/);
});

test('publicDesignOptionSummary in design-review extracts A/B options from single-line storyboard', () => {
  const { createDesignReview } = require('../electron/agent/design-review.cjs');
  const events = [];
  const review = createDesignReview({
    enabled: true,
    profile: 'max',
    mode: 'off',
    brief: 'Create a new website for soilless nursery',
    evidence: { record: () => ({ id: 'evidence-id' }) },
    emit: event => events.push(event),
    signal: new AbortController().signal
  });

  return review.setBrief({
    audience: 'Bangladeshi farmers',
    primary_action: 'Call / WhatsApp order',
    direction: 'Midnight greenhouse',
    signature: 'Glowing growth rings',
    responsive: 'Stacked',
    storyboard: sampleSingleLineStoryboard
  }).then(() => {
    const update = events.find(event => event.progressId === 'website-design-options');
    assert.ok(update, 'options progress update must be emitted');

    const bundled = buildSync({
      entryPoints: [path.join(__dirname, '../src/components/designOptionsPresentation.ts')],
      bundle: true,
      write: false,
      platform: 'node',
      format: 'cjs'
    });
    const context = { module: { exports: {} }, exports: {} };
    context.exports = context.module.exports;
    vm.runInNewContext(bundled.outputFiles[0].text, context);
    const parse = context.module.exports.designOptionsPresentation;

    const presentation = parse(update.text);
    assert.ok(presentation, 'published update must parse into interactive comparison cards');
    assert.equal(presentation.options[0].label, 'A');
    assert.equal(presentation.options[0].title, 'Greenhouse arch odyssey');
    assert.equal(presentation.options[1].label, 'B');
    assert.equal(presentation.options[1].title, 'Underground to canopy');
  });
});

test('pipe-separated and markdown-bolded single-line storyboards parse cleanly', () => {
  const bundled = buildSync({
    entryPoints: [path.join(__dirname, '../src/components/designOptionsPresentation.ts')],
    bundle: true,
    write: false,
    platform: 'node',
    format: 'cjs'
  });
  const context = { module: { exports: {} }, exports: {} };
  context.exports = context.module.exports;
  vm.runInNewContext(bundled.outputFiles[0].text, context);
  const parse = context.module.exports.designOptionsPresentation;

  // Pipe separated
  const pipeSample = 'Option A: Clean Minimalist | Option B: Heavy Industrial | Selection reason: Minimalist fits target | Selected layout blueprint: 1 Hero | 2 Grid';
  const pipeRes = parse(pipeSample);
  assert.ok(pipeRes, 'pipe-separated storyboard must parse');
  assert.equal(pipeRes.options[0].label, 'A');
  assert.equal(pipeRes.options[1].label, 'B');
  assert.match(pipeRes.reason, /Minimalist fits target/);

  // Markdown bolded inline
  const boldSample = '**Option A — Light Theme**: clean white canvas. **Option B — Dark Theme**: midnight glass. **Selection reason**: Dark theme fits night owls.';
  const boldRes = parse(boldSample);
  assert.ok(boldRes, 'markdown-bolded inline storyboard must parse');
  assert.equal(boldRes.options[0].label, 'A');
  assert.equal(boldRes.options[0].title, 'Light Theme');
  assert.equal(boldRes.options[1].label, 'B');
  assert.equal(boldRes.options[1].title, 'Dark Theme');
});

test('AgentActivityTimeline renders interactive option buttons for single-line storyboard update', () => {
  const bundled = buildSync({
    entryPoints: [path.join(__dirname, '../src/components/AgentActivityTimeline.tsx')],
    bundle: true,
    write: false,
    platform: 'node',
    format: 'cjs',
    packages: 'external',
    jsx: 'automatic',
    loader: { '.css': 'empty' }
  });
  const context = { module: { exports: {} }, exports: {}, require, console, process, Buffer, setTimeout, clearTimeout };
  context.exports = context.module.exports;
  vm.runInNewContext(bundled.outputFiles[0].text, context);

  const html = renderToStaticMarkup(React.createElement(context.module.exports.AgentActivityTimeline, {
    pending: false,
    items: [
      {
        kind: 'progress',
        id: 'website-design-options',
        category: 'agent_update',
        text: sampleSingleLineStoryboard + '\n\nSelected direction can proceed. Originality comparison was unavailable; uniqueness is not verified.',
        status: 'completed',
        startedAt: 1
      }
    ]
  }));

  assert.match(html, /agent-design-options-grid/, 'must render design options grid');
  assert.match(html, /aria-label="Preview Option A: Greenhouse arch odyssey"/, 'must render Option A preview button');
  assert.match(html, /aria-label="Preview Option B: Underground to canopy"/, 'must render Option B preview button');
  assert.match(html, /arches suit black premium/, 'must render selection reason');
});
