import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, ChevronRight, FileCode2, History, LoaderCircle, RotateCcw, X } from 'lucide-react';
import { formatClockTime } from '../dateFormat';
import './agent-rewind-dialog.css';

type RollbackPreviewLine = {
  type: 'context' | 'addition' | 'deletion' | 'truncated';
  text: string;
};

type RollbackAction = {
  file: string;
  action: 'reverted' | 'deleted';
  added?: number;
  deleted?: number;
  binary?: boolean;
  previewLines?: RollbackPreviewLine[];
};

export type RewindTurnOption = {
  id: string;
  prompt: string;
  createdAt: number;
  status: string;
  checkpointId: string | null;
};

export interface AgentRewindDialogProps {
  taskId: string;
  turns: RewindTurnOption[];
  initialTurnId?: string | null;
  disabled?: boolean;
  onClose: () => void;
  onConfirmRewind: (options: {
    turnId: string;
    checkpointId: string | null;
    revertFiles: boolean;
    mode: 'both' | 'files-only';
  }) => Promise<void>;
}

function shortPathLabel(filePath: string): string {
  const parts = filePath.replace(/\\/g, '/').split('/').filter(Boolean);
  if (parts.length <= 2) return parts.join('/');
  return `…/${parts.slice(-2).join('/')}`;
}

export default function AgentRewindDialog({
  taskId,
  turns,
  initialTurnId = null,
  disabled = false,
  onClose,
  onConfirmRewind,
}: AgentRewindDialogProps) {
  const orderedTurns = useMemo(() => [...turns].reverse(), [turns]);
  const defaultTurnId = useMemo(() => {
    if (initialTurnId && turns.some(t => t.id === initialTurnId)) return initialTurnId;
    const latestWithCp = [...turns].reverse().find(t => Boolean(t.checkpointId));
    return latestWithCp?.id ?? orderedTurns[0]?.id ?? '';
  }, [initialTurnId, turns, orderedTurns]);

  const [selectedTurnId, setSelectedTurnId] = useState(defaultTurnId);
  const selectedTurn = useMemo(
    () => turns.find(t => t.id === selectedTurnId) ?? orderedTurns[0] ?? null,
    [turns, selectedTurnId, orderedTurns],
  );
  const activeCheckpointId = selectedTurn?.checkpointId ?? null;

  const [revertFiles, setRevertFiles] = useState(Boolean(activeCheckpointId));
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [previewActions, setPreviewActions] = useState<RollbackAction[] | null>(null);
  const [previewError, setPreviewError] = useState('');
  const [expandedFiles, setExpandedFiles] = useState<Record<string, boolean>>({});
  const [busyMode, setBusyMode] = useState<'both' | 'files-only' | null>(null);

  useEffect(() => {
    setRevertFiles(Boolean(activeCheckpointId));
    setPreviewError('');
    setExpandedFiles({});
    if (!activeCheckpointId || !window.orvixDesktop?.previewAgentCheckpointRollback) {
      setPreviewActions(null);
      setLoadingPreview(false);
      return;
    }
    let alive = true;
    setLoadingPreview(true);
    void window.orvixDesktop
      .previewAgentCheckpointRollback(taskId, activeCheckpointId)
      .then(preview => {
        if (!alive) return;
        const actions = Array.isArray(preview?.actions) ? preview.actions : [];
        setPreviewActions(actions);
        if (actions.length === 1 && (actions[0].previewLines?.length ?? 0) > 0) {
          setExpandedFiles({ [`${actions[0].action}:${actions[0].file}`]: true });
        }
      })
      .catch(err => {
        if (!alive) return;
        setPreviewActions(null);
        setPreviewError(err instanceof Error ? err.message : 'Could not inspect checkpoint diff.');
      })
      .finally(() => {
        if (alive) setLoadingPreview(false);
      });
    return () => {
      alive = false;
    };
  }, [taskId, activeCheckpointId]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busyMode) {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [busyMode, onClose]);

  const handleConfirm = async (mode: 'both' | 'files-only') => {
    if (!selectedTurn || disabled || busyMode) return;
    setBusyMode(mode);
    setPreviewError('');
    try {
      await onConfirmRewind({
        turnId: selectedTurn.id,
        checkpointId: activeCheckpointId,
        revertFiles: mode === 'files-only' ? true : revertFiles,
        mode,
      });
      onClose();
    } catch (err) {
      setPreviewError(err instanceof Error ? err.message : 'Could not complete rewind.');
      setBusyMode(null);
    }
  };

  return createPortal(
    <div
      className="agent-rewind-backdrop"
      role="presentation"
      onMouseDown={event => {
        if (event.target === event.currentTarget && !busyMode) onClose();
      }}
    >
      <div
        className="agent-rewind-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Rewind session checkpoint"
      >
        <div className="agent-rewind-head">
          <div className="agent-rewind-title-row">
            <span className="agent-rewind-icon" aria-hidden="true">
              <History size={15} />
            </span>
            <div>
              <h3>{initialTurnId ? 'Undo to before this prompt?' : 'Rewind to checkpoint'}</h3>
              <p>Restore conversation context and optionally revert workspace file changes.</p>
            </div>
          </div>
          <button
            type="button"
            className="agent-rewind-close"
            aria-label="Close rewind dialog"
            disabled={Boolean(busyMode)}
            onClick={onClose}
          >
            <X size={14} />
          </button>
        </div>

        {!initialTurnId && orderedTurns.length > 0 && (
          <div className="agent-rewind-turns" role="listbox" aria-label="Session turns">
            {orderedTurns.map(turn => {
              const isSelected = turn.id === selectedTurn?.id;
              const label = turn.prompt.trim().replace(/\s+/g, ' ').slice(0, 90) || '(Attachment / command)';
              return (
                <button
                  key={turn.id}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  className={`agent-rewind-turn-item${isSelected ? ' is-selected' : ''}`}
                  onClick={() => setSelectedTurnId(turn.id)}
                >
                  <span className="agent-rewind-turn-copy">
                    <span className="agent-rewind-turn-prompt">{label}</span>
                    <span className="agent-rewind-turn-time">{formatClockTime(turn.createdAt)}</span>
                  </span>
                  {turn.checkpointId && (
                    <span className="agent-rewind-turn-badge">
                      <FileCode2 size={11} aria-hidden="true" />
                      <span>Files edited</span>
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}

        {selectedTurn ? (
          <div className="agent-rewind-detail">
            {initialTurnId && (
              <div className="agent-rewind-prompt-quote">
                <span>Prompt</span>
                <p>{selectedTurn.prompt.trim().slice(0, 180) || '(Empty prompt)'}</p>
              </div>
            )}

            <label className={`agent-rewind-toggle${!activeCheckpointId ? ' is-disabled' : ''}`}>
              <input
                type="checkbox"
                checked={Boolean(activeCheckpointId) && revertFiles}
                disabled={!activeCheckpointId || Boolean(busyMode)}
                onChange={event => setRevertFiles(event.target.checked)}
              />
              <span>
                <strong>Revert workspace file changes</strong>
                <small>
                  {activeCheckpointId
                    ? 'Restore files modified or created from this turn onward'
                    : 'No workspace file edits recorded for this turn'}
                </small>
              </span>
            </label>

            {activeCheckpointId && revertFiles && (
              <div className="agent-rewind-preview-box">
                {loadingPreview ? (
                  <p className="agent-rewind-status">
                    <LoaderCircle size={12} className="agent-status-spin" aria-hidden="true" />
                    <span>Checking affected files…</span>
                  </p>
                ) : previewError ? (
                  <p className="agent-rewind-error" role="alert">{previewError}</p>
                ) : previewActions && previewActions.length > 0 ? (
                  <>
                    <div className="agent-rewind-preview-summary">
                      <span>
                        {previewActions.length} file{previewActions.length === 1 ? '' : 's'} affected
                      </span>
                      <span className="agent-rewind-file-stats">
                        {(() => {
                          const totalAdded = previewActions.reduce((sum, item) => sum + (item.added ?? 0), 0);
                          const totalDeleted = previewActions.reduce((sum, item) => sum + (item.deleted ?? 0), 0);
                          return (
                            <>
                              {totalAdded > 0 && <span className="is-added">+{totalAdded}</span>}
                              {totalDeleted > 0 && <span className="is-deleted">-{totalDeleted}</span>}
                            </>
                          );
                        })()}
                      </span>
                    </div>
                    <ul className="agent-rewind-files" aria-label="Files affected by rewind">
                      {previewActions.slice(0, 8).map(item => {
                        const rowKey = `${item.action}:${item.file}`;
                        const hasPreview = !item.binary && (item.previewLines?.length ?? 0) > 0;
                        const isExpanded = Boolean(expandedFiles[rowKey]);
                        return (
                          <li key={rowKey} className={`agent-rewind-file-item${isExpanded ? ' is-expanded' : ''}`}>
                            <button
                              type="button"
                              className={`agent-rewind-file-row${hasPreview ? ' is-expandable' : ''}`}
                              disabled={!hasPreview}
                              aria-expanded={hasPreview ? isExpanded : undefined}
                              onClick={() => {
                                if (!hasPreview) return;
                                setExpandedFiles(prev => ({ ...prev, [rowKey]: !prev[rowKey] }));
                              }}
                            >
                              <span className="agent-rewind-file-chevron" aria-hidden="true">
                                {hasPreview
                                  ? (isExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />)
                                  : null}
                              </span>
                              <span className={`agent-checkpoint-badge is-${item.action}`}>
                                {item.action === 'deleted' ? 'Delete' : 'Revert'}
                              </span>
                              <code title={item.file}>{shortPathLabel(item.file)}</code>
                              <span className="agent-rewind-file-stats">
                                {item.binary ? (
                                  <span className="is-binary">Binary</span>
                                ) : (
                                  <>
                                    {(item.added ?? 0) > 0 && <span className="is-added">+{item.added}</span>}
                                    {(item.deleted ?? 0) > 0 && <span className="is-deleted">-{item.deleted}</span>}
                                  </>
                                )}
                              </span>
                            </button>
                            {isExpanded && hasPreview && (
                              <div
                                className="agent-rewind-diff"
                                role="region"
                                aria-label={`Diff preview for ${shortPathLabel(item.file)}`}
                              >
                                {item.previewLines!.map((line, index) => (
                                  <div key={index} className={`agent-rewind-diff-line is-${line.type}`}>
                                    <span className="agent-rewind-diff-sign" aria-hidden="true">
                                      {line.type === 'addition'
                                        ? '+'
                                        : line.type === 'deletion'
                                          ? '-'
                                          : line.type === 'truncated'
                                            ? ''
                                            : ' '}
                                    </span>
                                    <span className="agent-rewind-diff-text">{line.text || ' '}</span>
                                  </div>
                                ))}
                              </div>
                            )}
                          </li>
                        );
                      })}
                      {previewActions.length > 8 && (
                        <li className="is-more">
                          +{previewActions.length - 8} more file{previewActions.length - 8 === 1 ? '' : 's'}
                        </li>
                      )}
                    </ul>
                  </>
                ) : (
                  <p className="agent-rewind-status">Workspace already matches this pre-turn snapshot.</p>
                )}
              </div>
            )}

            {(!activeCheckpointId || !revertFiles) && previewError && (
              <p className="agent-rewind-error" role="alert">{previewError}</p>
            )}
          </div>
        ) : (
          <p className="agent-rewind-status">No completed turns to rewind yet.</p>
        )}

        <div className="agent-rewind-actions">
          <button
            type="button"
            className="agent-rewind-cancel"
            disabled={Boolean(busyMode)}
            onClick={onClose}
          >
            Cancel
          </button>
          {selectedTurn && activeCheckpointId && revertFiles && (
            <button
              type="button"
              className="agent-rewind-secondary"
              disabled={disabled || Boolean(busyMode) || loadingPreview}
              onClick={() => void handleConfirm('files-only')}
            >
              {busyMode === 'files-only' ? 'Restoring files…' : 'Restore files only'}
            </button>
          )}
          {selectedTurn && (
            <button
              type="button"
              className="agent-rewind-primary"
              disabled={disabled || Boolean(busyMode) || (Boolean(activeCheckpointId) && revertFiles && loadingPreview)}
              onClick={() => void handleConfirm('both')}
            >
              <RotateCcw size={13} aria-hidden="true" />
              <span>
                {busyMode === 'both'
                  ? 'Rewinding…'
                  : activeCheckpointId && revertFiles
                    ? 'Undo & revert files'
                    : 'Undo chat only'}
              </span>
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
