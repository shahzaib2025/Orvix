import type { AgentEvent } from '../desktop';
import { appendActivityItem, compactActivityText, isEditTool, replaceActivityItem } from './agentActivityBounds';
import { redactApiKeys } from './agentSecrets';
import type { AgentActivityItem, AgentProgressActivity, AgentToolActivity } from './AgentActivityTimeline';

export type SubagentLiveEntry = {
  activity: AgentActivityItem[];
  streamText: string;
  updatedAt: number;
};

export const MAX_SUBAGENT_LIVE_ENTRIES = 16;

export type SubagentLiveStore = {
  subscribe: (subagentId: string, listener: () => void) => () => void;
  getSnapshot: (subagentId: string | undefined) => SubagentLiveEntry | undefined;
  setTrace: (subagentId: string, entry: SubagentLiveEntry) => void;
  applyEvent: (event: AgentEvent) => void;
  prune: (keepIds?: ReadonlySet<string>) => number;
};

/** External store isolating 20Hz subagent token/tool deltas from parent dashboard renders. */
export function createSubagentLiveStore(maxEntries = MAX_SUBAGENT_LIVE_ENTRIES): SubagentLiveStore {
  const entries = new Map<string, SubagentLiveEntry>();
  const listeners = new Map<string, Set<() => void>>();
  const dirtyIds = new Set<string>();
  let flushHandle: number | null = null;
  let lastFlushAt = 0;

  const hasListeners = (id: string) => (listeners.get(id)?.size ?? 0) > 0;

  const trimOverflow = (keepIds?: ReadonlySet<string>, protectedId?: string) => {
    let removed = 0;
    if (entries.size <= maxEntries) return removed;
    for (const id of Array.from(entries.keys())) {
      if (entries.size <= maxEntries) break;
      if (id === protectedId || hasListeners(id) || keepIds?.has(id)) continue;
      entries.delete(id);
      dirtyIds.delete(id);
      removed += 1;
    }
    if (entries.size <= maxEntries) return removed;
    for (const id of Array.from(entries.keys())) {
      if (entries.size <= maxEntries) break;
      if (id === protectedId || hasListeners(id)) continue;
      entries.delete(id);
      dirtyIds.delete(id);
      removed += 1;
    }
    return removed;
  };

  const touchEntry = (id: string, entry: SubagentLiveEntry) => {
    entries.delete(id);
    entries.set(id, entry);
    trimOverflow(undefined, id);
  };

  const emitFor = (id: string) => {
    const subs = listeners.get(id);
    if (!subs) return;
    for (const listener of subs) listener();
  };

  const flush = () => {
    if (flushHandle !== null) {
      if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(flushHandle);
      clearTimeout(flushHandle);
      flushHandle = null;
    }
    lastFlushAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const pending = Array.from(dirtyIds);
    dirtyIds.clear();
    for (const id of pending) emitFor(id);
  };

  const scheduleFlush = () => {
    if (flushHandle !== null) return;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const elapsed = now - lastFlushAt;
    const flushDelay = 50;
    const hidden = typeof document !== 'undefined' && document.hidden;

    if (hidden) {
      flushHandle = window.setTimeout(flush, flushDelay) as unknown as number;
      return;
    }

    if (elapsed >= flushDelay) {
      flushHandle = requestAnimationFrame(flush);
    } else {
      flushHandle = window.setTimeout(() => {
        flushHandle = requestAnimationFrame(flush);
      }, flushDelay - elapsed) as unknown as number;
    }
  };

  const update = (childId: string, updater: (current: SubagentLiveEntry) => SubagentLiveEntry) => {
    const current = entries.get(childId) ?? { activity: [], streamText: '', updatedAt: 0 };
    touchEntry(childId, updater(current));
    dirtyIds.add(childId);
    scheduleFlush();
  };

  return {
    subscribe(subagentId, listener) {
      let subs = listeners.get(subagentId);
      if (!subs) {
        subs = new Set();
        listeners.set(subagentId, subs);
      }
      subs.add(listener);
      return () => {
        subs!.delete(listener);
        if (subs!.size === 0) listeners.delete(subagentId);
      };
    },
    getSnapshot(subagentId) {
      return subagentId ? entries.get(subagentId) : undefined;
    },
    setTrace(subagentId, entry) {
      touchEntry(subagentId, entry);
      emitFor(subagentId);
    },
    prune(keepIds) {
      let removed = 0;
      if (keepIds) {
        for (const id of Array.from(entries.keys())) {
          if (keepIds.has(id) || hasListeners(id)) continue;
          entries.delete(id);
          dirtyIds.delete(id);
          removed += 1;
        }
      }
      removed += trimOverflow(keepIds);
      return removed;
    },
    applyEvent(event) {
      update(event.taskId, current => {
        let activity = current.activity;
        let streamText = current.streamText;

        if (event.type === 'stream') {
          if (event.phase === 'reset') streamText = '';
          else if (event.phase === 'delta' && event.delta) {
            streamText = `${streamText}${event.delta}`.slice(-60000);
          }
        } else if (event.type === 'activity') {
          const message = event.message?.trim();
          if (message) activity = appendActivityItem(activity, message);
        } else if (event.type === 'model_progress' && event.progressId && event.progressKind && event.progressKind !== 'waiting') {
          const index = activity.findIndex(item => typeof item !== 'string' && item.kind === 'progress' && item.id === event.progressId);
          const previous = index >= 0 ? activity[index] as AgentProgressActivity : null;
          if (event.phase === 'remove') {
            if (previous?.status === 'running') {
              activity = replaceActivityItem(activity, index, {
                ...previous,
                status: 'completed',
                durationMs: previous.durationMs ?? Math.max(0, Date.now() - previous.startedAt),
              });
            }
          } else if (event.phase === 'delta' || event.text !== undefined) {
            const text = event.phase === 'delta'
              ? `${previous?.text ?? ''}${redactApiKeys(event.text ?? '')}`.slice(0, 16000)
              : redactApiKeys(event.text ?? previous?.text ?? '').slice(0, 16000);
            const startedAt = previous?.startedAt ?? Date.now();
            const completed = event.phase === 'complete' || event.phase === 'update';
            const progress: AgentProgressActivity = {
              kind: 'progress',
              id: event.progressId,
              category: event.progressKind,
              providerId: event.providerId ?? previous?.providerId ?? 'provider',
              providerLabel: event.providerLabel ?? previous?.providerLabel ?? 'Provider',
              modelId: event.modelId ?? previous?.modelId ?? '',
              text,
              status: completed ? 'completed' : 'running',
              startedAt,
              durationMs: completed ? event.durationMs ?? Math.max(0, Date.now() - startedAt) : previous?.durationMs,
            };
            activity = replaceActivityItem(activity, index, progress);
          }
        } else if (event.type === 'tool' && event.callId && event.name) {
          const index = activity.findIndex(item => typeof item !== 'string' && item.kind === 'tool' && item.id === event.callId);
          const previous = index >= 0 ? activity[index] as AgentToolActivity : null;
          const input = event.input !== undefined
            ? (isEditTool(event.name)
              ? (typeof event.input === 'string' ? event.input : JSON.stringify(event.input, null, 2))
              : compactActivityText(event.input, 8000) ?? '')
            : previous?.input;
          const tool: AgentToolActivity = {
            kind: 'tool',
            id: event.callId,
            name: event.name,
            detail: event.detail ?? previous?.detail ?? '',
            input,
            startedAt: event.startedAt ?? previous?.startedAt ?? Date.now(),
            durationMs: event.durationMs ?? previous?.durationMs,
            taskId: event.taskId,
            requestId: event.requestId,
            evidenceId: event.evidenceId ?? previous?.evidenceId,
            output: event.output !== undefined ? event.output : previous?.output,
            failed: event.failed ?? previous?.failed,
            truncated: event.truncated ?? previous?.truncated,
            reviewImages: event.reviewImages ?? previous?.reviewImages,
            status: event.phase === 'completed' ? 'completed' : 'running',
          };
          activity = replaceActivityItem(activity, index, tool);
        }

        return { activity, streamText, updatedAt: Date.now() };
      });
    },
  };
}
