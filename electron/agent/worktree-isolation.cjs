const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');
const { canonicalTarget } = require('./workspace-manager.cjs');
const { ignoredDirectories, credentialDirectories, isSensitiveFile } = require('./file-policy.cjs');

const MANIFEST_VERSION = 1;
const ID_RE = /^[a-zA-Z0-9_-]{4,80}$/;

function runGit(cwd, args, timeoutMs = 60000) {
  return new Promise((resolve, reject) => {
    execFile('git', args, { cwd, windowsHide: true, timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) {
        const message = String(stderr || stdout || error.message || 'git command failed').trim();
        const wrapped = new Error(`git ${args[0] || ''} failed: ${message}`);
        wrapped.code = error.code;
        return reject(wrapped);
      }
      resolve({ stdout: String(stdout ?? ''), stderr: String(stderr ?? '') });
    });
  });
}

async function hashFile(file) {
  const digest = crypto.createHash('sha256');
  const stream = fs.createReadStream(file);
  for await (const chunk of stream) digest.update(chunk);
  return digest.digest('hex');
}

function inside(root, target) {
  const relative = path.relative(root, target);
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function safeTarget(root, relative) {
  if (!relative || relative.includes('\0')) throw new Error('Invalid worktree file path.');
  const normalized = String(relative).split('/').join(path.sep);
  const target = path.resolve(root, normalized);
  if (!inside(root, target)) throw new Error('A worktree file escaped its workspace.');
  return target;
}

function relativeKey(root, file) {
  return path.relative(root, file).split(path.sep).join('/');
}

function shouldSkipPath(relPath) {
  const parts = String(relPath).split(/[\\/]+/).filter(Boolean);
  for (const part of parts) {
    const lower = part.toLowerCase();
    if (ignoredDirectories.has(lower) || credentialDirectories.has(lower) || lower === '.orvix' || lower.startsWith('.orvix-')) {
      return true;
    }
  }
  return isSensitiveFile(relPath);
}

/**
 * Removes a linked `node_modules` junction/symlink without recursing into its target.
 */
async function unlinkNodeModules(directory) {
  if (!directory) return;
  const candidate = path.join(directory, 'node_modules');
  try {
    const stat = await fs.promises.lstat(candidate);
    if (stat.isSymbolicLink()) {
      await fs.promises.unlink(candidate).catch(async () => {
        if (process.platform === 'win32') await fs.promises.rmdir(candidate);
      });
    }
  } catch {}
}

async function linkNodeModules(sourceDir, targetDir) {
  const srcModules = path.join(sourceDir, 'node_modules');
  const dstModules = path.join(targetDir, 'node_modules');
  try {
    const stat = await fs.promises.stat(srcModules);
    if (!stat.isDirectory()) return false;
  } catch {
    return false;
  }
  try {
    await fs.promises.lstat(dstModules);
    return false;
  } catch {}
  try {
    const type = process.platform === 'win32' ? 'junction' : 'dir';
    await fs.promises.symlink(srcModules, dstModules, type);
    return true;
  } catch {
    return false;
  }
}

/**
 * Git worktree isolation for parallel swarm coding workers.
 * Creates an isolated checkout under `~/.orvix/swarm-worktrees/<id>`, mirrors uncommitted
 * non-ignored edits from the source workspace, optionally links `node_modules`,
 * and supports SHA-256 conflict-checked diffs and merges back to the source workspace.
 */
function createWorktreeIsolation({ base = path.join(os.homedir(), '.orvix', 'swarm-worktrees') } = {}) {
  fs.mkdirSync(base, { recursive: true });

  function paths(id) {
    if (typeof id !== 'string' || !ID_RE.test(id)) throw new Error('Invalid worktree isolation ID.');
    return {
      root: path.join(base, id),
      manifest: path.join(base, `${id}.manifest.json`),
    };
  }

  function readManifest(id) {
    try {
      const value = JSON.parse(fs.readFileSync(paths(id).manifest, 'utf8'));
      return value?.version === MANIFEST_VERSION && value.id === id ? value : null;
    } catch {
      return null;
    }
  }

  async function writeManifest(id, value) {
    const target = paths(id).manifest;
    const temp = `${target}.tmp-${process.pid}`;
    await fs.promises.writeFile(temp, JSON.stringify(value, null, 2), { mode: 0o600 });
    await fs.promises.rename(temp, target);
  }

  async function detectGit(sourceRoot) {
    const source = canonicalTarget(sourceRoot);
    if (!fs.existsSync(source) || !fs.statSync(source).isDirectory()) {
      throw new Error('The parent workspace is not a directory.');
    }
    const top = await runGit(source, ['rev-parse', '--show-toplevel']);
    const repoRoot = canonicalTarget(top.stdout.trim());
    const head = await runGit(repoRoot, ['rev-parse', '--verify', 'HEAD']);
    const subpath = relativeKey(repoRoot, source);
    return { repoRoot, sourceRoot: source, headSha: head.stdout.trim(), subpath };
  }

  async function syncDirtyAndRecordBaseline(sourceDir, workDir) {
    const statusOut = await runGit(sourceDir, ['status', '--porcelain', '-u', '-z', '.']);
    const entries = statusOut.stdout.split('\0').filter(Boolean);
    const dirtyEntries = [];
    for (let i = 0; i < entries.length; i++) {
      const line = entries[i];
      const code = line.slice(0, 2);
      const rawPath = line.slice(3);
      if (code.startsWith('R') || code.startsWith('C')) i++; // skip original rename path
      const srcFile = path.resolve(sourceDir, rawPath);
      if (!inside(sourceDir, srcFile)) continue;
      const rel = relativeKey(sourceDir, srcFile);
      if (shouldSkipPath(rel)) continue;
      dirtyEntries.push({ code, rel, srcFile });
    }

    const baselineHashes = {};
    for (const item of dirtyEntries) {
      const dstFile = safeTarget(workDir, item.rel);
      const isDeleted = item.code.includes('D') || !fs.existsSync(item.srcFile);
      if (isDeleted) {
        baselineHashes[item.rel] = { exists: false, hash: null };
        await fs.promises.rm(dstFile, { force: true }).catch(() => {});
        continue;
      }
      const stat = await fs.promises.lstat(item.srcFile);
      if (!stat.isFile() || stat.isSymbolicLink()) continue;
      baselineHashes[item.rel] = { exists: true, hash: await hashFile(item.srcFile) };
      await fs.promises.mkdir(path.dirname(dstFile), { recursive: true });
      await fs.promises.copyFile(item.srcFile, dstFile);
    }
    return baselineHashes;
  }

  async function create(sourceRoot, id, { mode = 'branch', linkModules = true } = {}) {
    const info = await detectGit(sourceRoot);
    if (inside(base, info.sourceRoot) || inside(info.sourceRoot, base)) {
      throw new Error('The worktree directory must be outside the source workspace.');
    }
    await remove(id);

    const wtRoot = paths(id).root;
    const branchName = mode === 'branch' ? `orvix-swarm/${id}` : '';
    const gitArgs = branchName
      ? ['worktree', 'add', '-b', branchName, wtRoot, info.headSha]
      : ['worktree', 'add', '--detach', wtRoot, info.headSha];

    await runGit(info.repoRoot, gitArgs);
    const workDir = info.subpath ? path.resolve(wtRoot, info.subpath.split('/').join(path.sep)) : wtRoot;
    let baselineHashes = {};
    let linkedNodeModules = false;
    try {
      baselineHashes = await syncDirtyAndRecordBaseline(info.sourceRoot, workDir);
      // Commit baseline snapshot on the worker branch so `git diff` reflects ONLY edits made by this worker.
      const dirtyCount = Object.keys(baselineHashes).length;
      if (dirtyCount > 0) {
        await runGit(wtRoot, ['add', '-A']);
        await runGit(wtRoot, ['-c', 'user.name=Orvix', '-c', 'user.email=orvix@local', 'commit', '-m', 'Orvix worker baseline', '--no-verify', '--allow-empty']).catch(() => {});
      }
      const { stdout: baseTreeSha } = await runGit(wtRoot, ['rev-parse', 'HEAD']);
      if (linkModules) linkedNodeModules = await linkNodeModules(info.sourceRoot, workDir);

      // Snapshot baseline file hashes for files initially present in sourceRoot will be computed lazily if not already recorded.
      await writeManifest(id, {
        version: MANIFEST_VERSION,
        id,
        mode: branchName ? 'branch' : 'share',
        repoRoot: info.repoRoot,
        sourceRoot: info.sourceRoot,
        worktreeRoot: wtRoot,
        workDir,
        subpath: info.subpath,
        branchName,
        headSha: info.headSha,
        baseTreeSha: baseTreeSha.trim(),
        linkedNodeModules,
        dirtyBaseline: baselineHashes,
        createdAt: Date.now(),
      });
      return { root: workDir, worktreeRoot: wtRoot, sourceRoot: info.sourceRoot, branchName };
    } catch (error) {
      await remove(id).catch(() => {});
      throw error;
    }
  }

  async function diff(id) {
    const manifest = readManifest(id);
    if (!manifest) throw new Error('The isolated worktree manifest is unavailable.');
    if (!fs.existsSync(manifest.workDir)) throw new Error('The isolated worktree directory is missing.');

    const baseRef = manifest.baseTreeSha || manifest.headSha;
    const prefix = manifest.subpath ? [manifest.subpath] : ['.'];
    // Uncommitted edits + committed edits since baseline
    const statusOut = await runGit(manifest.worktreeRoot, ['status', '--porcelain', '-u', '-z', ...prefix]);
    const diffOut = await runGit(manifest.worktreeRoot, ['diff', '--name-status', '-z', baseRef, '--', ...prefix]);

    const byRel = new Map();
    const recordChange = (wtFile, kind) => {
      if (!inside(manifest.workDir, wtFile)) return;
      const rel = relativeKey(manifest.workDir, wtFile);
      if (!rel || shouldSkipPath(rel)) return;
      if (rel === 'node_modules' || rel.startsWith('node_modules/')) return;
      byRel.set(rel, kind);
    };

    const diffTokens = diffOut.stdout.split('\0').filter(Boolean);
    for (let i = 0; i < diffTokens.length; i += 2) {
      const code = diffTokens[i]?.[0];
      const repoRel = diffTokens[i + 1];
      if (!repoRel) continue;
      const wtFile = path.resolve(manifest.worktreeRoot, repoRel);
      const kind = code === 'A' ? 'created' : code === 'D' ? 'deleted' : 'modified';
      recordChange(wtFile, kind);
    }

    const statusEntries = statusOut.stdout.split('\0').filter(Boolean);
    for (let i = 0; i < statusEntries.length; i++) {
      const line = statusEntries[i];
      const code = line.slice(0, 2);
      const repoRel = line.slice(3);
      if (code.startsWith('R') || code.startsWith('C')) i++;
      if (!repoRel) continue;
      const wtFile = path.resolve(manifest.worktreeRoot, repoRel);
      const kind = code.includes('D') ? 'deleted' : (code.includes('?') || code.includes('A')) ? 'created' : 'modified';
      recordChange(wtFile, kind);
    }

    const changes = [];
    for (const [rel, kind] of byRel.entries()) {
      const wtFile = safeTarget(manifest.workDir, rel);
      let size = 0;
      if (kind !== 'deleted' && fs.existsSync(wtFile)) {
        try { size = fs.statSync(wtFile).size; } catch {}
      }
      changes.push({ path: rel, kind, size });
    }
    changes.sort((a, b) => a.path.localeCompare(b.path));
    return changes;
  }

  async function isSourceFileUnchanged(manifest, source, rel, target) {
    if (manifest.dirtyBaseline && rel in manifest.dirtyBaseline) {
      const baseline = manifest.dirtyBaseline[rel];
      const exists = fs.existsSync(target);
      if (!baseline.exists) return !exists;
      if (!exists) return false;
      return (await hashFile(target)) === baseline.hash;
    }
    const repoRel = manifest.subpath ? `${manifest.subpath}/${rel}` : rel;
    try {
      const { stdout: status } = await runGit(manifest.repoRoot, ['status', '--porcelain', '--', repoRel]);
      if (status.trim()) return false;
      const { stdout: currentHead } = await runGit(manifest.repoRoot, ['rev-parse', '--verify', 'HEAD']);
      if (currentHead.trim() !== manifest.headSha) {
        await runGit(manifest.repoRoot, ['diff', '--quiet', manifest.headSha, currentHead.trim(), '--', repoRel]);
      }
      return true;
    } catch {
      return false;
    }
  }

  async function wasFileTrackedAtStart(manifest, rel) {
    if (manifest.dirtyBaseline && rel in manifest.dirtyBaseline) {
      return manifest.dirtyBaseline[rel].exists === true;
    }
    const repoRel = manifest.subpath ? `${manifest.subpath}/${rel}` : rel;
    try {
      await runGit(manifest.repoRoot, ['cat-file', '-e', `${manifest.headSha}:${repoRel}`]);
      return true;
    } catch {
      return false;
    }
  }

  async function merge(id) {
    const manifest = readManifest(id);
    if (!manifest) throw new Error('The isolated worktree is no longer available.');
    const source = canonicalTarget(manifest.sourceRoot);
    const changes = await diff(id);
    const conflicts = [];
    const operations = [];

    for (const change of changes) {
      const target = safeTarget(source, change.path);
      if (shouldSkipPath(change.path)) {
        conflicts.push({ path: change.path, reason: 'Sensitive or ignored path is never merged automatically.' });
        continue;
      }
      const exists = fs.existsSync(target);
      const trackedAtStart = await wasFileTrackedAtStart(manifest, change.path);
      if (change.kind === 'created') {
        if (exists && !trackedAtStart) {
          conflicts.push({ path: change.path, reason: 'A file already exists at the destination.' });
        } else {
          operations.push({ change, target });
        }
        continue;
      }
      if (!exists) {
        if (change.kind === 'deleted') continue;
        if (trackedAtStart) {
          conflicts.push({ path: change.path, reason: 'The destination file was deleted after the worker started.' });
          continue;
        }
        operations.push({ change, target });
        continue;
      }
      if (trackedAtStart && !(await isSourceFileUnchanged(manifest, source, change.path, target))) {
        conflicts.push({ path: change.path, reason: 'The destination changed after the isolated worker started.' });
        continue;
      }
      operations.push({ change, target });
    }

    if (conflicts.length) return { status: 'conflict', changes, conflicts };
    const applied = [];
    try {
      for (const operation of operations) {
        if (operation.change.kind === 'deleted') {
          await fs.promises.rm(operation.target, { force: true });
          applied.push(operation.change.path);
          continue;
        }
        const from = safeTarget(manifest.workDir, operation.change.path);
        await fs.promises.mkdir(path.dirname(operation.target), { recursive: true });
        const temporary = `${operation.target}.orvix-merge-${process.pid}-${Date.now()}.tmp`;
        await fs.promises.copyFile(from, temporary, fs.constants.COPYFILE_EXCL);
        await fs.promises.rename(temporary, operation.target);
        applied.push(operation.change.path);
      }
    } catch (error) {
      return { status: 'failed', error: error instanceof Error ? error.message : String(error), changes, applied };
    }
    await remove(id);
    return { status: changes.length ? 'merged' : 'no_changes', changes, applied };
  }

  async function remove(id) {
    const manifest = readManifest(id);
    const wtRoot = manifest?.worktreeRoot || paths(id).root;
    const workDir = manifest?.workDir || wtRoot;
    await unlinkNodeModules(workDir);
    if (workDir !== wtRoot) await unlinkNodeModules(wtRoot);
    if (manifest?.repoRoot && fs.existsSync(manifest.repoRoot)) {
      await runGit(manifest.repoRoot, ['worktree', 'remove', '--force', wtRoot]).catch(() => {});
      await runGit(manifest.repoRoot, ['worktree', 'prune']).catch(() => {});
      if (manifest.branchName) {
        await runGit(manifest.repoRoot, ['branch', '-D', manifest.branchName]).catch(() => {});
      }
    }
    await fs.promises.rm(wtRoot, { recursive: true, force: true }).catch(() => {});
    await fs.promises.rm(paths(id).manifest, { force: true }).catch(() => {});
  }

  function exists(id) {
    const manifest = readManifest(id);
    return Boolean(manifest && fs.existsSync(manifest.workDir));
  }

  return { create, diff, merge, remove, exists, readManifest, detectGit };
}

module.exports = { createWorktreeIsolation };
