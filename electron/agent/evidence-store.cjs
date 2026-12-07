const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const readline = require('node:readline');
const { validId, safeValue, atomicWrite, coalescedWrite, flushCoalesced, readJson, removeOwned } = require('./durable-store.cjs');
const { redactApiKeys } = require('./api-key-check.cjs');

function createEvidenceStore(app) {
  // A second store can be created immediately after a record (restart or
  // resume). Drain deferred entry metadata before reading through a new store.
  flushCoalesced();
  const base = path.join(app.getPath('userData'), 'agent-evidence');
  const metadataCache = new Map();
  const metaKey = (taskId, requestId, id) => `${validId(taskId)}:${validId(requestId)}:${validId(id)}`;
  function directory(taskId, requestId) { return path.join(base, validId(taskId), validId(requestId)); }
  function record(taskId, requestId, metadata, output) {
    const startedAt = Date.now();
    const dir = directory(taskId, requestId);
    const text = redactApiKeys(String(output ?? ''));
    const hash = crypto.createHash('sha256').update(text).digest('hex');
    const blobDir = path.join(base, validId(taskId), 'blobs');
    const blob = path.join(blobDir, `${hash}.txt`);
    if (!fs.existsSync(blob)) atomicWrite(blob, text);
    const entry = safeValue({ ...metadata, id: crypto.randomUUID(), taskId, requestId, outputHash: hash,
      outputBytes: Buffer.byteLength(text), outputChars: text.length, recordedAt: Date.now() });
    if (metadataCache.size >= 200) {
      const oldest = metadataCache.keys().next().value;
      if (oldest) metadataCache.delete(oldest);
    }
    metadataCache.set(metaKey(taskId, requestId, entry.id), structuredClone(entry));
    // Entry reads are cache-served; the JSON rewrite coalesces. Blob and
    // events.jsonl stay synchronous (same-turn reads need them on disk).
    coalescedWrite(path.join(dir, `${entry.id}.json`), entry);
    // The deferred entry write no longer creates the directory: ensure it.
    fs.mkdirSync(dir, { recursive: true });
    // The journal is append-only. A damaged trailing line does not invalidate earlier records.
    fs.appendFileSync(path.join(dir, 'events.jsonl'), `${JSON.stringify(entry)}\n`, { mode: 0o600 });
    const elapsed = Date.now() - startedAt;
    if (elapsed >= 500) console.info('[Orvix perf]', JSON.stringify({ op: 'evidence-record', ms: elapsed, bytes: entry.outputBytes }));
    return entry;
  }
  function findRequest(taskId, id) {
    const safeTask = validId(taskId);
    const safeId = validId(id);
    const prefix = `${safeTask}:`;
    for (const [key, cached] of metadataCache.entries()) {
      if (key.startsWith(prefix) && cached?.id === safeId && cached.requestId) return cached.requestId;
    }
    const taskDir = path.join(base, safeTask);
    if (!fs.existsSync(taskDir)) return null;
    for (const entry of fs.readdirSync(taskDir, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name === 'blobs') continue;
      const candidate = path.join(taskDir, entry.name, `${safeId}.json`);
      if (!fs.existsSync(candidate)) continue;
      const parsed = readJson(candidate);
      if (parsed && parsed.taskId === safeTask && parsed.id === safeId && parsed.requestId === entry.name && /^[a-f0-9]{64}$/.test(parsed.outputHash)) {
        return entry.name;
      }
    }
    return null;
  }
  function metadata(taskId, requestId, id) {
    const safeTaskId = validId(taskId);
    const safeRequestId = validId(requestId);
    const safeEvidenceId = validId(id);
    const key = metaKey(safeTaskId, safeRequestId, safeEvidenceId);
    if (metadataCache.has(key)) return structuredClone(metadataCache.get(key));
    let entry = readJson(path.join(directory(safeTaskId, safeRequestId), `${safeEvidenceId}.json`));
    if (!entry) {
      flushCoalesced();
      entry = readJson(path.join(directory(safeTaskId, safeRequestId), `${safeEvidenceId}.json`));
    }
    if (!entry || entry.taskId !== safeTaskId || entry.requestId !== safeRequestId || !/^[a-f0-9]{64}$/.test(entry.outputHash)) {
      throw new Error('Evidence is unavailable for this turn.');
    }
    metadataCache.set(key, structuredClone(entry));
    return entry;
  }
  function read(taskId, requestId, id, offset = 0, length = 16000) {
    const entry = metadata(taskId, requestId, id);
    const start = Number(offset);
    if (!Number.isSafeInteger(start) || start < 0) throw new Error('Use a nonnegative evidence offset.');
    const count = Math.max(1, Math.min(24000, Number(length) || 16000));
    const text = fs.readFileSync(path.join(base, taskId, 'blobs', `${entry.outputHash}.txt`), 'utf8');
    if (crypto.createHash('sha256').update(text).digest('hex') !== entry.outputHash) throw new Error('Evidence checksum mismatch.');
    return { ...entry, output: text.slice(start, start + count), offset: start,
      nextOffset: start + count < text.length ? start + count : null };
  }
  function matches(taskId, requestId, id, fragment) {
    const entry = metadata(taskId, requestId, id);
    const text = fs.readFileSync(path.join(base, taskId, 'blobs', `${entry.outputHash}.txt`), 'utf8');
    if (crypto.createHash('sha256').update(text).digest('hex') !== entry.outputHash) throw new Error('Evidence checksum mismatch.');
    return typeof fragment === 'string' && fragment.trim().length > 0 && text.includes(fragment);
  }
  async function list(taskId, requestId, offset = 0, limit = 40) {
    const target = path.join(directory(taskId, requestId), 'events.jsonl');
    const start = Math.max(0, Math.floor(Number(offset) || 0));
    const count = Math.max(1, Math.min(100, Number(limit) || 40));
    if (!fs.existsSync(target)) return { records: [], nextOffset: null, total: 0 };
    const stream = fs.createReadStream(target, { encoding: 'utf8' });
    const lines = readline.createInterface({ input: stream, crlfDelay: Infinity });
    const records = []; let total = 0;
    try {
      for await (const line of lines) {
        let entry; try { entry = JSON.parse(line); } catch { continue; }
        if (entry.taskId !== taskId || entry.requestId !== requestId) continue;
        if (total >= start && records.length < count) records.push(entry);
        total++;
      }
    } finally { lines.close(); stream.destroy(); }
    return { records, total, nextOffset: start + records.length < total ? start + records.length : null };
  }
  function commandCapture(taskId, requestId, args) {
    const chunks = [];
    let pending = '', finished = false;
    function append(value) {
      if (finished) return;
      pending += String(value);
      // Retain the unfinished line: credential tokens split across chunks must be redacted together.
      const end = pending.lastIndexOf('\n');
      if (end >= 0) {
        chunks.push(redactApiKeys(pending.slice(0, end + 1)));
        pending = pending.slice(end + 1);
      }
    }
    function finish(result) {
      if (finished) return null;
      finished = true;
      if (pending) chunks.push(redactApiKeys(pending));
      return record(taskId, requestId, { kind: 'command', name: 'shell', args, ...result }, chunks.join(''));
    }
    return { append, finish };
  }
  function forget(taskId) {
    const prefix = `${validId(taskId)}:`;
    for (const key of metadataCache.keys()) {
      if (key.startsWith(prefix)) metadataCache.delete(key);
    }
    removeOwned(base, path.join(base, validId(taskId)));
  }
  return { record, metadata, findRequest, read, matches, list, commandCapture, forget };
}
module.exports = { createEvidenceStore };
