const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright-core');

async function main() {
  const bundle = await require('esbuild').build({
    stdin: {
      contents: "import {createRoot} from 'react-dom/client'; import App from './src/App'; import './src/styles.css'; import './src/theme.css'; createRoot(document.getElementById('root')).render(<App/>);",
      resolveDir: path.resolve(__dirname, '..'),
      loader: 'tsx',
    },
    bundle: true,
    write: false,
    outfile: 'swarm-ui-fixture.js',
    jsx: 'automatic',
    format: 'iife',
    platform: 'browser',
    loader: { '.png': 'dataurl' },
    define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [{
      name: 'unused-voice',
      setup(build) {
        build.onResolve({ filter: /^\.\/liveVoice$/ }, () => ({ path: 'voice', namespace: 'fixture' }));
        build.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents: 'export class VoiceSession {}', loader: 'js' }));
      },
    }],
  });

  const javascript = bundle.outputFiles.find(file => file.path.endsWith('.js')).text;
  const css = bundle.outputFiles.find(file => file.path.endsWith('.css'))?.text ?? '';
  const server = http.createServer((request, response) => {
    response.setHeader('content-type', request.url === '/app.js' ? 'text/javascript' : 'text/html');
    response.end(request.url === '/app.js'
      ? javascript
      : `<!doctype html><html><head><style>${css}</style></head><body><div id="root"></div><script src="/app.js"></script></body></html>`);
  });

  let browser;
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const executablePath = [
      'C:/Program Files/Google/Chrome/Application/chrome.exe',
      'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
      '/usr/bin/chromium',
      '/usr/bin/google-chrome',
    ].find(file => fs.existsSync(file));
    assert.ok(executablePath, 'Chrome or Edge is required');
    browser = await chromium.launch({ executablePath, headless: true });
    const page = await browser.newPage({ viewport: { width: 1440, height: 940 } });
    const errors = [];
    page.on('pageerror', error => {
      errors.push(error.message);
      console.error('PAGEERROR:', error.message);
    });

    await page.addInitScript(() => {
      if (window.top !== window) return;
      const now = Date.now();
      const tasks = [{
        id: 'task-swarm-ui',
        title: 'Swarm Smoke Task',
        projectId: null,
        accessMode: 'Full access',
        accessModeVersion: 2,
        designProfile: 'normal',
        designReviewMode: 'quality',
        modelId: 'opencode/big-pickle',
        updatedAt: now,
        turns: [{
          id: 'turn-1',
          prompt: '/swarm Build API and QA verification',
          attachments: [],
          provider: 'OpenCode',
          modelId: 'opencode/big-pickle',
          accessMode: 'Full access',
          reply: 'Swarm ready.',
          status: 'done',
          createdAt: now,
          completedAt: now,
        }],
      }];

      let swarmConfig = { maxConcurrentWorkers: 3, defaultIsolation: 'branch', allowWorktreeShell: true };
      const boardState = {
        version: 1,
        taskId: 'task-swarm-ui',
        title: 'API & QA Swarm',
        goal: 'Ship endpoints in parallel worktrees and verify integration tests.',
        status: 'active',
        coordinator: { state: 'waiting', modelId: 'opencode/big-pickle', unreadCount: 1, updatedAt: now },
        members: {
          api: {
            name: 'api',
            subagentId: 'sub-11111111-1111-4111-8111-111111111111',
            parentName: 'coordinator',
            role: 'worker',
            agentId: 'worker',
            modelId: 'opencode/big-pickle',
            thinkingVariant: null,
            workspaceMode: 'branch',
            workspacePath: 'C:/worktrees/api',
            branchName: 'swarm/api',
            state: 'waiting',
            unreadCount: 0,
            lastSummary: 'Implemented /api/orders route and schema validator cleanly.',
            lastError: null,
            createdAt: now,
            updatedAt: now,
          },
          qa: {
            name: 'qa',
            subagentId: 'sub-22222222-2222-4222-8222-222222222222',
            parentName: 'coordinator',
            role: 'verifier',
            agentId: 'verifier',
            modelId: 'google/gemini-2.5-flash',
            thinkingVariant: null,
            workspaceMode: 'inherit',
            workspacePath: 'C:/repo',
            branchName: '',
            state: 'working',
            unreadCount: 1,
            lastSummary: 'Running integration suite.',
            lastError: null,
            createdAt: now + 10,
            updatedAt: now + 10,
          },
        },
        groups: [{ id: 'core', title: 'Core Delivery', workerNames: ['api', 'qa'], status: 'active', createdAt: now, updatedAt: now }],
        posts: [
          { id: 'p1', seq: 1, author: 'coordinator', mentions: ['api'], kind: 'brief', body: '@api Build /api/orders endpoint cleanly.', at: now },
          { id: 'p2', seq: 2, author: 'api', mentions: ['coordinator', 'qa'], kind: 'handoff', body: '@coordinator @qa Route implemented cleanly, ready for QA verification.', at: now + 500 },
        ],
        createdAt: now,
        updatedAt: now,
      };

      const subagents = [
        {
          id: 'sub-11111111-1111-4111-8111-111111111111',
          parentTaskId: 'task-swarm-ui',
          parentRequestId: 'turn-1',
          agentId: 'worker',
          agentLabel: 'Swarm Worker',
          title: '@api (Swarm Worker)',
          description: 'Build /api/orders',
          status: 'completed',
          accessMode: 'Full access',
          modelId: 'opencode/big-pickle',
          thinkingVariant: null,
          temperature: null,
          workspace: 'C:/worktrees/api',
          isolation: 'branch',
          branchName: 'swarm/api',
          mergeStatus: 'pending',
          writeLease: 'none',
          swarmMemberName: 'api',
          startedAt: now,
          completedAt: now + 500,
          summary: 'Implemented /api/orders',
          error: null,
          usage: null,
          changes: [{ path: 'src/orders.ts', kind: 'created', added: 42, deleted: 0 }],
          sessionId: 'sub-11111111-1111-4111-8111-111111111111',
          requestId: 'r1',
          background: true,
          updatedAt: now + 500,
        },
      ];

      const listeners = new Set();
      window.swarmUiCalls = { posts: [], actions: [], configSaves: [] };
      localStorage.setItem('orvix.activeAgentTask', 'task-swarm-ui');
      localStorage.setItem('orvix.agentHistoryOpen', 'true');

      window.orvixDesktop = {
        getFastSettings: async () => ({ desktopEnabled: false, workerEnabled: false, workerModel: 'fixture', transcriptionHints: false, conversationRefinementEnabled: false }),
        onFastWorkEvent: () => () => {},
        listTinyAgents: async () => ({ rules: [], history: [], shutdownPending: null }),
        onTinyAgentEvent: () => () => {},
        onNotificationOpen: () => () => {},
        getAgentNotifications: async () => ({ items: [], storageError: null }),
        onAgentNotifications: () => () => {},
        onCompanionMemoryChanged: () => () => {},
        listCompanionMemories: async () => ({ enabled: true, revision: 0, contextFloor: 0, records: [], limit: 250, textLimit: 500, error: '' }),
        getOpenCodeStatus: async () => ({ canPersist: true, zen: { configured: true }, go: { configured: false }, kilo: { configured: false }, google: { configured: false, keys: [] }, nara: { configured: false, keys: [] }, groq: { configured: false, keys: [] }, cerebras: { configured: false, keys: [] } }),
        getOpenCodeModels: async () => ({ updatedAt: Date.now(), stale: false, error: '', excluded: [], models: [{ id: 'opencode/big-pickle', name: 'Big Pickle', route: 'chat', input: ['text'] }] }),
        getKiloModels: async () => ({ updatedAt: Date.now(), stale: false, error: '', models: [] }),
        onOpenCodeCatalog: () => () => {},
        getOpenCodeKeepAlive: async () => ({ keepAlive: false }),
        getAgentWorkers: async () => ({ workers: {} }),
        readAgentTasks: async () => structuredClone(tasks),
        writeAgentTasks: async () => true,
        getAgentWorkspaces: async () => [],
        getAgentChanges: async () => [],
        getAgentDeliverables: async () => [],
        getAgentTaskMemory: async () => null,
        getAgentCheckpoint: async () => null,
        getAgentExecution: async () => ({ execution: null, projects: [], freshness: 'saved' }),
        getAgentScorecard: async () => ({ attempts: 1, active: 0, verified: 0, partial: 0, failed: 0, cancelled: 0, interrupted: 0, firstAttempt: { passed: 0, total: 0, rate: 0 }, repeatConsistency: { passedGroups: 0, groups: 0, rate: null }, recovery: { passed: 0, total: 0, rate: null }, regressions: { compared: 0, failed: 0, rate: null }, unsupportedClaimsBlocked: 0, falseCompletionRate: null, tools: [], note: '' }),
        getAgentQuestion: async () => null,
        getAgentApproval: async () => null,
        getAgentSubagents: async () => structuredClone(subagents),
        getAgentSubagentProfiles: async () => [],
        getAgentSwarmBoard: async () => structuredClone(boardState),
        postToAgentSwarmBoard: async (_tId, message) => {
          window.swarmUiCalls.posts.push(message);
          const p = { id: `p-${Date.now()}`, seq: boardState.posts.length + 1, author: 'user', mentions: ['api'], kind: 'post', body: message, at: Date.now() };
          boardState.posts.push(p);
          const snap = structuredClone(boardState);
          listeners.forEach(fn => fn({ type: 'swarm', taskId: 'task-swarm-ui', requestId: 'r', swarm: snap }));
          return { board: snap, post: p, wakeTargets: ['api'] };
        },
        actOnAgentSwarmWorker: async (_tId, name, action, payload) => {
          window.swarmUiCalls.actions.push({ name, action, payload });
          if (action === 'resume') boardState.members[name].state = 'working';
          if (action === 'merge') subagents[0].mergeStatus = 'merged';
          return { board: structuredClone(boardState) };
        },
        getAgentSwarmConfig: async () => ({ ...swarmConfig }),
        saveAgentSwarmConfig: async patch => {
          swarmConfig = { ...swarmConfig, ...patch };
          window.swarmUiCalls.configSaves.push(swarmConfig);
          return { ...swarmConfig };
        },
        onAgentEvent: cb => { listeners.add(cb); return () => listeners.delete(cb); },
        logLive: () => {},
      };
    });

    await page.goto(`http://127.0.0.1:${server.address().port}`);
    await page.locator('.sidebar .nav-item').filter({ hasText: 'Agent' }).first().click();

    // 1. Verify /swarm slash command popup in composer
    const prompt = page.getByRole('textbox', { name: 'Agent prompt', exact: true });
    await prompt.click();
    await prompt.fill('/sw');
    const swarmOption = page.locator('#agent-slash-suggestions [role="option"]').filter({
      has: page.locator('.agent-slash-name', { hasText: /^swarm$/ }),
    });
    await swarmOption.waitFor();
    await swarmOption.click();
    assert.equal(await prompt.inputValue(), '/swarm ');

    // 2. Open Swarm Board from sidebar pill (ensuring history sidebar is open) and verify toolbar toggle
    const showHistoryBtn = page.getByRole('button', { name: 'Show agent history', exact: true });
    if (await showHistoryBtn.isVisible()) {
      await showHistoryBtn.click();
    }
    const toolbarToggle = page.getByRole('button', { name: 'Toggle Swarm Agent Board', exact: true });
    await toolbarToggle.waitFor();
    const sidebarEntry = page.getByRole('button', { name: 'Open Swarm Agent Board', exact: true });
    await sidebarEntry.waitFor();
    assert.match(await sidebarEntry.innerText(), /2 workers/);
    await sidebarEntry.click();

    // 3. Verify Swarm Board roster cards, groups, posts, @mention composer, and worker actions
    const boardRegion = page.getByRole('region', { name: 'Swarm Agent Board', exact: true });
    await boardRegion.waitFor();
    await boardRegion.getByText('API & QA Swarm', { exact: true }).waitFor();
    await boardRegion.getByText('Core Delivery', { exact: true }).waitFor();
    await boardRegion.getByText('@api', { exact: true }).first().waitFor();
    await boardRegion.getByText('swarm/api', { exact: true }).waitFor();

    await boardRegion.getByRole('button', { name: 'Handoffs', exact: true }).click();
    await boardRegion.getByText('@coordinator @qa Route implemented cleanly, ready for QA verification.', { exact: true }).waitFor();

    await boardRegion.locator('.swarm-mention-chips').getByRole('button', { name: '@api', exact: true }).click();
    const boardInput = page.getByRole('textbox', { name: 'Post message to Swarm Board', exact: true });
    await boardInput.fill('@api add rate limiting check');
    await boardRegion.getByRole('button', { name: 'Post', exact: true }).click();
    await page.waitForFunction(() => window.swarmUiCalls.posts.includes('@api add rate limiting check'));
    await boardRegion.getByRole('button', { name: 'All', exact: true }).click();
    await boardRegion.getByText('@api add rate limiting check', { exact: true }).waitFor();

    const backBtnBox = await boardRegion.getByRole('button', { name: 'Back to thread', exact: true }).boundingBox();
    assert.ok(backBtnBox && backBtnBox.height < 42, `Back to thread should stay single-line, height=${backBtnBox?.height}`);

    if (process.env.ORVIX_SWARM_SCREENSHOT) {
      await page.screenshot({ path: process.env.ORVIX_SWARM_SCREENSHOT });
    }

    await boardRegion.getByRole('button', { name: 'Merge', exact: true }).click();
    await page.waitForFunction(() => window.swarmUiCalls.actions.some(a => a.name === 'api' && a.action === 'merge'));

    // 4. Verify Swarm Orchestration Guardrails settings inside Settings -> Agent & Profiles
    await page.locator('.sidebar button[aria-label="Settings"], .sidebar .nav-item:has-text("Settings")').last().click();
    await page.waitForTimeout(200);
    if (!(await page.locator('.settings-nav-btn').count())) {
      await page.evaluate(() => window.dispatchEvent(new CustomEvent('orvix:navigate', { detail: { page: 'settings', settingsTab: 'agent' } })));
    }
    const agentTabBtn = page.locator('.settings-nav-btn').filter({ hasText: 'Agent & Profiles' });
    await agentTabBtn.waitFor();
    await agentTabBtn.click();
    const maxInput = page.getByLabel('Max Concurrent Workers (1–6)');
    await maxInput.waitFor();
    await maxInput.scrollIntoViewIfNeeded();
    await maxInput.fill('4');
    await page.getByRole('button', { name: 'Save Swarm Guardrails', exact: true }).click();
    await page.waitForFunction(() => window.swarmUiCalls.configSaves.at(-1)?.maxConcurrentWorkers === 4);

    assert.deepEqual(errors, [], `Unexpected page errors: ${errors.join('; ')}`);
    console.log('PASS: Swarm slash command, Swarm Board Bento UI, @mention posting, merge control, and Settings guardrails work without page errors.');
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
}

main().catch(err => {
  console.error(err);
  process.exitCode = 1;
});
