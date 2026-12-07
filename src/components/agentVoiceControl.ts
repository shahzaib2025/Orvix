export type VoiceAgentMode = "Controlled" | "Full access" | "Plan";

export function normalizeVoiceAgentMode(value: unknown): VoiceAgentMode | undefined {
  const text = String(value || "").trim().toLowerCase().replace(/[-_]+/g, " ");
  if (text === "controlled" || text === "control" || text === "ask") return "Controlled";
  if (text === "plan" || text === "read only" || text === "readonly") return "Plan";
  if (text === "full" || text === "full access" || text === "fullaccess" || text === "unrestricted") return "Full access";
  return undefined;
}

export function setVoiceAgentMode(input: {
  mode: unknown;
  isRunning: boolean;
  apply: (mode: VoiceAgentMode) => void;
}): Record<string, unknown> {
  const mode = normalizeVoiceAgentMode(input.mode);
  if (!mode) return { status: "invalid_request", message: "Choose Controlled or Plan." };
  if (mode === "Full access") {
    return { status: "blocked", message: "Full access is desktop-only. Voice can switch between Controlled and Plan." };
  }
  if (input.isRunning) {
    return { status: "busy", message: "The Agent is running. Let the current run finish or cancel it before changing the access mode." };
  }
  try {
    input.apply(mode);
    return { status: "changed", mode };
  } catch (error) {
    return { status: "failed", message: error instanceof Error ? error.message : "Could not change the Agent mode." };
  }
}

export async function steerVoiceAgentTask(input: {
  taskId: string;
  instruction?: string;
  pendingInstruction?: string;
  isRunning: boolean;
  steer: (taskId: string, instruction: string) => Promise<{ ok: boolean; steerId?: string }>;
}): Promise<Record<string, unknown>> {
  const instruction = String(input.instruction || input.pendingInstruction || "").trim();
  if (!instruction) return { status: "invalid_request", message: "There is no steering instruction and no pending request to confirm." };
  if (instruction.length > 4000) return { status: "invalid_request", message: "The steering instruction is too long." };
  if (!input.isRunning) return { status: "not_running", message: "The agent is not running in this session." };
  try {
    const result = await input.steer(input.taskId, instruction);
    if (!result?.ok) return { status: "failed", message: "The agent did not accept the steering instruction." };
    return { status: "steered", taskId: input.taskId, steerId: result.steerId };
  } catch (error) {
    return { status: "failed", message: error instanceof Error ? error.message : "Could not steer the agent." };
  }
}

export function cancelVoiceAgentTask(input: {
  taskId: string;
  reason?: string;
  isRunning: boolean;
  cancel: (taskId: string) => void;
}): Record<string, unknown> {
  if (!input.isRunning) return { status: "not_running", message: "The agent is not running in this session." };
  try {
    input.cancel(input.taskId);
    return {
      status: "cancelling",
      taskId: input.taskId,
      reason: String(input.reason || "").trim().slice(0, 500),
    };
  } catch (error) {
    return { status: "failed", message: error instanceof Error ? error.message : "Could not cancel the agent." };
  }
}
