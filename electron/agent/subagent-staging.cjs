const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { canonicalTarget } = require('./workspace-manager.cjs');
const { ignoredDirectories, credentialDirectories, isSensitiveFile } = require('./file-policy.cjs');

const MAX_FILES = 5000;
const MAX_BYTES = 512 * 1024 * 1024;
const MANIFEST_VERSION = 1;

function hash(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

async function hashFile(file) {
  const digest = crypto.createHash('sha256');
  const stream = fs.createReadStream(file);
  for await (const chunk of stream) digest.update(chunk);
  return digest.digest('hex');
}

function relativeKey(root, file) {
  return path.relative(root, file).split(path.sep).join('/');
}

function inside(root, target) {
  const relative = path.relative(root, target);
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function safeTarget(root, relative) {
  if (!relative || relative.includes('\0')) throw new Error('Invalid staged file path.');
  const normalized = String(relative).split('/').join(path.sep);
  const target = path.resolve(root, normalized);
  if (!inside(root, target)) throw new Error('A staged file escaped its workspace.');
  return target;
}

function shouldSkip(name, fullPath) {
  const lower = String(name).toLowerCase();
  return ignoredDirectories.has(lower)
    || credentialDirectories.has(lower)
    || isSensitiveFile(fullPath)
    || lower.startsWith('.orvix-')
    || lower === '.orvix';
}

function createSubagentStaging({ base = path.join(os.homedir(), '.orvix', 'subagent-staging') } = {}) {
  fs.mkdirSync(base, { recursive: true });

  function paths(id) {
    if (typeof id !== 'string' || !/^sub-[a-f0-9-]{36}$/.test(id)) throw new Error('Invalid subagent staging ID.');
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
    const temporary = `${target}.tmp`;
    await fs.promises.writeFile(temporary, JSON.stringify(value, null, 2), { mode: 0o600 });
    await fs.promises.rename(temporary, target);
  }

  async function scan(directory) {
    const files = new Map();
    const queue = [directory];
    let count = 0;
    let bytes = 0;
    while (queue.length) {
      const current = queue.shift();
      const entries = await fs.promises.readdir(current, { withFileTypes: true });
      for (const entry of entries) {
        const full = path.join(current, entry.name);
        if (shouldSkip(entry.name, full)) continue;
        if (entry.isSymbolicLink()) continue;
        if (entry.isDirectory()) {
          queue.push(full);
          continue;
        }
        if (!entry.isFile()) continue;
        count++;
        if (count > MAX_FILES) throw new Error(`Staging copy exceeds ${MAX_FILES} files. Use shared mode or a smaller workspace.`);
        const stat = await fs.promises.stat(full);
        bytes += stat.size;
        if (bytes > MAX_BYTES) throw new Error(`Staging copy exceeds ${Math.round(MAX_BYTES / (1024 * 1024))} MB. Use shared mode or a smaller workspace.`);
        files.set(relativeKey(directory, full), { size: stat.size, hash: await hashFile(full) });
      }
    }
    return files;
  }

  async function copyTree(source, target) {
    const entries = await fs.promises.readdir(source, { withFileTypes: true });
    for (const entry of entries) {
      const from = path.join(source, entry.name);
      const to = path.join(target, entry.name);
      if (shouldSkip(entry.name, from) || entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        await fs.promises.mkdir(to, { recursive: true });
        await copyTree(from, to);
      } else if (entry.isFile()) {
        await fs.promises.copyFile(from, to, fs.constants.COPYFILE_EXCL);
      }
    }
  }

  async function create(sourceRoot, id) {
    const source = canonicalTarget(sourceRoot);
    if (!fs.existsSync(source) || !fs.statSync(source).isDirectory()) throw new Error('The parent workspace is not a directory.');
    if (inside(base, source) || inside(source, base)) throw new Error('The staging directory must be outside the source workspace.');
    const target = paths(id).root;
    await fs.promises.rm(target, { recursive: true, force: true });
    const temporary = `${target}.tmp-${process.pid}`;
    await fs.promises.rm(temporary, { recursive: true, force: true });
    await fs.promises.mkdir(temporary, { recursive: true });
    try {
      await copyTree(source, temporary);
      const files = await scan(temporary);
      await fs.promises.rename(temporary, target);
      await writeManifest(id, {
        version: MANIFEST_VERSION,
        id,
        sourceRoot: source,
        stagingRoot: target,
        files: Object.fromEntries(files),
        createdAt: Date.now(),
      });
      return { root: target, sourceRoot: source, files };
    } catch (error) {
      await fs.promises.rm(temporary, { recursive: true, force: true }).catch(() => {});
      await fs.promises.rm(target, { recursive: true, force: true }).catch(() => {});
      await fs.promises.rm(paths(id).manifest, { force: true }).catch(() => {});
      throw error;
    }
  }

  async function diff(id) {
    const manifest = readManifest(id);
    if (!manifest) throw new Error('The isolated staging copy is no longer available.');
    if (!fs.existsSync(manifest.stagingRoot)) throw new Error('The isolated staging copy is missing.');
    const current = await scan(manifest.stagingRoot);
    const changes = [];
    for (const [file, record] of current) {
      const baseline = manifest.files[file];
      if (!baseline) changes.push({ path: file, kind: 'created', size: record.size });
      else if (baseline.hash !== record.hash) changes.push({ path: file, kind: 'modified', size: record.size });
    }
    for (const [file, baseline] of Object.entries(manifest.files)) {
      if (!current.has(file)) changes.push({ path: file, kind: 'deleted', size: baseline.size });
    }
    changes.sort((a, b) => a.path.localeCompare(b.path));
    return changes;
  }

  async function merge(id) {
    const manifest = readManifest(id);
    if (!manifest) throw new Error('The isolated staging copy is no longer available.');
    const source = canonicalTarget(manifest.sourceRoot);
    const changes = await diff(id);
    const conflicts = [];
    const operations = [];
    for (const change of changes) {
      const target = safeTarget(source, change.path);
      if (isSensitiveFile(target) || target.split(path.sep).some(part => credentialDirectories.has(part.toLowerCase()))) {
        conflicts.push({ path: change.path, reason: 'Sensitive path is never merged automatically.' });
        continue;
      }
      const exists = fs.existsSync(target);
      if (change.kind === 'created') {
        if (exists) conflicts.push({ path: change.path, reason: 'A file already exists at the destination.' });
        else operations.push({ change, target });
        continue;
      }
      const baseline = manifest.files[change.path];
      if (!baseline) {
        conflicts.push({ path: change.path, reason: 'The baseline for this file is missing.' });
        continue;
      }
      if (!exists) {
        if (change.kind === 'deleted') continue;
        conflicts.push({ path: change.path, reason: 'The destination file is missing.' });
        continue;
      }
      const currentHash = await hashFile(target);
      if (currentHash !== baseline.hash) {
        conflicts.push({ path: change.path, reason: 'The destination changed after the isolated child started.' });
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
        const from = safeTarget(manifest.stagingRoot, operation.change.path);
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
    await fs.promises.rm(paths(id).root, { recursive: true, force: true }).catch(() => {});
    await fs.promises.rm(paths(id).manifest, { force: true }).catch(() => {});
  }

  function exists(id) {
    return fs.existsSync(paths(id).root) && Boolean(readManifest(id));
  }

  return { create, diff, merge, remove, exists, readManifest };
}

module.exports = { createSubagentStaging };
