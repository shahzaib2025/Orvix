#!/usr/bin/env node
// Test harness only. This does not change product code.
const fs = require('node:fs');
const path = require('node:path');
const { createAgentEngine } = require('../../../electron/agent/engine.cjs');
const { loadOpenCodeEnv } = require('../../../electron/agent/load-opencode-env.cjs');
const { configureOpenCodeGoCatalog } = require('../../../electron/agent/opencode-go-catalog.cjs');

const root = path.resolve(__dirname, '..');
const fixture = process.argv[2];
const modelId = process.argv[3] || 'opencode-go/hy4-flash-free';
const timeoutMs = Number(process.argv[4] || 900000);
if (!fixture) throw new Error('Usage: node run-one.cjs <fixture-id> [model-id] [timeout-ms]');
if (!/^[a-z0-9-]+$/.test(fixture)) throw new Error('Invalid fixture id.');
const promptPath = path.join(root, fixture, 'prompt.md');
if (!fs.existsSync(promptPath)) throw new Error('Unknown fixture: ' + fixture);

loadOpenCodeEnv(path.resolve(__dirname, '../../../'));
configureOpenCodeGoCatalog(path.join(process.env.APPDATA || '', 'Orvix'), {
  getKey: () => process.env.ORVIX_OPENCODE_GO_KEY,
});

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const runRoot = path.join(root, 'results', 'runs', `${fixture}-${stamp}`);
const project = path.join(runRoot, 'project');
const userData = path.join(runRoot, 'userData');
const originalCwd = process.cwd();
fs.mkdirSync(project, { recursive: true });
fs.mkdirSync(userData, { recursive: true });
process.chdir(project);
const taskId = `svg-${fixture}-${Date.now()}`;
const requestId = 'baseline';
const prompt = `${fs.readFileSync(promptPath, 'utf8')}\n\nWork only inside this project folder: ${project}\n`;
fs.writeFileSync(path.join(runRoot, 'prompt.txt'), prompt);

const app = {
  getPath(name) {
    if (name === 'userData') return userData;
    return path.resolve(__dirname, '../../..');
  },
  getVersion: () => 'svg-pilot',
};

const events = [];
let engine;
const startedAt = Date.now();
const save = extra => {
  const summary = {
    fixture,
    modelId,
    taskId,
    requestId,
    prompt: promptPath,
    project,
    startedAt,
    finishedAt: Date.now(),
    durationMs: Date.now() - startedAt,
    ...extra,
  };
  fs.writeFileSync(path.join(runRoot, 'result.json'), JSON.stringify(summary, null, 2));
  fs.writeFileSync(path.join(runRoot, 'events.json'), JSON.stringify(events, null, 2));
  console.log(`RESULT ${path.join(runRoot, 'result.json')}`);
};

(async () => {
  engine = createAgentEngine(app, { getKey: () => process.env.ORVIX_OPENCODE_GO_KEY }, event => {
    events.push(event);
    if (event.type === 'approval') {
      const directory = event.directory ? path.resolve(event.directory) : '';
      const withinProject = directory === path.resolve(project) || directory.startsWith(path.resolve(project) + path.sep);
      const accepted = event.kind === 'workspace' && withinProject;
      engine.decide(event.approvalId, accepted);
    }
  });
  await engine.workspaces.open(taskId, project, async () => true);
  const timer = setTimeout(() => engine.cancel(taskId), timeoutMs);
  try {
    const result = await engine.run({
      taskId,
      requestId,
      modelId,
      accessMode: 'Full access',
      accessModeVersion: 2,
      designProfile: 'normal',
      designReviewMode: 'fast',
      messages: [{ role: 'user', content: prompt }],
    });
    clearTimeout(timer);
    save({
      status: 'completed',
      text: result.text,
      usage: result.usage,
      verification: result.verification,
      changes: (result.changes ?? []).map(change => ({
        path: change.path,
        kind: change.kind,
        binary: change.binary,
        added: change.added,
        deleted: change.deleted,
      })),
      toolCalls: events.filter(event => event.type === 'tool' && event.phase === 'completed').length,
      toolErrors: events.filter(event => event.type === 'tool' && event.phase === 'completed' && event.failed).length,
      approvals: events.filter(event => event.type === 'approval').length,
    });
  } catch (error) {
    clearTimeout(timer);
    save({
      status: 'failed',
      error: String(error?.message ?? error),
      stack: String(error?.stack ?? '').slice(0, 8000),
      toolCalls: events.filter(event => event.type === 'tool' && event.phase === 'completed').length,
      toolErrors: events.filter(event => event.type === 'tool' && event.phase === 'completed' && event.failed).length,
    });
    process.exitCode = 1;
  } finally {
    try { engine.shutdown(); } catch {}
    process.chdir(originalCwd);
  }
})().catch(error => {
  save({ status: 'failed', error: String(error?.message ?? error) });
  console.error(error);
  process.exitCode = 1;
});
