import { Fragment, memo, useCallback, useEffect, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  Clock,
  Folder,
  LoaderCircle,
  Mic,
  PanelRightClose,
  Pencil,
  Plus,
  ShieldCheck,
  Sparkles,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { formatDateTime } from '../dateFormat';
import { AGENT_HISTORY_WINDOW_SIZE, windowAgentHistoryItems, type AgentHistoryListItem } from './agentHistoryList';
import type { AgentSubagentRecord, AgentSwarmBoard } from '../desktop';

export interface HoveredHistoryEntry {
  item: AgentHistoryListItem;
  top: number;
  left: number;
}

export interface AgentHistoryEntryProps {
  item: AgentHistoryListItem;
  isActive: boolean;
  isLoading?: boolean;
  isEditing: boolean;
  editingTitle: string;
  onOpen: (id: string) => void;
  onStartRename: (id: string, title: string) => void;
  onDelete: (id: string) => void;
  onSaveRename: (event: FormEvent, id: string) => void;
  onEditingTitleChange: (value: string) => void;
  onCancelRename: () => void;
  onHoverEntry?: (info: HoveredHistoryEntry | null) => void;
}

function renderSessionStatusIcon(status: string) {
  const s = status.toLowerCase();
  if (s.startsWith('voice')) return <Mic size={11} strokeWidth={2.2} aria-hidden="true" />;
  if (s === 'completed') return <Check size={11} strokeWidth={2.4} aria-hidden="true" />;
  if (s === 'working') return <LoaderCircle size={11} className="agent-status-spin" aria-hidden="true" />;
  if (s === 'failed') return <X size={11} strokeWidth={2.4} aria-hidden="true" />;
  if (s.includes('approval') || s === 'waiting') return <Clock size={11} strokeWidth={2.2} aria-hidden="true" />;
  if (s === 'ready') return <Sparkles size={11} strokeWidth={2} aria-hidden="true" />;
  return null;
}

export const AgentHistoryEntry = memo(function AgentHistoryEntry({
  item,
  isActive,
  isLoading,
  isEditing,
  editingTitle,
  onOpen,
  onStartRename,
  onDelete,
  onSaveRename,
  onEditingTitleChange,
  onCancelRename,
  onHoverEntry,
}: AgentHistoryEntryProps) {
  const createdLabel = formatDateTime(item.createdAt);
  const updatedLabel = formatDateTime(item.updatedAt);
  const reportAnchor = (element: HTMLDivElement | null) => {
    if (!onHoverEntry || isEditing || !element) return;
    const rect = element.getBoundingClientRect();
    const panelLeft = (element.closest('.agent-history-panel') as HTMLElement | null)?.getBoundingClientRect().left;
    onHoverEntry({ item, top: rect.top, left: panelLeft ?? rect.left });
  };
  return (
    <div
      className={`agent-history-entry${isEditing ? ' is-editing' : ''}`}
      onMouseEnter={event => reportAnchor(event.currentTarget)}
      onMouseLeave={() => onHoverEntry?.(null)}
      onFocus={event => reportAnchor(event.currentTarget)}
      onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          onHoverEntry?.(null);
        }
      }}
    >
      {isEditing ? (
        <form className="agent-history-rename" onSubmit={event => onSaveRename(event, item.id)}>
          <input
            autoFocus
            maxLength={80}
            aria-label="Agent task name"
            value={editingTitle}
            onChange={event => onEditingTitleChange(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Escape') {
                event.preventDefault();
                onCancelRename();
              }
            }}
          />
          <button type="submit" disabled={!editingTitle.trim()} aria-label="Save agent task name" title="Save name">
            <Check size={15} />
          </button>
        </form>
      ) : (
        <>
          <button
            className={`agent-history-item${isActive ? ' active' : ''}${isLoading ? ' is-loading' : ''}`}
            onClick={() => onOpen(item.id)}
            aria-current={isActive ? 'page' : undefined}
            title={`${item.title}\nModel: ${item.modelName}\nCreated ${createdLabel}\nUpdated ${updatedLabel}`}
          >
            <span>
              <strong>
                {item.voice && <Mic size={11} className="agent-history-voice-badge" aria-label="Voice session" />}
                <span className="agent-history-title">{item.title}</span>
                {isLoading ? (
                  <span className="agent-history-spinner" aria-label="Loading session..." />
                ) : !isActive && item.unreadCompletion ? (
                  <i className="agent-session-unread" aria-label="Unread result" />
                ) : null}
              </strong>
              <small>
                <span
                  className={`agent-session-status is-${item.status.toLowerCase().replaceAll(' ', '-')}`}
                  title={item.status}
                  aria-label={item.status}
                >
                  {renderSessionStatusIcon(item.status)}
                </span>
                <span className="agent-session-model" title={item.modelId ?? 'No model selected'}>
                  {item.modelName}
                </span>
              </small>
            </span>
          </button>
          <div className="agent-history-actions">
            <button aria-label={`Rename ${item.title}`} title="Rename task" onClick={() => onStartRename(item.id, item.title)}>
              <Pencil size={13} />
            </button>
            <button aria-label={`Delete ${item.title}`} title="Delete task" onClick={() => onDelete(item.id)}>
              <Trash2 size={13} />
            </button>
          </div>
        </>
      )}
    </div>
  );
});

export interface AgentHistoryListProps {
  items: AgentHistoryListItem[];
  activeTaskId: string | null;
  editingTaskId: string | null;
  editingTitle: string;
  onOpen: (id: string) => void;
  onStartRename: (id: string, title: string) => void;
  onDelete: (id: string) => void;
  onSaveRename: (event: FormEvent, id: string) => void;
  onEditingTitleChange: (value: string) => void;
  onCancelRename: () => void;
  subagentsByTask: Record<string, AgentSubagentRecord[]>;
  activeSubagentId: string | null;
  onOpenSubagent: (record: AgentSubagentRecord) => void;
  swarmBoard?: AgentSwarmBoard | null;
  swarmBoardOpen?: boolean;
  onOpenSwarmBoard?: () => void;
}

export function AgentHistoryListContent({
  items,
  activeTaskId,
  editingTaskId,
  editingTitle,
  onOpen,
  onStartRename,
  onDelete,
  onSaveRename,
  onEditingTitleChange,
  onCancelRename,
  subagentsByTask,
  activeSubagentId,
  onOpenSubagent,
  swarmBoard,
  swarmBoardOpen = false,
  onOpenSwarmBoard,
}: AgentHistoryListProps) {
  const [visibleCount, setVisibleCount] = useState(AGENT_HISTORY_WINDOW_SIZE);
  const [hoveredEntry, setHoveredEntry] = useState<HoveredHistoryEntry | null>(null);
  const { items: visibleItems, remaining } = windowAgentHistoryItems(items, activeTaskId, visibleCount);
  const handleHoverEntry = useCallback((info: HoveredHistoryEntry | null) => {
    setHoveredEntry(info);
  }, []);

  useEffect(() => {
    if (!hoveredEntry) return;
    if (editingTaskId === hoveredEntry.item.id || !items.some(item => item.id === hoveredEntry.item.id)) {
      setHoveredEntry(null);
    }
  }, [hoveredEntry, editingTaskId, items]);

  if (!items.length) {
    return (
      <nav className="agent-history-list" aria-label="Saved agent tasks">
        <div className="agent-history-empty">
          <Folder size={25} strokeWidth={1.4} />
          <strong>Room for your next idea</strong>
          <span>Start a task and pick up where you left off, anytime.</span>
        </div>
      </nav>
    );
  }

  const popupNode = hoveredEntry && typeof document !== 'undefined'
    ? createPortal(
        <aside
          className="agent-history-details is-popup"
          role="tooltip"
          style={{
            top: Math.max(52, Math.min(hoveredEntry.top, window.innerHeight - 118)),
            right: Math.max(8, window.innerWidth - hoveredEntry.left + 10),
          }}
        >
          <strong>{hoveredEntry.item.title}</strong>
          <div className="agent-history-details-meta">
            <span>{hoveredEntry.item.status}</span>
            <span>·</span>
            <span>{hoveredEntry.item.modelName}</span>
          </div>
          <div className="agent-history-details-times">
            <span>Created {formatDateTime(hoveredEntry.item.createdAt)}</span>
            <span>Updated {formatDateTime(hoveredEntry.item.updatedAt)}</span>
          </div>
        </aside>,
        document.body,
      )
    : null;

  return (
    <nav className="agent-history-list" aria-label="Saved agent tasks" onScroll={() => setHoveredEntry(null)} onMouseLeave={() => setHoveredEntry(null)}>
      {visibleItems.map(item => (
        <Fragment key={item.id}>
          <AgentHistoryEntry
            item={item}
            isActive={item.id === activeTaskId}
            isLoading={false}
            isEditing={item.id === editingTaskId}
            editingTitle={item.id === editingTaskId ? editingTitle : ''}
            onOpen={onOpen}
            onStartRename={onStartRename}
            onDelete={onDelete}
            onSaveRename={onSaveRename}
            onEditingTitleChange={onEditingTitleChange}
            onCancelRename={onCancelRename}
            onHoverEntry={handleHoverEntry}
          />
          {item.id === activeTaskId && swarmBoard && (
            <button
              type="button"
              className={`swarm-sidebar-entry${swarmBoardOpen ? ' is-active' : ''}`}
              onClick={() => onOpenSwarmBoard?.()}
              aria-label="Open Swarm Agent Board"
            >
              <span className="swarm-sidebar-entry-left">
                <Users size={13} />
                <span>{swarmBoard.title || 'Swarm Board'}</span>
              </span>
              <span className="swarm-sidebar-entry-meta">
                {Object.keys(swarmBoard.members ?? {}).length} workers
              </span>
            </button>
          )}
          {item.id === activeTaskId && (subagentsByTask[item.id]?.length ?? 0) > 0 && (
            <div className="agent-subagent-tree" aria-label="Subagent sessions">
              {subagentsByTask[item.id].map(child => (
                <button
                  key={child.id}
                  type="button"
                  className={`subagent-session-row${activeSubagentId === child.id ? ' is-active' : ''}`}
                  onClick={() => onOpenSubagent(child)}
                  aria-label={`${child.agentLabel} subagent, ${child.title}, ${child.status}`}
                >
                  <span className={`subagent-tree-dot is-${child.status}`} aria-hidden="true">
                    {child.status === 'running' ? (
                      <LoaderCircle size={10} className="subagent-status-spin" />
                    ) : child.status === 'completed' ? (
                      <Check size={10} />
                    ) : child.status === 'failed' ? (
                      <X size={10} />
                    ) : (
                      <Clock size={10} />
                    )}
                  </span>
                  <span className="subagent-session-copy">
                    <span className="subagent-session-title">{child.swarmMemberName ? `@${child.swarmMemberName} · ${child.title}` : child.title}</span>
                    <span className="subagent-session-meta">
                      {child.agentLabel}
                      <i aria-hidden="true" />
                      {child.partial ? 'Partial' : child.status === 'running' ? 'Working' : child.status}
                      {(child.isolation === 'staging' || child.isolation === 'branch' || child.isolation === 'share')
                        ? ` · ${child.mergeStatus === 'merged' ? 'merged' : child.mergeStatus === 'clean' ? 'clean' : child.branchName || (child.isolation === 'staging' ? 'isolated' : 'worktree')}`
                        : ''}
                    </span>
                  </span>
                  <span className="subagent-session-side">
                    {child.writeLease === 'held' ? (
                      <span className="subagent-session-lease" title="Write lease held">
                        <ShieldCheck size={10} />
                      </span>
                    ) : null}
                  </span>
                </button>
              ))}
            </div>
          )}
        </Fragment>
      ))}
      {remaining > 0 && (
        <button
          type="button"
          className="agent-history-more"
          onClick={() => setVisibleCount(count => count + AGENT_HISTORY_WINDOW_SIZE)}
          aria-label={`Show older sessions, ${remaining} remaining`}
        >
          <span>Show older sessions</span>
          <small>{remaining} more</small>
        </button>
      )}
      {popupNode}
    </nav>
  );
}

export interface AgentHistorySidebarShellProps {
  hidden: boolean;
  onHide: () => void;
  onNewTask: () => void;
  children: React.ReactNode;
}

export function AgentHistorySidebarShell({
  hidden,
  onHide,
  onNewTask,
  children,
}: AgentHistorySidebarShellProps) {
  return (
    <aside className="agent-history-panel" aria-label="Agent history" aria-hidden={hidden} inert={hidden}>
      <div className="agent-history-header">
        <div>
          <strong>Projects</strong>
        </div>
        <button onClick={onHide} aria-label="Hide agent history" title="Hide agent history (Ctrl+B)">
          <PanelRightClose size={16} />
        </button>
      </div>
      {children}
      <div className="agent-history-footer">
        <button onClick={onNewTask} title="Start a new agent task (Ctrl+Shift+N)">
          <Plus size={16} /> New task
        </button>
      </div>
    </aside>
  );
}
