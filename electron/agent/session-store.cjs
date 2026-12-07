const fs = require('node:fs');
const path = require('node:path');
const { redactApiKeys } = require('./api-key-check.cjs');
const { writeRawAtomic } = require('./durable-store.cjs');

const idPattern = /^[\w-]{1,100}$/;
const MAX_SESSION_BYTES = 8_000_000;
const MAX_ITEM_CHARS = 240_000;

const COALESCE_MS = 4500;

function createSessionStore(app) {
  const base = path.join(app.getPath('userData'), 'agent-sessions');
  fs.mkdirSync(base, { recursive: true });
  const pendingWrites = new Map();
  function file(taskId) {
    if (typeof taskId !== 'string' || !idPattern.test(taskId)) throw new Error('Invalid task ID.');
    return path.join(base, `${taskId}.json`);
  }
  function performWrite(taskId, value) {
    const history = Array.isArray(value?.history) ? value.history : [];
    const safe = {
      version: 1,
      taskId,
      updatedAt: Date.now(),
      modelId: typeof value?.modelId === 'string' ? value.modelId : undefined,
      accessMode: typeof value?.accessMode === 'string' ? value.accessMode : undefined,
      thinkingVariant: typeof value?.thinkingVariant === 'string' ? value.thinkingVariant : null,
      specialty: typeof value?.specialty === 'string' ? value.specialty : null,
      designProfile: typeof value?.designProfile === 'string' ? value.designProfile : undefined,
      lastRequestId: typeof value?.lastRequestId === 'string' ? value.lastRequestId : undefined,
      context: value?.context && typeof value.context === 'object' ? value.context : null,
      history: history.map(item => {
        if (!item || typeof item !== 'object') return item;
        const copy = { ...item };
        if (typeof copy.content === 'string' && copy.content.length > MAX_ITEM_CHARS) {
          copy.content = `${copy.content.slice(0, MAX_ITEM_CHARS)}\n\n[... older saved-session content truncated ...]`;
        }
        if (typeof copy.output === 'string' && copy.output.length > MAX_ITEM_CHARS) {
          copy.output = `${copy.output.slice(0, MAX_ITEM_CHARS)}\n\n[... older saved-session content truncated ...]`;
        }
        return copy;
      }),
    };
    // Keep the newest conversation intact. Drop the oldest messages only when
    // the safe file limit would be exceeded; the context manager will rebuild
    // its segment index when the session is restored.
    let serialized = redactApiKeys(JSON.stringify(safe));
    while (Buffer.byteLength(serialized) > MAX_SESSION_BYTES && safe.history.length > 4) {
      const drop = Math.max(1, Math.min(safe.history.length - 4, Math.ceil(safe.history.length * 0.1)));
      safe.history = safe.history.slice(drop);
      if (safe.context && Array.isArray(safe.context.segments)) safe.context = { ...safe.context, segments: undefined };
      serialized = redactApiKeys(JSON.stringify(safe));
    }
    if (Buffer.byteLength(serialized) > MAX_SESSION_BYTES && safe.context) {
      // Keep the recent conversation rather than failing the turn when an
      // unusually large skill/context snapshot cannot fit the session file.
      safe.context = null;
      serialized = redactApiKeys(JSON.stringify(safe));
    }
    if (Buffer.byteLength(serialized) > MAX_SESSION_BYTES) {
      throw new Error('Saved session is too large to persist safely.');
    }
    const target = file(taskId);
    writeRawAtomic(target, serialized);
    return safe;
  }
  function flush(taskId) {
    const entry = pendingWrites.get(taskId);
    if (!entry) return null;
    if (entry.timer) clearTimeout(entry.timer);
    pendingWrites.delete(taskId);
    return performWrite(taskId, entry.value);
  }
  function flushAll() {
    for (const taskId of [...pendingWrites.keys()]) {
      try { flush(taskId); } catch {}
    }
  }
  function read(taskId) {
    if (pendingWrites.has(taskId)) flush(taskId);
    try {
      const value = JSON.parse(fs.readFileSync(file(taskId), 'utf8'));
      if (!value || value.version !== 1 || value.taskId !== taskId || !Array.isArray(value.history)) return null;
      return value;
    } catch { return null; }
  }
  function write(taskId, value, options = {}) {
    file(taskId);
    if (options?.defer === true) {
      const existing = pendingWrites.get(taskId);
      const snapshot = {
        ...value,
        history: Array.isArray(value?.history) ? [...value.history] : [],
        context: value?.context && typeof value.context === 'object' ? { ...value.context } : null,
      };
      if (existing) {
        existing.value = snapshot;
        return snapshot;
      }
      const timer = setTimeout(() => {
        try { flush(taskId); } catch {}
      }, COALESCE_MS);
      timer.unref?.();
      pendingWrites.set(taskId, { value: snapshot, timer });
      return snapshot;
    }
    const existing = pendingWrites.get(taskId);
    if (existing) {
      if (existing.timer) clearTimeout(existing.timer);
      pendingWrites.delete(taskId);
    }
    return performWrite(taskId, value);
  }
  function forget(taskId) {
    const existing = pendingWrites.get(taskId);
    if (existing) {
      if (existing.timer) clearTimeout(existing.timer);
      pendingWrites.delete(taskId);
    }
    try { fs.unlinkSync(file(taskId)); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  return { read, write, flush, flushAll, forget };
}

module.exports = { createSessionStore };
