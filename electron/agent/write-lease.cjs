const path = require('node:path');

function keyFor(value) {
  const resolved = path.resolve(String(value));
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}
function overlaps(a, b) {
  if (a === b) return true;
  const rel = path.relative(a, b);
  if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) return true;
  const reverse = path.relative(b, a);
  return Boolean(reverse) && !reverse.startsWith('..') && !path.isAbsolute(reverse);
}

function createWriteLease() {
  const leases = new Map();
  function acquire(root, owner, label = owner) {
    if (!root) throw new Error('A workspace is required before acquiring a write lease.');
    const key = keyFor(root);
    const current = leases.get(key);
    if (current && current.owner !== owner) {
      const error = new Error(`Workspace "${root}" is owned by ${current.label}. Wait for it to finish before writing there.`);
      error.code = 'ERR_WORKSPACE_LEASED';
      error.owner = current.owner;
      throw error;
    }
    leases.set(key, { owner, label, root: String(root), acquiredAt: current?.acquiredAt ?? Date.now() });
    return leases.get(key);
  }
  function release(owner) {
    let released = 0;
    for (const [key, lease] of leases) {
      if (lease.owner === owner) {
        leases.delete(key);
        released++;
      }
    }
    return released;
  }
  function assertAvailable(roots, owner, tool = 'write') {
    for (const root of Array.isArray(roots) ? roots : [roots]) {
      if (!root) continue;
      const rootKey = keyFor(root);
      const leaseEntry = [...leases.entries()].find(([key]) => overlaps(key, rootKey));
      const lease = leaseEntry?.[1];
      if (lease && lease.owner !== owner) {
        const error = new Error(`Cannot ${tool}: workspace "${lease.root}" is leased by ${lease.label}. Wait for the child session to finish or cancel it.`);
        error.code = 'ERR_WORKSPACE_LEASED';
        error.owner = lease.owner;
        throw error;
      }
    }
  }
  function snapshot() {
    return [...leases.values()].map(item => ({ ...item }));
  }
  function ownerOf(root) {
    return leases.get(keyFor(root))?.owner ?? null;
  }
  return { acquire, release, assertAvailable, snapshot, ownerOf, keyFor };
}

module.exports = { createWriteLease };
