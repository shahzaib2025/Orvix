import type { AgentEvent } from "../desktop";

export function streamKey(taskId: string, requestId: string) {
  return `${taskId}:${requestId}`;
}

/**
 * Tool work and assistant updates are activity, not the final answer. While
 * either is happening, the chat streaming row must not render model preamble.
 */
export function suppressesStream(event: Pick<AgentEvent, "type" | "progressKind">) {
  return event.type === "tool"
    || (event.type === "model_progress" && event.progressKind === "agent_update");
}

/** A new model step or the final reply starts a fresh stream. */
export function restoresStream(event: Pick<AgentEvent, "type" | "phase">) {
  return event.type === "stream" && event.phase === "reset";
}

/**
 * Hides a streamed partial that is already rendered as an assistant update.
 * A longer final answer is never hidden by an earlier shorter update.
 */
export function streamIsDuplicate(streamText: string, activityText?: string | null) {
  const stream = String(streamText ?? "").replace(/\s+/g, " ").trim();
  const activity = String(activityText ?? "").replace(/\s+/g, " ").trim();
  if (!stream || !activity) return false;
  return activity === stream || activity.startsWith(stream);
}

