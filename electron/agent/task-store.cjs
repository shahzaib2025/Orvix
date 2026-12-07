const fs = require('node:fs');
const path = require('node:path');
const { redactApiKeys } = require('./api-key-check.cjs');

const NORMAL_ACTIVITY_LIMIT = 640;
const MAX_PRESERVED_REASONING_ITEMS = 256;
const NORMAL_TOOL_OUTPUT_LIMIT = 8_000;

function sanitize(value) {
  if (typeof value === 'string') return redactApiKeys(value);
  if (Array.isArray(value)) return value.map(sanitize);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, sanitize(item)]));
  return value;
}

function shorten(value, limit) {
  if (typeof value !== 'string' || value.length <= limit) return value;
  const marker = '\n… earlier details condensed …\n';
  const available = Math.max(0, limit - marker.length);
  const head = Math.ceil(available * 0.65);
  return `${value.slice(0, head)}${marker}${value.slice(-(available - head))}`;
}

const HEAVY_TOOLS = new Set([
  'read',
  'read_file',
  'read_file_range',
  'read_file_ranges',
  'read_skill',
  'glob',
  'search_files',
  'grep',
  'search_content',
  'list_directory',
  'find_symbol',
  'semantic_code',
]);

const EDIT_TOOLS = new Set([
  'write',
  'write_file',
  'edit',
  'apply_edit',
  'edit_file',
  'apply_patch_batch',
  'apply_patch',
  'delete_file',
  'semantic_rename',
]);

function shortenToolInput(input, limit, isEditTool) {
  if (typeof input !== 'string' || input.length <= limit) return input;
  if (isEditTool || input.startsWith('{')) {
    try {
      const data = JSON.parse(input);
      if (Array.isArray(data.operations)) {
        for (const op of data.operations) {
          if (typeof op.content === 'string' && op.content.length > 24000) {
            op.content = op.content.slice(0, 24000) + '\n/* … remainder condensed … */';
          }
          if (Array.isArray(op.edits)) {
            for (const edit of op.edits) {
              if (typeof edit.old_text === 'string' && edit.old_text.length > 16000) {
                edit.old_text = edit.old_text.slice(0, 16000) + '…';
              }
              if (typeof edit.new_text === 'string' && edit.new_text.length > 16000) {
                edit.new_text = edit.new_text.slice(0, 16000) + '…';
              }
            }
          }
        }
        return JSON.stringify(data, null, 2);
      }
      if (typeof data.content === 'string' && data.content.length > 32000) {
        data.content = data.content.slice(0, 32000) + '\n/* … remainder condensed … */';
        return JSON.stringify(data, null, 2);
      }
      if (typeof data.old_text === 'string' && data.old_text.length > 32000) {
        data.old_text = data.old_text.slice(0, 32000) + '\n/* … remainder condensed … */';
      }
      if (typeof data.new_text === 'string' && data.new_text.length > 32000) {
        data.new_text = data.new_text.slice(0, 32000) + '\n/* … remainder condensed … */';
      }
      return JSON.stringify(data, null, 2);
    } catch {}
  }
  if (isEditTool) return input;
  return shorten(input, limit);
}

function isPreservedReasoningOrSteer(item) {
  if (!item || typeof item !== 'object') return false;
  if (item.kind === 'steer') return true;
  return item.kind === 'progress' && (item.category === 'provider_reasoning' || item.category === 'reasoning_summary') && Boolean(String(item.text || '').trim());
}

function selectCompactedActivityTail(activity, count) {
  if (activity.length <= count) return activity;
  const kept = new Set();
  const priorityIndices = [];
  for (let i = 0; i < activity.length; i++) {
    if (isPreservedReasoningOrSteer(activity[i])) priorityIndices.push(i);
  }
  const retainedPriority = priorityIndices.length > MAX_PRESERVED_REASONING_ITEMS
    ? priorityIndices.slice(-MAX_PRESERVED_REASONING_ITEMS)
    : priorityIndices;
  for (const idx of retainedPriority) kept.add(idx);
  for (let i = activity.length - 1; i >= 0 && kept.size < count; i--) {
    kept.add(i);
  }
  return activity.filter((_, idx) => kept.has(idx));
}

function compactTurnActivity(activity, isLatestTurn, activityLimit = NORMAL_ACTIVITY_LIMIT, toolOutputLimit = NORMAL_TOOL_OUTPUT_LIMIT) {
  if (!Array.isArray(activity)) return activity;
  // Lossless preservation: keep reasoning/thinking and user steers across long runs even when tool volume exceeds activityLimit.
  const count = isLatestTurn ? Math.max(activityLimit, 800) : activityLimit;
  const tail = selectCompactedActivityTail(activity, count);
  return tail.map(item => {
    if (!item || typeof item !== 'object') {
      if (typeof item === 'string') return isLatestTurn ? shorten(item, 1200) : shorten(item, 500);
      return item;
    }
    if (item.kind === 'tool') {
      const isHeavy = HEAVY_TOOLS.has(item.name);
      const isEdit = EDIT_TOOLS.has(item.name);
      const outLimit = isLatestTurn ? toolOutputLimit : (isHeavy ? 2000 : 4000);
      const inLimit = isEdit ? (isLatestTurn ? 64_000 : 32_000) : (isLatestTurn ? 4000 : 2000);
      return {
        ...item,
        input: item.input ? shortenToolInput(item.input, inLimit, isEdit) : item.input,
        detail: item.detail ? shorten(item.detail, isLatestTurn ? 500 : 300) : item.detail,
        output: item.output ? shorten(item.output, outLimit) : item.output,
      };
    }
    if (item.kind === 'progress') {
      const isReasoning = item.category === 'provider_reasoning' || item.category === 'reasoning_summary';
      const textLimit = isLatestTurn
        ? (item.id === 'website-design-options' ? 66_000 : 16_000)
        : (isReasoning ? 4_000 : (item.id === 'website-design-options' ? 66_000 : 4_000));
      return {
        ...item,
        text: item.text ? shorten(item.text, textLimit) : item.text,
      };
    }
    return item;
  });
}

function cleanVerification(v, isLatestTurn) {
  if (!v || typeof v !== 'object') return v;
  if (isLatestTurn) {
    return {
      ...v,
      checks: Array.isArray(v.checks) ? v.checks.map(c => c && c.output && c.output.length > 4000 ? { ...c, output: shorten(c.output, 4000) } : c) : v.checks,
      toolOutcomes: Array.isArray(v.toolOutcomes) ? v.toolOutcomes.map(o => o && o.output && o.output.length > 4000 ? { ...o, output: shorten(o.output, 4000) } : o) : v.toolOutcomes,
    };
  }
  return {
    ...v,
    checks: Array.isArray(v.checks) ? v.checks.map(c => c && c.output ? { ...c, output: shorten(c.output, 250) } : c) : v.checks,
    toolOutcomes: Array.isArray(v.toolOutcomes) ? v.toolOutcomes.slice(-20).map(o => o && o.output ? { ...o, output: shorten(o.output, 250) } : o) : v.toolOutcomes,
    usageStages: Array.isArray(v.usageStages) ? v.usageStages.slice(-5) : v.usageStages,
  };
}

function compactTurn(turn, isLatestTurn, activityLimit = NORMAL_ACTIVITY_LIMIT, toolOutputLimit = NORMAL_TOOL_OUTPUT_LIMIT) {
  const compacted = {
    ...turn,
    activity: compactTurnActivity(turn.activity, isLatestTurn, activityLimit, toolOutputLimit),
  };

  // Compact liveFileChanges: redundant if turnReport exists, or prune 100KB before/after dumps
  if (compacted.liveFileChanges && Array.isArray(compacted.liveFileChanges)) {
    if (compacted.turnReport?.changes?.length && (!isLatestTurn || compacted.status !== 'pending')) {
      delete compacted.liveFileChanges;
    } else {
      compacted.liveFileChanges = compacted.liveFileChanges.map(c => {
        if (!c || typeof c !== 'object') return c;
        if (!isLatestTurn) {
          const { before, after, ...rest } = c;
          return rest;
        }
        return {
          ...c,
          before: typeof c.before === 'string' && c.before.length > 2000 ? shorten(c.before, 2000) : c.before,
          after: typeof c.after === 'string' && c.after.length > 2000 ? shorten(c.after, 2000) : c.after,
        };
      });
    }
  }

  // De-duplicate verification if turnReport already holds it, and compact verification payloads
  if (compacted.turnReport?.verification) {
    compacted.turnReport = {
      ...compacted.turnReport,
      verification: cleanVerification(compacted.turnReport.verification, isLatestTurn),
    };
    delete compacted.verification;
  } else if (compacted.verification) {
    compacted.verification = cleanVerification(compacted.verification, isLatestTurn);
  }

  return compacted;
}

function compactTask(task, activityLimit = NORMAL_ACTIVITY_LIMIT, toolOutputLimit = NORMAL_TOOL_OUTPUT_LIMIT) {
  if (!task || typeof task !== 'object' || !Array.isArray(task.turns)) return task;
  const turnsCount = task.turns.length;
  return {
    ...task,
    turns: task.turns.map((turn, index) => {
      const isLatestTurn = index === turnsCount - 1;
      return compactTurn(turn, isLatestTurn, activityLimit, toolOutputLimit);
    }),
  };
}

function compactTasks(tasks, activityLimit = NORMAL_ACTIVITY_LIMIT, toolOutputLimit = NORMAL_TOOL_OUTPUT_LIMIT) {
  if (!Array.isArray(tasks)) return tasks;
  return tasks.map(task => compactTask(task, activityLimit, toolOutputLimit));
}

function createTaskStore(app) {
  const { atomicWrite, readJson, validId } = require('./durable-store.cjs');
  const crypto = require('node:crypto');
  const base = path.join(app.getPath('userData'), 'agent-task-records');
  const manifest = path.join(base, 'index.json');
  const deletedManifest = path.join(base, 'deleted.json');
  const legacy = path.join(app.getPath('userData'), 'agent-tasks.json');
  const sqliteFile = path.join(app.getPath('userData'), 'agent-tasks.db');
  const evidenceBase = path.join(app.getPath('userData'), 'agent-evidence');

  function hydrateTurnActivity(activity) {
    if (!Array.isArray(activity)) return { activity, modified: false };
    let modified = false;
    const hydrated = activity.map(item => {
      if (!item || item.kind !== 'tool' || !item.evidenceId || !item.taskId || !item.requestId) return item;
      const isEdit = EDIT_TOOLS.has(item.name) || /edit|write|patch/i.test(item.name);
      if (!isEdit) return item;
      const isCondensed = !item.input || item.input.includes('condensed') || item.input.includes('more characters') || item.input.length < 50;
      if (!isCondensed) return item;
      try {
        const evPath = path.join(evidenceBase, item.taskId, item.requestId, `${item.evidenceId}.json`);
        if (fs.existsSync(evPath)) {
          const ev = readJson(evPath);
          const evArgs = ev?.args || ev?.input;
          if (ev && evArgs) {
            modified = true;
            return {
              ...item,
              input: JSON.stringify(evArgs, null, 2),
              detail: item.detail || evArgs.file || evArgs.filePath || evArgs.path || item.detail,
            };
          }
        }
      } catch {}
      return item;
    });
    return { activity: hydrated, modified };
  }

  let taskMap = new Map();
  let fileMap = new Map();
  let deletedSet = null;
  let loaded = false;
  const sqliteTurnJsonCache = new Map();
  const MAX_SQLITE_TURN_HASH_CACHE = 400;
  function turnJsonDigest(json) {
    return crypto.createHash('sha256').update(json).digest('base64');
  }
  function rememberSqliteTurnDigest(cacheKey, digest) {
    if (sqliteTurnJsonCache.has(cacheKey)) {
      sqliteTurnJsonCache.delete(cacheKey);
    } else if (sqliteTurnJsonCache.size >= MAX_SQLITE_TURN_HASH_CACHE) {
      const oldestKey = sqliteTurnJsonCache.keys().next().value;
      if (oldestKey !== undefined) sqliteTurnJsonCache.delete(oldestKey);
    }
    sqliteTurnJsonCache.set(cacheKey, digest);
  }
  const sqliteTaskTurnOrder = new Map();
  const pendingMirrorWrites = new Map();
  const MIRROR_COALESCE_MS = 8000;

  // Initialize SQLite storage if node:sqlite DatabaseSync is available
  let db = null;
  let stmtInsertTask = null;
  let stmtInsertTurn = null;
  let stmtDeleteTurns = null;
  let stmtGetTurns = null;
  let stmtCountTurnsForTask = null;
  let stmtGetLastTurn = null;
  let stmtGetHeaders = null;
  let stmtInsertToolOutput = null;
  let stmtGetToolOutput = null;
  let stmtDeleteTask = null;
  let stmtDeleteToolOutputs = null;
  let stmtCountTasks = null;

  try {
    const { DatabaseSync } = require('node:sqlite');
    if (typeof DatabaseSync === 'function') {
      db = new DatabaseSync(sqliteFile);
      db.exec(`
        PRAGMA journal_mode = WAL;
        PRAGMA synchronous = NORMAL;
        CREATE TABLE IF NOT EXISTS tasks (
          id TEXT PRIMARY KEY,
          title TEXT,
          projectId TEXT,
          accessMode TEXT,
          accessModeVersion INTEGER,
          modelId TEXT,
          thinkingVariant TEXT,
          designProfile TEXT,
          designReviewMode TEXT,
          totalTurns INTEGER DEFAULT 0,
          updatedAt INTEGER,
          unreadCompletion INTEGER DEFAULT 0,
          headerJson TEXT
        );
        CREATE TABLE IF NOT EXISTS turns (
          id TEXT PRIMARY KEY,
          taskId TEXT,
          turnIndex INTEGER,
          role TEXT,
          status TEXT,
          modelId TEXT,
          createdAt INTEGER,
          completedAt INTEGER,
          turnJson TEXT,
          FOREIGN KEY (taskId) REFERENCES tasks(id) ON DELETE CASCADE
        );
        CREATE TABLE IF NOT EXISTS tool_outputs (
          id TEXT PRIMARY KEY,
          taskId TEXT,
          turnId TEXT,
          activityId TEXT,
          toolName TEXT,
          output TEXT,
          timestamp INTEGER
        );
        CREATE INDEX IF NOT EXISTS idx_turns_task ON turns(taskId, turnIndex);
        CREATE INDEX IF NOT EXISTS idx_tool_outputs_turn ON tool_outputs(taskId, turnId);
        CREATE INDEX IF NOT EXISTS idx_tasks_updated ON tasks(updatedAt DESC);
      `);

      stmtInsertTask = db.prepare(`
        INSERT OR REPLACE INTO tasks (
          id, title, projectId, accessMode, accessModeVersion, modelId, thinkingVariant,
          designProfile, designReviewMode, totalTurns, updatedAt, unreadCompletion, headerJson
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      stmtInsertTurn = db.prepare(`
        INSERT OR REPLACE INTO turns (
          id, taskId, turnIndex, role, status, modelId, createdAt, completedAt, turnJson
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      stmtDeleteTurns = db.prepare('DELETE FROM turns WHERE taskId = ?');
      stmtGetTurns = db.prepare('SELECT turnJson FROM turns WHERE taskId = ? ORDER BY turnIndex ASC LIMIT ? OFFSET ?');
      stmtCountTurnsForTask = db.prepare('SELECT COUNT(*) as count FROM turns WHERE taskId = ?');
      stmtGetLastTurn = db.prepare('SELECT turnJson FROM turns WHERE taskId = ? ORDER BY turnIndex DESC LIMIT 1');
      stmtGetHeaders = db.prepare('SELECT id, title, projectId, accessMode, accessModeVersion, modelId, thinkingVariant, designProfile, designReviewMode, totalTurns, updatedAt, unreadCompletion, headerJson FROM tasks ORDER BY updatedAt DESC');
      stmtInsertToolOutput = db.prepare(`
        INSERT OR REPLACE INTO tool_outputs (id, taskId, turnId, activityId, toolName, output, timestamp)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      stmtGetToolOutput = db.prepare('SELECT output FROM tool_outputs WHERE taskId = ? AND turnId = ? AND activityId = ?');
      stmtDeleteTask = db.prepare('DELETE FROM tasks WHERE id = ?');
      stmtDeleteToolOutputs = db.prepare('DELETE FROM tool_outputs WHERE taskId = ?');
      stmtCountTasks = db.prepare('SELECT COUNT(*) as count FROM tasks');
    }
  } catch (err) {
    db = null;
  }

  function saveTaskToSqlite(task) {
    if (!db || !stmtInsertTask) return;
    try {
      const turns = Array.isArray(task.turns) ? task.turns : [];
      const headerObj = {
        id: task.id,
        title: task.title,
        projectId: task.projectId ?? null,
        accessMode: task.accessMode,
        accessModeVersion: task.accessModeVersion ?? 2,
        modelId: task.modelId,
        thinkingVariant: task.thinkingVariant ?? null,
        designProfile: task.designProfile,
        designReviewMode: task.designReviewMode,
        totalTurns: turns.length,
        updatedAt: task.updatedAt || Date.now(),
        unreadCompletion: task.unreadCompletion ? 1 : 0,
        voice: task.voice ?? null
      };

      stmtInsertTask.run(
        headerObj.id,
        headerObj.title || 'Agent task',
        headerObj.projectId,
        headerObj.accessMode || 'Controlled',
        headerObj.accessModeVersion,
        headerObj.modelId || null,
        headerObj.thinkingVariant,
        headerObj.designProfile || 'normal',
        headerObj.designReviewMode || 'balanced',
        headerObj.totalTurns,
        headerObj.updatedAt,
        headerObj.unreadCompletion,
        JSON.stringify(headerObj)
      );

      // Lossless Protection: If incoming task.turns is a pruned subset (e.g. from in-memory React UI),
      // DO NOT delete older turns that are already recorded in SQLite!
      let turnsToSave = turns;
      try {
        const storedTurnCount = stmtCountTurnsForTask ? (stmtCountTurnsForTask.get(task.id)?.count ?? 0) : 0;
        if (storedTurnCount > turns.length) {
          const existingRows = stmtGetTurns.all(task.id, 10000, 0);
          if (existingRows && existingRows.length > turns.length) {
            const existingTurns = existingRows.map(r => JSON.parse(r.turnJson));
            const incomingMap = new Map(turns.map(t => [t.id, t]));
            const merged = existingTurns.map(t => incomingMap.get(t.id) || t);
            for (const t of turns) {
              if (!merged.some(m => m.id === t.id)) {
                merged.push(t);
              }
            }
            turnsToSave = merged;
          }
        }
      } catch {}

      const nextTurnOrder = [];
      for (let i = 0; i < turnsToSave.length; i++) {
        const t = turnsToSave[i];
        nextTurnOrder.push((t && typeof t === 'object' && t.id) ? t.id : `turn-${i}`);
      }
      const prevOrder = sqliteTaskTurnOrder.get(task.id);
      const orderCompatible = Boolean(
        prevOrder &&
        prevOrder.length <= nextTurnOrder.length &&
        prevOrder.every((id, idx) => nextTurnOrder[idx] === id)
      );
      if (!orderCompatible) {
        stmtDeleteTurns.run(task.id);
        const prefix = `${task.id}\0`;
        for (const k of sqliteTurnJsonCache.keys()) {
          if (k.startsWith(prefix)) sqliteTurnJsonCache.delete(k);
        }
      }
      for (let i = 0; i < turnsToSave.length; i++) {
        const turn = turnsToSave[i];
        if (!turn || typeof turn !== 'object') continue;
        const turnId = turn.id || `turn-${i}`;
        const cacheKey = `${task.id}\0${turnId}`;
        const turnJson = JSON.stringify(turn);
        const turnDigest = turnJsonDigest(turnJson);
        if (orderCompatible && sqliteTurnJsonCache.get(cacheKey) === turnDigest) {
          continue;
        }
        stmtInsertTurn.run(
          turnId,
          task.id,
          i,
          turn.role || 'user',
          turn.status || 'done',
          turn.modelId || null,
          turn.createdAt || Date.now(),
          turn.completedAt || null,
          turnJson
        );
        rememberSqliteTurnDigest(cacheKey, turnDigest);

        // Offload large tool outputs (> 500 chars) into indexed tool_outputs table
        if (Array.isArray(turn.activity)) {
          for (const item of turn.activity) {
            if (item && typeof item === 'object' && item.kind === 'tool' && item.output && item.output.length > 500) {
              const actId = item.id || `act-${Math.random().toString(36).slice(2, 8)}`;
              stmtInsertToolOutput.run(
                `${task.id}:${turnId}:${actId}`,
                task.id,
                turnId,
                actId,
                item.name || 'tool',
                item.output,
                Date.now()
              );
            }
          }
        }
      }
      sqliteTaskTurnOrder.set(task.id, nextTurnOrder);
    } catch (sqliteErr) {
      // Non-fatal: in-memory & file storage remain primary fallback
    }
  }

  function safeReadJson(targetPath, fallback = null) {
    try { return readJson(targetPath, fallback); }
    catch (err) { console.warn('[Orvix] Skipping unreadable task store file:', path.basename(targetPath), err?.message || err); return fallback; }
  }

  function loadDeleted() {
    if (!deletedSet) {
      const list = safeReadJson(deletedManifest, []);
      deletedSet = new Set(Array.isArray(list) ? list : []);
    }
    return deletedSet;
  }

  function ensureLoaded() {
    if (loaded) return;
    loaded = true;
    loadDeleted();
    const index = safeReadJson(manifest);
    if (index && Array.isArray(index.files)) {
      for (const file of index.files) {
        if (!/^[a-f0-9]{64}\.json$/.test(file)) continue;
        const task = safeReadJson(path.join(base, file));
        if (task && task.id && !deletedSet.has(task.id)) {
          let taskModified = false;
          if (Array.isArray(task.turns)) {
            for (const turn of task.turns) {
              if (Array.isArray(turn.activity)) {
                const res = hydrateTurnActivity(turn.activity);
                if (res.modified) {
                  turn.activity = res.activity;
                  taskModified = true;
                }
              }
            }
          }
          if (taskModified) {
            try { atomicWrite(path.join(base, file), task); } catch {}
          }
          taskMap.set(task.id, task);
          fileMap.set(task.id, file);
        }
      }

      // Populate SQLite database if empty
      if (db && stmtCountTasks) {
        try {
          const row = stmtCountTasks.get();
          if (!row || row.count === 0) {
            db.exec('BEGIN IMMEDIATE TRANSACTION');
            for (const task of taskMap.values()) {
              if (!deletedSet.has(task.id)) saveTaskToSqlite(task);
            }
            db.exec('COMMIT');
          }
        } catch {
          try { db.exec('ROLLBACK'); } catch {}
        }
      }
      return;
    }

    // Migration from legacy agent-tasks.json
    const old = safeReadJson(legacy, []);
    if (!Array.isArray(old)) throw new Error('Invalid legacy history.');
    if (old.length) {
      write(old);
    }
  }

  function read() {
    flushAll();
    ensureLoaded();
    return Array.from(taskMap.values()).filter(task => !deletedSet.has(task.id));
  }

  function peekAll() {
    ensureLoaded();
    const results = [];
    for (const [id, task] of taskMap.entries()) {
      if (deletedSet.has(id)) continue;
      results.push(pendingMirrorWrites.get(id)?.taskToSave ?? task);
    }
    return results;
  }

  function getTask(taskId) {
    ensureLoaded();
    if (!taskId || deletedSet.has(taskId)) return undefined;
    const task = taskMap.get(taskId);
    if (task && Array.isArray(task.turns)) {
      let taskModified = false;
      for (const turn of task.turns) {
        if (Array.isArray(turn.activity)) {
          const res = hydrateTurnActivity(turn.activity);
          if (res.modified) {
            turn.activity = res.activity;
            taskModified = true;
          }
        }
      }
      if (taskModified) {
        const file = fileMap.get(taskId);
        if (file) {
          try { atomicWrite(path.join(base, file), task); } catch {}
        }
        if (db && stmtInsertTurn) {
          try { saveTaskToSqlite(task); } catch {}
        }
      }
    }
    return task;
  }

  function getTaskHeaders() {
    loadDeleted();
    if (db && stmtGetHeaders) {
      try {
        const rows = stmtGetHeaders.all();
        if (rows && rows.length) {
          return rows.filter(r => !deletedSet.has(r.id)).map(r => {
            const header = r.headerJson ? JSON.parse(r.headerJson) : {};
            const inMemory = pendingMirrorWrites.get(r.id)?.taskToSave ?? taskMap.get(r.id);
            let previewTurn = inMemory && inMemory.turns && inMemory.turns.length ? inMemory.turns.at(-1) : null;
            if (!previewTurn && stmtGetLastTurn) {
              try {
                const lastRow = stmtGetLastTurn.get(r.id);
                if (lastRow?.turnJson) previewTurn = JSON.parse(lastRow.turnJson);
              } catch {}
            }
            return {
              ...header,
              id: r.id,
              title: r.title,
              updatedAt: r.updatedAt,
              totalTurns: r.totalTurns,
              turns: previewTurn ? [previewTurn] : []
            };
          });
        }
      } catch {}
    }
    ensureLoaded();
    return Array.from(taskMap.values()).filter(t => !deletedSet.has(t.id)).map(t => ({
      id: t.id,
      title: t.title,
      projectId: t.projectId ?? null,
      accessMode: t.accessMode,
      modelId: t.modelId,
      thinkingVariant: t.thinkingVariant,
      designProfile: t.designProfile,
      designReviewMode: t.designReviewMode,
      updatedAt: t.updatedAt,
      unreadCompletion: t.unreadCompletion,
      voice: t.voice ?? null,
      totalTurns: t.turns?.length || 0,
      turns: t.turns && t.turns.length ? [t.turns.at(-1)] : []
    }));
  }

  function getTaskTurns(taskId, offset = 0, limit = 10) {
    validId(taskId);
    ensureLoaded();
    if (deletedSet.has(taskId)) return [];
    if (db && stmtGetTurns) {
      try {
        const rows = stmtGetTurns.all(taskId, limit, offset);
        if (rows && rows.length) {
          return rows.map(r => {
            const turn = JSON.parse(r.turnJson);
            if (Array.isArray(turn.activity)) {
              const res = hydrateTurnActivity(turn.activity);
              if (res.modified) turn.activity = res.activity;
            }
            return turn;
          });
        }
      } catch {}
    }
    const task = taskMap.get(taskId);
    if (!task || !Array.isArray(task.turns)) return [];
    return task.turns.slice(offset, offset + limit);
  }

  function getToolOutput(taskId, turnId, activityId) {
    validId(taskId);
    if (db && stmtGetToolOutput) {
      try {
        const row = stmtGetToolOutput.get(taskId, turnId, activityId);
        if (row && row.output) return row.output;
      } catch {}
    }
    const task = taskMap.get(taskId);
    const turn = task?.turns?.find(t => t.id === turnId);
    const act = turn?.activity?.find(a => typeof a === 'object' && a.id === activityId);
    return act?.output || null;
  }

  function write(tasks) {
    if (!Array.isArray(tasks)) throw new Error('Invalid agent history.');
    flushAll();
    ensureLoaded();
    const files = [];
    const newFileMap = new Map();
    const nextTaskMap = new Map();
    const sanitized = sanitize(tasks);

    // Lossless merge: If an incoming task was pruned by the frontend (fewer turns/activities than stored),
    // retain the stored historical turns and activity so auto-save never deletes disk history!
    const losslessTasks = sanitized.map(task => {
      const existing = taskMap.get(task.id);
      if (existing && Array.isArray(existing.turns) && existing.turns.length > (task.turns?.length || 0)) {
        const existingTurns = existing.turns;
        const incomingMap = new Map((task.turns || []).map(t => [t.id, t]));
        const mergedTurns = existingTurns.map(t => {
          const update = incomingMap.get(t.id);
          if (!update) return t;
          return {
            ...t,
            ...update,
            activity: (Array.isArray(update.activity) && update.activity.length > 0) ? update.activity : t.activity
          };
        });
        for (const t of (task.turns || [])) {
          if (!mergedTurns.some(m => m.id === t.id)) {
            mergedTurns.push(t);
          }
        }
        return {
          ...existing,
          ...task,
          turns: mergedTurns,
          totalTurns: Math.max(task.totalTurns || 0, existing.totalTurns || 0, mergedTurns.length)
        };
      }
      return task;
    });

    if (db) {
      try {
        db.exec('BEGIN IMMEDIATE TRANSACTION');
        for (const task of losslessTasks) {
          if (!deletedSet.has(task.id)) saveTaskToSqlite(task);
        }
        db.exec('COMMIT');
      } catch {
        try { db.exec('ROLLBACK'); } catch {}
      }
    }

    const compacted = compactTasks(losslessTasks, NORMAL_ACTIVITY_LIMIT, NORMAL_TOOL_OUTPUT_LIMIT);

    for (const task of compacted) {
      validId(task.id);
      if (deletedSet.has(task.id)) continue;
      const json = JSON.stringify(task);
      const file = crypto.createHash('sha256').update(json).digest('hex') + '.json';
      const targetPath = path.join(base, file);
      if (!fs.existsSync(targetPath)) {
        atomicWrite(targetPath, json);
      }
      files.push(file);
      newFileMap.set(task.id, file);
      nextTaskMap.set(task.id, task);
    }

    // Preserve existing uncorrupted task files in fileMap so they aren't lost from manifest
    for (const [id, f] of fileMap.entries()) {
      if (!deletedSet.has(id) && !newFileMap.has(id)) {
        newFileMap.set(id, f);
        if (!files.includes(f)) files.push(f);
        if (!nextTaskMap.has(id) && taskMap.has(id)) {
          nextTaskMap.set(id, taskMap.get(id));
        }
      }
    }

    atomicWrite(manifest, { version: 1, files });

    // Lossless Protection: Only delete files if the task was explicitly deleted in deletedSet!
    // Never unlink a file just because it was omitted from an in-memory batch!
    if (fs.existsSync(base)) {
      for (const file of fs.readdirSync(base)) {
        if (/^[a-f0-9]{64}\.json$/.test(file) && !files.includes(file)) {
          const isExplicitlyDeleted = Array.from(deletedSet).some(deletedId => fileMap.get(deletedId) === file);
          if (isExplicitlyDeleted) {
            try { fs.unlinkSync(path.join(base, file)); } catch {}
          }
        }
      }
    }

    try { fs.unlinkSync(legacy); } catch (error) { if (error.code !== 'ENOENT') throw error; }

    taskMap = nextTaskMap;
    fileMap = newFileMap;
    loaded = true;
    return true;
  }

  function writeTaskMirror(taskId, taskToSave) {
    const compacted = compactTask(taskToSave, NORMAL_ACTIVITY_LIMIT, NORMAL_TOOL_OUTPUT_LIMIT);
    const json = JSON.stringify(compacted);
    const newFile = crypto.createHash('sha256').update(json).digest('hex') + '.json';
    const oldFile = fileMap.get(taskId);

    if (newFile !== oldFile || !fs.existsSync(path.join(base, newFile))) {
      atomicWrite(path.join(base, newFile), json);
      fileMap.set(taskId, newFile);
      // Remove previous file if hash changed and no other task shares it
      if (oldFile && oldFile !== newFile) {
        const isShared = Array.from(fileMap.values()).some(f => f === oldFile);
        if (!isShared) {
          try { fs.unlinkSync(path.join(base, oldFile)); } catch {}
        }
      }
      // Update manifest with current list of files
      const files = Array.from(fileMap.values());
      atomicWrite(manifest, { version: 1, files });
    }

    taskMap.set(taskId, compacted);
    return compacted;
  }

  function flush(taskId) {
    const pending = pendingMirrorWrites.get(taskId);
    if (!pending) return null;
    if (pending.timer) clearTimeout(pending.timer);
    pendingMirrorWrites.delete(taskId);
    if (deletedSet?.has(taskId)) return null;
    return writeTaskMirror(taskId, pending.taskToSave);
  }

  function flushAll() {
    for (const taskId of [...pendingMirrorWrites.keys()]) {
      try { flush(taskId); } catch {}
    }
  }

  function updateTask(taskId, updater, options = {}) {
    validId(taskId);
    ensureLoaded();
    if (deletedSet.has(taskId)) return false;

    const current = taskMap.get(taskId);
    const updated = typeof updater === 'function' ? updater(current) : updater;
    if (!updated || typeof updated !== 'object') return false;

    validId(updated.id);
    const sanitized = sanitize(updated);

    // Lossless merge: If the incoming update was memory-pruned, merge over the existing full task!
    let taskToSave = sanitized;
    if (current && Array.isArray(current.turns) && current.turns.length > (sanitized.turns?.length || 0)) {
      const existingTurns = current.turns;
      const incomingMap = new Map((sanitized.turns || []).map(t => [t.id, t]));
      const mergedTurns = existingTurns.map(t => {
        const update = incomingMap.get(t.id);
        if (!update) return t;
        return {
          ...t,
          ...update,
          activity: (Array.isArray(update.activity) && update.activity.length > 0) ? update.activity : t.activity
        };
      });
      for (const t of (sanitized.turns || [])) {
        if (!mergedTurns.some(m => m.id === t.id)) {
          mergedTurns.push(t);
        }
      }
      taskToSave = {
        ...current,
        ...sanitized,
        turns: mergedTurns,
        totalTurns: Math.max(sanitized.totalTurns || 0, current.totalTurns || 0, mergedTurns.length)
      };
    }

    if (db) {
      try {
        db.exec('BEGIN IMMEDIATE TRANSACTION');
        saveTaskToSqlite(taskToSave);
        db.exec('COMMIT');
      } catch {
        try { db.exec('ROLLBACK'); } catch {}
      }
    }

    if (options?.deferMirror === true) {
      taskMap.set(taskId, taskToSave);
      const existingPending = pendingMirrorWrites.get(taskId);
      if (existingPending) {
        existingPending.taskToSave = taskToSave;
      } else {
        const timer = setTimeout(() => {
          try { flush(taskId); } catch {}
        }, MIRROR_COALESCE_MS);
        timer.unref?.();
        pendingMirrorWrites.set(taskId, { taskToSave, timer });
      }
      return taskToSave;
    }

    const existingPending = pendingMirrorWrites.get(taskId);
    if (existingPending) {
      if (existingPending.timer) clearTimeout(existingPending.timer);
      pendingMirrorWrites.delete(taskId);
    }

    return writeTaskMirror(taskId, taskToSave);
  }

  function forget(taskId) {
    validId(taskId);
    ensureLoaded();
    const existingPending = pendingMirrorWrites.get(taskId);
    if (existingPending) {
      if (existingPending.timer) clearTimeout(existingPending.timer);
      pendingMirrorWrites.delete(taskId);
    }
    sqliteTaskTurnOrder.delete(taskId);
    const prefix = `${taskId}\0`;
    for (const k of sqliteTurnJsonCache.keys()) {
      if (k.startsWith(prefix)) sqliteTurnJsonCache.delete(k);
    }
    const oldFile = fileMap.get(taskId);
    taskMap.delete(taskId);
    fileMap.delete(taskId);
    deletedSet.add(taskId);

    if (db) {
      try {
        stmtDeleteToolOutputs?.run(taskId);
        stmtDeleteTask.run(taskId);
        stmtDeleteTurns.run(taskId);
      } catch {}
    }

    atomicWrite(deletedManifest, Array.from(deletedSet));
    atomicWrite(manifest, { version: 1, files: Array.from(fileMap.values()) });

    if (oldFile) {
      try { fs.unlinkSync(path.join(base, oldFile)); } catch {}
    }
  }

  return {
    read,
    peekAll,
    write,
    getTask,
    getTaskHeaders,
    getTaskTurns,
    getToolOutput,
    updateTask,
    flush,
    flushAll,
    forget,
    close: () => {
      flushAll();
      if (db) {
        try { db.close(); } catch {}
        db = null;
      }
    },
    isDeleted: taskId => {
      if (!deletedSet) loadDeleted();
      return deletedSet.has(taskId);
    }
  };
}

module.exports = { createTaskStore };
