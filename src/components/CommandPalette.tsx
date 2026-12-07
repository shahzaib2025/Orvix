import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  Activity,
  Bot,
  Check,
  Compass,
  FileCode2,
  FolderPlus,
  History,
  House,
  KeyRound,
  LayoutDashboard,
  MessageSquare,
  PanelLeft,
  PanelRightOpen,
  PieChart,
  Plus,
  Search,
  Settings2,
  SlidersHorizontal,
  Sparkles,
  Terminal,
  Trash2,
  User,
  Wrench,
} from 'lucide-react';
import { thinkingLabel } from './openCodeModels';
import { SLASH_COMMANDS } from './agentPromptTemplates';
import {
  dispatchAgentPaletteAction,
  type PaletteActionDetail,
  type PaletteAgentSnapshot,
  type PaletteAgentTaskItem,
} from './commandPaletteEvents';
import './command-palette.css';

type PaletteItem = {
  id: string;
  group: 'Agent Actions' | 'Slash Workflows' | 'Recent Agent Tasks' | 'Navigate';
  title: string;
  subtitle?: string;
  keywords?: string;
  badge?: string;
  activeBadge?: boolean;
  icon: ReactNode;
  run: () => void;
};

export interface CommandPaletteProps {
  currentPage: string;
  initialOpen?: boolean;
  onNavigate: (page: string) => void;
  onToggleSidebar: () => void;
}

export default function CommandPalette({
  currentPage,
  initialOpen = true,
  onNavigate,
  onToggleSidebar,
}: CommandPaletteProps) {
  const [open, setOpen] = useState(initialOpen);
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [agentState, setAgentState] = useState<PaletteAgentSnapshot | null>(null);
  const [fallbackTasks, setFallbackTasks] = useState<PaletteAgentTaskItem[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onToggleEvent = () => setOpen(prev => !prev);
    const onOpenEvent = () => setOpen(true);
    window.addEventListener('orvix:toggle-command-palette', onToggleEvent);
    window.addEventListener('orvix:open-command-palette', onOpenEvent);
    return () => {
      window.removeEventListener('orvix:toggle-command-palette', onToggleEvent);
      window.removeEventListener('orvix:open-command-palette', onOpenEvent);
    };
  }, []);

  useEffect(() => {
    const onAgentData = (event: Event) => {
      const detail = (event as CustomEvent<PaletteAgentSnapshot>).detail;
      if (detail) setAgentState(detail);
    };
    window.addEventListener('orvix:palette-agent-data', onAgentData);
    return () => window.removeEventListener('orvix:palette-agent-data', onAgentData);
  }, []);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setSelectedIndex(0);
    window.dispatchEvent(new CustomEvent('orvix:palette-request'));
    if (!agentState && window.orvixDesktop?.readTaskHeaders) {
      void window.orvixDesktop.readTaskHeaders().then(raw => {
        if (!Array.isArray(raw)) return;
        const headers = raw
          .filter((item): item is { id: string; title: string } => Boolean(item && typeof (item as { id?: unknown }).id === 'string'))
          .slice(0, 8)
          .map(item => ({ id: item.id, title: String(item.title || 'Untitled task') }));
        setFallbackTasks(headers);
      }).catch(() => {});
    }
    requestAnimationFrame(() => inputRef.current?.focus());
  }, [open]);

  const runAgentCommand = useCallback((detail: PaletteActionDetail) => {
    const needsMount = !agentState;
    if (currentPage !== 'dashboard') {
      onNavigate('dashboard');
    }
    dispatchAgentPaletteAction(detail, needsMount || currentPage !== 'dashboard');
    setOpen(false);
  }, [agentState, currentPage, onNavigate]);

  const items = useMemo<PaletteItem[]>(() => {
    const list: PaletteItem[] = [];
    const variants = agentState?.thinkingVariants ?? [];

    list.push(
      {
        id: 'agent-new-task',
        group: 'Agent Actions',
        title: 'New Agent Task',
        subtitle: 'Start a clean Agent workspace thread',
        keywords: 'new chat create task agent',
        badge: 'Ctrl+Shift+N',
        icon: <Plus size={14} />,
        run: () => runAgentCommand({ type: 'new-task' }),
      },
      {
        id: 'agent-rewind',
        group: 'Agent Actions',
        title: 'Rewind Turn / Restore Before Prompt',
        subtitle: 'Pick an earlier prompt to undo chat and/or revert file edits (Esc Esc)',
        keywords: 'rewind undo checkpoint restore turn esc',
        icon: <History size={14} />,
        run: () => runAgentCommand({ type: 'rewind' }),
      },
      {
        id: 'agent-find-in-thread',
        group: 'Agent Actions',
        title: 'Find in Current Thread',
        subtitle: 'Search prompts and replies across loaded turns',
        keywords: 'find search grep filter message prompt reply',
        badge: 'Ctrl+Shift+F',
        icon: <Search size={14} />,
        run: () => runAgentCommand({ type: 'find-in-thread' }),
      },
      {
        id: 'agent-checkpoints',
        group: 'Agent Actions',
        title: 'Open Checkpoints & Rollback',
        subtitle: 'Inspect saved snapshots or restore workspace files',
        keywords: 'checkpoint rollback undo restore snapshot',
        icon: <History size={14} />,
        run: () => runAgentCommand({ type: 'checkpoints' }),
      },
      {
        id: 'agent-changes',
        group: 'Agent Actions',
        title: 'Open Workspace Files & Changes',
        subtitle: 'Browse project files, diffs, and previews',
        keywords: 'files changes diff preview workspace explorer',
        icon: <FileCode2 size={14} />,
        run: () => runAgentCommand({ type: 'changes' }),
      },
      {
        id: 'agent-model-picker',
        group: 'Agent Actions',
        title: 'Switch Agent Model / Provider',
        subtitle: agentState?.activeModelName
          ? `Current: ${agentState.activeModelName}${agentState.activeThinkingVariant ? ` (${thinkingLabel(agentState.activeThinkingVariant)})` : ''}`
          : 'Open provider and model catalog',
        keywords: 'model provider opencode kilo api thinking',
        badge: agentState?.activeModelName,
        icon: <SlidersHorizontal size={14} />,
        run: () => runAgentCommand({ type: 'model-picker' }),
      },
      {
        id: 'agent-workspace',
        group: 'Agent Actions',
        title: 'Choose Project Workspace Folder…',
        subtitle: 'Attach or switch a local workspace folder',
        keywords: 'folder open directory workspace project',
        icon: <FolderPlus size={14} />,
        run: () => runAgentCommand({ type: 'choose-workspace' }),
      },
      {
        id: 'agent-browser',
        group: 'Agent Actions',
        title: 'Open Orvix Browser',
        subtitle: 'Open built-in live preview and inspection browser',
        keywords: 'browser web preview inspect dom',
        icon: <Compass size={14} />,
        run: () => runAgentCommand({ type: 'browser' }),
      },
      {
        id: 'agent-history',
        group: 'Agent Actions',
        title: 'Toggle Agent Task History',
        subtitle: 'Show or hide the Projects & Tasks sidebar',
        keywords: 'history tasks sidebar projects',
        badge: 'Ctrl+B',
        icon: <PanelRightOpen size={14} />,
        run: () => runAgentCommand({ type: 'toggle-history' }),
      },
      {
        id: 'agent-keys',
        group: 'Agent Actions',
        title: 'Manage Provider API Keys',
        subtitle: 'Add, test, or switch API keys',
        keywords: 'keys credentials api token',
        icon: <KeyRound size={14} />,
        run: () => runAgentCommand({ type: 'keys' }),
      },
    );

    if (variants.length > 0) {
      list.push({
        id: 'agent-thinking-default',
        group: 'Agent Actions',
        title: 'Set Thinking Level: Default',
        subtitle: agentState?.activeModelName ? `Model: ${agentState.activeModelName}` : undefined,
        keywords: 'thinking reasoning effort default reset',
        badge: !agentState?.activeThinkingVariant ? 'Active' : undefined,
        activeBadge: !agentState?.activeThinkingVariant,
        icon: !agentState?.activeThinkingVariant ? <Check size={14} /> : <SlidersHorizontal size={14} />,
        run: () => runAgentCommand({ type: 'set-thinking', variant: null }),
      });
      for (const variant of variants) {
        const isCurrent = agentState?.activeThinkingVariant === variant;
        list.push({
          id: `agent-thinking-${variant}`,
          group: 'Agent Actions',
          title: `Set Thinking Level: ${thinkingLabel(variant)}`,
          subtitle: agentState?.activeModelName ? `Model: ${agentState.activeModelName}` : undefined,
          keywords: `thinking reasoning effort level ${variant} ${thinkingLabel(variant)}`,
          badge: isCurrent ? 'Active' : undefined,
          activeBadge: isCurrent,
          icon: isCurrent ? <Check size={14} /> : <SlidersHorizontal size={14} />,
          run: () => runAgentCommand({ type: 'set-thinking', variant }),
        });
      }
    }

    for (const cmd of SLASH_COMMANDS) {
      list.push({
        id: `slash-${cmd.command}`,
        group: 'Slash Workflows',
        title: cmd.label,
        subtitle: cmd.description,
        keywords: `slash command ${cmd.command} ${cmd.description}`,
        icon: cmd.command.includes('swarm') ? <Bot size={14} />
          : cmd.command.includes('cleanup') ? <Trash2 size={14} />
          : cmd.command.includes('test') ? <Terminal size={14} />
          : cmd.command.includes('fix') ? <Wrench size={14} />
          : cmd.command.includes('rollback') || cmd.command.includes('rewind') ? <History size={14} />
          : cmd.command.includes('review') || cmd.command.includes('create') ? <FileCode2 size={14} />
          : <Sparkles size={14} />,
        run: () => runAgentCommand({ type: 'slash', command: cmd.command }),
      });
    }

    const recentTasks = agentState?.tasks?.length ? agentState.tasks : fallbackTasks;
    for (const task of recentTasks.slice(0, 8)) {
      const isCurrent = agentState?.activeTaskId === task.id;
      list.push({
        id: `task-${task.id}`,
        group: 'Recent Agent Tasks',
        title: task.title || 'Untitled agent task',
        subtitle: task.status ? `Status: ${task.status}` : 'Switch to Agent session',
        keywords: `task session ${task.title} ${task.status ?? ''}`,
        badge: isCurrent ? 'Open' : task.status,
        activeBadge: isCurrent,
        icon: <Bot size={14} />,
        run: () => runAgentCommand({ type: 'open-task', taskId: task.id }),
      });
    }

    const navPages: Array<{ id: string; title: string; subtitle: string; icon: ReactNode; keywords?: string }> = [
      { id: 'home', title: 'Go to Home', subtitle: 'Fast or Thinking voice & chat workspace', icon: <House size={14} /> },
      { id: 'dashboard', title: 'Go to Agent Workspace', subtitle: 'Full autonomous coding and research agent', icon: <LayoutDashboard size={14} /> },
      { id: 'tiny-agents', title: 'Go to Tiny Agents', subtitle: 'Background monitors and automated workflows', icon: <Activity size={14} /> },
      { id: 'tools', title: 'Go to Tools', subtitle: 'Prompt tools and launchers', icon: <Wrench size={14} /> },
      { id: 'whatsapp', title: 'Go to WhatsApp', subtitle: 'WhatsApp automation dashboard and chat', icon: <MessageSquare size={14} /> },
      { id: 'reporting', title: 'Go to Insights', subtitle: 'Usage and activity reporting', icon: <PieChart size={14} /> },
      { id: 'api-manager', title: 'Go to API Manager', subtitle: 'Manage provider credentials and quotas', icon: <KeyRound size={14} /> },
      { id: 'settings', title: 'Go to Settings', subtitle: 'App, agent behaviors, timeline, and privacy settings', icon: <Settings2 size={14} /> },
      { id: 'profile', title: 'Go to Profile', subtitle: 'Account identity and workspace setup', icon: <User size={14} /> },
    ];

    for (const nav of navPages) {
      list.push({
        id: `nav-${nav.id}`,
        group: 'Navigate',
        title: nav.title,
        subtitle: nav.subtitle,
        keywords: `navigate page ${nav.id} ${nav.title} ${nav.subtitle}`,
        badge: currentPage === nav.id ? 'Current' : undefined,
        activeBadge: currentPage === nav.id,
        icon: nav.icon,
        run: () => {
          onNavigate(nav.id);
          setOpen(false);
        },
      });
    }

    list.push({
      id: 'ui-toggle-sidebar',
      group: 'Navigate',
      title: 'Toggle App Sidebar',
      subtitle: 'Collapse or expand left navigation sidebar',
      keywords: 'sidebar collapse expand toggle navigation',
      icon: <PanelLeft size={14} />,
      run: () => {
        onToggleSidebar();
        setOpen(false);
      },
    });

    return list;
  }, [agentState, fallbackTasks, currentPage, onNavigate, onToggleSidebar, runAgentCommand]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    const words = q.split(/\s+/).filter(Boolean);
    return items.filter(item => {
      const hay = `${item.title} ${item.subtitle ?? ''} ${item.group} ${item.keywords ?? ''}`.toLowerCase();
      return words.every(word => hay.includes(word));
    });
  }, [items, query]);

  const safeIndex = Math.min(selectedIndex, Math.max(0, filtered.length - 1));

  useEffect(() => {
    if (!open || !listRef.current) return;
    const selectedEl = listRef.current.querySelector('[data-palette-selected="true"]');
    if (selectedEl && typeof (selectedEl as HTMLElement).scrollIntoView === 'function') {
      (selectedEl as HTMLElement).scrollIntoView({ block: 'nearest' });
    }
  }, [safeIndex, open]);

  if (!open) return null;

  const grouped: Array<{ group: PaletteItem['group']; entries: Array<{ item: PaletteItem; flatIndex: number }> }> = [];
  const groupMap = new Map<PaletteItem['group'], Array<{ item: PaletteItem; flatIndex: number }>>();
  filtered.forEach((item, flatIndex) => {
    let bucket = groupMap.get(item.group);
    if (!bucket) {
      bucket = [];
      groupMap.set(item.group, bucket);
      grouped.push({ group: item.group, entries: bucket });
    }
    bucket.push({ item, flatIndex });
  });

  return createPortal(
    <div
      className="cmd-palette-backdrop"
      role="presentation"
      onMouseDown={event => {
        if (event.target === event.currentTarget) setOpen(false);
      }}
    >
      <div
        className="cmd-palette-panel"
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        onKeyDown={event => {
          if (event.key === 'Escape') {
            event.preventDefault();
            setOpen(false);
          } else if (event.key === 'ArrowDown') {
            event.preventDefault();
            setSelectedIndex(i => (filtered.length ? (i + 1) % filtered.length : 0));
          } else if (event.key === 'ArrowUp') {
            event.preventDefault();
            setSelectedIndex(i => (filtered.length ? (i - 1 + filtered.length) % filtered.length : 0));
          } else if (event.key === 'Enter' && filtered[safeIndex]) {
            event.preventDefault();
            filtered[safeIndex].run();
          }
        }}
      >
        <div className="cmd-palette-input-row">
          <Search size={16} className="cmd-palette-search-icon" aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            className="cmd-palette-input"
            value={query}
            placeholder="Type a command, slash workflow, task, thinking level, or page…"
            aria-label="Search commands and tasks"
            onChange={event => {
              setQuery(event.target.value);
              setSelectedIndex(0);
            }}
          />
          <span className="cmd-palette-kbd">Esc</span>
        </div>

        <div className="cmd-palette-list" ref={listRef} role="listbox" aria-label="Matching commands">
          {grouped.length === 0 ? (
            <div className="cmd-palette-empty">No matching commands or tasks.</div>
          ) : (
            grouped.map(section => (
              <div key={section.group}>
                <div className="cmd-palette-group-label">{section.group}</div>
                {section.entries.map(({ item, flatIndex }) => {
                  const selected = flatIndex === safeIndex;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      data-palette-selected={selected ? 'true' : undefined}
                      className={`cmd-palette-item${selected ? ' is-selected' : ''}`}
                      onMouseEnter={() => setSelectedIndex(flatIndex)}
                      onClick={() => item.run()}
                    >
                      <span className="cmd-palette-item-main">
                        <span className="cmd-palette-item-icon" aria-hidden="true">{item.icon}</span>
                        <span className="cmd-palette-item-text">
                          <span className="cmd-palette-item-title">{item.title}</span>
                          {item.subtitle && <span className="cmd-palette-item-sub">{item.subtitle}</span>}
                        </span>
                      </span>
                      {item.badge && (
                        <span className={`cmd-palette-item-badge${item.activeBadge ? ' is-active' : ''}`}>
                          {item.badge}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>

        <div className="cmd-palette-footer">
          <div className="cmd-palette-hints">
            <span>↑↓ Navigate</span>
            <span>↵ Run</span>
            <span>Esc Close</span>
          </div>
          <span>Ctrl / Cmd + K</span>
        </div>
      </div>
    </div>,
    document.body,
  );
}
