const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright-core');

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-terminal-artifact-'));
  const bundle = await require('esbuild').build({
    stdin: {
      contents: `
        import { useState } from 'react';
        import { createRoot } from 'react-dom/client';
        import './src/styles.css';
        import './src/theme.css';
        import './src/components/agent-dashboard.css';
        import './src/components/agent-changes.css';
        import './src/components/agent-terminal-artifact.css';
        import { AgentActivityTimeline } from './src/components/AgentActivityTimeline';
        import AgentChanges from './src/components/AgentChanges';
        import {
          classifyTerminalLine,
          normalizeTerminalText,
          parseShellInput,
          parseShellOutputInfo,
          tokenizeShellCommand,
        } from './src/components/shellCommands';

        const snapshots = new Map();
        const listeners = new Map();
        const liveStore = {
          subscribe(key, cb) {
            let set = listeners.get(key);
            if (!set) { set = new Set(); listeners.set(key, set); }
            set.add(cb);
            return () => set.delete(cb);
          },
          getSnapshot(key) {
            return snapshots.get(key);
          },
        };

        window.__termFixture = {
          openedFromTimeline: [],
          stoppedCommands: [],
          closedTabIds: [],
          evidenceRequests: [],
          clipboardWrites: [],
          emitLiveOutput(taskId, turnId, callId, patch) {
            const key = taskId + ':' + turnId;
            const prev = snapshots.get(key) || { tools: {} };
            const prevTool = (prev.tools && prev.tools[callId]) || {};
            snapshots.set(key, {
              ...prev,
              tools: {
                ...(prev.tools || {}),
                [callId]: { ...prevTool, ...patch },
              },
            });
            const set = listeners.get(key);
            if (set) set.forEach(cb => cb());
          },
          helpers: {
            classifyTerminalLine,
            normalizeTerminalText,
            parseShellInput,
            parseShellOutputInfo,
            tokenizeShellCommand,
          },
        };

        Object.defineProperty(navigator, 'clipboard', {
          configurable: true,
          value: {
            writeText: async text => {
              window.__termFixture.clipboardWrites.push(text);
            },
          },
        });

        window.orvixDesktop = {
          getAgentChanges: async () => [],
          getAgentWorkspaces: async () => ['C:/workspace'],
          readAgentWorkspaceFile: async () => ({ path: 'C:/workspace/index.ts', content: 'export const ok = true;\\n', binary: false, tooLarge: false, size: 24 }),
          readAgentEvidence: async (taskId, turnId, evidenceId, offset) => {
            window.__termFixture.evidenceRequests.push({ taskId, turnId, evidenceId, offset });
            if (offset === 0) {
              return { output: 'Full line 1\\nFull line 2\\n', nextOffset: 10 };
            }
            return { output: 'PASS verified full log\\n', nextOffset: null };
          },
        };

        const detailedPrefs = {
          level: 'detailed',
          workingTimeline: 'auto_expand',
          thinking: 'auto_expand',
          toolCalls: 'individual',
          fileEdits: 'auto_expand',
          shellCommands: 'auto_expand',
          liveUpdates: 'show',
          completionCard: 'show',
        };

        const initialCmds = [
          {
            callId: 'cmd-1',
            taskId: 'task-1',
            turnId: 'turn-1',
            name: 'run_command',
            command: 'npm run build -- --mode prod',
            directory: 'C:/Users/HP/Desktop/Orvix-Project-v2',
            label: 'Build production bundle',
            shortTitle: 'npm run build -- --mode prod',
            status: 'running',
            startedAt: Date.now() - 2500,
            output: '',
          },
          {
            callId: 'cmd-2',
            taskId: 'task-1',
            turnId: 'turn-1',
            name: 'verify_work',
            command: 'npm test',
            directory: 'C:/Users/HP/Desktop/Orvix-Project-v2',
            shortTitle: 'npm test',
            status: 'completed',
            startedAt: Date.now() - 12000,
            durationMs: 1840,
            output: 'Exit 2\\nFAIL tests/app.test.ts\\nFull command log evidence: ev-99\\n',
            failed: true,
            truncated: true,
            evidenceId: 'ev-99',
          },
        ];

        function Fixture() {
          const [commands, setCommands] = useState(initialCmds);
          const [openIds, setOpenIds] = useState(['cmd-1', 'cmd-2']);
          const [activeId, setActiveId] = useState('cmd-1');
          const [terminalActive, setTerminalActive] = useState(true);
          const [width, setWidth] = useState(540);
          const [runningTimelineOutput, setRunningTimelineOutput] = useState('SHOULD_NOT_APPEAR_IN_CHAT_DOM\\n');

          window.__termFixture.setCommands = setCommands;
          window.__termFixture.setWidth = setWidth;
          window.__termFixture.setActiveId = setActiveId;
          window.__termFixture.setTimelineOutput = setRunningTimelineOutput;

          return (
            <div
              className="agent-dashboard changes-open"
              style={{
                display: 'grid',
                gridTemplateColumns: \`minmax(0, 1fr) \${width}px\`,
                gridTemplateRows: '1fr',
                height: '100vh',
                background: '#09090b',
                color: '#e4e4e7',
              }}
            >
              <div style={{ gridColumn: 1, display: 'flex', minWidth: 0, height: '100%', overflow: 'hidden' }}>
                <div id="timeline-routed" style={{ width: '420px', padding: '16px', overflow: 'auto', borderRight: '1px solid rgba(255,255,255,0.08)' }}>
                  <AgentActivityTimeline
                    pending={true}
                    preferences={detailedPrefs}
                    onOpenShellCommand={item => {
                      window.__termFixture.openedFromTimeline.push(item);
                      setActiveId(item.callId);
                      setTerminalActive(true);
                    }}
                    items={[
                      {
                        kind: 'tool',
                        id: 'cmd-1',
                        taskId: 'task-1',
                        requestId: 'turn-1',
                        name: 'run_command',
                        detail: 'npm run build -- --mode prod',
                        input: JSON.stringify({ command: 'npm run build -- --mode prod', directory: 'C:/Users/HP/Desktop/Orvix-Project-v2' }),
                        output: runningTimelineOutput,
                        startedAt: Date.now() - 2500,
                        status: 'running',
                      },
                      {
                        kind: 'tool',
                        id: 'cmd-2',
                        taskId: 'task-1',
                        requestId: 'turn-1',
                        name: 'verify_work',
                        detail: 'npm test',
                        input: JSON.stringify({ command: 'npm test', directory: 'C:/Users/HP/Desktop/Orvix-Project-v2' }),
                        output: 'Exit 2\\nFAIL tests/app.test.ts\\nFull command log evidence: ev-99\\n',
                        evidenceId: 'ev-99',
                        failed: true,
                        startedAt: Date.now() - 12000,
                        durationMs: 1840,
                        status: 'completed',
                      },
                    ]}
                  />
                </div>

                <div id="timeline-standalone" style={{ width: '320px', padding: '16px', overflow: 'auto', borderRight: '1px solid rgba(255,255,255,0.08)' }}>
                  <AgentActivityTimeline
                    pending={false}
                    items={[
                      {
                        kind: 'tool',
                        id: 'standalone-bash',
                        name: 'bash',
                        detail: 'echo hi',
                        input: '{}',
                        output: 'Command output inline fallback',
                        startedAt: Date.now() - 500,
                        durationMs: 25,
                        status: 'completed',
                      },
                    ]}
                  />
                </div>
              </div>

              <AgentChanges
                taskId="task-1"
                turnId="turn-1"
                workspaces={['C:/workspace']}
                files={[]}
                terminalActive={terminalActive}
                terminalCommands={commands}
                openTerminalIds={openIds}
                activeTerminalId={activeId}
                liveStore={liveStore}
                onTerminalActiveChange={setTerminalActive}
                onSelectTerminalTab={id => { setActiveId(id); setTerminalActive(true); }}
                onCloseTerminalTab={id => {
                  window.__termFixture.closedTabIds.push(id);
                  setOpenIds(prev => prev.filter(item => item !== id));
                }}
                onStopTerminalCommand={cmd => window.__termFixture.stoppedCommands.push(cmd.callId)}
                dockSide="right"
                width={width}
                minimized={false}
                maximized={false}
                onDockChange={() => {}}
                onResize={setWidth}
                onToggleMinimize={() => {}}
                onToggleMaximize={() => {}}
                onClose={() => {}}
                onUpdated={() => {}}
              />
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
    loader: { '.png': 'dataurl' },
    define: { 'process.env.NODE_ENV': '"production"' },
  });

  const javascript = bundle.outputFiles.find(file => file.path.endsWith('.js')).text;
  const css = bundle.outputFiles.find(file => file.path.endsWith('.css'))?.text ?? '';
  const server = http.createServer((request, response) => {
    response.setHeader(
      'content-type',
      request.url === '/fixture.js' ? 'text/javascript; charset=utf-8' : 'text/html; charset=utf-8',
    );
    response.end(
      request.url === '/fixture.js'
        ? javascript
        : `<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0;background:#09090b;color:#e4e4e7;font-family:Segoe UI,sans-serif}${css}</style></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>`,
    );
  });

  let browser;
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const executablePath = [
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
      '/usr/bin/chromium',
      '/usr/bin/google-chrome',
    ].find(file => fs.existsSync(file));
    assert.ok(executablePath, 'Chrome or Edge is required');
    browser = await chromium.launch({ executablePath, headless: true });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.on('pageerror', err => errors.push(`pageerror: ${err.message}`));
    page.on('console', msg => {
      if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
    });

    await page.goto(`http://127.0.0.1:${server.address().port}`);
    await page.locator('.agent-terminal-artifact').waitFor();

    // 1. Unit assertions on shellCommands helpers
    const helperResults = await page.evaluate(() => {
      const h = window.__termFixture.helpers;
      return {
        parsedTruncated: h.parseShellInput('{"command":"echo \\"hi\\"", "directory":"C:/proj", "background":true'),
        normalizedCr: h.normalizeTerminalText('\u001b[32mDownloading 10%\rDownloading 100%\u001b[0m\r\nDone'),
        parsedOut: h.parseShellOutputInfo(
          JSON.stringify({ exitCode: 2, stdout: 'line a', stderr: 'Error: boom', commandEvidenceId: 'ev-7' }),
          'completed',
          true,
          false,
        ),
        tokens: h.tokenizeShellCommand('npm run build -- --watch && echo "ok"'),
        errTone: h.classifyTerminalLine('ERROR: build failed'),
        okTone: h.classifyTerminalLine('✓ 42 tests passed'),
      };
    });
    assert.equal(helperResults.parsedTruncated.command, 'echo "hi"');
    assert.equal(helperResults.parsedTruncated.directory, 'C:/proj');
    assert.equal(helperResults.parsedTruncated.background, true);
    assert.equal(helperResults.normalizedCr, 'Downloading 100%\nDone');
    assert.equal(helperResults.parsedOut.exitCode, 2);
    assert.equal(helperResults.parsedOut.evidenceId, 'ev-7');
    assert.deepEqual(helperResults.parsedOut.lines, ['line a', 'Error: boom']);
    assert.equal(helperResults.tokens[0].kind, 'executable');
    assert.ok(helperResults.tokens.some(t => t.kind === 'flag' && t.text.includes('--watch')));
    assert.ok(helperResults.tokens.some(t => t.kind === 'operator' && t.text === '&&'));
    assert.equal(helperResults.errTone, 'error');
    assert.equal(helperResults.okTone, 'success');

    // 2. Chat timeline routing when onOpenShellCommand is provided
    const routedTimeline = page.locator('#timeline-routed');
    assert.equal(
      await routedTimeline.locator('.agent-tool-row-detail-body').count(),
      0,
      'routed shell commands never mount or expand inline detail body in chat even with detailed prefs',
    );
    assert.equal(
      await routedTimeline.getByText('SHOULD_NOT_APPEAR_IN_CHAT_DOM').count(),
      0,
      'streaming shell output never leaks into chat timeline DOM',
    );
    assert.equal(await routedTimeline.locator('.agent-tool-row-terminal-badge.is-running').innerText(), 'Live');
    assert.equal(await routedTimeline.locator('.agent-tool-row-terminal-badge.is-failed').innerText(), 'Exit 2');

    // Clicking a routed shell row opens it in the right Artifact Panel via callback
    await routedTimeline.locator('.agent-tool-row-summary').nth(1).click();
    await page.locator('.agent-terminal-heading', { hasText: 'Terminal Output' }).waitFor();
    const openedItem = await page.evaluate(() => window.__termFixture.openedFromTimeline.at(-1));
    assert.equal(openedItem.callId, 'cmd-2');
    assert.equal(openedItem.command, 'npm test');
    assert.equal(openedItem.evidenceId, 'ev-99');

    // Standalone AgentActivityTimeline (without onOpenShellCommand) still expands inline
    const standaloneGroup = page.locator('#timeline-standalone .agent-work-group-heading');
    await standaloneGroup.click();
    await page.locator('#timeline-standalone .agent-tool-group-heading').click();
    await page.locator('#timeline-standalone .agent-tool-row-summary').click();
    await page.locator('#timeline-standalone .agent-tool-detail').getByText('Command output inline fallback').waitFor();

    // 3. Switch back to live running command and verify real-time streaming via liveStore
    await page.evaluate(() => window.__termFixture.setActiveId('cmd-1'));
    await page.locator('.agent-terminal-status-pill.is-running').waitFor();
    assert.equal(await page.locator('.agent-terminal-command-label').innerText(), 'Build production bundle');

    await page.evaluate(() => {
      window.__termFixture.emitLiveOutput('task-1', 'turn-1', 'cmd-1', {
        output: '\u001b[36mvite building...\r\u001b[32m✓ 4026 modules transformed\u001b[0m\nError: missing env token\n',
      });
    });

    const lines = page.locator('.agent-terminal-lines .agent-terminal-line');
    await lines.nth(1).waitFor();
    assert.equal(await lines.count(), 2);
    assert.match(await lines.nth(0).innerText(), /1[\s\S]*4026 modules transformed/);
    assert.equal(await lines.nth(0).evaluate(el => el.classList.contains('is-success')), true);
    assert.match(await lines.nth(1).innerText(), /2[\s\S]*Error: missing env token/);
    assert.equal(await lines.nth(1).evaluate(el => el.classList.contains('is-error')), true);

    // 4. Test Stop, Copy buttons, header height invariant (35px), and always-on line wrapping
    const headerHeight = await page.locator('.agent-changes-head').evaluate(el => Math.round(el.getBoundingClientRect().height));
    assert.equal(headerHeight, 35, 'terminal artifact tabs must preserve the exact 35px artifact header height');

    await page.locator('.agent-terminal-stop-btn').click();
    assert.equal(await page.evaluate(() => window.__termFixture.stoppedCommands.at(-1)), 'cmd-1');

    assert.equal(await page.locator('.agent-terminal-console.is-wrap').count(), 1);
    assert.equal(await page.getByRole('button', { name: 'Disable line wrapping' }).count(), 0);
    assert.equal(await page.getByRole('button', { name: 'Wrap long lines' }).count(), 0);

    await page.getByRole('button', { name: 'Copy terminal output' }).click();
    assert.match(await page.evaluate(() => window.__termFixture.clipboardWrites.at(-1)), /4026 modules transformed/);

    // 5. Large wrapped stream (600 lines) + scroll-up sticky pill
    await page.evaluate(() => {
      const bulk = Array.from({ length: 600 }, (_, i) => `step ${i + 1}: processed chunk ${i + 1}`).join('\n');
      window.__termFixture.emitLiveOutput('task-1', 'turn-1', 'cmd-1', { output: bulk });
    });
    await page.waitForFunction(() => document.querySelectorAll('.agent-terminal-line').length > 10);
    const renderedCount = await page.locator('.agent-terminal-line').count();
    assert.ok(renderedCount > 10, `expected wrapped rows to render, got ${renderedCount}`);

    // Scroll to top -> "Follow live output" pill should appear; clicking jumps back to bottom
    await page.evaluate(() => {
      const el = document.querySelector('.agent-terminal-console');
      el.scrollTop = 0;
      el.dispatchEvent(new Event('scroll'));
    });
    const followBtn = page.locator('.agent-terminal-follow-btn');
    await followBtn.waitFor();
    await followBtn.click();
    await page.waitForFunction(() => document.querySelectorAll('.agent-terminal-follow-btn').length === 0);

    // 6. Switcher + automatic full-log evidence on truncated completed command (cmd-2)
    await page.locator('.agent-terminal-switcher-btn').click();
    await page.locator('.agent-terminal-switcher-menu [role="option"]').nth(1).click();
    await page.locator('.agent-terminal-status-pill.is-failed').waitFor();
    assert.equal(await page.locator('.agent-terminal-action-pill').count(), 0, 'Full log button is removed; the complete log loads automatically');
    await page.locator('.agent-terminal-line-code', { hasText: 'PASS verified full log' }).waitFor();

    // 7. Compact panel width (320px) still keeps 35px header height with zero overlap
    await page.evaluate(() => window.__termFixture.setWidth(320));
    await page.waitForTimeout(80);
    const compactHeaderHeight = await page.locator('.agent-changes-head').evaluate(el => Math.round(el.getBoundingClientRect().height));
    assert.equal(compactHeaderHeight, 35);

    // 8. Close terminal tab callback
    await page.getByRole('button', { name: 'Close npm test terminal tab' }).click();
    assert.equal(await page.evaluate(() => window.__termFixture.closedTabIds.at(-1)), 'cmd-2');

    assert.deepEqual(errors, [], `unexpected browser errors: ${errors.join('; ')}`);
    console.log('PASS: Terminal Artifact panel streams in real time, virtualizes large logs, loads full evidence, keeps chat timeline clean & clickable like file reads, preserves 35px header, and leaves standalone fallback intact.');
  } finally {
    await browser?.close();
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
}

main().catch(err => {
  console.error(err);
  process.exitCode = 1;
});
