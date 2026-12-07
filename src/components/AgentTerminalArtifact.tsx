import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type UIEvent as ReactUIEvent,
} from "react";
import {
  ArrowDown,
  Check,
  ChevronDown,
  Copy,
  FolderOpen,
  Square,
  TerminalSquare,
} from "lucide-react";
import { useVisibleInterval } from "../useVisibleInterval";
import type { LiveTurnOverlayStore } from "./AgentThread";
import {
  classifyTerminalLine,
  parseShellOutputInfo,
  tokenizeShellCommand,
  type ShellCommandItem,
} from "./shellCommands";
import "./agent-terminal-artifact.css";

const EMPTY_LIVE_SUBSCRIBE = () => () => {};
const NOOP_LIVE_SNAPSHOT = () => undefined;

function formatElapsed(ms: number): string {
  const safe = Math.max(0, ms);
  if (safe < 1000) return `${safe}ms`;
  const totalSec = safe / 1000;
  if (totalSec < 60) return `${totalSec.toFixed(1)}s`;
  const mins = Math.floor(totalSec / 60);
  const secs = Math.floor(totalSec % 60);
  return `${mins}m ${secs}s`;
}

function compactDirectory(dir?: string): string {
  if (!dir) return "";
  const parts = dir.replace(/\\/g, "/").split("/").filter(Boolean);
  if (parts.length <= 2) return dir;
  return `…/${parts.slice(-2).join("/")}`;
}

export interface AgentTerminalArtifactProps {
  command: ShellCommandItem;
  allCommands: ShellCommandItem[];
  liveStore?: LiveTurnOverlayStore;
  onSelectCommand: (callId: string) => void;
  onStopCommand?: (command: ShellCommandItem) => void;
}

/**
 * Antigravity-style real-time shell command artifact viewer rendered in Orvix's
 * right sidepanel. Subscribes directly to the turn's live overlay store so
 * streaming stdout/stderr chunks re-render only this pane rather than the chat.
 */
const AgentTerminalArtifact = memo(function AgentTerminalArtifact({
  command,
  allCommands,
  liveStore,
  onSelectCommand,
  onStopCommand,
}: AgentTerminalArtifactProps) {
  const key = `${command.taskId}:${command.turnId}`;
  const isRunningBase = command.status === "running";

  const liveSnapshot = useSyncExternalStore(
    useCallback(
      listener => (isRunningBase && liveStore ? liveStore.subscribe(key, listener) : EMPTY_LIVE_SUBSCRIBE()),
      [isRunningBase, liveStore, key],
    ),
    () => (isRunningBase && liveStore ? liveStore.getSnapshot(key) : NOOP_LIVE_SNAPSHOT()),
  );

  const livePatch = isRunningBase ? liveSnapshot?.tools?.[command.callId] : undefined;
  const effectiveStatus: "running" | "completed" =
    livePatch?.status === "completed" ? "completed" : command.status;
  const effectiveFailed = livePatch?.failed ?? command.failed;
  const effectiveStopped = livePatch?.stopped ?? command.stopped;
  const effectiveOutput = livePatch?.output !== undefined ? livePatch.output : command.output;
  const effectiveTruncated = livePatch?.truncated ?? command.truncated;
  const effectiveEvidenceId = livePatch?.evidenceId ?? command.evidenceId;
  const effectiveDurationMs = livePatch?.durationMs ?? command.durationMs;

  const [now, setNow] = useState(() => Date.now());
  useVisibleInterval(() => setNow(Date.now()), effectiveStatus === "running" ? 1000 : null);

  const [copiedOut, setCopiedOut] = useState(false);
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [fullLogOutput, setFullLogOutput] = useState<string | null>(null);
  const [fullLogLoading, setFullLogLoading] = useState(false);
  const [followTail, setFollowTail] = useState(true);

  const switcherRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const scrollRafRef = useRef<number | null>(null);
  const scrollTopRef = useRef(0);
  const [scrollTop, setScrollTop] = useState(0);
  void scrollTop;
  void setScrollTop;
  const [viewportHeight, setViewportHeight] = useState(480);
  void viewportHeight;
  void setViewportHeight;

  // Reset per-command UI state when switching tabs
  useEffect(() => {
    setFullLogOutput(null);
    setFullLogLoading(false);
    autoFullLogRef.current = null;
    setCopiedOut(false);
    setCopiedCmd(false);
    setSwitcherOpen(false);
    setFollowTail(true);
  }, [command.callId]);

  useEffect(() => {
    if (!switcherOpen) return;
    const closeOnOutside = (event: MouseEvent) => {
      if (switcherRef.current && !switcherRef.current.contains(event.target as Node)) {
        setSwitcherOpen(false);
      }
    };
    window.addEventListener("mousedown", closeOnOutside);
    return () => window.removeEventListener("mousedown", closeOnOutside);
  }, [switcherOpen]);

  const displayedRawOutput = fullLogOutput ?? effectiveOutput;
  const parsedOutput = useMemo(
    () => parseShellOutputInfo(displayedRawOutput, effectiveStatus, effectiveFailed, effectiveStopped),
    [displayedRawOutput, effectiveStatus, effectiveFailed, effectiveStopped],
  );
  const evidenceId = effectiveEvidenceId || parsedOutput.evidenceId;

  const cmdTokens = useMemo(() => tokenizeShellCommand(command.command), [command.command]);

  const statusTone: "running" | "passed" | "failed" | "stopped" =
    effectiveStatus === "running"
      ? "running"
      : effectiveStopped
        ? "stopped"
        : effectiveFailed || (parsedOutput.exitCode !== null && parsedOutput.exitCode !== 0)
          ? "failed"
          : "passed";

  const elapsedMs =
    effectiveStatus === "running"
      ? (command.startedAt ? now - command.startedAt : 0)
      : (effectiveDurationMs ?? 0);

  const statusLabel =
    statusTone === "running"
      ? `Running${elapsedMs > 0 ? ` · ${formatElapsed(elapsedMs)}` : ""}`
      : statusTone === "stopped"
        ? `Stopped${elapsedMs > 0 ? ` · ${formatElapsed(elapsedMs)}` : ""}`
        : statusTone === "failed"
          ? `Exit ${parsedOutput.exitCode ?? 1}${elapsedMs > 0 ? ` · ${formatElapsed(elapsedMs)}` : ""}`
          : `Exit ${parsedOutput.exitCode ?? 0}${elapsedMs > 0 ? ` · ${formatElapsed(elapsedMs)}` : ""}`;

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const measure = () => setViewportHeight(el.clientHeight || 480);
    measure();
    if (typeof ResizeObserver !== "function") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => () => {
    if (scrollRafRef.current !== null) cancelAnimationFrame(scrollRafRef.current);
  }, []);

  // Auto-follow bottom cleanly whenever new output streams in and followTail is active
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || !followTail) return;
    el.scrollTop = el.scrollHeight;
    scrollTopRef.current = el.scrollTop;
    setScrollTop(el.scrollTop);
  }, [parsedOutput.lines.length, followTail, command.callId]);

  const handleScroll = useCallback((event: ReactUIEvent<HTMLDivElement>) => {
    const el = event.currentTarget;
    scrollTopRef.current = el.scrollTop;
    const distanceFromBottom = el.scrollHeight - el.clientHeight - el.scrollTop;
    if (distanceFromBottom > 32) {
      setFollowTail(false);
    } else if (distanceFromBottom <= 8) {
      setFollowTail(true);
    }
    if (scrollRafRef.current !== null) return;
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = null;
      setScrollTop(scrollTopRef.current);
    });
  }, []);

  const jumpToBottom = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    setFollowTail(true);
    el.scrollTop = el.scrollHeight;
    scrollTopRef.current = el.scrollTop;
    setScrollTop(el.scrollTop);
  }, []);

  const handleCopyOutput = useCallback(async () => {
    const text = parsedOutput.cleanText || command.command;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedOut(true);
      setTimeout(() => setCopiedOut(false), 1600);
    } catch { /* Clipboard permission optional */ }
  }, [parsedOutput.cleanText, command.command]);

  const handleCopyCommand = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(command.command);
      setCopiedCmd(true);
      setTimeout(() => setCopiedCmd(false), 1600);
    } catch { /* Clipboard permission optional */ }
  }, [command.command]);

  const handleLoadFullLog = useCallback(async () => {
    if (!evidenceId || !window.orvixDesktop?.readAgentEvidence || fullLogLoading) return;
    setFullLogLoading(true);
    try {
      let offset: number | null = 0;
      let combined = "";
      let guard = 0;
      while (offset !== null && guard < 24) {
        guard += 1;
        const page = await window.orvixDesktop.readAgentEvidence(
          command.taskId,
          command.turnId,
          evidenceId,
          offset,
        ) as { output?: string; text?: string; nextOffset?: number | null } | null;
        if (!page) break;
        combined += page.output ?? page.text ?? "";
        offset = typeof page.nextOffset === "number" ? page.nextOffset : null;
      }
      if (combined) setFullLogOutput(combined);
    } catch {
      /* Preserve partial tail if full evidence read fails. */
    } finally {
      setFullLogLoading(false);
    }
  }, [evidenceId, fullLogLoading, command.taskId, command.turnId]);

  // The bar has no "Full log" toggle: the saved evidence is fetched once per
  // command as soon as it exists, so the view always shows the complete log.
  const autoFullLogRef = useRef<string | null>(null);
  useEffect(() => {
    if (!evidenceId || !window.orvixDesktop?.readAgentEvidence) return;
    if (fullLogOutput || effectiveStatus === "running") return;
    if (!(effectiveTruncated || parsedOutput.evidenceId)) return;
    if (autoFullLogRef.current === evidenceId) return;
    autoFullLogRef.current = evidenceId;
    void handleLoadFullLog();
  }, [evidenceId, effectiveTruncated, effectiveStatus, fullLogOutput, parsedOutput.evidenceId, handleLoadFullLog]);

  const totalLines = parsedOutput.lines.length;
  const renderedLines = parsedOutput.lines;

  const currentIndex = Math.max(0, allCommands.findIndex(item => item.callId === command.callId));
  const headingTitle = command.background || parsedOutput.isBackgroundNotice
    ? "Background Task Output"
    : "Terminal Output";

  return (
    <div className="agent-terminal-artifact" aria-label={headingTitle}>
      <div className="agent-terminal-bar">
        <div className="agent-terminal-bar-left">
          <strong className="agent-terminal-heading">{headingTitle}</strong>
          <span className={`agent-terminal-status-pill is-${statusTone}`}>
            <span className="agent-terminal-status-dot" aria-hidden="true" />
            <span>{statusLabel}</span>
          </span>
          {allCommands.length > 1 && (
            <div className="agent-terminal-switcher" ref={switcherRef}>
              <button
                type="button"
                className="agent-terminal-switcher-btn"
                aria-haspopup="listbox"
                aria-expanded={switcherOpen}
                onClick={() => setSwitcherOpen(open => !open)}
                title="Switch between terminal commands in this conversation"
              >
                <span>{currentIndex + 1} / {allCommands.length}</span>
                <ChevronDown size={12} aria-hidden="true" />
              </button>
              {switcherOpen && (
                <div className="agent-terminal-switcher-menu" role="listbox" aria-label="Session terminal commands">
                  {allCommands.map((item, idx) => (
                    <button
                      key={item.callId}
                      type="button"
                      role="option"
                      aria-selected={item.callId === command.callId}
                      className={item.callId === command.callId ? "selected" : ""}
                      onClick={() => {
                        setSwitcherOpen(false);
                        onSelectCommand(item.callId);
                      }}
                    >
                      <span className={`agent-terminal-mini-dot is-${item.status === "running" ? "running" : item.stopped ? "stopped" : item.failed ? "failed" : "passed"}`} />
                      <span className="agent-terminal-switcher-name">
                        <strong>{item.shortTitle}</strong>
                        <small>#{allCommands.length - idx} · {item.status === "running" ? "Running" : item.failed ? "Failed" : item.stopped ? "Stopped" : "Completed"}</small>
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
        <div className="agent-terminal-bar-actions">
          {effectiveStatus === "running" && onStopCommand && (
            <button
              type="button"
              className="agent-terminal-stop-btn"
              onClick={() => onStopCommand(command)}
              title="Stop running command"
            >
              <Square size={10} fill="currentColor" aria-hidden="true" />
              <span>Stop</span>
            </button>
          )}
          <button
            type="button"
            className="agent-terminal-icon-btn"
            aria-label="Copy terminal output"
            title="Copy terminal output"
            onClick={() => void handleCopyOutput()}
          >
            {copiedOut ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
          </button>
        </div>
      </div>

      <div className="agent-terminal-command-card">
        <div className="agent-terminal-command-row">
          <TerminalSquare size={14} className="agent-terminal-command-icon" aria-hidden="true" />
          <code className="agent-terminal-command-text">
            {cmdTokens.map((tok, i) => (
              <span key={i} className={`agent-terminal-tok-${tok.kind}`}>{tok.text}</span>
            ))}
          </code>
          <button
            type="button"
            className="agent-terminal-command-copy"
            aria-label="Copy command"
            title="Copy command"
            onClick={() => void handleCopyCommand()}
          >
            {copiedCmd ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
          </button>
        </div>
        {(command.directory || command.label) && (
          <div className="agent-terminal-command-meta">
            {command.label && <span className="agent-terminal-command-label">{command.label}</span>}
            {command.directory && (
              <span className="agent-terminal-command-cwd" title={command.directory}>
                <FolderOpen size={11} aria-hidden="true" />
                <span>{compactDirectory(command.directory)}</span>
              </span>
            )}
          </div>
        )}
      </div>

      <div className="agent-terminal-console-wrap">
        <div
          ref={scrollRef}
          className="agent-terminal-console is-wrap"
          role="log"
          aria-live={effectiveStatus === "running" ? "polite" : "off"}
          onScroll={handleScroll}
        >
          {totalLines === 0 ? (
            <div className="agent-terminal-empty-lines">
              <div className="agent-terminal-line is-meta">
                <span className="agent-terminal-ln">1</span>
                <span className="agent-terminal-line-code">
                  {effectiveStatus === "running"
                    ? "Running command — waiting for output…"
                    : "Command completed with no console output."}
                  {effectiveStatus === "running" && <span className="agent-terminal-cursor" aria-hidden="true" />}
                </span>
              </div>
            </div>
          ) : (
            <div
              className="agent-terminal-lines"
            >
              {renderedLines.map((line, offset) => {
                const lineNum = offset + 1;
                const tone = classifyTerminalLine(line);
                const isLast = lineNum === totalLines;
                return (
                  <div key={lineNum} className={`agent-terminal-line is-${tone}`}>
                    <span className="agent-terminal-ln" aria-hidden="true">{lineNum}</span>
                    <span className="agent-terminal-line-code">
                      {line || " "}
                      {isLast && effectiveStatus === "running" && (
                        <span className="agent-terminal-cursor" aria-hidden="true" />
                      )}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {!followTail && totalLines > 8 && (
          <button
            type="button"
            className="agent-terminal-follow-btn"
            onClick={jumpToBottom}
            title="Scroll to latest terminal output"
          >
            <ArrowDown size={12} aria-hidden="true" />
            <span>{effectiveStatus === "running" ? "Follow live output" : "Jump to bottom"}</span>
          </button>
        )}
      </div>
    </div>
  );
});

export default AgentTerminalArtifact;
