const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { searchContent, findSymbol } = require('../electron/agent/code-navigation.cjs');
const { createTools, normalizeToolInput } = require('../electron/agent/tools.cjs');

test('searchContent: searches specific file cleanly when directory is a file path', async () => {
  const targetFile = path.resolve(__dirname, '../package.json');
  const workspaces = {
    assert: (taskId, p) => p,
    list: () => [path.dirname(targetFile)]
  };

  const raw = await searchContent(targetFile, 'dependencies', false, workspaces, 'task-1', new AbortController().signal);
  const parsed = JSON.parse(raw);

  assert.equal(parsed.query, 'dependencies');
  assert.ok(parsed.results.length >= 1, 'Should find matches in the target file');
  assert.equal(path.resolve(parsed.results[0].file), targetFile, 'Result file path must match target file');
  assert.match(parsed.results[0].text, /dependencies/);
});

test('searchContent: searches folder directory cleanly', async () => {
  // Use a small fixture: the repo-wide search caps at 80 matches, so a large
  // generated file can push the root package.json past the cap and make this
  // contract test depend on filesystem traversal order.
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-search-'));
  try {
    fs.writeFileSync(path.join(rootDir, 'package.json'), JSON.stringify({ dependencies: { fixture: '1.0.0' } }, null, 2));
    fs.writeFileSync(path.join(rootDir, 'index.ts'), 'const dependencies = true;\n');
    const workspaces = {
      assert: (taskId, p) => p,
      list: () => [rootDir]
    };

    const raw = await searchContent(rootDir, 'dependencies', false, workspaces, 'task-1', new AbortController().signal);
    const parsed = JSON.parse(raw);

    assert.ok(parsed.results.length >= 1);
    assert.ok(parsed.results.some(r => r.file.endsWith('package.json')));
  } finally {
    fs.rmSync(rootDir, { recursive: true, force: true });
  }
});

test('tools normalizeToolInput: automatically converts file path to directory for folder-based tools', async () => {
  const rootDir = path.resolve(__dirname, '..');
  const pkgFile = path.resolve(__dirname, '../package.json');
  const workspaces = {
    assert: (taskId, p) => p,
    list: () => [rootDir]
  };

  // Test run_command normalization
  const normCmd = normalizeToolInput('run_command', { directory: pkgFile, command: 'node -v' }, 'task-1', workspaces);
  assert.equal(normCmd.input.directory, rootDir, 'run_command directory should resolve to parent folder');

  // Test search_files normalization
  const normFiles = normalizeToolInput('search_files', { directory: pkgFile, query: 'package' }, 'task-1', workspaces);
  assert.equal(normFiles.input.directory, rootDir, 'search_files directory should resolve to parent folder');

  // Test search_content normalization keeps file path for single-file scoping
  const normSearch = normalizeToolInput('search_content', { directory: pkgFile, query: 'dependencies' }, 'task-1', workspaces);
  assert.equal(normSearch.input.directory, pkgFile, 'search_content directory should preserve file path for direct file search');
});

test('searchContent: handles florianbd seller-studio.js if exists on disk', async () => {
  const sellerPath = 'C:\\Users\\HP\\Desktop\\florianbd\\seller.florianbd.com\\scripts\\seller-studio.js';
  if (!fs.existsSync(sellerPath)) return;

  const workspaces = {
    assert: (taskId, p) => p,
    list: () => ['C:\\Users\\HP\\Desktop\\florianbd']
  };

  const raw = await searchContent(sellerPath, 'sidebar', false, workspaces, 'task-1', new AbortController().signal);
  const parsed = JSON.parse(raw);

  assert.equal(parsed.query, 'sidebar');
  assert.ok(parsed.results.length >= 1, 'Should find sidebar matches in seller-studio.js');
  assert.equal(parsed.results[0].file, sellerPath, 'Result path must be exact seller-studio.js');
});
