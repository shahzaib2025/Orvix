const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const esbuild = require('esbuild');
const { chromium } = require('playwright-core');

const { streamProgress, completedProgress, isPlaceholderReasoning } = require('../electron/agent/provider-progress.cjs');

async function testBackendPlaceholderFiltering() {
  assert.equal(isPlaceholderReasoning(''), true);
  assert.equal(isPlaceholderReasoning('No reasoning available.'), true);
  assert.equal(isPlaceholderReasoning('  no reasoning available  '), true);
  assert.equal(isPlaceholderReasoning('Reasoning content is not available.'), true);
  assert.equal(isPlaceholderReasoning('No thinking text was provided.'), true);
  assert.equal(isPlaceholderReasoning('No, let me inspect that file first.'), false);
  assert.equal(isPlaceholderReasoning('Checking build output.'), false);

  // Single-chunk chat SSE delta with placeholder is suppressed immediately
  assert.equal(
    streamProgress('chat', { choices: [{ delta: { reasoning_content: 'No reasoning available.' } }] }),
    null,
  );
  assert.equal(
    streamProgress('chat', { choices: [{ delta: { reasoning: 'Real reasoning delta' } }] })?.text,
    'Real reasoning delta',
  );

  // Completed payloads across routes strip placeholder strings
  assert.deepEqual(
    completedProgress('chat', { choices: [{ message: { reasoning_content: 'No reasoning available.' } }] }),
    [],
  );
  assert.deepEqual(
    completedProgress('messages', { content: [{ type: 'thinking', thinking: 'No reasoning available.' }] }),
    [],
  );
  assert.deepEqual(
    completedProgress('responses', {
      output: [{ type: 'reasoning', id: 'rs_1', summary: [{ text: 'No reasoning available.' }] }],
    }),
    [],
  );
  assert.equal(
    completedProgress('chat', { choices: [{ message: { reasoning_content: 'Verified real trace.' } }] })[0]?.text,
    'Verified real trace.',
  );

  // Chunked SSE stream delivering "No" + " reasoning available." removes any temporary progress instead of persisting
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    const sse = [
      'data: ' + JSON.stringify({ choices: [{ delta: { reasoning_content: 'No' } }] }) + '\n\n',
      'data: ' + JSON.stringify({ choices: [{ delta: { reasoning_content: ' reasoning available.' } }] }) + '\n\n',
      'data: ' + JSON.stringify({ choices: [{ delta: { content: 'Done.' }, finish_reason: 'stop' }] }) + '\n\n',
      'data: [DONE]\n\n',
    ].join('');
    return new Response(sse, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  };
  try {
    const { request } = require('../electron/agent/model-client.cjs');
    const progressEvents = [];
    const reply = await request({
      modelId: 'opencode-go/glm-5.3',
      key: 'test-key',
      history: [{ role: 'user', content: 'hi' }],
      tools: [],
      onProgress: evt => progressEvents.push(evt),
    });
    assert.equal(reply.text, 'Done.');
    assert.equal(
      progressEvents.some(e => e.phase === 'complete' && /no reasoning available/i.test(e.text ?? '')),
      false,
      'chunked placeholder reasoning must not complete into timeline',
    );
    assert.equal(
      progressEvents.some(e => e.phase === 'remove'),
      true,
      'transient split placeholder chunk emits remove once full text resolves to placeholder',
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
}

async function testUiPopupsAndTimeline() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-reasoning-popups-'));
  const bundle = await esbuild.build({
    stdin: {
      contents: `
        import React, { useRef, useState } from 'react';
        import { createRoot } from 'react-dom/client';
        import './src/components/agent-dashboard.css';
        import './src/components/agent-workspace.css';
        import { AgentActivityTimeline, AgentTurnStatus } from './src/components/AgentActivityTimeline';
        import AgentProviderBar from './src/components/AgentProviderBar';

        const models = [
          { id: 'opencode-go/beam-contributor', name: 'Beam Contributor', tier: 'free', contextLength: 204800, outputLimit: 16384, input: ['text'], variants: ['low', 'medium', 'high', 'xhigh', 'max'] },
          { id: 'opencode-go/glm-5.3', name: 'GLM 5.3', tier: 'free', contextLength: 200000, outputLimit: 16384, input: ['text'], variants: ['low', 'high'] },
        ];

        const timelineItems = [
          { kind: 'tool', id: 't1', name: 'read_file', detail: 'a.ts', input: '{}', output: 'ok', status: 'completed', startedAt: 1, durationMs: 100 },
          { kind: 'progress', id: 'r-fake', category: 'provider_reasoning', providerId: 'opencode-go', providerLabel: 'OpenCode Go', modelId: 'opencode-go/beam-contributor', text: 'No reasoning available.', status: 'completed', startedAt: 2, durationMs: 400 },
          { kind: 'progress', id: 'r-real', category: 'provider_reasoning', providerId: 'opencode-go', providerLabel: 'OpenCode Go', modelId: 'opencode-go/beam-contributor', text: 'Real chain of thought.', status: 'completed', startedAt: 3, durationMs: 600 },
        ];

        function Fixture() {
          const barRef = useRef(null);
          const [chosen, setChosen] = useState(null);
          return (
            <div className="agent-dashboard" style={{ minHeight: '100vh', position: 'relative' }}>
              <header className="agent-toolbar">
                <div className="agent-toolbar-layout">
                  <div className="agent-toolbar-title"><strong>Test</strong></div>
                  <AgentProviderBar
                    ref={barRef}
                    provider="OpenCode"
                    activeModelId="opencode-go/beam-contributor"
                    runningRequestId={null}
                    onSelectProvider={() => {}}
                    openCodeCatalog={{ models, excluded: [], loading: false, error: '', updatedAt: Date.now(), stale: false }}
                    openCodeLoading={false}
                    zenFreeModels={models.map(m => ({ ...m, id: m.id.replace('opencode-go/', 'opencode/') }))}
                    goModels={models}
                    allOpenCodeModels={[...models, ...models.map(m => ({ ...m, id: m.id.replace('opencode-go/', 'opencode/') }))]}
                    selectedOpenCodeModelId="opencode-go/beam-contributor"
                    onRefreshOpenCode={() => {}}
                    openCodeKeepAlive={false}
                    openCodeKeepAliveReady={false}
                    openCodeKeepAliveSaving={false}
                    showKeepAliveControl={false}
                    onToggleOpenCodeKeepAlive={() => {}}
                    thinkingVariantsFor={id => models.find(m => m.id === id)?.variants ?? []}
                    resolveModelThinking={(id, prefs) => prefs[id] ?? null}
                    thinkingPreferences={{}}
                    onChooseOpenCodeModel={(id, variant) => setChosen({ id, variant: variant ?? null })}
                    kiloCatalog={{ models: [], loading: false, error: '', updatedAt: 0 }}
                    kiloLoading={false}
                    selectedKiloModelId=""
                    kiloThinkingPreferences={{}}
                    onRefreshKilo={() => {}}
                    onChooseKiloModel={() => {}}
                    ioCatalog={{ models: [], loading: false, error: '', updatedAt: 0 }}
                    ioLoading={false}
                    selectedIoModelId=""
                    ioThinkingPreferences={{}}
                    onRefreshIo={() => {}}
                    onChooseIoModel={() => {}}
                    selectedApiProvider={null}
                    onSelectApiProvider={() => {}}
                    selectedApiModels={{ google: '', groq: '', cerebras: '', nara: '', routeway: '', requesty: '', inception: '' }}
                    apiMenuModel={undefined}
                    apiMenuThinkingVariant={null}
                    onChooseApiModel={() => {}}
                    onChooseApiThinking={() => {}}
                    onOpenKeys={() => {}}
                  />
                </div>
              </header>
              <main className="agent-thread-shell" style={{ padding: 24 }}>
                <button type="button" id="open-active-picker" onClick={() => barRef.current?.openActiveModelPicker()}>
                  Open active picker
                </button>
                <div id="chosen-output">{chosen ? JSON.stringify(chosen) : ''}</div>
                <AgentTurnStatus startedAt={Date.now() - 5000} status="pending" turnId="t1" hasDetails={true}>
                  <AgentActivityTimeline items={timelineItems} pending={true} />
                </AgentTurnStatus>
              </main>
            </div>
          );
        }
        createRoot(document.getElementById('root')).render(<Fixture />);
      `,
      resolveDir: path.join(__dirname, '..'),
      loader: 'tsx',
    },
    bundle: true,
    write: false,
    outfile: path.join(root, 'fixture.js'),
    jsx: 'automatic',
    format: 'iife',
    platform: 'browser',
    define: { 'process.env.NODE_ENV': '"production"' },
  });
  const js = bundle.outputFiles.find(f => f.path.endsWith('.js')).text;
  const css = bundle.outputFiles.find(f => f.path.endsWith('.css'))?.text ?? '';
  const srv = http.createServer((req, res) => {
    res.setHeader('content-type', req.url === '/app.js' ? 'text/javascript' : 'text/html');
    res.end(req.url === '/app.js' ? js : `<!doctype html><html><head><style>body{margin:0;background:#121215;color:#eee}${css}</style></head><body><div id="root"></div><script src="/app.js"></script></body></html>`);
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  let browser;
  try {
    const exe = ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'].find(f => fs.existsSync(f));
    browser = await chromium.launch({ executablePath: exe, headless: true });
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(`http://127.0.0.1:${srv.address().port}`);

    // Timeline: placeholder reasoning pill is filtered; real Thought stays hidden when collapsed and opens cleanly when clicked
    const workBtn = page.locator('.agent-work-group-heading').first();
    if ((await workBtn.getAttribute('aria-expanded')) === 'false') {
      await workBtn.click();
    }
    const thinkingToggles = page.locator('.agent-thinking-toggle');
    assert.equal(await thinkingToggles.count(), 1, 'placeholder "No reasoning available." pill is omitted');
    const row = page.locator('.agent-thinking-row').first();
    assert.equal(await row.innerText(), 'Thought - 0.6s', 'collapsed thinking body does not leak text into selection');
    assert.equal(await page.locator('.agent-thinking-body').first().evaluate(el => getComputedStyle(el).visibility), 'hidden');
    await thinkingToggles.first().click();
    await page.waitForTimeout(260);
    assert.equal(await thinkingToggles.first().getAttribute('aria-expanded'), 'true');
    assert.equal(await page.locator('.agent-thinking-body').first().evaluate(el => getComputedStyle(el).visibility), 'visible');
    assert.match(await page.locator('.agent-thinking-body').first().innerText(), /Real chain of thought\./);

    // Provider bar: clicking active picker opens menu + Thinking popup immediately
    await page.locator('#open-active-picker').click();
    const thinkingDialog = page.locator('.agent-opencode-flyout.is-levels');
    await thinkingDialog.waitFor();
    assert.match(await thinkingDialog.innerText(), /Beam Contributor/);
    await thinkingDialog.locator('.agent-opencode-flyout-close').click();
    assert.equal(await thinkingDialog.count(), 0, 'Done closes pinned thinking popup cleanly while keeping menu open');

    // Across desktop and narrow/docked viewports, menu never overflows viewport and clicking level chip opens Thinking popup without blocking cards
    for (const width of [1280, 950, 850, 600]) {
      await page.setViewportSize({ width, height: 800 });
      await page.waitForTimeout(80);
      const menuBox = await page.locator('.agent-opencode-menu').boundingBox();
      assert.ok(menuBox.x >= 0 && menuBox.x + menuBox.width <= width, `menu stays inside ${width}px viewport (got x=${menuBox.x}, w=${menuBox.width})`);
      const levelBtn = page.locator('.agent-opencode-card-level').first();
      await levelBtn.click();
      await thinkingDialog.waitFor();
      const flyBox = await thinkingDialog.boundingBox();
      assert.ok(flyBox.x >= 0 && flyBox.x + flyBox.width <= width, `thinking popup fits inside ${width}px viewport`);
      await thinkingDialog.locator('.agent-opencode-flyout-close').click();
      assert.equal(await thinkingDialog.count(), 0);
    }

    // Selecting a thinking level updates model + variant and closes menu
    await page.locator('.agent-opencode-card-level').first().click();
    await thinkingDialog.getByRole('button', { name: 'High', exact: true }).click();
    assert.equal(await page.locator('.agent-opencode-menu').count(), 0);
    assert.equal(await page.locator('#chosen-output').innerText(), JSON.stringify({ id: 'opencode-go/beam-contributor', variant: 'high' }));
    assert.equal(errors.length, 0, errors.join('\n'));
  } finally {
    await browser?.close();
    srv.closeAllConnections?.();
    srv.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
}

async function main() {
  await testBackendPlaceholderFiltering();
  await testUiPopupsAndTimeline();
  console.log('PASS: placeholder reasoning strings are filtered across SSE/completed payloads and UI timelines, collapsed thinking hides text cleanly, and thinking level popups appear and fit at all viewport widths.');
}

main().catch(err => {
  console.error(err);
  process.exitCode = 1;
});
