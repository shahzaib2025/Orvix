const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { fastSyntaxCheck } = require('../electron/agent/verification.cjs');
const { createTools } = require('../electron/agent/tools.cjs');
const { createChangeStore } = require('../electron/agent/change-store.cjs');

test('fastSyntaxCheck: validates valid JS, TS, JSX, and JSON in-memory without errors', () => {
  const validJs = `import React from 'react';\nexport const Banner = ({ title }) => <div className="banner">{title}</div>;\n`;
  const validTs = `interface User { id: string; count?: number; }\nexport function getUser(u: User): string { return u.id; }\n`;
  const validJson = JSON.stringify({ name: 'orvix', active: true, tools: [1, 2, 3] });

  assert.equal(fastSyntaxCheck('component.jsx', validJs).valid, true);
  assert.equal(fastSyntaxCheck('types.ts', validTs).valid, true);
  assert.equal(fastSyntaxCheck('data.json', validJson).valid, true);
});

test('fastSyntaxCheck: catches syntax errors in JS and JSON with accurate location details', () => {
  const brokenJs = `const a = 10;\nfunction test() {\n  return a + ;\n}\n`;
  const brokenJson = `{ "name": "orvix", "trailingComma": true, }`;

  const jsResult = fastSyntaxCheck('broken.js', brokenJs);
  assert.equal(jsResult.valid, false);
  assert.match(jsResult.error, /line 3|column/i);

  const jsonResult = fastSyntaxCheck('broken.json', brokenJson);
  assert.equal(jsonResult.valid, false);
  assert.match(jsonResult.error, /JSON/i);
});

test('apply_edit: in-process syntax check prevents file corruption before disk write', async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-syntax-guard-'));
  const testFile = path.join(tempDir, 'sample.js');
  const validInitial = `function add(a, b) {\n  return a + b;\n}\nmodule.exports = { add };\n`;
  fs.writeFileSync(testFile, validInitial, 'utf8');

  t.after(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  const app = { getPath: () => path.join(tempDir, 'state') };
  const changes = createChangeStore(app);
  const workspaces = {
    assert: (taskId, filePath) => filePath,
    list: () => [tempDir]
  };

  const tools = createTools(
    changes,
    workspaces,
    null,
    'task-syntax',
    new AbortController().signal,
    async () => true,
    async () => true,
    async () => {},
    null,
    async () => true,
    () => {},
    null,
    null,
    'Full access'
  );

  // 1. First inspect file
  await tools.call('read_file', { file: testFile });

  // 2. Try applying an edit that creates a broken syntax error
  await assert.rejects(
    async () => {
      await tools.call('apply_edit', {
        file: testFile,
        old_text: 'return a + b;',
        new_text: 'return a + ;' // Syntax error
      });
    },
    /In-process syntax check failed|Syntax error/i
  );

  // Verify the file content on disk remained UNCHANGED and uncorrupted
  assert.equal(fs.readFileSync(testFile, 'utf8'), validInitial);

  // 3. Now apply a valid edit
  const validEditResult = await tools.call('apply_edit', {
    file: testFile,
    old_text: 'return a + b;',
    new_text: 'return (a + b) * 2;'
  });

  assert.match(validEditResult, /sample\.js/i);
  assert.match(fs.readFileSync(testFile, 'utf8'), /\(a \+ b\) \* 2/);
});

test('apply_edit: indentation and CRLF tolerance automatically preserves block alignment', async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-indent-test-'));
  const testFile = path.join(tempDir, 'indented.js');
  const originalContent = "function compute() {\r\n    const factor = 10;\r\n    return factor * 2;\r\n}\r\n";
  fs.writeFileSync(testFile, originalContent, 'utf8');

  t.after(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  const app = { getPath: () => path.join(tempDir, 'state') };
  const changes = createChangeStore(app);
  const workspaces = {
    assert: (taskId, filePath) => filePath,
    list: () => [tempDir]
  };

  const tools = createTools(
    changes,
    workspaces,
    null,
    'task-indent',
    new AbortController().signal,
    async () => true,
    async () => true,
    async () => {},
    null,
    async () => true,
    () => {},
    null,
    null,
    'Full access'
  );

  await tools.call('read_file', { file: testFile });

  // Supply unindented old_text and new_text (common LLM generation pattern)
  await tools.call('apply_edit', {
    file: testFile,
    old_text: "const factor = 10;\nreturn factor * 2;",
    new_text: "const factor = 20;\nreturn factor * 3;"
  });

  const updated = fs.readFileSync(testFile, 'utf8');
  assert.ok(updated.includes("    const factor = 20;"));
  assert.ok(updated.includes("    return factor * 3;"));
  assert.ok(updated.includes("\r\n")); // CRLF preserved
});

test('run_command: executes standard binaries with fast command runner', async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-fast-exec-'));
  t.after(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  const app = { getPath: () => path.join(tempDir, 'state') };
  const changes = createChangeStore(app);
  const workspaces = {
    assert: (taskId, filePath) => filePath,
    list: () => [tempDir]
  };

  const tools = createTools(
    changes,
    workspaces,
    null,
    'task-exec',
    new AbortController().signal,
    async () => true,
    async () => true,
    async () => {},
    null,
    async () => true,
    () => {},
    null,
    null,
    'Full access'
  );

  const start = Date.now();
  const output = await tools.call('run_command', {
    directory: tempDir,
    command: 'node -e "console.log(\'FAST_SHELL_OK\')"'
  });
  const elapsed = Date.now() - start;

  assert.match(output, /FAST_SHELL_OK/);
  // Fast shell should finish quickly without PowerShell startup overhead
  assert.ok(elapsed < 2000, `Expected fast command to complete within 2000ms, took ${elapsed}ms`);
});

test('change-store: ignores .scratch and .orvix-* directories from snapshot traversal', async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-scratch-ignore-'));
  const projectDir = path.join(tempDir, 'my-project');
  fs.mkdirSync(projectDir);

  t.after(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  const app = { getPath: () => path.join(tempDir, 'state') };
  const store = createChangeStore(app);

  // Register baseline
  await store.register('task-scratch', projectDir);

  // Now create files: one in project root, one in .scratch, one in .orvix-fixture
  const scratchDir = path.join(projectDir, '.scratch');
  fs.mkdirSync(scratchDir);
  fs.writeFileSync(path.join(scratchDir, 'temp.txt'), 'throwaway');

  const orvixFixtureDir = path.join(projectDir, '.orvix-fixture');
  fs.mkdirSync(orvixFixtureDir);
  fs.writeFileSync(path.join(orvixFixtureDir, 'fixture.txt'), 'fixture');

  const mainFile = path.join(projectDir, 'created.js');
  fs.writeFileSync(mainFile, 'console.log("hello");');

  await store.scan('task-scratch');

  const files = store.list('task-scratch');
  const filePaths = files.map(f => f.path.replace(/\\/g, '/'));

  // 'created.js' should be detected as a change, but .scratch and .orvix-fixture must be ignored completely
  assert.ok(filePaths.some(p => p.endsWith('created.js')));
  assert.ok(!filePaths.some(p => p.includes('.scratch')));
  assert.ok(!filePaths.some(p => p.includes('.orvix-fixture')));
});
