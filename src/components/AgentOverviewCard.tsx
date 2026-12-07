import React, { memo, useState, useRef, useEffect } from "react";
import { 
  EllipsisVertical,
  FolderPlus,
  Globe,
  KeyRound,
  Layers,
  TerminalSquare,
  XCircle,
  LoaderCircle,
  Square,
  Sparkles,
  Mic,
  MicOff
} from "lucide-react";
import "./agent-overview-card.css";

export type AgentVoiceState = "idle" | "connecting" | "listening" | "speaking" | "working" | "error";

export type BackgroundCommandItem = {
  id: string;
  name: string;
  detail: string;
  status: "running" | "completed";
  failed?: boolean;
  output?: string;
  turnId?: string;
  url?: string;
  directory?: string;
  isServer?: boolean;
};

interface AgentOverviewCardProps {
  workspaces: string[];
  backgroundCommandCount: number;
  commands?: BackgroundCommandItem[];
  contextPercent?: string;
  contextTooltip?: string;
  onOpenArtifact: () => void;
  onOpenMemory?: () => void;
  memoryStatus?: string;
  onChooseWorkspace: () => void;
  onOpenKeys: () => void;
  onSelectCommand?: (cmd: BackgroundCommandItem) => void;
  onCancelCommand?: (cmd: BackgroundCommandItem) => void;
  onStartVoice?: () => void;
  voiceState?: AgentVoiceState;
  voiceMuted?: boolean;
  onToggleVoiceMute?: () => void;
}

export function formatCommandTitle(cmd: { name: string; detail?: string; failed?: boolean; url?: string; isServer?: boolean }) {
  if (cmd.isServer || cmd.name === "preview_server" || cmd.name === "start_preview_server" || cmd.name === "orvix_visual_preview_server" || cmd.name === "orvix_visual_start_preview_server") {
    if (cmd.url) return `Preview server (${cmd.url})`;
    if (cmd.detail) return `Preview server: ${cmd.detail}`;
    return "Preview server";
  }
  const detail = (cmd.detail || "").trim();
  if (!detail) {
    if (cmd.name === "git_status") return "Check Git status";
    if (cmd.name === "verify" || cmd.name === "verify_work") return "Verify work";
    return `Run ${cmd.name}`;
  }
  // If detail already starts with run, check, verify, or npm/node/git
  if (/^(run|check|verify|test|build|node|npm|npx|git|python|bash)\b/i.test(detail)) {
    return detail.charAt(0).toUpperCase() + detail.slice(1);
  }
  return `Run ${detail}`;
}

export const AgentOverviewCard: React.FC<AgentOverviewCardProps> = memo(({
  workspaces,
  backgroundCommandCount,
  commands = [],
  contextPercent,
  contextTooltip,
  onOpenArtifact,
  onOpenMemory,
  memoryStatus,
  onChooseWorkspace,
  onOpenKeys,
  onSelectCommand,
  onCancelCommand,
  onStartVoice,
  voiceState = "idle",
  voiceMuted = false,
  onToggleVoiceMute,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const hasRunningCommand = commands.some(cmd => cmd.status === "running");
  const [commandsExpanded, setCommandsExpanded] = useState(() => hasRunningCommand);
  const userToggledCommands = useRef(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (hasRunningCommand && !userToggledCommands.current) {
      setCommandsExpanded(true);
    }
  }, [hasRunningCommand]);

  useEffect(() => {
    if (!menuOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    window.addEventListener("mousedown", handleClickOutside);
    return () => window.removeEventListener("mousedown", handleClickOutside);
  }, [menuOpen]);

  const workspaceDisplay = workspaces.length > 0 
    ? workspaces[0].split(/[/\\]/).filter(Boolean).pop() || workspaces[0]
    : "No workspace";
  return (
    <aside className={`agent-overview-card${commandsExpanded ? " is-commands-expanded" : ""}`} aria-label="Agent Overview">
      <div className="agent-overview-header">
        <span className="agent-overview-title">Overview</span>
        {contextPercent && (
          <span
            className="agent-context-count"
            title={contextTooltip}
            aria-label={contextPercent === '—' ? 'Context usage not measured yet' : `${contextPercent} context used`}
          >
            {contextPercent}
          </span>
        )}
        <div className="agent-overview-menu-container" ref={menuRef}>
          <button
            type="button"
            className="agent-overview-icon-btn"
            aria-label="Overview options"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen(!menuOpen)}
          >
            <EllipsisVertical size={14} />
          </button>
          {menuOpen && (
            <div className="agent-overview-dropdown" role="menu">
              <button 
                type="button" 
                role="menuitem"
                onClick={() => { setMenuOpen(false); onChooseWorkspace(); }}
              >
                <FolderPlus size={13} />
                <span>Choose workspace</span>
              </button>
              <button 
                type="button" 
                role="menuitem"
                onClick={() => { setMenuOpen(false); onOpenKeys(); }}
              >
                <KeyRound size={13} />
                <span>Provider keys</span>
              </button>
            </div>
          )}
        </div>
      </div>

      <div className={`agent-overview-voice-btn is-${voiceState}${voiceMuted ? " is-muted" : ""}`}>
        <button
          type="button"
          className="agent-overview-voice-icon agent-overview-voice-mic"
          onClick={onToggleVoiceMute}
          disabled={!onToggleVoiceMute || voiceState === "idle" || voiceState === "connecting" || voiceState === "error"}
          aria-label={voiceMuted ? "Unmute microphone" : "Mute microphone"}
          aria-pressed={voiceMuted}
          title={voiceMuted ? "Microphone muted — click to listen again" : "Microphone on — click to mute"}
        >
          {voiceMuted ? <MicOff size={14} /> : <Mic size={14} />}
        </button>
        <button
          type="button"
          className="agent-overview-voice-main"
          onClick={onStartVoice}
          aria-label={
            voiceState === "connecting" ? "Voice session connecting. Click to cancel."
              : voiceState === "listening" ? "Voice active, listening. Click to end."
                : voiceState === "speaking" ? "Voice active, speaking. Click to end."
                  : voiceState === "working" ? "Voice active, agent working. Click to end."
                    : voiceState === "error" ? "Voice unavailable. Click to retry."
                      : "Start a voice session"
          }
          title={
            voiceState === "connecting" ? "Connecting voice — click to cancel"
              : voiceState === "listening" ? "Voice active — listening. Click to end."
                : voiceState === "speaking" ? "Voice active — speaking. Click to end."
                  : voiceState === "working" ? "Voice active — agent working. Click to end."
                    : voiceState === "error" ? "Voice unavailable — click to retry"
                      : "Start a voice session"
          }
        >
          <span className="agent-overview-voice-label">Voice</span>
          {voiceState === "connecting" ? (
            <span className="agent-overview-voice-loader" aria-hidden="true" />
          ) : (
            <span className="agent-overview-voice-bars" aria-hidden="true">
              <i /><i /><i />
            </span>
          )}
        </button>
      </div>

      <nav className="agent-overview-list" aria-label="Quick links">
        <button
          type="button"
          className="agent-overview-item"
          onClick={onOpenArtifact}
        >
          <div className="agent-overview-item-icon">
            <Layers size={14} />
          </div>
          <span className="agent-overview-item-label">Artifact</span>
        </button>

        {onOpenMemory && (
          <button
            type="button"
            className="agent-overview-item"
            onClick={onOpenMemory}
            title="Task memory & context"
          >
            <div className="agent-overview-item-icon">
              <Sparkles size={14} />
            </div>
            <span className="agent-overview-item-label">Memory</span>
            {memoryStatus && (
              <span className="agent-overview-memory-badge">{memoryStatus}</span>
            )}
          </button>
        )}
      </nav>

      <div 
        className={`agent-overview-footer${commandsExpanded ? " is-active" : ""}`} 
        onClick={() => {
          userToggledCommands.current = true;
          setCommandsExpanded(!commandsExpanded);
        }} 
        role="button" 
        tabIndex={0} 
        title={commandsExpanded ? "Collapse background commands list" : "Expand background commands list"}
        aria-expanded={commandsExpanded}
      >
        <span className="agent-overview-commands-label">Background Commands</span>
        <span className="agent-overview-commands-badge">{backgroundCommandCount}</span>
      </div>

      {commandsExpanded && (
        <div className="agent-overview-commands-container" role="region" aria-label="Background commands list">
          {commands.length === 0 ? (
            <div className="agent-overview-commands-empty">No commands or servers running</div>
          ) : (
            <div className="agent-overview-commands-scroll">
              {commands.map((cmd, idx) => {
                const title = formatCommandTitle(cmd);
                const isRunning = cmd.status === "running";
                const isServer = Boolean(cmd.isServer);
                return (
                  <div
                    key={`${cmd.id}-${idx}`}
                    className={`agent-overview-cmd-item${cmd.failed ? " is-failed" : ""}${isRunning ? " is-running" : ""}${isServer ? " is-server" : ""}`}
                    onClick={() => onSelectCommand?.(cmd)}
                    title={`${title}${isServer ? " (Active server)" : isRunning ? " (Running)" : ""}`}
                    role="button"
                    tabIndex={0}
                    onKeyDown={e => { if (e.key === "Enter" || e.key === " ") onSelectCommand?.(cmd); }}
                  >
                    <span className="agent-overview-cmd-icon">
                      {isServer ? (
                        <Globe size={13} className="is-running-server" />
                      ) : isRunning ? (
                        <LoaderCircle size={13} className="is-spinning" />
                      ) : cmd.failed ? (
                        <XCircle size={13} />
                      ) : (
                        <TerminalSquare size={13} />
                      )}
                    </span>
                    <span className="agent-overview-cmd-text">{title}</span>
                    {isRunning && onCancelCommand && (
                      <button
                        type="button"
                        className="agent-overview-cmd-cancel-btn"
                        aria-label={`Cancel ${title}`}
                        title={isServer ? `Stop ${title}` : `Cancel ${title}`}
                        onClick={e => {
                          e.stopPropagation();
                          onCancelCommand(cmd);
                        }}
                        onKeyDown={e => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.stopPropagation();
                            onCancelCommand(cmd);
                          }
                        }}
                      >
                        <Square size={9} fill="currentColor" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {workspaces.length > 0 && !commandsExpanded && (
        <div className="agent-overview-workspace-info" title={workspaces.join("\n")} onClick={onChooseWorkspace}>
          <span className="agent-overview-workspace-name">{workspaceDisplay}</span>
        </div>
      )}
    </aside>
  );
});
