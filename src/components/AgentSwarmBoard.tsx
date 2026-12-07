import { memo, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Bot,
  GitBranch,
  GitMerge,
  MessageSquare,
  Play,
  RefreshCw,
  Send,
  Sparkles,
  Trash2,
  Users,
} from 'lucide-react';
import type {
  AgentSubagentRecord,
  AgentSwarmBoard as AgentSwarmBoardData,
  AgentSwarmMember,
  AgentSwarmPost,
} from '../desktop';
import './agent-swarm-board.css';

interface AgentSwarmBoardProps {
  board: AgentSwarmBoardData | null;
  subagents: AgentSubagentRecord[];
  loading: boolean;
  error: string | null;
  availableModels: string[];
  onBack: () => void;
  onRefresh: () => void;
  onPost: (message: string) => Promise<void>;
  onOpenWorkerSession: (record: AgentSubagentRecord) => void;
  onWorkerAction: (
    name: string,
    action: 'kill' | 'merge' | 'switch_model' | 'resume',
    payload?: { modelId?: string },
  ) => Promise<void>;
}

type FeedFilter = 'all' | 'handoff' | 'mentions';

function formatClock(timestamp: number): string {
  try {
    return new Date(timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

function renderMentionBody(body: string) {
  const parts = String(body ?? '').split(/(@[a-z0-9][a-z0-9_-]{0,23})/gi);
  return parts.map((segment, index) =>
    /^@[a-z0-9][a-z0-9_-]{0,23}$/i.test(segment) ? (
      <span key={index} className="swarm-mention-token">
        {segment}
      </span>
    ) : (
      <span key={index}>{segment}</span>
    ),
  );
}

const AgentSwarmBoard = memo(function AgentSwarmBoard({
  board,
  subagents,
  loading,
  error,
  availableModels,
  onBack,
  onRefresh,
  onPost,
  onOpenWorkerSession,
  onWorkerAction,
}: AgentSwarmBoardProps) {
  const [feedFilter, setFeedFilter] = useState<FeedFilter>('all');
  const [postDraft, setPostDraft] = useState('');
  const [posting, setPosting] = useState(false);
  const [busyWorker, setBusyWorker] = useState<string | null>(null);
  const [swapTarget, setSwapTarget] = useState<string | null>(null);
  const [swapModel, setSwapModel] = useState('');

  const subagentById = useMemo(() => {
    const map = new Map<string, AgentSubagentRecord>();
    for (const item of subagents) map.set(item.id, item);
    return map;
  }, [subagents]);

  const members: AgentSwarmMember[] = useMemo(
    () =>
      Object.values(board?.members ?? {}).sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0)),
    [board?.members],
  );

  const posts: AgentSwarmPost[] = useMemo(() => {
    const all = board?.posts ?? [];
    if (feedFilter === 'handoff') return all.filter(p => p.kind === 'handoff' || p.kind === 'brief');
    if (feedFilter === 'mentions') return all.filter(p => (p.mentions?.length ?? 0) > 0);
    return all;
  }, [board?.posts, feedFilter]);

  const activeCount = members.filter(m => m.state === 'working').length;
  const waitingCount = members.filter(m => m.state === 'waiting').length;

  const submitPost = async () => {
    const clean = postDraft.trim();
    if (!clean || posting) return;
    setPosting(true);
    try {
      await onPost(clean);
      setPostDraft('');
    } finally {
      setPosting(false);
    }
  };

  const runAction = async (
    name: string,
    action: 'kill' | 'merge' | 'switch_model' | 'resume',
    payload?: { modelId?: string },
  ) => {
    setBusyWorker(name);
    try {
      await onWorkerAction(name, action, payload);
      if (action === 'switch_model') {
        setSwapTarget(null);
        setSwapModel('');
      }
    } finally {
      setBusyWorker(null);
    }
  };

  const injectMention = (target: string) => {
    setPostDraft(prev => {
      const token = `@${target}`;
      if (prev.includes(token)) return prev;
      return prev.trim() ? `${prev.trimEnd()} ${token} ` : `${token} `;
    });
  };

  return (
    <div className="swarm-board-page" role="region" aria-label="Swarm Agent Board">
      <header className="swarm-board-topbar">
        <div className="swarm-board-titleblock">
          <button type="button" className="swarm-board-back" onClick={onBack}>
            <ArrowLeft size={14} />
            <span>Back to thread</span>
          </button>
          <div className="swarm-board-heading">
            <h2>{board?.title || 'Swarm Agent Board'}</h2>
            <p>{board?.goal || 'Coordinated worker roster, isolated worktrees, and live @mention board.'}</p>
          </div>
        </div>

        <div className="swarm-board-topmeta">
          <div className="swarm-coordinator-chip" title="Coordinator status">
            <span className={`swarm-state-dot is-${board?.coordinator?.state ?? 'waiting'}`} />
            <span>Coordinator:</span>
            <strong>{board?.coordinator?.state ?? 'idle'}</strong>
            {(board?.coordinator?.unreadCount ?? 0) > 0 && (
              <span className="swarm-pill is-accent">{board?.coordinator?.unreadCount} unread</span>
            )}
          </div>
          <span className="swarm-pill">
            <Users size={12} />
            {activeCount} working · {waitingCount} sleeping
          </span>
          <button type="button" className="swarm-board-pill-btn" onClick={onRefresh} disabled={loading}>
            <RefreshCw size={13} />
            <span>{loading ? 'Syncing…' : 'Refresh'}</span>
          </button>
        </div>
      </header>

      {error && <div className="swarm-banner-error">{error}</div>}

      <div className="swarm-board-grid">
        <section className="swarm-roster-col" aria-label="Swarm Worker Roster">
          {(board?.groups?.length ?? 0) > 0 && (
            <>
              <div className="swarm-section-label">
                <span>Work Groups ({board?.groups.length})</span>
              </div>
              <div className="swarm-groups-strip">
                {board!.groups.map(group => (
                  <div key={group.id} className="swarm-group-card">
                    <div className="swarm-group-title">
                      <Sparkles size={12} />
                      <span>{group.title}</span>
                      <span className="swarm-pill">{group.status}</span>
                    </div>
                    <div className="swarm-group-workers">
                      {group.workerNames.map(worker => (
                        <span key={worker} className="swarm-pill is-accent">
                          @{worker}
                        </span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}

          <div className="swarm-section-label">
            <span>Roster ({members.length})</span>
          </div>

          <div className="swarm-roster-scroll">
            {members.length === 0 ? (
              <div className="swarm-empty-card">
                No swarm workers have been spawned on this task yet.
                <br />
                Use <code>/swarm &lt;goal&gt;</code> in <strong>Full access</strong> mode to spin up parallel workers.
              </div>
            ) : (
              <div className="swarm-bento-cards">
                {members.map(member => {
                  const rec = member.subagentId ? subagentById.get(member.subagentId) : undefined;
                  const canMerge =
                    Boolean(member.subagentId)
                    && ['branch', 'share', 'staging'].includes(member.workspaceMode)
                    && member.state !== 'working'
                    && member.state !== 'killed'
                    && rec?.mergeStatus !== 'merged'
                    && rec?.mergeStatus !== 'clean';
                  const isSwapping = swapTarget === member.name;
                  const isBusy = busyWorker === member.name;

                  return (
                    <article
                      key={member.name}
                      className={`swarm-worker-card${member.state === 'killed' ? ' is-killed' : ''}`}
                    >
                      <div className="swarm-worker-head">
                        <div className="swarm-worker-identity">
                          <span className={`swarm-state-dot is-${member.state}`} />
                          <span className="swarm-worker-name">@{member.name}</span>
                        </div>
                        <span
                          className={`swarm-pill ${
                            member.state === 'working'
                              ? 'is-emerald'
                              : member.state === 'waiting'
                                ? 'is-amber'
                                : ''
                          }`}
                        >
                          {member.state}
                        </span>
                      </div>

                      <div className="swarm-worker-meta">
                        <span className="swarm-pill is-accent">
                          <Bot size={11} />
                          {member.role}
                        </span>
                        <span className="swarm-pill">
                          <GitBranch size={11} />
                          {member.branchName || member.workspaceMode}
                        </span>
                        {member.modelId && <span className="swarm-pill">{member.modelId}</span>}
                        {member.unreadCount > 0 && (
                          <span className="swarm-pill is-accent">{member.unreadCount} queued</span>
                        )}
                        {rec?.mergeStatus && (
                          <span className="swarm-pill is-emerald">merge: {rec.mergeStatus}</span>
                        )}
                      </div>

                      {member.lastError ? (
                        <p className="swarm-worker-error">{member.lastError}</p>
                      ) : member.lastSummary ? (
                        <p className="swarm-worker-summary">{member.lastSummary}</p>
                      ) : null}

                      {isSwapping && (
                        <div className="swarm-model-swap">
                          <select
                            className="swarm-model-select"
                            value={swapModel || member.modelId || ''}
                            onChange={e => setSwapModel(e.target.value)}
                            aria-label={`Select replacement model for ${member.name}`}
                          >
                            <option value="">Choose model…</option>
                            {availableModels.map(id => (
                              <option key={id} value={id}>
                                {id}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            className="swarm-action-btn"
                            disabled={!swapModel || isBusy}
                            onClick={() => void runAction(member.name, 'switch_model', { modelId: swapModel })}
                          >
                            Apply
                          </button>
                        </div>
                      )}

                      <div className="swarm-worker-actions">
                        {rec && (
                          <button
                            type="button"
                            className="swarm-action-btn"
                            onClick={() => onOpenWorkerSession(rec)}
                          >
                            Inspect
                          </button>
                        )}
                        {canMerge && (
                          <button
                            type="button"
                            className="swarm-action-btn is-merge"
                            disabled={isBusy}
                            onClick={() => void runAction(member.name, 'merge')}
                          >
                            <GitMerge size={12} />
                            Merge
                          </button>
                        )}
                        {member.state !== 'killed' && member.state !== 'working' && (
                          <button
                            type="button"
                            className="swarm-action-btn"
                            disabled={isBusy}
                            onClick={() => void runAction(member.name, 'resume')}
                          >
                            <Play size={11} />
                            Wake
                          </button>
                        )}
                        {member.state !== 'killed' && availableModels.length > 0 && (
                          <button
                            type="button"
                            className="swarm-action-btn"
                            disabled={isBusy}
                            onClick={() => {
                              setSwapTarget(prev => (prev === member.name ? null : member.name));
                              setSwapModel(member.modelId || availableModels[0] || '');
                            }}
                          >
                            Model
                          </button>
                        )}
                        {member.state !== 'killed' && (
                          <button
                            type="button"
                            className="swarm-action-btn is-danger"
                            disabled={isBusy}
                            onClick={() => void runAction(member.name, 'kill')}
                          >
                            <Trash2 size={11} />
                            Kill
                          </button>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        <section className="swarm-feed-col" aria-label="Swarm Message Board">
          <div className="swarm-feed-panel">
            <div className="swarm-feed-header">
              <div className="swarm-section-label">
                <span>
                  <MessageSquare size={12} style={{ verticalAlign: 'middle', marginRight: 5 }} />
                  Message Board ({posts.length})
                </span>
              </div>
              <div className="swarm-feed-filters">
                {(['all', 'handoff', 'mentions'] as const).map(mode => (
                  <button
                    key={mode}
                    type="button"
                    className={`swarm-filter-chip${feedFilter === mode ? ' is-active' : ''}`}
                    onClick={() => setFeedFilter(mode)}
                  >
                    {mode === 'all' ? 'All' : mode === 'handoff' ? 'Handoffs' : '@Mentions'}
                  </button>
                ))}
              </div>
            </div>

            <div className="swarm-feed-scroll">
              {posts.length === 0 ? (
                <div className="swarm-empty-card">
                  Board messages, worker briefs, and handoffs will appear here in real time.
                </div>
              ) : (
                posts.map(post => (
                  <article
                    key={post.id}
                    className={`swarm-post-card${
                      post.kind === 'handoff' ? ' is-handoff' : post.kind === 'brief' ? ' is-brief' : ''
                    }`}
                  >
                    <div className="swarm-post-head">
                      <span className="swarm-post-author">
                        <span>@{post.author}</span>
                        <span className="swarm-pill">{post.kind}</span>
                      </span>
                      <span className="swarm-post-time">
                        #{post.seq} · {formatClock(post.at)}
                      </span>
                    </div>
                    <p className="swarm-post-body">{renderMentionBody(post.body)}</p>
                  </article>
                ))
              )}
            </div>

            <div className="swarm-feed-composer">
              <div className="swarm-mention-chips">
                <button type="button" className="swarm-mention-chip" onClick={() => injectMention('coordinator')}>
                  @coordinator
                </button>
                <button type="button" className="swarm-mention-chip" onClick={() => injectMention('all')}>
                  @all
                </button>
                {members
                  .filter(m => m.state !== 'killed')
                  .map(m => (
                    <button
                      key={m.name}
                      type="button"
                      className="swarm-mention-chip"
                      onClick={() => injectMention(m.name)}
                    >
                      @{m.name}
                    </button>
                  ))}
              </div>
              <div className="swarm-composer-row">
                <input
                  type="text"
                  className="swarm-composer-input"
                  value={postDraft}
                  onChange={e => setPostDraft(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      void submitPost();
                    }
                  }}
                  placeholder="Post direction or @mention a worker / @coordinator…"
                  aria-label="Post message to Swarm Board"
                />
                <button
                  type="button"
                  className="swarm-board-pill-btn"
                  disabled={!postDraft.trim() || posting}
                  onClick={() => void submitPost()}
                >
                  <Send size={13} />
                  <span>{posting ? 'Sending…' : 'Post'}</span>
                </button>
              </div>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
});

export default AgentSwarmBoard;
