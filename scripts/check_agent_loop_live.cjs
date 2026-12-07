// Optional rollout check: one real free-model website task through the normal
// native loop. Run with --live. This is intentionally not part of the default
// test suite because it uses the network and a model.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createOpenCodeWorkers } = require('../electron/agent/opencode-workers.cjs');
const { configureOpenCodeCatalog, refreshOpenCodeCatalog } = require('../electron/agent/opencode-catalog.cjs');
const { configureOpenCodeModel } = require('../electron/agent/opencode-model.cjs');
const { createAgentEngine } = require('../electron/agent/engine.cjs');

async function main() {
  if (!process.argv.includes('--live')) throw new Error('Pass --live to send a real website task to a free model.');
  const scratch = path.resolve(__dirname, '../scratch');
  fs.mkdirSync(scratch, { recursive: true });
  const root = fs.mkdtempSync(path.join(scratch, 'agent-loop-live-'));
  const desktop = path.join(os.homedir(), 'Desktop');
  const project = fs.mkdtempSync(path.join(desktop, 'orvix-agent-loop-live-'));
  const data = path.join(root, 'engine');
  const modelIndex = process.argv.indexOf('--model');
  const modelId = modelIndex >= 0 ? process.argv[modelIndex + 1] : 'opencode/mimo-v2.6-flash-free';
  if (typeof modelId !== 'string' || !/^opencode\/[\w.-]{1,150}$/.test(modelId)) throw new Error('Pass a valid opencode/ model after --model.');
  const runtime = createOpenCodeWorkers(root, { getProviderKey: () => '' });
  const events = [];
  let engine;
  let timer;
  const started = Date.now();
  try {
    configureOpenCodeCatalog(root, runtime);
    configureOpenCodeModel(runtime);
    await refreshOpenCodeCatalog(false, AbortSignal.timeout(60000));
    engine = createAgentEngine({ getPath: () => data, getVersion: () => 'rollout-check' }, { getKey: () => '' }, event => {
      events.push({ atMs: Date.now() - started, type: event.type, name: event.name, phase: event.phase, message: event.message, failed: event.failed, evidenceId: event.evidenceId });
      if (event.type === 'approval') engine.decide(event.approvalId, true);
    }, null);
    await engine.workspaces.open('live-task', project, async () => true);
    const roots = engine.workspaces.list('live-task');
    if (roots.length !== 1 || path.resolve(roots[0]) !== path.resolve(project)) throw new Error(`Unexpected live workspace selection: ${JSON.stringify(roots)}`);
    timer = setTimeout(() => engine.cancel('live-task'), 360000);
    const result = await engine.run({
      taskId: 'live-task', requestId: 'turn', modelId, accessMode: 'Full access', accessModeVersion: 2,
      messages: [{ role: 'user', content: [
        'Build a small five-file static website in this project.',
        'Create exactly index.html, styles.css, app.js, about.html and README.md.',
        'Use semantic HTML, a responsive layout, a short hero, a feature section and a working counter button in app.js.',
        'Use only local files and no external libraries.',
        'Do not call design_brief, verify, preview, test_page or any website design workflow.',
        'Write the files with the native tools, then reply with one short completion summary.',
      ].join(' ') }],
    });
    clearTimeout(timer); timer = null;
    const files = ['index.html', 'styles.css', 'app.js', 'about.html', 'README.md'];
    const present = files.filter(file => fs.existsSync(path.join(project, file)));
    const toolEvents = events.filter(event => event.type === 'tool');
    const completedTools = toolEvents.filter(event => event.phase === 'completed');
    const approvals = events.filter(event => event.type === 'approval');
    const report = {
      modelId, roots, elapsedMs: Date.now() - started, text: result.text, usage: result.usage,
      changes: result.changes?.map(change => change.path), present, toolEvents: toolEvents.length,
      completedTools: completedTools.length, approvals: approvals.length,
      verificationStatus: result.verification?.status, stopReason: result.verification?.reason ?? null,
      files: present.map(file => ({ file, bytes: fs.statSync(path.join(project, file)).size })),
    };
    fs.writeFileSync(path.join(root, 'report.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
    if (present.length !== files.length) throw new Error(`Only ${present.length}/${files.length} requested files were created.`);
    if (!result.text?.trim()) throw new Error('The model returned no final text.');
  } finally {
    if (timer) clearTimeout(timer);
    engine?.shutdown();
    runtime.shutdown();
    // Keep the scratch directory if a worker still holds a Windows file handle.
    try { await fs.promises.rm(project, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { console.log('The isolated live project is retained until its worker exits.'); }
    try { await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
    catch { console.log('The isolated rollout scratch folder is retained until its worker exits.'); }
  }
}

main().catch(error => { console.error(error.stack ?? error.message); process.exitCode = 1; });
