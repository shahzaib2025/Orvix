const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { chromium } = require('playwright-core');

async function main() {
  const root = path.resolve(__dirname, '..');
  const bundle = await require('esbuild').build({
    stdin: {
      contents: `
        import {useState} from 'react';
        import {createRoot} from 'react-dom/client';
        import AgentChanges from './src/components/AgentChanges';
        const tab = (id, title, taskId = 'fixture', loading = false) => ({ id, taskId, url: 'https://example.com/' + id, title, loading, canGoBack: false, canGoForward: false, error: '' });
        let taskId = 'fixture';
        const tasks = {
          fixture: { tabs: [tab('tab_one', 'Premium Checkout | FlorianBD'), tab('tab_two', 'Docs and examples')], focusedTabId: 'tab_one' },
          other: { tabs: [tab('tab_other', 'Other session tab', 'other')], focusedTabId: 'tab_other' },
        };
        const current = () => tasks[taskId];
        const state = () => ({ taskId, tabs: current().tabs, focusedTabId: current().focusedTabId, visible: false });
        const taskState = requested => {
          const record = tasks[requested];
          return { taskId: requested, tabs: record?.tabs ?? [], focusedTabId: record?.focusedTabId ?? null, visible: false };
        };
        window.fixture = { calls: [] };
        window.orvixDesktop = {
          browserOpen: async input => { if (input?.taskId) taskId = input.taskId; window.fixture.calls.push(['open', input?.taskId]); return state(); },
          browserCreateTab: async input => { window.fixture.calls.push(['create', input.url, input.taskId]); const next = tab('tab_' + (current().tabs.length + 1), 'New tab ' + (current().tabs.length + 1), taskId); current().tabs = [...current().tabs, next]; current().focusedTabId = next.id; return state(); },
          browserCloseTab: async input => { window.fixture.calls.push(['close', input.tabId]); current().tabs = current().tabs.filter(item => item.id !== input.tabId); if (current().focusedTabId === input.tabId) current().focusedTabId = current().tabs[0]?.id ?? null; return { ...state(), visible: Boolean(current().tabs.length) }; },
          browserActivateTab: async input => { window.fixture.calls.push(['activate', input.tabId]); current().focusedTabId = input.tabId; return state(); },
          browserNavigate: async input => { window.fixture.calls.push(['navigate', input.url]); return state(); },
          browserGetState: async input => { const requested = input?.taskId ?? taskId; window.fixture.calls.push(['get', requested]); return taskState(requested); },
          browserSetBounds: async input => { window.fixture.calls.push(['bounds', input.x, input.y, input.width, input.height, input.taskId]); return state(); },
          browserSetVisible: async input => { window.fixture.calls.push(['visible', input.visible, input.focus, input.taskId]); return { ...state(), visible: input.visible }; },
          browserSetForeground: async input => { taskId = input?.taskId ?? taskId; window.fixture.calls.push(['foreground', input?.taskId]); return state(); },
          onBrowserState: () => () => {},
        };
        function Fixture() {
          const [active, setActive] = useState(true);
          const [task, setTask] = useState(taskId);
          const switchTask = () => {
            const next = task === 'fixture' ? 'other' : 'fixture';
            taskId = next;
            setTask(next);
          };
          return <>
            <button id="switch-task" onClick={switchTask}>Switch task</button>
            <div className="agent-dashboard changes-open changes-right" style={{width: 720, height: 620, display: 'flex', position: 'relative'}}>
              <AgentChanges taskId={task} workspaces={[]} files={[]}
                nativeBrowserActive={active} nativeBrowserInitialUrl="about:blank"
                onNativeBrowserActiveChange={value => { window.fixture.calls.push(['active', value]); setActive(value); }}
                dockSide="right" width={720} minimized={false} maximized={false}
                onResize={() => {}} onDockChange={() => {}} onToggleMinimize={() => {}}
                onToggleMaximize={() => {}} onClose={() => {}} onUpdated={() => {}} />
            </div>
          </>;
        }
        createRoot(document.getElementById('root')).render(<Fixture/>);
      `,
      resolveDir: root,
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
  const server = http.createServer((request, response) => {
    response.setHeader('content-type', request.url === '/fixture.js' ? 'text/javascript' : 'text/html');
    response.end(request.url === '/fixture.js' ? js : `<!doctype html><html><head><style>*{box-sizing:border-box}html,body,#root{height:100%;margin:0}.agent-changes-panel{flex:1;width:100%;height:100%}${css}</style></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>`);
  });
  let browser;
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const executablePath = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/chromium', '/usr/bin/google-chrome'].find(file => fs.existsSync(file));
    assert.ok(executablePath, 'Chrome or Edge is required');
    browser = await chromium.launch({ executablePath, headless: true });
    const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    await page.locator('.agent-browser-tab').first().waitFor();

    assert.equal(await page.locator('.native-browser-tabbar').count(), 0, 'browser tab bar is removed');
    assert.equal(await page.locator('.agent-browser-tab').count(), 2, 'browser tabs render as header pills');
    assert.equal(await page.locator('.agent-browser-tab.selected [role="tab"]').innerText(), 'Premium Checkout | FlorianBD');
    assert.equal(await page.locator('.agent-changes-head .agent-editor-add-tab').getAttribute('aria-label'), 'Open a new browser tab');

    await page.locator('#switch-task').click();
    await page.waitForFunction(() => window.fixture.calls.some(call => call[0] === 'get' && call[1] === 'other'));
    await page.waitForFunction(() => window.fixture.calls.some(call => call[0] === 'open' && call[1] === 'other'));
    await page.waitForFunction(() => document.querySelectorAll('.agent-browser-tab').length === 1);
    assert.equal(await page.locator('.agent-browser-tab [role="tab"]').innerText(), 'Other session tab', 'task switch replaces the visible tabs');
    assert.equal(await page.locator('.agent-browser-tab.selected [role="tab"]').innerText(), 'Other session tab', 'task switch selects the scoped task tab');
    await page.locator('#switch-task').click();
    await page.waitForFunction(() => document.querySelectorAll('.agent-browser-tab').length === 2);
    await page.waitForFunction(() => window.fixture.calls.some(call => call[0] === 'get' && call[1] === 'fixture'));
    assert.equal(await page.locator('.agent-browser-tab.selected [role="tab"]').innerText(), 'Premium Checkout | FlorianBD', 'returning to a task restores its own tabs');

    await page.waitForFunction(() => window.fixture.calls.some(call => call[0] === 'bounds' && call[3] > 2 && call[4] > 2));
    const boundsBeforeShift = await page.evaluate(() => window.fixture.calls.filter(call => call[0] === 'bounds').at(-1)?.[1] ?? -1);
    await page.evaluate(() => { document.querySelector('.agent-dashboard').style.transform = 'translateX(24px)'; });
    await page.waitForFunction(previous => window.fixture.calls.some(call => call[0] === 'bounds' && call[1] >= previous + 20), boundsBeforeShift);

    const overflow = page.locator('.agent-changes-overflow > summary');
    await overflow.click();
    await page.waitForFunction(() => window.fixture.calls.some(call => call[0] === 'visible' && call[1] === false));
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => window.fixture.calls.some(call => call[0] === 'visible' && call[1] === true && call[2] === false));

    await overflow.click();
    await page.getByRole('button', { name: 'Close browser view' }).click();
    await page.waitForFunction(() => window.fixture.calls.some(call => call[0] === 'active' && call[1] === false));
    assert.equal(await page.locator('.agent-browser-tab').count(), 2, 'closing the view keeps browser tabs available');
    assert.equal(await page.locator('.agent-browser-tab.selected').count(), 0);
    assert.equal(await page.locator('.agent-changes-native-browser-body').isVisible(), false);
    await page.getByRole('tab', { name: 'Premium Checkout | FlorianBD' }).click();
    await page.waitForFunction(() => window.fixture.calls.some(call => call[0] === 'active' && call[1] === true));
    assert.equal(await page.locator('.agent-changes-native-browser-body').isVisible(), true);

    await page.getByRole('tab', { name: 'Docs and examples' }).click();
    await page.waitForFunction(() => window.fixture.calls.some(call => call[0] === 'activate' && call[1] === 'tab_two'));
    assert.equal(await page.locator('.agent-browser-tab.selected [role="tab"]').innerText(), 'Docs and examples');

    const visibleCallsBeforeNewTab = await page.evaluate(() => window.fixture.calls.filter(call => call[0] === 'visible' && call[1] === true).length);
    await page.getByRole('button', { name: 'Open a new browser tab' }).click();
    await page.waitForFunction(() => document.querySelectorAll('.agent-browser-tab').length === 3);
    await page.waitForFunction(previous => window.fixture.calls.filter(call => call[0] === 'visible' && call[1] === true).length > previous, visibleCallsBeforeNewTab);

    await page.getByRole('tab', { name: 'Run insights' }).click();
    assert.equal(await page.locator('.agent-browser-tab.selected').count(), 0, 'browser pills lose selection outside the browser view');
    assert.equal(await page.locator('.agent-changes-native-browser-body').isVisible(), false, 'browser panel hides behind file views');
    await page.getByRole('tab', { name: 'Docs and examples' }).click();
    await page.waitForFunction(() => window.fixture.calls.some(call => call[0] === 'active' && call[1] === true));
    assert.equal(await page.locator('.agent-browser-tab.selected [role="tab"]').innerText(), 'Docs and examples');

    await page.getByRole('button', { name: 'Close Docs and examples browser tab' }).click();
    await page.waitForFunction(() => document.querySelectorAll('.agent-browser-tab').length === 2);
    await page.getByRole('tab', { name: 'New tab 3' }).click();
    await page.waitForFunction(() => document.querySelector('.agent-browser-tab.selected [role="tab"]')?.textContent === 'New tab 3');
    await page.getByRole('button', { name: 'Close New tab 3 browser tab' }).click();
    await page.waitForFunction(() => document.querySelectorAll('.agent-browser-tab').length === 1);
    await page.getByRole('button', { name: 'Close Premium Checkout | FlorianBD browser tab' }).click();
    await page.waitForFunction(() => !document.querySelector('.agent-browser-tab'));
    await page.waitForFunction(() => window.fixture.calls.some(call => call[0] === 'active' && call[1] === false));

    const calls = await page.evaluate(() => window.fixture.calls);
    assert.ok(calls.some(call => call[0] === 'visible' && call[1] === true && call[2] === true), 'opening the browser focuses the native view');
    assert.ok(calls.some(call => call[0] === 'visible' && call[1] === true && call[2] === false), 'closing a renderer overlay restores the view without stealing focus');
    console.log('PASS: Browser pages live in the changes-pill strip; tab focus/close/new, task-scoped switching, overlay hiding, panel-position bound updates, and last-tab deactivation work.');
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
