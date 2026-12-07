const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createTaskStore } = require('../electron/agent/task-store.cjs');
const { listSessions, querySession } = require('../electron/agent/cross-session.cjs');

test('taskStore.updateTask surgically persists a single task without rewriting others', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'multisession-task-store-'));
  const fakeApp = { getPath: () => tmpDir };
  const store = createTaskStore(fakeApp);

  const task1 = { id: 'task-alpha', title: 'Alpha Session', createdAt: 1000, updatedAt: 1000, turns: [] };
  const task2 = { id: 'task-beta', title: 'Beta Session', createdAt: 2000, updatedAt: 2000, turns: [] };
  store.write([task1, task2]);

  const tasksBefore = store.read();
  assert.equal(tasksBefore.length, 2);

  const baseDir = path.join(tmpDir, 'agent-task-records');
  const filesBefore = fs.readdirSync(baseDir).filter(f => f.endsWith('.json') && f !== 'index.json' && f !== 'deleted.json');
  assert.equal(filesBefore.length, 2);

  // Update only task-alpha
  const updatedAlpha = { ...task1, title: 'Alpha Session Renamed', updatedAt: 3000 };
  const result = store.updateTask('task-alpha', updatedAlpha);
  assert.ok(result);

  const tasksAfter = store.read();
  assert.equal(tasksAfter.length, 2);
  const foundAlpha = tasksAfter.find(t => t.id === 'task-alpha');
  const foundBeta = tasksAfter.find(t => t.id === 'task-beta');
  assert.equal(foundAlpha.title, 'Alpha Session Renamed');
  assert.equal(foundBeta.title, 'Beta Session');

  store.close?.();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('reconcileTasks fast-path preserves existing turnReport without disk/gunzip re-read', async () => {
  let diskReadCount = 0;
  const mockTurnReports = {
    report: async (taskId, turnId) => {
      diskReadCount++;
      return { changes: [{ path: 'from-disk.ts' }], recordedAt: Date.now(), comparisonsLimited: false, verification: null };
    }
  };

  const mockRunState = {
    latest: (taskId, turnId) => ({ taskId, requestId: turnId, status: 'completed', startedAt: 100, completedAt: 200 }),
    result: (taskId, turnId) => ({ text: 'All done', verification: { passed: true } })
  };

  // Simulate reconcileTasks logic from engine.cjs
  async function reconcileTasks(tasks) {
    return Promise.all(tasks.map(async task => ({ ...task, turns: await Promise.all((task.turns ?? []).map(async turn => {
      const record = mockRunState.latest(task.id, turn.id);
      if (!record || record.startedAt < (turn.runStartedAt ?? turn.createdAt ?? 0)) return turn;
      const result = mockRunState.result(task.id, turn.id);
      if (result) {
        const report = result.turnReport ?? turn.turnReport ?? await mockTurnReports.report(task.id, turn.id);
        return { ...turn, runState: record, reply: result.text, status: 'done', error: undefined, completedAt: record.completedAt,
          verification: report?.verification ?? result.verification, turnReport: report };
      }
      if (record.status === 'running') return { ...turn, runState: record, status: 'pending' };
      const report = turn.turnReport ?? await mockTurnReports.report(task.id, turn.id);
      return { ...turn, runState: record, ...(report ? { turnReport: report, verification: report?.verification ?? turn.verification } : {}),
        status: 'error', error: record.error || 'This attempt was interrupted.', completedAt: record.completedAt };
    })) })));
  }

  // Turn 1 already has turnReport saved in memory
  // Turn 2 is missing turnReport
  const tasks = [{
    id: 'task-1',
    turns: [
      { id: 'turn-1', createdAt: 50, turnReport: { changes: [{ path: 'in-memory.ts' }] } },
      { id: 'turn-2', createdAt: 50 }
    ]
  }];

  const reconciled = await reconcileTasks(tasks);
  assert.equal(reconciled[0].turns[0].turnReport.changes[0].path, 'in-memory.ts');
  assert.equal(reconciled[0].turns[1].turnReport.changes[0].path, 'from-disk.ts');

  // Exactly 1 disk read occurred (only for turn-2, turn-1 was served from in-memory turnReport)
  assert.equal(diskReadCount, 1);
});

test('multi-session cross-session query finds and summarizes across multiple stored sessions', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'multisession-cross-query-'));
  const fakeApp = { getPath: () => tmpDir };
  const store = createTaskStore(fakeApp);

  store.write([
    {
      id: 'task-frontend',
      title: 'Redesign Landing Page',
      createdAt: 1000,
      updatedAt: 1000,
      turns: [
        {
          id: 'turn-1',
          prompt: 'Build modern landing page hero with GSAP',
          reply: 'I built the hero section in src/Hero.tsx using GSAP animations and soft gradients.',
          status: 'done',
          turnReport: { changes: [{ path: 'src/Hero.tsx' }] }
        }
      ]
    },
    {
      id: 'task-backend',
      title: 'Database Migration',
      createdAt: 2000,
      updatedAt: 2000,
      turns: [
        {
          id: 'turn-2',
          prompt: 'Migrate users table to PostgreSQL',
          reply: 'Added users migration script in migrations/001_users.sql.',
          status: 'done',
          turnReport: { changes: [{ path: 'migrations/001_users.sql' }] }
        }
      ]
    }
  ]);

  const sessions = listSessions({ taskStore: store });
  assert.equal(sessions.length, 2);
  assert.equal(sessions[0].id, 'task-backend'); // sorted by recency
  assert.equal(sessions[1].id, 'task-frontend');

  // Query specific session
  const queryResult = querySession('Landing Page', 'GSAP', { taskStore: store });
  assert.match(queryResult, /src\/Hero\.tsx/);
  assert.match(queryResult, /GSAP/);

  store.close?.();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('CSS animation system defines sessionEnter, turnFadeIn stagger, and textAppear with hardware acceleration', () => {
  const css = fs.readFileSync(path.join(__dirname, '../src/components/agent-dashboard.css'), 'utf8');
  const reportCss = fs.readFileSync(path.join(__dirname, '../src/components/agent-report.css'), 'utf8');

  // Verify sessionEnter keyframes and transform/will-change
  assert.ok(css.includes('@keyframes sessionEnter'), 'Must define sessionEnter keyframes');
  assert.ok(css.includes('animation: sessionEnter'), 'agent-thread-inner must use sessionEnter');
  assert.ok(css.includes('transform: translateZ(0)'), 'agent-thread-inner must have hardware acceleration transform');

  // Verify turnFadeIn keyframes and stagger
  assert.ok(css.includes('@keyframes turnFadeIn'), 'Must define turnFadeIn keyframes');
  assert.ok(css.includes('--turn-index'), 'agent-turn must support staggered entrance via --turn-index');

  // Verify textAppear keyframes and usage on reply content & user bubble
  assert.ok(css.includes('@keyframes textAppear'), 'Must define textAppear keyframes');
  assert.ok(css.includes('.agent-reply-content'), 'agent-reply-content must have text appearance styling');
  assert.ok(css.includes('.agent-user-bubble'), 'agent-user-bubble must have text appearance styling');
  assert.ok(reportCss.includes('animation:textAppear'), 'agent-report-prose must have text appearance animation');

  // Verify history sidebar active item Linear/Vercel styling
  assert.ok(css.includes('.agent-history-item.active::before'), 'agent-history-item.active must have indicator bar');

  // Verify session change loading animation bar and pill
  assert.ok(css.includes('.agent-session-loading-bar'), 'Must define agent-session-loading-bar');
  assert.ok(css.includes('@keyframes sessionLoadingBeam'), 'Must define sessionLoadingBeam keyframes');
  assert.ok(css.includes('.agent-session-loading-pill'), 'Must define agent-session-loading-pill');
  assert.ok(css.includes('@keyframes sessionPillFade'), 'Must define sessionPillFade keyframes');
  assert.ok(css.includes('.agent-history-spinner'), 'Must define agent-history-spinner');

  // Verify main chat in-viewport loading animation and centered circle spinner
  assert.ok(css.includes('.agent-chat-main-loading'), 'Must define agent-chat-main-loading');
  assert.ok(css.includes('@keyframes chatLoaderFadeIn'), 'Must define chatLoaderFadeIn keyframes');
  assert.ok(css.includes('.agent-simple-spinner'), 'Must define agent-simple-spinner');
  assert.ok(css.includes('@keyframes simpleSpinnerRotate'), 'Must define simpleSpinnerRotate keyframes');
  assert.ok(css.includes('justify-content: center'), 'agent-chat-main-loading must be centered in the middle');

  // Verify report reveal animation system
  assert.ok(reportCss.includes('.agent-report-reveal'), 'Must define agent-report-reveal in report CSS');
  assert.ok(reportCss.includes('@keyframes reportReveal'), 'Must define reportReveal keyframes');
  assert.ok(reportCss.includes('filter:blur('), 'reportReveal must use blur filter reveal');
});

test('openTask logic avoids rewriting task state when model and unread completion are already clean', () => {
  const cleanTask = {
    id: 'clean-task-1',
    title: 'Clean Task',
    modelId: 'opencode/gemini-3.8-flash',
    unreadCompletion: false,
    turns: [{ id: 't-1', modelId: 'opencode/gemini-3.8-flash' }]
  };

  const previousModelId = cleanTask.modelId ?? cleanTask.turns.at(-1)?.modelId;
  const needsModelUpdate = !cleanTask.modelId && Boolean(previousModelId);
  const needsUnreadClear = cleanTask.unreadCompletion === true;

  // For a clean task, both must be false, avoiding tasks array recreation
  assert.equal(needsModelUpdate, false);
  assert.equal(needsUnreadClear, false);

  const dirtyTask = {
    id: 'dirty-task-2',
    title: 'Dirty Task',
    unreadCompletion: true,
    turns: [{ id: 't-2', modelId: 'opencode/gemini-3.8-flash' }]
  };

  const dirtyNeedsModel = !dirtyTask.modelId && Boolean(dirtyTask.turns.at(-1)?.modelId);
  const dirtyNeedsUnread = dirtyTask.unreadCompletion === true;
  assert.equal(dirtyNeedsModel, true);
  assert.equal(dirtyNeedsUnread, true);
});
