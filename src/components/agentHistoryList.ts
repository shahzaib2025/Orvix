import type { AgentTask } from "./agentTypes";

/**
 * A session row only needs a handful of fields from AgentTask. Keeping the
 * projection small means the history list can stay memoized while tool and
 * activity events replace task objects in the workspace state.
 */
export interface AgentHistoryListItem {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  modelId?: string;
  modelName: string;
  status: string;
  unreadCompletion: boolean;
  voice?: boolean;
}

export const AGENT_HISTORY_WINDOW_SIZE = 50;

type AgentHistoryStatusInputs = {
  approvalTaskIds: ReadonlySet<string>;
  questions: Readonly<Record<string, string>>;
  runningRequests: Readonly<Record<string, string>>;
};

export function agentHistoryStatus(task: AgentTask, inputs: AgentHistoryStatusInputs): string {
  const last = task.turns.at(-1);
  if (!last && task.voice) {
    if (task.voice.status === "ended") return "Voice ended";
    if (["connecting", "listening", "speaking", "working"].includes(task.voice.status)) return "Voice active";
    if (task.voice.status === "error") return "Voice unavailable";
    return "Voice ready";
  }
  if (inputs.approvalTaskIds.has(task.id)) return "Needs approval";
  if (inputs.questions[task.id]) return "Waiting";
  if (inputs.runningRequests[task.id] || last?.status === "pending") {
    const phase = last?.runState?.phase ?? "";
    if (/waiting for workspace/i.test(phase)) return "Waiting for workspace";
    return /waiting/i.test(phase) ? "Waiting" : "Working";
  }
  if (last?.status === "error") return "Failed";
  if (last?.status === "done") return "Completed";
  return "Ready";
}

type BuildAgentHistoryItemsInput = AgentHistoryStatusInputs & {
  tasks: AgentTask[];
  previous?: AgentHistoryListItem[];
  modelNameFor: (modelId: string | undefined) => string;
};

/**
 * Projects tasks into the exact data the history rows display. Unchanged rows
 * and the array itself keep their previous identity, so a memoized list (and
 * memoized rows) can bail out when a tool event mutates activity only.
 */
export function buildAgentHistoryItems({
  tasks,
  approvalTaskIds,
  questions,
  runningRequests,
  previous = [],
  modelNameFor,
}: BuildAgentHistoryItemsInput): AgentHistoryListItem[] {
  const previousById = new Map(previous.map(item => [item.id, item]));
  const sorted = [...tasks].sort((first, second) => second.updatedAt - first.updatedAt);
  const next = sorted.map(task => {
    const last = task.turns.at(-1);
    const createdAt = task.createdAt ?? task.turns[0]?.createdAt ?? task.updatedAt;
    const modelId = last?.modelId ?? task.modelId;
    const status = agentHistoryStatus(task, { approvalTaskIds, questions, runningRequests });
    const unreadCompletion = Boolean(task.unreadCompletion);
    const voice = Boolean(task.voice);
    const prior = previousById.get(task.id);
    if (
      prior
      && prior.title === task.title
      && prior.createdAt === createdAt
      && prior.updatedAt === task.updatedAt
      && prior.modelId === modelId
      && prior.status === status
      && prior.unreadCompletion === unreadCompletion
      && prior.voice === voice
    ) {
      return prior;
    }
    return {
      id: task.id,
      title: task.title,
      createdAt,
      updatedAt: task.updatedAt,
      modelId,
      modelName: modelNameFor(modelId),
      status,
      unreadCompletion,
      voice,
    };
  });

  if (next.length === previous.length) {
    let unchanged = true;
    for (let index = 0; index < next.length; index++) {
      if (next[index] !== previous[index]) {
        unchanged = false;
        break;
      }
    }
    if (unchanged) return previous;
  }
  return next;
}

/**
 * Mounts the newest sessions first and grows by one window when asked. If the
 * open session sits outside the first window (notification or restored task),
 * the window extends to it so the active row is never hidden.
 */
export function windowAgentHistoryItems(
  items: AgentHistoryListItem[],
  activeTaskId: string | null,
  limit: number,
): { items: AgentHistoryListItem[]; remaining: number } {
  const safeLimit = Number.isFinite(limit) ? Math.max(1, Math.floor(limit)) : AGENT_HISTORY_WINDOW_SIZE;
  if (items.length <= safeLimit) return { items, remaining: 0 };
  const activeIndex = activeTaskId ? items.findIndex(item => item.id === activeTaskId) : -1;
  const count = Math.min(items.length, Math.max(safeLimit, activeIndex + 1));
  return { items: items.slice(0, count), remaining: items.length - count };
}
