import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AgentTurn } from './agentTypes';

/** Returns ordered turn IDs whose prompt, reply, or error matches the query. */
export function findMatchingTurnIds(
  turns: ReadonlyArray<Pick<AgentTurn, 'id' | 'prompt' | 'reply' | 'error'>>,
  query: string,
): string[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return [];
  const matches: string[] = [];
  for (const turn of turns) {
    const prompt = (turn.prompt || '').toLowerCase();
    const reply = (turn.reply || turn.error || '').toLowerCase();
    if (prompt.includes(normalized) || reply.includes(normalized)) {
      matches.push(turn.id);
    }
  }
  return matches;
}

/** Manages in-thread search state locally inside AgentThread without re-rendering AgentDashboard. */
export function useAgentThreadSearch({
  activeTaskId,
  turns,
  openSignal = 0,
  onNavigateTurn,
}: {
  activeTaskId: string | null;
  turns: ReadonlyArray<AgentTurn>;
  openSignal?: number;
  onNavigateTurn: (turnId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const [focusNonce, setFocusNonce] = useState(0);
  const [jumpNonce, setJumpNonce] = useState(0);

  const turnsLengthRef = useRef(turns.length);
  turnsLengthRef.current = turns.length;
  const navigateRef = useRef(onNavigateTurn);
  navigateRef.current = onNavigateTurn;
  const lastSignalRef = useRef(openSignal);

  useEffect(() => {
    setOpen(false);
    setQuery('');
    setIndex(0);
  }, [activeTaskId]);

  useEffect(() => {
    if (openSignal <= 0 || openSignal === lastSignalRef.current) return;
    lastSignalRef.current = openSignal;
    if (turnsLengthRef.current === 0) return;
    setOpen(true);
    setFocusNonce(n => n + 1);
  }, [openSignal]);

  const matchIds = useMemo(() => findMatchingTurnIds(turns, query), [turns, query]);
  const matchSet = useMemo(() => new Set(matchIds), [matchIds]);
  const activePos = matchIds.length > 0
    ? ((index % matchIds.length) + matchIds.length) % matchIds.length
    : 0;
  const activeTurnId = matchIds[activePos] ?? null;

  useEffect(() => {
    if (!open || !activeTurnId) return;
    navigateRef.current(activeTurnId);
  }, [open, activeTurnId, activePos, jumpNonce]);

  const setSearchQuery = useCallback((value: string) => {
    setQuery(value);
    setIndex(0);
  }, []);

  const stepMatch = useCallback((delta: 1 | -1) => {
    setIndex(prev => prev + delta);
    setJumpNonce(n => n + 1);
  }, []);

  const closeSearch = useCallback(() => {
    setOpen(false);
    setQuery('');
    setIndex(0);
  }, []);

  return {
    open,
    query,
    focusNonce,
    matchCount: matchIds.length,
    activePos,
    matchSet,
    activeTurnId,
    setSearchQuery,
    stepMatch,
    closeSearch,
  };
}
