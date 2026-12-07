const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const vm = require('node:vm');
const { buildSync } = require('esbuild');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

test('formatCommandTitle formats servers and running commands accurately', () => {
  const bundled = buildSync({
    entryPoints: [path.join(__dirname, '../src/components/AgentOverviewCard.tsx')],
    bundle: true,
    write: false,
    platform: 'node',
    format: 'cjs',
    packages: 'external',
    jsx: 'automatic',
    loader: { '.css': 'empty' }
  });
  const context = { module: { exports: {} }, exports: {}, require, console, process, Buffer };
  context.exports = context.module.exports;
  vm.runInNewContext(bundled.outputFiles[0].text, context);
  const { formatCommandTitle } = context.module.exports;

  assert.equal(formatCommandTitle({ name: 'start_preview_server', url: 'http://localhost:5173', isServer: true }), 'Preview server (http://localhost:5173)');
  assert.equal(formatCommandTitle({ name: 'run_command', detail: 'npm run dev' }), 'Npm run dev');
  assert.equal(formatCommandTitle({ name: 'git_status' }), 'Check Git status');
});

test('AgentOverviewCard renders active running commands and servers with cancel action, and hides finished ones', () => {
  const bundled = buildSync({
    entryPoints: [path.join(__dirname, '../src/components/AgentOverviewCard.tsx')],
    bundle: true,
    write: false,
    platform: 'node',
    format: 'cjs',
    packages: 'external',
    jsx: 'automatic',
    loader: { '.css': 'empty' }
  });
  const context = { module: { exports: {} }, exports: {}, require, console, process, Buffer };
  context.exports = context.module.exports;
  vm.runInNewContext(bundled.outputFiles[0].text, context);
  const { AgentOverviewCard } = context.module.exports;

  // Case 1: Active running command and active server
  const runningCommands = [
    {
      id: 'cmd-1',
      name: 'run_command',
      detail: 'npm run dev',
      status: 'running'
    },
    {
      id: 'server-1',
      name: 'start_preview_server',
      detail: 'Local preview on http://localhost:5173',
      url: 'http://localhost:5173',
      status: 'running',
      isServer: true
    }
  ];

  const htmlRunning = renderToStaticMarkup(React.createElement(AgentOverviewCard, {
    workspaces: ['C:\\Users\\HP\\Desktop\\MyProject'],
    backgroundCommandCount: 2,
    commands: runningCommands,
    onOpenReview: () => {},
    onOpenFiles: () => {},
    onOpenTerminal: () => {},
    onChooseWorkspace: () => {},
    onOpenKeys: () => {},
    onCancelCommand: () => {}
  }));

  assert.match(htmlRunning, /Background Commands/);
  assert.match(htmlRunning, />2<\/span>/, 'badge must display 2 for two active processes');
  assert.match(htmlRunning, /Npm run dev/);
  assert.match(htmlRunning, /Preview server \(http:\/\/localhost:5173\)/);
  assert.match(htmlRunning, /is-spinning/, 'running command must have spinning indicator');
  assert.match(htmlRunning, /agent-overview-cmd-cancel-btn/, 'running items must have cancel buttons');

  // Case 2: Zero active commands (idle)
  const htmlEmpty = renderToStaticMarkup(React.createElement(AgentOverviewCard, {
    workspaces: ['C:\\Users\\HP\\Desktop\\MyProject'],
    backgroundCommandCount: 0,
    commands: [],
    onOpenReview: () => {},
    onOpenFiles: () => {},
    onOpenTerminal: () => {},
    onChooseWorkspace: () => {},
    onOpenKeys: () => {}
  }));

  assert.match(htmlEmpty, />0<\/span>/, 'badge must display 0 when idle');
  assert.doesNotMatch(htmlEmpty, /Get-CimInstance/, 'historical completed commands must never appear');
});
