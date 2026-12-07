const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { diffLines } = require('diff');
const { pipeline } = require('node:stream/promises');
const { isHiddenPath } = require('./file-policy.cjs');
const { canonicalTarget } = require('./workspace-manager.cjs');

const ignored = new Set([
  '.git', 'node_modules', 'dist', 'build', 'release', 'coverage', 'target',
  '.next', '.cache', 'auth_session', 'auth_info_baileys', 'scratch', '.tmp',
  'out', '.test', '.turbo', '.vite', '.eslintcache',
  'tsconfig.tsbuildinfo', 'tsconfig.app.tsbuildinfo', 'tsconfig.node.tsbuildinfo',
  '.venv', 'venv', 'env', '__pycache__', '.idea', '.vscode',
  '.gemini', '.antigravity', '.opencode', '.gradle', '.cargo',
  'vendor', '.nuxt', '.svelte-kit', 'bin', 'obj'
]);
const maxFile = 1024 * 1024;
const maxFiles = 6000;
const maxDirectories = 5000;
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const textFile = value => !value.includes(0);
const existsBefore = record => record.beforeExists ?? record.before !== null;
const existsAfter = record => record.afterExists ?? record.after !== null;
const contentOf = record => Buffer.isBuffer(record) ? record : record?.content ?? null;
const hashOf = record => Buffer.isBuffer(record) ? hash(record) : record?.hash ?? null;
const stamp = stat => `${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}:${stat.birthtimeNs}`;
function fileHash(file) {
  let fd;
  try { fd = fs.openSync(file, 'r'); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  try {
    const digest = crypto.createHash('sha256'), chunk = Buffer.allocUnsafe(64 * 1024);
    let size;
    while ((size = fs.readSync(fd, chunk, 0, chunk.length, null)) > 0) digest.update(chunk.subarray(0, size));
    return digest.digest('hex');
  } finally { fs.closeSync(fd); }
}

const sharedSnapshotBuffers = new Map();
const sharedBufferRegistry = typeof FinalizationRegistry === 'function'
  ? new FinalizationRegistry(checksum => {
      const ref = sharedSnapshotBuffers.get(checksum);
      if (ref && ref.deref() === undefined) sharedSnapshotBuffers.delete(checksum);
    })
  : null;

function shareSnapshotBuffer(checksum, content) {
  if (typeof WeakRef !== 'function' || content.length === 0) return content;
  const existing = sharedSnapshotBuffers.get(checksum)?.deref();
  if (existing && existing.length === content.length && existing.equals(content)) {
    return existing;
  }
  const ref = new WeakRef(content);
  sharedSnapshotBuffers.set(checksum, ref);
  sharedBufferRegistry?.register(content, checksum);
  return content;
}

async function readSnapshot(file, stat, contentDirectory) {
  if (stat.size <= BigInt(maxFile)) {
    const raw = await fs.promises.readFile(file);
    const checksum = hash(raw);
    const binary = !textFile(raw);
    const content = shareSnapshotBuffer(checksum, raw);
    return { content, hash: checksum, binary, signature: stamp(stat) };
  }
  // Keep large assets recoverable on disk rather than retaining their bytes in RAM/manifests.
  await fs.promises.mkdir(contentDirectory, { recursive: true });
  const temporary = path.join(contentDirectory, `${crypto.randomUUID()}.tmp`);
  const digest = crypto.createHash('sha256');
  let binary = false;
  try {
    await pipeline(fs.createReadStream(file), async function* (source) {
      for await (const chunk of source) { digest.update(chunk); binary ||= !textFile(chunk); yield chunk; }
    }, fs.createWriteStream(temporary));
    const checksum = digest.digest('hex');
    const target = path.join(contentDirectory, `${checksum}.bin`);
    if (fs.existsSync(target)) await fs.promises.unlink(temporary);
    else await fs.promises.rename(temporary, target);
    return { content: null, snapshot: checksum, hash: checksum, binary, signature: stamp(stat) };
  } finally { await fs.promises.unlink(temporary).catch(() => {}); }
}

function countTextLines(text) {
  if (!text) return 0;
  let count = 0;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) count++;
  }
  if (text.charCodeAt(text.length - 1) !== 10) count++;
  return count;
}

function trimCommonLineEdges(beforeStr, afterStr) {
  if (beforeStr === afterStr) {
    return {
      prefixEnd: beforeStr.length,
      beforeSuffixStart: beforeStr.length,
      afterSuffixStart: afterStr.length,
      before: '',
      after: '',
    };
  }

  const minLen = Math.min(beforeStr.length, afterStr.length);
  let i = 0;
  let prefixEnd = 0;
  while (i < minLen && beforeStr.charCodeAt(i) === afterStr.charCodeAt(i)) {
    if (beforeStr.charCodeAt(i) === 10) prefixEnd = i + 1;
    i++;
  }

  let aEnd = beforeStr.length;
  let bEnd = afterStr.length;
  let beforeSuffixStart = aEnd;
  let afterSuffixStart = bEnd;
  while (aEnd > prefixEnd && bEnd > prefixEnd && beforeStr.charCodeAt(aEnd - 1) === afterStr.charCodeAt(bEnd - 1)) {
    aEnd--;
    bEnd--;
    const aBoundary = aEnd === prefixEnd || beforeStr.charCodeAt(aEnd - 1) === 10;
    const bBoundary = bEnd === prefixEnd || afterStr.charCodeAt(bEnd - 1) === 10;
    if (aBoundary && bBoundary) {
      beforeSuffixStart = aEnd;
      afterSuffixStart = bEnd;
    }
  }

  return {
    prefixEnd,
    beforeSuffixStart,
    afterSuffixStart,
    before: beforeStr.slice(prefixEnd, beforeSuffixStart),
    after: afterStr.slice(prefixEnd, afterSuffixStart),
  };
}

function lineCounts(before, after) {
  if (before === after) return { added: 0, deleted: 0 };
  const beforeStr = typeof before === 'string' ? before : String(before ?? '');
  const afterStr = typeof after === 'string' ? after : String(after ?? '');
  if (!beforeStr) return { added: countTextLines(afterStr), deleted: 0 };
  if (!afterStr) return { added: 0, deleted: countTextLines(beforeStr) };

  const trimmed = trimCommonLineEdges(beforeStr, afterStr);
  if (!trimmed.before && !trimmed.after) return { added: 0, deleted: 0 };

  // Guard against massive V8 heap allocation spikes with Myers diff only when the changed span itself exceeds 120KB
  const isLarge = trimmed.before.length > 120000 || trimmed.after.length > 120000;
  if (isLarge) {
    const beforeLines = countTextLines(trimmed.before);
    const afterLines = countTextLines(trimmed.after);
    const delta = afterLines - beforeLines;
    return {
      added: delta > 0 ? delta : Math.max(1, Math.round(afterLines * 0.05)),
      deleted: delta < 0 ? Math.abs(delta) : (delta === 0 && beforeLines > 0 ? 1 : 0),
    };
  }

  const result = { added: 0, deleted: 0 };
  try {
    for (const part of diffLines(trimmed.before, trimmed.after)) {
      if (part.added) result.added += part.count ?? 0;
      if (part.removed) result.deleted += part.count ?? 0;
    }
  } catch {
    const beforeLines = countTextLines(trimmed.before);
    const afterLines = countTextLines(trimmed.after);
    return {
      added: Math.max(0, afterLines - beforeLines),
      deleted: Math.max(0, beforeLines - afterLines),
    };
  }
  return result;
}

const LINE_COUNT_CACHE_MAX = 512;
const lineCountCache = new Map();
function cachedLineCounts(beforeHash, afterHash, compute) {
  if (!beforeHash && !afterHash) return { added: 0, deleted: 0 };
  const key = `${beforeHash ?? 'null'}\0${afterHash ?? 'null'}`;
  const hit = lineCountCache.get(key);
  if (hit) return hit;
  const computed = compute();
  if (lineCountCache.size >= LINE_COUNT_CACHE_MAX) {
    const oldest = lineCountCache.keys().next().value;
    if (oldest !== undefined) lineCountCache.delete(oldest);
  }
  lineCountCache.set(key, computed);
  return computed;
}

async function snapshot(root, previous, contentDirectory) {
  const startedAt = Date.now();
  const files = new Map();
  const directories = new Set();
  const queue = [root];
  let visited = 0;
  let incomplete = false, contentReads = 0, reusedFiles = 0;
  const preserve = directory => {
    const within = file => file === directory || file.startsWith(directory + path.sep);
    for (const [file, record] of previous?.files ?? []) if (within(file) && !files.has(file)) files.set(file, record);
    for (const file of previous?.directories ?? []) if (within(file)) directories.add(file);
  };
  while (queue.length && files.size < maxFiles && visited++ < maxDirectories) {
    if (visited % 25 === 0) await new Promise(r => setImmediate(r));
    const directory = queue.shift();
    let entries;
    try { entries = await fs.promises.readdir(directory, { withFileTypes: true }); }
    catch (error) { if (error.code !== 'ENOENT') { incomplete = true; preserve(directory); } continue; }
    const pending = [];
    for (const entry of entries) {
      if (files.size >= maxFiles) break;
      if (ignored.has(entry.name) || entry.name.startsWith('.orvix-') || entry.name === '.scratch' || entry.name.endsWith('.tsbuildinfo') || isHiddenPath(path.join(directory, entry.name)) || (entry.name === 'data' && directory.toLowerCase().includes('whatsapp-server'))) continue;
      const name = path.join(directory, entry.name);
      if (entry.isDirectory()) { directories.add(name); queue.push(name); }
      else if (entry.isFile()) {
        pending.push(name);
      }
    }
    // Bound concurrent I/O on small PCs. Reuse bytes and hashes when file metadata is unchanged.
    // Windows updates file times on a coarse clock tick, so a same-size write can
    // land inside the same tick and leave the signature identical. Anything touched
    // around this scan is therefore read for real; older files still reuse.
    const settleMs = 2000;
    let index = 0;
    await Promise.all(Array.from({ length: Math.min(16, pending.length) }, async () => {
      while (index < pending.length && files.size < maxFiles) {
        const name = pending[index++], old = previous?.files.get(name);
        try {
          const stat = await fs.promises.stat(name, { bigint: true });
          const settled = Number(stat.mtimeMs) < startedAt - settleMs;
          if (old?.signature === stamp(stat) && settled) { files.set(name, old); reusedFiles++; continue; }
          const record = await readSnapshot(name, stat, contentDirectory); contentReads++;
          const after = await fs.promises.stat(name, { bigint: true });
          if (stamp(after) !== stamp(stat)) {
            incomplete = true; if (old) files.set(name, old); continue;
          }
          files.set(name, record);
        } catch (error) {
          if (error.code !== 'ENOENT') { incomplete = true; if (old) files.set(name, old); }
        }
      }
    }));
  }
  const truncated = queue.length > 0 || files.size >= maxFiles;
  // A bounded/failed scan is never evidence that an unvisited file was deleted.
  if (truncated) preserve(root);
  console.info('[Orvix perf]', JSON.stringify({ op: 'change-snapshot', root, ms: Date.now() - startedAt, files: files.size, contentReads, reusedFiles, truncated, incomplete }));
  return { files, directories, truncated, skippedLarge: false, incomplete, contentReads, reusedFiles };
}

function createChangeStore(app) {
  const base = path.join(app.getPath('userData'), 'agent-changes');
  fs.mkdirSync(base, { recursive: true });
  const live = new Map();
  const listingCache = new Map();
  const scans = new Map();
  const registrations = new Map();
  const MAX_LIVE_TASKS = 4;
  const MAX_LISTING_CACHE = 24;
  function hasActiveRegistration(taskId) {
    for (const key of registrations.keys()) {
      if (key.startsWith(`${taskId}\0`)) return true;
    }
    return false;
  }
  function touchLive(taskId) {
    const existing = live.get(taskId);
    if (!existing) return;
    live.delete(taskId);
    live.set(taskId, existing);
    if (live.size <= MAX_LIVE_TASKS) return;
    for (const [oldId, oldState] of live) {
      if (live.size <= MAX_LIVE_TASKS) break;
      if (oldId === taskId || scans.has(oldId) || hasActiveRegistration(oldId)) continue;
      if (oldState?.scoped?.size) continue;
      live.delete(oldId);
      listingCache.delete(oldId);
    }
  }
  function manifestPath(taskId) {
    if (typeof taskId !== 'string' || !/^[\w-]{1,100}$/.test(taskId)) throw new Error('Invalid task ID.');
    return path.join(base, `${taskId}.json`);
  }
  function load(taskId) {
    try { return JSON.parse(fs.readFileSync(manifestPath(taskId), 'utf8')); }
    catch { return { taskId, files: {}, directories: {} }; }
  }
  function contentDirectory(taskId) { return manifestPath(taskId).replace(/\.json$/, '.content'); }
  function snapshotFile(taskId, checksum) {
    if (!/^[a-f0-9]{64}$/.test(checksum)) throw new Error('Invalid change snapshot.');
    return path.join(contentDirectory(taskId), `${checksum}.bin`);
  }
  function save(taskId, data) {
    const target = manifestPath(taskId);
    const temporary = `${target}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify(data));
    fs.renameSync(temporary, target);
  }
  const encodeBaseline = record => record ? { ...record, content: record.content?.toString('base64') ?? null } : null;
  const decodeBaseline = record => record ? { ...record, content: record.content == null ? null : Buffer.from(record.content, 'base64') } : null;
  function stateFor(taskId) {
    let state = live.get(taskId);
    if (!state) {
      state = { roots: new Map(), scoped: new Map(Object.entries(load(taskId).scopedBaselines ?? {}).map(([file, record]) => [file, decodeBaseline(record)])) };
      live.set(taskId, state);
    }
    touchLive(taskId);
    return state;
  }
  async function scopedSnapshot(file, previous, taskId) {
    try {
      const stat = await fs.promises.stat(file, { bigint: true });
      if (!stat.isFile()) throw new Error('File-scoped tracking requires a regular file.');
      if (previous?.signature === stamp(stat)) return previous;
      const record = await readSnapshot(file, stat, contentDirectory(taskId));
      if (stamp(await fs.promises.stat(file, { bigint: true })) !== stamp(stat)) throw new Error('The file changed during its baseline capture. Retry this file after it settles.');
      return record;
    } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  }
  async function registerFilesNow(taskId, targets) {
    const state = stateFor(taskId), additions = {};
    for (const target of targets) {
      const file = canonicalTarget(path.resolve(target));
      if (isHiddenPath(file)) throw new Error('Protected or excluded files cannot be tracked as write targets.');
      if (state.scoped.has(file)) continue;
      if ([...state.roots].some(([root]) => file === root || file.startsWith(root + path.sep))) continue;
      const record = await scopedSnapshot(file, null, taskId);
      state.scoped.set(file, record); additions[file] = encodeBaseline(record);
    }
    const data = load(taskId); data.scopedBaselines ??= {};
    Object.assign(data.scopedBaselines, additions);
    if (!Object.keys(additions).length) return;
    save(taskId, data);
  }
  async function registerFiles(taskId, targets) {
    const key = `${taskId}\0files`;
    const job = (registrations.get(key) ?? Promise.resolve()).catch(() => {}).then(() => registerFilesNow(taskId, targets));
    registrations.set(key, job);
    try { await job; } finally { if (registrations.get(key) === job) registrations.delete(key); }
  }
  async function register(taskId, directory) {
    const root = await fs.promises.realpath(directory);
    if (!(await fs.promises.stat(root)).isDirectory()) throw new Error('Not a directory.');
    const state = stateFor(taskId);
    if (!state.roots.has(root)) {
      const key = `${taskId}\0${root}`;
      if (!registrations.has(key)) registrations.set(key, (async () => {
        const baseline = await snapshot(root, null, contentDirectory(taskId));
        if (baseline.truncated) throw new Error('The workspace directory contains too many files and cannot be tracked completely.');
        state.roots.set(root, baseline);
      })());
      try { await registrations.get(key); } finally { registrations.delete(key); }
    }
    return { root, skippedLarge: false };
  }
  function applyRecord(data, file, before, after) {
    if (hashOf(before) === hashOf(after)) return;
    const previous = data.files[file];
    const firstHash = previous ? previous.beforeHash : hashOf(before);
    const first = previous ? previous.before == null ? null : Buffer.from(previous.before, 'base64') : contentOf(before);
    const firstExists = previous ? existsBefore(previous) : Boolean(before);
    const current = contentOf(after);
    if (firstHash === hashOf(after)) delete data.files[file];
    else {
      const nextAfterHash = hashOf(after);
      const binary = Boolean(previous?.binary || before?.binary || after?.binary || (first && !textFile(first)) || (current && !textFile(current)));
      const diffAvailable = !binary && (!firstExists || first !== null) && (!after || current !== null);
      const counts = diffAvailable
        ? cachedLineCounts(firstHash, nextAfterHash, () => lineCounts(first?.toString('utf8') ?? '', current?.toString('utf8') ?? ''))
        : { added: 0, deleted: 0 };
      data.files[file] = { before: first ? first.toString('base64') : firstExists ? undefined : null,
        after: current ? current.toString('base64') : after ? undefined : null,
        beforeExists: firstExists, afterExists: Boolean(after),
        beforeSnapshot: previous ? previous.beforeSnapshot : before?.snapshot, afterSnapshot: after?.snapshot,
        beforeHash: firstHash, afterHash: nextAfterHash, diffAvailable,
        binary, ...counts, updatedAt: Date.now() };
    }
  }
  async function scanNow(taskId, retry = true) {
    const state = live.get(taskId) ?? (Object.keys(load(taskId).scopedBaselines ?? {}).length ? stateFor(taskId) : null);
    if (!state) return;
    const startingRevision = fingerprintRevision(taskId);
    const snapshots = [];
    let changed = false;
    let truncated = false;
    let incomplete = false, contentReads = 0, reusedFiles = 0;
    for (const [root, baseline] of state.roots) {
      const previous = { ...baseline, files: new Map(baseline.files), directories: new Set(baseline.directories) };
      const current = await snapshot(root, previous, contentDirectory(taskId));
      if (current.truncated) truncated = true;
      incomplete ||= current.incomplete;
      contentReads += current.contentReads; reusedFiles += current.reusedFiles;
      snapshots.push({ root, previous, current });
    }
    for (const [file, before] of state.scoped ?? []) {
      try {
        const after = await scopedSnapshot(file, before, taskId);
        snapshots.push({ file, before, after });
      } catch { incomplete = true; }
    }
    // A synchronous edit/restore can update the manifest while scanning awaits disk I/O.
    // Never overwrite that newer record with an older observation.
    if (live.get(taskId) !== state) return { truncated, skippedLarge: false, incomplete: true, contentReads, reusedFiles };
    if (startingRevision !== fingerprintRevision(taskId)) {
      return retry ? scanNow(taskId, false) : { truncated, skippedLarge: false, incomplete: true, contentReads, reusedFiles };
    }
    const data = load(taskId); data.directories ??= {};
    data.scopedBaselines ??= {}; let baselineChanged = false;
    for (const observation of snapshots) {
      if (observation.file) {
        const { file, before, after } = observation;
        if (hashOf(before) !== hashOf(after)) { applyRecord(data, file, before, after); changed = true; }
        const persisted = data.scopedBaselines[file];
        baselineChanged ||= (persisted?.hash ?? null) !== (after?.hash ?? null) || (persisted?.signature ?? null) !== (after?.signature ?? null);
        state.scoped.set(file, after); data.scopedBaselines[file] = encodeBaseline(after);
        continue;
      }
      const { root, previous, current } = observation;
      for (const file of new Set([...previous.files.keys(), ...current.files.keys()])) {
        const before = previous.files.get(file) ?? null;
        const after = current.files.get(file) ?? null;
        if (hashOf(before) === hashOf(after)) continue;
        applyRecord(data, file, before, after);
        changed = true;
      }
      for (const directory of new Set([...previous.directories, ...current.directories])) {
        const before = previous.directories.has(directory);
        const after = current.directories.has(directory);
        if (before === after) continue;
        const first = data.directories[directory]?.before ?? before;
        if (first === after) delete data.directories[directory];
        else data.directories[directory] = { before: first, after };
        changed = true;
      }
      state.roots.set(root, current);
    }
    if (changed || baselineChanged) save(taskId, data);
    return { truncated, skippedLarge: false, incomplete, contentReads, reusedFiles };
  }
  function scan(taskId) {
    if (scans.has(taskId)) return scans.get(taskId);
    const running = scanNow(taskId).finally(() => { if (scans.get(taskId) === running) scans.delete(taskId); });
    scans.set(taskId, running); return running;
  }
  // Refresh directory baselines to current disk state before a shell command runs
  // without recording pre-existing external edits into this task's change manifest.
  async function syncExternalBaseline(taskId) {
    if (scans.has(taskId)) await scans.get(taskId).catch(() => {});
    const state = live.get(taskId);
    if (!state || !state.roots.size) return;
    for (const [root, baseline] of state.roots) {
      const previous = { ...baseline, files: new Map(baseline.files), directories: new Set(baseline.directories) };
      const current = await snapshot(root, previous, contentDirectory(taskId));
      if (live.get(taskId) !== state) return;
      state.roots.set(root, current);
    }
  }
  async function scanPathsNow(taskId, targetPaths) {
    const state = live.get(taskId) ?? (Object.keys(load(taskId).scopedBaselines ?? {}).length ? stateFor(taskId) : null);
    if (!state) return { truncated: false, skippedLarge: false, incomplete: false, contentReads: 0, reusedFiles: 0 };
    const startingRevision = fingerprintRevision(taskId);
    const observations = [];
    let contentReads = 0, reusedFiles = 0, incomplete = false;
    const startedAt = Date.now();
    const settleMs = 2000;
    const seenTargets = new Set();
    for (const rawTarget of targetPaths) {
      if (!rawTarget || typeof rawTarget !== 'string') continue;
      let file;
      try { file = canonicalTarget(path.resolve(rawTarget)); }
      catch { return scanNow(taskId); }
      if (seenTargets.has(file)) continue;
      seenTargets.add(file);
      const scopedHit = state.scoped?.has(file);
      let matchedRoot = null, matchedBaseline = null;
      if (!scopedHit) {
        for (const [root, baseline] of state.roots) {
          if (file === root || file.startsWith(root + path.sep)) {
            matchedRoot = root;
            matchedBaseline = baseline;
            break;
          }
        }
        if (!matchedRoot) return scanNow(taskId);
        const relParts = path.relative(matchedRoot, file).split(path.sep);
        if (relParts.some(part => ignored.has(part) || part.startsWith('.orvix-') || part === '.scratch') || isHiddenPath(file)) {
          continue;
        }
      }
      const previous = scopedHit ? state.scoped.get(file) : (matchedBaseline.files.get(file) ?? null);
      let after = null;
      try {
        const stat = await fs.promises.stat(file, { bigint: true });
        if (stat.isDirectory()) return scanNow(taskId);
        if (stat.isFile()) {
          const settled = Number(stat.mtimeMs) < startedAt - settleMs;
          if (previous?.signature === stamp(stat) && settled) {
            after = previous;
            reusedFiles++;
          } else {
            const record = await readSnapshot(file, stat, contentDirectory(taskId));
            contentReads++;
            const afterStat = await fs.promises.stat(file, { bigint: true });
            if (stamp(afterStat) !== stamp(stat)) {
              incomplete = true;
              after = previous;
            } else {
              after = record;
            }
          }
        }
      } catch (error) {
        if (error.code === 'ENOENT') after = null;
        else { incomplete = true; after = previous; }
      }
      observations.push({ file, scoped: Boolean(scopedHit), root: matchedRoot, baseline: matchedBaseline, previous, after });
    }
    if (!observations.length) return { truncated: false, skippedLarge: false, incomplete, contentReads, reusedFiles };
    if (live.get(taskId) !== state) return { truncated: false, skippedLarge: false, incomplete: true, contentReads, reusedFiles };
    if (startingRevision !== fingerprintRevision(taskId)) return scanNow(taskId);

    const data = load(taskId);
    data.directories ??= {};
    data.scopedBaselines ??= {};
    let changed = false, baselineChanged = false;
    for (const obs of observations) {
      if (obs.scoped) {
        if (hashOf(obs.previous) !== hashOf(obs.after)) {
          applyRecord(data, obs.file, obs.previous, obs.after);
          changed = true;
        }
        const persisted = data.scopedBaselines[obs.file];
        baselineChanged ||= (persisted?.hash ?? null) !== (obs.after?.hash ?? null) || (persisted?.signature ?? null) !== (obs.after?.signature ?? null);
        state.scoped.set(obs.file, obs.after);
        data.scopedBaselines[obs.file] = encodeBaseline(obs.after);
        continue;
      }
      if (obs.after) {
        let dir = path.dirname(obs.file);
        while (dir && dir !== obs.root && dir.startsWith(obs.root + path.sep)) {
          if (!obs.baseline.directories.has(dir)) {
            obs.baseline.directories.add(dir);
            const first = data.directories[dir]?.before ?? false;
            if (first) delete data.directories[dir];
            else data.directories[dir] = { before: false, after: true };
            changed = true;
          }
          dir = path.dirname(dir);
        }
      }
      if (hashOf(obs.previous) !== hashOf(obs.after)) {
        applyRecord(data, obs.file, obs.previous, obs.after);
        changed = true;
      }
      if (obs.after) obs.baseline.files.set(obs.file, obs.after);
      else obs.baseline.files.delete(obs.file);
    }
    if (changed || baselineChanged) save(taskId, data);
    return { truncated: false, skippedLarge: false, incomplete, contentReads, reusedFiles };
  }
  async function scanPaths(taskId, targetPaths = []) {
    if (!Array.isArray(targetPaths) || !targetPaths.length) return scan(taskId);
    const run = scans.has(taskId)
      ? scans.get(taskId).catch(() => {}).then(() => scanPathsNow(taskId, targetPaths))
      : scanPathsNow(taskId, targetPaths);
    const wrapped = run.finally(() => { if (scans.get(taskId) === wrapped) scans.delete(taskId); });
    scans.set(taskId, wrapped);
    return wrapped;
  }
  function updateBaseline(taskId, file, content) {
    const state = live.get(taskId);
    if (state?.scoped?.has(file)) state.scoped.set(file, content ? Buffer.isBuffer(content)
      ? { content, hash: hash(content), binary: !textFile(content), signature: null } : content : null);
    for (const [root, baseline] of live.get(taskId)?.roots ?? []) {
      const relative = path.relative(root, file);
      if (relative.startsWith('..' + path.sep) || relative === '..' || path.isAbsolute(relative)) continue;
      if (content) baseline.files.set(file, Buffer.isBuffer(content)
        ? { content, hash: hash(content), binary: !textFile(content), signature: null } : content);
      else baseline.files.delete(file);
    }
  }
  function markFile(taskId, file, before, after) {
    const data = load(taskId);
    applyRecord(data, file, before, after);
    save(taskId, data);
    updateBaseline(taskId, file, after);
  }
  function markBatch(taskId, files, directories) {
    const data = load(taskId);
    data.directories ??= {};
    for (const item of files) applyRecord(data, item.file, item.before, item.after);
    for (const directory of directories) {
      const first = data.directories[directory]?.before ?? false;
      if (first) delete data.directories[directory];
      else data.directories[directory] = { before: false, after: true };
    }
    save(taskId, data);
    for (const item of files) updateBaseline(taskId, item.file, item.after);
    for (const baseline of live.get(taskId)?.roots.values() ?? []) {
      for (const directory of directories) baseline.directories.add(directory);
    }
  }
  function markDirectory(taskId, directory, before, after) {
    const data = load(taskId);
    data.directories ??= {};
    const first = data.directories[directory]?.before ?? before;
    if (first === after) delete data.directories[directory];
    else data.directories[directory] = { before: first, after };
    save(taskId, data);
  }
  function list(taskId) {
    const revision = fingerprintRevision(taskId);
    const cached = listingCache.get(taskId);
    if (cached?.revision === revision) return cached.rows.map(row => ({ ...row }));
    const data = load(taskId);
    const files = Object.entries(data.files).map(([file, value]) => {
      return { path: file, folder: path.dirname(file), kind: !existsBefore(value) ? 'created' : !existsAfter(value) ? 'deleted' : 'modified',
        binary: value.binary, diffAvailable: value.diffAvailable !== false && !value.binary, added: value.added ?? 0, deleted: value.deleted ?? 0 };
    });
    const directories = Object.entries(data.directories ?? {}).map(([directory, value]) => ({
      path: directory, folder: path.dirname(directory), kind: value.before ? 'deleted' : 'created', directory: true,
      binary: false, added: 0, deleted: 0,
    }));
    const rows = [...directories, ...files].sort((a, b) => a.path.localeCompare(b.path));
    if (listingCache.has(taskId)) listingCache.delete(taskId);
    listingCache.set(taskId, { revision, rows });
    while (listingCache.size > MAX_LISTING_CACHE) {
      const oldestKey = listingCache.keys().next().value;
      if (oldestKey === undefined) break;
      listingCache.delete(oldestKey);
    }
    return rows.map(row => ({ ...row }));
  }
  function capture(taskId) { return load(taskId); }
  function fingerprintRevision(taskId) {
    try { const stat = fs.statSync(manifestPath(taskId), { bigint: true }); return `${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}:${stat.birthtimeNs}`; }
    catch (error) { if (error.code === 'ENOENT') return 'absent'; throw error; }
  }
  function turnDelta(taskId, baseline) {
    const current = load(taskId);
    const entries = [];
    for (const file of new Set([...Object.keys(baseline.files ?? {}), ...Object.keys(current.files ?? {})])) {
      const prior = baseline.files?.[file];
      const latest = current.files?.[file];
      const before = prior ? prior.after : latest?.before ?? null;
      const after = latest ? latest.after : prior?.before ?? null;
      const beforeExists = prior ? existsAfter(prior) : latest ? existsBefore(latest) : false;
      const afterExists = latest ? existsAfter(latest) : prior ? existsBefore(prior) : false;
      const beforeHash = prior ? prior.afterHash : latest?.beforeHash ?? null;
      const afterHash = latest ? latest.afterHash : prior?.beforeHash ?? null;
      if (beforeHash === afterHash) continue;
      if (!prior && latest && typeof latest.added === 'number' && typeof latest.deleted === 'number') {
        const binary = Boolean(latest.binary);
        const diffAvailable = latest.diffAvailable !== false && !binary;
        entries.push({ path: file, folder: path.dirname(file), kind: !beforeExists ? 'created' : !afterExists ? 'deleted' : 'modified',
          binary, diffAvailable, added: latest.added, deleted: latest.deleted, before, after, beforeExists, afterExists, beforeHash, afterHash });
        continue;
      }
      const beforeBuffer = before == null ? null : Buffer.from(before, 'base64');
      const afterBuffer = after == null ? null : Buffer.from(after, 'base64');
      const binary = Boolean(prior?.binary || latest?.binary || (beforeBuffer && !textFile(beforeBuffer)) || (afterBuffer && !textFile(afterBuffer)));
      const diffAvailable = !binary && (!beforeExists || beforeBuffer !== null) && (!afterExists || afterBuffer !== null);
      const counts = diffAvailable
        ? cachedLineCounts(beforeHash, afterHash, () => lineCounts(beforeBuffer?.toString('utf8') ?? '', afterBuffer?.toString('utf8') ?? ''))
        : { added: 0, deleted: 0 };
      entries.push({ path: file, folder: path.dirname(file), kind: !beforeExists ? 'created' : !afterExists ? 'deleted' : 'modified',
        binary, diffAvailable, ...counts, before, after, beforeExists, afterExists, beforeHash, afterHash });
    }
    for (const directory of new Set([...Object.keys(baseline.directories ?? {}), ...Object.keys(current.directories ?? {})])) {
      const prior = baseline.directories?.[directory];
      const latest = current.directories?.[directory];
      const before = prior ? prior.after : latest?.before ?? false;
      const after = latest ? latest.after : prior?.before ?? false;
      if (before === after) continue;
      entries.push({ path: directory, folder: path.dirname(directory), kind: after ? 'created' : 'deleted',
        directory: true, binary: false, added: 0, deleted: 0, before: null, after: null });
    }
    return entries.sort((a, b) => a.path.localeCompare(b.path));
  }
  function diff(taskId, file) {
    const data = load(taskId);
    if (data.directories?.[file]) return { path: file, before: null, after: null, binary: false, directory: true };
    const value = data.files[file];
    if (!value) throw new Error('This file is not in the task changes.');
    if (value.diffAvailable === false) return { path: file, before: null, after: null, binary: value.binary, unavailable: !value.binary };
    return { path: file, before: value.before === null ? null : Buffer.from(value.before, 'base64').toString('utf8'),
      after: value.after === null ? null : Buffer.from(value.after, 'base64').toString('utf8'), binary: value.binary };
  }
  // Live activity events only need metadata; the renderer fetches file bodies
  // lazily through changes.diff(). Shipping base64 before/after here pushed
  // whole files down the IPC channel on every change event.
  function summarize(entries) {
    if (!Array.isArray(entries)) return [];
    return entries.map(entry => ({
      path: entry.path,
      folder: entry.folder,
      kind: entry.kind,
      ...(entry.directory ? { directory: true } : {}),
      binary: Boolean(entry.binary),
      diffAvailable: entry.diffAvailable !== false,
      added: entry.added ?? 0,
      deleted: entry.deleted ?? 0,
      beforeExists: entry.beforeExists !== false,
      afterExists: entry.afterExists !== false,
      beforeHash: entry.beforeHash ?? null,
      afterHash: entry.afterHash ?? null,
    }));
  }
  function restore(taskId, file) {
    const data = load(taskId);
    if (data.directories?.[file]) {
      const value = data.directories[file];
      if (value.before) fs.mkdirSync(file, { recursive: true });
      else fs.rmdirSync(file);
      delete data.directories[file];
      save(taskId, data);
      return list(taskId);
    }
    const value = data.files[file];
    if (!value) throw new Error('This file is not in the task changes.');
    if (fileHash(file) !== value.afterHash) throw new Error('This file changed after the agent edit. Review it before restoring.');
    if (!existsBefore(value)) fs.unlinkSync(file);
    else {
      const source = value.beforeSnapshot ? snapshotFile(taskId, value.beforeSnapshot) : null;
      if (source && fileHash(source) !== value.beforeHash) throw new Error('The saved file snapshot is unavailable or damaged.');
      fs.mkdirSync(path.dirname(file), { recursive: true });
      if (source) fs.copyFileSync(source, file);
      else fs.writeFileSync(file, Buffer.from(value.before, 'base64'));
    }
    updateBaseline(taskId, file, !existsBefore(value) ? null : value.beforeSnapshot
      ? { content: null, snapshot: value.beforeSnapshot, hash: value.beforeHash, binary: value.binary, signature: null }
      : Buffer.from(value.before, 'base64'));
    delete data.files[file];
    save(taskId, data);
    return list(taskId);
  }
  function restoreAll(taskId) {
    const data = load(taskId);
    const files = Object.keys(data.files);
    for (const file of files) {
      const value = data.files[file];
      if (fileHash(file) !== value.afterHash) throw new Error(`${file} changed after the agent edit. No files were restored.`);
      if (value.beforeSnapshot && fileHash(snapshotFile(taskId, value.beforeSnapshot)) !== value.beforeHash) throw new Error('The saved file snapshot is unavailable or damaged. No files were restored.');
    }
    for (const file of files.reverse()) restore(taskId, file);
    for (const directory of Object.keys(data.directories ?? {}).sort((a, b) => b.length - a.length)) restore(taskId, directory);
    return list(taskId);
  }
  function resilientWrite(file, content) {
    const dir = path.dirname(file);
    fs.mkdirSync(dir, { recursive: true });
    const temp = `${file}.orvix-cp-${process.pid}-${Date.now()}.tmp`;
    try {
      fs.writeFileSync(temp, content);
      for (let attempt = 0; attempt < 5; attempt++) {
        try {
          fs.renameSync(temp, file);
          return;
        } catch (err) {
          if (!['EPERM', 'EBUSY', 'EACCES'].includes(err?.code) || attempt >= 4) break;
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15 * (attempt + 1));
        }
      }
    } finally {
      if (fs.existsSync(temp)) try { fs.unlinkSync(temp); } catch {}
    }
    fs.writeFileSync(file, content);
  }

  function readSnapshotBuffer(taskId, checksum, inlineBase64) {
    if (inlineBase64) return Buffer.from(inlineBase64, 'base64');
    if (checksum) {
      const sFile = snapshotFile(taskId, checksum);
      if (fs.existsSync(sFile)) return fs.readFileSync(sFile);
    }
    return null;
  }

  async function captureFileSnapshot(file, cDir) {
    try {
      const stat = await fs.promises.stat(file, { bigint: true });
      if (!stat.isFile()) return { exists: false };
      const content = await fs.promises.readFile(file);
      const checksum = hash(content);
      const target = path.join(cDir, `${checksum}.bin`);
      if (!fs.existsSync(target)) {
        await fs.promises.writeFile(target, content);
      }
      const isTxt = textFile(content);
      return {
        exists: true,
        hash: checksum,
        snapshot: checksum,
        content: content.length <= 64 * 1024 ? content.toString('base64') : null,
        binary: !isTxt
      };
    } catch (err) {
      if (err.code === 'ENOENT') return { exists: false };
      throw err;
    }
  }

  async function createCheckpoint(taskId, label = 'Checkpoint') {
    const data = load(taskId);
    const cDir = contentDirectory(taskId);
    fs.mkdirSync(cDir, { recursive: true });

    const checkpointFiles = {};
    const trackedFiles = Object.keys(data.files || {});

    for (const file of trackedFiles) {
      checkpointFiles[file] = await captureFileSnapshot(file, cDir);
    }

    const checkpointId = `cp-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
    const record = {
      id: checkpointId,
      label,
      timestamp: Date.now(),
      files: checkpointFiles,
      directories: { ...(data.directories || {}) }
    };

    data.checkpoints = data.checkpoints || [];
    data.checkpoints.push(record);
    if (data.checkpoints.length > 20) {
      data.checkpoints = data.checkpoints.slice(-20);
    }
    save(taskId, data);
    return record;
  }

  function splitDiffPreviewLines(value) {
    const raw = String(value ?? '').replace(/\r\n/g, '\n').split('\n');
    if (raw.length && raw[raw.length - 1] === '') raw.pop();
    return raw;
  }

  function buildRollbackPreviewDiff(file, action, { targetBuffer = null, targetBinary = false } = {}) {
    let current = null;
    try {
      const stat = fs.statSync(file);
      if (stat.isFile()) {
        if (stat.size > maxFile) {
          current = { tooLarge: true, binary: false, buffer: null };
        } else {
          const buffer = fs.readFileSync(file);
          current = { tooLarge: false, binary: !textFile(buffer), buffer };
        }
      }
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }

    const currentBuf = current?.buffer ?? null;
    if (current?.binary || targetBinary || (currentBuf && !textFile(currentBuf)) || (targetBuffer && !textFile(targetBuffer))) {
      return { added: 0, deleted: 0, binary: true, previewLines: [] };
    }
    if (action === 'reverted' && !targetBuffer) {
      return {
        added: 0,
        deleted: 0,
        binary: false,
        previewLines: [{ type: 'truncated', text: 'Target snapshot unavailable.' }],
      };
    }
    if (current?.tooLarge || (targetBuffer && targetBuffer.length > maxFile)) {
      return {
        added: 0,
        deleted: 0,
        binary: false,
        previewLines: [{ type: 'truncated', text: 'Diff preview omitted for large file (>1 MB).' }],
      };
    }

    const currentText = currentBuf ? currentBuf.toString('utf8') : '';
    const targetText = action === 'deleted' ? '' : (targetBuffer ? targetBuffer.toString('utf8') : '');
    const trimmed = trimCommonLineEdges(currentText, targetText);
    if (trimmed.before.length > 120000 || trimmed.after.length > 120000) {
      const counts = lineCounts(currentText, targetText);
      return {
        added: counts.added,
        deleted: counts.deleted,
        binary: false,
        previewLines: [{ type: 'truncated', text: 'Diff preview omitted for large changed region (>120 KB).' }],
      };
    }

    const parts = trimmed.before || trimmed.after ? diffLines(trimmed.before, trimmed.after) : [];
    const previewLines = [];
    const maxPreviewLines = 48;
    let added = 0;
    let deleted = 0;
    let truncated = false;

    const pushPreviewLine = entry => {
      if (previewLines.length < maxPreviewLines) {
        previewLines.push(entry);
      } else {
        truncated = true;
      }
    };

    if (trimmed.prefixEnd > 0 && parts.length > 0) {
      const prefixWindow = currentText.slice(Math.max(0, trimmed.prefixEnd - 2048), trimmed.prefixEnd);
      const prefixLines = splitDiffPreviewLines(prefixWindow);
      if (trimmed.prefixEnd > 2048 || prefixLines.length > 2) {
        pushPreviewLine({ type: 'truncated', text: '…' });
      }
      for (const text of prefixLines.slice(-2)) {
        pushPreviewLine({ type: 'context', text });
      }
    }

    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      const lines = splitDiffPreviewLines(part.value);
      if (part.added) {
        added += part.count ?? lines.length;
        for (const text of lines) pushPreviewLine({ type: 'addition', text });
      } else if (part.removed) {
        deleted += part.count ?? lines.length;
        for (const text of lines) pushPreviewLine({ type: 'deletion', text });
      } else if (lines.length > 0) {
        const hasChangeBefore = i > 0;
        const hasChangeAfter = i < parts.length - 1;
        if (hasChangeBefore && hasChangeAfter) {
          if (lines.length <= 4) {
            for (const text of lines) pushPreviewLine({ type: 'context', text });
          } else {
            for (const text of lines.slice(0, 2)) pushPreviewLine({ type: 'context', text });
            pushPreviewLine({ type: 'truncated', text: '…' });
            for (const text of lines.slice(-2)) pushPreviewLine({ type: 'context', text });
          }
        } else if (hasChangeBefore) {
          for (const text of lines.slice(0, 2)) pushPreviewLine({ type: 'context', text });
          if (lines.length > 2) pushPreviewLine({ type: 'truncated', text: '…' });
        } else if (hasChangeAfter) {
          if (lines.length > 2) pushPreviewLine({ type: 'truncated', text: '…' });
          for (const text of lines.slice(-2)) pushPreviewLine({ type: 'context', text });
        }
      }
    }

    if (trimmed.afterSuffixStart < targetText.length && parts.length > 0) {
      const suffixWindow = targetText.slice(trimmed.afterSuffixStart, trimmed.afterSuffixStart + 2048);
      const suffixLines = splitDiffPreviewLines(suffixWindow);
      for (const text of suffixLines.slice(0, 2)) {
        pushPreviewLine({ type: 'context', text });
      }
      if (trimmed.afterSuffixStart + 2048 < targetText.length || suffixLines.length > 2) {
        pushPreviewLine({ type: 'truncated', text: '…' });
      }
    }

    if (truncated && previewLines.length > 0) {
      previewLines[previewLines.length - 1] = { type: 'truncated', text: 'Preview truncated…' };
    }

    return { added, deleted, binary: false, previewLines };
  }

  function computeRollbackActions(taskId, checkpoint) {
    const data = load(taskId);
    const actions = [];
    const cpFiles = checkpoint.files || {};

    for (const [file, snapshot] of Object.entries(cpFiles)) {
      const existsOnDisk = fs.existsSync(file);
      if (snapshot.exists) {
        const currentHash = existsOnDisk ? fileHash(file) : null;
        if (currentHash !== snapshot.hash) {
          const targetBuffer = readSnapshotBuffer(taskId, snapshot.snapshot, snapshot.content);
          actions.push({
            file,
            action: 'reverted',
            ...buildRollbackPreviewDiff(file, 'reverted', {
              targetBuffer,
              targetBinary: Boolean(snapshot.binary),
            }),
          });
        }
      } else if (existsOnDisk) {
        actions.push({
          file,
          action: 'deleted',
          ...buildRollbackPreviewDiff(file, 'deleted'),
        });
      }
    }

    for (const file of Object.keys(data.files || {})) {
      if (!(file in cpFiles)) {
        const record = data.files[file];
        if (record && existsBefore(record)) {
          const targetBuffer = readSnapshotBuffer(taskId, record.beforeSnapshot, record.before);
          actions.push({
            file,
            action: 'reverted',
            ...buildRollbackPreviewDiff(file, 'reverted', {
              targetBuffer,
              targetBinary: Boolean(record.binary),
            }),
          });
        } else if (fs.existsSync(file)) {
          actions.push({
            file,
            action: 'deleted',
            ...buildRollbackPreviewDiff(file, 'deleted'),
          });
        }
      }
    }
    return actions;
  }

  function previewCheckpointRollback(taskId, checkpointId) {
    const data = load(taskId);
    const checkpoints = data.checkpoints || [];
    const checkpoint = checkpointId
      ? checkpoints.find(c => c.id === checkpointId)
      : checkpoints[checkpoints.length - 1];
    if (!checkpoint) {
      throw new Error(`Checkpoint '${checkpointId || 'latest'}' not found.`);
    }
    return {
      checkpointId: checkpoint.id,
      label: checkpoint.label,
      timestamp: checkpoint.timestamp,
      actions: computeRollbackActions(taskId, checkpoint),
    };
  }

  function removeCheckpoint(taskId, checkpointId) {
    if (!checkpointId) return false;
    const data = load(taskId);
    const prevLen = (data.checkpoints || []).length;
    if (!prevLen) return false;
    data.checkpoints = (data.checkpoints || []).filter(cp => cp.id !== checkpointId);
    if (data.checkpoints.length === prevLen) return false;
    save(taskId, data);
    return true;
  }

  async function rollbackToCheckpoint(taskId, checkpointId) {
    const data = load(taskId);
    const checkpoints = data.checkpoints || [];
    const checkpoint = checkpointId
      ? checkpoints.find(c => c.id === checkpointId)
      : checkpoints[checkpoints.length - 1];

    if (!checkpoint) {
      throw new Error(`Checkpoint '${checkpointId || 'latest'}' not found.`);
    }

    const reverted = [];
    const cpFiles = checkpoint.files || {};

    // 1. Restore all files recorded in the checkpoint
    for (const [file, snapshot] of Object.entries(cpFiles)) {
      const existsOnDisk = fs.existsSync(file);
      if (snapshot.exists) {
        const currentHash = existsOnDisk ? fileHash(file) : null;
        if (currentHash !== snapshot.hash) {
          const buf = readSnapshotBuffer(taskId, snapshot.snapshot, snapshot.content);
          if (buf) {
            resilientWrite(file, buf);
            updateBaseline(taskId, file, buf);
            reverted.push({ file, action: 'reverted' });
          }
        }
        if (data.files[file]) {
          if (data.files[file].beforeHash === snapshot.hash && existsBefore(data.files[file])) {
            delete data.files[file];
          } else {
            data.files[file].after = snapshot.content;
            data.files[file].afterHash = snapshot.hash;
            data.files[file].afterSnapshot = snapshot.snapshot;
            data.files[file].afterExists = true;
          }
        }
      } else {
        if (existsOnDisk) {
          try { fs.unlinkSync(file); } catch {}
          updateBaseline(taskId, file, null);
          reverted.push({ file, action: 'deleted' });
        }
        if (data.files[file]) {
          if (!existsBefore(data.files[file])) {
            delete data.files[file];
          } else {
            data.files[file].after = null;
            data.files[file].afterHash = null;
            data.files[file].afterExists = false;
          }
        }
      }
    }

    // 2. For tracked files modified or created after this checkpoint, revert existing files or delete newly created ones
    for (const file of Object.keys(data.files || {})) {
      if (!(file in cpFiles)) {
        const record = data.files[file];
        if (record && existsBefore(record)) {
          const buf = readSnapshotBuffer(taskId, record.beforeSnapshot, record.before);
          if (buf) {
            resilientWrite(file, buf);
            updateBaseline(taskId, file, buf);
            reverted.push({ file, action: 'reverted' });
          }
        } else if (fs.existsSync(file)) {
          try { fs.unlinkSync(file); } catch {}
          updateBaseline(taskId, file, null);
          reverted.push({ file, action: 'deleted' });
        } else {
          updateBaseline(taskId, file, null);
        }
        delete data.files[file];
      }
    }

    save(taskId, data);
    listingCache.delete(taskId);
    await scanNow(taskId);

    return {
      success: true,
      checkpointId: checkpoint.id,
      label: checkpoint.label,
      revertedCount: reverted.length,
      reverted
    };
  }

  function listCheckpoints(taskId) {
    const data = load(taskId);
    return (data.checkpoints || []).map(cp => ({
      id: cp.id,
      label: cp.label,
      timestamp: cp.timestamp,
      fileCount: Object.keys(cp.files || {}).length
    }));
  }

  function forget(taskId) { live.delete(taskId); listingCache.delete(taskId); try { fs.unlinkSync(manifestPath(taskId)); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    fs.rmSync(contentDirectory(taskId), { recursive: true, force: true }); }
  function stop(taskId) {
    live.delete(taskId);
    // Retain only recovery snapshots referenced by saved changes after the task ends.
    if (scans.has(taskId) || [...registrations.keys()].some(key => key.startsWith(taskId + '\0'))) return;
    const saved = load(taskId);
    const checkpointSnapshots = (saved.checkpoints || []).flatMap(cp => Object.values(cp.files || {}).map(f => f?.snapshot)).filter(Boolean);
    const keep = new Set([...Object.values(saved.files).flatMap(record => [record.beforeSnapshot, record.afterSnapshot]),
      ...Object.values(saved.scopedBaselines ?? {}).map(record => record?.snapshot),
      ...checkpointSnapshots].filter(Boolean));
    try {
      const directory = contentDirectory(taskId);
      for (const name of fs.readdirSync(directory)) {
        if (/^[a-f0-9]{64}\.bin$/.test(name) && !keep.has(name.slice(0, -4))) fs.unlinkSync(path.join(directory, name));
      }
    } catch { /* Cleanup must not hide the task result; recovery snapshots remain intact. */ }
  }
  return { register, registerFiles, scan, scanPaths, syncExternalBaseline, markFile, markBatch, markDirectory, list, capture, fingerprintRevision, turnDelta, summarize, diff, restore, restoreAll, createCheckpoint, rollbackToCheckpoint, previewCheckpointRollback, removeCheckpoint, listCheckpoints, forget, stop };
}

module.exports = { createChangeStore, lineCounts, trimCommonLineEdges };
