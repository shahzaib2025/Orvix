function normalizeCheckpointLabel(label) {
  return String(label || '').trim().replace(/\s+/g, ' ').slice(0, 60) || 'Before turn';
}

async function beginTurnCheckpoint({ changes, taskId, label, enabled = true } = {}) {
  if (!enabled || !taskId || typeof changes?.createCheckpoint !== 'function') return null;
  try {
    const created = await changes.createCheckpoint(taskId, normalizeCheckpointLabel(label));
    return created?.id ?? null;
  } catch {
    return null;
  }
}

function pruneNoOpTurnCheckpoint({ changes, taskId, checkpointId, hasChanges } = {}) {
  if (!checkpointId) return null;
  if (hasChanges) return checkpointId;
  try {
    changes?.removeCheckpoint?.(taskId, checkpointId);
  } catch {}
  return null;
}

function checkpointMeta(checkpointId, hasChanges = true) {
  return checkpointId && hasChanges ? { checkpointId } : undefined;
}

module.exports = {
  normalizeCheckpointLabel,
  beginTurnCheckpoint,
  pruneNoOpTurnCheckpoint,
  checkpointMeta,
};
