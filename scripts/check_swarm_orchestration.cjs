const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { execFileSync } = require('node:child_process');

const { createSwarmBoard, validateWorkerName, parseMentions } = require('../electron/agent/swarm-board.cjs');
const { createWorktreeIsolation } = require('../electron/agent/worktree-isolation.cjs');
const { createVisualMcp } = require('../electron/agent/visual-mcp.cjs');
const { createAgentEngine } = require('../electron/agent/engine.cjs');
const { swarmToolDefinitions, subagentToolDefinitions } = require('../electron/agent/tools.cjs');

function makeTempDir(prefix = 'orvix-swarm-test-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeWorkspaceTempDir(prefix = 'ws-') {
  const base = path.join(os.homedir(), '.orvix', 'test-workspaces');
  fs.mkdirSync(base, { recursive: true });
  return fs.mkdtempSync(path.join(base, prefix));
}

function makeFakeApp(userDataDir) {
  return {
    getPath: name => (name === 'userData' ? userDataDir : userDataDir),
  };
}

function makeCredentials(keys = { zen: 'test-zen', google: 'test-google' }) {
  return {
    getKey: tier => keys[tier] || '',
    getBaseUrl: () => undefined,
    apiKeys: keys,
  };
}

function git(cwd, args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function rpcPost(url, token, body) {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(body);
    const req = http.request(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload),
      },
    }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        } catch (err) {
          reject(err);
        }
      });
    });
    req.on('error', reject);
    req.write(payload);
    req.end();
  });
}

test('swarm-board validates worker names, parses mentions safely, and handles persistence/restart', () => {
  const userData = makeTempDir('orvix-sb-');
  const events = [];
  const boardStore = createSwarmBoard(makeFakeApp(userData), { emit: e => events.push(e) });

  assert.equal(validateWorkerName('api-worker_1'), 'api-worker_1');
  assert.throws(() => validateWorkerName('coordinator'));
  assert.throws(() => validateWorkerName('coordinator-2'));
  assert.throws(() => validateWorkerName('all'));
  assert.throws(() => validateWorkerName('BadName'));

  const known = new Set(['api', 'ui', 'qa']);
  const mentions = parseMentions(
    'Hi @api please sync with @qa, email me@example.com `@ui`\n```\n@ui\n```\n and @coordinator',
    known,
  );
  assert.deepEqual(mentions.sort(), ['api', 'coordinator', 'qa']);

  boardStore.setTitle('task-1', 'Fullstack Sprint', 'Build and verify feature');
  boardStore.registerMember('task-1', { name: 'api', role: 'worker', workspaceMode: 'branch', state: 'working' });
  boardStore.registerMember('task-1', { name: 'ui', role: 'worker', workspaceMode: 'branch', state: 'waiting' });
  boardStore.registerMember('task-1', { name: 'dead', role: 'worker', workspaceMode: 'branch', state: 'killed' });

  const posted = boardStore.postMessage('task-1', {
    author: 'coordinator',
    body: '@api check routes and @ui start layout @dead ignore',
    kind: 'brief',
  });
  // Only waiting/stopped recipients get wakeTargets; working @api receives mailbox without double wake; killed @dead is excluded.
  assert.deepEqual(posted.wakeTargets, ['ui']);
  assert.equal(boardStore.drainMailbox('task-1', 'api').length, 1);
  assert.equal(boardStore.drainMailbox('task-1', 'ui').length, 1);
  assert.equal(boardStore.drainMailbox('task-1', 'dead').length, 0);

  // Config persistence & clamping
  const cfg = boardStore.saveConfig({ maxConcurrentWorkers: 99, defaultIsolation: 'share', allowWorktreeShell: false });
  assert.deepEqual(cfg, { maxConcurrentWorkers: 6, defaultIsolation: 'share', allowWorktreeShell: false });

  // Simulate restart: working members/coordinator reset to stopped
  boardStore.resetForRestart();
  const restartedStore = createSwarmBoard(makeFakeApp(userData));
  const snap = restartedStore.snapshot('task-1');
  assert.equal(snap.coordinator.state, 'stopped');
  assert.equal(snap.members.api.state, 'stopped');
  assert.equal(snap.members.ui.state, 'waiting');
  assert.equal(snap.members.dead.state, 'killed');
  assert.ok(events.some(e => e.type === 'swarm'));

  fs.rmSync(userData, { recursive: true, force: true });
});

test('worktree-isolation creates parallel git worktrees, preserves node_modules junction on cleanup, and detects conflicts', async () => {
  const repoDir = makeTempDir('orvix-wt-repo-');
  const wt = createWorktreeIsolation();
  try {
    git(repoDir, ['init']);
    git(repoDir, ['config', 'user.email', 'test@orvix.local']);
    git(repoDir, ['config', 'user.name', 'Orvix Test']);
    fs.writeFileSync(path.join(repoDir, 'README.md'), '# Base\r\nline1\r\n');
    fs.writeFileSync(path.join(repoDir, 'shared.txt'), 'original\n');
    fs.mkdirSync(path.join(repoDir, 'node_modules', 'demo-pkg'), { recursive: true });
    fs.writeFileSync(path.join(repoDir, 'node_modules', 'demo-pkg', 'index.js'), 'module.exports = 42;\n');
    git(repoDir, ['add', 'README.md', 'shared.txt']);
    git(repoDir, ['commit', '-m', 'init']);

    // Uncommitted dirty baseline change must carry over without being flagged in diff
    fs.writeFileSync(path.join(repoDir, 'dirty.txt'), 'uncommitted baseline\n');

    const w1 = await wt.create(repoDir, 'sub-11111111-1111-4111-8111-111111111111', { mode: 'branch' });
    const w2 = await wt.create(repoDir, 'sub-22222222-2222-4222-8222-222222222222', { mode: 'share' });

    assert.equal(fs.readFileSync(path.join(w1.root, 'dirty.txt'), 'utf8'), 'uncommitted baseline\n');
    assert.equal(fs.readFileSync(path.join(w1.root, 'node_modules', 'demo-pkg', 'index.js'), 'utf8'), 'module.exports = 42;\n');

    fs.writeFileSync(path.join(w1.root, 'feature-a.js'), 'export const a = 1;\n');
    fs.writeFileSync(path.join(w2.root, 'feature-b.js'), 'export const b = 2;\n');

    const diff1 = await wt.diff('sub-11111111-1111-4111-8111-111111111111');
    assert.deepEqual(diff1.map(d => d.path), ['feature-a.js']);

    const merge1 = await wt.merge('sub-11111111-1111-4111-8111-111111111111');
    const merge2 = await wt.merge('sub-22222222-2222-4222-8222-222222222222');
    assert.equal(merge1.status, 'merged');
    assert.equal(merge2.status, 'merged');
    assert.equal(fs.readFileSync(path.join(repoDir, 'feature-a.js'), 'utf8'), 'export const a = 1;\n');
    assert.equal(fs.readFileSync(path.join(repoDir, 'feature-b.js'), 'utf8'), 'export const b = 2;\n');

    // Conflict safety: parent changes shared.txt while w3 also modifies shared.txt
    const w3 = await wt.create(repoDir, 'sub-33333333-3333-4333-8333-333333333333', { mode: 'branch' });
    fs.writeFileSync(path.join(repoDir, 'shared.txt'), 'parent-edited\n');
    fs.writeFileSync(path.join(w3.root, 'shared.txt'), 'worker-edited\n');
    const conflictMerge = await wt.merge('sub-33333333-3333-4333-8333-333333333333');
    assert.equal(conflictMerge.status, 'conflict');
    assert.equal(fs.readFileSync(path.join(repoDir, 'shared.txt'), 'utf8'), 'parent-edited\n');

    await wt.remove('sub-33333333-3333-4333-8333-333333333333');
    // Parent node_modules MUST still be intact after unlinking worktree junction!
    assert.equal(fs.readFileSync(path.join(repoDir, 'node_modules', 'demo-pkg', 'index.js'), 'utf8'), 'module.exports = 42;\n');
  } finally {
    fs.rmSync(repoDir, { recursive: true, force: true });
  }
});

test('visual-mcp bypasses operationQueue for fast orchestration tools while serializing heavy browser tools', async () => {
  const controller = new AbortController();
  let releaseHeavy;
  const heavyGate = new Promise(resolve => { releaseHeavy = resolve; });
  const mcp = await createVisualMcp({
    definitions: [
      { name: 'browser', description: 'slow browser op', parameters: { type: 'object', properties: {} } },
      ...swarmToolDefinitions,
      ...subagentToolDefinitions,
    ],
    acceptsImages: false,
    signal: controller.signal,
    imageStore: { read: () => '' },
    call: async name => {
      if (name === 'browser') {
        await heavyGate;
        return { ok: true, tool: 'browser' };
      }
      return { ok: true, tool: name };
    },
  });

  try {
    const token = mcp.config.headers.Authorization.replace(/^Bearer /, '');
    const order = [];
    const pSlow = rpcPost(mcp.config.url, token, {
      jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'browser', arguments: {} },
    }).then(() => order.push('browser'));
    await new Promise(r => setTimeout(r, 30));

    const pFast = rpcPost(mcp.config.url, token, {
      jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'swarm', arguments: { action: 'status' } },
    }).then(() => order.push('swarm'));

    const pFastPost = rpcPost(mcp.config.url, token, {
      jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'board_post', arguments: { message: 'hi' } },
    }).then(() => order.push('board_post'));

    await Promise.all([pFast, pFastPost]);
    assert.ok(!order.includes('browser'), 'fast swarm/board_post calls must not wait for queued browser call');
    releaseHeavy();
    await pSlow;
    assert.deepEqual(order.at(-1), 'browser');
  } finally {
    await mcp.close();
  }
});

test('engine orchestrates /swarm with concurrency cap=3, reactive wakeup, model swap, depth=2 guard, and worktree/staging fallback', async () => {
  const userData = makeTempDir('orvix-eng-ud-');
  const gitWorkspace = makeWorkspaceTempDir('orvix-eng-git-');
  const nonGitWorkspace = makeWorkspaceTempDir('orvix-eng-nogit-');
  const events = [];
  const toolCallsByTask = new Map();
  let peakWorkers = 0;
  let activeWorkers = 0;

  try {
    git(gitWorkspace, ['init']);
    git(gitWorkspace, ['config', 'user.email', 'test@orvix.local']);
    git(gitWorkspace, ['config', 'user.name', 'Orvix Test']);
    fs.writeFileSync(path.join(gitWorkspace, 'index.js'), 'console.log("root");\n');
    git(gitWorkspace, ['add', 'index.js']);
    git(gitWorkspace, ['commit', '-m', 'init']);

    fs.writeFileSync(path.join(nonGitWorkspace, 'plain.txt'), 'hello\n');

    let engineRef = null;
    let seenCoordinatorMerge = false;
    const stepCounter = new Map();
    const requestModel = async ({ sessionId, history }) => {
      const step = (stepCounter.get(sessionId) ?? 0) + 1;
      stepCounter.set(sessionId, step);

      if (sessionId === 'swarm_task_1') {
        if (step === 1) {
          return {
            route: 'chat',
            text: 'Naming board and spawning 4 sharded workers.',
            calls: [
              { id: 'c1', name: 'swarm', args: { action: 'title', title: 'Parallel Refactor' } },
              { id: 'c2', name: 'swarm', args: { action: 'models', all: false } },
              {
                id: 'c3',
                name: 'swarm',
                args: {
                  action: 'add',
                  name: 'shard',
                  role: 'worker',
                  workspace: 'branch',
                  title: 'Shards',
                  brief: 'Create your assigned shard file.',
                  tasks: ['shard-1 file', 'shard-2 file', 'shard-3 file', 'shard-4 file'],
                },
              },
            ],
            usage: { input_tokens: 10, output_tokens: 10 },
          };
        }
        if (step === 2) {
          return {
            route: 'chat',
            text: 'Workers launched cleanly; coordinator sleeping until updates arrive.',
            calls: [],
            usage: { input_tokens: 5, output_tokens: 5 },
          };
        }
        if (step >= 3 && !seenCoordinatorMerge) {
          const latestUser = String(history.at(-1)?.content ?? '');
          const readyMatch = /- @shard-2\b[^\n]*session_id:\s*(sub-[a-f0-9-]+)/.exec(latestUser);
          const finishedShard2 = engineRef.subagents.list('swarm_task_1').find(r => r.id === readyMatch?.[1] && r.status === 'completed');
          if (!readyMatch || !finishedShard2) {
            return {
              route: 'chat',
              text: 'Waiting for shard-2 to finish before merging.',
              calls: [],
              usage: { input_tokens: 5, output_tokens: 5 },
            };
          }
          seenCoordinatorMerge = true;
          return {
            route: 'chat',
            text: 'Merging shard-2, hot-swapping shard-1 model, and killing shard-4.',
            calls: [
              { id: 'c4', name: 'merge_subagent', args: { session_id: readyMatch[1] } },
              { id: 'c5', name: 'swarm', args: { action: 'model', name: 'shard-1', model: 'google/gemini-2.5-flash' } },
              { id: 'c6', name: 'swarm', args: { action: 'kill', name: 'shard-4' } },
            ],
            usage: { input_tokens: 10, output_tokens: 10 },
          };
        }
        return {
          route: 'chat',
          text: 'Swarm finished cleanly after merging and hot-swapping.',
          calls: [],
          usage: { input_tokens: 10, output_tokens: 10 },
        };
      }

      // Child worker execution
      activeWorkers += 1;
      peakWorkers = Math.max(peakWorkers, activeWorkers);
      try {
        await new Promise(r => setTimeout(r, 80));
        const seen = toolCallsByTask.get(sessionId) ?? [];
        const userText = String(history.at(-1)?.content ?? '');
        const matchName = /You are swarm worker "@([^"]+)"/.exec(String(history[0]?.content ?? ''));
        const workerName = matchName ? matchName[1] : 'worker';

        if (workerName === 'shard-1' && step === 1) {
          // Depth-1 worker spawns depth-2 helper AND tries sleep wait_for_mentions
          if (!seen.includes('depth1-spawn')) {
            seen.push('depth1-spawn');
            toolCallsByTask.set(sessionId, seen);
            return {
              route: 'chat',
              text: 'Spawning depth-2 helper and pausing for mentions.',
              calls: [
                {
                  id: `w-${step}`,
                  name: 'swarm',
                  args: {
                    action: 'add',
                    name: 'helper-1',
                    role: 'worker',
                    workspace: 'inherit',
                    brief: 'Verify depth-2 limit cleanly.',
                  },
                },
                {
                  id: `p-${step}`,
                  name: 'board_post',
                  args: { message: '@coordinator shard-1 paused awaiting mention.', wait_for_mentions: true },
                },
              ],
              usage: { input_tokens: 5, output_tokens: 5 },
            };
          }
        }

        if (workerName === 'shard-2' && step === 1) {
          const wtRoot = engineRef.workspaces.list(sessionId)[0];
          return {
            route: 'chat',
            text: 'Running scoped shell check inside worktree and writing isolated shard file.',
            calls: [
              { id: 'sh2', name: 'shell', args: { directory: wtRoot, command: 'node -e "console.log(123)"' } },
              { id: 'w2', name: 'write', args: { file: path.join(wtRoot, 'shard-2-output.txt'), content: 'from shard-2\n' } },
            ],
            usage: { input_tokens: 5, output_tokens: 5 },
          };
        }
        if (workerName === 'shard-2' && step === 2) {
          const allToolText = history.filter(m => typeof m.content === 'string').map(m => m.content).join('\n');
          assert.match(allToolText, /123/, 'scoped shell must execute inside branch worktree');
          return {
            route: 'chat',
            text: '@coordinator shard-2 shell verified and isolated file written.',
            calls: [{
              id: 'bp2',
              name: 'board_post',
              args: { message: '@coordinator shard-2 finished writing shard-2-output.txt cleanly.' },
            }],
            usage: { input_tokens: 5, output_tokens: 5 },
          };
        }

        if (workerName === 'helper-1' && step === 1) {
          // Depth-2 helper attempts swarm add -> must receive depth limit error tool result cleanly!
          return {
            route: 'chat',
            text: 'Checking depth limit.',
            calls: [{
              id: 'd3',
              name: 'swarm',
              args: { action: 'add', name: 'too-deep', role: 'worker', brief: 'invalid depth 3' },
            }],
            usage: { input_tokens: 5, output_tokens: 5 },
          };
        }
        if (workerName === 'helper-1' && step === 2) {
          const toolMsgs = history.filter(m => typeof m.content === 'string').map(m => m.content).join('\n');
          assert.match(toolMsgs, /Maximum swarm hierarchy depth \(2\) reached/);
          return {
            route: 'chat',
            text: 'Verified depth limit cleanly.',
            calls: [{
              id: 'hp',
              name: 'board_post',
              args: { message: '@shard-1 Helper done verifying depth 2 guard.' },
            }],
            usage: { input_tokens: 5, output_tokens: 5 },
          };
        }

        return {
          route: 'chat',
          text: `${workerName} completed step ${step}: ${userText.slice(0, 60)}`,
          calls: [],
          usage: { input_tokens: 5, output_tokens: 5 },
        };
      } finally {
        activeWorkers -= 1;
      }
    };

    const engine = createAgentEngine(
      makeFakeApp(userData),
      makeCredentials(),
      ev => events.push(ev),
      () => {},
      { requestModel },
    );
    engineRef = engine;

    await engine.workspaces.open('swarm_task_1', gitWorkspace, async () => true);

    const res = await engine.run({
      taskId: 'swarm_task_1',
      requestId: 'req-swarm-1',
      modelId: 'opencode/big-pickle',
      accessMode: 'Full access',
      accessModeVersion: 2,
      messages: [{ role: 'user', content: '/swarm Build parallel shards cleanly.' }],
    });

    assert.match(res.text, /Swarm finished cleanly/);
    assert.ok(peakWorkers <= 3, `Expected concurrency <= 3, observed peak=${peakWorkers}`);
    assert.equal(fs.readFileSync(path.join(gitWorkspace, 'shard-2-output.txt'), 'utf8'), 'from shard-2\n');

    const finalBoard = engine.swarmBoard.snapshot('swarm_task_1');
    assert.equal(finalBoard.title, 'Parallel Refactor');
    assert.equal(finalBoard.members['shard-1'].modelId, 'google/gemini-2.5-flash');
    assert.equal(finalBoard.members['shard-4'].state, 'killed');
    assert.ok(finalBoard.members['helper-1'], 'depth-2 helper registered on board');
    assert.ok(finalBoard.groups.some(g => g.workerNames.includes('shard-2')), 'work group persisted');

    // Non-Git repository cleanly falls back from branch to staging copy
    await engine.workspaces.open('swarm_nogit_1', nonGitWorkspace, async () => true);
    const rec = await engine.subagents.spawn({
      parentTaskId: 'swarm_nogit_1',
      parentRequestId: 'req-ng-1',
      parentAccessMode: 'Full access',
      parentDepth: 0,
      modelId: 'opencode/big-pickle',
      agent: 'worker',
      description: 'Fallback test',
      prompt: 'Complete non-git fallback.',
      isolation: 'branch',
      swarmMemberName: 'fallback',
      background: false,
    });
    assert.equal(rec.isolation, 'staging');
    assert.equal(rec.status, 'completed');
    for (const item of engine.subagents.list('swarm_task_1')) {
      await engine.subagents.cleanup(item.id).catch(() => {});
    }
    await engine.subagents.cleanup(rec.id).catch(() => {});
  } finally {
    fs.rmSync(userData, { recursive: true, force: true });
    fs.rmSync(gitWorkspace, { recursive: true, force: true });
    fs.rmSync(nonGitWorkspace, { recursive: true, force: true });
  }
});
