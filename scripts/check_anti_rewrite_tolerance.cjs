const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { createTools } = require('../electron/agent/tools.cjs');
const { createWorkspaceManager } = require('../electron/agent/workspace-manager.cjs');
const { createChangeStore } = require('../electron/agent/change-store.cjs');

async function setupFixture() {
  const root = fs.mkdtempSync(path.join(__dirname, 'rewrite-fixture-'));
  const app = { getPath: () => path.join(root, 'data') };
  const project = path.join(root, 'project');
  fs.mkdirSync(project, { recursive: true });
  const workspaces = createWorkspaceManager(app);
  await workspaces.open('task-rewrite', project, async () => true);
  const changes = createChangeStore(app);

  function makeTools(mode = 'Controlled') {
    return createTools(
      changes,
      workspaces,
      null,
      'task-rewrite',
      new AbortController().signal,
      async () => true, // approve
      async () => true, // approveWorkspace
      () => {},         // emit
      null, null, null, null, null,
      mode
    );
  }

  return {
    root,
    app,
    project,
    workspaces,
    changes,
    makeTools,
    cleanup: () => {
      fs.rmSync(root, { recursive: true, force: true });
    }
  };
}

test('write_file: substantial rewrites (e.g. 100+ lines or rebuild headers) auto-permit on existing files >40 lines', async () => {
  const f = await setupFixture();
  try {
    const filePath = path.join(f.project, 'styles.css');
    // Create an existing file with 100 lines
    const initialLines = Array.from({ length: 100 }, (_, i) => `.class-${i} { color: red; }`).join('\n');
    fs.writeFileSync(filePath, initialLines, 'utf8');

    const tools = f.makeTools('Controlled');

    // Substantial rewrite with 120 lines without explicit allow_overwrite
    const newStyles = Array.from({ length: 120 }, (_, i) => `.seedbed-${i} { color: green; }`).join('\n');
    const result = await tools.call('write_file', { file: filePath, content: newStyles });

    assert.ok(!/Anti-rewrite protection/i.test(String(result)), 'Substantial rewrite must not fail with anti-rewrite protection');
    const saved = fs.readFileSync(filePath, 'utf8');
    assert.match(saved, /\.seedbed-0/);
    assert.equal(saved.split('\n').length, 120);
  } finally {
    f.cleanup();
  }
});

test('write_file: full rebuild header comment auto-permits overwrite on large files', async () => {
  const f = await setupFixture();
  try {
    const filePath = path.join(f.project, 'styles.css');
    const initialLines = Array.from({ length: 80 }, (_, i) => `.old-${i} { margin: 0; }`).join('\n');
    fs.writeFileSync(filePath, initialLines, 'utf8');

    const tools = f.makeTools('Controlled');

    const rebuildContent = `/* NASSIK Plant & Pot — "Seedbed" design system\n   A full rebuild: new tokens, new layout language, new components. */\n` +
      Array.from({ length: 45 }, (_, i) => `:root { --var-${i}: ${i}px; }`).join('\n');

    const result = await tools.call('write_file', { file: filePath, content: rebuildContent });

    assert.ok(!/Anti-rewrite protection/i.test(String(result)), 'Rebuild header should auto-permit whole-file replace');
    const saved = fs.readFileSync(filePath, 'utf8');
    assert.match(saved, /NASSIK Plant & Pot/);
  } finally {
    f.cleanup();
  }
});

test('write_file: accidental small snippet overwrite on large file is still blocked without allow_overwrite', async () => {
  const f = await setupFixture();
  try {
    const filePath = path.join(f.project, 'styles.css');
    const initialLines = Array.from({ length: 150 }, (_, i) => `.keep-${i} { display: block; }`).join('\n');
    fs.writeFileSync(filePath, initialLines, 'utf8');

    const tools = f.makeTools('Controlled');

    // Small accidental 3-line snippet
    const smallSnippet = `.button { color: blue; }\n.header { padding: 10px; }\n`;
    await assert.rejects(
      async () => {
        await tools.call('write_file', { file: filePath, content: smallSnippet });
      },
      /Anti-rewrite protection/i,
      'Small snippet on large file must still be blocked to prevent accidental data loss'
    );
  } finally {
    f.cleanup();
  }
});

test('write_file: explicit allow_overwrite (and aliases like force, overwrite) allows any size write', async () => {
  const f = await setupFixture();
  try {
    const filePath = path.join(f.project, 'styles.css');
    const initialLines = Array.from({ length: 150 }, (_, i) => `.keep-${i} { display: block; }`).join('\n');
    fs.writeFileSync(filePath, initialLines, 'utf8');

    const tools = f.makeTools('Controlled');

    const smallSnippet = `.button { color: blue; }\n`;
    await tools.call('write_file', { file: filePath, content: smallSnippet, force: true });

    const saved = fs.readFileSync(filePath, 'utf8');
    assert.equal(saved.trim(), '.button { color: blue; }');
  } finally {
    f.cleanup();
  }
});
