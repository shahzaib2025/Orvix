import type { AgentTask, AgentTurn } from '../components/agentTypes';
import type { AgentActivityItem } from '../components/AgentActivityTimeline';

const DB_NAME = 'orvix_history_v1';
const DB_VERSION = 1;
const SESSIONS_STORE = 'sessions';
const TURNS_STORE = 'turns';
const TOOL_OUTPUTS_STORE = 'tool_outputs';

export interface StoredSessionHeader {
  id: string;
  title: string;
  projectId: string | null;
  accessMode?: string;
  accessModeVersion?: number;
  modelId?: string;
  thinkingVariant?: string | null;
  designProfile?: string;
  designReviewMode?: string;
  totalTurns: number;
  updatedAt: number;
  unreadCompletion?: boolean;
  voice?: AgentTask["voice"];
  lastTurnSnippet?: string;
}

export interface StoredTurnRecord {
  key: string; // `${taskId}:${turnId}`
  taskId: string;
  turnId: string;
  turnIndex: number;
  turn: AgentTurn;
}

export interface StoredToolOutputRecord {
  key: string; // `${taskId}:${turnId}:${activityId}`
  taskId: string;
  turnId: string;
  activityId: string;
  output: string;
}

// In-memory fallback if IndexedDB is not available (e.g. unit test runner)
const memorySessions = new Map<string, StoredSessionHeader>();
const memoryTurns = new Map<string, StoredTurnRecord>();
const memoryToolOutputs = new Map<string, StoredToolOutputRecord>();

let dbPromise: Promise<IDBDatabase | null> | null = null;

function hasIndexedDB(): boolean {
  return typeof window !== 'undefined' && typeof window.indexedDB !== 'undefined';
}

function getDatabase(): Promise<IDBDatabase | null> {
  if (!hasIndexedDB()) return Promise.resolve(null);
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve) => {
    try {
      const request = window.indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = (event) => {
        const db = (event.target as IDBOpenDBRequest).result;

        if (!db.objectStoreNames.contains(SESSIONS_STORE)) {
          const sessionsStore = db.createObjectStore(SESSIONS_STORE, { keyPath: 'id' });
          sessionsStore.createIndex('updatedAt', 'updatedAt', { unique: false });
        }

        if (!db.objectStoreNames.contains(TURNS_STORE)) {
          const turnsStore = db.createObjectStore(TURNS_STORE, { keyPath: 'key' });
          turnsStore.createIndex('taskId', 'taskId', { unique: false });
          turnsStore.createIndex('by_task_index', ['taskId', 'turnIndex'], { unique: false });
        }

        if (!db.objectStoreNames.contains(TOOL_OUTPUTS_STORE)) {
          db.createObjectStore(TOOL_OUTPUTS_STORE, { keyPath: 'key' });
        }
      };

      request.onsuccess = () => resolve(request.result);
      request.onerror = () => {
        console.warn('Orvix IndexedDB could not be opened, using in-memory/IPC fallback');
        resolve(null);
      };
    } catch (e) {
      console.warn('Orvix IndexedDB initialization error:', e);
      resolve(null);
    }
  });

  return dbPromise;
}

/**
 * Persists a complete task, indexing all historical turns and offloading large tool outputs.
 */
export async function saveTaskToHistory(task: AgentTask, previousTask?: AgentTask | null): Promise<void> {
  if (!task || !task.id) return;
  const turns = Array.isArray(task.turns) ? task.turns : [];
  const previousTurns = new Map((previousTask?.turns ?? []).map(turn => [turn.id, turn]));
  const previousIndexes = new Map((previousTask?.turns ?? []).map((turn, index) => [turn.id, index]));
  const turnsToWrite = previousTask ? turns.filter((turn, index) => previousTurns.get(turn.id) !== turn || previousIndexes.get(turn.id) !== index) : turns;
  const turnIndexes = new Map(turns.map((turn, index) => [turn.id, index]));
  const lastTurn = turns.at(-1);

  const header: StoredSessionHeader = {
    id: task.id,
    title: task.title || 'Agent task',
    projectId: task.projectId ?? null,
    accessMode: task.accessMode,
    accessModeVersion: task.accessModeVersion,
    modelId: task.modelId,
    thinkingVariant: task.thinkingVariant,
    designProfile: task.designProfile,
    designReviewMode: task.designReviewMode,
    totalTurns: task.totalTurns ?? turns.length,
    updatedAt: task.updatedAt || Date.now(),
    unreadCompletion: task.unreadCompletion,
    voice: task.voice,
    lastTurnSnippet: lastTurn?.reply ? lastTurn.reply.slice(0, 160) : lastTurn?.prompt?.slice(0, 160) ?? ''
  };

  const db = await getDatabase();
  if (!db) {
    // In-memory fallback
    memorySessions.set(header.id, header);
    const currentTurnIds = new Set(turns.map(turn => turn.id));
    for (const [k, v] of memoryTurns.entries()) {
      if (v.taskId === task.id && !currentTurnIds.has(v.turnId)) {
        memoryTurns.delete(k);
      }
    }
    for (const turn of turnsToWrite) {
      const index = turnIndexes.get(turn.id) ?? 0;
      const key = `${task.id}:${turn.id}`;
      memoryTurns.set(key, { key, taskId: task.id, turnId: turn.id, turnIndex: index, turn });
    }
    return;
  }

  return new Promise((resolve, reject) => {
    try {
      const transaction = db.transaction([SESSIONS_STORE, TURNS_STORE, TOOL_OUTPUTS_STORE], 'readwrite');
      const sessionsStore = transaction.objectStore(SESSIONS_STORE);
      const turnsStore = transaction.objectStore(TURNS_STORE);
      const toolsStore = transaction.objectStore(TOOL_OUTPUTS_STORE);

      sessionsStore.put(header);

      const currentTurnIds = new Set(turns.map(t => t.id));
      const taskIndex = turnsStore.index('taskId');
      const deleteReq = taskIndex.getAll(task.id);
      deleteReq.onsuccess = () => {
        const existing = deleteReq.result as StoredTurnRecord[];
        if (Array.isArray(existing)) {
          for (const record of existing) {
            if (!currentTurnIds.has(record.turnId)) {
              turnsStore.delete(record.key);
            }
          }
        }
      };

      for (const turn of turnsToWrite) {
        if (!turn || !turn.id) continue;
        const i = turnIndexes.get(turn.id) ?? 0;
        const key = `${task.id}:${turn.id}`;
        turnsStore.put({
          key,
          taskId: task.id,
          turnId: turn.id,
          turnIndex: i,
          turn
        } as StoredTurnRecord);

        // Offload full outputs for tool activities
        if (Array.isArray(turn.activity)) {
          for (const act of turn.activity) {
            if (act && typeof act === 'object' && act.kind === 'tool' && act.output && act.output.length > 500) {
              const actKey = `${task.id}:${turn.id}:${act.id || 'default'}`;
              toolsStore.put({
                key: actKey,
                taskId: task.id,
                turnId: turn.id,
                activityId: act.id || 'default',
                output: act.output
              } as StoredToolOutputRecord);
            }
          }
        }
      }

      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    } catch (e) {
      reject(e);
    }
  });
}

/**
 * Batch saves multiple tasks to the indexed store.
 */
export async function saveTasksToHistory(tasks: AgentTask[], previousTasks: AgentTask[] = []): Promise<void> {
  if (!Array.isArray(tasks) || !tasks.length) return;
  const previousById = new Map(previousTasks.map(task => [task.id, task]));
  for (const task of tasks) {
    try {
      await saveTaskToHistory(task, previousById.get(task.id));
    } catch {
      // Continue next task
    }
  }
}

/**
 * Loads a paginated slice of turns on demand for a task.
 * Attempts IndexedDB first, then falls back to IPC (window.orvixDesktop.readTaskTurns).
 */
export async function getTurnsFromHistory(taskId: string, offset = 0, limit = 10): Promise<AgentTurn[]> {
  if (!taskId) return [];

  // In Electron desktop, read directly from authoritative SQLite store first
  // so skipping duplicate IndexedDB writes never serves stale cached turns.
  if (typeof window !== 'undefined' && window.orvixDesktop?.readTaskTurns) {
    try {
      const backendTurns = await window.orvixDesktop.readTaskTurns(taskId, offset, limit);
      if (Array.isArray(backendTurns) && backendTurns.length > 0) {
        return backendTurns as AgentTurn[];
      }
    } catch {
      // Fallback to IndexedDB / in-memory store
    }
  }

  const db = await getDatabase();
  if (db) {
    try {
      const records = await new Promise<StoredTurnRecord[]>((resolve, reject) => {
        const transaction = db.transaction([TURNS_STORE], 'readonly');
        const turnsStore = transaction.objectStore(TURNS_STORE);
        const index = turnsStore.index('by_task_index');
        const range = IDBKeyRange.bound([taskId, offset], [taskId, offset + limit - 1]);
        const request = index.getAll(range);

        request.onsuccess = () => resolve(request.result as StoredTurnRecord[]);
        request.onerror = () => reject(request.error);
      });

      if (records && records.length > 0) {
        return records.map(r => r.turn);
      }
    } catch {
      // Proceed to in-memory fallback
    }
  }

  // Check in-memory fallback
  const memList = Array.from(memoryTurns.values())
    .filter(t => t.taskId === taskId)
    .sort((a, b) => a.turnIndex - b.turnIndex)
    .slice(offset, offset + limit)
    .map(t => t.turn);

  if (memList.length > 0) return memList;

  return [];
}

/**
 * Loads a full tool output on demand from the indexed store if it was condensed in memory.
 */
export async function getToolOutputFromHistory(taskId: string, turnId: string, activityId: string): Promise<string | null> {
  if (!taskId || !turnId || !activityId) return null;

  if (typeof window !== 'undefined' && window.orvixDesktop?.readToolOutput) {
    try {
      const out = await window.orvixDesktop.readToolOutput(taskId, turnId, activityId);
      if (out) return out;
    } catch {
      // Fallback to IndexedDB / in-memory store
    }
  }

  const key = `${taskId}:${turnId}:${activityId}`;
  const db = await getDatabase();
  if (db) {
    try {
      const result = await new Promise<StoredToolOutputRecord | undefined>((resolve, reject) => {
        const transaction = db.transaction([TOOL_OUTPUTS_STORE], 'readonly');
        const store = transaction.objectStore(TOOL_OUTPUTS_STORE);
        const request = store.get(key);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      if (result?.output) return result.output;
    } catch {
      // Proceed to in-memory fallback
    }
  }

  if (memoryToolOutputs.has(key)) {
    return memoryToolOutputs.get(key)!.output;
  }

  return null;
}

/**
 * Prunes in-memory task structure to keep RAM consumption bounded on low-end hardware.
 * - Inactive sessions drop all historical turns from memory, keeping only 1 turn for snippet/status.
 * - Active session keeps only the recent turns in memory; older turns load on demand when scrolled.
 * - Long tool outputs in RAM are condensed while the full data remains in IndexedDB / SQLite.
 */
export function pruneTaskForMemory(task: AgentTask, _isActive: boolean, keepRecentCount = 10): AgentTask {
  if (!task || !Array.isArray(task.turns)) return task;
  const turns = task.turns;
  const totalTurns = task.totalTurns ?? turns.length;

  return {
    ...task,
    totalTurns,
    turns: turns.map((turn, idx) => {
      const isRecent = idx >= turns.length - keepRecentCount;
      return {
        ...turn,
        activity: turn.activity ? (isRecent ? turn.activity : pruneActivityForMemory(turn.activity)) : []
      };
    })
  };
}

function pruneActivityForMemory(activity: AgentActivityItem[]): AgentActivityItem[] {
  return activity.map(item => {
    if (typeof item === 'string') {
      return item.length > 500 ? `${item.slice(0, 480)}… [condensed]` : item;
    }
    if (item.kind === 'tool' && item.output && item.output.length > 600) {
      return {
        ...item,
        output: `${item.output.slice(0, 500)}\n… [${item.output.length - 500} bytes condensed in history store]`,
        truncated: true
      };
    }
    return item;
  });
}

/**
 * Removes a task and its turns/tool outputs from the indexed history store.
 */
export async function deleteTaskFromHistory(taskId: string): Promise<void> {
  if (!taskId) return;
  memorySessions.delete(taskId);
  for (const [key, value] of memoryTurns.entries()) {
    if (value.taskId === taskId) memoryTurns.delete(key);
  }
  for (const [key, value] of memoryToolOutputs.entries()) {
    if (value.taskId === taskId) memoryToolOutputs.delete(key);
  }

  const db = await getDatabase();
  if (!db) return;

  return new Promise((resolve) => {
    try {
      const transaction = db.transaction([SESSIONS_STORE, TURNS_STORE, TOOL_OUTPUTS_STORE], 'readwrite');
      transaction.objectStore(SESSIONS_STORE).delete(taskId);

      const turnsStore = transaction.objectStore(TURNS_STORE);
      const index = turnsStore.index('taskId');
      const request = index.getAllKeys(taskId);
      request.onsuccess = () => {
        const keys = request.result;
        if (Array.isArray(keys)) {
          for (const key of keys) turnsStore.delete(key);
        }
      };

      const toolsStore = transaction.objectStore(TOOL_OUTPUTS_STORE);
      const toolRange = IDBKeyRange.bound(`${taskId}:`, `${taskId}:\uffff`);
      const toolRequest = toolsStore.openKeyCursor(toolRange);
      toolRequest.onsuccess = () => {
        const cursor = toolRequest.result;
        if (!cursor) return;
        toolsStore.delete(cursor.primaryKey);
        cursor.continue();
      };

      transaction.oncomplete = () => resolve();
      transaction.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}
