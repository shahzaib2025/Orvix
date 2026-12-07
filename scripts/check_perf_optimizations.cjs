const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const esbuild = require('esbuild');

const repoRoot = path.resolve(__dirname, '..');

async function loadTsModule(relPath, tempDir, outName) {
  const outfile = path.join(tempDir, outName);
  await esbuild.build({
    entryPoints: [path.join(repoRoot, relPath)],
    outfile,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    logLevel: 'silent',
  });
  return require(outfile);
}

test('CSS removes dead :has(.agent-overview-card) and scrollable/static backdrop-filter passes', () => {
  const workspaceCss = fs.readFileSync(path.join(repoRoot, 'src/components/agent-workspace.css'), 'utf8');
  const dashboardCss = fs.readFileSync(path.join(repoRoot, 'src/components/agent-dashboard.css'), 'utf8');
  const subagentCss = fs.readFileSync(path.join(repoRoot, 'src/components/agent-subagents-preview.css'), 'utf8');

  assert.equal(workspaceCss.includes(':has(.agent-overview-card)'), false, 'dead :has(.agent-overview-card) removed');
  assert.match(workspaceCss, /\.agent-thread-shell:not\(\.is-empty\)\.has-overview-card\b/);

  const switchWs = workspaceCss.match(/\.agent-provider-switch\s*\{[^}]*\}/)?.[0] ?? '';
  const switchDb = dashboardCss.match(/\.agent-provider-switch\s*\{[^}]*\}/)?.[0] ?? '';
  const elemBox = dashboardCss.match(/\.agent-element-box\s*\{[^}]*\}/)?.[0] ?? '';
  const mainLoading = dashboardCss.match(/\.agent-chat-main-loading\s*\{[^}]*\}/)?.[0] ?? '';
  const topbar = subagentCss.match(/\.subagent-preview-topbar\s*\{[^}]*\}/)?.[0] ?? '';

  assert.equal(/backdrop-filter\s*:/.test(switchWs), false, 'workspace .agent-provider-switch avoids backdrop-filter');
  assert.equal(/backdrop-filter\s*:/.test(switchDb), false, 'dashboard .agent-provider-switch avoids backdrop-filter');
  assert.equal(/backdrop-filter\s*:/.test(elemBox), false, 'scrollable .agent-element-box avoids backdrop-filter');
  assert.equal(/backdrop-filter\s*:/.test(mainLoading), false, 'full-viewport .agent-chat-main-loading avoids backdrop-filter');
  assert.equal(/backdrop-filter\s*:/.test(topbar), false, '.subagent-preview-topbar avoids backdrop-filter');
});

test('deferredStorage coalesces burst writes off critical frames and flushes on page hide/unload', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-deferred-storage-'));
  const prevWindow = global.window;
  const prevDocument = global.document;
  const prevLocalStorage = global.localStorage;
  try {
    const windowListeners = new Map();
    const docListeners = new Map();
    const writes = [];
    const store = new Map();
    let hidden = false;

    const fakeWindow = {
      setTimeout: global.setTimeout.bind(global),
      clearTimeout: global.clearTimeout.bind(global),
      addEventListener(type, fn) {
        if (!windowListeners.has(type)) windowListeners.set(type, new Set());
        windowListeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        windowListeners.get(type)?.delete(fn);
      },
    };

    global.window = fakeWindow;
    global.document = {
      get visibilityState() {
        return hidden ? 'hidden' : 'visible';
      },
      addEventListener(type, fn) {
        if (!docListeners.has(type)) docListeners.set(type, new Set());
        docListeners.get(type).add(fn);
      },
    };
    global.localStorage = {
      setItem(k, v) {
        writes.push([k, v]);
        store.set(k, v);
      },
      getItem(k) {
        return store.get(k) ?? null;
      },
    };

    const { scheduleDeferredStorageWrite, flushDeferredStorageWrites } = await loadTsModule(
      'src/deferredStorage.ts',
      tempDir,
      'deferredStorage.cjs',
    );

    scheduleDeferredStorageWrite('orvix.homeConversations.v2', () => JSON.stringify([{ id: 1 }]), 60);
    scheduleDeferredStorageWrite('orvix.homeConversations.v2', () => JSON.stringify([{ id: 2 }]), 60);
    scheduleDeferredStorageWrite('orvix.homeConversations.v2', () => JSON.stringify([{ id: 3 }]), 60);

    // Burst writes should NOT serialize or block synchronously
    assert.equal(writes.length, 0);

    await new Promise(resolve => setTimeout(resolve, 90));
    assert.equal(writes.length, 1);
    assert.equal(store.get('orvix.homeConversations.v2'), JSON.stringify([{ id: 3 }]));

    // Pending write flushes synchronously when page hides or unloads
    scheduleDeferredStorageWrite('orvix.projects', () => JSON.stringify([{ id: 'p1' }]), 5000);
    assert.equal(store.has('orvix.projects'), false);
    hidden = true;
    for (const fn of docListeners.get('visibilitychange') ?? []) fn();
    assert.equal(store.get('orvix.projects'), JSON.stringify([{ id: 'p1' }]));

    scheduleDeferredStorageWrite('orvix.profile', () => JSON.stringify({ name: 'Orvix' }), 5000);
    for (const fn of windowListeners.get('beforeunload') ?? []) fn();
    assert.equal(store.get('orvix.profile'), JSON.stringify({ name: 'Orvix' }));

    flushDeferredStorageWrites();
  } finally {
    global.window = prevWindow;
    global.document = prevDocument;
    global.localStorage = prevLocalStorage;
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('subagentLiveStore isolates notifications per subagent and coalesces stream/tool deltas', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-subagent-store-'));
  const prevWindow = global.window;
  const prevRaf = global.requestAnimationFrame;
  const prevCancelRaf = global.cancelAnimationFrame;
  try {
    global.window = {
      setTimeout: global.setTimeout.bind(global),
      clearTimeout: global.clearTimeout.bind(global),
    };
    global.requestAnimationFrame = fn => global.setTimeout(() => fn(Date.now()), 0);
    global.cancelAnimationFrame = id => global.clearTimeout(id);

    const { createSubagentLiveStore } = await loadTsModule(
      'src/components/subagentLiveStore.ts',
      tempDir,
      'subagentLiveStore.cjs',
    );
    const store = createSubagentLiveStore();

    let countA = 0;
    let countB = 0;
    const unsubA = store.subscribe('child-a', () => countA++);
    const unsubB = store.subscribe('child-b', () => countB++);

    store.applyEvent({ type: 'stream', taskId: 'child-a', phase: 'delta', delta: 'Hello ' });
    store.applyEvent({ type: 'stream', taskId: 'child-a', phase: 'delta', delta: 'World' });
    store.applyEvent({
      type: 'tool',
      taskId: 'child-a',
      callId: 't-1',
      name: 'read_file',
      detail: 'src/App.tsx',
      phase: 'completed',
    });

    await new Promise(resolve => setTimeout(resolve, 80));

    assert.ok(countA >= 1, 'child-a subscriber notified');
    assert.equal(countB, 0, 'unrelated child-b subscriber is never notified');
    const snap = store.getSnapshot('child-a');
    assert.equal(snap.streamText, 'Hello World');
    assert.equal(snap.activity.length, 1);
    assert.equal(snap.activity[0].name, 'read_file');

    unsubA();
    unsubB();
  } finally {
    global.window = prevWindow;
    global.requestAnimationFrame = prevRaf;
    global.cancelAnimationFrame = prevCancelRaf;
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('in-thread search matching and AgentDashboard isolation contracts hold', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-thread-search-'));
  try {
    const { findMatchingTurnIds } = await loadTsModule(
      'src/components/useAgentThreadSearch.ts',
      tempDir,
      'useAgentThreadSearch.cjs',
    );

    const turns = [
      { id: 't1', prompt: 'Check App build', reply: 'All green', error: undefined },
      { id: 't2', prompt: 'Inspect CSS layers', reply: 'Removed backdrop blur', error: undefined },
      { id: 't3', prompt: 'Run server', reply: undefined, error: 'Port busy error' },
    ];

    assert.deepEqual(findMatchingTurnIds(turns, '   '), []);
    assert.deepEqual(findMatchingTurnIds(turns, 'BACKDROP'), ['t2']);
    assert.deepEqual(findMatchingTurnIds(turns, 'error'), ['t3']);

    const appSrc = fs.readFileSync(path.join(repoRoot, 'src/App.tsx'), 'utf8');
    const dashboardSrc = fs.readFileSync(path.join(repoRoot, 'src/components/AgentDashboard.tsx'), 'utf8');
    assert.match(appSrc, /useDeferredStorage\(["']orvix\.homeConversations\.v2["']/);
    assert.match(dashboardSrc, /useSubagentController\(activeTaskId\)/);
    assert.match(dashboardSrc, /searchOpenSignal=\{threadSearchOpenSignal\}/);
    assert.equal(dashboardSrc.includes('setThreadSearchQuery'), false, 'search keystroke state stays isolated inside AgentThread');
    assert.equal(dashboardSrc.includes('setSubagentLive'), false, 'subagent streaming state stays isolated inside subagentLiveStore');
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('Electron main background throttling, idle memory compaction, and pet monitor gating hold', () => {
  const mainSrc = fs.readFileSync(path.join(repoRoot, 'electron/main.cjs'), 'utf8');

  assert.match(mainSrc, /function\s+syncMainBackgroundThrottling\s*\(\)/);
  assert.match(mainSrc, /function\s+scheduleIdleMemoryCompaction\s*\(\s*delayMs\s*=\s*20000\s*\)/);
  assert.match(mainSrc, /function\s+cancelIdleMemoryCompaction\s*\(\)/);
  assert.match(mainSrc, /function\s+stopDesktopActivityMonitor\s*\(\)/);
  assert.match(mainSrc, /petWindow\.on\(['"]hide['"][\s\S]{0,120}stopDesktopActivityMonitor\(\)/);

  // Boot should not eagerly warm hidden notification Chromium renderers unconditionally.
  const whenReadyIdx = mainSrc.indexOf('app.whenReady()');
  const bootSection = whenReadyIdx >= 0 ? mainSrc.slice(whenReadyIdx, whenReadyIdx + 2500) : mainSrc;
  assert.equal(/\bnotifications\.warmup\(\)/.test(bootSection), false, 'startup avoids eager notifications.warmup()');
});

test('notifications enable backgroundThrottling and destroy idle slots after timeout', () => {
  const { createNotifications } = require(path.join(repoRoot, 'electron/notifications.cjs'));

  const createdWindows = [];
  const ipcOnHandlers = new Map();
  const timers = new Map();
  let nextTimerId = 1;
  let nowMs = 1000;

  class FakeBrowserWindow {
    constructor(options) {
      this.options = options;
      this.destroyed = false;
      this.visible = false;
      this.bounds = null;
      this.handlers = new Map();
      this.webContents = {
        mainFrame: { id: 1 },
        sent: [],
        setWindowOpenHandler: () => {},
        on: () => {},
        send: (channel, payload) => {
          this.webContents.sent.push({ channel, payload });
        },
      };
      createdWindows.push(this);
    }
    on(event, fn) { this.handlers.set(event, fn); }
    loadFile() { return Promise.resolve(); }
    setBounds(b) { this.bounds = b; }
    showInactive() { this.visible = true; }
    hide() { this.visible = false; }
    isVisible() { return this.visible; }
    isDestroyed() { return this.destroyed; }
    destroy() { this.destroyed = true; this.visible = false; }
  }

  const notif = createNotifications({
    BrowserWindow: FakeBrowserWindow,
    ipcMain: {
      handle: () => {},
      on: (channel, fn) => { ipcOnHandlers.set(channel, fn); },
    },
    screen: {
      getCursorScreenPoint: () => ({ x: 100, y: 100 }),
      getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }),
    },
    setTimer: (fn, ms) => {
      const id = nextTimerId++;
      timers.set(id, { id, fn, ms, runAt: nowMs + ms, unref: () => {} });
      return timers.get(id);
    },
    clearTimer: (handle) => {
      if (handle && typeof handle.id === 'number') timers.delete(handle.id);
    },
    now: () => nowMs,
  });

  try {
    const res = notif.notify('Build complete', 'All green', { id: 'n-1', attempt: 'a-1' });
    assert.equal(res.status, 'queued');
    assert.equal(createdWindows.length, 1, 'lazy slot created on demand');
    assert.equal(createdWindows[0].options.webPreferences.backgroundThrottling, true);

    // Fire the active notification expiry timer (5000ms) which triggers finish() -> scheduleIdleSlotRelease(60000ms)
    const pendingTimers = [...timers.values()].sort((a, b) => a.ms - b.ms);
    assert.ok(pendingTimers.length >= 1);
    const first = pendingTimers[0];
    timers.delete(first.id);
    nowMs = first.runAt;
    first.fn();

    const idleTimer = [...timers.values()].find(t => t.ms === 60000);
    assert.ok(idleTimer, '60s idle slot release timer scheduled');
    assert.equal(createdWindows[0].isDestroyed(), false);

    timers.delete(idleTimer.id);
    nowMs = idleTimer.runAt;
    idleTimer.fn();
    assert.equal(createdWindows[0].isDestroyed(), true, 'idle notification slot destroyed after 60s');
  } finally {
    notif.stop();
  }
});

test('change-store bounds caches while preserving disk-backed diff history and shared buffers', async () => {
  const { createChangeStore } = require(path.join(repoRoot, 'electron/agent/change-store.cjs'));
  const changeStoreSrc = fs.readFileSync(path.join(repoRoot, 'electron/agent/change-store.cjs'), 'utf8');

  assert.match(changeStoreSrc, /new\s+WeakRef\s*\(/);
  assert.match(changeStoreSrc, /new\s+FinalizationRegistry\s*\(/);
  assert.match(changeStoreSrc, /MAX_LIVE_TASKS\s*=\s*4\b/);
  assert.match(changeStoreSrc, /MAX_LISTING_CACHE\s*=\s*24\b/);

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-change-store-bounds-'));
  const ws = path.join(tempDir, 'ws');
  const userData = path.join(tempDir, 'userData');
  fs.mkdirSync(ws, { recursive: true });
  fs.mkdirSync(userData, { recursive: true });
  const sharedContent = 'export const x = 1;\n'.repeat(200);
  const targetFile = path.join(ws, 'shared.ts');
  fs.writeFileSync(targetFile, sharedContent);

  const store = createChangeStore({ getPath: () => userData });
  try {
    await store.register('task-0', ws);
    fs.writeFileSync(targetFile, `${sharedContent}// edited in task-0\n`);
    await store.scanPaths('task-0', [targetFile]);

    // Access 30 task IDs (> MAX_LISTING_CACHE=24) to exercise listingCache eviction
    for (let i = 1; i <= 30; i += 1) {
      assert.deepEqual(store.list(`task-${i}`), []);
    }

    const listed = store.list('task-0');
    assert.equal(listed.length, 1);
    assert.equal(listed[0].added, 1);
    const diff = store.diff('task-0', targetFile);
    assert.match(diff.after, /\/\/ edited in task-0/);
  } finally {
    store.stop();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('subagentLiveStore bounds entries via LRU and prunes inactive traces while AgentDashboard bounds overlays', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-subagent-prune-'));
  const prevWindow = global.window;
  const prevRaf = global.requestAnimationFrame;
  const prevCancelRaf = global.cancelAnimationFrame;
  try {
    global.window = {
      setTimeout: global.setTimeout.bind(global),
      clearTimeout: global.clearTimeout.bind(global),
    };
    global.requestAnimationFrame = fn => global.setTimeout(() => fn(Date.now()), 0);
    global.cancelAnimationFrame = id => global.clearTimeout(id);

    const { createSubagentLiveStore, MAX_SUBAGENT_LIVE_ENTRIES } = await loadTsModule(
      'src/components/subagentLiveStore.ts',
      tempDir,
      'subagentLiveStorePrune.cjs',
    );
    const store = createSubagentLiveStore();
    assert.equal(MAX_SUBAGENT_LIVE_ENTRIES, 16);

    const unsubPinned = store.subscribe('sub-0', () => {});
    for (let i = 0; i < 20; i += 1) {
      store.setTrace(`sub-${i}`, { activity: [], streamText: `trace-${i}`, updatedAt: i + 1 });
    }

    // Subscribed entry sub-0 and recent entries remain; oldest unsubscribed sub-1..sub-3 were evicted
    assert.ok(store.getSnapshot('sub-0'), 'subscribed sub-0 kept across LRU trim');
    assert.equal(store.getSnapshot('sub-1'), undefined, 'oldest unsubscribed sub-1 evicted by LRU cap');
    assert.ok(store.getSnapshot('sub-19'), 'newest sub-19 retained');

    const removed = store.prune(new Set(['sub-18']));
    assert.ok(removed >= 1, 'prune removes finished unsubscribed entries');
    assert.ok(store.getSnapshot('sub-0'), 'subscribed entry kept during prune');
    assert.ok(store.getSnapshot('sub-18'), 'kept ID preserved during prune');
    assert.equal(store.getSnapshot('sub-19'), undefined, 'unkept unsubscribed sub-19 removed by prune');
    unsubPinned();

    const controllerSrc = fs.readFileSync(path.join(repoRoot, 'src/components/useSubagentController.ts'), 'utf8');
    const dashboardSrc = fs.readFileSync(path.join(repoRoot, 'src/components/AgentDashboard.tsx'), 'utf8');
    assert.match(controllerSrc, /subagentLiveStore\.prune\(keepIds\)/);
    assert.match(dashboardSrc, /MAX_LIVE_TURN_SNAPSHOTS\s*=\s*24\b/);
    assert.match(dashboardSrc, /pruneInactiveLiveOverlays\(\)/);
    assert.match(dashboardSrc, /memoryOnlyPrunedTasksRef\.current\.has\(t\)/);
    assert.match(dashboardSrc, /changesReleasedForMemoryRef\.current/);
  } finally {
    global.window = prevWindow;
    global.requestAnimationFrame = prevRaf;
    global.cancelAnimationFrame = prevCancelRaf;
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('CSS removes persistent turn will-change while preserving entrance, dropdown, and collapse animations', () => {
  const dashboardCss = fs.readFileSync(path.join(repoRoot, 'src/components/agent-dashboard.css'), 'utf8');

  for (const selector of ['\\.agent-thread-inner', '\\.agent-turn', '\\.agent-user-bubble', '\\.agent-reply-content']) {
    const rule = dashboardCss.match(new RegExp(`${selector}\\s*\\{[^}]*\\}`))?.[0] ?? '';
    assert.ok(rule, `${selector} rule exists`);
    assert.equal(/will-change\s*:/.test(rule), false, `${selector} does not hold permanent GPU will-change`);
  }

  assert.match(dashboardCss, /\.agent-thread-inner\s*\{[^}]*animation:\s*sessionEnter\b/);
  assert.match(dashboardCss, /\.agent-turn\s*\{[^}]*animation:\s*turnFadeIn\b/);
  assert.match(dashboardCss, /\.agent-opencode-menu\s*\{[^}]*animation:\s*agent-model-menu-in\b/);
  assert.match(dashboardCss, /\.agent-turn-work-details\s*\{[^}]*grid-template-rows\b/);
  assert.match(dashboardCss, /\.agent-work-group-body\s*\{[^}]*grid-template-rows\b/);
  assert.match(dashboardCss, /\.agent-thinking-body\s*\{[^}]*grid-template-rows\b/);
  assert.match(dashboardCss, /\.agent-tool-group-body\s*\{[^}]*grid-template-rows\b/);
});

test('agentDiffRows trims leading/trailing unchanged lines before diffLines while preserving line numbers', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-diff-rows-'));
  try {
    const { buildDiffRows, trimCommonLineEdges } = await loadTsModule(
      'src/components/agentDiffRows.ts',
      tempDir,
      'agentDiffRows.cjs',
    );

    const head = Array.from({ length: 3000 }, (_, i) => `const line_${i} = ${i}; // padding for 200KB+ file comparison`).join('\n');
    const tail = Array.from({ length: 3000 }, (_, i) => `const tail_${i} = ${i}; // trailing unchanged block`).join('\n');
    const before = `${head}\nconst changed = 'before';\n${tail}\n`;
    const after = `${head}\nconst changed = 'after';\n${tail}\n`;
    assert.ok(before.length > 200000);

    const started = performance.now();
    const rows = buildDiffRows(before, after);
    const elapsedMs = performance.now() - started;

    assert.ok(elapsedMs < 500, `large localized diff stayed fast (${elapsedMs.toFixed(1)}ms)`);
    assert.equal(rows.length, 6002);
    assert.deepEqual(rows[3000], { text: "const changed = 'before';", lineNo: 3001, kind: 'removed' });
    assert.deepEqual(rows[3001], { text: "const changed = 'after';", lineNo: 3001, kind: 'added' });
    assert.deepEqual(rows[3002], { text: 'const tail_0 = 0; // trailing unchanged block', lineNo: 3002, kind: 'context' });
    assert.deepEqual(rows[6001], { text: 'const tail_2999 = 2999; // trailing unchanged block', lineNo: 6001, kind: 'context' });

    const edgeTrim = trimCommonLineEdges('a\nb', 'a\nX\nb');
    assert.equal(edgeTrim.before, '');
    assert.equal(edgeTrim.after, 'X\n');
    const missingEofRows = buildDiffRows('a\nb', 'a\nX\nb');
    assert.deepEqual(missingEofRows, [
      { text: 'a', lineNo: 1, kind: 'context' },
      { text: 'X', lineNo: 2, kind: 'added' },
      { text: 'b', lineNo: 3, kind: 'context' },
    ]);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('App, TinyAgentsWorkbench, AgentKeyDialog, and MobileAccessSettings gate timers cleanly', () => {
  const appSrc = fs.readFileSync(path.join(repoRoot, 'src/App.tsx'), 'utf8');
  const tinySrc = fs.readFileSync(path.join(repoRoot, 'src/components/TinyAgentsWorkbench.tsx'), 'utf8');
  const keySrc = fs.readFileSync(path.join(repoRoot, 'src/components/AgentKeyDialog.tsx'), 'utf8');
  const mobileSrc = fs.readFileSync(path.join(repoRoot, 'src/components/MobileAccessSettings.tsx'), 'utf8');

  assert.equal(/setInterval\([\s\S]{0,200},\s*24\s*\)/.test(appSrc), false, 'Home typewriter no longer runs at 24ms');
  assert.match(appSrc, /setVisibleChars[\s\S]{0,300},\s*50\s*\)/);
  assert.match(appSrc, /voiceStatus\s*===\s*['"]listening['"]\s*\?\s*1500\s*:\s*2500/);

  assert.equal(tinySrc.includes('JSON.stringify(previous)===JSON.stringify(next)'), false, 'Tiny preview avoids JSON.stringify polling diff');
  assert.match(tinySrc, /function\s+sameTinyPreview\s*\(/);
  assert.match(tinySrc, /onTinyAgentEvent/);

  assert.match(keySrc, /document\.hidden\s*\|\|\s*!document\.hasFocus\(\)/);
  assert.match(keySrc, /window\.setInterval\([\s\S]{0,220},\s*12000\s*\)/);

  assert.match(mobileSrc, /function\s+sameMobileLiveInfo\s*\(/);
  assert.match(mobileSrc, /function\s+sameRemoteAccessState\s*\(/);
  assert.match(mobileSrc, /currentNow\s*>=\s*pairing\.expiresAt/);
});

test('streamingBlocksIncremental matches streamingBlocks identically while reusing settled block identities', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-stream-inc-'));
  try {
    const mod = await loadTsModule(
      'src/components/agentStreamingMarkdown.ts',
      tempDir,
      'agentStreamingMarkdown.cjs',
    );
    const cache = mod.createIncrementalStreamingCache();
    const samples = [
      'First\n',
      'First\nSecond paragraph line\n\n# Heading\n',
      'First\nSecond paragraph line\n\n# Heading\nBody start',
      'First\nSecond paragraph line\n\n# Heading\nBody start\n```ts\nconst a = 1;\n```\nAfter code',
      `${'Paragraph line with enough padding to exceed tail.\n\n'.repeat(95)}Final line`,
    ];

    let prevHeading = null;
    for (const sample of samples) {
      const inc = mod.streamingBlocksIncremental(cache, sample);
      const full = mod.streamingBlocks(sample);
      assert.deepEqual(inc, full);
      if (sample.includes('# Heading\nBody start') && !sample.includes('exceed tail')) {
        const currentHeading = inc.find(b => b.kind === 'heading');
        if (prevHeading) {
          assert.equal(currentHeading, prevHeading, 'settled heading block object reference reused across appends');
        }
        prevHeading = currentHeading;
      }
    }
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('Main chat & artifact UI optimizations preserve smoothness and isolation invariants', () => {
  const dashboardSrc = fs.readFileSync(path.join(repoRoot, 'src/components/AgentDashboard.tsx'), 'utf8');
  const threadSrc = fs.readFileSync(path.join(repoRoot, 'src/components/AgentThread.tsx'), 'utf8');
  const reportSrc = fs.readFileSync(path.join(repoRoot, 'src/components/AgentReport.tsx'), 'utf8');
  const changesSrc = fs.readFileSync(path.join(repoRoot, 'src/components/AgentChanges.tsx'), 'utf8');
  const previewSrc = fs.readFileSync(path.join(repoRoot, 'src/components/AgentFilePreviewContent.tsx'), 'utf8');
  const dashboardCss = fs.readFileSync(path.join(repoRoot, 'src/components/agent-dashboard.css'), 'utf8');
  const changesCss = fs.readFileSync(path.join(repoRoot, 'src/components/agent-changes.css'), 'utf8');

  assert.equal(/const\s+flushDelay\s*=\s*(?:50|160|85)\b/.test(dashboardSrc), false, 'visible stream/progress/tool updates do not stall behind artificial 50/85/160ms timers');
  assert.match(dashboardSrc, /handleSendBrowserElementToAgent/);
  assert.match(dashboardSrc, /approvalTaskTitle\s*=\s*useMemo/);
  assert.match(threadSrc, /export\s+const\s+AgentThread\s*=\s*memo\s*\(/);
  assert.match(threadSrc, /animateReveal=\{!settledFromStream\}/);
  assert.match(reportSrc, /CODE_VIRTUALIZE_THRESHOLD\s*=\s*120\b/);
  assert.match(reportSrc, /is-virtualized/);
  assert.match(reportSrc, /MAX_REPORT_AST_ENTRIES/);
  assert.match(changesSrc, /designOptions\?\.choices\.streaming[\s\S]{0,120}AgentStreamingText/);
  assert.match(previewSrc, /decodeBase64Bytes/);

  for (const selector of ['.agent-auto-step-down-pill', '.agent-output-style-menu', '.agent-session-loading-pill', '.agent-chat-loading-badge']) {
    const escaped = selector.replace('.', '\\.');
    const rule = dashboardCss.match(new RegExp(`${escaped}\\s*\\{[^}]*\\}`))?.[0] ?? '';
    assert.ok(rule, `${selector} rule exists`);
    assert.equal(/backdrop-filter\s*:/.test(rule), false, `${selector} avoids backdrop-filter compositing`);
  }
  const cpDrawer = changesCss.match(/\.agent-checkpoints-drawer\s*\{[^}]*\}/)?.[0] ?? '';
  assert.equal(/backdrop-filter\s*:/.test(cpDrawer), false, '.agent-checkpoints-drawer avoids backdrop-filter blur over scrollers');
});

test('Startup shortcut optimization skips redundant reg/lnk writes when onlyIfChanged is set', () => {
  const { ensureWindowsNotificationShortcuts, ensureWindowsTaskbarShortcut, getNotificationAppUserModelId, getTaskbarAppUserModelId } = require('../electron/windows-notification-shortcuts.cjs');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-shortcut-opt-'));
  const links = new Map();
  let writes = 0;
  const shell = {
    readShortcutLink: link => {
      const value = links.get(link.toLowerCase());
      if (!value) throw new Error('missing');
      return value;
    },
    writeShortcutLink: (link, _op, details) => {
      writes += 1;
      links.set(link.toLowerCase(), details);
      return true;
    },
  };
  const options = {
    app: { isPackaged: false, getPath: () => 'C:\\Users\\HP\\Desktop\\Orvix-Project-v2\\node_modules\\electron\\dist\\electron.exe' },
    shell,
    toastActivatorClsid: '{4b0412c9-10f3-489a-a7b7-2ae842eeed7d}',
    platform: 'win32',
    development: true,
    entryPath: 'C:\\Users\\HP\\Desktop\\Orvix-Project-v2\\electron\\main.cjs',
    iconPath: path.join(repoRoot, 'build', 'icons', 'icon.ico'),
    env: { APPDATA: path.join(directory, 'Roaming') },
    onlyIfChanged: true,
  };
  try {
    ensureWindowsNotificationShortcuts({ ...options, appUserModelId: getNotificationAppUserModelId('com.orvix.desktop', false) });
    ensureWindowsTaskbarShortcut({ ...options, appUserModelId: getTaskbarAppUserModelId('com.orvix.desktop', false) });
    assert.equal(writes, 2);

    const secondStart = ensureWindowsNotificationShortcuts({ ...options, appUserModelId: getNotificationAppUserModelId('com.orvix.desktop', false) });
    const secondBar = ensureWindowsTaskbarShortcut({ ...options, appUserModelId: getTaskbarAppUserModelId('com.orvix.desktop', false) });
    assert.equal(writes, 2, 'identical shortcut links are skipped when onlyIfChanged is enabled');
    assert.equal(secondStart.skipped, true);
    assert.equal(secondBar.skipped, true);

    const mainSrc = fs.readFileSync(path.join(repoRoot, 'electron/main.cjs'), 'utf8');
    assert.match(mainSrc, /hasMatchingNotificationBrandingStamp/);
    assert.match(mainSrc, /onlyIfChanged:\s*true/);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('Task store peekAll reads pending updates without flushing, and cross-session uses peekAll', () => {
  const { createTaskStore } = require('../electron/agent/task-store.cjs');
  const { listSessions } = require('../electron/agent/cross-session.cjs');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-taskstore-opt-'));
  const store = createTaskStore({ getPath: () => tmpDir });
  try {
    const task = {
      id: 'task-peek',
      title: 'Initial Title',
      createdAt: 1000,
      updatedAt: 1000,
      turns: [{ id: 'turn-1', prompt: 'Hello', reply: 'Initial reply', status: 'done', createdAt: 1000 }],
    };
    store.write([task]);

    store.updateTask('task-peek', {
      ...task,
      title: 'Streaming Title',
      updatedAt: 2000,
      turns: [{ id: 'turn-2', prompt: 'Follow-up', reply: 'Pending draft', status: 'pending', createdAt: 2000 }],
    }, { deferMirror: true });

    const peeked = store.peekAll();
    assert.equal(peeked.length, 1);
    assert.equal(peeked[0].title, 'Streaming Title');

    const sessions = listSessions({ taskStore: store });
    assert.equal(sessions[0].title, 'Streaming Title');
    assert.equal(sessions[0].lastReply, 'Pending draft');

    const storeSrc = fs.readFileSync(path.join(repoRoot, 'electron/agent/task-store.cjs'), 'utf8');
    assert.match(storeSrc, /MAX_SQLITE_TURN_HASH_CACHE\s*=\s*400/);
    assert.match(storeSrc, /stmtCountTurnsForTask/);
  } finally {
    store.close?.();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('buildMentionCandidates returns sorted top-8 files and composer/timeline/dashboard optimizations hold', () => {
  const vm = require('node:vm');
  const bundled = esbuild.buildSync({
    entryPoints: [path.join(repoRoot, 'src/components/SessionMentionMenu.tsx')],
    write: false,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    jsx: 'automatic',
    packages: 'external',
    loader: { '.css': 'empty' },
    logLevel: 'silent',
  });
  const context = { module: { exports: {} }, exports: {}, require, console, process, Buffer };
  context.exports = context.module.exports;
  vm.runInNewContext(bundled.outputFiles[0].text, context);
  const { buildMentionCandidates } = context.module.exports;
  const files = [
    { path: '/repo/src/zeta.ts', relativePath: 'src/zeta.ts' },
    { path: '/repo/src/app-9.ts', relativePath: 'src/app-9.ts' },
    { path: '/repo/src/app-1.ts', relativePath: 'src/app-1.ts' },
    { path: '/repo/src/middle/app-extra.ts', relativePath: 'src/middle/app-extra.ts' },
    { path: '/repo/src/app-3.ts', relativePath: 'src/app-3.ts' },
    { path: '/repo/src/app-2.ts', relativePath: 'src/app-2.ts' },
    { path: '/repo/src/app-5.ts', relativePath: 'src/app-5.ts' },
    { path: '/repo/src/app-4.ts', relativePath: 'src/app-4.ts' },
    { path: '/repo/src/app-6.ts', relativePath: 'src/app-6.ts' },
    { path: '/repo/src/app-7.ts', relativePath: 'src/app-7.ts' },
    { path: '/repo/src/app-8.ts', relativePath: 'src/app-8.ts' },
  ];
  const results = buildMentionCandidates([], 'app', files);
  const fileNames = results.filter(c => c.kind === 'file').map(c => c.basename);
  assert.deepEqual([...fileNames], ['app-1.ts', 'app-2.ts', 'app-3.ts', 'app-4.ts', 'app-5.ts', 'app-6.ts', 'app-7.ts', 'app-8.ts']);

  const composerSrc = fs.readFileSync(path.join(repoRoot, 'src/components/AgentComposer.tsx'), 'utf8');
  const dashboardSrc = fs.readFileSync(path.join(repoRoot, 'src/components/AgentDashboard.tsx'), 'utf8');
  const timelineSrc = fs.readFileSync(path.join(repoRoot, 'src/components/AgentActivityTimeline.tsx'), 'utf8');
  const historySrc = fs.readFileSync(path.join(repoRoot, 'src/services/historyStore.ts'), 'utf8');

  assert.match(composerSrc, /sessionMentionCacheRef/);
  assert.match(composerSrc, /candidates=\{mentionCandidates\}/);
  assert.match(composerSrc, /composerLayoutRef/);
  assert.match(dashboardSrc, /const AgentChanges = lazy\(/);
  assert.match(dashboardSrc, /const AgentSubagentView = lazy\(/);
  assert.match(dashboardSrc, /const AgentMobileVoicePage = lazy\(/);
  assert.match(dashboardSrc, /const AgentKeyDialog = lazy\(/);
  assert.match(dashboardSrc, /const AgentRenameReview = lazy\(/);
  assert.match(timelineSrc, /lastAgentUpdateText/);
  assert.equal(/\[\.\.\.blocks\]\.reverse\(\)\.find/.test(timelineSrc), false);
  const getTurnsSection = historySrc.slice(historySrc.indexOf('export async function getTurnsFromHistory'));
  assert.ok(getTurnsSection.indexOf('window.orvixDesktop?.readTaskTurns') < getTurnsSection.indexOf('const db = await getDatabase()'));
});

test('workspaceBrowser caches directory listings and invalidates cleanly', async () => {
  const { createWorkspaceBrowser } = require('../electron/agent/workspace-browser.cjs');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-wb-cache-'));
  const browser = createWorkspaceBrowser({ assert: (_t, v) => path.resolve(v) });
  try {
    fs.writeFileSync(path.join(root, 'a.txt'), 'hello');
    const first = await browser.list('t', root);
    const second = await browser.list('t', root);
    assert.equal(first.files.length, 1);
    assert.strictEqual(second.files, first.files, 'warm hit reuses cached files array');

    fs.mkdirSync(path.join(root, 'nested'), { recursive: true });
    fs.writeFileSync(path.join(root, 'nested', 'b.txt'), 'world');
    browser.invalidate(root);
    const third = await browser.list('t', root);
    assert.equal(third.files.length, 2, 'invalidate forces fresh directory scan');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
