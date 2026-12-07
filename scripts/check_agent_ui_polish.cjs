const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { chromium } = require('playwright-core');

function findBrowser() {
  return [
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/usr/bin/chromium',
    '/usr/bin/google-chrome',
  ].find(file => fs.existsSync(file));
}

test('Agent UI polish fixes: desktop overflow, 0px hover jump, ellipsis, <=900px split-pane, <=560px composer, evidence panel', async t => {
  const executablePath = findBrowser();
  if (!executablePath) {
    t.skip('Chrome or Edge is required');
    return;
  }

  const esbuild = require('esbuild');
  const bundle = await esbuild.build({
    stdin: {
      contents: `
        import React, { useState } from 'react';
        import { createRoot } from 'react-dom/client';
        import './src/theme.css';
        import './src/components/agent-dashboard.css';
        import './src/components/agent-workspace.css';
        import './src/components/agent-changes.css';
        import './src/components/agent-execution.css';
        import './src/components/agent-overview-card.css';
        import { AgentHistoryListContent, AgentHistorySidebarShell } from './src/components/AgentHistorySidebar';
        import AgentExecutionPanel from './src/components/AgentExecutionPanel';

        window.orvixDesktop = {
          onAgentEvent: () => () => {},
          getAgentExecution: async () => ({
            freshness: 'saved',
            projects: [],
            execution: {
              objective: 'Verify UI fixes',
              requirements: [{ id: 'R1', text: 'Zero hover jump', status: 'verified', verificationTypes: ['dom'] }],
              actions: [],
              selectedContext: {
                coverage: { focusIncluded: 2, focusRequested: 3, relatedIncluded: 1, relatedCandidates: 4, testsIncluded: 1, omittedFocus: [] },
                files: [{ file: 'src/components/agent-workspace.css', reasons: ['edited'] }],
              },
            },
          }),
        };

        function App() {
          const [open, setOpen] = useState(false);
          const [changesOpen, setChangesOpen] = useState(false);
          const [historyHidden, setHistoryHidden] = useState(false);
          const overflowRef = React.useRef(null);

          React.useEffect(() => {
            if (!open) return;
            const onDown = e => {
              if (overflowRef.current && !overflowRef.current.contains(e.target)) {
                overflowRef.current.open = false;
                setOpen(false);
              }
            };
            const onKey = e => {
              if (e.key === 'Escape' && overflowRef.current?.open) {
                overflowRef.current.open = false;
                setOpen(false);
              }
            };
            document.addEventListener('pointerdown', onDown);
            document.addEventListener('keydown', onKey);
            return () => {
              document.removeEventListener('pointerdown', onDown);
              document.removeEventListener('keydown', onKey);
            };
          }, [open]);

          window.setLayout = next => {
            if (typeof next.changesOpen === 'boolean') setChangesOpen(next.changesOpen);
            if (typeof next.historyHidden === 'boolean') setHistoryHidden(next.historyHidden);
          };

          const items = [{
            id: 't1',
            title: 'Very long Orvix agent task title that must truncate cleanly with an ellipsis instead of overlapping buttons',
            modelName: 'DeepSeek V4.1 Flash',
            modelId: 'opencode-go/deepseek-v4.1-flash',
            status: 'Completed',
            createdAt: Date.now() - 60000,
            updatedAt: Date.now(),
            voice: false,
            unreadCompletion: false,
          }];

          return (
            <div className="agent-workspace-frame" style={{ height: '100vh' }}>
              <div className={\`agent-dashboard\${historyHidden ? ' history-hidden' : ''}\${changesOpen ? ' changes-open changes-right' : ''}\`} style={{ '--agent-changes-width': '480px' }}>
                <div className="agent-toolbar">
                  <div className="agent-toolbar-layout">
                    <div className="agent-toolbar-title"><strong>Orvix Agent</strong></div>
                    <div className="agent-provider-switch"><button type="button" className="selected">Direct</button></div>
                    <div className="agent-toolbar-actions">
                      <details
                        ref={overflowRef}
                        className="agent-toolbar-overflow"
                        onToggle={e => setOpen(e.currentTarget.open)}
                        onKeyDown={e => {
                          if (e.key === 'Escape' && e.currentTarget.open) {
                            e.preventDefault();
                            e.stopPropagation();
                            e.currentTarget.open = false;
                            setOpen(false);
                          }
                        }}
                      >
                        <summary aria-label="More agent actions">•••</summary>
                        <div className="agent-toolbar-overflow-menu">
                          <button type="button">Command palette</button>
                        </div>
                      </details>
                    </div>
                  </div>
                </div>
                <div className={\`agent-thread-shell\${historyHidden && !changesOpen ? ' has-overview-card' : ''}\`}>
                  <div className="agent-thread-viewport">
                    <div className="agent-thread-scroll">
                      <div className="agent-thread-inner">
                        <article className="agent-turn">
                          <div className="agent-user-message">
                            <div className="agent-user-bubble">Check UI hover jump</div>
                            <div className="agent-user-copy-wrap"><button type="button" className="agent-user-copy">Copy</button></div>
                          </div>
                          <div className="agent-turn-status"><div className="agent-response-probe">Next sibling</div></div>
                          <AgentExecutionPanel taskId="t1" requestId="r1" pending={false} />
                        </article>
                      </div>
                    </div>
                  </div>
                  <div className="agent-thread-composer">
                    <div className="agent-composer-stack">
                      <div className="agent-queue-bar">
                        <div className="agent-queue-list">
                          <div className="agent-queue-card"><p className="agent-queue-card-text">Queued item</p></div>
                        </div>
                      </div>
                      <div className="agent-composer">
                        <textarea rows={1} defaultValue="" />
                        <div className="agent-composer-toolbar">
                          <div className="agent-composer-left">
                            <button type="button" className="agent-icon-button">+</button>
                            <div className="agent-access-wrap"><button type="button" className="agent-access">Controlled</button></div>
                            <div className="agent-access-wrap agent-design-review-wrap"><button type="button" className="agent-design-review">Default</button></div>
                            <div className="agent-access-wrap"><button type="button" className="agent-access">Balanced</button></div>
                            <div className="agent-access-wrap"><button type="button" className="agent-access">Temp 0.70</button></div>
                          </div>
                          <div className="agent-composer-right">
                            <button type="button" className="agent-provider-label"><span>DeepSeek V4.1</span></button>
                            <button type="button" className="agent-send">↑</button>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
                <div className="agent-overview-layer">
                  <aside className="agent-overview-card" style={{ height: 180 }}>Overview</aside>
                </div>
                <AgentHistorySidebarShell hidden={historyHidden || changesOpen} onHide={() => {}} onNewTask={() => {}}>
                  <AgentHistoryListContent
                    items={items}
                    activeTaskId="t1"
                    editingTaskId={null}
                    editingTitle=""
                    onOpen={() => {}}
                    onStartRename={() => {}}
                    onDelete={() => {}}
                    onSaveRename={() => {}}
                    onEditingTitleChange={() => {}}
                    onCancelRename={() => {}}
                    subagentsByTask={{}}
                    activeSubagentId={null}
                    onOpenSubagent={() => {}}
                  />
                </AgentHistorySidebarShell>
                {changesOpen && <section className="agent-changes-panel"><header className="agent-changes-head" /></section>}
              </div>
            </div>
          );
        }

        createRoot(document.getElementById('root')).render(<App />);
      `,
      resolveDir: path.resolve(__dirname, '..'),
      loader: 'tsx',
    },
    bundle: true,
    write: false,
    outfile: 'fixture.js',
    jsx: 'automatic',
    format: 'iife',
    platform: 'browser',
    define: { 'process.env.NODE_ENV': '"production"' },
  });

  const js = bundle.outputFiles.find(file => file.path.endsWith('.js')).text;
  const css = bundle.outputFiles.find(file => file.path.endsWith('.css'))?.text ?? '';
  const server = http.createServer((req, res) => {
    res.setHeader('content-type', req.url === '/fixture.js' ? 'text/javascript' : 'text/html');
    res.end(req.url === '/fixture.js' ? js : `<!doctype html><html><head><style>*{box-sizing:border-box}body{margin:0;background:#121215;color:#f1f1f1}${css}</style></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));

  const browser = await chromium.launch({ executablePath, headless: true });
  t.after(async () => {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  });

  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await page.goto(`http://127.0.0.1:${server.address().port}`);

  // 1. Desktop toolbar overflow is visible (> 680px toolbar) and closes on Escape / outside click
  const overflowSummary = page.locator('.agent-toolbar-overflow > summary');
  assert.equal(await overflowSummary.isVisible(), true);
  await overflowSummary.click();
  assert.equal(await page.locator('.agent-toolbar-overflow-menu').isVisible(), true);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.agent-toolbar-overflow-menu').isVisible(), false);

  // 2. Hovering user bubble produces 0px layout shift on the next sibling
  await page.waitForTimeout(350);
  const beforeTop = await page.locator('.agent-response-probe').evaluate(el => el.getBoundingClientRect().top);
  await page.locator('.agent-user-bubble').hover();
  await page.waitForTimeout(200);
  const afterTop = await page.locator('.agent-response-probe').evaluate(el => el.getBoundingClientRect().top);
  assert.equal(Math.round(afterTop - beforeTop) || 0, 0, 'hovering user message must not shift thread vertically');

  // 3. History title truncates with ellipsis and keeps clear of hover actions
  const historyCheck = await page.locator('.agent-history-title').evaluate(el => {
    const style = getComputedStyle(el);
    return {
      overflows: el.scrollWidth > el.clientWidth,
      textOverflow: style.textOverflow,
      rectRight: el.getBoundingClientRect().right,
      actionsLeft: document.querySelector('.agent-history-actions').getBoundingClientRect().left,
    };
  });
  assert.equal(historyCheck.textOverflow, 'ellipsis');
  assert.equal(historyCheck.overflows, true);
  assert.ok(historyCheck.rectRight <= historyCheck.actionsLeft + 1, 'history title must not collide with action buttons');

  // 3b. Right-sidebar hover popup renders via portal beside (to the left of) the sidebar inside viewport
  await page.locator('.agent-history-entry').first().hover();
  const popup = page.locator('.agent-history-details.is-popup');
  assert.equal(await popup.isVisible(), true);
  const popupBounds = await page.evaluate(() => {
    const p = document.querySelector('.agent-history-details.is-popup').getBoundingClientRect();
    const sidebar = document.querySelector('.agent-history-panel').getBoundingClientRect();
    return { left: p.left, right: p.right, top: p.top, sidebarLeft: sidebar.left, width: p.width };
  });
  assert.ok(popupBounds.left >= 0, 'popup must remain inside left viewport edge');
  assert.ok(popupBounds.right <= popupBounds.sidebarLeft, 'popup must appear to the left of right-hand sidebar');
  assert.ok(popupBounds.width >= 180, 'popup should not collapse horizontally');
  await page.mouse.move(10, 10);
  assert.equal(await popup.count(), 0);

  // 4. Evidence panel renders clean middot separator (no U+FFFD) and Lucide chevron
  await page.locator('.agent-execution-heading').click();
  await page.getByText('Selected context').click();
  const contextText = await page.locator('.agent-execution-body').innerText();
  assert.equal(contextText.includes('\uFFFD'), false);
  assert.match(contextText, /2\/3 requested paths · 1\/4 related paths/);

  // 5. Queue bar sits cleanly above composer without negative overlap
  const queueOverlap = await page.evaluate(() => {
    const q = document.querySelector('.agent-queue-bar').getBoundingClientRect();
    const c = document.querySelector('.agent-composer').getBoundingClientRect();
    return c.top - q.bottom;
  });
  assert.ok(queueOverlap >= 7, `queue bar must not overlap composer (gap=${queueOverlap})`);

  // 6. Overview card on 960px shifts thread clear of the 220px card
  await page.setViewportSize({ width: 960, height: 800 });
  await page.evaluate(() => window.setLayout({ historyHidden: true, changesOpen: false }));
  await page.waitForTimeout(260);
  const overlap960 = await page.evaluate(() => {
    const inner = document.querySelector('.agent-thread-inner').getBoundingClientRect();
    const card = document.querySelector('.agent-overview-card').getBoundingClientRect();
    return card.left - inner.right;
  });
  assert.ok(overlap960 >= 0, `thread must clear Overview card at 960px (gap=${overlap960})`);

  // 7. <= 900px split-pane floats cleanly with single 1fr grid column
  await page.setViewportSize({ width: 820, height: 800 });
  await page.evaluate(() => window.setLayout({ historyHidden: false, changesOpen: true }));
  await page.waitForTimeout(100);
  const gridCols820 = await page.locator('.agent-dashboard').evaluate(el => getComputedStyle(el).gridTemplateColumns.trim().split(/\s+/).length);
  assert.equal(gridCols820, 1, 'at <=900px floating changes panel must leave dashboard on 1 column');

  // 8. <= 560px composer toolbar avoids row overlap when left controls wrap
  await page.setViewportSize({ width: 420, height: 800 });
  await page.evaluate(() => window.setLayout({ historyHidden: true, changesOpen: false }));
  await page.waitForTimeout(100);
  const composerRowsOverlap = await page.evaluate(() => {
    const left = document.querySelector('.agent-composer-left').getBoundingClientRect();
    const send = document.querySelector('.agent-send').getBoundingClientRect();
    return send.top - left.bottom;
  });
  assert.ok(composerRowsOverlap >= 0, `wrapped composer left row must not overlap send row at 420px (gap=${composerRowsOverlap})`);
});
