import { RotateCcw } from "lucide-react";
import AgentCopyButton from "./AgentCopyButton";
import { formatClockTime, formatDateTime } from "../dateFormat";

export function ReplyActions({ text, timestamp }: { text: string; timestamp: number }) {
  const time = formatClockTime(timestamp);
  const fullTime = formatDateTime(timestamp);
  return <div className="agent-reply-actions">
    <time className="agent-reply-time" dateTime={new Date(timestamp).toISOString()} title={fullTime}>{time}</time>
    <AgentCopyButton text={text} label="Copy response" />
  </div>;
}

export function UserMessageCopy({
  text,
  createdAt,
  onRewind,
  rewindDisabled = false,
  rewindLabel = "Undo to before this prompt",
}: {
  text: string;
  createdAt: number;
  onRewind?: () => void;
  rewindDisabled?: boolean;
  rewindLabel?: string;
}) {
  const time = formatClockTime(createdAt);
  const fullTime = formatDateTime(createdAt);
  return <div className="agent-user-copy-wrap">
    <time className="agent-user-time" dateTime={new Date(createdAt).toISOString()} title={fullTime}>{time}</time>
    {onRewind && (
      <button
        type="button"
        className="agent-user-copy agent-user-rewind"
        disabled={rewindDisabled}
        aria-label={rewindLabel}
        title={rewindLabel}
        onClick={onRewind}
      >
        <RotateCcw size={12} aria-hidden="true" />
        <span>Undo</span>
      </button>
    )}
    {text && <AgentCopyButton text={text} label="Copy" accessibleLabel="Copy message" buttonClassName="agent-user-copy" />}
  </div>;
}
