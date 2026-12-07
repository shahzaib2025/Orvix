import { useMemo, useState } from 'react';
import {
  Activity, AlertTriangle, ArrowLeft, ArrowRight, Bot, Brain, Check, CheckCircle2,
  ChevronDown, ChevronRight, Clock3, Cpu, FileCode2, FolderOpen,
  Gauge, Layers3, ListTree, LoaderCircle, PanelRightClose,
  PanelRightOpen, Search, ShieldCheck, Sparkles, Square, X,
} from 'lucide-react';
import './agent-subagents-preview.css';

type AgentKind = 'parent' | 'general' | 'explore';
type SessionStatus = 'running' | 'completed' | 'failed' | 'queued';
type EventKind = 'parent-brief' | 'assistant' | 'thought' | 'tool' | 'file' | 'summary' | 'error' | 'user';

type TranscriptEvent = {
  id: string;
  kind: EventKind;
  title?: string;
  text?: string;
  name?: string;
  detail?: string;
  status?: 'running' | 'completed' | 'failed';
  output?: string;
  tone?: 'neutral' | 'accent' | 'danger' | 'success';
};

type ChildSession = {
  id: string;
  agent: Exclude<AgentKind, 'parent'>;
  agentLabel: string;
  title: string;
  summary: string;
  status: SessionStatus;
  model: string;
  thinking: string;
  temperature: string;
  access: string;
  workspace: string;
  lease: 'held' | 'none' | 'waiting';
  tokens: string;
  context: string;
  elapsed: string;
  progress?: string;
  unread?: boolean;
  resultPending?: boolean;
  transcript: TranscriptEvent[];
};

const parent = {
  id: 'parent',
  title: 'Agency landing page',
  model: 'GPT Astra',
  thinking: 'High',
  temperature: '0.7',
  access: 'Full access',
  workspace: 'agency-site',
  elapsed: '4m 18s',
  status: 'running' as SessionStatus,
};

const children: ChildSession[] = [
  {
    id: 'general-hero',
    agent: 'general',
    agentLabel: 'General',
    title: 'Build hero section',
    summary: 'Composing the hero and wiring the primary call to action.',
    status: 'running',
    model: 'GPT Astra',
    thinking: 'High',
    temperature: '0.7',
    access: 'Full access',
    workspace: 'agency-site',
    lease: 'held',
    tokens: '18.4k',
    context: '14%',
    elapsed: '2m 14s',
    progress: 'Writing src/components/Hero.tsx',
    transcript: [
      { id: 'h-parent', kind: 'parent-brief', title: 'Task from parent', text: 'Build the hero section for the agency landing page. Use the recorded direction, keep the headline readable at 390px, and wire the primary action to #contact. Do not edit the nav or pricing sections.' },
      { id: 'h-assistant-1', kind: 'assistant', text: 'I’ll build the hero first, then check the narrow composition before returning the handoff.' },
      { id: 'h-thought-1', kind: 'thought', title: 'Plan', text: 'The existing layout is a single-page React app. Keep the hero self-contained, reuse the header spacing token, and add one responsive breakpoint at 760px. The primary action should stay above the fold.' },
      { id: 'h-tool-1', kind: 'tool', name: 'read_file', detail: 'src/App.tsx · 1–120', status: 'completed', output: 'Read the existing page shell and located the hero placeholder.' },
      { id: 'h-tool-2', kind: 'tool', name: 'read_file', detail: 'src/styles.css · 1–80', status: 'completed', output: 'Reused the page spacing and button tokens.' },
      { id: 'h-tool-3', kind: 'tool', name: 'write_file', detail: 'src/components/Hero.tsx', status: 'running', output: 'Applying the final responsive pass.' },
      { id: 'h-file-1', kind: 'file', title: 'src/components/Hero.tsx', text: 'New component · 118 lines' },
      { id: 'h-file-2', kind: 'file', title: 'src/styles.css', text: 'Modified · +24/−4' },
    ],
  },
  {
    id: 'explore-audit',
    agent: 'explore',
    agentLabel: 'Explore',
    title: 'Map existing sections',
    summary: 'Found the page shell, four section anchors and the current responsive breakpoints.',
    status: 'completed',
    model: 'GPT Astra',
    thinking: 'Medium',
    temperature: '0.4',
    access: 'Read-only',
    workspace: 'agency-site',
    lease: 'none',
    tokens: '8.1k',
    context: '6%',
    elapsed: '1m 08s',
    transcript: [
      { id: 'e-parent', kind: 'parent-brief', title: 'Task from parent', text: 'Inspect the current landing page. Map the section order, reusable tokens, and any existing responsive behavior. Return file and line references; do not edit.' },
      { id: 'e-assistant-1', kind: 'assistant', text: 'I’ll map the page structure and return the relevant anchors and tokens.' },
      { id: 'e-tool-1', kind: 'tool', name: 'read_file', detail: 'src/App.tsx', status: 'completed', output: 'Section order: Nav, Hero, Services, Work, Contact. Hero placeholder at line 42.' },
      { id: 'e-tool-2', kind: 'tool', name: 'search_files', detail: '"hero" in src', status: 'completed', output: '4 matches in App.tsx and styles.css.' },
      { id: 'e-summary', kind: 'summary', title: 'Handoff', text: 'Hero continues to line 116. Reuse .page and .cta tokens. The existing narrow breakpoint is 760px. No separate mobile navigation exists yet.' },
    ],
  },
  {
    id: 'general-mobile',
    agent: 'general',
    agentLabel: 'General',
    title: 'Repair mobile navigation',
    summary: 'The narrow nav build failed after touching the shared layout token.',
    status: 'failed',
    model: 'GPT Astra',
    thinking: 'Medium',
    temperature: '0.7',
    access: 'Full access',
    workspace: 'agency-site',
    lease: 'none',
    tokens: '11.7k',
    context: '9%',
    elapsed: '4m 02s',
    transcript: [
      { id: 'm-parent', kind: 'parent-brief', title: 'Task from parent', text: 'Fix the mobile navigation. Keep the desktop layout unchanged and verify the narrow menu opens and closes.' },
      { id: 'm-assistant-1', kind: 'assistant', text: 'I’m tracing the mobile menu first; I will stop if the shared token creates a regression outside this task.' },
      { id: 'm-thought-1', kind: 'thought', title: 'Diagnosis', text: 'The menu state is local, but the layout token is shared with the hero. A direct edit would affect both. The safer path is a scoped class, but the existing test expects the shared selector.' },
      { id: 'm-tool-1', kind: 'tool', name: 'shell', detail: 'npm run build', status: 'failed', output: 'src/components/Nav.tsx:88:7 — Type error: Property "open" does not exist on type "MenuState".' },
      { id: 'm-error', kind: 'error', title: 'Stopped safely', text: 'The build failed before the child wrote back to the parent workspace. Lease released. Parent review is required before retrying.' },
    ],
  },
  {
    id: 'general-copy',
    agent: 'general',
    agentLabel: 'General',
    title: 'Refine pricing copy',
    summary: 'Returned three concise pricing variants and a recommendation. No files changed.',
    status: 'completed',
    model: 'GPT Astra',
    thinking: 'Medium',
    temperature: '0.6',
    access: 'Full access',
    workspace: 'agency-site',
    lease: 'none',
    tokens: '6.9k',
    context: '5%',
    elapsed: '1m 46s',
    unread: true,
    resultPending: true,
    transcript: [
      { id: 'c-parent', kind: 'parent-brief', title: 'Task from parent', text: 'Review the pricing section and return three clearer variants. Do not edit files yet.' },
      { id: 'c-assistant-1', kind: 'assistant', text: 'I’ll keep the tiers unchanged and tighten only the copy around outcome, scope and next step.' },
      { id: 'c-summary', kind: 'summary', title: 'Result ready', text: 'Recommended: “Start with a clear scope. Add design and build in one focused sprint.” Two alternative variants are attached in the evidence. No workspace changes were recorded.' },
      { id: 'c-file', kind: 'file', title: 'evidence/pricing-copy.md', text: '3 variants · no source changes' },
    ],
  },
];

const statusCopy: Record<SessionStatus, string> = {
  running: 'Working',
  completed: 'Done',
  failed: 'Failed',
  queued: 'Queued',
};

const statusIcon = (status: SessionStatus, size = 13) => {
  if (status === 'running') return <LoaderCircle size={size} className="subagent-status-spin" aria-hidden="true" />;
  if (status === 'completed') return <Check size={size} aria-hidden="true" />;
  if (status === 'failed') return <X size={size} aria-hidden="true" />;
  return <Clock3 size={size} aria-hidden="true" />;
};

function AgentMark({ agent, size = 'normal' }: { agent: AgentKind; size?: 'normal' | 'small' }) {
  const Icon = agent === 'explore' ? Search : agent === 'parent' ? Bot : Sparkles;
  return <span className={`subagent-agent-mark is-${agent}${size === 'small' ? ' is-small' : ''}`} aria-hidden="true"><Icon size={size === 'small' ? 13 : 15} /></span>;
}

function StatusPill({ status, label }: { status: SessionStatus; label?: string }) {
  return <span className={`subagent-status-pill is-${status}`}>{statusIcon(status, 12)}<span>{label ?? statusCopy[status]}</span></span>;
}

function SessionRow({
  child,
  active,
  onOpen,
}: {
  child: ChildSession;
  active: boolean;
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      className={`subagent-session-row${active ? ' is-active' : ''}${child.resultPending ? ' has-result' : ''}`}
      onClick={onOpen}
      aria-current={active ? 'page' : undefined}
      aria-label={`${child.agentLabel} subagent, ${child.title}, ${statusCopy[child.status]}${child.resultPending ? ', result ready' : ''}`}
    >
      <span className={`subagent-tree-dot is-${child.status}`} aria-hidden="true">{statusIcon(child.status, 10)}</span>
      <AgentMark agent={child.agent} size="small" />
      <span className="subagent-session-copy">
        <span className="subagent-session-title">{child.title}</span>
        <span className="subagent-session-meta">
          {child.agentLabel}
          <i aria-hidden="true" />
          {child.status === 'running' ? child.progress : child.resultPending ? 'Result ready' : statusCopy[child.status]}
        </span>
      </span>
      <span className="subagent-session-side">
        {child.lease === 'held' ? <span className="subagent-session-lease" title="Write lease held"><ShieldCheck size={10} /></span> : null}
        <span className="subagent-session-time">{child.elapsed}</span>
        {child.unread ? <i className="subagent-unread-dot" aria-label="Unread result" /> : null}
      </span>
    </button>
  );
}

function ParentHandoffCard({ child, onOpen }: { child: ChildSession; onOpen: () => void }) {
  const isRunning = child.status === 'running';
  return (
    <article className={`subagent-handoff-card is-${child.status}${child.resultPending ? ' has-result' : ''}`}>
      <div className="subagent-handoff-head">
        <div className="subagent-handoff-identity">
          <AgentMark agent={child.agent} />
          <div>
            <strong>{child.agentLabel} subagent</strong>
            <span>{child.title}</span>
          </div>
        </div>
        <StatusPill status={child.status} label={child.resultPending ? 'Result ready' : isRunning ? 'Working' : undefined} />
      </div>
      <p className="subagent-handoff-summary">{isRunning ? child.progress : child.summary}</p>
      <div className="subagent-handoff-foot">
        <span>{child.model}</span>
        <i aria-hidden="true" />
        <span>{child.elapsed}</span>
        <i aria-hidden="true" />
        <span>{child.tokens} tokens</span>
        {child.lease === 'held' ? <><i aria-hidden="true" /><span className="subagent-lease-inline">Write lease held</span></> : null}
        <button type="button" onClick={onOpen}>Open session <ArrowRight size={13} /></button>
      </div>
      {isRunning ? <div className="subagent-handoff-progress" aria-hidden="true"><span /></div> : null}
    </article>
  );
}

function ParentView({ onOpenChild }: { onOpenChild: (id: string) => void }) {
  return (
    <div className="subagent-thread-scroll">
      <div className="subagent-thread-inner">
        <div className="subagent-thread-kicker"><span>Parent session</span><i /> working</div>
        <div className="subagent-user-message">
          Build the agency landing page. Keep the current brand direction, make the hero feel decisive, and check the page at desktop and narrow widths. Split only the isolated pieces.
        </div>
        <div className="subagent-assistant-message">
          <div className="subagent-message-author"><AgentMark agent="parent" /><span>Orvix</span><small>GPT Astra · High</small></div>
          <p>I’ll keep the page structure here and delegate the isolated pieces. Explore maps the existing shell first; General owns the hero write scope and the mobile repair. Copy review can run separately without touching the workspace.</p>
          <div className="subagent-plan-lines">
            <span><CheckCircle2 size={13} /> Parent owns the page and final integration</span>
            <span><FolderOpen size={13} /> agency-site · one writer at a time</span>
            <span><Layers3 size={13} /> 4 child sessions · 1 active</span>
          </div>
        </div>
        <div className="subagent-handoff-stack">
          {children.map(child => <ParentHandoffCard key={child.id} child={child} onOpen={() => onOpenChild(child.id)} />)}
        </div>
        <div className="subagent-assistant-message is-muted">
          <div className="subagent-message-author"><AgentMark agent="parent" /><span>Orvix</span><small>Next</small></div>
          <p>The hero and copy are still moving. I’m holding the parent write path until the lease clears, then I’ll review the composed page and run the final checks.</p>
        </div>
        <div className="subagent-pending-result">
          <span><Sparkles size={14} /> Background result waiting</span>
          <strong>Pricing copy</strong>
          <button type="button" onClick={() => onOpenChild('general-copy')}>Review handoff <ArrowRight size={13} /></button>
        </div>
      </div>
    </div>
  );
}

function ChildEvent({ event, agent, expanded, onToggle }: { event: TranscriptEvent; agent: Exclude<AgentKind, 'parent'>; expanded: boolean; onToggle: () => void }) {
  if (event.kind === 'parent-brief') {
    return (
      <div className="subagent-brief-card">
        <div className="subagent-brief-head"><Layers3 size={14} /><span>{event.title ?? 'Task from parent'}</span></div>
        <p>{event.text}</p>
      </div>
    );
  }
  if (event.kind === 'assistant' || event.kind === 'user') {
    return (
      <div className={`subagent-child-message${event.kind === 'user' ? ' is-user' : ''}`}>
        <div className="subagent-message-author">
          <AgentMark agent={event.kind === 'user' ? 'parent' : agent} size="small" />
          <span>{event.kind === 'user' ? 'Parent' : agent === 'explore' ? 'Explore' : 'General'}</span>
        </div>
        <p>{event.text}</p>
      </div>
    );
  }
  if (event.kind === 'thought') {
    return (
      <div className={`subagent-thought-card${expanded ? ' is-expanded' : ''}`}>
        <button type="button" onClick={onToggle} aria-expanded={expanded}>
          <span><Brain size={13} /> {event.title ?? 'Thinking'}</span>
          {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        </button>
        {expanded ? <p>{event.text}</p> : null}
      </div>
    );
  }
  if (event.kind === 'summary') {
    return (
      <div className="subagent-summary-card">
        <div className="subagent-summary-head"><CheckCircle2 size={14} /><span>{event.title ?? 'Handoff'}</span></div>
        <p>{event.text}</p>
      </div>
    );
  }
  if (event.kind === 'error') {
    return (
      <div className="subagent-error-card">
        <div><AlertTriangle size={15} /><strong>{event.title ?? 'Stopped'}</strong></div>
        <p>{event.text}</p>
      </div>
    );
  }
  if (event.kind === 'file') {
    return (
      <div className="subagent-file-card">
        <FileCode2 size={15} />
        <div><strong>{event.title}</strong><span>{event.text}</span></div>
        <ArrowRight size={13} />
      </div>
    );
  }
  return (
    <div className={`subagent-tool-card${expanded ? ' is-expanded' : ''} is-${event.status ?? 'completed'}`}>
      <button type="button" onClick={onToggle} aria-expanded={expanded}>
        <span className="subagent-tool-icon">{statusIcon(event.status ?? 'completed', 12)}</span>
        <span className="subagent-tool-main"><strong>{event.name}</strong><span>{event.detail}</span></span>
        {event.status === 'running' ? <span className="subagent-tool-running">Running</span> : event.status === 'failed' ? <span className="subagent-tool-failed">Failed</span> : <span className="subagent-tool-done">Done</span>}
        {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
      </button>
      {expanded ? <pre>{event.output}</pre> : null}
    </div>
  );
}

function ChildView({ child, onBack, onPrevious, onNext, hasPrevious, hasNext }: {
  child: ChildSession;
  onBack: () => void;
  onPrevious: () => void;
  onNext: () => void;
  hasPrevious: boolean;
  hasNext: boolean;
}) {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  return (
    <div className="subagent-child-view">
      <div className="subagent-child-head">
        <div className="subagent-child-breadcrumb">
          <button type="button" onClick={onBack} aria-label="Back to parent session"><ArrowLeft size={14} /> Parent</button>
          <ChevronRight size={12} />
          <span>{child.agentLabel}</span>
        </div>
        <div className="subagent-child-actions">
          <button type="button" onClick={onPrevious} disabled={!hasPrevious} aria-label="Previous sibling session"><ArrowLeft size={14} /></button>
          <button type="button" onClick={onNext} disabled={!hasNext} aria-label="Next sibling session"><ArrowRight size={14} /></button>
          <span className="subagent-child-divider" aria-hidden="true" />
          <button type="button" className="subagent-child-parent-link" onClick={onBack}>Open parent</button>
        </div>
      </div>
      <div className="subagent-child-titlebar">
        <div className="subagent-child-title">
          <AgentMark agent={child.agent} />
          <div><span>{child.agentLabel} subagent</span><h1>{child.title}</h1></div>
        </div>
        <div className="subagent-child-title-meta">
          <StatusPill status={child.status} label={child.resultPending ? 'Result ready' : undefined} />
          <span className="subagent-child-elapsed"><Clock3 size={12} /> {child.elapsed}</span>
          {child.lease === 'held' ? <span className="subagent-lease-badge"><ShieldCheck size={12} /> Write lease</span> : null}
        </div>
      </div>
      <div className="subagent-thread-scroll subagent-child-scroll">
        <div className="subagent-thread-inner subagent-child-inner">
          {child.transcript.map(event => (
            <ChildEvent
              key={event.id}
              event={event}
              agent={child.agent}
              expanded={expanded[event.id] ?? (event.kind === 'thought' && event.id === 'm-thought-1')}
              onToggle={() => setExpanded(current => ({ ...current, [event.id]: !current[event.id] }))}
            />
          ))}
          {child.status === 'running' ? (
            <div className="subagent-live-activity" role="status">
              <span className="subagent-live-dot" aria-hidden="true" />
              <span>{child.progress}</span>
              <small>working</small>
            </div>
          ) : null}
        </div>
      </div>
      <div className="subagent-metadata-bar">
        <div className="subagent-metadata-main">
          <span className="subagent-metadata-agent"><AgentMark agent={child.agent} size="small" /><strong>{child.agentLabel}</strong></span>
          <span><Cpu size={12} />{child.model}</span>
          <span><Brain size={12} />{child.thinking}</span>
          <span><Gauge size={12} />Temp {child.temperature}</span>
          <span><ShieldCheck size={12} />{child.access}</span>
          <span><FolderOpen size={12} />{child.workspace}</span>
          {child.lease === 'held' ? <span className="is-lease"><ShieldCheck size={12} />Lease held</span> : null}
        </div>
        <div className="subagent-metadata-side">
          <span><Activity size={12} />{child.tokens} tokens</span>
          <span>{child.context} context</span>
          {child.status === 'running' ? <button type="button" className="subagent-cancel-button" aria-label="Cancel subagent"><Square size={11} />Cancel</button> : null}
        </div>
      </div>
    </div>
  );
}

function SessionSidebar({
  activeId,
  onOpenParent,
  onOpenChild,
  open,
  onClose,
}: {
  activeId: string;
  onOpenParent: () => void;
  onOpenChild: (id: string) => void;
  open: boolean;
  onClose: () => void;
}) {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const active = children.filter(item => item.status === 'running').length;
  const openChildren = children.filter(item => item.status !== 'completed');
  const completedChildren = children.filter(item => item.status === 'completed');
  return (
    <aside className={`subagent-session-sidebar${open ? ' is-open' : ''}`} aria-label="Agent sessions">
      <div className="subagent-sidebar-head">
        <div><strong>Sessions</strong><span>{active} active</span></div>
        <button type="button" onClick={onClose} aria-label="Close sessions"><PanelRightClose size={15} /></button>
      </div>
      <div className="subagent-sidebar-scroll">
        <button type="button" className={`subagent-parent-row${activeId === 'parent' ? ' is-active' : ''}`} onClick={onOpenParent} aria-current={activeId === 'parent' ? 'page' : undefined}>
          <span className="subagent-parent-icon"><Bot size={15} /></span>
          <span className="subagent-parent-copy"><strong>Parent agent</strong><span>{parent.title}</span></span>
          <span className={`subagent-tree-dot is-${parent.status}`} aria-hidden="true">{statusIcon(parent.status, 10)}</span>
        </button>
        <button type="button" className="subagent-tree-head" onClick={() => setCollapsed(current => ({ ...current, delegated: !current.delegated }))} aria-expanded={!collapsed.delegated}>
          <span><ChevronDown size={12} className={collapsed.delegated ? 'is-collapsed' : ''} />Delegated work</span><span>{openChildren.length}</span>
        </button>
        {!collapsed.delegated ? <div className="subagent-tree">
          <div className="subagent-tree-rail" aria-hidden="true" />
          {openChildren.map(child => <SessionRow key={child.id} child={child} active={activeId === child.id} onOpen={() => onOpenChild(child.id)} />)}
        </div> : null}
        <button type="button" className="subagent-sidebar-section-label" onClick={() => setCollapsed(current => ({ ...current, completed: !current.completed }))} aria-expanded={!collapsed.completed}>
          <span><ChevronDown size={11} className={collapsed.completed ? 'is-collapsed' : ''} />Completed</span><span>{completedChildren.length}</span>
        </button>
        {!collapsed.completed ? <div className="subagent-tree subagent-tree-completed">
          {completedChildren.map(child => <SessionRow key={child.id} child={child} active={activeId === child.id} onOpen={() => onOpenChild(child.id)} />)}
        </div> : null}
        <div className="subagent-sidebar-note">
          <ListTree size={14} />
          <p>Child sessions are view-only. The parent assigns work; children report back with evidence.</p>
        </div>
      </div>
      <div className="subagent-sidebar-foot">
        <span className="subagent-preview-dot" aria-hidden="true" />
        <span>UI preview · mock data</span>
        <span>v1</span>
      </div>
    </aside>
  );
}

export default function SubagentPreviewPage() {
  const [activeId, setActiveId] = useState('parent');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const activeChildIndex = children.findIndex(child => child.id === activeId);
  const activeChild = activeChildIndex >= 0 ? children[activeChildIndex] : null;
  const activeLease = useMemo(() => children.find(child => child.lease === 'held'), []);
  const openChild = (id: string) => { setActiveId(id); setSidebarOpen(false); };
  const openParent = () => { setActiveId('parent'); setSidebarOpen(false); };
  return (
    <div className="subagent-preview-page">
      <div className={`subagent-preview-shell${sidebarOpen ? ' sidebar-open' : ''}`}>
        <div className="subagent-preview-main">
          <header className="subagent-preview-topbar">
            <div className="subagent-preview-breadcrumb">
              {activeChild ? <button type="button" onClick={openParent} aria-label="Back to parent"><ArrowLeft size={15} /></button> : <span className="subagent-preview-mark"><Bot size={15} /></span>}
              <div><span>{activeChild ? 'Parent task' : 'Agent task'}</span><strong>{parent.title}</strong></div>
            </div>
            <div className="subagent-preview-topbar-actions">
              {activeChild ? <><StatusPill status={activeChild.status} label={activeChild.resultPending ? 'Result ready' : undefined} /><span className="subagent-topbar-stat"><Clock3 size={12} />{activeChild.elapsed}</span></> : <><StatusPill status={parent.status} label="Working" /><span className="subagent-topbar-stat"><Clock3 size={12} />{parent.elapsed}</span></>}
              <span className="subagent-topbar-divider" aria-hidden="true" />
              <span className="subagent-preview-tag">UI preview</span>
              <button type="button" className="subagent-mobile-sessions" onClick={() => setSidebarOpen(true)} aria-label="Open sessions"><PanelRightOpen size={16} /></button>
            </div>
          </header>
          {activeChild ? (
            <ChildView
              key={activeChild.id}
              child={activeChild}
              onBack={openParent}
              onPrevious={() => activeChildIndex > 0 && openChild(children[activeChildIndex - 1].id)}
              onNext={() => activeChildIndex < children.length - 1 && openChild(children[activeChildIndex + 1].id)}
              hasPrevious={activeChildIndex > 0}
              hasNext={activeChildIndex < children.length - 1}
            />
          ) : (
            <>
              <ParentView onOpenChild={openChild} />
              <div className="subagent-parent-composer">
                <div className="subagent-parent-composer-main">
                  {activeLease ? <div className="subagent-parent-lock"><ShieldCheck size={13} /><span>Parent writes paused while <strong>{activeLease.agentLabel}</strong> owns <code>{activeLease.workspace}</code>.</span></div> : <div className="subagent-parent-lock is-clear"><CheckCircle2 size={13} /><span>Parent write path is clear.</span></div>}
                  <div className="subagent-fake-input"><span>Message the parent agent…</span><kbd>↵</kbd></div>
                </div>
                <div className="subagent-parent-composer-meta">
                  <span><Cpu size={12} />{parent.model}</span>
                  <span><Brain size={12} />{parent.thinking}</span>
                  <span><ShieldCheck size={12} />{parent.access}</span>
                  <span className="subagent-composer-hint">Preview only</span>
                </div>
              </div>
            </>
          )}
        </div>
        <SessionSidebar activeId={activeId} onOpenParent={openParent} onOpenChild={openChild} open={sidebarOpen} onClose={() => setSidebarOpen(false)} />
        {sidebarOpen ? <button type="button" className="subagent-session-scrim" aria-label="Dismiss sessions overlay" onClick={() => setSidebarOpen(false)} /> : null}
      </div>
    </div>
  );
}
