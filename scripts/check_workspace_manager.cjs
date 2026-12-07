const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createWorkspaceManager, protectedComponent, protectedPath, isBroadContainer } = require('../electron/agent/workspace-manager.cjs');

function fixture(t) {
  const scratch = path.resolve('scratch');
  fs.mkdirSync(scratch, { recursive: true });
  const root = fs.mkdtempSync(path.join(scratch, 'orvix-workspace-permissions-'));
  t.after(() => {
    assert.equal(path.dirname(root), scratch);
    assert.match(path.basename(root), /^orvix-workspace-permissions-/);
    fs.rmSync(root, { recursive: true, force: true });
  });
  const app = { getPath: () => path.join(root, 'orvix-user-data') };
  return { root, workspaces: createWorkspaceManager(app) };
}

test('a normal nested project file opens and is authorized through its discovered project root', async t => {
  const { root, workspaces } = fixture(t);
  const project = path.join(root, 'plinth-studio');
  const css = path.join(project, 'assets', 'css');
  const file = path.join(css, 'style.css');
  fs.mkdirSync(css, { recursive: true });
  fs.writeFileSync(path.join(project, 'package.json'), '{}');
  fs.writeFileSync(file, 'body { color: red; }');

  assert.equal(protectedPath(file), false);
  const opened = await workspaces.open('normal-project', css, async () => true);
  assert.equal(path.resolve(opened.root), path.resolve(project));
  assert.equal(workspaces.assert('normal-project', file), file);
  assert.deepEqual(workspaces.list('normal-project'), [project]);
});

test('protected-path denials identify the matched folder component', async t => {
  const { root, workspaces } = fixture(t);
  const protectedProject = path.join(root, 'AppData', 'project');
  fs.mkdirSync(protectedProject, { recursive: true });
  fs.writeFileSync(path.join(protectedProject, 'package.json'), '{}');

  assert.equal(protectedComponent(protectedProject), 'AppData');
  await assert.rejects(workspaces.open('protected-project', protectedProject, async () => true), error => {
    assert.equal(error.code, 'ERR_PROTECTED_WORKSPACE');
    assert.equal(error.protectedComponent, 'AppData');
    return true;
  });
});

test('broad containers like Desktop cannot be opened or auto-approved as workspaces', async t => {
  const { workspaces } = fixture(t);
  const desktop = path.join(os.homedir(), 'Desktop');
  assert.equal(isBroadContainer(desktop), true);
  assert.equal(isBroadContainer(os.homedir()), true);

  await assert.rejects(workspaces.open('desktop-test', desktop, async () => true), error => {
    assert.match(error.message, /broad personal folders/i);
    return true;
  });

  // Attempting to assert a file directly on desktop must not auto-open Desktop as workspace
  const randomDesktopFile = path.join(desktop, 'orvix-test-file-never-open.txt');
  assert.throws(() => workspaces.assert('desktop-test', randomDesktopFile), error => {
    assert.match(error.message, /Path is outside this task’s open workspaces/i);
    return true;
  });
  assert.deepEqual(workspaces.list('desktop-test'), []);
});

test('subfolder project on Desktop auto-opens only the subfolder and never Desktop itself', async t => {
  const { workspaces } = fixture(t);
  const desktop = path.join(os.homedir(), 'Desktop');
  const projectSubfolder = path.join(desktop, 'orvix-test-auto-site');
  const targetFile = path.join(projectSubfolder, 'index.html');

  t.after(() => {
    try { fs.rmSync(projectSubfolder, { recursive: true, force: true }); } catch {}
  });

  const resolved = workspaces.assert('subfolder-test', targetFile);
  assert.equal(resolved, targetFile);

  const openWorkspaces = workspaces.list('subfolder-test');
  assert.equal(openWorkspaces.length, 1);
  assert.equal(path.resolve(openWorkspaces[0]), path.resolve(projectSubfolder));
  // Crucial: Desktop root must never be in open workspaces
  assert.equal(openWorkspaces.includes(desktop), false);
});
