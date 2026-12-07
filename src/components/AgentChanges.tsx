import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, memo } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from "react";
import { Activity, ChevronRight, Clock, Code2, Compass, Ellipsis, Eye, ExternalLink, FilePlus2, FileText, FolderOpen, Globe, LoaderCircle, Maximize2, Minimize2, PanelLeftOpen, PanelRightOpen, PanelRightClose, Plus, RotateCcw, Search, TerminalSquare, X, RefreshCw, Sparkles } from "lucide-react";
import type { AgentFilePreview as FilePreview, DesktopBrowserTab } from "../desktop";
import { formatClockTime } from "../dateFormat";
import AgentFilePreviewContent from "./AgentFilePreviewContent";
import AgentReport from "./AgentReport";
import { AgentStreamingText } from "./AgentStreamingText";
import AgentTerminalArtifact from "./AgentTerminalArtifact";
import type { LiveTurnOverlayStore } from "./AgentThread";
import type { NativeBrowserHandle } from "./NativeBrowserPanel";
import type { DesktopBrowserPickedElement } from "../desktop";
import type { AgentTaskMemory } from "../desktop";
import type { DesignOptionsPresentationResult } from "./designOptionsPresentation";
import type { ShellCommandItem } from "./shellCommands";
import AgentDiff from "./AgentDiff";
import { FileTypeIcon } from "./agentFileTypeIcon";
import { SourceView, type WorkspaceSource } from "./agentSourceView";
import "./agent-changes.css";
import "./agent-file-panel.css";
import "./agent-design-options-preview.css";

export { FileTypeIcon, SourceView };

const AgentScorecardPanel = lazy(() => import("./AgentScorecardPanel"));
const NativeBrowserPanel = lazy(() => import("./NativeBrowserPanel"));
const AgentTaskMemoryPanel = lazy(() => import("./AgentTaskMemoryPanel"));

export type Change = { path: string; folder: string; kind: "created" | "modified" | "deleted"; directory?: boolean; binary: boolean; added: number; deleted: number; diffAvailable?: boolean };
export type ChangesDockSide = "left" | "right";
type WorkspaceFile = { path: string; root: string; relativePath: string };
type WorkspaceFileListing = { root: string; files: { path: string; relativePath: string }[]; total: number; truncated: boolean };
type ViewerMode = "code" | "changes" | "preview";
export type DesignOptionsViewer = { choices: DesignOptionsPresentationResult; option: "A" | "B" };

function supportsInlinePreview(path: string) {
  const extension = path.split(/[\\/]/).pop()?.split(".").pop()?.toLowerCase() ?? "";
  return ["html", "htm", "md", "markdown", "png", "jpg", "jpeg", "webp", "gif", "svg", "pdf"].includes(extension);
}

function preferredFileView(path: string, hasChanges: boolean = false): ViewerMode {
  const extension = path.split(/[\\/]/).pop()?.split(".").pop()?.toLowerCase() ?? "";
  if (["png", "jpg", "jpeg", "webp", "gif", "pdf"].includes(extension)) return "preview";
  if (hasChanges) return "changes";
  return "code";
}

function folderName(path: string) {
  return path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || path;
}

function browserTabTitle(tab: DesktopBrowserTab) {
  return tab.title?.trim() || tab.url?.replace(/^https?:\/\//, "").replace(/\/$/, "") || "New tab";
}

function changeCount(file: Change) {
  if (file.directory) return "Folder";
  if (file.binary) return "Binary";
  if (file.diffAvailable === false) return "Tracked";
  if (file.added || file.deleted) return <>{file.added > 0 && <b>+{file.added}</b>}{file.deleted > 0 && <i>−{file.deleted}</i>}</>;
  return file.kind === "created" ? "New" : file.kind === "deleted" ? "Removed" : "Edited";
}

type DiffResult = { before: string | null; after: string | null; binary: boolean; directory?: boolean; unavailable?: boolean };

const DIFF_CACHE_LIMIT = 20;
const SOURCE_CACHE_LIMIT = 20;
const PREVIEW_CACHE_LIMIT = 15;

const diffCache = new Map<string, DiffResult>();
const sourceCache = new Map<string, WorkspaceSource>();
const previewCache = new Map<string, FilePreview>();

function getCacheKey(taskId: string, turnId: string | null | undefined, filePath: string, rev: number = 0) {
  return `${taskId}:${turnId || "task"}:${filePath}:rev${rev}`;
}

const AgentChanges = memo(function AgentChanges({ taskId, turnId = null, initialFile = null, initialMode = "code", codeFocusTarget = null, designOptions = null, workspaces, files, checkpointsOpenSignal = 0, workspaceRevision = 0, scorecardActive = false, scorecardTabOpen = true, onScorecardActiveChange, onScorecardTabClose, memoryActive = false, memoryTabOpen = true, onMemoryActiveChange, onMemoryTabClose, onOpenMemory, taskMemory = null, onOpenLivePreview, nativeBrowserActive = false, nativeBrowserInitialUrl, onNativeBrowserActiveChange, terminalActive = false, terminalCommands = [], openTerminalIds = [], activeTerminalId = null, liveStore, onTerminalActiveChange, onSelectTerminalTab, onCloseTerminalTab, onStopTerminalCommand, hostVisible = true, hostOverlayOpen = false, onSendBrowserElementToAgent, onAttachBrowserElementToChat, dockSide, width, minimized, maximized, onDockChange, onResize, onToggleMinimize, onToggleMaximize, onClose, onUpdated, onApplyDesignOption }: {
  taskId: string | null; turnId?: string | null; initialFile?: string | null; initialMode?: ViewerMode; codeFocusTarget?: { file: string; startLine?: number; endLine?: number; revision: number } | null; designOptions?: DesignOptionsViewer | null; workspaces: string[]; files: Change[];
  checkpointsOpenSignal?: number; workspaceRevision?: number;
  scorecardActive?: boolean; scorecardTabOpen?: boolean; onScorecardActiveChange?: (active: boolean) => void; onScorecardTabClose?: () => void;
  memoryActive?: boolean; memoryTabOpen?: boolean; onMemoryActiveChange?: (active: boolean) => void; onMemoryTabClose?: () => void; onOpenMemory?: () => void; taskMemory?: AgentTaskMemory | null;
  onOpenLivePreview?: (directory?: string, url?: string) => void;
  nativeBrowserActive?: boolean; nativeBrowserInitialUrl?: string; onNativeBrowserActiveChange?: (active: boolean, opts?: { closeDrawerIfEmpty?: boolean }) => void;
  terminalActive?: boolean;
  terminalCommands?: ShellCommandItem[];
  openTerminalIds?: string[];
  activeTerminalId?: string | null;
  liveStore?: LiveTurnOverlayStore;
  onTerminalActiveChange?: (active: boolean) => void;
  onSelectTerminalTab?: (callId: string) => void;
  onCloseTerminalTab?: (callId: string) => void;
  onStopTerminalCommand?: (command: ShellCommandItem) => void;
  hostVisible?: boolean; hostOverlayOpen?: boolean;
  onSendBrowserElementToAgent?: (element: DesktopBrowserPickedElement, instruction: string) => void;
  onAttachBrowserElementToChat?: (element: DesktopBrowserPickedElement, instruction?: string) => void;
  dockSide: ChangesDockSide; width: number; minimized: boolean; maximized: boolean;
  onDockChange: (side: ChangesDockSide) => void; onResize: (width: number) => void;
  onToggleMinimize: () => void; onToggleMaximize: () => void; onClose: () => void; onUpdated: (files: Change[]) => void;
  onApplyDesignOption?: (label: "A" | "B", title?: string) => void;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const [activeDesignOption, setActiveDesignOption] = useState<"A" | "B" | null>(null);
  const [closedDesignOptions, setClosedDesignOptions] = useState<Set<string>>(() => new Set());
  const [diff, setDiff] = useState<{ before: string | null; after: string | null; binary: boolean; directory?: boolean; unavailable?: boolean } | null>(null);
  const [source, setSource] = useState<WorkspaceSource | null>(null);
  const [filePreview, setFilePreview] = useState<FilePreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState("");
  const [sourceLoading, setSourceLoading] = useState(false);
  const [sourceError, setSourceError] = useState("");
  const [viewMode, setViewMode] = useState<ViewerMode>(initialMode);
  const [openTabs, setOpenTabs] = useState<string[]>([]);
  const [workspaceFiles, setWorkspaceFiles] = useState<WorkspaceFile[]>([]);
  const [workspaceFilesTruncated, setWorkspaceFilesTruncated] = useState(false);
  const [workspaceFilesLoaded, setWorkspaceFilesLoaded] = useState(false);
  const [workspaceFilesLoading, setWorkspaceFilesLoading] = useState(false);
  const [workspaceFilesError, setWorkspaceFilesError] = useState("");
  const [fileMenuOpen, setFileMenuOpen] = useState(false);
  const [checkpointsOpen, setCheckpointsOpen] = useState(false);
  const [checkpoints, setCheckpoints] = useState<Array<{ id: string; label: string; timestamp: number; fileCount: number }>>([]);
  const [checkpointsLoading, setCheckpointsLoading] = useState(false);
  const [checkpointBusyId, setCheckpointBusyId] = useState<string | null>(null);
  const [confirmRollbackId, setConfirmRollbackId] = useState<string | null>(null);
  const [rollbackPreview, setRollbackPreview] = useState<{
    checkpointId: string;
    loading: boolean;
    actions: Array<{ file: string; action: 'reverted' | 'deleted' }>;
    error?: string;
  } | null>(null);
  const [overflowOpen, setOverflowOpen] = useState(false);
  const [fileActionsOpen, setFileActionsOpen] = useState(false);
  const [fileSearch, setFileSearch] = useState("");
  const [sourceRevision, setSourceRevision] = useState(0);
  const [notice, setNotice] = useState("");
  const [browserTabs, setBrowserTabs] = useState<DesktopBrowserTab[]>([]);
  const [browserFocusedTabId, setBrowserFocusedTabId] = useState<string | null>(null);
  const [browserFocusRequest, setBrowserFocusRequest] = useState<string | null>(null);
  const resizeRaf = useRef<number | null>(null);
  const currentPendingWidth = useRef<number>(width);
  const resizeStart = useRef<{
    pointerId: number;
    startX: number;
    startWidth: number;
    availableWidth: number;
    dashboard: HTMLElement | null;
  } | null>(null);
  const autoOpenedFile = useRef(Boolean(initialFile));
  const prevTaskTurnRef = useRef<string>("");
  const browseRequest = useRef(0);
  const browserStateRequest = useRef(0);
  const liveSourceTimer = useRef<number | null>(null);
  const liveSourceRequest = useRef(0);
  const selectedRef = useRef<string | null>(selected);
  selectedRef.current = selected;
  const fileMenuRef = useRef<HTMLDivElement | null>(null);
  const fileSearchRef = useRef<HTMLInputElement | null>(null);
  const headerRef = useRef<HTMLElement | null>(null);
  const overflowRef = useRef<HTMLDetailsElement | null>(null);
  const fileActionsRef = useRef<HTMLDetailsElement | null>(null);
  const tabStripRef = useRef<HTMLDivElement | null>(null);
  const browserRef = useRef<NativeBrowserHandle | null>(null);
  const changedByPath = useMemo(() => new Map(files.map(file => [file.path, file])), [files]);
  const changedFiles = useMemo(() => files.filter(file => !file.directory), [files]);
  const selectedChange = selected ? changedByPath.get(selected) : undefined;
  const selectedChangeKind = selectedChange?.kind ?? "";
  const selectedChangeDirectory = Boolean(selectedChange?.directory);
  const selectedOption = activeDesignOption ? designOptions?.choices.options.find(option => option.label === activeDesignOption) ?? null : null;
  const designOptionActive = Boolean(selectedOption);
  const terminalById = useMemo(() => new Map(terminalCommands.map(cmd => [cmd.callId, cmd])), [terminalCommands]);
  const openTerminalTabs = useMemo(
    () => openTerminalIds.map(id => terminalById.get(id)).filter((item): item is ShellCommandItem => Boolean(item)),
    [openTerminalIds, terminalById],
  );
  const activeTerminalCommand = useMemo(
    () => (activeTerminalId ? terminalById.get(activeTerminalId) : undefined) ?? openTerminalTabs.at(-1) ?? terminalCommands.at(-1) ?? null,
    [activeTerminalId, terminalById, openTerminalTabs, terminalCommands],
  );
  const effectiveMemoryActive = !scorecardActive && memoryActive;
  const effectiveBrowserActive = !scorecardActive && !memoryActive && nativeBrowserActive;
  const effectiveTerminalActive = !scorecardActive && !memoryActive && !nativeBrowserActive && terminalActive && Boolean(activeTerminalCommand);
  const fileViewActive = !scorecardActive && !memoryActive && !nativeBrowserActive && !effectiveTerminalActive;
  const browserViewActive = effectiveBrowserActive;
  const browserPanelMounted = nativeBrowserActive || browserTabs.length > 0;
  const lineCountsLimited = useMemo(() => changedFiles.some(file => !file.binary && file.diffAvailable === false), [changedFiles]);
  const browserTaskId = taskId || "default";
  const taskIdRef = useRef(taskId);
  taskIdRef.current = taskId;
  const browserTaskIdRef = useRef(browserTaskId);
  browserTaskIdRef.current = browserTaskId;
  const handleBrowserStateChange = useCallback((sourceTaskId: string, tabs: DesktopBrowserTab[], focusedTabId: string | null) => {
    if (sourceTaskId !== browserTaskIdRef.current) return;
    setBrowserTabs(tabs);
    setBrowserFocusedTabId(focusedTabId);
  }, []);
  const handleBrowserFocusApplied = useCallback(() => setBrowserFocusRequest(null), []);
  useEffect(() => {
    if (!nativeBrowserActive) setBrowserFocusRequest(null);
  }, [nativeBrowserActive]);
  useEffect(() => {
    const request = ++browserStateRequest.current;
    // Clear before awaiting so another session's tabs are never visible while
    // the scoped state request is in flight.
    setBrowserTabs([]);
    setBrowserFocusedTabId(null);
    setBrowserFocusRequest(null);
    let active = true;
    void window.orvixDesktop?.browserGetState?.({ taskId: browserTaskId }).then(state => {
      if (!active || request !== browserStateRequest.current || !state || state.taskId !== browserTaskId) return;
      setBrowserTabs(Array.isArray(state.tabs) ? state.tabs : []);
      setBrowserFocusedTabId(state.focusedTabId ?? null);
    }).catch(() => {});
    return () => { active = false; };
  }, [browserTaskId]);
  const refreshWorkspaceFiles = useCallback(async () => {
    if (!taskId || !workspaces.length) {
      setWorkspaceFiles([]);
      setWorkspaceFilesError(taskId ? "No open workspace is available for this task." : "Select a task with an open workspace.");
      return;
    }
    const desktop = window.orvixDesktop;
    if (!desktop?.listAgentWorkspaceFiles) {
      setWorkspaceFilesError("Workspace file browsing is unavailable in this app session.");
      setWorkspaceFilesLoaded(true);
      return;
    }
    const requestId = ++browseRequest.current;
    setWorkspaceFilesLoading(true);
    setWorkspaceFilesError("");
    const results = await Promise.allSettled(workspaces.map(root => desktop.listAgentWorkspaceFiles(taskId, root)));
    if (requestId !== browseRequest.current) return;
    const fulfilled = results.filter((result): result is PromiseFulfilledResult<WorkspaceFileListing> => result.status === "fulfilled");
    const rejected = results.filter((result): result is PromiseRejectedResult => result.status === "rejected");
    setWorkspaceFiles(fulfilled.flatMap(result => result.value.files.map(file => ({ ...file, root: result.value.root }))).sort((left, right) => left.root.localeCompare(right.root) || left.relativePath.localeCompare(right.relativePath)));
    setWorkspaceFilesTruncated(fulfilled.some(result => result.value.truncated));
    setWorkspaceFilesError(rejected.length ? String(rejected[0].reason instanceof Error ? rejected[0].reason.message : rejected[0].reason) : "");
    setWorkspaceFilesLoaded(true);
    setWorkspaceFilesLoading(false);
  }, [taskId, workspaces]);

  const prevInitialRef = useRef<{ file: string | null; mode: ViewerMode }>({ file: initialFile, mode: initialMode });
  const prevDesignOptionRef = useRef<"A" | "B" | undefined>(designOptions?.option);
  const currentTaskTurn = `${taskId ?? "none"}:${turnId ?? "task"}`;
  useEffect(() => {
    const isNewTaskOrTurn = prevTaskTurnRef.current !== currentTaskTurn;
    prevTaskTurnRef.current = currentTaskTurn;

    if (isNewTaskOrTurn) {
      prevInitialRef.current = { file: initialFile, mode: initialMode };
      prevDesignOptionRef.current = designOptions?.option;
      autoOpenedFile.current = Boolean(initialFile || designOptions);
      setSelected(initialFile);
      setOpenTabs(initialFile ? [initialFile] : []);
      setActiveDesignOption(designOptions?.option ?? null);
      setClosedDesignOptions(new Set());
      setDiff(null); setSource(null); setFilePreview(null); setPreviewError(""); setSourceError(""); setNotice("");
      const isInitialChanged = Boolean(initialFile && files.some(f => f.path === initialFile && !f.directory));
      const effectiveMode = isInitialChanged && initialMode !== "preview" ? "changes" : (initialMode === "preview" && initialFile && !supportsInlinePreview(initialFile) ? (isInitialChanged ? "changes" : "code") : initialMode);
      setViewMode(effectiveMode);
      setWorkspaceFiles([]); setWorkspaceFilesTruncated(false); setWorkspaceFilesLoaded(false); setWorkspaceFilesLoading(false); setWorkspaceFilesError("");
      setFileMenuOpen(false); setFileSearch(""); setCheckpointsOpen(false); setCheckpoints([]); setConfirmRollbackId(null);
      browseRequest.current++;
    } else {
      const initialChanged = prevInitialRef.current.file !== initialFile || prevInitialRef.current.mode !== initialMode;
      if (initialFile && initialChanged) {
        prevInitialRef.current = { file: initialFile, mode: initialMode };
        setSelected(initialFile);
        setOpenTabs(prev => prev.includes(initialFile) ? prev : [...prev, initialFile]);
        const isInitialChanged = Boolean(files.some(f => f.path === initialFile && !f.directory));
        const effectiveMode = isInitialChanged && initialMode !== "preview" ? "changes" : (initialMode === "preview" && !supportsInlinePreview(initialFile) ? (isInitialChanged ? "changes" : "code") : initialMode);
        setViewMode(effectiveMode);
      } else if (!initialFile) {
        prevInitialRef.current = { file: null, mode: initialMode };
      }
      if (designOptions?.option && prevDesignOptionRef.current !== designOptions.option) {
        prevDesignOptionRef.current = designOptions.option;
        setActiveDesignOption(designOptions.option);
      } else if (!designOptions?.option) {
        prevDesignOptionRef.current = undefined;
      }
    }
  }, [taskId, turnId, initialFile, initialMode, designOptions?.option, files, currentTaskTurn]);
  const prevCodeFocusRevisionRef = useRef<number>(0);
  useEffect(() => {
    if (!codeFocusTarget || !codeFocusTarget.file || prevCodeFocusRevisionRef.current === codeFocusTarget.revision) return;
    prevCodeFocusRevisionRef.current = codeFocusTarget.revision;
    autoOpenedFile.current = true;
    setActiveDesignOption(null);
    setSelected(codeFocusTarget.file);
    setOpenTabs(prev => prev.includes(codeFocusTarget.file) ? prev : [...prev, codeFocusTarget.file]);
    setViewMode("code");
  }, [codeFocusTarget]);
  useEffect(() => {
    currentPendingWidth.current = width;
  }, [width]);
  useEffect(() => {
    return () => {
      if (resizeRaf.current !== null) {
        cancelAnimationFrame(resizeRaf.current);
        resizeRaf.current = null;
      }
      document.body.classList.remove("is-resizing-changes");
    };
  }, []);
  useEffect(() => {
    if (selected || activeDesignOption || autoOpenedFile.current) return;
    const firstFile = files.find(file => !file.directory);
    if (!firstFile) return;
    autoOpenedFile.current = true;
    setSelected(firstFile.path);
    setOpenTabs([firstFile.path]);
    setViewMode(initialMode);
  }, [files, selected, activeDesignOption, initialMode]);
  useEffect(() => { if (fileMenuOpen && !workspaceFilesLoaded && !workspaceFilesLoading) void refreshWorkspaceFiles(); }, [fileMenuOpen, workspaceFilesLoaded, workspaceFilesLoading, refreshWorkspaceFiles]);
  useEffect(() => {
    if (!fileMenuOpen) return;
    fileSearchRef.current?.focus();
    const closeOutside = (event: MouseEvent) => { if (!fileMenuRef.current?.contains(event.target as Node)) setFileMenuOpen(false); };
    const closeEscape = (event: KeyboardEvent) => { if (event.key === "Escape") setFileMenuOpen(false); };
    document.addEventListener("mousedown", closeOutside);
    document.addEventListener("keydown", closeEscape);
    return () => { document.removeEventListener("mousedown", closeOutside); document.removeEventListener("keydown", closeEscape); };
  }, [fileMenuOpen]);
  useEffect(() => {
    const menus = [overflowRef.current, fileActionsRef.current].filter((menu): menu is HTMLDetailsElement => Boolean(menu));
    const header = headerRef.current;
    if (!header) return;
    const closeOutside = (event: PointerEvent) => { for (const menu of menus) if (!menu.contains(event.target as Node)) menu.open = false; };
    const closeEscape = (event: KeyboardEvent) => {
      for (const menu of menus) if (event.key === "Escape" && menu.open) {
        menu.open = false;
        menu.querySelector("summary")?.focus();
      }
    };
    const observer = new ResizeObserver(() => {
      if (document.body.classList.contains("is-resizing-changes")) return;
      for (const menu of menus) if (menu.open) menu.open = false;
    });
    observer.observe(header);
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("keydown", closeEscape);
    return () => { observer.disconnect(); document.removeEventListener("pointerdown", closeOutside); document.removeEventListener("keydown", closeEscape); };
  }, [minimized]);
  useEffect(() => { if (fileActionsRef.current) fileActionsRef.current.open = false; }, [selected, viewMode]);
  useEffect(() => {
    const strip = tabStripRef.current;
    if (!strip) return;
    const keepSelectedVisible = () => {
      if (document.body.classList.contains("is-resizing-changes")) return;
      const tab = strip.querySelector<HTMLElement>(".agent-editor-tab.selected");
      if (!tab) return;
      const bounds = strip.getBoundingClientRect(), selectedBounds = tab.getBoundingClientRect();
      if (selectedBounds.left < bounds.left) strip.scrollLeft += selectedBounds.left - bounds.left;
      else if (selectedBounds.right > bounds.right) strip.scrollLeft += selectedBounds.right - bounds.right;
    };
    keepSelectedVisible();
    const observer = new ResizeObserver(keepSelectedVisible);
    observer.observe(strip);
    return () => observer.disconnect();
  }, [selected, activeDesignOption, scorecardActive, minimized, openTabs, memoryActive, nativeBrowserActive, browserFocusedTabId, browserTabs, terminalActive, activeTerminalId, openTerminalTabs]);
  useEffect(() => {
    if (!taskId || !selected || designOptionActive || viewMode !== "changes" || !selectedChange) { setDiff(null); return; }
    const cacheKey = getCacheKey(taskId, turnId, selected, sourceRevision);
    const cached = diffCache.get(cacheKey);
    if (cached) {
      setDiff(cached);
      return;
    }
    let active = true;
    setDiff(null);
    const request = turnId ? window.orvixDesktop?.getAgentTurnDiff(taskId, turnId, selected) : window.orvixDesktop?.getAgentDiff(taskId, selected);
    void request?.then(value => {
      if (value) {
        if (diffCache.size >= DIFF_CACHE_LIMIT) {
          const first = diffCache.keys().next().value;
          if (first) diffCache.delete(first);
        }
        diffCache.set(cacheKey, value);
      }
      if (active) setDiff(value);
    }).catch(error => { if (active) setNotice(String(error)); });
    return () => { active = false; };
  }, [taskId, turnId, selected, selectedChangeKind, selectedChangeDirectory, viewMode, sourceRevision, designOptionActive]);
  useEffect(() => {
    if (!taskId || !selected || designOptionActive || viewMode !== "code") { setSource(null); setSourceLoading(false); return; }
    const cacheKey = getCacheKey(taskId, turnId, selected, sourceRevision);
    const cached = sourceCache.get(cacheKey);
    if (cached) {
      setSource(cached);
      setSourceLoading(false);
      return;
    }
    let active = true;
    setSource(null); setSourceError(""); setSourceLoading(true);
    const load = async () => {
      try {
        if (selectedChange?.directory) {
          if (active) {
            setSource(null);
            setSourceLoading(false);
          }
          return;
        }
        let result: WorkspaceSource;
        if (selectedChange?.kind === "deleted") {
          const saved = turnId ? await window.orvixDesktop!.getAgentTurnDiff(taskId, turnId, selected) : await window.orvixDesktop!.getAgentDiff(taskId, selected);
          result = saved.before === null ? { path: selected, content: null, binary: saved.binary, tooLarge: saved.unavailable === true, size: 0, deleted: true } : { path: selected, content: saved.before, binary: saved.binary, tooLarge: saved.unavailable === true, size: saved.before.length, deleted: true };
          if (saved.before === null && active) setSourceError("The saved prior content for this deleted file is unavailable.");
        } else {
          result = await window.orvixDesktop!.readAgentWorkspaceFile(taskId, selected);
        }
        if (result) {
          if (sourceCache.size >= SOURCE_CACHE_LIMIT) {
            const first = sourceCache.keys().next().value;
            if (first) sourceCache.delete(first);
          }
          sourceCache.set(cacheKey, result);
        }
        if (active) setSource(result);
      } catch (error) { if (active) setSourceError(error instanceof Error ? error.message : String(error)); }
      finally { if (active) setSourceLoading(false); }
    };
    void load();
    return () => { active = false; };
  }, [taskId, turnId, selected, selectedChangeKind, selectedChangeDirectory, viewMode, sourceRevision, designOptionActive]);
  useEffect(() => {
    if (liveSourceTimer.current !== null) {
      window.clearTimeout(liveSourceTimer.current);
      liveSourceTimer.current = null;
    }
    liveSourceRequest.current++;
  }, [selected, taskId]);
  useEffect(() => () => {
    liveSourceRequest.current++;
    if (liveSourceTimer.current !== null) {
      window.clearTimeout(liveSourceTimer.current);
      liveSourceTimer.current = null;
    }
  }, []);
  useEffect(() => {
    if (!taskId || !selected || designOptionActive || viewMode !== "code" || !selectedChange || selectedChangeDirectory || selectedChangeKind === "deleted") return;
    if (liveSourceTimer.current !== null) return;
    liveSourceTimer.current = window.setTimeout(() => {
      liveSourceTimer.current = null;
      const read = window.orvixDesktop?.readAgentWorkspaceFile;
      if (!read) return;
      const requestId = ++liveSourceRequest.current;
      void read(taskId, selected).then(result => {
        if (!result || requestId !== liveSourceRequest.current || selectedRef.current !== selected) return;
        sourceCache.set(getCacheKey(taskId, turnId, selected, sourceRevision), result);
        setSource(previous => previous
          && previous.content === result.content
          && previous.binary === result.binary
          && previous.tooLarge === result.tooLarge
          ? previous
          : result);
      }).catch(() => {});
    }, 220);
  }, [files, taskId, turnId, selected, sourceRevision, viewMode, designOptionActive, selectedChangeKind, selectedChangeDirectory]);
  useEffect(() => {
    if (!taskId || !selected || designOptionActive || viewMode !== "preview") {
      setFilePreview(null); setPreviewLoading(false); setPreviewError("");
      return;
    }
    const cacheKey = getCacheKey(taskId, turnId, selected, sourceRevision);
    const cached = previewCache.get(cacheKey);
    if (cached) {
      setFilePreview(cached);
      setPreviewLoading(false);
      return;
    }
    let active = true;
    setFilePreview(null); setPreviewError(""); setPreviewLoading(true);
    const load = window.orvixDesktop?.previewAgentFile;
    if (!load) {
      setPreviewError("Restart Orvix to use file previews.");
      setPreviewLoading(false);
      return;
    }
    void load(taskId, selected).then(value => {
      if (value) {
        if (previewCache.size >= PREVIEW_CACHE_LIMIT) {
          const first = previewCache.keys().next().value;
          if (first) previewCache.delete(first);
        }
        previewCache.set(cacheKey, value);
      }
      if (active) setFilePreview(value);
    }).catch(error => {
      if (active) setPreviewError(error instanceof Error ? error.message : "This file is unavailable. It may have moved or been removed.");
    }).finally(() => { if (active) setPreviewLoading(false); });
    return () => { active = false; };
  }, [taskId, selected, designOptionActive, viewMode, sourceRevision]);

  const selectFile = (file: WorkspaceFile) => {
    onScorecardActiveChange?.(false);
    onMemoryActiveChange?.(false);
    onNativeBrowserActiveChange?.(false);
    onTerminalActiveChange?.(false);
    setBrowserFocusRequest(null);
    autoOpenedFile.current = true;
    setActiveDesignOption(null);
    setSelected(file.path);
    setOpenTabs(current => current.includes(file.path) ? current : [...current, file.path]);
    const isChanged = changedByPath.has(file.path) && !changedByPath.get(file.path)?.directory;
    setViewMode(preferredFileView(file.path, Boolean(isChanged))); setFileMenuOpen(false); setFileSearch("");
  };
  const closeTab = (file: string) => {
    const index = openTabs.indexOf(file);
    const next = openTabs.filter(item => item !== file);
    setOpenTabs(next);
    if (selected === file) {
      const nextFile = next[Math.min(index, next.length - 1)] ?? null;
      setSelected(nextFile);
      if (!nextFile && designOptions) {
        setActiveDesignOption(designOptions.option);
        setViewMode("preview");
      } else setViewMode(nextFile ? preferredFileView(nextFile) : "code");
    }
  };
  const closeDesignOptionTab = (label: "A" | "B", event: ReactMouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    const nextClosed = new Set(closedDesignOptions);
    nextClosed.add(label);
    setClosedDesignOptions(nextClosed);
    if (activeDesignOption !== label) return;

    const nextOption = designOptions?.choices.options.find(option => !nextClosed.has(option.label));
    if (nextOption) {
      setSelected(null);
      setActiveDesignOption(nextOption.label);
      setViewMode("preview");
      requestAnimationFrame(() => tabStripRef.current?.querySelector<HTMLButtonElement>(`.agent-design-option-tab.selected [role='tab']`)?.focus());
      return;
    }

    const nextFile = openTabs[0] ?? null;
    setActiveDesignOption(null);
    setSelected(nextFile);
    setViewMode(nextFile ? preferredFileView(nextFile) : "code");
    requestAnimationFrame(() => tabStripRef.current?.querySelector<HTMLButtonElement>(".agent-editor-tab.selected [role='tab']")?.focus());
  };
  const closeInsightsTab = (event: ReactMouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    onScorecardTabClose?.();
    requestAnimationFrame(() => {
      const selectedTab = tabStripRef.current?.querySelector<HTMLButtonElement>(".agent-editor-tab.selected [role='tab']");
      (selectedTab ?? headerRef.current?.querySelector<HTMLButtonElement>(".agent-editor-add-tab"))?.focus();
    });
  };
  const closeMemoryTab = (event: ReactMouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    onMemoryTabClose?.();
    requestAnimationFrame(() => {
      const selectedTab = tabStripRef.current?.querySelector<HTMLButtonElement>(".agent-editor-tab.selected [role='tab']");
      (selectedTab ?? headerRef.current?.querySelector<HTMLButtonElement>(".agent-editor-add-tab"))?.focus();
    });
  };
  const selectBrowserTab = (tabId: string) => {
    onScorecardActiveChange?.(false);
    onMemoryActiveChange?.(false);
    onTerminalActiveChange?.(false);
    setBrowserFocusRequest(tabId);
    onNativeBrowserActiveChange?.(true);
  };
  const selectTerminalTab = (callId: string) => {
    onScorecardActiveChange?.(false);
    onMemoryActiveChange?.(false);
    onNativeBrowserActiveChange?.(false);
    setBrowserFocusRequest(null);
    onSelectTerminalTab?.(callId);
    onTerminalActiveChange?.(true);
  };
  const closeBrowserTab = (tabId: string) => {
    const closingLastTab = browserTabs.length <= 1;
    browserRef.current?.closeTab(tabId);
    if (closingLastTab) {
      setBrowserFocusRequest(null);
      const nextFile = selected ?? openTabs[0] ?? null;
      onNativeBrowserActiveChange?.(false, { closeDrawerIfEmpty: !nextFile });
      if (nextFile) {
        setSelected(nextFile);
        setViewMode(preferredFileView(nextFile, Boolean(changedByPath.get(nextFile) && !changedByPath.get(nextFile)?.directory)));
      }
    }
    requestAnimationFrame(() => {
      const selectedTab = tabStripRef.current?.querySelector<HTMLButtonElement>(".agent-editor-tab.selected [role='tab']");
      const firstBrowserTab = tabStripRef.current?.querySelector<HTMLButtonElement>(".agent-browser-tab [role='tab']");
      (selectedTab ?? firstBrowserTab ?? headerRef.current?.querySelector<HTMLButtonElement>(".agent-editor-add-tab"))?.focus();
    });
  };
  const refreshCheckpoints = useCallback(async () => {
    if (!taskId || !window.orvixDesktop?.listAgentCheckpoints) {
      setCheckpoints([]);
      return;
    }
    setCheckpointsLoading(true);
    try {
      const items = await window.orvixDesktop.listAgentCheckpoints(taskId);
      setCheckpoints(Array.isArray(items) ? [...items].reverse() : []);
    } catch {
      setCheckpoints([]);
    } finally {
      setCheckpointsLoading(false);
    }
  }, [taskId]);

  useEffect(() => {
    if (checkpointsOpen) void refreshCheckpoints();
  }, [checkpointsOpen, refreshCheckpoints]);

  useEffect(() => {
    if (checkpointsOpenSignal > 0 && !turnId) {
      setCheckpointsOpen(true);
    }
  }, [checkpointsOpenSignal, turnId]);

  useEffect(() => {
    if (workspaceRevision <= 0) return;
    diffCache.clear();
    sourceCache.clear();
    previewCache.clear();
    setDiff(null);
    setSourceRevision(value => value + 1);
    if (checkpointsOpen) void refreshCheckpoints();
  }, [workspaceRevision, checkpointsOpen, refreshCheckpoints]);

  const requestRollbackConfirm = async (checkpointId: string) => {
    setConfirmRollbackId(checkpointId);
    if (!taskId || !window.orvixDesktop?.previewAgentCheckpointRollback) {
      setRollbackPreview({ checkpointId, loading: false, actions: [] });
      return;
    }
    setRollbackPreview({ checkpointId, loading: true, actions: [] });
    try {
      const preview = await window.orvixDesktop.previewAgentCheckpointRollback(taskId, checkpointId);
      setRollbackPreview({
        checkpointId,
        loading: false,
        actions: Array.isArray(preview?.actions) ? preview.actions : [],
      });
    } catch (error) {
      setRollbackPreview({
        checkpointId,
        loading: false,
        actions: [],
        error: error instanceof Error ? error.message : 'Preview unavailable.',
      });
    }
  };

  const createManualCheckpoint = async () => {
    if (!taskId || !window.orvixDesktop?.createAgentCheckpoint || checkpointBusyId) return;
    setCheckpointBusyId('__create__');
    try {
      await window.orvixDesktop.createAgentCheckpoint(taskId, `Saved at ${formatClockTime(Date.now())}`);
      await refreshCheckpoints();
      setNotice("Checkpoint saved.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not save checkpoint.");
    } finally {
      setCheckpointBusyId(null);
    }
  };

  const rollbackCheckpoint = async (checkpointId: string) => {
    if (!taskId || !window.orvixDesktop?.rollbackAgentCheckpoint || checkpointBusyId) return;
    setCheckpointBusyId(checkpointId);
    try {
      const res = await window.orvixDesktop.rollbackAgentCheckpoint(taskId, checkpointId);
      diffCache.clear();
      sourceCache.clear();
      previewCache.clear();
      const nextChanges = await window.orvixDesktop?.getAgentChanges?.(taskId).catch(() => null);
      if (Array.isArray(nextChanges)) onUpdated(nextChanges);
      setDiff(null);
      setSourceRevision(value => value + 1);
      setConfirmRollbackId(null);
      setRollbackPreview(null);
      setNotice(`Rolled back to "${res.label}" (${res.revertedCount} file${res.revertedCount === 1 ? '' : 's'}).`);
      await refreshCheckpoints();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not roll back to checkpoint.");
    } finally {
      setCheckpointBusyId(null);
    }
  };

  const restore = async (file?: string) => {
    if (!taskId || !window.confirm(file ? `Restore ${file} to its state before this task?` : "Restore every file changed by this task?")) return;
    try {
      const next = await window.orvixDesktop!.restoreAgentChange(taskId, file);
      diffCache.clear();
      sourceCache.clear();
      previewCache.clear();
      onUpdated(next); setDiff(null); setSourceRevision(value => value + 1); setNotice(file ? "File restored." : "Task changes restored.");
    } catch (error) { setNotice(error instanceof Error ? error.message : "Could not restore changes."); }
  };
  const MAX_WORKSPACE_RESULTS = 60;
  const visibleWorkspaceFiles = useMemo(() => {
    const query = fileSearch.trim().toLowerCase();
    if (!query) return workspaceFiles.slice(0, MAX_WORKSPACE_RESULTS);
    const matched: WorkspaceFile[] = [];
    for (const file of workspaceFiles) {
      if (`${file.relativePath} ${file.root}`.toLowerCase().includes(query)) {
        matched.push(file);
        if (matched.length >= MAX_WORKSPACE_RESULTS) break;
      }
    }
    return matched;
  }, [workspaceFiles, fileSearch]);
  const selectedBrowserFile = selected ? workspaceFiles.find(file => file.path === selected) : undefined;
  const selectedRoot = selectedBrowserFile?.root ?? workspaces.filter(root => selected && (selected.toLowerCase().startsWith(root.replace(/[\\/]+$/, "").toLowerCase() + "\\") || selected.toLowerCase().startsWith(root.replace(/[\\/]+$/, "").toLowerCase() + "/"))).sort((left, right) => right.length - left.length)[0] ?? selectedChange?.folder;
  const breadcrumbSegments = selected && selectedRoot
    ? [folderName(selectedRoot), ...selected.slice(selectedRoot.replace(/[\\/]+$/, "").length).replace(/^[\\/]+/, "").split(/[\\/]+/).filter(Boolean)]
    : [];
  const shownSource = source?.content ?? null;
  const isSelectedChangedFile = Boolean(selectedChange && !selectedChange.directory);
  const canPreviewSelected = designOptionActive || Boolean(selected && supportsInlinePreview(selected));
  const selectedOptionTitle = selectedOption?.title ? `Option ${selectedOption.label}: ${selectedOption.title}` : selectedOption ? `Option ${selectedOption.label}` : "";
  const selectedOptionSource = selectedOption
    ? [`# ${selectedOptionTitle}`, selectedOption.body, designOptions?.choices.reason ? `Selection rationale: ${designOptions.choices.reason}` : "", selectedOption.selected && designOptions?.choices.blueprint ? `## Selected layout blueprint\n\n${designOptions.choices.blueprint}` : '', designOptions?.choices.status ?? ""].filter(Boolean).join("\n\n")
    : "";
  const runFileOperation = async (action: "open" | "reveal") => {
    if (!taskId || !selected) return;
    setNotice("");
    try {
      const bridge = window.orvixDesktop?.actOnAgentFile;
      if (!bridge) throw new Error("File actions require the desktop app.");
      await bridge(taskId, selected, action);
    } catch (error) { setNotice(error instanceof Error ? error.message : "Could not open this file."); }
  };
  const startResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const dashboard = event.currentTarget.closest<HTMLElement>(".agent-dashboard");
    const panel = event.currentTarget.closest<HTMLElement>(".agent-changes-panel");
    const actualWidth = panel ? Math.round(panel.getBoundingClientRect().width) : width;
    const available = dashboard ? Math.round(dashboard.getBoundingClientRect().width) : window.innerWidth;
    currentPendingWidth.current = actualWidth;
    resizeStart.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startWidth: actualWidth,
      availableWidth: available,
      dashboard,
    };
    event.currentTarget.classList.add("is-dragging");
    event.currentTarget.setPointerCapture(event.pointerId);
    document.body.classList.add("is-resizing-changes");
  };
  const moveResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    const start = resizeStart.current;
    if (!start || start.pointerId !== event.pointerId) return;
    const delta = event.clientX - start.startX;
    const rawWidth = start.startWidth + (dockSide === "left" ? delta : -delta);
    const maximum = Math.max(260, Math.min(800, start.availableWidth - 320));
    const clamped = Math.round(Math.max(260, Math.min(maximum, rawWidth)));
    if (currentPendingWidth.current === clamped) return;
    currentPendingWidth.current = clamped;

    const handle = event.currentTarget;
    if (resizeRaf.current === null) {
      resizeRaf.current = requestAnimationFrame(() => {
        resizeRaf.current = null;
        if (!resizeStart.current) return;
        start.dashboard?.style.setProperty("--agent-changes-width", `${currentPendingWidth.current}px`);
        handle.setAttribute("aria-valuenow", String(currentPendingWidth.current));
      });
    }
  };
  const endResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    const start = resizeStart.current;
    if (!start || start.pointerId !== event.pointerId) return;
    if (resizeRaf.current !== null) {
      cancelAnimationFrame(resizeRaf.current);
      resizeRaf.current = null;
    }
    document.body.classList.remove("is-resizing-changes");
    const finalWidth = currentPendingWidth.current;
    resizeStart.current = null;
    event.currentTarget.classList.remove("is-dragging");
    if (start.dashboard) {
      start.dashboard.style.setProperty("--agent-changes-width", `${finalWidth}px`);
    }
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      try {
        event.currentTarget.releasePointerCapture(event.pointerId);
      } catch {}
    }
    event.currentTarget.setAttribute("aria-valuenow", String(finalWidth));
    event.currentTarget.setAttribute("aria-valuetext", `${finalWidth} pixel pane width`);
    onResize(finalWidth);
  };
  const resizeByKeyboard = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const step = event.shiftKey ? 48 : 24;
    const delta = event.key === "ArrowRight" ? (dockSide === "left" ? step : -step) : (dockSide === "left" ? -step : step);
    onResize(width + delta);
  };
  const runOverflowAction = (action: () => void) => {
    if (overflowRef.current) { overflowRef.current.open = false; overflowRef.current.querySelector("summary")?.focus(); }
    action();
  };
  const runFileAction = (action: () => void) => {
    if (fileActionsRef.current) { fileActionsRef.current.open = false; fileActionsRef.current.querySelector("summary")?.focus(); }
    action();
  };
  return <section className={`agent-changes-panel${minimized ? " is-minimized" : ""}`} aria-label={turnId ? "Workspace files and turn changes" : "Workspace files and changes"} onKeyDown={event => {
    if (event.key !== "Escape" || event.defaultPrevented || fileMenuOpen || overflowRef.current?.open || fileActionsRef.current?.open) return;
    event.preventDefault(); event.stopPropagation(); onClose();
  }}>
    {!minimized && !maximized && <div className="agent-changes-resize" role="separator" aria-orientation="vertical" aria-label="Resize changes pane" aria-valuenow={width} aria-valuetext={`${width} pixel pane width`} tabIndex={0} onPointerDown={startResize} onPointerMove={moveResize} onPointerUp={endResize} onPointerCancel={endResize} onLostPointerCapture={endResize} onKeyDown={resizeByKeyboard} />}
    <header className="agent-changes-head" ref={headerRef}>
      {!minimized && <div className="agent-editor-tabs">
        <div className="agent-file-menu-anchor" ref={fileMenuRef}>
          {fileMenuOpen && <div className="agent-workspace-file-menu" role="dialog" aria-label="Open workspace file">
            <label className="agent-workspace-file-search"><Search size={14} /><input ref={fileSearchRef} aria-label="Search workspace files" placeholder="Search files by name or path" value={fileSearch} onChange={event => setFileSearch(event.target.value)} /><button type="button" aria-label="Refresh workspace files" title="Refresh workspace files" onClick={() => void refreshWorkspaceFiles()} disabled={workspaceFilesLoading}><RefreshCw size={13} /></button></label>
            <div className="agent-workspace-file-results" role="listbox" aria-label="Workspace files">
              {workspaceFilesLoading ? <p className="agent-workspace-file-message">Loading workspace files…</p>
                : visibleWorkspaceFiles.length ? visibleWorkspaceFiles.map(file => {
                  const change = changedByPath.get(file.path);
                  return <button type="button" role="option" aria-selected={selected === file.path} key={file.path} onClick={() => selectFile(file)} title={file.path}>
                    <FileTypeIcon path={file.path} /><span><strong>{folderName(file.path)}</strong><small>{file.relativePath}</small></span>{change ? <em className={`is-${change.kind}`}>{changeCount(change)}</em> : null}
                  </button>;
                }) : <p className="agent-workspace-file-message">{workspaceFilesError || (workspaceFilesLoaded ? "No matching files in the open workspaces." : "Open a project workspace to browse its files.")}</p>}
            </div>
            {workspaceFiles.length > 0 && <small className="agent-workspace-file-footnote">{workspaceFilesTruncated ? "Showing the first 30,000 eligible files. Refine the search to find a file." : "Showing files from this task's open workspaces."} Ignored, generated, and credential paths are hidden.</small>}
          </div>}
        </div>
        <div className="agent-editor-tab-strip" ref={tabStripRef} role="tablist" aria-label="Workspace files, browser pages, run insights, and task memory" onKeyDown={event => {
          if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
          const tabs = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
          if (!tabs.length) return;
          const index = tabs.indexOf(document.activeElement as HTMLButtonElement);
          const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : (index + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
          event.preventDefault(); tabs[next]?.focus(); tabs[next]?.click();
        }}>
          {browserTabs.map(tab => {
            const title = browserTabTitle(tab);
            const selectedBrowserTab = browserViewActive && browserFocusedTabId === tab.id;
            return <div className={`agent-editor-tab agent-browser-tab${selectedBrowserTab ? " selected" : ""}`} key={`browser-${tab.id}`}>
              <button type="button" role="tab" aria-selected={selectedBrowserTab} aria-controls="agent-native-browser-tabpanel" title={tab.title || tab.url || title} onClick={() => selectBrowserTab(tab.id)}>
                {tab.loading ? <LoaderCircle size={14} className="native-browser-spin" aria-hidden="true" /> : tab.favicon ? <img className="agent-browser-tab-favicon" src={tab.favicon} alt="" width={14} height={14} /> : <Compass size={14} aria-hidden="true" />}
                <span>{title}</span>
              </button>
              <button type="button" className="agent-editor-tab-close" aria-label={`Close ${title} browser tab`} title="Close browser tab" onClick={event => { event.stopPropagation(); closeBrowserTab(tab.id); }}><X size={11} /></button>
            </div>;
          })}
          {openTerminalTabs.map(tab => {
            const selectedTerminalTab = effectiveTerminalActive && activeTerminalCommand?.callId === tab.callId;
            return <div className={`agent-editor-tab agent-terminal-tab${selectedTerminalTab ? " selected" : ""}${tab.failed ? " is-failed" : ""}`} key={`term-${tab.callId}`}>
              <button type="button" role="tab" aria-selected={selectedTerminalTab} aria-controls="agent-terminal-tabpanel" title={tab.command} onClick={() => selectTerminalTab(tab.callId)}>
                <TerminalSquare size={14} aria-hidden="true" />
                {tab.status === "running" && <i className="agent-terminal-tab-dot" aria-hidden="true" />}
                <span>{tab.shortTitle}</span>
              </button>
              <button type="button" className="agent-editor-tab-close" aria-label={`Close ${tab.shortTitle} terminal tab`} title="Close terminal tab" onClick={event => { event.stopPropagation(); onCloseTerminalTab?.(tab.callId); }}><X size={11} /></button>
            </div>;
          })}
          {designOptions?.choices.options.filter(option => !closedDesignOptions.has(option.label)).map(option => <div className={`agent-editor-tab agent-design-option-tab${fileViewActive && activeDesignOption === option.label ? " selected" : ""}`} key={`option-${option.label}`}>
            <button type="button" role="tab" aria-selected={fileViewActive && activeDesignOption === option.label} title={`Option ${option.label}${option.title ? `: ${option.title}` : ""}`} onClick={() => { onScorecardActiveChange?.(false); onMemoryActiveChange?.(false); onNativeBrowserActiveChange?.(false); onTerminalActiveChange?.(false); setBrowserFocusRequest(null); setSelected(null); setActiveDesignOption(option.label); setViewMode("preview"); }}>
              <FileText size={14} aria-hidden="true" /><span>Option {option.label}{option.title ? ` · ${option.title}` : ""}</span>
            </button>
            <button type="button" className="agent-editor-tab-close" aria-label={`Close Option ${option.label} tab`} title={`Close Option ${option.label}`} onClick={event => closeDesignOptionTab(option.label, event)}><X size={11} /></button>
          </div>)}
          {openTabs.map(file => <div className={`agent-editor-tab${fileViewActive && selected === file ? " selected" : ""}`} key={file}>
            <button type="button" role="tab" aria-selected={fileViewActive && selected === file && !designOptionActive} title={file} onClick={() => { onScorecardActiveChange?.(false); onMemoryActiveChange?.(false); onNativeBrowserActiveChange?.(false); onTerminalActiveChange?.(false); setBrowserFocusRequest(null); setActiveDesignOption(null); setSelected(file); const isChanged = changedByPath.has(file) && !changedByPath.get(file)?.directory; setViewMode(preferredFileView(file, Boolean(isChanged))); }}><FileTypeIcon path={file} /><span>{folderName(file)}</span></button>
            <button type="button" className="agent-editor-tab-close" aria-label={`Close ${folderName(file)}`} title={`Close ${folderName(file)}`} onClick={() => closeTab(file)}><X size={11} /></button>
          </div>)}
          {scorecardTabOpen && <div className={`agent-editor-tab agent-insights-tab${scorecardActive ? " selected" : ""}`}>
            <button type="button" role="tab" aria-selected={scorecardActive} aria-controls="agent-scorecard-tabpanel" title="Coding run insights" onClick={() => { onScorecardActiveChange?.(true); onMemoryActiveChange?.(false); onNativeBrowserActiveChange?.(false); onTerminalActiveChange?.(false); setBrowserFocusRequest(null); }}>
              <Activity size={14} aria-hidden="true" /><span>Run insights</span>
            </button>
            <button type="button" className="agent-editor-tab-close" aria-label="Close Run Insights tab" title="Close Run Insights tab" onClick={closeInsightsTab}><X size={11} /></button>
          </div>}
          {memoryTabOpen && (taskMemory || memoryActive) && <div className={`agent-editor-tab agent-memory-tab${effectiveMemoryActive ? " selected" : ""}`}>
            <button type="button" role="tab" aria-selected={effectiveMemoryActive} aria-controls="agent-memory-tabpanel" title="Task memory & context" onClick={() => { onScorecardActiveChange?.(false); onNativeBrowserActiveChange?.(false); onTerminalActiveChange?.(false); setBrowserFocusRequest(null); onMemoryActiveChange?.(true); }}>
              <Sparkles size={14} aria-hidden="true" /><span>Task memory</span>
            </button>
            <button type="button" className="agent-editor-tab-close" aria-label="Close Task memory tab" title="Close Task memory tab" onClick={closeMemoryTab}><X size={11} /></button>
          </div>}
        </div>
        <button type="button" className={`agent-editor-add-tab${nativeBrowserActive ? " is-browser" : ""}`} aria-label={nativeBrowserActive ? "Open a new browser tab" : "Open another workspace file"} title={nativeBrowserActive ? "New browser tab" : "Open another workspace file"} disabled={nativeBrowserActive ? false : !workspaces.length} onClick={() => { if (nativeBrowserActive) { browserRef.current?.openTab(); return; } if (overflowRef.current) overflowRef.current.open = false; setFileMenuOpen(value => !value); }}><Plus size={15} /></button>
      </div>}
      <div className="agent-changes-actions">
        {minimized && <button type="button" className="agent-changes-restore-pane" aria-label="Restore changes pane" title="Restore changes pane" onClick={onToggleMinimize}>{dockSide === "left" ? <PanelLeftOpen size={16}/> : <PanelRightOpen size={16}/>}</button>}
        <details className="agent-changes-overflow" ref={overflowRef} onToggle={event => { const isOpen = event.currentTarget.open; setOverflowOpen(isOpen); if (isOpen) setFileMenuOpen(false); }}>
          <summary aria-label="More changes actions" title="More changes actions"><Ellipsis size={17} /></summary>
          <div className="agent-changes-overflow-menu">
            <button type="button" disabled={!workspaces.length} onClick={() => runOverflowAction(() => setFileMenuOpen(true))}><FilePlus2 size={15} /><span>Open file…</span></button>
            {!turnId && taskId && window.orvixDesktop?.listAgentCheckpoints && <button type="button" onClick={() => runOverflowAction(() => setCheckpointsOpen(open => !open))}><Clock size={15} /><span>Checkpoints…</span></button>}
            {nativeBrowserActive && <button type="button" onClick={() => runOverflowAction(() => browserRef.current?.openTab())}><Compass size={15} /><span>New browser tab</span></button>}
            {nativeBrowserActive && <button type="button" onClick={() => runOverflowAction(() => onNativeBrowserActiveChange?.(false, { closeDrawerIfEmpty: !selected && !openTabs.length }))}><X size={15} /><span>Close browser view</span></button>}
            <div className="agent-changes-menu-separator" />
            <button type="button" aria-pressed={dockSide === "left"} onClick={() => runOverflowAction(() => onDockChange("left"))}><PanelLeftOpen size={15} /><span>Dock on left</span></button>
            <button type="button" aria-pressed={dockSide === "right"} onClick={() => runOverflowAction(() => onDockChange("right"))}><PanelRightOpen size={15} /><span>Dock on right</span></button>
            <button type="button" onClick={() => runOverflowAction(onToggleMinimize)}><Minimize2 size={15} /><span>Minimize pane</span></button>
            <button type="button" onClick={() => runOverflowAction(onToggleMaximize)}>{maximized ? <Minimize2 size={15} /> : <Maximize2 size={15} />}<span>{maximized ? "Restore split view" : "Maximize pane"}</span></button>
            {!turnId && changedFiles.length > 0 && <><div className="agent-changes-menu-separator" /><button type="button" className="agent-changes-menu-restore" onClick={() => runOverflowAction(() => void restore())}><RotateCcw size={15} /><span>Restore all changes</span></button></>}
          </div>
        </details>
        <button type="button" className="agent-changes-close" aria-label="Close changes" title="Close changes" onClick={onClose}><PanelRightClose size={15} /></button>
      </div>
    </header>
    <div className="agent-changes-content">
      <div id="agent-scorecard-tabpanel" className="agent-changes-scorecard-body" role="tabpanel" aria-label="Run insights" hidden={!scorecardActive}>
        {scorecardActive && (
          <Suspense fallback={<div className="agent-workspace-empty">Loading run insights…</div>}>
            <AgentScorecardPanel active={scorecardActive} />
          </Suspense>
        )}
      </div>
      <div id="agent-memory-tabpanel" className="agent-changes-memory-body" role="tabpanel" aria-label="Task memory" hidden={!effectiveMemoryActive} style={{ display: effectiveMemoryActive ? 'flex' : 'none', flex: 1, minHeight: 0 }}>
        {effectiveMemoryActive && (taskMemory ? (
          <Suspense fallback={<div className="agent-workspace-empty">Loading task memory…</div>}>
            <AgentTaskMemoryPanel memory={taskMemory} />
          </Suspense>
        ) : (
          <div className="agent-workspace-empty">
            <Sparkles size={22} aria-hidden="true" />
            <strong>No task memory yet</strong>
            <p>Saved context, goals, and progress for this session will appear here.</p>
          </div>
        ))}
      </div>
      <div id="agent-native-browser-tabpanel" className="agent-changes-native-browser-body" role="tabpanel" aria-label="Orvix browser" hidden={!effectiveBrowserActive} style={{ display: effectiveBrowserActive ? 'flex' : 'none', flex: 1, minHeight: 0 }}>
        {browserPanelMounted && (
          <Suspense fallback={<div className="agent-workspace-empty">Loading Orvix browser…</div>}>
            <NativeBrowserPanel
              ref={browserRef}
              taskId={browserTaskId}
              active={browserViewActive && !minimized && hostVisible}
              overlayOpen={fileMenuOpen || overflowOpen || fileActionsOpen || hostOverlayOpen}
              initialUrl={nativeBrowserInitialUrl}
              focusTabId={browserFocusRequest}
              onStateChange={handleBrowserStateChange}
              onFocusApplied={handleBrowserFocusApplied}
              onSendElementToAgent={onSendBrowserElementToAgent}
              onAttachElementToChat={onAttachBrowserElementToChat}
            />
          </Suspense>
        )}
      </div>
      <div id="agent-terminal-tabpanel" className="agent-changes-terminal-body" role="tabpanel" aria-label="Terminal output" hidden={!effectiveTerminalActive} style={{ display: effectiveTerminalActive ? 'flex' : 'none', flex: 1, minHeight: 0 }}>
        {effectiveTerminalActive && activeTerminalCommand && (
          <AgentTerminalArtifact
            command={activeTerminalCommand}
            allCommands={terminalCommands}
            liveStore={liveStore}
            onSelectCommand={selectTerminalTab}
            onStopCommand={onStopTerminalCommand}
          />
        )}
      </div>
      {fileViewActive && <>
      <div className="agent-changes-filebar">
        <nav className="agent-workspace-breadcrumbs" aria-label="Current file path">
          <FolderOpen size={15} aria-hidden="true" />
          {designOptionActive ? <strong title={selectedOptionTitle}>{selectedOptionTitle}</strong> : breadcrumbSegments.length ? breadcrumbSegments.map((segment, index) => <span className="agent-workspace-crumb" key={`${segment}-${index}`}>
            {index > 0 && <ChevronRight size={12} aria-hidden="true" />}<strong aria-current={index === breadcrumbSegments.length - 1 ? "page" : undefined} title={selected ?? undefined}>{segment}</strong>
          </span>) : <strong>{selected ? folderName(selected) : workspaceFiles.length ? "Workspace files" : workspaces.length ? "Open a file to view its source" : designOptions ? "Design options" : "No task workspace"}</strong>}
        </nav>
        <div className="agent-workspace-file-tools">
          <div className="agent-file-view-switch" role="group" aria-label="File view">
            {(!selected || designOptionActive || !["png", "jpg", "jpeg", "webp", "gif", "pdf"].includes(selected.split(/[\\/]/).pop()?.split(".").pop()?.toLowerCase() ?? "")) && <button type="button" className={viewMode === "code" ? "selected" : ""} aria-pressed={viewMode === "code"} onClick={() => setViewMode("code")}><Code2 size={13} />Code</button>}
            {isSelectedChangedFile && <button type="button" className={viewMode === "changes" ? "selected" : ""} aria-pressed={viewMode === "changes"} onClick={() => setViewMode("changes")}>Changes</button>}
            {canPreviewSelected && (
              <button
                type="button"
                className={viewMode === "preview" ? "selected" : ""}
                aria-pressed={viewMode === "preview"}
                onClick={() => {
                  const isHtmlFile = Boolean(selected && /\.(?:html|htm)$/i.test(selected));
                  if (isHtmlFile && onOpenLivePreview && window.orvixDesktop?.startWorkspacePreview) {
                    onScorecardActiveChange?.(false);
                    onMemoryActiveChange?.(false);
                    const fileDir = selected!.includes("/") || selected!.includes("\\")
                      ? selected!.replace(/[\\/][^\\/]+$/, "")
                      : undefined;
                    onOpenLivePreview(fileDir);
                    return;
                  }
                  setViewMode("preview");
                }}
              >
                <Eye size={13} />Preview
              </button>
            )}
          </div>
          <div className="agent-file-actions">
            <button type="button" className="agent-file-tool-button" aria-label="Refresh current file" title="Refresh current file" disabled={!selected || sourceLoading || previewLoading} onClick={() => setSourceRevision(value => value + 1)}><RefreshCw size={14} /></button>
            {selected && <button type="button" className="agent-file-tool-button" aria-label="Open file in app" title="Open in app" onClick={() => void runFileOperation("open")}><ExternalLink size={14} /></button>}
            {selected && <button type="button" className="agent-file-tool-button" aria-label="Show file in folder" title="Show in folder" onClick={() => void runFileOperation("reveal")}><FolderOpen size={14} /></button>}
            <details className="agent-file-actions-overflow" ref={fileActionsRef} onToggle={event => setFileActionsOpen(event.currentTarget.open)}>
              <summary aria-label="More file actions" title="More file actions"><Ellipsis size={17} /></summary>
              <div className="agent-changes-overflow-menu">
                <button type="button" disabled={!selected || sourceLoading} onClick={() => runFileAction(() => setSourceRevision(value => value + 1))}><RefreshCw size={14} /><span>Refresh current file</span></button>
                {selected && <button type="button" onClick={() => runFileAction(() => void runFileOperation("open"))}><ExternalLink size={14} /><span>Open file in app</span></button>}
                {selected && <button type="button" onClick={() => runFileAction(() => void runFileOperation("reveal"))}><FolderOpen size={14} /><span>Show file in folder</span></button>}
                {selectedChange && !selectedChange.directory && !turnId && <button type="button" className="agent-changes-menu-restore" onClick={() => runFileAction(() => void restore(selectedChange.path))}><RotateCcw size={14} /><span>Restore this file</span></button>}
              </div>
            </details>
          </div>
        </div>
      </div>
      {lineCountsLimited && <div className="agent-workspace-limitation" role="status">Some tracked files are too large for an inline changes comparison; their current source can still be opened.</div>}
      <div className={`agent-changes-preview${viewMode === "preview" ? " agent-file-panel-body" : ""}`}>
        {viewMode === "changes" && selectedChange ? diff?.directory ? <p className="agent-changes-note">This folder was {selectedChange.kind} during this {turnId ? "turn" : "task"}.</p>
          : diff?.binary ? <p className="agent-changes-note">Binary file changed. A text comparison is unavailable.</p>
            : diff?.unavailable ? <p className="agent-changes-note">This file is too large for an inline comparison. Its current source remains available in Code view.</p>
              : diff ? <AgentDiff before={diff.before} after={diff.after} filePath={selectedChange?.path ?? selected} /> : <p className="agent-changes-note">Loading file comparison…</p>
          : designOptionActive && selectedOption ? viewMode === "preview" ? <article className="agent-design-options-preview-article">
            <div className="agent-design-options-preview-heading">
              <h3>{selectedOptionTitle}</h3>
              <div className="agent-design-options-heading-actions">
                {selectedOption.selected && <span className="agent-design-options-preview-selected">{designOptions?.choices.streaming || designOptions?.choices.incomplete ? 'Proposed selection' : 'Selected for build'}</span>}
                {onApplyDesignOption && !designOptions?.choices.streaming && (
                  <button
                    type="button"
                    className="agent-design-preview-build-btn"
                    onClick={() => onApplyDesignOption(selectedOption.label, selectedOption.title)}
                  >
                    <Sparkles size={12} aria-hidden="true" />
                    <span>{selectedOption.selected ? `Build Option ${selectedOption.label}` : `Switch & Build Option ${selectedOption.label}`}</span>
                  </button>
                )}
              </div>
            </div>
            {designOptions?.choices.streaming && <p className="agent-design-options-streaming" role="status">Writing design options…</p>}
            <div className="agent-design-options-preview-copy">
              {designOptions?.choices.streaming
                ? <AgentStreamingText text={selectedOption.body || 'Waiting for this option…'} />
                : <AgentReport text={selectedOption.body || 'This option was not completed.'} animateReveal={false} />}
            </div>
            {selectedOption.selected && designOptions?.choices.blueprint && <section className="agent-design-options-preview-blueprint"><h4>Selected layout blueprint</h4><AgentReport text={designOptions.choices.blueprint} animateReveal={false} /></section>}
            {designOptions?.choices.reason && <section className="agent-design-options-preview-reason"><strong>Selection rationale</strong><p>{designOptions.choices.reason}</p></section>}
            {designOptions?.choices.status && <p className="agent-design-options-preview-status">{designOptions.choices.status}</p>}
          </article> : <SourceView file={{ path: `Option-${selectedOption.label}.md`, content: selectedOptionSource, size: selectedOptionSource.length, binary: false, tooLarge: false }} value={selectedOptionSource} />
          : selected && viewMode === "preview" ? previewLoading ? <p className="agent-file-panel-message" role="status">Preparing preview…</p>
            : previewError ? <p className="agent-file-panel-message is-error" role="alert">{previewError}</p>
              : filePreview ? <AgentFilePreviewContent preview={filePreview} />
                : <p className="agent-file-panel-message" role="status">Preview could not be loaded.</p>
          : selected ? sourceLoading ? <p className="agent-changes-note">Opening file…</p>
            : sourceError ? <p className="agent-changes-note is-error" role="alert">{sourceError}</p>
              : source?.binary ? <p className="agent-changes-note">This is a binary file. Text source preview is unavailable.</p>
                : source?.tooLarge ? <p className="agent-changes-note">This file is larger than 2 MB and is not loaded into the source preview.</p>
                  : shownSource !== null && source ? <SourceView file={source} value={shownSource} focusRange={codeFocusTarget && selected === codeFocusTarget.file ? codeFocusTarget : null} />
                    : <p className="agent-changes-note">The file source could not be loaded.</p>
            : <div className="agent-artifact-home" role="status" aria-label="Artifact home">
              <div className="agent-artifact-watermark" aria-hidden="true">ORVIX</div>
              <div className="agent-artifact-actions">
                <button
                  type="button"
                  className="agent-artifact-action"
                  disabled={!workspaces.length}
                  title={workspaces.length ? "Browse workspace files" : "No task workspace"}
                  onClick={() => { if (overflowRef.current) overflowRef.current.open = false; setFileMenuOpen(true); }}
                >
                  <FileText size={15} aria-hidden="true" /><span>Files</span>
                </button>
                <button
                  type="button"
                  className="agent-artifact-action"
                  title="Open browser"
                  onClick={() => { onScorecardActiveChange?.(false); onMemoryActiveChange?.(false); onTerminalActiveChange?.(false); onNativeBrowserActiveChange?.(true); }}
                >
                  <Compass size={15} aria-hidden="true" /><span>Browser</span>
                </button>
                <button
                  type="button"
                  className="agent-artifact-action"
                  title="Open live preview"
                  onClick={() => { if (onOpenLivePreview) onOpenLivePreview(); else { onScorecardActiveChange?.(false); onMemoryActiveChange?.(false); onTerminalActiveChange?.(false); onNativeBrowserActiveChange?.(true); } }}
                >
                  <Globe size={15} aria-hidden="true" /><span>Preview</span>
                </button>
                {terminalCommands.length > 0 && (
                  <button
                    type="button"
                    className="agent-artifact-action"
                    title="Open latest terminal output"
                    onClick={() => { const latest = terminalCommands.at(-1); if (latest) selectTerminalTab(latest.callId); }}
                  >
                    <TerminalSquare size={15} aria-hidden="true" /><span>Terminal</span>
                  </button>
                )}
                <button
                  type="button"
                  className="agent-artifact-action"
                  title="Task memory & context"
                  onClick={() => { if (onOpenMemory) onOpenMemory(); else { onScorecardActiveChange?.(false); onNativeBrowserActiveChange?.(false); onTerminalActiveChange?.(false); onMemoryActiveChange?.(true); } }}
                >
                  <Sparkles size={15} aria-hidden="true" /><span>Memory</span>
                </button>
                {!turnId && taskId && window.orvixDesktop?.listAgentCheckpoints && (
                  <button
                    type="button"
                    className="agent-artifact-action"
                    title="View and roll back turn checkpoints"
                    onClick={() => setCheckpointsOpen(open => !open)}
                  >
                    <Clock size={15} aria-hidden="true" /><span>Checkpoints</span>
                  </button>
                )}
              </div>
            </div>}
        {checkpointsOpen && !turnId && (
          <div className="agent-checkpoints-drawer" role="region" aria-label="Workspace checkpoints">
            <div className="agent-checkpoints-head">
              <div>
                <strong>Checkpoints</strong>
                <small>Restore workspace files to any earlier turn snapshot</small>
              </div>
              <div className="agent-checkpoints-head-actions">
                <button type="button" className="agent-checkpoint-save-btn" disabled={checkpointBusyId !== null || changedFiles.length === 0} onClick={() => void createManualCheckpoint()}>
                  {checkpointBusyId === '__create__' ? 'Saving…' : 'Save snapshot'}
                </button>
                <button type="button" className="agent-checkpoint-close-btn" aria-label="Close checkpoints" onClick={() => { setCheckpointsOpen(false); setConfirmRollbackId(null); setRollbackPreview(null); }}><X size={14} /></button>
              </div>
            </div>
            <div className="agent-checkpoints-list">
              {checkpointsLoading ? (
                <p className="agent-checkpoints-empty">Loading checkpoints…</p>
              ) : checkpoints.length === 0 ? (
                <p className="agent-checkpoints-empty">No checkpoints yet. Snapshots are created automatically before multi-turn file edits, or you can save one manually.</p>
              ) : checkpoints.map(cp => (
                <div className={`agent-checkpoint-row-wrap${confirmRollbackId === cp.id ? ' is-confirming' : ''}`} key={cp.id}>
                  <div className="agent-checkpoint-row">
                    <div className="agent-checkpoint-meta">
                      <strong title={cp.label}>{cp.label}</strong>
                      <span>{formatClockTime(cp.timestamp)} · {cp.fileCount} tracked file{cp.fileCount === 1 ? '' : 's'}</span>
                    </div>
                    {confirmRollbackId === cp.id ? (
                      <div className="agent-checkpoint-confirm">
                        <button type="button" className="is-danger" disabled={checkpointBusyId !== null} onClick={() => void rollbackCheckpoint(cp.id)}>
                          {checkpointBusyId === cp.id ? 'Restoring…' : 'Confirm'}
                        </button>
                        <button type="button" disabled={checkpointBusyId !== null} onClick={() => { setConfirmRollbackId(null); setRollbackPreview(null); }}>Cancel</button>
                      </div>
                    ) : (
                      <button type="button" className="agent-checkpoint-rollback-btn" disabled={checkpointBusyId !== null} onClick={() => void requestRollbackConfirm(cp.id)}>
                        <RotateCcw size={12} aria-hidden="true" /><span>Rollback</span>
                      </button>
                    )}
                  </div>
                  {confirmRollbackId === cp.id && rollbackPreview?.checkpointId === cp.id && (
                    <div className="agent-checkpoint-preview">
                      {rollbackPreview.loading ? (
                        <span className="agent-checkpoint-preview-note">Checking diff from current workspace…</span>
                      ) : rollbackPreview.error ? (
                        <span className="agent-checkpoint-preview-note">{rollbackPreview.error}</span>
                      ) : rollbackPreview.actions.length === 0 ? (
                        <span className="agent-checkpoint-preview-note">Current workspace already matches this snapshot.</span>
                      ) : (
                        <ul className="agent-checkpoint-preview-list">
                          {rollbackPreview.actions.slice(0, 6).map(item => (
                            <li key={`${item.action}:${item.file}`}>
                              <span className={`agent-checkpoint-badge is-${item.action}`}>
                                {item.action === 'deleted' ? 'Delete' : 'Revert'}
                              </span>
                              <code title={item.file}>{item.file.replace(/\\/g, '/').split('/').slice(-2).join('/')}</code>
                            </li>
                          ))}
                          {rollbackPreview.actions.length > 6 && (
                            <li className="is-more">+{rollbackPreview.actions.length - 6} more file{rollbackPreview.actions.length - 6 === 1 ? '' : 's'}</li>
                          )}
                        </ul>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
      </>}
    </div>
    {notice && <p className="agent-changes-alert" role="status">{notice}</p>}
  </section>;
});

export default AgentChanges;
