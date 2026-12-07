const fs = require('node:fs');
const path = require('node:path');
const { redactApiKeys } = require('./api-key-check.cjs');

function validId(value) {
  if (typeof value !== 'string' || !/^[\w-]{1,100}$/.test(value)) throw new Error('Invalid record ID.');
  return value;
}
function safeValue(value) {
  if (typeof value === 'string') return redactApiKeys(value);
  if (Array.isArray(value)) return value.map(safeValue);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, safeValue(item)]));
  return value;
}
function writeRawAtomic(target, rawText) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const temp = `${target}.${process.pid}.tmp`;
  const data = Buffer.from(String(rawText), 'utf8');
  let fd;
  try {
    fd = fs.openSync(temp, 'w', 0o600);
    let written = 0;
    while (written < data.length) {
      written += fs.writeSync(fd, data, written, data.length - written);
    }
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = undefined;
    for (let attempt = 0; ; attempt++) {
      try { fs.renameSync(temp, target); break; }
      catch (error) {
        if (!['EPERM', 'EACCES', 'EBUSY'].includes(error?.code) || attempt >= 5) throw error;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15 * (attempt + 1));
      }
    }
  } finally {
    if (fd !== undefined) { try { fs.closeSync(fd); } catch {} }
    if (fs.existsSync(temp)) { try { fs.unlinkSync(temp); } catch {} }
  }
}
function atomicWrite(target, value) {
  writeRawAtomic(target, typeof value === 'string' ? value : JSON.stringify(safeValue(value)));
}
function readJson(target, fallback = null) {
  try { return JSON.parse(fs.readFileSync(target, 'utf8')); }
  catch (error) { if (error?.code === 'ENOENT') return fallback; throw new Error(`Saved record cannot be read: ${path.basename(target)}`); }
}
function removeOwned(base, target) {
  const relative = path.relative(path.resolve(base), path.resolve(target));
  if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) throw new Error('Invalid archive path.');
  fs.rmSync(target, { recursive: true, force: true });
}

// Coalesced disk writes for hot paths (run state, execution map, evidence
// entries). Rapid successive updates to the same target collapse into ONE
// disk write: latest value wins. Callers must serve reads from their own
// in-memory cache so deferred writes never break read-your-writes; crash
// safety stays with the journal, and flushCoalesced() drains on quit.
// Flush interval and cap keep worst-case loss and memory bounded.
const COALESCE_MS = 2000;
const MAX_PENDING_WRITES = 1000;
const pendingCoalesced = new Map();
let coalesceTimer = null;
function flushCoalesced() {
  if (coalesceTimer) { clearTimeout(coalesceTimer); coalesceTimer = null; }
  if (!pendingCoalesced.size) return { flushed: 0, failed: 0 };
  const batch = [...pendingCoalesced];
  pendingCoalesced.clear();
  let failed = 0;
  const flushStarted = Date.now();
  for (const [target, value] of batch) {
    try { atomicWrite(target, value); }
    catch (error) {
      failed++;
      pendingCoalesced.set(target, value);
      console.warn('[Orvix] Deferred write failed, will retry:', target, error?.message || error);
    }
  }
  const flushMs = Date.now() - flushStarted;
  if (flushMs >= 500) console.info('[Orvix perf]', JSON.stringify({ op: 'write-flush', ms: flushMs, flushed: batch.length - failed, failed }));
  return { flushed: batch.length - failed, failed };
}
function coalescedWrite(target, value) {
  pendingCoalesced.set(target, value);
  if (pendingCoalesced.size >= MAX_PENDING_WRITES) { flushCoalesced(); return; }
  if (!coalesceTimer) {
    coalesceTimer = setTimeout(() => { coalesceTimer = null; flushCoalesced(); }, COALESCE_MS);
    if (coalesceTimer.unref) coalesceTimer.unref();
  }
}
module.exports = { validId, safeValue, writeRawAtomic, atomicWrite, readJson, removeOwned, coalescedWrite, flushCoalesced };
