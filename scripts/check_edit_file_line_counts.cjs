const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const vm = require('node:vm');
const { buildSync } = require('esbuild');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

test('edit_file with Path, Target, Replacement displays line counts beside the pill', () => {
  const bundled = buildSync({
    entryPoints: [path.join(__dirname, '../src/components/AgentActivityTimeline.tsx')],
    bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external', jsx: 'automatic',
    loader: { '.css': 'empty' },
  });
  const context = { module: { exports: {} }, exports: {}, require, console, process, Buffer, setTimeout, clearTimeout };
  context.exports = context.module.exports;
  vm.runInNewContext(bundled.outputFiles[0].text, context);

  // 1. Tool call using frontier edit_file with Path, Target, Replacement
  const tools = [
    {
      id: 'tool-edit-file-1',
      name: 'edit_file',
      detail: 'index.php',
      input: JSON.stringify({
        Path: 'C:/project/index.php',
        Target: '<div class="section-title-wrapper">\n<h2 class="section-title marquee">\n<span>Title</span>\n</h2>\n</div>',
        Replacement: '<h2 class="section-title">Title</h2>'
      }),
      status: 'completed',
      startedAt: 1,
    }
  ].map(tool => ({ kind: 'tool', ...tool }));

  const html = renderToStaticMarkup(React.createElement(context.module.exports.AgentActivityTimeline, {
    pending: false,
    items: tools,
    fileChanges: [
      { path: 'C:/project/index.php', added: 1, deleted: 5 },
    ],
  }));

  // Assert line counts appear in the rendered markup
  assert.match(html, /class="agent-tool-row-lines"/, 'Tool row must carry agent-tool-row-lines');
  assert.match(html, />\+1</, 'Must show +1 lines added');
  assert.match(html, />−5</, 'Must show −5 lines deleted');
  assert.match(html, /index\.php/, 'Must show file basename index.php');
  console.log('  ✓ edit_file with Path, Target, Replacement renders +1 -5 beside the file pill');
});

test('edit_file within a collapsed group shows group line counts', () => {
  const bundled = buildSync({
    entryPoints: [path.join(__dirname, '../src/components/AgentActivityTimeline.tsx')],
    bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external', jsx: 'automatic',
    loader: { '.css': 'empty' },
  });
  const context = { module: { exports: {} }, exports: {}, require, console, process, Buffer, setTimeout, clearTimeout };
  context.exports = context.module.exports;
  vm.runInNewContext(bundled.outputFiles[0].text, context);

  const tools = [
    {
      id: 'tool-edit-file-2',
      name: 'edit_file',
      detail: 'index.php',
      input: JSON.stringify({
        path: 'C:/project/index.php',
        old_text: 'old',
        new_text: 'new1\nnew2'
      }),
      status: 'completed',
      startedAt: 1,
    }
  ].map(tool => ({ kind: 'tool', ...tool }));

  const html = renderToStaticMarkup(React.createElement(context.module.exports.AgentActivityTimeline, {
    pending: false,
    items: tools,
    fileChanges: [
      { path: 'C:/project/index.php', added: 2, deleted: 1 },
    ],
  }));

  assert.match(html, />\+2</, 'Group or row must show +2 added');
  assert.match(html, />−1</, 'Group or row must show −1 deleted');
  console.log('  ✓ edit_file group displays +2 -1 lines');
});
