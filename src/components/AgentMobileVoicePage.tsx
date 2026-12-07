import { useEffect, useRef } from "react";
import { LoaderCircle, Mic, Square, Waves } from "lucide-react";
import { AgentVoiceHandoffCard } from "./AgentVoiceHandoffCard";
import type { VoiceHandoffDraft } from "./agentVoiceHandoff";
import type { AgentVoiceMessage, AgentVoiceStatus } from "./agentVoiceSession";
import "./agent-mobile-voice-page.css";

type VoicePageContext = {
  usedTokens: number | null;
  limitTokens: number;
  percent: number | null;
  percentLabel: string;
  reported: boolean;
  hasSession: boolean;
  tooltip: string;
};

type Props = {
  open: boolean;
  status: AgentVoiceStatus;
  live: boolean;
  detail?: string;
  messages: AgentVoiceMessage[];
  context: VoicePageContext;
  handoff?: VoiceHandoffDraft | null;
  handoffSending?: boolean;
  handoffError?: string;
  handoffBlockedReason?: string;
  onConfirmHandoff?: () => void;
  onCancelHandoff?: () => void;
  onReviseHandoff?: (goal: string) => void;
  onToggleVoice: () => void;
  onClose: () => void;
};

function statusLabel(status: AgentVoiceStatus, live: boolean): string {
  if (!live) {
    if (status === "error") return "Voice unavailable";
    if (status === "ended") return "Voice ended";
    return "Tap to start";
  }
  if (status === "connecting") return "Connecting";
  if (status === "speaking") return "Orvix speaking";
  if (status === "working") return "Agent working";
  return "Listening";
}

function voiceIcon(status: AgentVoiceStatus, live: boolean) {
  if (live && status === "connecting") return <LoaderCircle className="amv-spin" size={28} />;
  if (live) return <Square size={24} fill="currentColor" />;
  if (status === "error") return <Mic size={30} />;
  return <Mic size={30} />;
}

export default function AgentMobileVoicePage({
  open,
  status,
  live,
  detail,
  messages,
  context,
  handoff = null,
  handoffSending = false,
  handoffError = "",
  handoffBlockedReason = "",
  onConfirmHandoff,
  onCancelHandoff,
  onReviseHandoff,
  onToggleVoice,
  onClose,
}: Props) {
  const pageRef = useRef<HTMLElement>(null);
  const transcriptRef = useRef<HTMLDivElement>(null);
  const swipeRef = useRef<{ x: number; y: number; at: number } | null>(null);

  useEffect(() => {
    const page = pageRef.current;
    if (page) page.inert = !open;
    document.body.classList.toggle("orvix-voice-page-open", open);
    return () => {
      if (page) page.inert = true;
      document.body.classList.remove("orvix-voice-page-open");
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => pageRef.current?.focus({ preventScroll: true }));
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    const transcript = transcriptRef.current;
    if (!transcript) return;
    transcript.scrollTop = transcript.scrollHeight;
  }, [open, messages.length]);

  const beginSwipe = (x: number, y: number) => {
    if (!open) return;
    swipeRef.current = { x, y, at: Date.now() };
  };

  const endSwipe = (x: number, y: number) => {
    const start = swipeRef.current;
    swipeRef.current = null;
    if (!open || !start) return;
    const dx = x - start.x;
    const dy = y - start.y;
    if (Date.now() - start.at <= 900 && dx > 62 && dx > Math.abs(dy) * 1.25) onClose();
  };

  const visibleMessages = messages.filter(message => message.role !== "system" && message.text.trim());
  const statusText = statusLabel(status, live);
  const detailText = detail?.trim() || "";
  const showDetail = Boolean(detailText && detailText.toLowerCase() !== statusText.toLowerCase());
  const percent = context.percent === null ? 0 : Math.max(0, Math.min(100, context.percent));
  const usedLabel = context.hasSession
    ? context.usedTokens === null ? "Not measured" : `${context.usedTokens.toLocaleString()} tokens`
    : "No active session";
  const limitLabel = context.hasSession && context.limitTokens > 0
    ? `of ${context.limitTokens.toLocaleString()}`
    : "";

  return (
    <section
      ref={pageRef}
      className={`agent-mobile-voice-page${open ? " is-open" : ""}`}
      role="dialog"
      aria-modal="true"
      aria-label="Voice mode"
      aria-hidden={!open}
      tabIndex={-1}
      onTouchStart={event => {
        if (event.touches.length !== 1) return;
        beginSwipe(event.touches[0].clientX, event.touches[0].clientY);
      }}
      onTouchEnd={event => {
        const touch = event.changedTouches[0];
        if (touch) endSwipe(touch.clientX, touch.clientY);
      }}
      onTouchCancel={() => { swipeRef.current = null; }}
      onMouseDown={event => {
        if (event.button === 0) beginSwipe(event.clientX, event.clientY);
      }}
      onMouseUp={event => {
        if (event.button === 0) endSwipe(event.clientX, event.clientY);
      }}
    >
      <div className="amv-voice">
        <span className="amv-eyebrow">Voice</span>
        <button
          type="button"
          className={`amv-orb is-${live ? status : "idle"}${live ? " is-live" : ""}${status === "error" ? " is-error" : ""}`}
          aria-label={live ? "Stop voice" : "Start voice"}
          aria-pressed={live}
          title={live ? "Stop voice" : "Start voice"}
          onClick={onToggleVoice}
        >
          <span className="amv-orb-ring" aria-hidden="true" />
          <span className="amv-orb-core" aria-hidden="true">
            {voiceIcon(status, live)}
          </span>
          <span className="amv-orb-bars" aria-hidden="true">
            <i /><i /><i /><i /><i />
          </span>
        </button>
        <div className="amv-voice-copy" role="status" aria-live="polite">
          <strong>{statusText}</strong>
          {showDetail ? <span className={status === "error" ? "is-error" : ""}>{detailText}</span> : null}
        </div>
      </div>

      {handoff && onConfirmHandoff && onCancelHandoff ? (
        <div className="amv-handoff">
          <AgentVoiceHandoffCard
            handoff={handoff}
            sending={handoffSending}
            error={handoffError}
            blockedReason={handoffBlockedReason}
            onConfirm={onConfirmHandoff}
            onCancel={onCancelHandoff}
            onRevise={onReviseHandoff}
          />
        </div>
      ) : null}

      <div className="amv-transcript">
        <div className="amv-section-head">
          <span>Voice transcript</span>
          {live ? <span className="amv-live-dot"><i /> Live</span> : null}
        </div>
        <div className="amv-messages" ref={transcriptRef}>
          {visibleMessages.length === 0 ? (
            <div className="amv-empty">
              <Waves size={19} aria-hidden="true" />
              <span>Start voice and speak. Your conversation will appear here.</span>
            </div>
          ) : visibleMessages.map(message => (
            <div
              key={message.id}
              className={`amv-turn is-${message.role}${message.phase ? ` is-${message.phase}` : ""}`}
            >
              <strong>{message.role === "user" ? "You" : "Orvix"}</strong>
              <p>{message.text}</p>
            </div>
          ))}
        </div>
      </div>

      <div className="amv-context" title={context.tooltip}>
        <div className="amv-context-head">
          <span>Context limit</span>
          <strong>{context.hasSession ? context.percentLabel : "—"}</strong>
        </div>
        <div className="amv-context-row">
          <span>{usedLabel}</span>
          <span>{limitLabel}</span>
        </div>
        <div className="amv-context-track" aria-hidden="true">
          <i style={{ width: `${percent}%` }} />
        </div>
      </div>
    </section>
  );
}
