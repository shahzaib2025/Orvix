export type AgentVoiceStatus =
  | "idle"
  | "connecting"
  | "listening"
  | "speaking"
  | "working"
  | "ended"
  | "error";

export type AgentVoiceMessage = {
  id: string;
  role: "user" | "assistant" | "system";
  text: string;
  phase?: "ack" | "progress" | "summary" | "error";
  at: number;
  delivery?: "complete" | "interrupted";
};

export type AgentVoiceStopReason =
  | "ui-stop"
  | "provider"
  | "reconnect-exhausted"
  | "app"
  | "restarted";

export type AgentVoiceSession = {
  status: AgentVoiceStatus;
  createdAt: number;
  updatedAt: number;
  endedAt?: number;
  messages: AgentVoiceMessage[];
  summary?: string;
  statusDetail?: string;
  stopReason?: AgentVoiceStopReason;
  lastError?: string;
};

export type AgentVoiceTask = {
  id: string;
  title: string;
  projectId: null;
  accessMode: "Plan" | "Full access" | "Controlled";
  accessModeVersion: 2;
  modelId?: string;
  thinkingVariant?: string | null;
  designProfile?: "none" | "normal" | "medium" | "max" | "app";
  designReviewMode?: "balanced" | "fast" | "quality" | "off";
  turns: [];
  createdAt: number;
  updatedAt: number;
  voice: AgentVoiceSession;
};

export function createVoiceAgentTask(input: {
  id: string;
  now?: number;
  accessMode: AgentVoiceTask["accessMode"];
  modelId?: string;
  thinkingVariant?: string | null;
  designProfile?: AgentVoiceTask["designProfile"];
  designReviewMode?: AgentVoiceTask["designReviewMode"];
}): AgentVoiceTask {
  const now = input.now ?? Date.now();
  return {
    id: input.id,
    title: "New voice session",
    projectId: null,
    accessMode: input.accessMode,
    accessModeVersion: 2,
    modelId: input.modelId,
    thinkingVariant: input.thinkingVariant,
    designProfile: input.designProfile,
    designReviewMode: input.designReviewMode,
    turns: [],
    createdAt: now,
    updatedAt: now,
    voice: createAgentVoiceSession(now),
  };
}

export function createAgentVoiceSession(now = Date.now()): AgentVoiceSession {
  return {
    status: "idle",
    createdAt: now,
    updatedAt: now,
    messages: [],
  };
}

export function endAgentVoiceSession(
  session: AgentVoiceSession,
  now = Date.now(),
  reason: AgentVoiceStopReason = "ui-stop",
): AgentVoiceSession {
  return {
    ...session,
    status: "ended",
    endedAt: now,
    updatedAt: now,
    stopReason: reason,
    statusDetail: reason === "ui-stop"
      ? "Voice stopped. The Agent task is unaffected."
      : session.statusDetail || "Voice ended.",
  };
}

export function classifyVoiceError(message: string): {
  stopReason: AgentVoiceStopReason;
  statusDetail: string;
  friendly: string;
  terminal: boolean;
} {
  const raw = String(message || "").trim();
  const technical = raw.toLowerCase();
  if (/reconnect exhausted|reconnection failed|refresh failed/.test(technical)) {
    const idle = /1008|client inactivity|idle session/.test(technical);
    const unavailable = /1011|service is currently unavailable|service unavailable/.test(technical);
    return {
      stopReason: "reconnect-exhausted",
      statusDetail: idle
        ? "Voice closed the idle session and couldn't reconnect. The Agent task is unaffected."
        : unavailable
          ? "Voice service unavailable. The Agent task is unaffected."
          : "Voice couldn't reconnect. The Agent task is unaffected.",
      friendly: "Voice couldn't reconnect. The Agent task is unaffected. Click Voice to retry.",
      terminal: true,
    };
  }
  if (/1008|client inactivity|idle session/.test(technical)) {
    return {
      stopReason: "provider",
      statusDetail: "Voice closed the idle session. The Agent task is unaffected.",
      friendly: "Voice closed the idle session. The Agent task is unaffected. Click Voice to reconnect.",
      terminal: true,
    };
  }
  if (/1011|service is currently unavailable|service unavailable/.test(technical)) {
    return {
      stopReason: "provider",
      statusDetail: "Voice service unavailable. The Agent task is unaffected.",
      friendly: "Voice service unavailable. The Agent task is unaffected. Click Voice to retry.",
      terminal: true,
    };
  }
  if (/start failed/.test(technical)) {
    return {
      stopReason: "provider",
      statusDetail: "Voice couldn't start. The Agent task is unaffected.",
      friendly: "Voice couldn't start. The Agent task is unaffected. Click Voice to retry.",
      terminal: true,
    };
  }
  if (/connection error|connection issue/.test(technical)) {
    return {
      stopReason: "provider",
      statusDetail: "Voice connection issue. Reconnecting…",
      friendly: "Voice connection issue. Reconnecting…",
      terminal: false,
    };
  }
  return {
    stopReason: "provider",
    statusDetail: "Voice unavailable. The Agent task is unaffected.",
    friendly: "Voice unavailable. The Agent task is unaffected. Click Voice to retry.",
    terminal: true,
  };
}

export function voiceStatusLabel(status: AgentVoiceStatus): string {
  switch (status) {
    case "connecting":
      return "Connecting";
    case "listening":
      return "Listening";
    case "speaking":
      return "Speaking";
    case "working":
      return "Agent working";
    case "ended":
      return "Voice ended";
    case "error":
      return "Voice unavailable";
    default:
      return "Ready";
  }
}
