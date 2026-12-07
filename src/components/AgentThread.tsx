import { memo, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { ArrowDown, ArrowUp, ChevronDown, ChevronUp, Paperclip, RotateCcw, Search, X } from 'lucide-react';
import { AgentActivityTimeline, AgentTurnStatus, type AgentActivityItem, type AgentFileLineChange, type AgentProgressActivity, type AgentToolActivity, type FileReadTarget } from './AgentActivityTimeline';
import { isEditTool, replaceActivityItem } from './agentActivityBounds';
import { isShellToolName, type ShellCommandItem } from './shellCommands';
import AgentApprovalDialog from './AgentApprovalDialog';
import AgentChangesPopover from './AgentChangesPopover';
import AgentClarification from './AgentClarification';
import AgentCompletionCard from './AgentCompletionCard';
import { ReplyActions, UserMessageCopy } from './AgentMessageCopy';
import AgentMessageNavigator from './AgentMessageNavigator';
import AgentReport from './AgentReport';
import AgentUserFormatted from './AgentUserFormatted';
import { getTurnImageThumbs, isImageAttachmentName } from './agentTurnMedia';
import { turnReportForPresentation } from './agentTaskPresentation';
import type { DesignOptionsPresentationResult } from './designOptionsPresentation';
import { TIMELINE_PRESETS, useTimelinePreferences, type TimelinePreferences } from './timelinePreferences';
import type { AgentApprovalRequest } from '../desktop';
import type { Change } from './AgentChanges';
import { runPhaseMessage, type AgentTurn } from './agentTypes';
import { useAgentThreadSearch } from './useAgentThreadSearch';

export type LiveProgressOverlayEntry = {
  progress: AgentProgressActivity;
  textDelta: string;
};

export type LiveTurnOverlaySnapshot = {
  streamText?: string;
  progress?: Record<string, LiveProgressOverlayEntry>;
  tools?: Record<string, Partial<AgentToolActivity>>;
};

export type LiveTurnOverlayStore = {
  subscribe: (key: string, listener: () => void) => () => void;
  getSnapshot: (key: string) => LiveTurnOverlaySnapshot | undefined;
};

const EMPTY_LIVE_SUBSCRIBE = () => () => {};
const NOOP_LIVE_SNAPSHOT = () => undefined;

export function mergeProgressActivity(
  baseActivity: AgentActivityItem[],
  entries: LiveProgressOverlayEntry[],
): AgentActivityItem[] {
  if (!entries.length) return baseActivity;
  let next = baseActivity;
  for (const item of entries) {
    const idx = next.findIndex(act => typeof act !== 'string' && act.kind === 'progress' && act.id === item.progress.id);
    if (idx >= 0) {
      const existing = next[idx] as AgentProgressActivity;
      const mergedText = `${existing.text ?? ''}${item.textDelta}`.slice(0, 16000);
      next = replaceActivityItem(next, idx, {
        ...existing,
        text: mergedText,
        providerId: item.progress.providerId || existing.providerId,
        providerLabel: item.progress.providerLabel || existing.providerLabel,
        modelId: item.progress.modelId || existing.modelId,
        status: existing.status === 'completed' ? 'completed' : item.progress.status,
        startedAt: existing.startedAt ?? item.progress.startedAt,
      });
    } else {
      next = replaceActivityItem(next, -1, {
        ...item.progress,
        text: item.textDelta.slice(0, 16000),
      });
    }
  }
  return next;
}

const TurnTimelineDetails = memo(function TurnTimelineDetails({
  taskId,
  turnId,
  baseActivity,
  pending,
  fileChanges,
  windowActivity,
  modelName,
  keyCheck,
  liveStore,
  preferences,
  onOpenDesignOptionPreview,
  onOpenLivePreview,
  onApplyDesignOption,
  onOpenFileRead,
  onOpenShellCommand,
}: {
  taskId: string;
  turnId: string;
  baseActivity: AgentActivityItem[];
  pending: boolean;
  fileChanges: AgentFileLineChange[];
  windowActivity: boolean;
  modelName?: string;
  keyCheck?: boolean;
  liveStore?: LiveTurnOverlayStore;
  preferences?: TimelinePreferences;
  onOpenDesignOptionPreview?: (choices: DesignOptionsPresentationResult, option: 'A' | 'B') => void;
  onOpenLivePreview?: (targetDir?: string, previewUrl?: string) => void;
  onApplyDesignOption?: (label: 'A' | 'B', title?: string) => void;
  onOpenFileRead?: (target: FileReadTarget) => void;
  onOpenShellCommand?: (target: ShellCommandItem | { callId: string; turnId?: string }) => void;
}) {
  const key = `${taskId}:${turnId}`;
  const live = useSyncExternalStore(
    useCallback(
      (listener: () => void) => (pending && liveStore ? liveStore.subscribe(key, listener) : EMPTY_LIVE_SUBSCRIBE()),
      [pending, liveStore, key],
    ),
    () => (pending && liveStore ? liveStore.getSnapshot(key) : NOOP_LIVE_SNAPSHOT()),
  );

  const items = useMemo(() => {
    if (!pending || !live) return baseActivity;
    const progressEntries = live.progress ? Object.values(live.progress) : [];
    const hasTools = Boolean(live.tools && Object.keys(live.tools).length > 0);
    if (!progressEntries.length && !hasTools) return baseActivity;
    let next = baseActivity;
    if (hasTools && live.tools) {
      let modified = false;
      const mapped = next.map(item => {
        if (typeof item === 'string' || item.kind !== 'tool') return item;
        const patch = live.tools![item.id];
        if (!patch || item.status === 'completed') return item;
        if (onOpenShellCommand && isShellToolName(item.name)) {
          // Live stdout/stderr streams in AgentTerminalArtifact via liveStore;
          // omit patch.output here so chat rows only update on non-output fields.
          const { output: _omitOutput, ...rest } = patch;
          const nextKeys = Object.keys(rest) as Array<keyof typeof rest>;
          const changed = nextKeys.some(k => rest[k] !== (item as Record<string, unknown>)[k as string]);
          if (!changed) return item;
          modified = true;
          return { ...item, ...rest } as AgentToolActivity;
        }
        modified = true;
        return { ...item, ...patch } as AgentToolActivity;
      });
      if (modified) next = mapped;
    }
    if (progressEntries.length) {
      next = mergeProgressActivity(next, progressEntries);
    }
    return next;
  }, [baseActivity, pending, live, onOpenShellCommand]);

  const streamText = pending ? live?.streamText : undefined;

  return (
    <>
      <AgentActivityTimeline
        items={items}
        pending={pending}
        streamText={streamText}
        fileChanges={fileChanges}
        windowActivity={windowActivity}
        preferences={preferences}
        onOpenDesignOptionPreview={onOpenDesignOptionPreview}
        onOpenLivePreview={onOpenLivePreview}
        onApplyDesignOption={onApplyDesignOption}
        onOpenFileRead={onOpenFileRead}
        onOpenShellCommand={onOpenShellCommand}
      />
      {pending && !items.length && !streamText && (
        <p className="agent-working-copy">{keyCheck ? 'Checking API access…' : `Working with ${modelName ?? 'OpenCode'}…`}</p>
      )}
    </>
  );
});

function turnActivitySummaryHint(activity?: AgentActivityItem[]): string {
  if (!activity?.length) return '';
  let reads = 0;
  let edits = 0;
  let commands = 0;
  let tools = 0;
  for (const item of activity) {
    if (typeof item === 'string' || item.kind !== 'tool') continue;
    tools++;
    if (isEditTool(item.name)) edits++;
    else if (['bash', 'shell', 'execute_command', 'run_computer_command', 'run_command'].includes(item.name)) commands++;
    else if (
      item.name.includes('read') ||
      item.name === 'grep' ||
      item.name === 'glob' ||
      item.name === 'search_files' ||
      item.name === 'search_content'
    ) {
      reads++;
    }
  }
  const parts: string[] = [];
  if (reads > 0) parts.push(`${reads} inspected`);
  if (edits > 0) parts.push(`${edits} edit${edits === 1 ? '' : 's'}`);
  if (commands > 0) parts.push(`${commands} cmd${commands === 1 ? '' : 's'}`);
  if (!parts.length && tools > 0) parts.push(`${tools} step${tools === 1 ? '' : 's'}`);
  return parts.join(', ');
}

export const AgentTurnItem = memo(function AgentTurnItem({
  taskId,
  turn,
  displayPrompt,
  turnIndex,
  isHistorical,
  isLatestTurn,
  isTaskRunning,
  visible,
  checkpointRecoveryReason,
  checkpointSafe,
  checkpointMatch,
  liveStore,
  modelName,
  onOpenDesignOptionPreview,
  onOpenLivePreview,
  onOpenFilePreview,
  onOpenFileRead,
  onOpenShellCommand,
  onOpenTurnChanges,
  onApprove,
  onRetryTurn,
  onApplyDesignOption,
  onRewindTurn,
  isSearchMatch = false,
  isSearchActive = false,
}: {
  taskId: string;
  turn: AgentTurn;
  displayPrompt?: string;
  turnIndex?: number;
  isHistorical: boolean;
  isLatestTurn: boolean;
  isTaskRunning: boolean;
  visible: boolean;
  checkpointRecoveryReason?: string;
  checkpointSafe?: boolean;
  checkpointMatch?: boolean;
  liveStore?: LiveTurnOverlayStore;
  modelName?: string;
  onOpenDesignOptionPreview: (choices: DesignOptionsPresentationResult, option: 'A' | 'B', turnId: string) => void;
  onOpenLivePreview?: (targetDir?: string, previewUrl?: string) => void;
  onOpenFilePreview: (file: string) => void;
  onOpenFileRead?: (target: FileReadTarget) => void;
  onOpenShellCommand?: (target: ShellCommandItem | { callId: string; turnId?: string }) => void;
  onOpenTurnChanges: (turnId: string, file?: string) => void;
  onApprove: (prompt?: string) => void;
  onRetryTurn: (turn: AgentTurn) => void;
  onApplyDesignOption?: (label: 'A' | 'B', title?: string) => void;
  onRewindTurn?: (turnId: string) => void;
  isSearchMatch?: boolean;
  isSearchActive?: boolean;
}) {
  const turnReport = useMemo(() => turnReportForPresentation(turn), [turn]);
  const promptText = displayPrompt ?? turn.prompt;
  const imageThumbs = useMemo(() => getTurnImageThumbs(turn.id), [turn.id, turn.attachments.length]);
  const shownImageNames = useMemo(() => new Set(imageThumbs.map(thumb => thumb.name)), [imageThumbs]);
  const fileChips = useMemo(
    () => turn.attachments.filter(name => !shownImageNames.has(name) || !isImageAttachmentName(name)),
    [turn.attachments, shownImageNames],
  );
  const fileChanges = useMemo(() => turnReport?.changes ?? [], [turnReport]);
  const localFiles = useMemo(
    () => turnReport?.changes.filter(change => !change.directory && change.kind !== 'deleted').map(change => change.path) ?? [],
    [turnReport],
  );
  const phaseMessage = turn.runState?.phase ? runPhaseMessage(turn.runState.phase) : '';

  const globalTimelinePrefs = useTimelinePreferences();
  const [turnVerboseOverride, setTurnVerboseOverride] = useState(false);
  const effectiveTimelinePrefs = turnVerboseOverride ? TIMELINE_PRESETS.detailed : globalTimelinePrefs;
  const streamedPendingRef = useRef(turn.status === 'pending');
  if (turn.status === 'pending') streamedPendingRef.current = true;
  const settledFromStream = turn.status !== 'pending' && streamedPendingRef.current;

  const activitySummaryHint = useMemo(() => turnActivitySummaryHint(turn.activity), [turn.activity]);

  const toggleTurnVerbose = useCallback(() => {
    setTurnVerboseOverride(prev => !prev);
  }, []);

  const handleOpenDesignOptionPreview = useCallback(
    (choices: DesignOptionsPresentationResult, option: 'A' | 'B') => {
      onOpenDesignOptionPreview(choices, option, turn.id);
    },
    [onOpenDesignOptionPreview, turn.id],
  );

  const handleOpenFile = useCallback(
    (file?: string) => {
      if (!file) {
        onOpenTurnChanges(turn.id);
        return;
      }
      const change = turnReport?.changes.find(item => item.path === file);
      if (change?.directory || change?.kind === 'deleted') onOpenTurnChanges(turn.id, file);
      else onOpenFilePreview(file);
    },
    [onOpenTurnChanges, onOpenFilePreview, turn.id, turnReport],
  );

  const handleRetry = useCallback(() => {
    onRetryTurn(turn);
  }, [onRetryTurn, turn]);

  const handleApprove = useCallback(() => {
    onApprove('approved');
  }, [onApprove]);

  return (
    <article
      className={`agent-turn${isHistorical ? ' is-historical' : ''}${turn.status === 'pending' ? ' is-pending' : ''}${isSearchMatch ? ' is-search-match' : ''}${isSearchActive ? ' is-search-active' : ''}`}
      key={turn.id}
      data-agent-message-id={turn.id}
      style={{ '--turn-index': turnIndex ?? 0 } as CSSProperties}
    >
      <div className="agent-user-message">
        {imageThumbs.length > 0 && (
          <div className="agent-user-images" aria-label="Attached images">
            {imageThumbs.map(thumb => (
              <img key={thumb.name} src={thumb.url} alt={thumb.name} title={thumb.name} loading="lazy" />
            ))}
          </div>
        )}
        <div className="agent-user-bubble">
          {promptText && <AgentUserFormatted text={promptText} />}
          {fileChips.length > 0 && (
            <div className="agent-message-files">
              {fileChips.map(name => (
                <span key={name}>
                  <Paperclip size={12} />
                  {name}
                </span>
              ))}
            </div>
          )}
        </div>
        {(promptText || (!turn.keyCheck && turn.status !== 'pending' && onRewindTurn)) && (
          <UserMessageCopy
            text={promptText}
            createdAt={turn.createdAt}
            onRewind={!turn.keyCheck && turn.status !== 'pending' && onRewindTurn ? () => onRewindTurn(turn.id) : undefined}
            rewindDisabled={isTaskRunning}
            rewindLabel={
              turn.preTurnCheckpointId || turn.turnReport?.checkpointId
                ? 'Undo to before this prompt (files & chat)'
                : 'Undo to before this prompt'
            }
          />
        )}
      </div>
      <AgentTurnStatus
        visible={visible}
        startedAt={turn.runStartedAt ?? turn.createdAt}
        completedAt={turn.completedAt}
        status={turn.status}
        turnId={turn.id}
        hasDetails={Boolean(turn.activity?.length) || turn.status === 'pending'}
        defaultExpanded={turnVerboseOverride ? true : undefined}
        preferences={effectiveTimelinePrefs}
        summaryHint={activitySummaryHint || undefined}
        turnVerboseOverride={turnVerboseOverride}
        onToggleTurnVerbose={toggleTurnVerbose}
      >
        <TurnTimelineDetails
          taskId={taskId}
          turnId={turn.id}
          baseActivity={turn.activity ?? []}
          pending={turn.status === 'pending'}
          fileChanges={fileChanges}
          windowActivity={isHistorical && turn.status !== 'pending'}
          modelName={modelName}
          keyCheck={turn.keyCheck}
          liveStore={turn.status === 'pending' ? liveStore : undefined}
          preferences={effectiveTimelinePrefs}
          onOpenDesignOptionPreview={handleOpenDesignOptionPreview}
          onOpenLivePreview={onOpenLivePreview}
          onApplyDesignOption={onApplyDesignOption}
          onOpenFileRead={onOpenFileRead}
          onOpenShellCommand={onOpenShellCommand}
        />
      </AgentTurnStatus>
      {turn.status === 'pending' && turn.runState && phaseMessage && !/remaining actions require a fresh plan/i.test(phaseMessage) && (
        <p className="agent-run-observation" role="status" aria-live="polite">
          {phaseMessage}
          {Date.now() - turn.runState.phaseStartedAt >= 60000 ? ' · still waiting; no completed result received' : ''}
        </p>
      )}
      {turn.status === 'error' && checkpointMatch && checkpointRecoveryReason && !/remaining actions require a fresh plan/i.test(checkpointRecoveryReason) && (
        <p className="agent-run-observation">{checkpointRecoveryReason}</p>
      )}
      {turn.status !== 'pending' && (
        <div className="agent-response">
          <div className="agent-response-body">
            {turn.reply ? (
              <>
                <div className={`agent-reply-content${settledFromStream ? ' is-settled' : ''}`}>
                  <AgentReport
                    text={turn.reply}
                    keyCheck={turn.keyCheck}
                    suppressDesignOptions={Boolean(
                      turn.activity?.some(
                        item => typeof item !== 'string' && item.kind === 'progress' && item.id === 'website-design-options',
                      ),
                    )}
                    onLocalFile={onOpenFilePreview}
                    localFiles={localFiles}
                    onApprove={handleApprove}
                    isLatestTurn={isLatestTurn}
                    isTaskRunning={isTaskRunning}
                    animateReveal={!settledFromStream}
                  />
                </div>
                {turn.error && (
                  <div className="agent-response-failure" style={{ marginTop: 12 }}>
                    <p className="agent-response-error" role="alert">
                      {turn.error}
                    </p>
                  </div>
                )}
              </>
            ) : turn.error ? (
              <div className="agent-response-failure">
                <p className="agent-response-error" role="alert">
                  {turn.error}
                </p>
                {turn.keyCheck ? (
                  <p>Paste the key again to retry this check.</p>
                ) : turn.modelId && turn.error.includes('free tier can only') ? (
                  <button type="button" onClick={handleRetry} disabled={isTaskRunning}>
                    <RotateCcw size={13} /> Retry through OpenCode
                  </button>
                ) : (
                  turn.modelId && (
                    <button type="button" onClick={handleRetry} disabled={isTaskRunning}>
                      <RotateCcw size={13} /> {checkpointMatch && checkpointSafe ? 'Resume' : 'Retry'}
                    </button>
                  )
                )}
              </div>
            ) : (
              <p className="agent-response-note">This older task was saved before live replies enabled.</p>
            )}
            {turn.reply && <ReplyActions text={turn.reply} timestamp={turn.completedAt ?? turn.createdAt} />}
          </div>
        </div>
      )}
      {!turn.keyCheck && <AgentCompletionCard turn={turn} onOpenFile={handleOpenFile} preferences={effectiveTimelinePrefs} />}
    </article>
  );
});

export interface AgentThreadProps {
  activeTaskId: string | null;
  historyVisible: boolean;
  viewerOpen: boolean;
  focusedPanel: boolean;
  visible: boolean;
  turns: AgentTurn[];
  visibleTurns: AgentTurn[];
  visibleTurnsCap?: number;
  hasEarlierTurns: boolean;
  earlierTurnsCount: number;
  turnsBatchSize: number;
  loadingEarlierTurns?: boolean;
  runningRequestId: string | null;
  checkpointRecoveryReason?: string;
  checkpointSafe?: boolean;
  checkpointRequestId?: string;
  liveTurnStore: LiveTurnOverlayStore;
  liveKeyPrompts: Map<string, string>;
  resolveModelName: (modelId?: string) => string | undefined;
  threadScrollRef: RefObject<HTMLDivElement | null>;
  threadInnerRef: RefObject<HTMLDivElement | null>;
  sentinelRef: RefObject<HTMLDivElement | null>;
  showJumpToLatest: boolean;
  navigatorMessages: Array<{ id: string; prompt: string; reply: string; pending: boolean }>;
  approval: AgentApprovalRequest | null;
  approvalTaskTitle: string;
  onApprovalDecision: (approvalId: string, accepted: boolean | 'sandbox' | 'host') => void;
  turnChanges: Change[];
  turnLineCountsLimited: boolean;
  changesPopoverOpen: boolean;
  onChangesPopoverOpenChange: (open: boolean) => void;
  onOpenChangeFile: (file: string) => void;
  onOpenTaskChanges: () => void;
  onLoadEarlier: () => void;
  onCollapseEarlier?: () => void;
  onJumpToLatest: () => void;
  onNavigateMessage: (turnId: string) => void;
  onOpenDesignOptionPreview: (choices: DesignOptionsPresentationResult, option: 'A' | 'B', turnId: string) => void;
  onOpenLivePreview?: (targetDir?: string, previewUrl?: string) => void;
  onOpenFilePreview: (file: string) => void;
  onOpenFileRead?: (target: FileReadTarget) => void;
  onOpenShellCommand?: (target: ShellCommandItem | { callId: string; turnId?: string }) => void;
  onOpenTurnChanges: (turnId: string, file?: string) => void;
  onApprove: (prompt?: string) => void;
  onRetryTurn: (turn: AgentTurn) => void;
  onApplyDesignOption?: (label: 'A' | 'B', title?: string) => void;
  onRewindTurn?: (turnId: string) => void;
  searchOpenSignal?: number;
  queueBar: ReactNode;
  composer: ReactNode;
  voiceConversationNode: ReactNode;
}

export const AgentThread = memo(function AgentThread({
  activeTaskId,
  historyVisible,
  viewerOpen,
  focusedPanel,
  visible,
  turns,
  visibleTurns,
  visibleTurnsCap = 3,
  hasEarlierTurns,
  earlierTurnsCount,
  turnsBatchSize,
  loadingEarlierTurns = false,
  runningRequestId,
  checkpointRecoveryReason,
  checkpointSafe,
  checkpointRequestId,
  liveTurnStore,
  liveKeyPrompts,
  resolveModelName,
  threadScrollRef,
  threadInnerRef,
  sentinelRef,
  showJumpToLatest,
  navigatorMessages,
  approval,
  approvalTaskTitle,
  onApprovalDecision,
  turnChanges,
  turnLineCountsLimited,
  changesPopoverOpen,
  onChangesPopoverOpenChange,
  onOpenChangeFile,
  onOpenTaskChanges,
  onLoadEarlier,
  onCollapseEarlier,
  onJumpToLatest,
  onNavigateMessage,
  onOpenDesignOptionPreview,
  onOpenLivePreview,
  onOpenFilePreview,
  onOpenFileRead,
  onOpenShellCommand,
  onOpenTurnChanges,
  onApprove,
  onRetryTurn,
  onApplyDesignOption,
  onRewindTurn,
  searchOpenSignal = 0,
  queueBar,
  composer,
  voiceConversationNode,
}: AgentThreadProps) {
  const changesPopoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const isEmpty = turns.length === 0;
  const {
    open: threadSearchOpen,
    query: threadSearchQuery,
    focusNonce: threadSearchFocusNonce,
    matchCount: threadSearchMatchCount,
    activePos: threadSearchActivePos,
    matchSet: threadSearchMatchSet,
    activeTurnId: activeSearchTurnId,
    setSearchQuery: onThreadSearchQueryChange,
    stepMatch: onStepThreadSearch,
    closeSearch: onCloseThreadSearch,
  } = useAgentThreadSearch({
    activeTaskId,
    turns,
    openSignal: searchOpenSignal,
    onNavigateTurn: onNavigateMessage,
  });

  useEffect(() => {
    if (!threadSearchOpen) return;
    const raf = requestAnimationFrame(() => {
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    });
    return () => cancelAnimationFrame(raf);
  }, [threadSearchOpen, threadSearchFocusNonce]);

  return (
    <div
      className={`agent-thread-shell${isEmpty ? ' is-empty agent-empty-state' : ''}${!historyVisible && !viewerOpen ? ' has-overview-card' : ''}`}
      inert={focusedPanel}
      aria-hidden={focusedPanel}
    >
      {isEmpty ? (
        <div className="agent-empty-inner">
          <h1>Great work starts with an idea.</h1>
        </div>
      ) : (
        <div className={`agent-thread-viewport${threadSearchOpen ? ' has-search' : ''}`}>
          {threadSearchOpen && (
            <div className="agent-thread-search-dock">
              <div className="agent-thread-search-bar" role="search" aria-label="Search current thread">
                <Search size={14} className="agent-thread-search-icon" aria-hidden="true" />
                <input
                  ref={searchInputRef}
                  type="search"
                  className="agent-thread-search-input"
                  placeholder="Find in thread…"
                  aria-label="Find in thread"
                  value={threadSearchQuery}
                  onChange={event => onThreadSearchQueryChange(event.target.value)}
                  onKeyDown={event => {
                    if (event.key === 'Escape') {
                      event.preventDefault();
                      event.stopPropagation();
                      onCloseThreadSearch();
                    } else if (event.key === 'Enter' && threadSearchMatchCount > 0) {
                      event.preventDefault();
                      onStepThreadSearch(event.shiftKey ? -1 : 1);
                    }
                  }}
                />
                {threadSearchQuery.trim() && (
                  <span
                    className={`agent-thread-search-count${threadSearchMatchCount === 0 ? ' is-empty' : ''}`}
                    aria-live="polite"
                  >
                    {threadSearchMatchCount > 0 ? `${threadSearchActivePos + 1} / ${threadSearchMatchCount}` : '0 / 0'}
                  </span>
                )}
                <div className="agent-thread-search-nav">
                  <button
                    type="button"
                    className="agent-thread-search-btn"
                    aria-label="Previous match"
                    title="Previous match (Shift+Enter)"
                    disabled={threadSearchMatchCount === 0}
                    onClick={() => onStepThreadSearch(-1)}
                  >
                    <ChevronUp size={14} />
                  </button>
                  <button
                    type="button"
                    className="agent-thread-search-btn"
                    aria-label="Next match"
                    title="Next match (Enter)"
                    disabled={threadSearchMatchCount === 0}
                    onClick={() => onStepThreadSearch(1)}
                  >
                    <ChevronDown size={14} />
                  </button>
                  <button
                    type="button"
                    className="agent-thread-search-btn"
                    aria-label="Close search"
                    title="Close (Esc)"
                    onClick={() => onCloseThreadSearch()}
                  >
                    <X size={14} />
                  </button>
                </div>
              </div>
            </div>
          )}
        <div className="agent-thread-scroll" ref={threadScrollRef}>
          <div className="agent-thread-inner" ref={threadInnerRef} key={activeTaskId ?? 'new'}>
            {(hasEarlierTurns || visibleTurns.length > visibleTurnsCap) && (
              <div ref={sentinelRef} className="agent-thread-load-earlier">
                {hasEarlierTurns && (
                  <button
                    type="button"
                    className="agent-load-earlier-btn"
                    disabled={loadingEarlierTurns}
                    onClick={onLoadEarlier}
                    aria-label={`Load ${Math.min(earlierTurnsCount, turnsBatchSize)} earlier turns`}
                  >
                    <ArrowUp size={13} aria-hidden="true" />
                    <span>
                      {loadingEarlierTurns
                        ? `Loading ${Math.min(earlierTurnsCount, turnsBatchSize)} earlier…`
                        : `Load ${Math.min(earlierTurnsCount, turnsBatchSize)} more (${earlierTurnsCount} earlier hidden)`}
                    </span>
                  </button>
                )}
                {visibleTurns.length > visibleTurnsCap && onCollapseEarlier && (
                  <button
                    type="button"
                    className="agent-load-earlier-btn is-collapse"
                    onClick={onCollapseEarlier}
                    aria-label={`Auto-hide older turns and keep latest ${visibleTurnsCap}`}
                  >
                    <span>Keep latest {visibleTurnsCap}</span>
                  </button>
                )}
              </div>
            )}
            {visibleTurns.map((turn, index) => {
              const isHistorical = turn.id !== turns[turns.length - 1]?.id || turn.status !== 'pending';
              const isLatestTurn = turn.id === turns[turns.length - 1]?.id;
              return (
                <AgentTurnItem
                  key={turn.id}
                  taskId={activeTaskId ?? ''}
                  turn={turn}
                  displayPrompt={liveKeyPrompts.get(turn.id)}
                  turnIndex={index}
                  isHistorical={isHistorical}
                  isLatestTurn={isLatestTurn}
                  isTaskRunning={isLatestTurn ? Boolean(runningRequestId) : false}
                  visible={visible}
                  checkpointRecoveryReason={checkpointRecoveryReason}
                  checkpointSafe={checkpointSafe}
                  checkpointMatch={checkpointRequestId === turn.id}
                  liveStore={liveTurnStore}
                  modelName={resolveModelName(turn.modelId)}
                  onOpenDesignOptionPreview={onOpenDesignOptionPreview}
                  onOpenLivePreview={onOpenLivePreview}
                  onOpenFilePreview={onOpenFilePreview}
                  onOpenFileRead={onOpenFileRead}
                  onOpenShellCommand={onOpenShellCommand}
                  onOpenTurnChanges={onOpenTurnChanges}
                  onApprove={onApprove}
                  onRetryTurn={onRetryTurn}
                  onApplyDesignOption={onApplyDesignOption}
                  onRewindTurn={onRewindTurn}
                  isSearchMatch={Boolean(threadSearchOpen && threadSearchMatchSet?.has(turn.id))}
                  isSearchActive={Boolean(threadSearchOpen && activeSearchTurnId === turn.id)}
                />
              );
            })}
          </div>
        </div>
        <AgentMessageNavigator key={activeTaskId} scrollRef={threadScrollRef} onNavigate={onNavigateMessage} messages={navigatorMessages} />
        <button
          type="button"
          className={`agent-jump-latest${showJumpToLatest ? ' is-visible' : ''}`}
          onClick={onJumpToLatest}
          aria-label="Jump to latest"
          title="Jump to latest"
          aria-hidden={!showJumpToLatest}
          tabIndex={showJumpToLatest ? 0 : -1}
        >
          <ArrowDown size={14} />
        </button>
      </div>
      )}
      <div className="agent-thread-composer">
        <div className="agent-composer-stack">
          {approval && approval.kind !== 'rename' && (
            <AgentApprovalDialog
              key={approval.approvalId}
              approval={approval}
              taskTitle={approvalTaskTitle}
              onDecision={decision => onApprovalDecision(approval.approvalId, decision)}
            />
          )}
          {activeTaskId && runningRequestId && (
            <AgentClarification key={`${activeTaskId}-${runningRequestId}`} taskId={activeTaskId} requestId={runningRequestId} />
          )}
          {turnChanges.length > 0 && (
            <div
              className={`agent-changes-pill-wrap${!historyVisible ? ' is-sidebar-hidden' : ''}`}
              onMouseEnter={() => {
                if (changesPopoverTimer.current) clearTimeout(changesPopoverTimer.current);
                changesPopoverTimer.current = setTimeout(() => onChangesPopoverOpenChange(true), 80);
              }}
              onMouseLeave={() => {
                if (changesPopoverTimer.current) clearTimeout(changesPopoverTimer.current);
                changesPopoverTimer.current = setTimeout(() => onChangesPopoverOpenChange(false), 240);
              }}
              onFocus={() => onChangesPopoverOpenChange(true)}
              onBlur={e => {
                if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                  onChangesPopoverOpenChange(false);
                }
              }}
              onKeyDown={e => {
                if (e.key === 'Escape') {
                  onChangesPopoverOpenChange(false);
                }
              }}
            >
              <button
                type="button"
                className={`agent-changes-pill${!historyVisible ? ' is-sidebar-hidden' : ''}`}
                onClick={e => {
                  e.stopPropagation();
                  onChangesPopoverOpenChange(!changesPopoverOpen);
                }}
                aria-label={`Review ${turnChanges.length} turn changes${turnLineCountsLimited ? '; some line counts are unavailable' : ''}`}
                aria-expanded={changesPopoverOpen}
              >
                <span className="agent-changes-full-label">
                  {turnChanges.filter(change => !change.directory).length} file
                  {turnChanges.filter(change => !change.directory).length === 1 ? '' : 's'} changed
                </span>
                <span className="agent-changes-compact-label">
                  {turnChanges.filter(change => !change.directory).length} files
                </span>
                {turnLineCountsLimited ? (
                  <span className="agent-changes-pill-limited">Counts limited</span>
                ) : (
                  <>
                    <strong>+{turnChanges.reduce((sum, file) => sum + file.added, 0)}</strong>
                    <em>−{turnChanges.reduce((sum, file) => sum + file.deleted, 0)}</em>
                  </>
                )}
              </button>
              {changesPopoverOpen && (
                <AgentChangesPopover
                  changes={turnChanges}
                  taskLineCountsLimited={turnLineCountsLimited}
                  onOpenFile={file => onOpenChangeFile(file)}
                  onOpenAll={() => {
                    onChangesPopoverOpenChange(false);
                    onOpenTaskChanges();
                  }}
                />
              )}
            </div>
          )}
          {queueBar}
          {composer}
        </div>
      </div>
      {voiceConversationNode}
    </div>
  );
});
