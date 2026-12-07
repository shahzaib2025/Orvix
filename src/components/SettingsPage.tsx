import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ComponentType } from 'react';
import {
  ArrowRight,
  Bot,
  Brain,
  ChevronRight,
  HardDrive,
  Layers,
  LayoutGrid,
  Monitor,
  Palette,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  X,
} from 'lucide-react';
import CompanionMemories from './CompanionMemories';
import FastWorkSettings from './FastWorkSettings';
import StartupSettings from './StartupSettings';
import DesktopBarSettings from './DesktopBarSettings';
import PetSettings from './PetSettings';
import PcMonitorSettings from './PcMonitorSettings';
import MobileAccessSettings from './MobileAccessSettings';
import { AboutUpdates } from './AboutUpdates';
import SubagentSettings from './SubagentSettings';
import TimelineSettings from './TimelineSettings';
import AgentBehaviorsPage from './AgentBehaviorsPage';
import DesignPacksSettings from './DesignPacksSettings';
import { AgentActivityTimeline, AgentTurnStatus } from './AgentActivityTimeline';
import type { AgentActivityItem } from './AgentActivityTimeline';
import AgentCompletionCard from './AgentCompletionCard';
import {
  TIMELINE_PRESET_META,
  isTimelineCustomized,
  setTimelineLevel,
  useTimelinePreferences,
} from './timelinePreferences';
import {
  loadSavedOutputProfile,
  outputProfileLabel,
  type AgentOutputProfile,
} from '../agentOutputProfiles';
import { designPack, useDesignPack } from '../designPacks';
import './settings-page.css';

type Project = { id: string; name: string };
type SettingsPageProps = {
  projects: Project[];
  reduceMotion: boolean;
  setReduceMotion: (value: boolean) => void;
};

type SettingsTabId =
  | 'overview'
  | 'preferences'
  | 'timeline'
  | 'agent'
  | 'designs'
  | 'design-profile'
  | 'memories'
  | 'desktop'
  | 'mobile'
  | 'system'
  | 'about';

interface NavItem {
  id: SettingsTabId;
  label: string;
  group: 'Workspace' | 'Intelligence' | 'Connectivity & System';
  description: string;
  icon: ComponentType<{ size?: number; className?: string }>;
  /** Child rows render nested under this parent and never head their own group. */
  parent?: SettingsTabId;
}

const NAV_ITEMS: readonly NavItem[] = [
  {
    id: 'overview',
    label: 'Overview',
    group: 'Workspace',
    description: 'Summary of active Orvix preferences, output detail, and background services.',
    icon: LayoutGrid,
  },
  {
    id: 'preferences',
    label: 'Preferences',
    group: 'Workspace',
    description: 'Interface motion, display ergonomics, and local-first device storage.',
    icon: SlidersHorizontal,
  },
  {
    id: 'timeline',
    label: 'Timeline & Output',
    group: 'Workspace',
    description: 'Control how thinking blocks, tool runs, diffs, and completion summaries appear.',
    icon: Layers,
  },
  {
    id: 'agent',
    label: 'Agent & Profiles',
    group: 'Intelligence',
    description: 'Design profile automation, Fast voice controls, and custom subagent definitions.',
    icon: Bot,
  },
  {
    id: 'designs',
    label: 'Designs',
    group: 'Intelligence',
    parent: 'agent',
    description: 'The design language Orvix applies to new work, and where it changes hands.',
    icon: Palette,
  },
  {
    id: 'design-profile',
    label: 'Design profile',
    group: 'Intelligence',
    parent: 'agent',
    description: 'How much design work a turn does, from no design pass up to Design MAX.',
    icon: Sparkles,
  },
  {
    id: 'memories',
    label: 'Memories',
    group: 'Intelligence',
    description: 'Review, search, and manage encrypted notes recalled across conversations.',
    icon: Brain,
  },
  {
    id: 'desktop',
    label: 'Desktop & Sensors',
    group: 'Connectivity & System',
    description: 'Configure the floating top bar, desktop pet companion, and system telemetry daemon.',
    icon: Monitor,
  },
  {
    id: 'mobile',
    label: 'Mobile & Pairing',
    group: 'Connectivity & System',
    description: 'Pair phones and tablets over LAN for live remote agent interaction.',
    icon: Smartphone,
  },
  {
    id: 'system',
    label: 'System & Startup',
    group: 'Connectivity & System',
    description: 'Windows login launch behavior, local storage details, and preference resets.',
    icon: HardDrive,
  },
  {
    id: 'about',
    label: 'About & Updates',
    group: 'Connectivity & System',
    description: 'Installed version, update checks, and the restart-to-install step.',
    icon: RefreshCw,
  },
];

interface SearchCatalogEntry {
  id: string;
  tab: SettingsTabId;
  category: string;
  title: string;
  summary: string;
  keywords: string;
}

const SEARCH_CATALOG: readonly SearchCatalogEntry[] = [
  {
    id: 'reduce-motion',
    tab: 'preferences',
    category: 'Preferences',
    title: 'Reduce motion',
    summary: 'Use simpler transitions throughout Orvix.',
    keywords: 'animation transitions accessibility motion ui',
  },
  {
    id: 'local-storage',
    tab: 'preferences',
    category: 'Preferences',
    title: 'Local storage & privacy',
    summary: 'Conversations and projects are saved on this device.',
    keywords: 'device local privacy disk sqlite indexeddb data',
  },
  {
    id: 'timeline-detail',
    tab: 'timeline',
    category: 'Timeline & Output',
    title: 'Timeline detail slider',
    summary: 'Switch between Minimal, Summary, Balanced, and Detailed timeline density.',
    keywords: 'output format compact summary minimal balanced detailed clutter',
  },
  {
    id: 'timeline-thinking',
    tab: 'timeline',
    category: 'Timeline & Output',
    title: 'Thinking & reasoning display',
    summary: 'Keep internal thoughts collapsed as a clickable pill, auto-expand, or hide.',
    keywords: 'thought reasoning pill collapse auto expand hide',
  },
  {
    id: 'timeline-tools',
    tab: 'timeline',
    category: 'Timeline & Output',
    title: 'Tool calls, file edits & shell commands',
    summary: 'Group reads/searches into single summary lines or auto-expand diffs and shell output.',
    keywords: 'grep read bash shell edits diff group advanced',
  },
  {
    id: 'output-profile',
    tab: 'agent',
    category: 'Agent & Profiles',
    title: 'Response style & output profiles',
    summary: 'Switch between Concise / Code-First, Ultra-concise, Pair Programmer, Educator, Structured Report, or Custom style instructions.',
    keywords: 'output style profile tone concise code first ultra pair programmer educator report verbose custom',
  },
  {
    id: 'design-language',
    tab: 'designs',
    category: 'Agent & Profiles',
    title: 'Design language',
    summary: 'Choose the design language Orvix applies to new work: Orvix Default, Hallmark, or Impeccable.',
    keywords: 'design pack language taste hallmark impeccable style look visual direction aesthetic',
  },
  {
    id: 'design-auto-step-down',
    tab: 'design-profile',
    category: 'Agent & Profiles',
    title: 'Auto step-down design profile',
    summary: 'Switch from Design MAX to Default automatically after building a website.',
    keywords: 'design max profile follow up edits step down',
  },
  {
    id: 'auto-step-down',
    tab: 'agent',
    category: 'Agent & Profiles',
    title: 'Auto step-down design profile',
    summary: 'Switch from Design MAX to Default automatically after building a website.',
    keywords: 'design max profile follow up edits',
  },
  {
    id: 'fast-profile',
    tab: 'agent',
    category: 'Agent & Profiles',
    title: 'Fast profile & Windows app control',
    summary: 'Voice interaction flow, Windows desktop control, and experimental recognition hints.',
    keywords: 'voice desktop control transcription hints bangla bengali hindi',
  },
  {
    id: 'subagent-profiles',
    tab: 'agent',
    category: 'Agent & Profiles',
    title: 'Custom subagent profiles',
    summary: 'Create, edit, or delete reusable subagents with isolated staging or shared workspaces.',
    keywords: 'subagents worker staging model prompt tools',
  },
  {
    id: 'memories',
    tab: 'memories',
    category: 'Memories',
    title: 'Companion memories',
    summary: 'Encrypted personal and project notes recalled in Fast and Thinking.',
    keywords: 'notes remember forget encryption scope',
  },
  {
    id: 'desktop-bar',
    tab: 'desktop',
    category: 'Desktop & Sensors',
    title: 'Desktop top bar',
    summary: 'Keep shortcuts, clock, and quick controls pinned above other windows.',
    keywords: 'topbar widget overlay shortcuts',
  },
  {
    id: 'desktop-pet',
    tab: 'desktop',
    category: 'Desktop & Sensors',
    title: 'Desktop pet',
    summary: 'Floating interactive companion window on your desktop.',
    keywords: 'pet mascot gpu cpu background',
  },
  {
    id: 'pc-monitor',
    tab: 'desktop',
    category: 'Desktop & Sensors',
    title: 'PC sensor monitor',
    summary: 'Background telemetry for active window, battery, volume, and brightness.',
    keywords: 'telemetry daemon battery volume brightness cpu',
  },
  {
    id: 'mobile-pairing',
    tab: 'mobile',
    category: 'Mobile & Pairing',
    title: 'Mobile live access & QR pairing',
    summary: 'Connect your phone over your local network with temporary pairing links.',
    keywords: 'phone remote qr code lan network',
  },
  {
    id: 'windows-startup',
    tab: 'system',
    category: 'System & Startup',
    title: 'Start Orvix at sign-in',
    summary: 'Launch Orvix minimized automatically when signing in to Windows.',
    keywords: 'boot login startup auto launch windows',
  },
];

const PREVIEW_SAMPLE_ITEMS: AgentActivityItem[] = [
  {
    kind: 'progress',
    id: 'preview-reason',
    category: 'provider_reasoning',
    providerId: 'orvix',
    providerLabel: 'Assistant',
    modelId: 'preview/model',
    text: 'Checking layout breakpoints and verifying spacing tokens across the navigation header before editing.',
    status: 'running',
    startedAt: 0,
    durationMs: 11400,
  },
  { kind: 'tool', id: 'pr-1', name: 'read_file', detail: 'src/components/Navbar.tsx', input: '{"file":"src/components/Navbar.tsx"}', output: 'Read 142 lines.', status: 'completed', startedAt: 1, durationMs: 25 },
  { kind: 'tool', id: 'pr-2', name: 'read_file', detail: 'src/styles/layout.css', input: '{"file":"src/styles/layout.css"}', output: 'Read 88 lines.', status: 'completed', startedAt: 2, durationMs: 20 },
  { kind: 'tool', id: 'pr-3', name: 'grep', detail: 'navbar-links', input: '{"pattern":"navbar-links"}', output: '4 matches across 2 files', status: 'completed', startedAt: 3, durationMs: 15 },
  { kind: 'tool', id: 'pr-4', name: 'edit_file', detail: 'src/components/Navbar.tsx', input: '{"file":"src/components/Navbar.tsx","oldString":"gap: 12px;","newString":"gap: 20px;\\nalign-items: center;"}', output: 'Updated Navbar.tsx', status: 'running', startedAt: 4, durationMs: 35 },
  { kind: 'tool', id: 'pr-5', name: 'bash', detail: 'npm run build', input: '{"command":"npm run build"}', output: 'Built cleanly in 4.2s', status: 'running', startedAt: 5, durationMs: 420 },
];

const PREVIEW_TURN_DONE = {
  id: 'preview-turn',
  prompt: 'Tighten navbar spacing and check build',
  status: 'done' as const,
  createdAt: Date.now() - 14000,
  completedAt: Date.now(),
  reply: 'Updated the navbar alignment tokens and verified the production build passes cleanly.',
  turnReport: {
    changes: [{ path: 'src/components/Navbar.tsx', folder: 'src/components', kind: 'modified' as const, added: 2, deleted: 1, binary: false }],
    recordedAt: Date.now(),
    comparisonsLimited: false,
    verification: { status: 'passed' as const, reason: '', checks: [] },
  },
};

function TimelineLivePreview() {
  const prefs = useTimelinePreferences();
  const [simulateRunning, setSimulateRunning] = useState(true);
  const items = useMemo(
    () => (simulateRunning
      ? PREVIEW_SAMPLE_ITEMS
      : PREVIEW_SAMPLE_ITEMS.map((item) => (typeof item !== 'string' && item.kind !== 'steer' ? { ...item, status: 'completed' as const } : item))),
    [simulateRunning],
  );
  const previewTurn = useMemo(
    () => ({
      ...PREVIEW_TURN_DONE,
      status: simulateRunning ? ('pending' as const) : ('done' as const),
      completedAt: simulateRunning ? undefined : PREVIEW_TURN_DONE.completedAt,
    }),
    [simulateRunning],
  );

  return (
    <section className="settings-preview-panel" aria-label="Live timeline preview">
      <div className="settings-preview-top">
        <div>
          <h3>Live timeline preview</h3>
          <p>Updates immediately as you change presets or Advanced controls above. Click any pill to test expanding it.</p>
        </div>
        <div className="timeline-segmented" role="radiogroup" aria-label="Preview turn state">
          <button
            type="button"
            role="radio"
            aria-checked={simulateRunning}
            className={`timeline-segmented-btn${simulateRunning ? ' is-active' : ''}`}
            onClick={() => setSimulateRunning(true)}
          >
            While running
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={!simulateRunning}
            className={`timeline-segmented-btn${!simulateRunning ? ' is-active' : ''}`}
            onClick={() => setSimulateRunning(false)}
          >
            Completed
          </button>
        </div>
      </div>

      <div className="settings-preview-frame">
        <div className="settings-preview-prompt">
          <span>Tighten navbar spacing and check build</span>
        </div>
        <AgentTurnStatus
          visible
          startedAt={previewTurn.createdAt}
          completedAt={previewTurn.completedAt}
          status={previewTurn.status}
          turnId="settings-live-preview"
          hasDetails
          preferences={prefs}
          summaryHint="3 inspected, 1 edit, 1 cmd"
        >
          <AgentActivityTimeline items={items} pending={simulateRunning} preferences={prefs} />
        </AgentTurnStatus>
        {!simulateRunning && (
          <>
            <p className="settings-preview-reply">{PREVIEW_TURN_DONE.reply}</p>
            <AgentCompletionCard turn={PREVIEW_TURN_DONE} onOpenFile={() => {}} preferences={prefs} />
          </>
        )}
      </div>
    </section>
  );
}

export default function SettingsPage({ projects, reduceMotion, setReduceMotion }: SettingsPageProps) {
  const [activeTab, setActiveTab] = useState<SettingsTabId>(() => {
    try {
      const pending = sessionStorage.getItem('orvix.pendingSettingsTab') as SettingsTabId | null;
      if (pending && NAV_ITEMS.some((item) => item.id === pending)) {
        sessionStorage.removeItem('orvix.pendingSettingsTab');
        return pending;
      }
    } catch {}
    return 'overview';
  });
  const [searchQuery, setSearchQuery] = useState('');
  const [agentTreeOpen, setAgentTreeOpen] = useState(() => {
    try {
      return localStorage.getItem('orvix.settingsAgentTree') === 'open';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    const onSettingsTab = (event: Event) => {
      const tab = (event as CustomEvent<{ tab?: SettingsTabId }>).detail?.tab;
      if (tab && NAV_ITEMS.some((item) => item.id === tab)) {
        setActiveTab(tab);
      }
    };
    window.addEventListener('orvix:settings-tab', onSettingsTab);
    return () => window.removeEventListener('orvix:settings-tab', onSettingsTab);
  }, []);

  const [autoStepDown, setAutoStepDown] = useState(() => {
    const saved = localStorage.getItem('orvix.autoStepDownDesign.v1');
    return saved === null ? true : saved === 'true';
  });
  const [outputProfile, setOutputProfile] = useState<AgentOutputProfile>(() => loadSavedOutputProfile().profile);

  const timelinePrefs = useTimelinePreferences();
  const designPackId = useDesignPack();
  const [summaryState, setSummaryState] = useState({
    desktopBar: false,
    pet: true,
    pcMonitor: true,
    memoriesEnabled: true,
    memoriesCount: 0,
    memoriesLimit: 250,
    startup: false,
    fastDesktop: false,
    subagentsCount: 0,
    remoteRunning: false,
  });

  const refreshSummary = useCallback(() => {
    const desktop = window.orvixDesktop;
    if (!desktop) return;
    desktop.getDesktopBarState?.().then((s) => setSummaryState((prev) => ({ ...prev, desktopBar: Boolean(s?.enabled) }))).catch(() => {});
    desktop.getPetState?.().then((s) => setSummaryState((prev) => ({ ...prev, pet: Boolean(s?.enabled ?? true) }))).catch(() => {});
    desktop.getPcMonitorState?.().then((s) => setSummaryState((prev) => ({ ...prev, pcMonitor: Boolean(s?.enabled ?? true) }))).catch(() => {});
    desktop.getStartupSettings?.().then((s) => setSummaryState((prev) => ({ ...prev, startup: Boolean(s?.enabled) }))).catch(() => {});
    desktop.getFastSettings?.().then((s) => setSummaryState((prev) => ({ ...prev, fastDesktop: Boolean(s?.desktopEnabled) }))).catch(() => {});
    desktop.getRemoteAccessState?.().then((s) => setSummaryState((prev) => ({ ...prev, remoteRunning: Boolean(s?.enabled || s?.status === 'on') }))).catch(() => {});
    desktop.getAgentSubagentProfiles?.().then((list) => setSummaryState((prev) => ({ ...prev, subagentsCount: Array.isArray(list) ? list.length : 0 }))).catch(() => {});
    desktop.listCompanionMemories?.().then((m) => setSummaryState((prev) => ({
      ...prev,
      memoriesEnabled: Boolean(m?.enabled ?? true),
      memoriesCount: Array.isArray(m?.records) ? m.records.length : 0,
      memoriesLimit: typeof m?.limit === 'number' ? m.limit : 250,
    }))).catch(() => {});
  }, []);

  useEffect(() => {
    refreshSummary();
    const desktop = window.orvixDesktop;
    const unsubs = [
      desktop?.onDesktopBarStateChanged?.(() => refreshSummary()),
      desktop?.onPetStateChanged?.(() => refreshSummary()),
      desktop?.onPcMonitorStateChanged?.(() => refreshSummary()),
      desktop?.onCompanionMemoryChanged?.(() => refreshSummary()),
    ];
    const onSettingsUpdated = () => {
      refreshSummary();
      const savedOutput = loadSavedOutputProfile();
      setOutputProfile(savedOutput.profile);
    };
    window.addEventListener('orvix:settings-updated', onSettingsUpdated);
    return () => {
      unsubs.forEach((u) => u?.());
      window.removeEventListener('orvix:settings-updated', onSettingsUpdated);
    };
  }, [refreshSummary]);

  const handleToggleAutoStepDown = () => {
    const next = !autoStepDown;
    setAutoStepDown(next);
    localStorage.setItem('orvix.autoStepDownDesign.v1', String(next));
    window.dispatchEvent(new CustomEvent('orvix:settings-updated', { detail: { key: 'autoStepDown', value: next } }));
  };

  const toggleQuickDesktopPet = async () => {
    const next = !summaryState.pet;
    try {
      if (window.orvixDesktop?.setPetEnabled) await window.orvixDesktop.setPetEnabled(next);
      setSummaryState((prev) => ({ ...prev, pet: next }));
    } catch {
      // Errors surface in the Desktop & Sensors subpage.
    }
  };

  const toggleQuickPcMonitor = async () => {
    const next = !summaryState.pcMonitor;
    try {
      if (window.orvixDesktop?.setPcMonitorEnabled) await window.orvixDesktop.setPcMonitorEnabled(next);
      setSummaryState((prev) => ({ ...prev, pcMonitor: next }));
    } catch {
      // Errors surface in the Desktop & Sensors subpage.
    }
  };

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const searchResults = useMemo(() => {
    if (!normalizedQuery) return [];
    return SEARCH_CATALOG.filter((entry) =>
      `${entry.title} ${entry.summary} ${entry.category} ${entry.keywords}`.toLowerCase().includes(normalizedQuery),
    );
  }, [normalizedQuery]);

  const activeNav = NAV_ITEMS.find((item) => item.id === activeTab) ?? NAV_ITEMS[0];
  const parentNav = activeNav.parent ? NAV_ITEMS.find((item) => item.id === activeNav.parent) ?? null : null;
  const agentChildren = NAV_ITEMS.filter((item) => item.parent === 'agent');
  const treeVisible = agentTreeOpen || agentChildren.some((item) => item.id === activeTab);
  const activePack = designPack(designPackId);
  const timelinePresetLabel = TIMELINE_PRESET_META[timelinePrefs.level].label;
  const timelineCustomized = isTimelineCustomized(timelinePrefs);

  const enabledFeatureCount = [
    reduceMotion,
    autoStepDown,
    summaryState.desktopBar,
    summaryState.pet,
    summaryState.pcMonitor,
    summaryState.memoriesEnabled,
    summaryState.startup,
    summaryState.fastDesktop,
  ].filter(Boolean).length;

  const groups: readonly NavItem['group'][] = ['Workspace', 'Intelligence', 'Connectivity & System'];

  const openPage = (id: SettingsTabId) => {
    setSearchQuery('');
    setActiveTab(id);
  };

  return (
    <div className="settings-shell">
      <aside className="settings-nav-rail" aria-label="Settings navigation">
        <div className="settings-rail-header">
          <h1>Settings</h1>
          <p>Device preferences, timeline layout, and companions.</p>
        </div>

        <label className="settings-search-box" aria-label="Search settings">
          <Search size={14} aria-hidden="true" />
          <input
            type="search"
            value={searchQuery}
            placeholder="Search settings..."
            onChange={(event) => setSearchQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && searchQuery) setSearchQuery('');
            }}
          />
          {searchQuery && (
            <button
              type="button"
              className="settings-search-clear"
              aria-label="Clear settings search"
              onClick={() => setSearchQuery('')}
            >
              <X size={13} aria-hidden="true" />
            </button>
          )}
        </label>

        <nav className="settings-nav-groups" aria-label="Settings sections">
          {groups.map((group) => (
            <div key={group} className="settings-nav-group">
              <span className="settings-nav-group-label">{group}</span>
              {NAV_ITEMS.filter((item) => item.group === group && !item.parent).map((item) => {
                const Icon = item.icon;
                const isActive = !normalizedQuery && activeTab === item.id;
                const children = NAV_ITEMS.filter((child) => child.parent === item.id);
                const childActive = children.some((child) => child.id === activeTab);
                return (
                  <div key={item.id} className={`settings-nav-entry${children.length ? ' has-children' : ''}`}>
                    <div className="settings-nav-row">
                      <button
                        type="button"
                        aria-current={isActive ? 'page' : undefined}
                        className={`settings-nav-btn${isActive ? ' is-active' : ''}${childActive ? ' is-parent-active' : ''}`}
                        onClick={() => openPage(item.id)}
                      >
                        <Icon size={15} aria-hidden="true" />
                        <span className="settings-nav-btn-label">{item.label}</span>
                        {item.id === 'timeline' && (
                          <span className="settings-nav-btn-pill">{timelinePresetLabel}</span>
                        )}
                        {item.id === 'memories' && summaryState.memoriesCount > 0 && (
                          <span className="settings-nav-btn-pill">{summaryState.memoriesCount}</span>
                        )}
                      </button>
                      {children.length > 0 && (
                        <button
                          type="button"
                          className={`settings-nav-caret${treeVisible ? ' is-open' : ''}`}
                          aria-expanded={treeVisible}
                          aria-controls={`settings-nav-children-${item.id}`}
                          aria-label={`${treeVisible ? 'Collapse' : 'Expand'} ${item.label} sections`}
                          onClick={() => {
                            const next = !treeVisible;
                            try { localStorage.setItem('orvix.settingsAgentTree', next ? 'open' : 'closed'); } catch {}
                            setAgentTreeOpen(next);
                          }}
                        >
                          <ChevronRight size={12} aria-hidden="true" />
                        </button>
                      )}
                    </div>
                    {children.length > 0 && treeVisible && (
                      <div className="settings-nav-children" id={`settings-nav-children-${item.id}`}>
                        {children.map((child) => {
                          const childIsActive = !normalizedQuery && activeTab === child.id;
                          return (
                            <button
                              key={child.id}
                              type="button"
                              aria-current={childIsActive ? 'page' : undefined}
                              className={`settings-nav-btn is-child${childIsActive ? ' is-active' : ''}`}
                              onClick={() => openPage(child.id)}
                            >
                              <span className="settings-nav-btn-label">{child.label}</span>
                              {child.id === 'designs' && (
                                <span className="settings-nav-btn-pill">{activePack.name.replace('Orvix Default', 'Orvix')}</span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="settings-rail-footer">
          <strong>{enabledFeatureCount} active options</strong>
          <span>Saved on this device · {projects.length} project{projects.length === 1 ? '' : 's'} indexed.</span>
        </div>
      </aside>

      <main className="settings-main" aria-live="polite">
        {normalizedQuery ? (
          <div className="settings-stack">
            <header className="settings-subpage-header">
              <div className="settings-breadcrumb-row">
                <div className="settings-breadcrumb">
                  <button type="button" onClick={() => setSearchQuery('')}>Settings</button>
                  <ChevronRight size={12} aria-hidden="true" />
                  <strong>Search</strong>
                </div>
                <span className="settings-status-tag">{searchResults.length} result{searchResults.length === 1 ? '' : 's'}</span>
              </div>
              <h2>Search results</h2>
              <p>Showing settings matching “{searchQuery.trim()}”. Select any result to jump straight to that page.</p>
            </header>

            {searchResults.length > 0 ? (
              <div className="settings-search-results">
                {searchResults.map((hit) => (
                  <button
                    key={hit.id}
                    type="button"
                    className="settings-search-hit"
                    onClick={() => openPage(hit.tab)}
                  >
                    <div className="settings-search-hit-copy">
                      <span className="settings-search-hit-meta">{hit.category}</span>
                      <strong>{hit.title}</strong>
                      <p>{hit.summary}</p>
                    </div>
                    <ArrowRight size={15} aria-hidden="true" />
                  </button>
                ))}
              </div>
            ) : (
              <div className="settings-search-empty">
                No settings matched “{searchQuery.trim()}”. Try searching for <code className="settings-code-inline">timeline</code>, <code className="settings-code-inline">thinking</code>, <code className="settings-code-inline">memories</code>, or <code className="settings-code-inline">startup</code>.
              </div>
            )}
          </div>
        ) : (
          <>
            <header className="settings-subpage-header">
              <div className="settings-breadcrumb-row">
                <div className="settings-breadcrumb">
                  <button type="button" onClick={() => openPage('overview')}>Settings</button>
                  <ChevronRight size={12} aria-hidden="true" />
                  {parentNav ? (
                    <>
                      <button type="button" onClick={() => openPage(parentNav.id)}>{parentNav.label}</button>
                      <ChevronRight size={12} aria-hidden="true" />
                    </>
                  ) : (
                    <>
                      <span>{activeNav.group}</span>
                      <ChevronRight size={12} aria-hidden="true" />
                    </>
                  )}
                  <strong>{activeNav.label}</strong>
                </div>
                <span className="settings-status-tag">
                  {activeTab === 'timeline'
                    ? `${timelinePresetLabel}${timelineCustomized ? ' · Custom' : ''}`
                    : activeTab === 'memories'
                      ? `${summaryState.memoriesCount}/${summaryState.memoriesLimit} saved`
                      : activeTab === 'designs'
                        ? activePack.name
                        : 'Saved locally'}
                </span>
              </div>
              <h2>{activeNav.label}</h2>
              <p>{activeNav.description}</p>
            </header>

            {(activeTab === 'designs' || activeTab === 'design-profile') && (
              <div className="settings-subpage-tabs" role="tablist" aria-label="Agent design sections">
                {agentChildren.map((child) => {
                  const childIsActive = activeTab === child.id;
                  return (
                    <button
                      key={child.id}
                      type="button"
                      role="tab"
                      aria-selected={childIsActive}
                      className={`settings-subpage-tab${childIsActive ? ' is-active' : ''}`}
                      onClick={() => openPage(child.id)}
                    >
                      {child.label}
                    </button>
                  );
                })}
              </div>
            )}

            {activeTab === 'overview' && (
              <div className="settings-stack">
                <div className="settings-bento-grid">
                  <article className="settings-bento-card is-wide">
                    <div className="settings-bento-top">
                      <div className="settings-bento-title-wrap">
                        <div className="settings-bento-icon" aria-hidden="true"><Layers size={15} /></div>
                        <div>
                          <strong>Timeline &amp; Output Presentation</strong>
                          <span>Preset: {timelinePresetLabel}{timelineCustomized ? ' (Customized)' : ''}</span>
                        </div>
                      </div>
                      <button type="button" className="settings-bento-link" onClick={() => openPage('timeline')}>
                        Configure <ArrowRight size={12} aria-hidden="true" />
                      </button>
                    </div>
                    <p className="settings-bento-desc">{TIMELINE_PRESET_META[timelinePrefs.level].description}</p>
                    <div className="settings-bento-pills">
                      <span className="settings-bento-pill is-on">Thinking: {timelinePrefs.thinking.replace('_', ' ')}</span>
                      <span className="settings-bento-pill">Tools: {timelinePrefs.toolCalls}</span>
                      <span className="settings-bento-pill">Edits: {timelinePrefs.fileEdits.replace('_', ' ')}</span>
                      <span className="settings-bento-pill">Shell: {timelinePrefs.shellCommands.replace('_', ' ')}</span>
                    </div>
                  </article>

                  <article className="settings-bento-card">
                    <div className="settings-bento-top">
                      <div className="settings-bento-title-wrap">
                        <div className="settings-bento-icon" aria-hidden="true"><Monitor size={15} /></div>
                        <div>
                          <strong>Desktop &amp; Sensors</strong>
                          <span>Background telemetry &amp; overlays</span>
                        </div>
                      </div>
                      <button type="button" className="settings-bento-link" onClick={() => openPage('desktop')}>
                        Manage <ArrowRight size={12} aria-hidden="true" />
                      </button>
                    </div>
                    <div className="settings-bento-pills">
                      <span className={`settings-bento-pill${summaryState.pet ? ' is-on' : ''}`}>Pet: {summaryState.pet ? 'On' : 'Off'}</span>
                      <span className={`settings-bento-pill${summaryState.pcMonitor ? ' is-on' : ''}`}>Sensor: {summaryState.pcMonitor ? 'On' : 'Off'}</span>
                      <span className={`settings-bento-pill${summaryState.desktopBar ? ' is-on' : ''}`}>Top bar: {summaryState.desktopBar ? 'On' : 'Off'}</span>
                    </div>
                  </article>

                  <article className="settings-bento-card">
                    <div className="settings-bento-top">
                      <div className="settings-bento-title-wrap">
                        <div className="settings-bento-icon" aria-hidden="true"><Bot size={15} /></div>
                        <div>
                          <strong>Agent &amp; Profiles</strong>
                          <span>Workflow automation &amp; subagents</span>
                        </div>
                      </div>
                      <button type="button" className="settings-bento-link" onClick={() => openPage('agent')}>
                        Configure <ArrowRight size={12} aria-hidden="true" />
                      </button>
                    </div>
                    <div className="settings-bento-pills">
                      <span className="settings-bento-pill is-on">Style: {outputProfileLabel(outputProfile)}</span>
                      <span className={`settings-bento-pill${autoStepDown ? ' is-on' : ''}`}>Step-down: {autoStepDown ? 'On' : 'Off'}</span>
                      <span className="settings-bento-pill">{summaryState.subagentsCount} custom subagent{summaryState.subagentsCount === 1 ? '' : 's'}</span>
                    </div>
                  </article>

                  <article className="settings-bento-card">
                    <div className="settings-bento-top">
                      <div className="settings-bento-title-wrap">
                        <div className="settings-bento-icon" aria-hidden="true"><Brain size={15} /></div>
                        <div>
                          <strong>Encrypted Memories</strong>
                          <span>{summaryState.memoriesCount} / {summaryState.memoriesLimit} notes stored</span>
                        </div>
                      </div>
                      <button type="button" className="settings-bento-link" onClick={() => openPage('memories')}>
                        Open <ArrowRight size={12} aria-hidden="true" />
                      </button>
                    </div>
                    <div className="settings-bento-pills">
                      <span className={`settings-bento-pill${summaryState.memoriesEnabled ? ' is-on' : ''}`}>
                        {summaryState.memoriesEnabled ? 'Recall enabled' : 'Recall paused'}
                      </span>
                    </div>
                  </article>

                  <article className="settings-bento-card">
                    <div className="settings-bento-top">
                      <div className="settings-bento-title-wrap">
                        <div className="settings-bento-icon" aria-hidden="true"><Smartphone size={15} /></div>
                        <div>
                          <strong>Mobile &amp; Startup</strong>
                          <span>Remote access &amp; boot behavior</span>
                        </div>
                      </div>
                      <button type="button" className="settings-bento-link" onClick={() => openPage('mobile')}>
                        Open <ArrowRight size={12} aria-hidden="true" />
                      </button>
                    </div>
                    <div className="settings-bento-pills">
                      <span className={`settings-bento-pill${summaryState.remoteRunning ? ' is-on' : ''}`}>Mobile: {summaryState.remoteRunning ? 'Active' : 'Idle'}</span>
                      <span className={`settings-bento-pill${summaryState.startup ? ' is-on' : ''}`}>Sign-in: {summaryState.startup ? 'On' : 'Off'}</span>
                    </div>
                  </article>
                </div>

                <section className="settings-panel" aria-labelledby="overview-quick-title">
                  <div className="settings-panel-header">
                    <h3 id="overview-quick-title">Quick controls</h3>
                    <p>Frequently toggled preferences synced immediately across Orvix.</p>
                  </div>
                  <div className="settings-rows">
                    <div className="settings-row">
                      <div className="settings-row-copy">
                        <strong>Reduce motion</strong>
                        <p>Use simpler transitions throughout Orvix.</p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={reduceMotion}
                        aria-label="Reduce motion"
                        className={`toggle${reduceMotion ? ' on' : ''}`}
                        onClick={() => setReduceMotion(!reduceMotion)}
                      >
                        <span />
                      </button>
                    </div>
                    <div className="settings-row">
                      <div className="settings-row-copy">
                        <strong>Auto step-down design profile</strong>
                        <p>Switch from Design MAX to Default automatically after initial site generation.</p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={autoStepDown}
                        aria-label="Auto step-down design profile"
                        className={`toggle${autoStepDown ? ' on' : ''}`}
                        onClick={handleToggleAutoStepDown}
                      >
                        <span />
                      </button>
                    </div>
                    <div className="settings-row">
                      <div className="settings-row-copy">
                        <strong>Desktop pet companion</strong>
                        <p>Turn off to close the floating mascot window and save GPU/CPU overhead.</p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={summaryState.pet}
                        aria-label="Quick toggle desktop pet"
                        className={`toggle${summaryState.pet ? ' on' : ''}`}
                        onClick={() => void toggleQuickDesktopPet()}
                      >
                        <span />
                      </button>
                    </div>
                    <div className="settings-row">
                      <div className="settings-row-copy">
                        <strong>PC sensor monitor</strong>
                        <p>Background telemetry for active window, battery, brightness, and volume.</p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={summaryState.pcMonitor}
                        aria-label="Quick toggle PC sensor monitor"
                        className={`toggle${summaryState.pcMonitor ? ' on' : ''}`}
                        onClick={() => void toggleQuickPcMonitor()}
                      >
                        <span />
                      </button>
                    </div>
                  </div>
                </section>
              </div>
            )}

            {activeTab === 'preferences' && (
              <div className="settings-stack">
                <section id="settings-appearance" className="settings-section" aria-labelledby="settings-appearance-title">
                  <div className="settings-section-heading">
                    <h2 id="settings-appearance-title">Appearance &amp; Accessibility</h2>
                    <p>Adjust motion and visual comfort across the desktop interface.</p>
                  </div>
                  <div className="settings-rows">
                    <div className="settings-row">
                      <div className="settings-row-copy">
                        <strong>Reduce motion</strong>
                        <p>Disable sliding drawer animations and smooth visual transitions throughout Orvix.</p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={reduceMotion}
                        aria-label="Reduce motion"
                        className={`toggle${reduceMotion ? ' on' : ''}`}
                        onClick={() => setReduceMotion(!reduceMotion)}
                      >
                        <span />
                      </button>
                    </div>
                    <div className="settings-row">
                      <div className="settings-row-copy">
                        <strong>Local storage</strong>
                        <p>Conversations and projects are saved on this device.</p>
                      </div>
                      <span className="settings-value">On this device</span>
                    </div>
                  </div>
                </section>

                <section className="settings-panel" aria-labelledby="storage-architecture-title">
                  <div className="settings-panel-header">
                    <h3 id="storage-architecture-title">Data &amp; Privacy Model</h3>
                    <p>How Orvix keeps sessions, memories, and artifacts local-first.</p>
                  </div>
                  <div className="settings-info-grid">
                    <div className="settings-info-tile">
                      <strong>Session persistence</strong>
                      <p>Turns, file snapshots, and rollback checkpoints stay stored locally in SQLite and IndexedDB.</p>
                    </div>
                    <div className="settings-info-tile">
                      <strong>Zero external sync</strong>
                      <p>Settings and project mappings never leave your Windows device except prompts sent to your chosen provider.</p>
                    </div>
                  </div>
                </section>
              </div>
            )}

            {activeTab === 'timeline' && (
              <div className="settings-stack">
                <TimelineSettings />
                <TimelineLivePreview />
              </div>
            )}

            {activeTab === 'agent' && (
              <div className="settings-stack">
                <section id="settings-output-profile" className="settings-section" aria-label="Agent Behaviors and Output Profiles">
                  <AgentBehaviorsPage embedded />
                </section>

                <section id="settings-fast" className="settings-section settings-fast-section" aria-label="Fast profile settings">
                  <FastWorkSettings />
                </section>

                <SubagentSettings />
              </div>
            )}

            {activeTab === 'designs' && (
              <div className="settings-stack">
                <DesignPacksSettings reduceMotion={reduceMotion} />
              </div>
            )}

            {activeTab === 'design-profile' && (
              <div className="settings-stack">
                <section id="settings-design-profile" className="settings-section" aria-labelledby="settings-design-profile-title">
                  <div className="settings-section-heading">
                    <h2 id="settings-design-profile-title">Design profile</h2>
                    <p>How much design work a turn does, from no design pass up to Design MAX.</p>
                  </div>
                  <div className="settings-rows">
                    <div className="settings-row">
                      <div className="settings-row-copy">
                        <strong>Auto step-down design profile</strong>
                        <p>Automatically switch from Design MAX to Default after building a website, allowing faster follow-up edits. Turn off to keep Design MAX active across all turns.</p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={autoStepDown}
                        aria-label="Auto step-down design profile"
                        className={`toggle${autoStepDown ? ' on' : ''}`}
                        onClick={handleToggleAutoStepDown}
                      >
                        <span />
                      </button>
                    </div>
                  </div>
                </section>

                <section className="settings-section" aria-labelledby="settings-design-packs-link-title">
                  <div className="settings-section-heading">
                    <h2 id="settings-design-packs-link-title">Design language</h2>
                    <p>Separate from the profile: this decides whose taste is applied, not how much design work happens.</p>
                  </div>
                  <div className="settings-rows">
                    <div className="settings-row">
                      <div className="settings-row-copy">
                        <strong>{activePack.name}</strong>
                        <p>{activePack.character}</p>
                      </div>
                      <button type="button" className="settings-bento-link" onClick={() => openPage('designs')}>
                        Choose <ArrowRight size={12} aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </section>
              </div>
            )}

            {activeTab === 'memories' && (
              <div className="settings-stack">
                <div id="settings-memories-wrapper" className="settings-section settings-memory-section">
                  <CompanionMemories projects={projects} />
                </div>
              </div>
            )}

            {activeTab === 'desktop' && (
              <div className="settings-stack">
                <DesktopBarSettings />
                <PetSettings />
                <PcMonitorSettings />
              </div>
            )}

            {activeTab === 'mobile' && (
              <div className="settings-stack">
                <MobileAccessSettings />
              </div>
            )}

            {activeTab === 'about' && (
              <AboutUpdates />
            )}

            {activeTab === 'system' && (
              <div className="settings-stack">
                <section id="settings-windows" className="settings-section" aria-labelledby="settings-windows-title">
                  <div className="settings-section-heading">
                    <h2 id="settings-windows-title">Windows startup</h2>
                    <p>Choose whether Orvix opens when you sign in.</p>
                  </div>
                  <StartupSettings />
                </section>

                <section className="settings-panel" aria-labelledby="settings-system-storage-title">
                  <div className="settings-panel-header">
                    <h3 id="settings-system-storage-title">Storage &amp; Defaults</h3>
                    <p>Manage local preferences and workspace data.</p>
                  </div>
                  <div className="settings-rows">
                    <div className="settings-row">
                      <div className="settings-row-copy">
                        <strong>Local storage</strong>
                        <p>Conversations and projects are saved on this device.</p>
                      </div>
                      <span className="settings-value">On this device</span>
                    </div>
                    <div className="settings-row">
                      <div className="settings-row-copy">
                        <strong>Reset timeline configuration</strong>
                        <p>Restore Timeline Detail and all Advanced overrides back to Balanced defaults.</p>
                      </div>
                      <button
                        type="button"
                        className="settings-action-btn"
                        disabled={!timelineCustomized && timelinePrefs.level === 'balanced'}
                        onClick={() => {
                          setTimelineLevel('balanced');
                        }}
                      >
                        Reset timeline
                      </button>
                    </div>
                  </div>
                </section>
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}
