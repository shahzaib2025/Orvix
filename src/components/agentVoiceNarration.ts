import type { AgentEvent } from "../desktop";
import { buildVoiceTaskSummary } from "./agentVoiceReport";

export type AgentVoiceNarrationCue = {
  kind: "progress" | "summary";
  text: string;
  key?: string;
};

export type VoiceTaskLike = {
  id?: string;
  turns?: {
    id?: string;
    status?: string;
    reply?: string;
    error?: string;
    prompt?: string;
    verification?: { status?: string } | null;
    turnReport?: { changes?: unknown[] } | null;
    runState?: { status?: string } | null;
  }[];
};

/**
 * Turns an Agent event into a small spoken cue. This is intentionally
 * deterministic: the voice model paraphrases the cue, while the cue decides
 * what is worth saying, what is throttled, and what must be reported.
 */
export function voiceNarrationCue(
  event: AgentEvent,
  task: VoiceTaskLike | undefined,
): { cue: AgentVoiceNarrationCue } | null {
  if (event.type === "approval" && event.phase === "started") {
    return { cue: { kind: "progress", text: "The agent is waiting for your approval in the task panel. Do not approve it by voice." } };
  }
  if (event.type === "clarification" && event.phase === "started") {
    return { cue: { kind: "progress", text: "The agent has a question for you in the task panel." } };
  }
  if (
    event.type === "model_progress"
    && event.phase === "complete"
    && event.progressKind === "agent_update"
    && event.progressId === "request-acknowledgement"
  ) {
    const text = String(event.text || "").trim();
    if (!text) return null;
    return {
      cue: {
        kind: "progress",
        text,
        key: `${event.taskId}:${event.requestId}:acknowledgement`,
      },
    };
  }
  if (event.type === "run_state" && event.run?.status === "running" && ["starting", "planning"].includes(event.run.phase)) {
    return {
      cue: {
        kind: "progress",
        text: "The agent has started and is planning the work.",
        key: `${event.taskId}:${event.requestId}:started`,
      },
    };
  }
  if (event.type === "activity" && event.message) {
    if (/execution plan updated|plan updated/i.test(event.message)) {
      return {
        cue: {
          kind: "progress",
          text: "The agent has updated its plan and is starting.",
          key: `${event.taskId}:${event.requestId}:plan`,
        },
      };
    }
    if (/workspace selection|opening the workspace/i.test(event.message)) {
      return {
        cue: {
          kind: "progress",
          text: "The agent is opening the workspace.",
          key: `${event.taskId}:${event.requestId}:workspace`,
        },
      };
    }
  }
  if (event.type === "run_state" && event.run && ["completed", "failed", "cancelled", "interrupted"].includes(event.run.status)) {
    const turn = task?.turns?.at(-1);
    const report = event.result?.text || turn?.reply || "";
    const verification = event.result?.verification?.status || turn?.verification?.status || "not reported";
    const changes = event.result?.changes?.length ?? event.result?.turnReport?.changes?.length ?? event.files?.length ?? 0;
    return {
      cue: {
        kind: "summary",
        text: buildVoiceTaskSummary({ status: event.run.status, verification, changes, report }),
        key: `${event.taskId}:${event.requestId}:${event.run.status}`,
      },
    };
  }
  return null;
}

/**
 * A reconnect can miss the final run_state event. Rebuild the same unspoken
 * summary from the persisted turn, with the same key used by the live event,
 * so the user hears the result exactly once.
 */
export function voiceTaskCatchUp(task: VoiceTaskLike | undefined): { cue: AgentVoiceNarrationCue } | null {
  const turn = task?.turns?.at(-1);
  if (!turn || turn.status === "pending") return null;
  const status = turn.runState?.status
    || (turn.status === "done" ? "completed" : turn.status === "error" ? "failed" : "completed");
  if (!["completed", "failed", "cancelled", "interrupted"].includes(status)) return null;
  const verification = turn.verification?.status || "not reported";
  const changes = turn.turnReport?.changes?.length ?? 0;
  const report = turn.reply || turn.error || "";
  const requestId = turn.id || "latest";
  return {
    cue: {
      kind: "summary",
      text: buildVoiceTaskSummary({ status, verification, changes, report }),
      key: `${task?.id || "voice-task"}:${requestId}:${status}`,
    },
  };
}

/**
 * Consume a catch-up only once across a voice session and its reconnects. The
 * same key is used by the live run_state narration path, so a summary already
 * spoken before a disconnect is not repeated after reconnecting.
 */
export function takeVoiceCatchUp(
  task: VoiceTaskLike | undefined,
  seen: Set<string>,
): { cue: AgentVoiceNarrationCue } | null {
  const result = voiceTaskCatchUp(task);
  if (!result?.cue.key) return null;
  if (seen.has(result.cue.key)) return null;
  seen.add(result.cue.key);
  return result;
}
