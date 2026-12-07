import { useEffect, useRef } from 'react';
import { Bot, FileCode2, MessageSquare } from 'lucide-react';
import type { SessionSummaryItem } from '../desktop';
import './session-mention-menu.css';

export interface WorkspaceMentionFile {
  path: string;
  relativePath: string;
}

export type MentionCandidate =
  | { kind: 'file'; key: string; file: WorkspaceMentionFile; basename: string; relativePath: string }
  | { kind: 'session'; key: string; session: SessionSummaryItem };

/**
 * Computes matching workspace files and past sessions for `@` mention autocomplete.
 * Shared between `SessionMentionMenu` and composer keyboard navigation so indices stay identical.
 */
export function buildMentionCandidates(
  sessions: SessionSummaryItem[],
  filterQuery: string,
  workspaceFiles: WorkspaceMentionFile[] = [],
): MentionCandidate[] {
  const MAX_FILE_MATCHES = 8;
  const q = filterQuery.trim().toLowerCase();
  const topFiles: { file: WorkspaceMentionFile; basename: string; score: number }[] = [];
  const compareFileMatch = (
    a: { basename: string; score: number },
    b: { basename: string; score: number },
  ) => a.score - b.score || a.basename.localeCompare(b.basename);

  const considerFile = (entry: { file: WorkspaceMentionFile; basename: string; score: number }) => {
    if (
      topFiles.length >= MAX_FILE_MATCHES &&
      compareFileMatch(entry, topFiles[topFiles.length - 1]) >= 0
    ) {
      return;
    }
    let insertAt = topFiles.length;
    while (insertAt > 0 && compareFileMatch(entry, topFiles[insertAt - 1]) < 0) {
      insertAt -= 1;
    }
    topFiles.splice(insertAt, 0, entry);
    if (topFiles.length > MAX_FILE_MATCHES) {
      topFiles.pop();
    }
  };

  for (const file of workspaceFiles) {
    const rel = file.relativePath || file.path;
    const normRel = rel.replace(/\\/g, '/');
    const lastSlash = normRel.lastIndexOf('/');
    const basename = lastSlash >= 0 ? normRel.slice(lastSlash + 1) : normRel;
    if (!q) {
      considerFile({ file, basename, score: 1 });
    } else {
      const lowerBase = basename.toLowerCase();
      if (lowerBase.startsWith(q)) considerFile({ file, basename, score: 0 });
      else if (lowerBase.includes(q)) considerFile({ file, basename, score: 1 });
      else if (normRel.toLowerCase().includes(q)) considerFile({ file, basename, score: 2 });
    }
  }

  const matchedSessions = q
    ? sessions.filter(s =>
        s.title.toLowerCase().includes(q) ||
        (s.preview && s.preview.toLowerCase().includes(q)) ||
        (s.lastReply && s.lastReply.toLowerCase().includes(q))
      )
    : sessions;

  const fileCandidates: MentionCandidate[] = topFiles.map(({ file, basename }) => ({
    kind: 'file',
    key: `file:${file.path}`,
    file,
    basename,
    relativePath: file.relativePath || file.path,
  }));

  const sessionLimit = fileCandidates.length > 0 ? 7 : 15;
  const sessionCandidates: MentionCandidate[] = matchedSessions.slice(0, sessionLimit).map(session => ({
    kind: 'session',
    key: `session:${session.id}`,
    session,
  }));

  return [...fileCandidates, ...sessionCandidates];
}

interface SessionMentionMenuProps {
  sessions: SessionSummaryItem[];
  workspaceFiles?: WorkspaceMentionFile[];
  candidates?: MentionCandidate[];
  filterQuery: string;
  selectedIndex: number;
  onSelect: (session: SessionSummaryItem) => void;
  onSelectFile?: (file: WorkspaceMentionFile) => void;
  onClose?: () => void;
}

export function SessionMentionMenu({
  sessions,
  workspaceFiles = [],
  candidates: providedCandidates,
  filterQuery,
  selectedIndex,
  onSelect,
  onSelectFile,
}: SessionMentionMenuProps) {
  const listRef = useRef<HTMLDivElement>(null);
  const candidates = providedCandidates ?? buildMentionCandidates(sessions, filterQuery, workspaceFiles);

  // Auto-scroll selected item into view
  useEffect(() => {
    if (!listRef.current) return;
    const selectedEl = listRef.current.children[selectedIndex] as HTMLElement | undefined;
    if (selectedEl) {
      selectedEl.scrollIntoView({ block: 'nearest' });
    }
  }, [selectedIndex]);

  return (
    <div
      className="session-mention-menu"
      role="listbox"
      aria-label="Mention a workspace file or session"
      onMouseDown={e => e.preventDefault()}
    >
      <div className="session-mention-list" ref={listRef}>
        {candidates.length === 0 ? (
          <div className="session-mention-empty">
            No files or sessions matching "@{filterQuery}"
          </div>
        ) : (
          candidates.map((candidate, index) => {
            const isSelected = index === selectedIndex;
            if (candidate.kind === 'file') {
              return (
                <button
                  key={candidate.key}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  className={`session-mention-item${isSelected ? ' is-selected' : ''}`}
                  onClick={() => onSelectFile?.(candidate.file)}
                >
                  <span className="session-mention-icon is-file">
                    <FileCode2 size={14} />
                  </span>
                  <span className="session-mention-title">{candidate.basename}</span>
                  <span className="session-mention-snippet">{candidate.relativePath}</span>
                  <span className="session-mention-kind">File</span>
                </button>
              );
            }

            const { session } = candidate;
            const isAgent = session.kind === 'agent_task';
            const rawSnippet = session.preview || session.lastReply || '';
            const isDuplicate = rawSnippet.trim().toLowerCase() === session.title.trim().toLowerCase();
            const snippet = (!rawSnippet || isDuplicate)
              ? (session.turnCount ? `${session.turnCount} ${isAgent ? 'turns' : 'messages'}` : '')
              : rawSnippet.trim().replace(/\s+/g, ' ');

            return (
              <button
                key={candidate.key}
                type="button"
                role="option"
                aria-selected={isSelected}
                className={`session-mention-item${isSelected ? ' is-selected' : ''}`}
                onClick={() => onSelect(session)}
              >
                <span className="session-mention-icon">
                  {isAgent ? <Bot size={14} /> : <MessageSquare size={14} />}
                </span>
                <span className="session-mention-title">{session.title}</span>
                {snippet ? <span className="session-mention-snippet">{snippet}</span> : null}
                <span className="session-mention-kind">{isAgent ? 'Agent' : 'Chat'}</span>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}

export default SessionMentionMenu;
