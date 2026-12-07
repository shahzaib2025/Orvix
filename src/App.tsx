import { lazy, memo, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import type { AgentNotificationItem, AgentServerIndicator, NotificationOpenTarget } from './desktop';
import {
  Activity, ArrowDown, ArrowRight, ArrowUp, Check, ChevronDown,
  Eye, FolderPlus,
  House, KeyRound, LayoutDashboard, LoaderCircle, RotateCcw, Menu, MessageCircle, MessageSquare, Sliders, Mic, MicOff, Minus, Paperclip, Pencil,
  PanelLeftOpen, PanelRightClose, PanelRightOpen, PieChart, Plus,
  Search, Settings2, Sparkles, Square, Trash2, Wrench, X,
} from "lucide-react";
import orbitFaceLogo from "./assets/orvix-logo-orbit-face.png";
import orbMascot from "./assets/orvix-orb-mascot.png";
const PersistentAgentPage = lazy(() => import("./components/PersistentAgentPage"));
import RenderErrorBoundary from "./components/RenderErrorBoundary";
const ToolsPage = lazy(() => import("./components/ToolsPage"));
import SearchKeysPanel from './components/SearchKeysPanel';
const ScreenSourcePicker = lazy(() => import('./components/ScreenSourcePicker'));
import type {ScreenSource} from './components/ScreenSourcePicker';
import {LiveScreenCapture,type ScreenFrame} from './screenSharing';
import {screenSharingCommand} from './screenSharingCommands';
import ScreenSharePreview from './components/ScreenSharePreview';
import TinyExecutionIndicator from './components/TinyExecutionIndicator';
import './screenSharing.css';
import './agent-server-indicator.css';
const TinyAgentsPage = lazy(() => import("./components/TinyAgentsPage"));
const WhatsAppPage = lazy(() => import("./components/WhatsAppPage"));
const ApiManagerPage = lazy(() => import("./components/ApiManagerPage"));
const SubagentPreviewPage = lazy(() => import("./components/SubagentPreviewPage"));
import NotificationInbox from './components/NotificationInbox';
import VibeWord from "./components/VibeWord";
import { FastActionReview } from './components/FastWorkSettings';
const SettingsPage = lazy(() => import('./components/SettingsPage'));
const InsightsPage = lazy(() => import('./components/InsightsPage'));
const ProfilePage = lazy(() => import('./components/ProfilePage'));
import { defaultProfile, normalizeProfile, profileInitials } from './profileHelpers';
import { useDeferredStorage } from './deferredStorage';
import type { UserProfile } from './profileHelpers';
import { formatDateTime } from './dateFormat';
import { ClosingAnimation } from './components/ClosingAnimation';
import NavHoverCard from './components/NavHoverCard';
import type { NavHoverCardHandle } from './components/NavHoverCard';
const CommandPalette = lazy(() => import('./components/CommandPalette'));
import { subscribeTinyAgentListing } from './tinyAgentSubscription';
const HaloVisualizer = lazy(() => import("./components/HaloVisualizer"));
import { useVisibleInterval } from './useVisibleInterval';
import { attachOrbMotion } from "./orbMotion";
import type { VoiceSession } from "./liveVoice";
import type { FastThinkingDepth, ThinkingDepth, VoiceProgress, VoiceStatus, VoiceTranscript } from "./liveVoice";

// The voice stack pulls in the Google GenAI SDK (several megabytes). It is only
// needed when a voice session actually starts, so it is loaded on demand and
// cached; the main bundle stays small for cold start.
let voiceSessionConstructor: typeof VoiceSession | null = null;
async function loadVoiceSession(): Promise<typeof VoiceSession> {
  if (!voiceSessionConstructor) {
    const module = await import("./liveVoice");
    voiceSessionConstructor = module.VoiceSession;
  }
  return voiceSessionConstructor;
}
import { failedTurnHistoryReply, isVoiceSystemError } from "./thinkingFlow";
import { memoryCommand, isMemoryControl, memoryKind, matchMemoryToForget, canRestoreMemoryHistory } from './companionMemory';

type Mode = "Fast" | "Thinking";
type Page = "home" | "dashboard" | "subagent-preview" | "tiny-agents" | "tools" | "whatsapp" | "folders" | "recent" | "favorites" | "shared" | "reporting" | "settings" | "profile" | "api-manager";
type Message = { createdAt?: number; delivery?: "complete" | "interrupted"; id: string; role: "user" | "assistant"; text: string; mode: Mode; attachments?: string[]; thoughtForSeconds?: number; phase?: "progress" | "status" | "final"; progressPhase?: VoiceProgress["phase"] };
type DisplayMessage = Message & { updates?: Message[] };
type Conversation = { id: string; profile: Mode; title: string; messages: Message[]; createdAt?: number; updatedAt: number };
type Project = { id: string; name: string; createdAt: number };
const mainItems = [
  { id: "home", label: "Home", icon: House },
  { id: "dashboard", label: "Agent", icon: LayoutDashboard },
  { id: "tiny-agents", label: "Tiny Agents", icon: Activity },
  { id: "tools", label: "Tools", icon: Wrench },
] as const;
export type WhatsAppTab = "dashboard" | "chat" | "mode" | "settings";

const whatsappNavItems = [
  { id: "dashboard" as const, label: "Dashboard", icon: LayoutDashboard },
  { id: "chat" as const, label: "Chat", icon: MessageCircle },
  { id: "mode" as const, label: "Modes", icon: Sliders },
  { id: "settings" as const, label: "Settings", icon: Settings2 },
] as const;

const utilityItems = [
  { id: "reporting", label: "Insights", icon: PieChart },
  { id: "settings", label: "Settings", icon: Settings2 },
  { id: "api-manager", label: "API Manager", icon: KeyRound },
] as const;

// One short line per page, shown beside the icon rail while the sidebar is collapsed.
const navDetails: Partial<Record<Page, string>> = {
  home: "Start a chat with Orvix in Fast or Thinking mode.",
  dashboard: "Run agent tasks with tools, files and live previews.",
  "tiny-agents": "Small watchers that act on your rules in the background.",
  tools: "Browse prompt tools and launch them straight into chat.",
  whatsapp: "Automation suite for WhatsApp — chats, modes and settings.",
  reporting: "Activity, usage and workspace insights at a glance.",
  settings: "Preferences for the app, the agent and your privacy.",
  "api-manager": "Connect provider keys and manage model access.",
  profile: "Your name, photo and workspace identity.",
};

const whatsappDetails: Record<WhatsAppTab, string> = {
  dashboard: "Live overview of connected WhatsApp numbers.",
  chat: "Read and reply to WhatsApp conversations.",
  mode: "Switch how the assistant answers on WhatsApp.",
  settings: "Pair a device and tune WhatsApp behaviour.",
};

const pageTitles: Record<Page, string> = {
  home: "Home", dashboard: "Agent", "subagent-preview": "Subagent UI Preview", "tiny-agents": "Tiny Agents", tools: "Tools", whatsapp: "WhatsApp", folders: "Folders",
  recent: "Recent", favorites: "Favorites", shared: "Shared", reporting: "Insights",
  settings: "Settings", profile: "Profile", "api-manager": "API Manager",
};
function readStored<T>(key: string, fallback: T): T {
  try {
    const value = localStorage.getItem(key);
    return value ? JSON.parse(value) as T : fallback;
  } catch {
    return fallback;
  }
}

function normalizeMode(value: unknown): Mode {
  return value === "Thinking" || value === "Work" ? "Thinking" : "Fast";
}

function AgentServerStatusPill({ status }: { status: AgentServerIndicator | null }) {
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  useVisibleInterval(() => setNow(Date.now()), status?.state === 'connected' && status.idleExpiresAt ? 1000 : null);
  const seconds = status?.state === 'connected' && status.idleExpiresAt
    ? Math.max(0, Math.ceil((status.idleExpiresAt - now) / 1000)) : null;
  const clock = seconds === null ? '' : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  const stateLabel = !status || status.state === 'checking' ? 'Checking…' : status.state === 'starting' ? 'Preparing…'
    : status.state === 'offline' ? 'Offline' : status.responseState === 'waiting' ? 'Waiting for model…' : status.responseState === 'working' ? 'Working' : seconds === null ? status.prepared === false ? 'Connected' : 'Ready' : `Stops in ${clock}`;
  const state = busy ? 'starting' : (status?.state ?? 'checking');
  const description = !status || state === 'checking' ? 'Checking the OpenCode server for this Agent task.'
    : state === 'starting' ? 'Preparing this task’s OpenCode server, workspace and provider configuration.'
    : state === 'offline' ? 'The OpenCode server for this Agent task is offline. It starts when needed.'
    : status?.responseState === 'waiting' ? 'The task server is connected. Waiting for the selected model to return content.'
    : status?.responseState === 'working' ? 'The task server is connected and the Agent is working.'
    : status?.prepared && seconds === null ? 'The task workspace and provider configuration are prepared. The selected model may still take time to return its first content.'
    : seconds === null ? 'The OpenCode server is connected and in use. It stays active while an Agent job is running.'
    : `The OpenCode server is connected. It will shut down after ${clock} of idle time unless used again.`;

  const handleRestart = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (busy || !window.orvixDesktop?.restartAgentWorker) return;
    setBusy(true);
    try {
      await window.orvixDesktop.restartAgentWorker(status?.taskId ?? undefined);
    } catch (err) {
      console.error('Failed to restart OpenCode worker:', err);
    } finally {
      setBusy(false);
    }
  };

  return <div
    className={`agent-server-indicator has-action is-${state}${seconds !== null ? ' has-countdown' : ''}${busy ? ' is-busy' : ''}`}
    role="status"
    aria-live="off"
    aria-label={`OpenCode server: ${stateLabel}`}
    title={description}
  >
    <span className="agent-server-indicator-name">OpenCode</span>
    <button
      type="button"
      className="agent-server-action-btn action-restart"
      disabled={busy}
      onClick={handleRestart}
      aria-label="Restart OpenCode server"
      title="Restart OpenCode server daemon"
    >
      {busy ? <LoaderCircle size={10} className="is-spinning" /> : <RotateCcw size={9} />}
      <span>{busy ? 'Restarting…' : 'Restart'}</span>
    </button>
  </div>;
}

function loadConversations(): Conversation[] {
  const current = readStored<Conversation[] | null>("orvix.homeConversations.v2", null);
  if (Array.isArray(current)) return current;
  const saved = readStored<Conversation[]>("orvix.conversations", []);
  const previous = readStored<Message[]>("orvix.messages", []);
  const legacy = saved.length ? saved : previous.length ? [{ id: crypto.randomUUID(), title: "Earlier chat", messages: previous, createdAt: Date.now(), updatedAt: Date.now() }] : [];
  return legacy.flatMap(conversation => (["Fast", "Thinking"] as Mode[]).flatMap((profile): Conversation[] => {
    const messages = (conversation.messages ?? []).filter(message => normalizeMode(message.mode) === profile).map(message => ({ ...message, mode: profile }));
    if (!messages.length) return [];
    const title = messages.find(message => message.role === "user")?.text.trim().slice(0, 48) || conversation.title || "Earlier chat";
    return [{ id: `${conversation.id}-${profile.toLowerCase()}`, profile, title, messages, createdAt: conversation.createdAt, updatedAt: conversation.updatedAt }];
  }));
}

function BrandMark({ small = false, active = false }: { small?: boolean; active?: boolean }) {
  return <span className={`brand-mark${small ? " brand-mark-small" : ""}${active ? " is-working" : ""}`} aria-hidden="true"><img src={orbitFaceLogo} alt="" /></span>;
}

function OrbAvatar() {
  const avatarRef = useRef<HTMLDivElement>(null);
  useEffect(() => attachOrbMotion(avatarRef.current), []);

  return <div className="message-avatar orb-avatar" ref={avatarRef}><div className="orb-face"><img src={orbMascot} alt="" /><span className="orb-eye orb-eye-left" aria-hidden="true"><img src={orbMascot} alt="" /></span><span className="orb-eye orb-eye-right" aria-hidden="true"><img src={orbMascot} alt="" /></span></div></div>;
}

function renderMessageText(value: string): ReactNode[] {
  const parts: ReactNode[] = [];
  const links = /\[([^\]]{1,200})\]\((https:\/\/[^\s)]+)\)/g;
  let from = 0;
  for (const match of value.matchAll(links)) {
    const index = match.index ?? 0;
    if (index > from) parts.push(value.slice(from, index));
    parts.push(<a key={index} href={match[2]} target="_blank" rel="noreferrer">{match[1]}</a>);
    from = index + match[0].length;
  }
  if (from < value.length) parts.push(value.slice(from));
  return parts;
}

const MessageItem = memo(function MessageItem({ message }: { message: Message }) {
  const updates = (message as DisplayMessage).updates;
  const [activityOpen, setActivityOpen] = useState(true);
  const isThinkingMode = message.mode === "Thinking";
  const isFastStreaming = message.mode === "Fast" && message.role === "assistant" && message.phase === "final" && message.delivery === "interrupted";
  const [visibleChars, setVisibleChars] = useState(message.text.length);
  const targetCharsRef = useRef(message.text.length);
  const prevMessageIdRef = useRef(message.id);
  targetCharsRef.current = message.text.length;

  useEffect(() => {
    if (prevMessageIdRef.current !== message.id) {
      prevMessageIdRef.current = message.id;
      setVisibleChars(targetCharsRef.current);
    }
    const reduced = typeof document !== "undefined" && document.documentElement.classList.contains("reduce-motion");
    if (!isFastStreaming || reduced) {
      setVisibleChars(targetCharsRef.current);
      return;
    }
    const timer = window.setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      setVisibleChars(current => {
        const target = targetCharsRef.current;
        if (current >= target) return current;
        const step = Math.max(2, Math.ceil((target - current) / 4));
        return Math.min(target, current + step);
      });
    }, 50);
    const onVisibility = () => {
      if (typeof document !== "undefined" && !document.hidden) {
        setVisibleChars(current => Math.max(current, targetCharsRef.current));
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [message.id, isFastStreaming]);

  const renderedText = isFastStreaming ? message.text.slice(0, visibleChars) : message.text;

  const renderUpdateIcon = (update: Message) => {
    if (update.text.startsWith("Thinking") || update.text.startsWith("ভাবছি")) {
      return <Sparkles size={12} className="agent-step-icon is-thinking" aria-hidden="true" />;
    }
    if (update.progressPhase === "finding") {
      return <Check size={12} className="agent-step-icon is-finding" aria-hidden="true" />;
    }
    if (update.progressPhase === "waiting") {
      return <Activity size={12} className="agent-step-icon is-waiting" aria-hidden="true" />;
    }
    return <Wrench size={12} className="agent-step-icon is-working" aria-hidden="true" />;
  };

  const renderUpdateTag = (update: Message) => {
    if (update.text.startsWith("Thinking") || update.text.startsWith("ভাবছি")) return "Thinking";
    if (update.progressPhase === "finding") return "Output";
    if (update.progressPhase === "waiting") return "Report";
    return "Tool";
  };

  return <div className={`message ${message.role}`}>
    {message.role === "assistant" ? <OrbAvatar /> : <div className="message-avatar">Y</div>}
    <div className="message-content">
      <div className="message-meta">
        {message.role === "assistant" ? "Orvix" : "You"}
        <span>·</span>
        <span className={`message-mode-pill is-${message.mode.toLowerCase()}`}>{message.mode}</span>
        {message.role === "assistant" && isThinkingMode && message.thoughtForSeconds !== undefined && (
          <><span>·</span><span className="message-thought-time">Thought for {message.thoughtForSeconds}s</span></>
        )}
      </div>
      {updates?.length ? (
        <div className="agent-activity-stream" aria-live="polite">
          <button
            type="button"
            className="agent-activity-toggle"
            onClick={() => setActivityOpen(open => !open)}
            aria-expanded={activityOpen}
          >
            <span className="agent-activity-dot" aria-hidden="true" />
            <span className="agent-activity-summary">
              {isThinkingMode ? "Reasoning & tools" : "Agent activity"} · {updates.length} {updates.length === 1 ? "step" : "steps"}
            </span>
            <ChevronDown size={13} className={`agent-activity-chevron${activityOpen ? " is-open" : ""}`} aria-hidden="true" />
          </button>
          {activityOpen && (
            <div className="agent-activity-steps">
              {updates.map(update => (
                <div className={`agent-activity-step is-${update.progressPhase ?? "working"}`} key={update.id}>
                  <span className="agent-step-rail" aria-hidden="true">
                    {renderUpdateIcon(update)}
                  </span>
                  <div className="agent-step-body">
                    <span className="agent-step-tag">{renderUpdateTag(update)}</span>
                    <span className="agent-step-text">
                      {update.text.startsWith("Thinking") ? (
                        <span className="thinking-status-wrapper">Thinking<span className="thinking-dots-anim" /></span>
                      ) : update.text.startsWith("ভাবছি") ? (
                        <span className="thinking-status-wrapper">ভাবছি<span className="thinking-dots-anim" /></span>
                      ) : (
                        update.text
                      )}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : null}
      {renderedText && <p className={updates?.length ? "thinking-response-answer" : undefined}>{renderMessageText(renderedText)}</p>}
      {message.attachments?.length ? <div className="message-files">{message.attachments.map(name => <span key={name}><Paperclip size={12} />{name}</span>)}</div> : null}
    </div>
  </div>;
});

function messagesForDisplay(messages: Message[]): DisplayMessage[] {
  const displayed: DisplayMessage[] = [];
  for (let index = 0; index < messages.length;) {
    const current = messages[index];
    if (current.role !== "user") {
      displayed.push(current);
      index++;
      continue;
    }
    displayed.push(current);
    let end = index + 1;
    while (end < messages.length && messages[end].role !== "user") end++;
    const turn = messages.slice(index + 1, end);
    const assistant = turn.filter(item => item.role === "assistant");
    if (assistant.length) {
      const seenUpdates = new Set<string>();
      const updates = assistant.filter(item => {
        const trimmed = item.text.trim();
        if (!trimmed || (item.phase !== "progress" && item.phase !== "status")) return false;
        const norm = trimmed.toLowerCase();
        if (seenUpdates.has(norm)) return false;
        seenUpdates.add(norm);
        return true;
      });
      const answers = assistant.filter(item => item.phase !== "progress" && item.phase !== "status" && item.text.trim().length > 0);
      if (answers.length || updates.length) {
        const latest = answers.at(-1) ?? assistant.at(-1)!;
        displayed.push({ ...latest, id: `turn-${current.id}`, text: current.mode === "Fast" ? answers.at(-1)?.text || "" : answers.map(item => item.text).filter(Boolean).join("\n\n"), updates });
      }
      displayed.push(...turn.filter(item => item.role !== "assistant"));
    } else {
      displayed.push(...turn);
    }
    index = end;
  }
  return displayed;
}

function App() {
  const [page, setPage] = useState<Page>(() => { try { const p = new URLSearchParams(window.location.search).get("page") as Page; return p || "home"; } catch { return "home"; } });
  const [agentPageVisited, setAgentPageVisited] = useState(false);
  const [agentNotificationTarget, setAgentNotificationTarget] = useState<Extract<NotificationOpenTarget, { type: 'agent' }> | null>(null);
  const [agentServerStatus, setAgentServerStatus] = useState<AgentServerIndicator | null>(null);
  const publishAgentServerStatus = useCallback((status: AgentServerIndicator | null) => {
    setAgentServerStatus(current => current?.taskId === status?.taskId && current?.state === status?.state
      && current?.prepared === status?.prepared && current?.responseState === status?.responseState && current?.idleMs === status?.idleMs && current?.idleExpiresAt === status?.idleExpiresAt ? current : status);
  }, []);
  const [mode, setMode] = useState<Mode>(() => normalizeMode(localStorage.getItem("orvix.homeMode")));
  const [isClosing, setIsClosing] = useState(false);
  const handleFinalClose = useCallback(async () => {
    if (window.orvixDesktop?.confirmClose) {
      await window.orvixDesktop.confirmClose();
    } else if (window.orvixDesktop?.close) {
      await window.orvixDesktop.close();
    } else {
      window.close();
    }
  }, []);
  useEffect(() => {
    let timer: number | undefined;
    const finish = () => {
      document.documentElement.classList.remove("is-window-dragging");
      if (timer) window.clearTimeout(timer);
      timer = undefined;
    };
    const start = (event: MouseEvent) => {
      const target = event.target as Element | null;
      if (!target?.closest(".titlebar") || target.closest("button, input, textarea, select, a, [role='button']")) return;
      document.documentElement.classList.add("is-window-dragging");
      if (timer) window.clearTimeout(timer);
      timer = window.setTimeout(finish, 5000);
    };
    window.addEventListener("mousedown", start, true);
    window.addEventListener("mouseup", finish, true);
    window.addEventListener("pointerup", finish, true);
    window.addEventListener("blur", finish);
    return () => {
      finish();
      window.removeEventListener("mousedown", start, true);
      window.removeEventListener("mouseup", finish, true);
      window.removeEventListener("pointerup", finish, true);
      window.removeEventListener("blur", finish);
    };
  }, []);

  useEffect(() => {
    return window.orvixDesktop?.onCloseRequested?.(() => {
      setIsClosing(true);
    });
  }, []);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(true);
  const navHintRef = useRef<NavHoverCardHandle | null>(null);
  const [historyOpen, setHistoryOpen] = useState<boolean>(() => readStored("orvix.historyOpen", true));
  const [historySearch, setHistorySearch] = useState("");
  const [editingConversationId, setEditingConversationId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState("");
  const [mobileOpen, setMobileOpen] = useState(false);
  const [whatsappOpen, setWhatsappOpen] = useState(true);
  const [whatsappTab, setWhatsappTab] = useState<WhatsAppTab>("dashboard");
  const [profile, setProfile] = useState<UserProfile>(() => normalizeProfile(readStored<Partial<UserProfile>>("orvix.profile", defaultProfile)));
  const [conversations, setConversations] = useState<Conversation[]>(loadConversations);
  const [activeIds, setActiveIds] = useState<Record<Mode, string | null>>({ Fast: null, Thinking: null });
  const activeConversationId = activeIds[mode];
  const setActiveConversationId = (id: string | null) => setActiveIds(current => ({ ...current, [mode]: id }));
  const activeConversation = conversations.find(conversation => conversation.id === activeConversationId && conversation.profile === mode);
  const messages = activeConversation?.messages ?? [];
  const [projects, setProjects] = useState<Project[]>(() => readStored("orvix.projects", []));
  const [reduceMotion, setReduceMotion] = useState<boolean>(() => readStored("orvix.reduceMotion", false));
  const [input, setInput] = useState("");
  const [projectDialog, setProjectDialog] = useState(false);
  const [projectName, setProjectName] = useState("");
  const [voiceStatus, setVoiceStatus] = useState<VoiceStatus>("off");
  const [voiceError, setVoiceError] = useState("");
  const [memoryNotice, setMemoryNotice] = useState('');
  const [memoryProjectId, setMemoryProjectId] = useState('');
  const memoryCommandBusyRef = useRef(false);
  const voiceCreateEpochRef = useRef(0);
  const [screenPickerOpen,setScreenPickerOpen]=useState(false);
  const [screenSharingName,setScreenSharingName]=useState('');
  const screenPickerOpenRef=useRef(false);
  const screenSharingNameRef=useRef('');
  const [screenError,setScreenError]=useState('');
  const [screenFrame,setScreenFrame]=useState<ScreenFrame|null>(null);
  const [microphoneActive, setMicrophoneActive] = useState(false);
  const [microphoneHealth,setMicrophoneHealth]=useState<"off"|"starting"|"active"|"muted"|"error">("off");
  const [thinkingDepth, setThinkingDepth] = useState<ThinkingDepth>(() => {
    const saved = readStored<string>("orvix.thinkingDepth", "LOW");
    return saved === "MEDIUM" || saved === "HIGH" ? saved : "LOW";
  });
  const [fastThinkingDepth, setFastThinkingDepth] = useState<FastThinkingDepth>(() => {
    const saved = readStored<string>("orvix.fastThinkingDepth", "LOW");
    return saved === "MINIMAL" || saved === "MEDIUM" || saved === "HIGH" ? saved : "LOW";
  });
  const fastThinkingDepthRef = useRef<FastThinkingDepth>(fastThinkingDepth);
  useEffect(() => { fastThinkingDepthRef.current = fastThinkingDepth; }, [fastThinkingDepth]);
  const [mobileThinkingDepthOpen, setMobileThinkingDepthOpen] = useState(false);
  const [thinkingStarted, setThinkingStarted] = useState<number | null>(null);
  const [thinkingElapsed, setThinkingElapsed] = useState(0);
  const [voiceProgressText, setVoiceProgressText] = useState("");
  const [tinyDraftCount, setTinyDraftCount] = useState(0);
  const [tinySelectedId, setTinySelectedId] = useState<string | null>(null);
  const [tinySelectionRequest, setTinySelectionRequest] = useState(0);
  const [tinyShutdownEndsAt, setTinyShutdownEndsAt] = useState<number | null>(null);
  const [showHomeJumpToLatest, setShowHomeJumpToLatest] = useState(false);
  const [paletteMounted, setPaletteMounted] = useState(false);
  const paletteMountedRef = useRef(false);
  const [maximized, setMaximized] = useState(false);
  useEffect(() => {
    if (!window.orvixDesktop) return;
    void window.orvixDesktop.isMaximized?.().then(state => {
      if (typeof state === "boolean") setMaximized(state);
    });
    const unsubscribe = window.orvixDesktop.onMaximizeChange?.(state => {
      setMaximized(state);
    });
    return () => {
      unsubscribe?.();
    };
  }, []);
  const homeInputRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const homeFollowingRef = useRef(true);
  const voiceRef = useRef<VoiceSession | null>(null);
  const microphoneObservationRef=useRef<{state:string;session:VoiceSession|null}>({state:'off',session:null});
  const screenCaptureRef=useRef<LiveScreenCapture|null>(null);
  const pendingScreenStreamRef=useRef<MediaStream|null>(null);
  const screenOwnerRef=useRef<VoiceSession|null>(null);
  const screenEpochRef=useRef(0);
  const screenProtectionRef=useRef<string|null>(null);
  const voiceStartRef = useRef<Promise<void> | null>(null);
  const voiceConversationRef = useRef<string | null>(null);
  const isDesktop = typeof window !== "undefined" && !!window.orvixDesktop;
  const listening = microphoneActive;
  const voiceConnected = voiceStatus === "listening" || voiceStatus === "thinking" || voiceStatus === "responding";
  const voicePending=voiceStatus==='connecting'||voiceStatus==='reconnecting'||microphoneHealth==='starting';
  const microphoneIssue=microphoneHealth==='error'||microphoneHealth==='muted';
  const voiceIndicator=voiceStatus==='connecting'?'Connecting…':voiceStatus==='reconnecting'?'Reconnecting…':microphoneHealth==='starting'?'Starting microphone…':microphoneHealth==='error'?'Microphone unavailable · click to retry':microphoneHealth==='muted'?'Microphone muted by device':voiceStatus==='thinking'?(voiceProgressText||`Thinking… ${thinkingElapsed}s`):voiceStatus==='responding'?(voiceProgressText||(listening?'Speaking · mic active':'Speaking · mic off')):listening?'Listening':'Connected · mic off';
  useEffect(()=>{
    const sync=()=>{const current=voiceRef.current,state=current?.microphoneState??'off',observation=microphoneObservationRef.current;setMicrophoneHealth(state);setMicrophoneActive(state==='active'||state==='muted');if(state!==observation.state||current!==observation.session){window.orvixDesktop?.logLive?.(state==='error'?'warn':'turn','Microphone capture state changed',{previous:observation.state,state,profile:current?.profile,sessionChanged:current!==observation.session});microphoneObservationRef.current={state,session:current};}};
    sync();
    if(voiceStatus==='off'||voiceStatus==='error')return;
    const interval = voiceStatus === 'listening' ? 1500 : 2500;
    const onTick=()=>{if(typeof document==='undefined'||!document.hidden)sync();};
    const timer=window.setInterval(onTick,interval);
    document.addEventListener("visibilitychange", onTick);
    return()=>{window.clearInterval(timer);document.removeEventListener("visibilitychange", onTick);};
  },[voiceStatus]);
  const profileLabel = profile.displayName.trim() || profile.name.trim();
  const greetingName = profileLabel.split(/\s+/)[0] || "Mahdis";

  useDeferredStorage("orvix.homeConversations.v2", conversations, 450);
  useEffect(() => { localStorage.setItem("orvix.activeHomeConversations.v2", JSON.stringify(activeIds)); }, [activeIds]);
  useEffect(() => { localStorage.setItem("orvix.thinkingDepth", JSON.stringify(thinkingDepth)); }, [thinkingDepth]);
  useEffect(() => { localStorage.setItem("orvix.fastThinkingDepth", JSON.stringify(fastThinkingDepth)); }, [fastThinkingDepth]);
  useEffect(() => { localStorage.setItem("orvix.homeMode", mode); }, [mode]);
  useEffect(() => { localStorage.setItem("orvix.historyOpen", JSON.stringify(historyOpen)); }, [historyOpen]);
  useDeferredStorage("orvix.projects", projects, 400);
  useEffect(() => {
    const bridge = window.orvixDesktop;
    if (!bridge) return;
    return subscribeTinyAgentListing(bridge, value => {
      setTinyDraftCount(value.rules.filter(rule => rule.draft).length);
      setTinyShutdownEndsAt(value.shutdownPending?.endsAt ?? null);
    });
  }, []);
  const handleNotificationOpen = useCallback((notice: NotificationOpenTarget) => {
    setMobileOpen(false);
    if (notice.type === 'agent') {
      setAgentNotificationTarget(notice);
      setAgentPageVisited(true);
      setPage('dashboard');
      return;
    }
    setPage('tiny-agents');
    setTinySelectedId(notice.ruleId);
    setTinySelectionRequest(request => request + 1);
  }, []);
  useEffect(() => window.orvixDesktop?.onNotificationOpen(handleNotificationOpen), [handleNotificationOpen]);
  const openAgentNotification = useCallback((item: AgentNotificationItem) => {
    handleNotificationOpen({
      type: 'agent', notificationId: item.id, eventKind: item.kind,
      taskId: item.taskId, requestId: item.requestId,
      ...(item.questionId ? { questionId: item.questionId } : {}),
      ...(item.approvalId ? { approvalId: item.approvalId } : {}),
    });
  }, [handleNotificationOpen]);
  useDeferredStorage("orvix.profile", profile, 400);
  useEffect(() => {
    voiceRef.current?.updateIdentity(profile);
    void window.orvixDesktop?.saveUserProfile?.(profile).catch(() => {});
  }, [profile]);
  useEffect(() => {
    let alive = true;
    window.orvixDesktop?.getUserProfile?.().then(saved => {
      if (!alive || !saved || typeof saved !== "object") return;
      setProfile(current => normalizeProfile({ ...current, ...saved }));
    }).catch(() => {});
    return () => { alive = false; };
  }, []);
  useEffect(() => {
    // The first committed workspace frame and synchronous local data load are ready.
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => window.dispatchEvent(new Event("orvix:ready")));
    });
    return () => { cancelAnimationFrame(first); cancelAnimationFrame(second); };
  }, []);
  useEffect(() => {
    localStorage.setItem("orvix.reduceMotion", JSON.stringify(reduceMotion));
    document.documentElement.classList.toggle("reduce-motion", reduceMotion);
  }, [reduceMotion]);
  useLayoutEffect(() => {
    if (page !== "home") return;
    homeFollowingRef.current = true;
    setShowHomeJumpToLatest(false);
    const viewport = scrollRef.current;
    if (viewport) viewport.scrollTop = viewport.scrollHeight;
  }, [activeConversationId, mode, page]);
  useLayoutEffect(() => {
    const viewport = scrollRef.current;
    if (page !== "home" || !viewport || !homeFollowingRef.current) return;
    viewport.scrollTop = viewport.scrollHeight;
  }, [messages, page]);
  useEffect(() => {
    const viewport = scrollRef.current;
    if (page !== "home" || !viewport || !messages.length) return;
    let previousTop = viewport.scrollTop;
    const updateFollowState = () => {
      const distanceFromBottom = viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop;
      if (distanceFromBottom <= 48) {
        homeFollowingRef.current = true;
        setShowHomeJumpToLatest(false);
      } else if (viewport.scrollTop < previousTop - 1) {
        homeFollowingRef.current = false;
        setShowHomeJumpToLatest(true);
      }
      previousTop = viewport.scrollTop;
    };
    viewport.addEventListener("scroll", updateFollowState, { passive: true });
    return () => viewport.removeEventListener("scroll", updateFollowState);
  }, [activeConversationId, mode, page, messages.length]);
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        if (!paletteMountedRef.current) {
          paletteMountedRef.current = true;
          setPaletteMounted(true);
          return;
        }
        window.dispatchEvent(new CustomEvent('orvix:toggle-command-palette'));
        return;
      }
      if (event.key === "Escape") { setProjectDialog(false); setMobileOpen(false); setEditingConversationId(null); }
    };
    const onOpenPalette = () => {
      if (!paletteMountedRef.current) {
        paletteMountedRef.current = true;
        setPaletteMounted(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("orvix:open-command-palette", onOpenPalette);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("orvix:open-command-palette", onOpenPalette);
    };
  }, []);
  useEffect(() => () => { voiceCreateEpochRef.current++;screenEpochRef.current++;pendingScreenStreamRef.current?.getTracks().forEach(track=>track.stop());screenCaptureRef.current?.stop();const lease=screenProtectionRef.current;screenProtectionRef.current=null;if(lease)void window.orvixDesktop?.setPetCaptureExcluded(false,lease).catch(()=>{});if(voiceRef.current)window.orvixDesktop?.setVoiceRefresh(voiceRef.current.profile,false);voiceRef.current?.stop(); voiceRef.current = null; }, []);
  useEffect(() => {
    if (thinkingStarted === null) setThinkingElapsed(0);
  }, [thinkingStarted]);
  useVisibleInterval(() => {
    if (thinkingStarted !== null) setThinkingElapsed(Math.floor((Date.now() - thinkingStarted) / 1000));
  }, thinkingStarted === null ? null : 1000);

  const stopScreenSharing=()=>{
    const lease=screenProtectionRef.current;screenProtectionRef.current=null;
    if(lease)void window.orvixDesktop?.setPetCaptureExcluded(false,lease).catch(()=>{});
    setScreenFrame(null);
    pendingScreenStreamRef.current?.getTracks().forEach(track=>track.stop());pendingScreenStreamRef.current=null;
    screenEpochRef.current++;screenCaptureRef.current?.stop();screenCaptureRef.current=null;
    try{screenOwnerRef.current?.setScreenSharing(false);}catch{/* Connection already closed. */}screenOwnerRef.current=null;
    screenSharingNameRef.current='';screenPickerOpenRef.current=false;setScreenSharingName('');setScreenPickerOpen(false);void window.orvixDesktop?.selectScreenSource?.(null).catch(()=>{});
  };
  useEffect(()=>window.orvixDesktop?.onScreenCaptureStopped?.(()=>{stopScreenSharing();setScreenError('Screen sharing disconnected. Choose your screen again to restart.');}),[]);
  useEffect(()=>window.orvixDesktop?.onSessionState?.(({state})=>{if(['locked','suspended'].includes(state)){stopVoice();setScreenError(state==='locked'?'Windows locked. Sharing and voice stopped.':'PC suspended. Sharing and voice stopped.');}}),[]);
  const stopVoice = () => {
    voiceCreateEpochRef.current++;
    stopScreenSharing();
    setScreenError('');
    if (voiceRef.current) {
      window.orvixDesktop?.setVoiceRefresh(voiceRef.current.profile, false);
      try { localStorage.setItem("orvix.lastVoiceActiveAt", JSON.stringify(Date.now())); } catch {}
    }
    voiceRef.current?.stop();
    voiceRef.current = null;
    voiceStartRef.current = null;
    voiceConversationRef.current = null;
    setThinkingStarted(null);
    setVoiceProgressText("");
    setMicrophoneActive(false);
    setVoiceError("");
  };
  useEffect(() => window.orvixDesktop?.onCompanionMemoryChanged(() => {
    stopVoice(); setMemoryNotice('Memory updated. Voice and screen sharing stopped so the next session uses fresh context.');
  }), []);
  useEffect(() => { if (memoryProjectId && !projects.some(project => project.id === memoryProjectId)) { stopVoice(); setMemoryProjectId(''); } }, [projects, memoryProjectId]);
  const navigate = (target: Page) => { if(target!=='home')stopScreenSharing();setPage(target); setMobileOpen(false); };
  useEffect(() => {
    const onNavigateEvent = (event: Event) => {
      const detail = (event as CustomEvent<{ page?: Page; settingsTab?: string }>).detail;
      if (detail?.settingsTab) {
        try {
          sessionStorage.setItem("orvix.pendingSettingsTab", detail.settingsTab);
        } catch {}
        window.dispatchEvent(new CustomEvent("orvix:settings-tab", { detail: { tab: detail.settingsTab } }));
      }
      if (detail?.page) navigate(detail.page);
    };
    window.addEventListener("orvix:navigate", onNavigateEvent);
    return () => window.removeEventListener("orvix:navigate", onNavigateEvent);
  }, []);
  const clearAgentNotificationTarget = useCallback((notificationId: string) => {
    setAgentNotificationTarget(current => current?.notificationId === notificationId ? null : current);
  }, []);
  useEffect(() => { if (page === "dashboard") setAgentPageVisited(true); }, [page]);
  const openWorkers = (id?: string | null) => { setTinySelectedId(id || null); setTinySelectionRequest(request => request + 1); navigate('tiny-agents'); };
  const newChat = () => { stopVoice(); setActiveConversationId(null); setInput(""); navigate("home"); requestAnimationFrame(() => homeInputRef.current?.focus()); };
  const useTool = (prompt: string) => { stopVoice(); if (prompt.startsWith("Use Chrome browser control")) setMode("Fast"); setActiveConversationId(null); setInput(prompt); navigate("home"); requestAnimationFrame(() => homeInputRef.current?.focus()); };
  const openConversation = (id: string) => {
    const conversation = conversations.find(item => item.id === id);
    if (!conversation) return;
    if (id !== voiceConversationRef.current) stopVoice();
    setActiveIds(current => ({ ...current, [conversation.profile]: id }));
    setMode(conversation.profile);
    setInput("");
    navigate("home");
  };
  const switchProfile = (profile: Mode) => { setMobileThinkingDepthOpen(false); if (profile === mode) return; stopVoice(); setMode(profile); setInput(""); setVoiceError(""); };
  const chooseThinkingDepth = (depth: FastThinkingDepth) => {
    const activeDepth = mode === "Fast" ? fastThinkingDepth : thinkingDepth;
    if (window.matchMedia("(max-width: 560px)").matches && depth === activeDepth) {
      setMobileThinkingDepthOpen(open => !open);
      return;
    }
    if (mode === "Fast") {
      setFastThinkingDepth(depth);
      fastThinkingDepthRef.current = depth;
      setMobileThinkingDepthOpen(false);
      if (voiceRef.current && voiceStatus !== "off" && voiceStatus !== "error") {
        const hadMic = voiceRef.current.hasMicrophone;
        stopVoice();
        void startVoice(hadMic, depth, { autoGreeting: false });
      }
      return;
    }
    setThinkingDepth(depth === "MEDIUM" || depth === "HIGH" ? depth : "LOW");
    setMobileThinkingDepthOpen(false);
  };
  const startRename = (conversation: Conversation) => { setEditingConversationId(conversation.id); setEditingTitle(conversation.title); };
  const saveRename = (event: FormEvent, id: string) => {
    event.preventDefault();
    const title = editingTitle.trim();
    if (!title) return;
    setConversations(current => current.map(conversation => conversation.id === id ? { ...conversation, title, updatedAt: Date.now() } : conversation));
    setEditingConversationId(null);
  };
  const deleteConversation = (id: string) => {
    setConversations(current => current.filter(conversation => conversation.id !== id));
    if (activeConversationId === id) { stopVoice(); setActiveConversationId(null); setInput(""); }
    if (editingConversationId === id) setEditingConversationId(null);
  };
  const visibleConversations = conversations.filter(conversation => conversation.profile === mode && conversation.title.toLowerCase().includes(historySearch.trim().toLowerCase()));
  const upsertHomeMessage = (conversationId: string, profile: Mode, message: Message) => {
    if (message.role === "user") {
      homeFollowingRef.current = true;
      setShowHomeJumpToLatest(false);
    }
    setConversations(current => {
      const existing = current.find(conversation => conversation.id === conversationId);
      const existingMessages = existing?.messages ?? [];
      message = { ...message, createdAt: existingMessages.find(item => item.id === message.id)?.createdAt ?? Date.now() };
      const prior = existingMessages;
      const messages = prior.some(item => item.id === message.id) ? prior.map(item => item.id === message.id ? message : item) : [...prior, message];
      const updated: Conversation = {
        id: conversationId, profile,
        title: !existing || (existing.title === "Voice conversation" && message.role === "user") ? (message.role === "user" ? message.text.slice(0, 48) : "Voice conversation") : existing.title,
        messages,
        createdAt: existing?.createdAt ?? Date.now(),
        updatedAt: Date.now(),
      };
      return [updated, ...current.filter(conversation => conversation.id !== conversationId)];
    });
  };
  const startVoice = async (microphone: boolean, depthOverride?: ThinkingDepth | FastThinkingDepth, options?: { autoGreeting?: boolean }) => {
    if (voiceRef.current) {
      const existing = voiceRef.current;
      if (voiceStartRef.current) await voiceStartRef.current;
      if (voiceRef.current !== existing) throw new Error("Voice session was stopped.");
      setVoiceError("");
      if (microphone && !existing.hasMicrophone) await existing.enableMicrophone();
      if (voiceRef.current !== existing) throw new Error("Voice session was stopped.");
      return existing;
    }
    const createEpoch = ++voiceCreateEpochRef.current;
    const savedMemory = await window.orvixDesktop?.listCompanionMemories();
    if (createEpoch !== voiceCreateEpochRef.current) throw new Error('Voice session was stopped.');
    if (savedMemory?.error) throw new Error(savedMemory.error);
    const sessionMode = mode;
    const conversationId = activeConversationId ?? crypto.randomUUID();
    voiceConversationRef.current = conversationId;
    const lastVoiceAt = readStored<number>("orvix.lastVoiceActiveAt", 0);
    const latestChatAt = conversations.reduce((max, item) => Math.max(max, item.updatedAt || 0), 0);
    const lastActiveAt = Math.max(lastVoiceAt, latestChatAt) || undefined;
    const history = conversations.find(conversation => conversation.id === conversationId)?.messages
      .filter(message =>
        canRestoreMemoryHistory(message.createdAt, savedMemory?.contextFloor ?? 0) &&
        message.phase !== "progress" && message.phase !== "status" &&
        !message.text.startsWith("I’ve saved your message in this local workspace preview.") &&
        !message.text.startsWith("Your request is captured in this workspace preview.")
      )
      .map(message => ({ role: message.role, delivery: message.delivery, text: message.role === "assistant" && isVoiceSystemError(message.text) ? failedTurnHistoryReply : message.text })) ?? [];
    let thoughtStartedAt: number | null = null;
    let lastThoughtSeconds: number | null = null;
    const finishThinking = () => {
      if (thoughtStartedAt !== null) {
        lastThoughtSeconds = Math.max(1, Math.ceil((Date.now() - thoughtStartedAt) / 1000));
        thoughtStartedAt = null;
      }
      setThinkingStarted(null);
    };
    const VoiceSessionClass = await loadVoiceSession();
    if (createEpoch !== voiceCreateEpochRef.current) throw new Error('Voice session was stopped.');
    const selectedDepth = depthOverride ?? (sessionMode === "Fast" ? fastThinkingDepthRef.current : thinkingDepth);
    const session = new VoiceSessionClass(sessionMode, selectedDepth, history, {
      onStatus: (status: VoiceStatus, detail?: string) => {
        if (voiceRef.current !== session) return;
        window.orvixDesktop?.setVoiceRefresh(sessionMode,!['off','error'].includes(status));
        if(['off','error','reconnecting','connecting'].includes(status))window.orvixDesktop?.updatePetOutput?.({text:'',speaking:false});
        setVoiceStatus(status);
        if (detail) setVoiceError(detail);
        if (status === "listening" || status === "off" || status === "error") setVoiceProgressText("");
        if(status==="reconnecting"&&screenProtectionRef.current){stopScreenSharing();setScreenError("Screen sharing disconnected. Choose your screen again after Orvix reconnects.");}
        if (status === "error") { stopScreenSharing();voiceRef.current = null; setMicrophoneActive(false); }
        if (status === "thinking" && thoughtStartedAt === null) { thoughtStartedAt = Date.now(); lastThoughtSeconds = null; setThinkingStarted(thoughtStartedAt); }
        else if (status === "listening") finishThinking();
        else if (status === "off" || status === "error" || status === "reconnecting") { thoughtStartedAt = null; setThinkingStarted(null); }
      },
      onTranscript: (entry: VoiceTranscript) => {
        if (voiceRef.current !== session) return;
        if(entry.role==='user')window.orvixDesktop?.updatePetOutput?.({text:'',speaking:false});
        if (entry.role === 'user' && isMemoryControl(entry.text)) return;
        if(entry.role==='user'&&entry.finalized){
          const command=screenSharingCommand(entry.text);
          if(command==='stop'||command==='start'&&!screenSharingNameRef.current){setConversations(current=>current.map(conversation=>({...conversation,messages:conversation.messages.filter(message=>message.id!==entry.id)})));return;}
        }
        if (entry.role === "user") lastThoughtSeconds = null;
        if (entry.role === "assistant" && entry.phase === "final") finishThinking();
        upsertHomeMessage(conversationId, sessionMode, { ...entry, mode: sessionMode, ...(entry.role === "assistant" && entry.phase === "final" && lastThoughtSeconds !== null ? { thoughtForSeconds: lastThoughtSeconds } : {}) });
        setActiveIds(current => ({ ...current, [sessionMode]: conversationId }));
      },
      onSpeechCaption: value=>{if(voiceRef.current===session)window.orvixDesktop?.updatePetOutput?.(value);},
      onProgress: (entry: VoiceProgress) => {
        if (voiceRef.current !== session) return;
        setVoiceProgressText(entry.text);
        if (sessionMode === "Fast" && !entry.text.trim()) return;
        const stepId = `${entry.id}-${entry.phase}-${entry.text.slice(0, 40)}`;
        upsertHomeMessage(conversationId, sessionMode, { id: stepId, role: "assistant", text: entry.text, mode: sessionMode, phase: "status", progressPhase: entry.phase });
        setActiveIds(current => ({ ...current, [sessionMode]: conversationId }));
      },
      onScreenSharingCommand: (text:string) => handleScreenSharingCommand(text),
      onMemoryCommand: (text:string) => handleMemoryCommand(text),
    }, profile, memoryProjectId || undefined, { lastActiveAt, autoGreeting: options?.autoGreeting ?? (microphone && history.length === 0) });
    voiceRef.current = session;
    window.orvixDesktop?.setVoiceRefresh(sessionMode,true);
    setVoiceError("");
    const starting = session.start(microphone);
    voiceStartRef.current = starting;
    try { await starting; if (voiceRef.current !== session) throw new Error("Voice session was stopped."); return session; }
    catch (error) { window.orvixDesktop?.setVoiceRefresh(sessionMode,false);if (voiceRef.current === session) voiceRef.current = null; throw error; }
    finally { if (voiceStartRef.current === starting) voiceStartRef.current = null; }
  };
  const toggleVoice = async () => {
    if (voiceRef.current && (voiceRef.current.hasMicrophone || voiceStatus === "connecting" || voiceStatus === "reconnecting")) { stopVoice(); return; }
    try { const session=await startVoice(true); if(voiceRef.current===session){setMicrophoneHealth(session.microphoneState);setMicrophoneActive(session.hasMicrophone);} }
    catch (error) { if (error instanceof Error && error.message === "Voice session was stopped.") return; setVoiceError(error instanceof DOMException && error.name === "NotAllowedError" ? "Microphone permission was denied. Allow microphone access and try again." : error instanceof Error ? error.message : "Voice could not start."); }
  };
  const startScreenSharing=async(source:ScreenSource)=>{
    const epoch=++screenEpochRef.current;let stream:MediaStream|undefined;setScreenError('');
    try{
      await window.orvixDesktop!.selectScreenSource(source.id);
      if(epoch!==screenEpochRef.current)return;
      const lease=await window.orvixDesktop!.setPetCaptureExcluded(true);
      if(!lease)throw new Error('The pet could not be excluded. Screen sharing has stopped.');
      if(epoch!==screenEpochRef.current){await window.orvixDesktop!.setPetCaptureExcluded(false,lease);return;}
      screenProtectionRef.current=lease;
      stream=await navigator.mediaDevices.getDisplayMedia({video:{frameRate:{ideal:5,max:5},width:{ideal:2560},height:{ideal:1440}},audio:false});
      if(epoch!==screenEpochRef.current){stream.getTracks().forEach(track=>track.stop());return;}
      pendingScreenStreamRef.current=stream;
      const owner=await startVoice(false);
      if(epoch!==screenEpochRef.current){stream.getTracks().forEach(track=>track.stop());return;}
      owner.setScreenSharing(true);screenOwnerRef.current=owner;
      const capture=new LiveScreenCapture(frame=>epoch===screenEpochRef.current&&voiceRef.current===owner&&owner.sendScreenFrame(frame),()=>stopScreenSharing(),message=>{stopScreenSharing();setScreenError(message);},frame=>{if(epoch===screenEpochRef.current)setScreenFrame(frame);},()=>window.orvixDesktop!.getScreenCaptureGuard(lease));
      screenCaptureRef.current=capture;await capture.start(stream);
      if(epoch!==screenEpochRef.current){capture.stop();return;}
      pendingScreenStreamRef.current=null;screenSharingNameRef.current=source.name;screenPickerOpenRef.current=false;setScreenSharingName(source.name);setScreenPickerOpen(false);
    }catch(error){stream?.getTracks().forEach(track=>track.stop());if(epoch!==screenEpochRef.current)return;stopScreenSharing();
      const message=error instanceof DOMException&&['NotAllowedError','AbortError'].includes(error.name)?'Screen sharing was cancelled or denied. Choose a screen to try again.':error instanceof Error?error.message:'Screen sharing could not start.';
      setScreenError(message);throw new Error(message);
    }
  };
  const handleScreenSharingCommand=(text:string)=>{
    const command=screenSharingCommand(text);if(!command)return false;
    if(command==='stop'){stopScreenSharing();return true;}
    if(screenSharingNameRef.current)return true;
    if(!isDesktop){setScreenError('Screen sharing requires the Orvix desktop app.');return true;}
    if(!screenPickerOpenRef.current){setScreenError('');screenPickerOpenRef.current=true;setScreenPickerOpen(true);}
    return true;
  };
  const toggleScreenSharing=()=>{if(screenSharingName||screenPickerOpen){stopScreenSharing();return;}setScreenError('');screenPickerOpenRef.current=true;setScreenPickerOpen(true);};
  const renderScreenShareButton = (placement: "compact" | "wide") => <button className={`simple-screen-button screen-share-${placement}${screenSharingName?' is-sharing':''}`} disabled={!isDesktop} aria-label={screenSharingName?'Stop screen sharing':screenPickerOpen?'Close screen chooser':'Share your screen with Orvix'} aria-pressed={!!screenSharingName} aria-expanded={screenPickerOpen} title={screenSharingName?`Sharing ${screenSharingName} · Click to stop`:screenPickerOpen?'Close the screen chooser':isDesktop?'Let Orvix see your screen':'Screen sharing requires the desktop app'} onClick={toggleScreenSharing}><Eye size={23} strokeWidth={1.6}/>{screenSharingName&&<span className="screen-live-dot"/>}</button>;
  const handleMemoryCommand = (text: string) => {
    const command = memoryCommand(text);
    if (!command) { if (isMemoryControl(text)) { stopVoice(); setMemoryNotice('Use “remember this: …” with the exact note, or choose a memory in Settings.'); return true; } return false; }
    if (!window.orvixDesktop) { setMemoryNotice('Persistent memory requires the desktop app.'); return true; }
    if (memoryCommandBusyRef.current) { setMemoryNotice('Wait for the current memory change to finish.'); return true; }
    const sourceConversation = voiceConversationRef.current || activeConversationId;
    stopVoice();
    if (command.action === 'show') { navigate('settings'); setMemoryNotice('Your saved memories are in Settings.'); return true; }
    if (!command.text) { setMemoryNotice(command.action === 'remember' ? 'Please specify what to remember, for example “remember this: I prefer short replies”.' : 'Please specify the note to forget, or select it in Settings.'); return true; }
    memoryCommandBusyRef.current = true;
    setMemoryNotice('Updating memory…');
    void (async () => {
      try {
        const bridge = window.orvixDesktop!;
        if (command.action === 'remember') {
          await bridge.saveCompanionMemory({ text: command.text, kind: memoryKind(command.text),
            scope: memoryProjectId ? 'project' : 'personal', projectId: memoryProjectId || null,
            source: { type: 'user_message', conversationId: sourceConversation, messageId: crypto.randomUUID(), profile: mode } });
          setMemoryNotice('Memory saved on this device. Start voice again when ready.');
        } else {
          const snapshot = await bridge.listCompanionMemories(); if (snapshot.error) throw Error(snapshot.error);
          const matches = matchMemoryToForget(snapshot.records, command.text);
          if (matches.length !== 1) { navigate('settings'); setMemoryNotice(matches.length ? 'Several notes match. Choose the note to forget in Settings.' : 'No matching memory found. Review your saved notes in Settings.'); return; }
          await bridge.forgetCompanionMemory(matches[0].id);
          setMemoryNotice('Memory forgotten. Earlier chats remain visible but will not be automatically restored.');
        }
      } catch (failure) { setMemoryNotice(failure instanceof Error ? failure.message : 'Memory could not be changed.'); }
      finally { memoryCommandBusyRef.current = false; }
    })();
    return true;
  };
  const send = async () => {
    const text = input.trim();
    if (!text) return;
    if(handleMemoryCommand(text)){setInput('');return;}
    if(handleScreenSharingCommand(text)){setInput('');return;}
    try {
      const session = await startVoice(false);
      session.sendText(text);
      const conversationId = voiceConversationRef.current!;
      if (mode !== "Fast") upsertHomeMessage(conversationId, mode, { id: crypto.randomUUID(), role: "user", text, mode });
      setActiveConversationId(conversationId);
      setInput("");
    } catch (error) { if (error instanceof Error && error.message === "Voice session was stopped.") return; setVoiceError(error instanceof Error ? error.message : "Message could not be sent."); }
  };
  const createProject = (event: FormEvent) => {
    event.preventDefault();
    const name = projectName.trim();
    if (!name) return;
    setProjects(current => [{ id: crypto.randomUUID(), name, createdAt: Date.now() }, ...current]);
    setProjectName(""); setProjectDialog(false); navigate("dashboard");
  };
  const titleAction = async (action: "minimize" | "maximize" | "close") => {
    if (action === "minimize") await window.orvixDesktop?.minimize();
    if (action === "maximize") setMaximized(await window.orvixDesktop!.toggleMaximize());
    if (action === "close") {
      if (isClosing) return;
      setIsClosing(true);
    }
  };

  // Rail tooltips live inside an isolated ref-controlled overlay so sweeping
  // across icons updates the card directly without re-rendering App.
  const showNavHint = (element: HTMLElement | null, label: string, detail?: string) => {
    navHintRef.current?.show(element, label, detail);
  };
  const hideNavHint = (element?: HTMLElement | null) => {
    navHintRef.current?.hide(element);
  };

  const navHintProps = (label: string, detail?: string) => ({
    onMouseEnter: (event: { currentTarget: HTMLElement }) => showNavHint(event.currentTarget, label, detail),
    onFocus: (event: { currentTarget: HTMLElement }) => showNavHint(event.currentTarget, label, detail),
    onMouseLeave: (event: { currentTarget: HTMLElement }) => hideNavHint(event.currentTarget),
    onBlur: (event: { currentTarget: HTMLElement }) => hideNavHint(event.currentTarget),
  });

  const navButton = (id: Page, label: string, icon: typeof House, extra?: ReactNode, child = false) => {
    const Icon = icon;
    return <button key={id} className={`nav-item${page === id ? " active" : ""}${child ? " nav-child" : ""}`} onClick={() => navigate(id)} aria-current={page === id ? "page" : undefined} aria-label={sidebarCollapsed ? label : undefined} {...navHintProps(label, navDetails[id])}>
      <Icon size={18} strokeWidth={1.85} aria-hidden="true" />
      <span className="nav-label">{label}</span>{extra}
    </button>;
  };

  const renderSimplePrompt = () => <div className="simple-composer-wrap">
    {memoryNotice && <p role="status" className="memory-chat-notice">{memoryNotice}</p>}
    {screenSharingName&&<div className="screen-sharing-status" role="status"><span className="screen-live-indicator"/><span>Sharing <strong>{screenSharingName}</strong></span><button onClick={stopScreenSharing}>Stop sharing</button></div>}
    <div className="simple-composer-main">
      <div className="simple-composer">
        <input className="home-prompt-input" ref={homeInputRef} value={input} onChange={event => setInput(event.target.value)} onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); void send(); } }} placeholder={mode === "Fast" ? "Ask Orvix Fast" : "Ask Orvix Thinking"} aria-label="Ask Orvix" />
        {input.trim() && <button className="simple-send" aria-label="Send message" title="Send message" onClick={() => void send()}><ArrowUp size={19} /></button>}
        <button className={`simple-mic${listening ? " listening" : ""}${voicePending?' is-connecting':''}${microphoneIssue?' is-unavailable':''}`} disabled={!isDesktop||microphoneHealth==='starting'} aria-label={voicePending?'Cancel voice connection':microphoneHealth==='error'?'Retry microphone':listening ? "Stop voice conversation" : "Enable microphone"} aria-pressed={listening} title={isDesktop ? voicePending?'Connecting · click to cancel':microphoneHealth==='error'?'Microphone unavailable · click to retry':listening ? "Microphone active · click to stop" : "Enable microphone" : "Voice requires the desktop app"} onClick={() => void toggleVoice()}>{voicePending?<LoaderCircle size={19}/>:microphoneIssue?<MicOff size={19}/>:listening ? <Square size={15} fill="currentColor" /> : <Mic size={19} />}</button>
      </div>
      {renderScreenShareButton("wide")}
    </div>
    {screenError&&<div className="simple-voice-status is-error" role="alert">{screenError}</div>}
    {(voiceError || voiceStatus !== "off") && <div className={`simple-voice-status${voiceError||microphoneIssue ? " is-error" : ""}`} role="status"><span className={`voice-state-dot${listening&&voiceConnected?' is-live':''}`} aria-hidden="true"/>{voiceError || voiceIndicator}</div>}
  </div>;

  return <div className="app-shell">
    {screenPickerOpen && <Suspense fallback={null}><ScreenSourcePicker onSelect={startScreenSharing} onClose={stopScreenSharing}/></Suspense>}
    <header className="titlebar">
      <div className="titlebar-left">
        <button className="icon-button title-menu" aria-label={sidebarCollapsed ? "Expand navigation" : "Toggle navigation"} onClick={() => window.innerWidth <= 750 ? setMobileOpen(true) : setSidebarCollapsed(!sidebarCollapsed)}>{sidebarCollapsed ? <PanelLeftOpen size={17} /> : <Menu size={17} />}</button>
        <BrandMark small active={page === "home" && (voiceStatus === "responding" || voiceStatus === "thinking")} /><span className="title-name">ORVIX</span><span className="title-divider" /><span className="title-section">{pageTitles[page]}</span>
        {page === 'dashboard' && <AgentServerStatusPill status={agentServerStatus} />}
      </div>
      <div className="titlebar-center"><span>YOUR SPACE TO THINK BIGGER</span></div>
      <div className="titlebar-right">
        {isDesktop && <TinyExecutionIndicator onOpen={()=>navigate('tiny-agents')}/>}
        {isDesktop && <NotificationInbox onOpenRule={openWorkers} onOpenAgentTask={openAgentNotification} />}
        {isDesktop && <FastActionReview />}
        {!historyOpen && page === "home" && <button className="icon-button history-reopen" aria-label="Show chat history" title="Show chat history" onClick={() => setHistoryOpen(true)}><PanelRightOpen size={17} /></button>}
        {isDesktop && <div className="window-controls">
          <button aria-label="Minimize window" onClick={() => void titleAction("minimize")}><Minus size={14} /></button>
          <button
            className={`maximize-control${maximized ? " is-maximized" : ""}`}
            aria-label={maximized ? "Restore window" : "Maximize window"}
            title={maximized ? "Restore Down" : "Maximize"}
            onClick={() => void titleAction("maximize")}
          >
            {maximized ? (
              <svg width="11" height="11" viewBox="0 0 11 11" fill="none" stroke="currentColor" strokeWidth="1.2" aria-hidden="true">
                <rect x="2.5" y="0.5" width="8" height="8" rx="1.5" />
                <path d="M0.5 3v6.5a1 1 0 0 0 1 1H8" />
              </svg>
            ) : (
              <Square size={11} aria-hidden="true" />
            )}
          </button>
          <button className="close-control" aria-label="Close window" onClick={() => void titleAction("close")}><X size={15} /></button>
        </div>}
      </div>
    </header>

    <div className="workspace">
      {mobileOpen && <button className="mobile-scrim" aria-label="Close navigation" onClick={() => setMobileOpen(false)} />}
      <aside className={`sidebar${sidebarCollapsed ? " collapsed" : ""}${mobileOpen ? " mobile-open" : ""}`}>
        <nav className="sidebar-scroll" aria-label="Main navigation" onScroll={() => hideNavHint()}>
          <div className="nav-group">{mainItems.map(item => navButton(item.id, item.label, item.icon))}</div>
          <div className="nav-divider" />
          <div className="nav-group">
            <button
              className={`nav-item folder-parent${page === "whatsapp" ? " parent-active" : ""}`}
              onClick={() => {
                if (page !== "whatsapp") {
                  navigate("whatsapp");
                  setWhatsappOpen(true);
                } else {
                  setWhatsappOpen(!whatsappOpen);
                }
              }}
              aria-expanded={whatsappOpen}
              aria-label={sidebarCollapsed ? "WhatsApp" : undefined}
              {...navHintProps("WhatsApp", navDetails.whatsapp)}
            >
              <MessageSquare size={18} strokeWidth={1.85} />
              <span className="nav-label">WhatsApp</span>
              <ChevronDown className={`folder-chevron${whatsappOpen ? " open" : ""}`} size={15} />
            </button>
            {whatsappOpen && (
              <div className="folder-children">
                {whatsappNavItems.map(item => {
                  const Icon = item.icon;
                  const isActive = page === "whatsapp" && whatsappTab === item.id;
                  return (
                    <button
                      key={item.id}
                      className={`nav-item nav-child${isActive ? " active" : ""}`}
                      onClick={() => {
                        setWhatsappTab(item.id);
                        navigate("whatsapp");
                      }}
                      aria-current={isActive ? "page" : undefined}
                      aria-label={sidebarCollapsed ? item.label : undefined}
                      {...navHintProps(item.label, whatsappDetails[item.id])}
                    >
                      <Icon size={18} strokeWidth={1.85} aria-hidden="true" />
                      <span className="nav-label">{item.label}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
          <div className="nav-divider" />
          <div className="nav-group">{utilityItems.map(item => navButton(item.id, item.label, item.icon, (item.id as string) === "support" ? <span className="online-badge"><i />Online</span> : undefined))}</div>

        </nav>
        <div className="sidebar-footer">
          <div className="profile-wrap">
            {screenSharingName&&<div className="sidebar-screen-preview"><ScreenSharePreview frame={screenFrame} sourceName={screenSharingName}/></div>}
            <button className={`profile-button${page === "profile" ? " active" : ""}`} onClick={() => navigate("profile")} aria-current={page === "profile" ? "page" : undefined} aria-label="Open profile" {...navHintProps(profileLabel || "Your workspace", navDetails.profile)}><span className="avatar">{profile.avatar ? <img src={profile.avatar} alt="" /> : profileInitials(profileLabel)}</span><span className="profile-copy"><strong>{profileLabel || "Your workspace"}</strong>{profile.email && <span>{profile.email}</span>}</span><ArrowRight size={15} /></button>
          </div>
        </div>
      </aside>

      <main className={`main-canvas${page === "home" ? " home-main-canvas" : page === "dashboard" ? " agent-main-canvas" : page === "subagent-preview" ? " subagent-preview-canvas" : ""}`}>
        {agentPageVisited && <RenderErrorBoundary scope="Agent" compact><Suspense fallback={<div role="status" style={{ display: "grid", placeItems: "center", minHeight: "100%", color: "#aaa" }}>Loading Agent…</div>}><PersistentAgentPage visible={page === "dashboard" && !isClosing} onWorkflow={openWorkers} notificationTarget={agentNotificationTarget} onNotificationHandled={clearAgentNotificationTarget} onServerStatus={publishAgentServerStatus} /></Suspense></RenderErrorBoundary>}
        {page !== 'home' && memoryNotice && <p className="memory-chat-notice" role="status">{memoryNotice}</p>}
        {page !== "home" && voiceStatus !== "off" && voiceStatus !== "error" && <div className="persistent-voice-bar" role="status">
          {listening?<Mic size={16} aria-hidden="true"/>:<MicOff size={16} aria-hidden="true"/>}
          <span>{mode} voice · {voiceIndicator}</span>
          <button type="button" onClick={() => navigate("home")}>Return to chat</button>
          <button type="button" onClick={stopVoice} aria-label="Stop voice conversation"><Square size={13} aria-hidden="true" /> Stop</button>
        </div>}
        {page === "home" ? <div className={`home-view search-keys-home${mode === "Thinking" ? " thinking-mode" : ""}${messages.length ? " has-conversation" : ""}`} onClick={event => { if (!(event.target as Element).closest(".thinking-depth")) setMobileThinkingDepthOpen(false); }}>
          <div className="home-top">
            {voiceConnected && <Suspense fallback={null}><HaloVisualizer session={voiceRef.current} reducedMotion={reduceMotion} /></Suspense>}
            <div className="mode-switch" role="group" aria-label="Home profile">
              <button className={mode === "Fast" ? "selected" : ""} onClick={() => switchProfile("Fast")} aria-pressed={mode === "Fast"}>Fast</button>
              <button className={mode === "Thinking" ? "selected" : ""} onClick={() => switchProfile("Thinking")} aria-pressed={mode === "Thinking"}>Thinking</button>
            </div>
            <SearchKeysPanel />
            {renderScreenShareButton("compact")}
            <div className={`thinking-depth${mode === "Fast" ? " is-fast" : ""}`} role="group" aria-label={mode === "Fast" ? "Fast thinking level" : "Thinking depth"}>
              <span className="thinking-depth-label">{mode === "Fast" ? "Think" : "Depth"}</span>
              <div className={`thinking-depth-options${mobileThinkingDepthOpen ? " mobile-open" : ""}`}>
                {(mode === "Fast" ? (["MINIMAL", "LOW", "MEDIUM", "HIGH"] as const) : (["LOW", "MEDIUM", "HIGH"] as const)).map(depth => {
                  const activeDepth = mode === "Fast" ? fastThinkingDepth : thinkingDepth;
                  const selected = activeDepth === depth;
                  const disabled = mode === "Thinking" ? (voiceStatus !== "off" && voiceStatus !== "error") : (voiceStatus === "connecting" || voiceStatus === "reconnecting");
                  const label = depth === "MINIMAL" ? "Min" : depth === "MEDIUM" ? "Med" : depth === "LOW" ? "Low" : "High";
                  const fullLabel = depth === "MINIMAL" ? "Minimal" : depth === "MEDIUM" ? "Medium" : depth === "LOW" ? "Low" : "High";
                  return <button key={depth} type="button" className={selected ? "selected" : ""} aria-pressed={selected} aria-expanded={selected ? mobileThinkingDepthOpen : undefined} aria-label={`${fullLabel.toLowerCase()} thinking depth`} title={mode === "Fast" ? `Fast thinking level: ${fullLabel}` : `Thinking depth: ${fullLabel}`} disabled={disabled} onClick={() => chooseThinkingDepth(depth)}>
                    {mode === "Fast" ? label : fullLabel}
                    {selected && <ChevronDown className="mobile-depth-chevron" size={11} aria-hidden="true" />}
                  </button>;
                })}
              </div>
            </div>
          </div>
          {(tinyDraftCount > 0 || tinyShutdownEndsAt) && <div className="tiny-home-banner"><Sparkles size={15} /><span>{tinyShutdownEndsAt ? 'A tiny agent started a shutdown countdown.' : `${tinyDraftCount} tiny agent${tinyDraftCount === 1 ? '' : 's'} ready for review.`}</span><button onClick={() => navigate("tiny-agents")}>{tinyShutdownEndsAt ? 'Cancel or view' : 'Review'} <ArrowRight size={14} /></button></div>}
          {messages.length === 0 ? <div className="hero-center">
            <h1 aria-label={`What's the vibe, ${greetingName}?`}>What's the <VibeWord disabled={reduceMotion} />, {greetingName}?</h1>
            {renderSimplePrompt()}
          </div> : <div className="conversation-layout"><div className="conversation-scroll" ref={scrollRef}><div className="conversation-inner"><div className="home-thread-heading"><span className={`home-thread-mode ${mode.toLowerCase()}`}>{mode} chat</span><strong>{activeConversation?.title}</strong></div>{messagesForDisplay(messages).map(message => <MessageItem message={message} key={message.id} />)}</div></div>{showHomeJumpToLatest && <button type="button" className="home-jump-latest" onClick={() => { homeFollowingRef.current = true; setShowHomeJumpToLatest(false); const viewport = scrollRef.current; if (viewport) viewport.scrollTop = viewport.scrollHeight; }}><ArrowDown size={15} /> Jump to latest</button>}<div className="conversation-composer">{renderSimplePrompt()}</div></div>}
        </div> : page === "dashboard" ? null : page === "subagent-preview" ? <Suspense fallback={<div role="status" style={{ display: "grid", placeItems: "center", minHeight: "100%", color: "#aaa" }}>Loading subagent preview…</div>}><SubagentPreviewPage /></Suspense> : page === "tiny-agents" ? <section className="page-view tiny-page-view"><Suspense fallback={<div role="status">Loading Tiny Agents…</div>}><TinyAgentsPage initialRuleId={tinySelectedId} selectionRequest={tinySelectionRequest} /></Suspense></section> : page === "tools" ? <section className="page-view"><div className="page-content tools-page-content"><Suspense fallback={<div role="status">Loading Tools…</div>}><ToolsPage onUseTool={useTool} /></Suspense></div></section> : page === "profile" ? <section className="page-view"><div className="page-content"><Suspense fallback={<div role="status" style={{ padding: "40px", color: "#8b90a2" }}>Loading Profile…</div>}><ProfilePage profile={profile} conversations={conversations} projectCount={projects.length} onSave={setProfile} /></Suspense></div></section> : page === "whatsapp" ? <section className="page-view whatsapp-page-view"><div className={`page-content${whatsappTab === "chat" ? " whatsapp-chat-page-content" : ""}`} style={{ width: "100%", maxWidth: "100%", ...(whatsappTab === "chat" ? { padding: 0, height: "100%", overflow: "hidden" } : {}) }}><Suspense fallback={<div role="status" style={{ padding: "40px", color: "#afc4aa" }}>Loading WhatsApp…</div>}><WhatsAppPage initialTab={whatsappTab} onNavigateTab={setWhatsappTab} /></Suspense></div></section> : page === "reporting" ? <Suspense fallback={<div role="status" style={{ padding: "40px", color: "#8b90a2" }}>Loading Insights…</div>}><InsightsPage projects={projects} conversations={conversations} onOpenConversation={openConversation} onNavigate={navigate} /></Suspense> : page === "api-manager" ? <section className="page-view api-manager-view"><div className="page-content"><Suspense fallback={<div role="status" style={{ padding: "40px", color: "#8b90a2" }}>Loading API Manager…</div>}><ApiManagerPage /></Suspense></div></section> : <section className="page-view"><div className="page-content"><Suspense fallback={<div role="status" style={{ padding: "40px", color: "#8b90a2" }}>Loading…</div>}>{renderPage(page, projects, conversations, reduceMotion, setReduceMotion, () => setProjectDialog(true), navigate, openWorkers, openConversation)}</Suspense></div></section>}
      </main>
      <aside className={`history-panel history-${mode.toLowerCase()}${historyOpen && page === "home" ? "" : " history-is-closed"}`} aria-label={`${mode} chat history`} aria-hidden={!historyOpen || page !== "home"} inert={!historyOpen || page !== "home"}>
        <div className="history-header"><div className="history-heading"><MessageCircle size={17} strokeWidth={1.85} /><strong>Chat history</strong><span className="history-mode-badge">{mode}</span></div><button className="icon-button history-toggle" aria-label="Hide chat history" title="Hide chat history" onClick={() => setHistoryOpen(false)}><PanelRightClose size={17} /></button></div>
        <label className="sidebar-search history-search"><Search size={15} strokeWidth={1.85} /><input value={historySearch} onChange={event => setHistorySearch(event.target.value)} placeholder="Search chats" aria-label="Search chats" /></label>
        <nav className="history-list" aria-label={`${mode} saved conversations`}>
          <div className="history-label">{mode} chats <span>{visibleConversations.length}</span></div>
          {visibleConversations.length ? visibleConversations.map(conversation => <div className={`history-entry${editingConversationId === conversation.id ? " is-editing" : ""}`} key={conversation.id}>
            {editingConversationId === conversation.id ? <form className="history-rename" onSubmit={event => saveRename(event, conversation.id)}><input autoFocus maxLength={80} aria-label="Chat name" value={editingTitle} onChange={event => setEditingTitle(event.target.value)} onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); setEditingConversationId(null); } }} /><button type="submit" disabled={!editingTitle.trim()} aria-label="Save chat name" title="Save name"><Check size={15} /></button></form> : <>
              <button className={`nav-item history-item${conversation.id === activeConversationId && page === "home" ? " active" : ""}`} onClick={() => openConversation(conversation.id)} aria-current={conversation.id === activeConversationId && page === "home" ? "page" : undefined} aria-label={`${conversation.title}, ${mode} chat${conversation.id === activeConversationId && page === "home" ? ", currently open" : ""}`} title={`${conversation.title}\n${mode} chat\nCreated ${formatDateTime(conversation.createdAt ?? conversation.updatedAt)}\nUpdated ${formatDateTime(conversation.updatedAt)}`}><MessageCircle size={16} strokeWidth={1.85} /><span className="history-item-copy"><span className="nav-label">{conversation.title}</span>{conversation.id === activeConversationId && page === "home" && <span className="history-open-label">Currently open</span>}</span></button>
              <div className="history-actions"><button aria-label={`Rename ${conversation.title}`} title="Rename chat" onClick={() => startRename(conversation)}><Pencil size={13} /></button><button aria-label={`Delete ${conversation.title}`} title="Delete chat" onClick={() => deleteConversation(conversation.id)}><Trash2 size={13} /></button></div>
            </>}
            <div className="history-details"><strong>{conversation.title}</strong><span>Created {formatDateTime(conversation.createdAt ?? conversation.updatedAt)}</span><span>Updated {formatDateTime(conversation.updatedAt)}</span></div>
          </div>) : <div className="history-empty">{historySearch ? "No matching chats" : "Your chats will appear here"}</div>}
        </nav>
        <div className="history-footer"><button className="nav-item history-new" onClick={newChat}><Plus size={16} strokeWidth={1.85} /><span className="nav-label">New chat</span></button></div>
      </aside>
    </div>

    {isClosing && <ClosingAnimation onComplete={handleFinalClose} reduceMotion={reduceMotion} />}
    <NavHoverCard ref={navHintRef} enabled={sidebarCollapsed && !mobileOpen} />
    {paletteMounted && (
      <Suspense fallback={null}>
        <CommandPalette
          currentPage={page}
          initialOpen
          onNavigate={target => navigate(target as Page)}
          onToggleSidebar={() => setSidebarCollapsed(value => !value)}
        />
      </Suspense>
    )}
    {projectDialog && <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setProjectDialog(false); }}><form className="project-dialog" onSubmit={createProject}><div className="dialog-icon"><FolderPlus size={22} /></div><button className="dialog-close icon-button" type="button" aria-label="Close dialog" onClick={() => setProjectDialog(false)}><X size={18} /></button><h2>Create a project</h2><p>Give your ideas a place to grow. Projects are stored on this device.</p><label htmlFor="project-name">Project name</label><input id="project-name" autoFocus maxLength={60} placeholder="e.g. Product launch" value={projectName} onChange={event => setProjectName(event.target.value)} /><div className="dialog-actions"><button type="button" className="secondary-button" onClick={() => setProjectDialog(false)}>Cancel</button><button type="submit" className="primary-button" disabled={!projectName.trim()}>Create project <ArrowRight size={15} /></button></div></form></div>}
  </div>;
}

function renderPage(page: Page, projects: Project[], conversations: Conversation[], reduceMotion: boolean, setReduceMotion: (value: boolean) => void, _openProjectDialog: () => void, _navigate: (page: Page) => void, _openWorkers: (id?: string) => void, _openConversation: (id: string) => void): ReactNode {
  if (["folders", "recent", "favorites", "shared", "api-manager"].includes(page)) {
    return null;
  }
  if (page === "reporting") return <InsightsPage projects={projects} conversations={conversations} onOpenConversation={_openConversation} onNavigate={_navigate} />;
  if (page === "settings") return <SettingsPage projects={projects} reduceMotion={reduceMotion} setReduceMotion={setReduceMotion} />;
  return null;
}

export default App;

