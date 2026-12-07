import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AgentEvent, AgentSubagentRecord, AgentSubagentSession, AgentSwarmBoard } from '../desktop';
import type { AgentActivityItem } from './AgentActivityTimeline';
import { createSubagentLiveStore } from './subagentLiveStore';

/** Encapsulates subagent records, Swarm Board state, lifecycle controls, polling, and isolated live streaming. */
export function useSubagentController(activeTaskId: string | null) {
  const [subagentsByTask, setSubagentsByTask] = useState<Record<string, AgentSubagentRecord[]>>({});
  const [swarmBoardsByTask, setSwarmBoardsByTask] = useState<Record<string, AgentSwarmBoard | null>>({});
  const [swarmLoading, setSwarmLoading] = useState(false);
  const [swarmError, setSwarmError] = useState<string | null>(null);
  const [activeSubagentId, setActiveSubagentId] = useState<string | null>(null);
  const [activeSubagentRecord, setActiveSubagentRecord] = useState<AgentSubagentRecord | null>(null);
  const [activeSubagentSession, setActiveSubagentSession] = useState<AgentSubagentSession['session'] | null>(null);
  const [subagentLoading, setSubagentLoading] = useState(false);
  const [subagentError, setSubagentError] = useState<string | null>(null);
  const subagentIdsRef = useRef<Set<string>>(new Set());
  const subagentLiveStore = useMemo(() => createSubagentLiveStore(), []);

  const taskSubagents = useMemo(
    () => (activeTaskId ? subagentsByTask[activeTaskId] ?? [] : []),
    [activeTaskId, subagentsByTask],
  );
  const activeSwarmBoard = useMemo(
    () => (activeTaskId ? swarmBoardsByTask[activeTaskId] ?? null : null),
    [activeTaskId, swarmBoardsByTask],
  );
  const activeSubagent = useMemo(
    () =>
      activeSubagentRecord && activeSubagentId === activeSubagentRecord.id
        ? activeSubagentRecord
        : taskSubagents.find(item => item.id === activeSubagentId) ?? null,
    [activeSubagentRecord, activeSubagentId, taskSubagents],
  );
  const activeSubagentIndex = useMemo(
    () => (activeSubagent ? taskSubagents.findIndex(item => item.id === activeSubagent.id) : -1),
    [activeSubagent, taskSubagents],
  );

  const refreshSubagents = useCallback(async (taskId: string | null) => {
    if (!taskId || !window.orvixDesktop?.getAgentSubagents) return;
    try {
      const records = await window.orvixDesktop.getAgentSubagents(taskId);
      const nextList = Array.isArray(records) ? records : [];
      for (const item of nextList) subagentIdsRef.current.add(item.id);
      setSubagentsByTask(current => ({ ...current, [taskId]: nextList }));
      setActiveSubagentRecord(current =>
        current && nextList.some(item => item.id === current.id)
          ? nextList.find(item => item.id === current.id) ?? current
          : current,
      );
    } catch {
      /* Subagent metadata is supplemental until the next event. */
    }
  }, []);

  const refreshSwarmBoard = useCallback(async (taskId: string | null) => {
    if (!taskId || !window.orvixDesktop?.getAgentSwarmBoard) return;
    setSwarmLoading(true);
    try {
      const board = await window.orvixDesktop.getAgentSwarmBoard(taskId);
      setSwarmBoardsByTask(current => ({ ...current, [taskId]: board ?? null }));
      setSwarmError(null);
    } catch (error) {
      setSwarmError(error instanceof Error ? error.message : String(error));
    } finally {
      setSwarmLoading(false);
    }
  }, []);

  const postToSwarmBoard = useCallback(
    async (message: string) => {
      if (!activeTaskId || !window.orvixDesktop?.postToAgentSwarmBoard) return;
      setSwarmError(null);
      try {
        const res = await window.orvixDesktop.postToAgentSwarmBoard(activeTaskId, message);
        if (res?.board !== undefined) {
          setSwarmBoardsByTask(current => ({ ...current, [activeTaskId]: res.board }));
        }
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        setSwarmError(msg);
        throw error;
      }
    },
    [activeTaskId],
  );

  const actOnSwarmWorker = useCallback(
    async (name: string, action: 'kill' | 'merge' | 'switch_model' | 'resume', payload?: { modelId?: string }) => {
      if (!activeTaskId || !window.orvixDesktop?.actOnAgentSwarmWorker) return;
      setSwarmError(null);
      try {
        const res = await window.orvixDesktop.actOnAgentSwarmWorker(activeTaskId, name, action, payload);
        const nextBoard = res && typeof res === 'object' && 'board' in res ? res.board : (res as AgentSwarmBoard | null);
        if (nextBoard) {
          setSwarmBoardsByTask(current => ({ ...current, [activeTaskId]: nextBoard }));
        } else {
          void refreshSwarmBoard(activeTaskId);
        }
        void refreshSubagents(activeTaskId);
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        setSwarmError(msg);
        throw error;
      }
    },
    [activeTaskId, refreshSubagents, refreshSwarmBoard],
  );

  const loadSubagentSession = useCallback(
    async (taskId: string, childId: string) => {
      if (!window.orvixDesktop?.getAgentSubagentSession) return;
      setSubagentLoading(true);
      setSubagentError(null);
      try {
        const value = await window.orvixDesktop.getAgentSubagentSession(taskId, childId);
        subagentIdsRef.current.add(value.record.id);
        setActiveSubagentRecord(value.record);
        setActiveSubagentSession(value.session);
        if (
          value.trace &&
          Array.isArray(value.trace.activity) &&
          value.trace.activity.length &&
          !subagentLiveStore.getSnapshot(childId)?.activity.length
        ) {
          subagentLiveStore.setTrace(childId, {
            activity: value.trace.activity as AgentActivityItem[],
            streamText: value.trace.streamText ?? '',
            updatedAt: value.trace.updatedAt ?? Date.now(),
          });
        }
        setSubagentsByTask(current => {
          const list = current[taskId] ?? [];
          const next = list.some(item => item.id === value.record.id)
            ? list.map(item => (item.id === value.record.id ? value.record : item))
            : [...list, value.record];
          return { ...current, [taskId]: next };
        });
      } catch (error) {
        setSubagentError(error instanceof Error ? error.message : String(error));
      } finally {
        setSubagentLoading(false);
      }
    },
    [subagentLiveStore],
  );

  const openSubagent = useCallback(
    (record: AgentSubagentRecord) => {
      setActiveSubagentId(record.id);
      setActiveSubagentRecord(record);
      setActiveSubagentSession(null);
      setSubagentError(null);
      void loadSubagentSession(record.parentTaskId, record.id);
    },
    [loadSubagentSession],
  );

  const closeSubagent = useCallback(() => {
    setActiveSubagentId(null);
    setActiveSubagentRecord(null);
    setActiveSubagentSession(null);
    setSubagentError(null);
    setSubagentLoading(false);
  }, []);

  const cancelActiveSubagent = useCallback(async () => {
    if (!activeSubagent || !window.orvixDesktop?.cancelAgentSubagent) return;
    try {
      const record = await window.orvixDesktop.cancelAgentSubagent(activeSubagent.parentTaskId, activeSubagent.id);
      setActiveSubagentRecord(record);
      setSubagentsByTask(current => {
        const list = current[record.parentTaskId] ?? [];
        return { ...current, [record.parentTaskId]: list.map(item => (item.id === record.id ? record : item)) };
      });
    } catch (error) {
      setSubagentError(error instanceof Error ? error.message : String(error));
    }
  }, [activeSubagent]);

  const resumeActiveSubagent = useCallback(async () => {
    if (!activeSubagent || !window.orvixDesktop?.resumeAgentSubagent) return;
    setSubagentError(null);
    try {
      const record = await window.orvixDesktop.resumeAgentSubagent(activeSubagent.parentTaskId, activeSubagent.id);
      setActiveSubagentRecord(record);
      setSubagentsByTask(current => {
        const list = current[record.parentTaskId] ?? [];
        return { ...current, [record.parentTaskId]: list.map(item => (item.id === record.id ? record : item)) };
      });
    } catch (error) {
      setSubagentError(error instanceof Error ? error.message : String(error));
    }
  }, [activeSubagent]);

  const mergeActiveSubagent = useCallback(async () => {
    if (!activeSubagent || !window.orvixDesktop?.mergeAgentSubagent) return;
    setSubagentError(null);
    try {
      const value = await window.orvixDesktop.mergeAgentSubagent(activeSubagent.parentTaskId, activeSubagent.id);
      setActiveSubagentRecord(value.record);
      setSubagentsByTask(current => {
        const list = current[value.record.parentTaskId] ?? [];
        return {
          ...current,
          [value.record.parentTaskId]: list.map(item => (item.id === value.record.id ? value.record : item)),
        };
      });
      if (value.merge?.status === 'conflict') {
        setSubagentError('Isolated changes conflict with the source workspace. Nothing was written.');
      } else if (value.merge?.status === 'failed') {
        setSubagentError(value.merge.error || 'The isolated changes could not be merged.');
      }
    } catch (error) {
      setSubagentError(error instanceof Error ? error.message : String(error));
    }
  }, [activeSubagent]);

  useEffect(() => {
    setActiveSubagentId(null);
    setActiveSubagentRecord(null);
    setActiveSubagentSession(null);
    setSubagentError(null);
  }, [activeTaskId]);

  useEffect(() => {
    if (!activeTaskId) return;
    void refreshSubagents(activeTaskId);
    void refreshSwarmBoard(activeTaskId);
  }, [activeTaskId, refreshSubagents, refreshSwarmBoard]);

  useEffect(() => {
    if (!activeSubagent || !activeTaskId) return;
    void loadSubagentSession(activeTaskId, activeSubagent.id);
  }, [activeSubagent?.id, activeSubagent?.status, activeTaskId, loadSubagentSession]);

  useEffect(() => {
    if (!activeSubagent || activeSubagent.status !== 'running' || !activeTaskId) return;
    const tick = () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      void loadSubagentSession(activeTaskId, activeSubagent.id);
    };
    const timer = window.setInterval(tick, 2500);
    const onVisibility = () => {
      if (typeof document !== 'undefined' && !document.hidden) tick();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [activeSubagent?.id, activeSubagent?.status, activeTaskId, loadSubagentSession]);

  useEffect(() => {
    const keepIds = new Set<string>();
    if (activeSubagentId) keepIds.add(activeSubagentId);
    for (const list of Object.values(subagentsByTask)) {
      for (const record of list) {
        subagentIdsRef.current.add(record.id);
        if (record.status === 'running' || record.status === 'queued') {
          keepIds.add(record.id);
        }
      }
    }
    subagentLiveStore.prune(keepIds);
  }, [activeSubagentId, activeTaskId, subagentsByTask, subagentLiveStore]);

  const handleSubagentRecordEvent = useCallback((record: AgentSubagentRecord) => {
    subagentIdsRef.current.add(record.id);
    setSubagentsByTask(current => {
      const list = current[record.parentTaskId] ?? [];
      const next = list.some(item => item.id === record.id)
        ? list.map(item => (item.id === record.id ? record : item))
        : [...list, record];
      return { ...current, [record.parentTaskId]: next };
    });
    setActiveSubagentRecord(current => (current?.id === record.id ? record : current));
  }, []);

  const handleSubagentLiveEvent = useCallback(
    (event: AgentEvent) => {
      subagentLiveStore.applyEvent(event);
    },
    [subagentLiveStore],
  );

  const handleSwarmBoardEvent = useCallback((board: AgentSwarmBoard) => {
    if (!board?.taskId) return;
    setSwarmBoardsByTask(current => ({ ...current, [board.taskId]: board }));
  }, []);

  return {
    subagentsByTask,
    swarmBoardsByTask,
    activeSwarmBoard,
    swarmLoading,
    swarmError,
    activeSubagentId,
    activeSubagent,
    activeSubagentSession,
    activeSubagentIndex,
    taskSubagents,
    subagentLoading,
    subagentError,
    subagentIdsRef,
    subagentLiveStore,
    openSubagent,
    closeSubagent,
    cancelActiveSubagent,
    resumeActiveSubagent,
    mergeActiveSubagent,
    refreshSubagents,
    refreshSwarmBoard,
    postToSwarmBoard,
    actOnSwarmWorker,
    loadSubagentSession,
    handleSubagentRecordEvent,
    handleSubagentLiveEvent,
    handleSwarmBoardEvent,
  };
}
