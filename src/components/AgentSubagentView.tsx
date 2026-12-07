import { memo, useMemo, useSyncExternalStore } from 'react';
import {
  AlertTriangle, ArrowLeft, Brain, Check, ChevronLeft, ChevronRight, Clock3, Cpu,
  FolderOpen, Gauge, GitMerge, LoaderCircle, Play, RotateCcw, Search, ShieldCheck, Sparkles, Square, X,
} from 'lucide-react';
import type { AgentSubagentRecord, AgentSubagentSession } from '../desktop';
import { AgentActivityTimeline, AgentTurnStatus } from './AgentActivityTimeline';
import type { AgentActivityItem, AgentToolActivity } from './AgentActivityTimeline';
import type { SubagentLiveStore } from './subagentLiveStore';
import AgentReport from './AgentReport';
import AgentUserFormatted from './AgentUserFormatted';
import { ReplyActions, UserMessageCopy } from './AgentMessageCopy';
import { useStickToBottom } from './useStickToBottom';
import './agent-subagent-live.css';

type HistoryMessage = {
  role?: string;
  type?: string;
  content?: unknown;
  name?: string;
  tool_call_id?: string;
  tool_calls?: Array<{
    id?: string;
    name?: string;
    args?: unknown;
    function?: { name?: string; arguments?: string };
  }>;
};

type Transcript = {
  prompt: string;
  promptAt: number;
  reply: string;
  replyAt: number;
  activity: AgentActivityItem[];
};

function textOf(value: unknown): string {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) {
    return value.map(part => {
      if (typeof part === 'string') return part;
      if (!part || typeof part !== 'object') return '';
      const record = part as Record<string, unknown>;
      if (typeof record.text === 'string') return record.text;
      if (typeof record.content === 'string') return record.content;
      return '';
    }).filter(Boolean).join('\n');
  }
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    if (typeof record.text === 'string') return record.text;
    if (typeof record.content === 'string') return record.content;
  }
  return '';
}

function short(value: unknown, limit = 280) {
  const text = typeof value === 'string' ? value : JSON.stringify(value ?? '');
  return text.length > limit ? `${text.slice(0, limit)}…` : text;
}

function statusLabel(status: AgentSubagentRecord['status']) {
  if (status === 'running') return 'Working';
  if (status === 'completed') return 'Done';
  if (status === 'failed') return 'Failed';
  if (status === 'cancelled') return 'Cancelled';
  return 'Queued';
}

function statusIcon(status: AgentSubagentRecord['status']) {
  if (status === 'running') return <LoaderCircle size={12} className="agent-status-spin" />;
  if (status === 'completed') return <Check size={12} />;
  if (status === 'failed') return <AlertTriangle size={12} />;
  if (status === 'cancelled') return <Square size={9} />;
  return <Clock3 size={12} />;
}

function formatElapsed(record: AgentSubagentRecord) {
  const end = record.completedAt ?? Date.now();
  const seconds = Math.max(0, Math.round((end - record.startedAt) / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  if (minutes < 60) return `${minutes}m ${rest}s`;
  const hours = Math.floor(minutes / 60);
  return `${hours}h ${minutes % 60}m`;
}

function buildTranscript(history: HistoryMessage[], record: AgentSubagentRecord): Transcript {
  const base = record.startedAt;
  let prompt = '';
  let promptAt = base;
  let finalAssistantIndex = -1;

  history.forEach((message, index) => {
    const role = String(message.role ?? message.type ?? '');
    const content = textOf(message.content);
    const calls = message.tool_calls ?? [];
    if (role === 'assistant' && content && calls.length === 0) {
      finalAssistantIndex = index;
    }
  });

  const activity: AgentActivityItem[] = [];
  const tools = new Map<string, AgentToolActivity>();

  history.forEach((message, index) => {
    const role = String(message.role ?? message.type ?? '');
    const content = textOf(message.content);
    const at = base + index * 10;

    if (role === 'user') {
      if (!prompt && content) {
        prompt = content;
        promptAt = at;
      }
      return;
    }

    if (role === 'tool' || message.type === 'function_call_output') {
      const byId = message.tool_call_id ? tools.get(message.tool_call_id) : undefined;
      const byName = [...tools.values()].reverse().find(tool => tool.name === message.name && !tool.output);
      const tool = byId ?? byName;
      if (tool) {
        tool.output = content;
        tool.status = 'completed';
      }
      return;
    }

    if (role !== 'assistant') return;

    const final = index === finalAssistantIndex;
    if (content && !final) {
      activity.push({
        kind: 'progress',
        id: `subagent-update-${index}`,
        category: 'agent_update',
        providerId: record.agentId,
        providerLabel: record.agentLabel,
        modelId: record.modelId ?? '',
        text: content,
        status: 'completed',
        startedAt: at,
        durationMs: 0,
      });
    }

    (message.tool_calls ?? []).forEach((call, callIndex) => {
      const callId = call.id ?? `subagent-tool-${index}-${callIndex}`;
      const args = call.function?.arguments ?? call.args;
      const input = typeof args === 'string' ? args : JSON.stringify(args ?? '', null, 2);
      const tool: AgentToolActivity = {
        kind: 'tool',
        id: callId,
        name: call.function?.name ?? call.name ?? 'tool',
        detail: short(args, 180),
        input,
        startedAt: at + callIndex,
        status: 'completed',
      };
      activity.push(tool);
      tools.set(callId, tool);
    });
  });

  if (record.status === 'running') {
    const unresolved = [...tools.values()].filter(tool => !tool.output);
    const active = unresolved[unresolved.length - 1];
    if (active) active.status = 'running';
  }

  const finalMessage = finalAssistantIndex >= 0 ? history[finalAssistantIndex] : null;
  const reply = textOf(finalMessage?.content) || (record.status !== 'running' ? record.summary : '');
  const replyAt = record.completedAt ?? (finalAssistantIndex >= 0 ? base + finalAssistantIndex * 10 : base);

  return { prompt, promptAt, reply, replyAt, activity };
}

const NOOP_UNSUBSCRIBE = () => () => {};
const NOOP_SNAPSHOT = () => undefined;

const AgentSubagentView = memo(function AgentSubagentView({
  record,
  session,
  loading,
  error,
  liveStore,
  liveActivity: propLiveActivity,
  liveStreamText: propLiveStreamText,
  onBack,
  onCancel,
  onResume,
  onMerge,
  onRefresh,
  onPrevious,
  onNext,
  hasPrevious,
  hasNext,
}: {
  record: AgentSubagentRecord;
  session: AgentSubagentSession['session'] | null;
  loading: boolean;
  error: string | null;
  liveStore?: SubagentLiveStore;
  liveActivity?: AgentActivityItem[];
  liveStreamText?: string;
  onBack: () => void;
  onCancel: () => void;
  onResume: () => void;
  onMerge: () => void;
  onRefresh: () => void;
  onPrevious: () => void;
  onNext: () => void;
  hasPrevious: boolean;
  hasNext: boolean;
}) {
  const storeEntry = useSyncExternalStore(
    liveStore ? listener => liveStore.subscribe(record.id, listener) : NOOP_UNSUBSCRIBE,
    liveStore ? () => liveStore.getSnapshot(record.id) : NOOP_SNAPSHOT,
  );
  const liveActivity = storeEntry?.activity ?? propLiveActivity;
  const liveStreamText = storeEntry?.streamText ?? propLiveStreamText;

  const transcript = useMemo(() => {
    const history = (session as { history?: unknown } | null)?.history;
    return buildTranscript(Array.isArray(history) ? history as HistoryMessage[] : [], record);
  }, [session, record]);
  const activity = useMemo(() => {
    if (!liveActivity?.length) return transcript.activity;
    const merged = [...transcript.activity];
    for (const item of liveActivity) {
      if (typeof item === 'string') {
        if (!merged.includes(item)) merged.push(item);
        continue;
      }
      const index = merged.findIndex(existing => typeof existing !== 'string' && existing.id === item.id);
      if (index >= 0) merged[index] = item;
      else merged.push(item);
    }
    return merged;
  }, [transcript.activity, liveActivity]);

  const scrollRef = useStickToBottom<HTMLDivElement>(
    `${activity.length}:${transcript.reply.length}:${record.status}:${loading}:${liveStreamText?.length ?? 0}`,
  );
  const running = record.status === 'running' || record.status === 'queued';
  const failed = record.status === 'failed';
  const cancelled = record.status === 'cancelled';
  const turnStatus = running ? 'pending' : failed || cancelled ? 'error' : 'done';
  const prompt = transcript.prompt || record.description || record.title;
  const errorText = error || (!record.partial ? record.error : null) || (failed && !record.partial ? record.summary : null);

  return (
    <div className="subagent-live-page">
      <header className="agent-toolbar subagent-live-toolbar">
        <div className="subagent-live-toolbar-row">
          <div className="agent-toolbar-title subagent-live-title">
            <button type="button" className="agent-key-button subagent-live-back" onClick={onBack} title="Back to parent session" aria-label="Back to parent session">
              <ArrowLeft size={15} />
            </button>
            <span
              className={`subagent-live-mark is-${record.agentId}`}
              style={record.agentColor ? { color: record.agentColor, borderColor: `${record.agentColor}66`, background: `${record.agentColor}14` } : undefined}
              aria-hidden="true"
            >
              {record.agentId === 'explore' ? <Search size={13} /> : <Sparkles size={13} />}
            </span>
            <strong>{record.title}</strong>
            <span className="subagent-live-breadcrumb">{record.agentLabel} subagent</span>
          </div>
          <div className="subagent-live-toolbar-status">
            <span className={`subagent-live-status is-${record.status}`}>
              {statusIcon(record.status)}
              <span>{statusLabel(record.status)}</span>
            </span>
            <span className="subagent-live-elapsed"><Clock3 size={11} />{formatElapsed(record)}</span>
          </div>
          <div className="subagent-live-actions">
            <button type="button" className="agent-key-button" onClick={onPrevious} disabled={!hasPrevious} title="Previous sibling" aria-label="Previous sibling session">
              <ChevronLeft size={15} />
            </button>
            <button type="button" className="agent-key-button" onClick={onNext} disabled={!hasNext} title="Next sibling" aria-label="Next sibling session">
              <ChevronRight size={15} />
            </button>
            <button type="button" className="agent-key-button subagent-live-refresh" onClick={onRefresh} title="Refresh transcript" aria-label="Refresh transcript">
              <RotateCcw size={14} />
            </button>
            {running && (
              <button type="button" className="agent-key-button subagent-live-stop" onClick={onCancel} title="Stop child" aria-label="Stop child">
                <Square size={12} />
              </button>
            )}
            {!running && record.isolation === 'staging' && ['pending', 'conflict', undefined, null].includes(record.mergeStatus) && (
              <button type="button" className="agent-key-button subagent-live-merge" onClick={onMerge} title={record.mergeStatus === 'conflict' ? 'Merge blocked by conflicts' : 'Merge isolated child changes'} aria-label="Merge isolated child changes">
                <GitMerge size={13} />
              </button>
            )}
            {!running && (record.partial || record.status === 'cancelled' || record.status === 'failed') && (
              <button type="button" className="agent-key-button subagent-live-resume" onClick={onResume} title="Resume child" aria-label="Resume child">
                <Play size={13} />
              </button>
            )}
            <button type="button" className="agent-key-button subagent-live-close" onClick={onBack} title="Close child view" aria-label="Close child view">
              <X size={15} />
            </button>
          </div>
        </div>
      </header>

      <div className="agent-thread-viewport">
        <div className="agent-thread-scroll" ref={scrollRef}>
          <div className="agent-thread-inner">
            <article className="agent-turn">
              <div className="agent-user-message">
                <div className="agent-user-bubble"><AgentUserFormatted text={prompt} /></div>
                <UserMessageCopy text={prompt} createdAt={transcript.promptAt} />
              </div>

              <AgentTurnStatus
                visible
                startedAt={record.startedAt}
                completedAt={record.completedAt ?? undefined}
                status={turnStatus}
                turnId={`subagent-${record.id}`}
                hasDetails={activity.length > 0 || Boolean(liveStreamText)}
                defaultExpanded
              >
                <AgentActivityTimeline
                  items={activity}
                  pending={running}
                  streamText={running ? liveStreamText : undefined}
                />
                {running && activity.length === 0 && !liveStreamText && (
                  <p className="agent-working-copy">
                    Working with {record.modelId ?? 'the inherited model'}…
                  </p>
                )}
              </AgentTurnStatus>

              {record.isolation === 'staging' && record.mergeStatus !== 'merged' && record.mergeStatus !== 'clean' ? (
                <div className="agent-response">
                  <div className="agent-response-body">
                    <p className="agent-response-note subagent-live-isolated-note">
                      Isolated staging copy. {record.mergeStatus === 'conflict' ? 'Merge is blocked by conflicts. ' : ''}
                      Use Merge when the isolated changes are ready.
                    </p>
                    {Array.isArray(record.mergeConflicts) && record.mergeConflicts.length ? (
                      <ul className="subagent-live-conflicts">
                        {record.mergeConflicts.slice(0, 6).map(conflict => <li key={`${conflict.path}:${conflict.reason}`}>{conflict.path}: {conflict.reason}</li>)}
                      </ul>
                    ) : null}
                  </div>
                </div>
              ) : null}

              {record.partial && record.status !== 'running' ? (
                <div className="agent-response">
                  <div className="agent-response-body">
                    <p className="agent-response-note subagent-live-partial-note">Partial handoff: this child was stopped before a final report. The saved findings and full transcript are below.</p>
                  </div>
                </div>
              ) : null}

              {transcript.reply ? (
                <div className="agent-response">
                  <div className="agent-response-body">
                    <div className="agent-reply-content">
                      <AgentReport
                        text={transcript.reply}
                        isLatestTurn={false}
                        isTaskRunning={running}
                      />
                    </div>
                    <ReplyActions text={transcript.reply} timestamp={transcript.replyAt} />
                  </div>
                </div>
              ) : null}

              {errorText ? (
                <div className="agent-response">
                  <div className="agent-response-body">
                    <div className="agent-response-failure">
                      <p className="agent-response-error" role="alert">{errorText}</p>
                    </div>
                  </div>
                </div>
              ) : null}

              {loading && !transcript.reply && !activity.length && !errorText ? (
                <div className="agent-response">
                  <div className="agent-response-body">
                    <p className="agent-working-copy">Loading child transcript…</p>
                  </div>
                </div>
              ) : null}

              {!transcript.reply && !errorText && !running && !loading ? (
                <div className="agent-response">
                  <div className="agent-response-body">
                    <p className="agent-response-note">
                      {cancelled ? 'This child was stopped before it returned a result.' : 'This child has no recorded result yet.'}
                    </p>
                  </div>
                </div>
              ) : null}
            </article>
          </div>
        </div>
      </div>

      <div className="agent-thread-composer subagent-live-footer">
        <div className="agent-composer subagent-live-meta-card">
          <div className="subagent-live-meta-row">
            <div className="subagent-live-meta-main">
              <span className={`subagent-live-meta-status is-${record.status}`}>
                {statusIcon(record.status)}
                <span>{statusLabel(record.status)}</span>
              </span>
              <span className="subagent-live-meta-agent">
                <span
                  className={`subagent-live-mark is-${record.agentId} is-small`}
                  style={record.agentColor ? { color: record.agentColor, borderColor: `${record.agentColor}66`, background: `${record.agentColor}14` } : undefined}
                  aria-hidden="true"
                >
                  {record.agentId === 'explore' ? <Search size={11} /> : <Sparkles size={11} />}
                </span>
                <strong>{record.agentLabel}</strong>
              </span>
              <span title={record.modelId ?? 'Inherited model'}><Cpu size={11} />{record.modelId ?? 'Inherited model'}</span>
              <span><Brain size={11} />{record.thinkingVariant ?? 'Inherited thinking'}</span>
              {record.temperature !== null && <span><Gauge size={11} />Temp {record.temperature}</span>}
              <span><ShieldCheck size={11} />{record.accessMode}</span>
              <span className="subagent-live-workspace" title={record.workspace || 'No workspace assigned'}><FolderOpen size={11} />{record.workspace || 'No workspace'}</span>
              {record.isolation === 'staging' ? <span className="subagent-live-isolation" title={record.sourceWorkspace ? `Source: ${record.sourceWorkspace}` : 'Isolated staging copy'}><GitMerge size={11} />{record.mergeStatus === 'merged' ? 'Merged' : record.mergeStatus === 'clean' ? 'Clean' : 'Isolated'}</span> : null}
              {record.writeLease === 'held' && <span className="subagent-live-lease"><ShieldCheck size={11} />Lease</span>}
            </div>
            <div className="subagent-live-meta-side">
              <span className="subagent-live-meta-time"><Clock3 size={11} />{formatElapsed(record)}</span>
              {running ? (
                <button type="button" className="subagent-live-cancel-button" onClick={onCancel}>
                  <Square size={10} />Stop
                </button>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
});

export default AgentSubagentView;
