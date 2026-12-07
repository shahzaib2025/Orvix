const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const Module = require('node:module');
const esbuild = require('esbuild');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

function loadDashboard() {
  const code = esbuild.buildSync({
    entryPoints: [path.resolve('src/components/AgentDashboard.tsx')],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    jsx: 'automatic',
    write: false,
    loader: { '.css': 'empty' },
    external: ['react', 'react/jsx-runtime', 'lucide-react'],
  }).outputFiles[0].text;
  const loaded = new Module(path.resolve('scratch/agent-key-bubble-fixture.cjs'), module);
  loaded.filename = loaded.id;
  loaded.paths = module.paths;
  loaded._compile(code, loaded.filename);
  return loaded.exports;
}

const { AgentTurnItem } = loadDashboard();
const key = `gsk_${'a'.repeat(48)}`;
const masked = `gsk_aa…${'a'.repeat(4)}`;
const turn = {
  id: 'turn-key',
  prompt: masked,
  attachments: [],
  provider: 'Groq',
  modelId: 'groq/openai/gpt-oss-120b',
  keyCheck: true,
  status: 'done',
  reply: 'Groq: key accepted (HTTP 200). This access check confirms authentication.\n\nKey saved for Groq as "Pasted in chat". It is stored in provider key storage, not the chat history. Groq models can now use it. The access check passed.',
  createdAt: Date.now(),
  completedAt: Date.now(),
};
const noop = () => {};
const render = displayPrompt => renderToStaticMarkup(React.createElement(AgentTurnItem, {
  turn,
  displayPrompt,
  isHistorical: false,
  isLatestTurn: true,
  isTaskRunning: false,
  visible: true,
  onOpenDesignOptionPreview: noop,
  onOpenFilePreview: noop,
  onOpenTurnChanges: noop,
  onApprove: noop,
  onRetryTurn: noop,
}));

test('a pasted key stays visible in the live chat and reads as saved and active', () => {
  const html = render(key);
  assert.ok(html.includes(key));
  assert.ok(html.includes('Saved and active'));
  assert.ok(html.includes('PROVIDER KEY'));
  assert.ok(!html.includes('[API key redacted]'));
});

test('saved history shows a masked key preview instead of making the key disappear', () => {
  const html = render(undefined);
  assert.ok(html.includes(masked));
  assert.ok(!html.includes(key));
  assert.ok(!html.includes('[API key redacted]'));
});
