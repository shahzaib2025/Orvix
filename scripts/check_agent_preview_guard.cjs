const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const vm = require('node:vm');
const { buildSync } = require('esbuild');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

function timeline() {
  const bundled = buildSync({
    entryPoints: [path.join(__dirname, '../src/components/AgentActivityTimeline.tsx')],
    bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external', jsx: 'automatic',
    loader: { '.css': 'empty' },
  });
  const context = { module: { exports: {} }, exports: {}, require, console, process, Buffer, setTimeout, clearTimeout };
  context.exports = context.module.exports;
  vm.runInNewContext(bundled.outputFiles[0].text, context);
  return context.module.exports.AgentActivityTimeline;
}

function previewItem(output) {
  return {
    kind: 'tool', id: 'preview-guard', name: 'preview_website', detail: 'fixture',
    status: 'completed', startedAt: 1, output: JSON.stringify(output),
  };
}

test('a preview with a null viewport image renders the usable views without crashing', () => {
  const AgentActivityTimeline = timeline();
  const html = renderToStaticMarkup(React.createElement(AgentActivityTimeline, {
    pending: false,
    items: [previewItem({
      url: 'http://127.0.0.1:8099/',
      views: [
        { label: 'desktop', width: 1440, height: 900, image: null, metrics: {}, errors: [] },
        { label: 'mobile', width: 390, height: 844, image: { file: 'C:\\shots\\mobile.jpg' }, metrics: {}, errors: [] },
      ],
    })],
  }));

  assert.equal((html.match(/<img/g) ?? []).length, 1);
  assert.match(html, /mobile website preview/);
  assert.doesNotMatch(html, /desktop website preview/);
  assert.match(html, /Captured preview/);
});

test('a preview with no usable viewport images falls back to the diagnostics instead of crashing', () => {
  const AgentActivityTimeline = timeline();
  const html = renderToStaticMarkup(React.createElement(AgentActivityTimeline, {
    pending: false,
    items: [previewItem({
      url: 'http://127.0.0.1:8099/',
      views: [
        { label: 'desktop', image: { file: '' }, metrics: {} },
        { label: 'mobile', image: null, metrics: {} },
      ],
    })],
  }));

  assert.equal((html.match(/<img/g) ?? []).length, 0);
  assert.match(html, /desktop/);
  assert.match(html, /preview_website/);
});
