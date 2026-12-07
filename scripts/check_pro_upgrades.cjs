const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const esbuild = require('esbuild');
const { createChangeStore } = require('../electron/agent/change-store.cjs');

function loadTsModule(relPath) {
  const bundled = esbuild.buildSync({
    entryPoints: [path.resolve(__dirname, '..', relPath)],
    bundle: true,
    write: false,
    platform: 'node',
    format: 'cjs',
    jsx: 'automatic',
    packages: 'external',
    loader: { '.css': 'empty' },
  });
  const context = { module: { exports: {} }, exports: {}, require, console, process, Buffer };
  context.exports = context.module.exports;
  vm.runInNewContext(bundled.outputFiles[0].text, context);
  return context.module.exports;
}

test('buildMentionCandidates prioritizes workspace file matches alongside sessions', () => {
  const { buildMentionCandidates } = loadTsModule('src/components/SessionMentionMenu.tsx');
  const files = [
    { path: 'C:/repo/src/utils/date.ts', relativePath: 'src/utils/date.ts' },
    { path: 'C:/repo/src/components/AgentDashboard.tsx', relativePath: 'src/components/AgentDashboard.tsx' },
    { path: 'C:/repo/package.json', relativePath: 'package.json' },
  ];
  const sessions = [
    { id: 's-1', kind: 'agent_task', title: 'Agent perf audit', turnCount: 4 },
    { id: 's-2', kind: 'chat', title: 'Random chat', turnCount: 2 },
  ];

  const results = buildMentionCandidates(sessions, 'agent', files);
  assert.equal(results.length, 2);
  assert.equal(results[0].kind, 'file');
  assert.equal(results[0].basename, 'AgentDashboard.tsx');
  assert.equal(results[1].kind, 'session');
  assert.equal(results[1].session.id, 's-1');
});

test('change-store createCheckpoint, listCheckpoints, and rollbackToCheckpoint revert edits and delete newer files', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-cp-test-'));
  const userData = path.join(root, 'userData');
  const workspace = path.join(root, 'workspace');
  fs.mkdirSync(userData, { recursive: true });
  fs.mkdirSync(workspace, { recursive: true });

  const fileA = path.join(workspace, 'app.txt');
  const fileB = path.join(workspace, 'extra.txt');
  fs.writeFileSync(fileA, 'v1', 'utf8');

  try {
    const fakeApp = { getPath: () => userData };
    const store = createChangeStore(fakeApp);
    const taskId = 'task-cp-1';
    await store.register(taskId, workspace);

    // Turn 1 modifies fileA
    fs.writeFileSync(fileA, 'v2', 'utf8');
    await store.scan(taskId);

    const cp = await store.createCheckpoint(taskId, 'Before turn 2');
    assert.ok(cp.id.startsWith('cp-'));

    // Turn 2 modifies fileA again and creates fileB
    fs.writeFileSync(fileA, 'v3', 'utf8');
    fs.writeFileSync(fileB, 'created-later', 'utf8');
    await store.scan(taskId);

    const list = store.listCheckpoints(taskId);
    assert.equal(list.length, 1);
    assert.equal(list[0].label, 'Before turn 2');

    const rolled = await store.rollbackToCheckpoint(taskId, cp.id);
    assert.equal(rolled.success, true);
    assert.equal(fs.readFileSync(fileA, 'utf8'), 'v2');
    assert.equal(fs.existsSync(fileB), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('profileHelpers normalizes profile values and builds initials safely', () => {
  const { normalizeProfile, profileInitials, defaultProfile } = loadTsModule('src/profileHelpers.ts');
  const normalized = normalizeProfile({ displayName: '  Ada Lovelace  ', avatar: 'javascript:alert(1)' });
  assert.equal(normalized.displayName, 'Ada Lovelace');
  assert.equal(normalized.avatar, '');
  assert.equal(normalized.email, defaultProfile.email);
  assert.equal(profileInitials('Ada Lovelace'), 'AL');
});

test('context-selection extractFileMentions and resolveMentionedFiles resolve workspace files and enforce confinement', async () => {
  const { extractFileMentions, resolveMentionedFiles } = require('../electron/agent/context-selection.cjs');
  const mentions = extractFileMentions(
    'Compare @src/app.ts, @"docs/guide line.md" and ignore @["Old Session"] and user@example.com plus @../secret.txt.'
  );
  assert.deepEqual(mentions, ['src/app.ts', 'docs/guide line.md', '../secret.txt']);

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-mention-'));
  const ws = path.join(root, 'workspace');
  const secret = path.join(root, 'secret.txt');
  fs.mkdirSync(path.join(ws, 'src'), { recursive: true });
  fs.mkdirSync(path.join(ws, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(ws, 'src', 'app.ts'), 'export const hello = 1;\n', 'utf8');
  fs.writeFileSync(path.join(ws, 'docs', 'guide line.md'), '# Guide\n', 'utf8');
  fs.writeFileSync(secret, 'TOP_SECRET', 'utf8');

  try {
    const resolved = await resolveMentionedFiles({
      prompt: 'Read @src/app.ts, @"docs/guide line.md" and @../secret.txt',
      roots: [ws],
    });
    assert.equal(resolved.files.length, 2);
    assert.equal(resolved.attached.map(f => f.relativePath).join(','), 'src/app.ts,docs/guide line.md');
    assert.ok(resolved.attached[0].excerpt.includes('export const hello = 1;'));
    assert.equal(resolved.files.some(f => f.includes('secret.txt')), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('change-store previewCheckpointRollback, removeCheckpoint, and pre-turn-1 rollback preserve existing files while removing newly created ones', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-cp-preturn1-'));
  const userData = path.join(root, 'userData');
  const workspace = path.join(root, 'workspace');
  fs.mkdirSync(userData, { recursive: true });
  fs.mkdirSync(workspace, { recursive: true });

  const existingFile = path.join(workspace, 'existing.txt');
  const createdFile = path.join(workspace, 'created.txt');
  fs.writeFileSync(existingFile, 'initial-content', 'utf8');

  try {
    const store = createChangeStore({ getPath: () => userData });
    const taskId = 'task-cp-turn1';
    await store.register(taskId, workspace);

    // Pre-Turn 1 empty checkpoint + no-op pruning check
    const noopCp = await store.createCheckpoint(taskId, 'No-op Q&A');
    assert.equal(store.removeCheckpoint(taskId, noopCp.id), true);
    assert.equal(store.listCheckpoints(taskId).length, 0);

    // Pre-Turn 1 real checkpoint (files: {})
    const turn1Cp = await store.createCheckpoint(taskId, 'Before Turn 1 edits');
    fs.writeFileSync(existingFile, 'modified-in-turn1', 'utf8');
    fs.writeFileSync(createdFile, 'created-in-turn1', 'utf8');
    await store.scan(taskId);

    const preview = store.previewCheckpointRollback(taskId, turn1Cp.id);
    assert.equal(preview.checkpointId, turn1Cp.id);
    const sortedActions = preview.actions.sort((a, b) => a.file.localeCompare(b.file));
    assert.deepEqual(
      sortedActions.map(item => ({ file: item.file, action: item.action })),
      [
        { file: createdFile, action: 'deleted' },
        { file: existingFile, action: 'reverted' },
      ].sort((a, b) => a.file.localeCompare(b.file)),
    );
    const createdPreview = sortedActions.find(item => item.file === createdFile);
    const existingPreview = sortedActions.find(item => item.file === existingFile);
    assert.equal(createdPreview.added, 0);
    assert.equal(createdPreview.deleted, 1);
    assert.equal(createdPreview.binary, false);
    assert.deepEqual(createdPreview.previewLines, [{ type: 'deletion', text: 'created-in-turn1' }]);
    assert.equal(existingPreview.added, 1);
    assert.equal(existingPreview.deleted, 1);
    assert.equal(existingPreview.binary, false);
    assert.deepEqual(existingPreview.previewLines, [
      { type: 'deletion', text: 'modified-in-turn1' },
      { type: 'addition', text: 'initial-content' },
    ]);

    const rollback = await store.rollbackToCheckpoint(taskId, turn1Cp.id);
    assert.equal(rollback.success, true);
    assert.equal(rollback.revertedCount, 2);
    assert.equal(fs.readFileSync(existingFile, 'utf8'), 'initial-content');
    assert.equal(fs.existsSync(createdFile), false);
    assert.equal(store.list(taskId).length, 0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('turn-report-store persists optional checkpointId cleanly', async () => {
  const { createTurnReportStore } = require('../electron/agent/turn-report-store.cjs');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-tr-cp-'));
  try {
    const reports = createTurnReportStore({ getPath: () => root });
    const written = await reports.write('task-tr-1', 'req-1', [], null, false, { checkpointId: 'cp-999' });
    assert.equal(written.checkpointId, 'cp-999');
    const loaded = await reports.report('task-tr-1', 'req-1');
    assert.equal(loaded.checkpointId, 'cp-999');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('slash command registry includes /review, /test, /fix, /rollback, /rewind while preserving /c prefix contract', () => {
  const { SLASH_COMMANDS, matchSlashCommands } = loadTsModule('src/components/agentPromptTemplates.ts');
  for (const cmd of ['/review', '/test', '/fix', '/rollback', '/rewind']) {
    assert.ok(SLASH_COMMANDS.some(item => item.command === cmd), `Missing ${cmd}`);
  }
  assert.equal(
    matchSlashCommands('/c').map(item => item.command).join(','),
    '/compact,/cleanup,/create-new',
  );
  assert.equal(matchSlashCommands('/roll').map(item => item.command).join(','), '/rollback');
  assert.equal(matchSlashCommands('/rew').map(item => item.command).join(','), '/rewind');
});

test('publication_designer skill is registered, readable, and routed for publication/PDF requests', () => {
  const { readSkill, selectedSkills, skillCatalogPrompt } = require('../electron/agent/skill-library.cjs');
  const { selectTaskSkills } = require('../electron/agent/task-skill-router.cjs');

  const skill = readSkill('publication_designer');
  assert.equal(skill.id, 'publication_designer');
  assert.match(skill.instructions, /@page/);
  assert.match(skill.instructions, /\.page-footer/);

  for (const profile of ['normal', 'medium', 'max', 'none']) {
    const ids = selectedSkills({ designProfile: profile }).map(s => s.id);
    assert.ok(ids.includes('publication_designer'), `Missing publication_designer for profile ${profile}`);
  }

  const catalog = skillCatalogPrompt({ designProfile: 'normal' });
  assert.match(catalog, /publication_designer/);

  const routed = selectTaskSkills('Create an A4 executive PDF report with bottom-pinned footers', { designProfile: 'normal' });
  assert.ok(routed.some(item => item.id === 'publication_designer'), 'Expected router to select publication_designer');

  const blocked = selectTaskSkills('Create an executive summary without any PDF or publication', { designProfile: 'normal' });
  assert.equal(blocked.some(item => item.id === 'publication_designer'), false);
});

test('change-store lineCounts & previewCheckpointRollback count small edits inside >120KB files accurately', async () => {
  const { createChangeStore, lineCounts } = require('../electron/agent/change-store.cjs');
  const { diffLines } = require('diff');

  // Verify exact counts on a >120KB (5,300 line) file with a 1-line edit
  const prefixLines = Array.from({ length: 2600 }, (_, i) => `.rule-${i} { color: #${String(i % 900 + 100)}; padding: 4px; }`);
  const suffixLines = Array.from({ length: 2700 }, (_, i) => `.tail-${i} { margin: 0; border-radius: 12px; opacity: 0.9; }`);
  const beforeLarge = [...prefixLines, '  padding: 6px 15px;', ...suffixLines].join('\n');
  const afterLarge = [...prefixLines, '  padding: 8px 15px;', ...suffixLines].join('\n');
  assert.ok(beforeLarge.length > 120000, 'fixture exceeds 120KB threshold');
  assert.deepEqual(lineCounts(beforeLarge, afterLarge), { added: 1, deleted: 1 });

  // Verify trimmed edge counts match raw diffLines across CRLF, trailing newlines, and blank lines
  const edgeCases = [
    ['a\r\nb\r\n', 'a\r\nc\r\n'],
    ['padding: 6px 15px;\n}\n', 'padding: 6px 15px;\n\n}\n'],
    ['x\ny', 'x\ny\nz'],
    ['a\na', 'a\na\na'],
    ['a\n', 'b\na\n'],
    ['x\nfooend', 'x\nbarend'],
  ];
  for (const [left, right] of edgeCases) {
    let expectedAdded = 0;
    let expectedDeleted = 0;
    for (const part of diffLines(left, right)) {
      if (part.added) expectedAdded += part.count ?? 0;
      if (part.removed) expectedDeleted += part.count ?? 0;
    }
    assert.deepEqual(lineCounts(left, right), { added: expectedAdded, deleted: expectedDeleted });
  }

  // Verify live scan + turnDelta + rewind preview on a >120KB workspace file
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-large-diff-'));
  const workspace = path.join(root, 'workspace');
  const userData = path.join(root, 'userData');
  fs.mkdirSync(workspace, { recursive: true });
  fs.mkdirSync(userData, { recursive: true });
  const largeFile = path.join(workspace, 'agent-dashboard.css');
  fs.writeFileSync(largeFile, beforeLarge, 'utf8');

  try {
    const store = createChangeStore({ getPath: () => userData });
    const taskId = 'task-large-css';
    await store.register(taskId, workspace);
    const baseline = await store.capture(taskId);
    const cp = await store.createCheckpoint(taskId, 'Before large CSS edit');

    fs.writeFileSync(largeFile, afterLarge, 'utf8');
    await store.scan(taskId);

    const listed = store.list(taskId);
    assert.equal(listed.length, 1);
    assert.equal(listed[0].added, 1);
    assert.equal(listed[0].deleted, 1);

    const delta = store.turnDelta(taskId, baseline);
    assert.equal(delta.length, 1);
    assert.equal(delta[0].added, 1);
    assert.equal(delta[0].deleted, 1);

    const preview = store.previewCheckpointRollback(taskId, cp.id);
    assert.equal(preview.actions.length, 1);
    assert.equal(preview.actions[0].added, 1);
    assert.equal(preview.actions[0].deleted, 1);
    assert.ok(preview.actions[0].previewLines.some(l => l.type === 'deletion' && l.text.includes('padding: 8px 15px;')));
    assert.ok(preview.actions[0].previewLines.some(l => l.type === 'addition' && l.text.includes('padding: 6px 15px;')));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// Word-level provider chunks and stripped harmony tags deliver the placeholder
// with no spaces. The exact-match regex missed it, so a "Thought" pill rendered
// the literal text "Noreasoningavailable." as if it were real thinking.
test('placeholder reasoning is recognised however the provider spaces its words', () => {
  const backend = require('../electron/agent/provider-progress.cjs');
  const frontend = loadTsModule('src/components/timelinePreferences.ts');

  const placeholders = [
    'No reasoning available.',
    'Noreasoningavailable.',
    '  no reasoning available  ',
    'Reasoning content is not available.',
    'Reasoning unavailable.',
    'No thinking text was provided.',
    'No thought process available.',
  ];
  for (const text of placeholders) {
    assert.equal(backend.isPlaceholderReasoning(text), true, `backend must drop ${JSON.stringify(text)}`);
    assert.equal(frontend.isPlaceholderReasoningText(text), true, `UI must drop ${JSON.stringify(text)}`);
  }

  const real = [
    'No, let me inspect that file first.',
    'No reasoning at all about this one.',
    'Checking build output.',
    'The retry guard is in engine.cjs line 88.',
  ];
  for (const text of real) {
    assert.equal(backend.isPlaceholderReasoning(text), false, `backend must keep ${JSON.stringify(text)}`);
    assert.equal(frontend.isPlaceholderReasoningText(text), false, `UI must keep ${JSON.stringify(text)}`);
  }

  // A completed chat payload whose reasoning_details are word-level summaries
  // must not be glued into run-together words, and a placeholder one is dropped.
  const joined = backend.completedProgress('chat', {
    choices: [{ message: { reasoning_details: [{ text: 'First block.' }, { text: 'Second block.' }] } }],
  });
  assert.equal(joined[0]?.text, 'First block. Second block.');
  assert.deepEqual(
    backend.completedProgress('chat', {
      choices: [{ message: { reasoning_details: [{ text: 'No' }, { text: 'reasoning' }, { text: 'available.' }] } }],
    }),
    [],
  );
});

// The Go plan list must describe the vendor's live plan, nothing else. Bundled
// entries the vendor has unlisted used to be appended, so the picker advertised
// models that fail at the provider.
test('the Go plan list serves only vendor-listed chat models, never shipped ones', () => {
  const catalog = require('../electron/agent/opencode-go-catalog.cjs');
  const payload = { data: [
    { id: 'glm-5.4', name: 'GLM 5.4', api: { 'chat-completions': { base_url: 'https://example.test', sdk: {} } }, go: { monthly_usage: { go: 15, 'go-plus': 60, 'go-teams': 20 }, featured: true } },
    { id: 'grok-4.7', name: 'Grok 4.7', api: { responses: { base_url: 'https://example.test', sdk: {} } }, go: { monthly_usage: { go: 15 } } },
    { id: 'embed-only', name: 'Embed', api: { embeddings: { base_url: 'https://example.test', sdk: {} } } },
  ] };
  const { models, excluded } = catalog.normalizeGoCatalog(payload);
  assert.deepEqual(models.map(model => model.id).sort(), ['opencode-go/glm-5.4', 'opencode-go/grok-4.7'], 'only listed chat models are served');
  assert.equal(excluded.length, 1, 'an endpoint with no chat route is excluded with a reason');
  assert.equal(excluded[0].id, 'opencode-go/embed-only');
  // Bundled entries that are not in the payload must not be appended.
  assert.ok(!models.some(model => model.id === 'opencode-go/glm-5.1'), 'an unlisted shipped model is not advertised');
  // They must still resolve, so a task saved against one keeps running.
  const stale = catalog.openCodeGoModel('opencode-go/glm-5.1');
  assert.equal(stale?.id, 'opencode-go/glm-5.1', 'a delisted model still resolves by id');
});
