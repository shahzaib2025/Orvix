import { AgentVoiceHandoffCard } from "./AgentVoiceHandoffCard";
import type { VoiceHandoffDraft } from "./agentVoiceHandoff";
import type { AgentVoiceMessage } from "./agentVoiceSession";
import "./agent-voice-conversation.css";

type Props = {
  messages: AgentVoiceMessage[];
  handoff?: VoiceHandoffDraft | null;
  handoffSending?: boolean;
  handoffError?: string;
  handoffBlockedReason?: string;
  onConfirmHandoff?: () => void;
  onCancelHandoff?: () => void;
  onReviseHandoff?: (goal: string) => void;
};

export function AgentVoiceConversation({
  messages,
  handoff = null,
  handoffSending = false,
  handoffError = "",
  handoffBlockedReason = "",
  onConfirmHandoff,
  onCancelHandoff,
  onReviseHandoff,
}: Props) {
  const visible = messages.filter(message => message.role !== "system").slice(-3);
  if (!visible.length && !handoff) return null;
  return (
    <aside
      className={`agent-voice-conversation${handoff ? " has-handoff" : ""}`}
      aria-label={handoff ? "Voice handoff and recent conversation" : "Recent voice conversation"}
    >
      {handoff && onConfirmHandoff && onCancelHandoff ? (
        <AgentVoiceHandoffCard
          handoff={handoff}
          sending={handoffSending}
          error={handoffError}
          blockedReason={handoffBlockedReason}
          onConfirm={onConfirmHandoff}
          onCancel={onCancelHandoff}
          onRevise={onReviseHandoff}
        />
      ) : null}
      {visible.map((message, index) => (
        <div key={message.id || `${message.role}-${message.at ?? index}`} className={`agent-voice-turn is-${message.role}`}>
          <strong>{message.role === "user" ? "You" : "Orvix"}</strong>
          <span title={message.text}>{message.text}</span>
        </div>
      ))}
    </aside>
  );
}
