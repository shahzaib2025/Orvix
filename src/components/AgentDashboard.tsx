import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, useMemo, memo, startTransition } from "react";
import type { CSSProperties, DragEvent, FormEvent } from "react";
import { createPortal } from "react-dom";
import {
  Compass, History, KeyRound, ListOrdered, Play,
  CornerDownRight, Ellipsis, EllipsisVertical, PanelRightOpen, Paperclip, Pencil, Plus, Search, Trash2, Users, X, FileCode2, FolderPlus,
} from "lucide-react";
import { orderModels, thinkingVariantsFor as defaultThinkingVariantsFor } from "./openCodeModels";
import { PROMPT_BUDGET, formatBudget, promptCharBudget } from "./promptBudget";
import { useOpenCodeModels } from './useOpenCodeModels';
import {
  API_MODELS,
  INCEPTION_DEFAULT_MODEL,
  REQUESTY_DEFAULT_MODEL,
  ROUTEWAY_DEFAULT_MODEL,
  apiModelFor,
  apiProviderForModel,
  type ApiModel,
  type ApiProvider,
  type Provider,
} from './agentProviderCatalogs';
import type { OpenCodeKeyStatus } from './AgentKeyDialog';
const AgentKeyDialog = lazy(() => import('./AgentKeyDialog'));
import AgentProviderBar, { type AgentProviderBarHandle } from './AgentProviderBar';
import AgentComposer, { type AgentComposerHandle } from './AgentComposer';
const AgentRewindDialog = lazy(() => import('./AgentRewindDialog'));
import {
  consumePendingPaletteAction,
  type PaletteActionDetail,
  type PaletteAgentSnapshot,
} from './commandPaletteEvents';
const AgentChanges = lazy(() => import("./AgentChanges"));
const AgentRenameReview = lazy(() => import("./AgentRenameReview"));
import { useKiloModels } from './useKiloModels';
import type { Change, DesignOptionsViewer } from "./AgentChanges";
import type { AgentEvent, AgentApprovalRequest, AgentTaskMemory, AgentRunState, AgentRunResult, AgentServerIndicator, DesktopBrowserPickedElement, NotificationOpenTarget } from "../desktop";
import { findTemplateGaps } from "./agentPromptTemplates";
import type { AgentActivityItem, AgentProgressActivity, AgentToolActivity, AgentSteerActivity, FileReadTarget } from "./AgentActivityTimeline";
import { formatShellShortTitle, isShellToolName, parseShellInput, type ShellCommandItem } from "./shellCommands";
import { containsApiKey, extractProviderKey, isApiKeyCheck, maskApiKeys, redactApiKeys } from "./agentSecrets";
import { cacheTurnFiles, getTurnFiles } from "./agentTurnMedia";
import { MAX_SAVED_TOOL_OUTPUT, appendActivityItem, appendActivityItems, boundActivity, compactActivityText, isEditTool, replaceActivityItem } from "./agentActivityBounds";
import { isPlaceholderReasoningText } from "./timelinePreferences";
import { resolveAgentServerState } from '../agentServerStatus';
import { formatDateTime } from "../dateFormat";
import { buildAgentHistoryItems } from "./agentHistoryList";
import type { AgentHistoryListItem } from "./agentHistoryList";
import { AgentHistoryListContent, AgentHistorySidebarShell, type AgentHistoryListProps } from "./AgentHistorySidebar";
import { AgentThread, AgentTurnItem, mergeProgressActivity, type LiveProgressOverlayEntry, type LiveTurnOverlaySnapshot, type LiveTurnOverlayStore } from "./AgentThread";
export { AgentTurnItem, type LiveProgressOverlayEntry, type LiveTurnOverlaySnapshot, type LiveTurnOverlayStore };
import { INITIAL_TURN_PAGE, LOAD_EARLIER_BATCH_SIZE, VISIBLE_TURNS_CAP, expandVisibleTurnCount, latestTurnPage, nextVisibleTurnCountOnAppend } from "./agentTurnPaging";
import type { DesignOptionsPresentationResult } from "./designOptionsPresentation";
import { designOptionsPresentation } from "./designOptionsPresentation";
const AgentSubagentView = lazy(() => import("./AgentSubagentView"));
const AgentSwarmBoard = lazy(() => import("./AgentSwarmBoard"));
import { useSubagentController } from "./useSubagentController";
import './agent-subagents-preview.css';
import { AgentOverviewCard, type BackgroundCommandItem, type AgentVoiceState } from "./AgentOverviewCard";
import { AgentVoiceConversation } from "./AgentVoiceConversation";
const AgentMobileVoicePage = lazy(() => import("./AgentMobileVoicePage"));
import { classifyVoiceError, createAgentVoiceSession, createVoiceAgentTask, endAgentVoiceSession, type AgentVoiceMessage, type AgentVoiceStatus } from "./agentVoiceSession";
import { takeVoiceCatchUp, voiceNarrationCue } from "./agentVoiceNarration";
import { prepareVoiceAgentTask, startVoiceAgentTask, voiceHandoffAccessError, type VoiceHandoffDraft } from "./agentVoiceHandoff";
import { isExplicitAgentHandoff, pendingSteerDecision, pendingVoiceSteerExpired, rememberVoiceRequest, takeVoiceRequest, type PendingVoiceSteer, type VoiceRequestMemory } from "./agentVoiceConfirmation";
import { cancelVoiceAgentTask, setVoiceAgentMode, steerVoiceAgentTask } from "./agentVoiceControl";
import { sanitizeVoiceReport } from "./agentVoiceReport";
import type { AgentVoiceTransport } from "../agentVoice";
import type { UserIdentity } from "../fastVoice";
import { useAgentAutoScroll } from "./useAgentAutoScroll";
import { turnReportForPresentation } from "./agentTaskPresentation";
import { useAgentSessionState } from './useAgentSessionState';
import { designProfileLabel, savedDesignProfile, type AgentDesignProfile } from "../agentDesignProfiles";
import { getDesignPack, resolveDesignPack, useDesignPack } from "../designPacks";
import {
  loadSavedOutputProfile,
  saveOutputProfileSettings,
  savedOutputProfile,
  type AgentOutputProfile,
} from "../agentOutputProfiles";
import { compileAgentBehaviorPrompt, loadAgentBehaviorConfig } from "../agentBehaviors";
import { useDeferredStorage } from "../deferredStorage";
import { restoresStream, streamKey, suppressesStream } from "./agentStreamGate";
import {
  saveTasksToHistory,
  getTurnsFromHistory,
  pruneTaskForMemory,
  deleteTaskFromHistory,
} from "../services/historyStore";
import "./agent-dashboard.css";
import "./agent-workspace.css";
import "./agent-task-workspace.css";
import "./agent-notice-toast.css";

async function isUrlAlive(url: string, timeoutMs = 2500): Promise<boolean> {
  if (!url || !/^https?:\/\//i.test(url)) return false;
  if (window.orvixDesktop?.checkServerUrl) {
    try {
      return await window.orvixDesktop.checkServerUrl(url, timeoutMs);
    } catch {
      // fallback to browser fetch if IPC is unavailable
    }
  }
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    await fetch(url, { method: "HEAD", mode: "no-cors", signal: controller.signal });
    clearTimeout(timer);
    return true;
  } catch {
    return false;
  }
}

export type QueuedMessage = {
  id: string;
  taskId: string;
  prompt: string;
  attachments: File[];
  specialty?: AgentSpecialty;
  createdAt: number;
};

// Temperature is adjustable only when the run actually honors it: OpenCode
// zen models must advertise support (unsupported ones omit it server-side),
// while direct chat routes accept it.
function modelSupportsTemperature(provider: string, model: unknown): boolean {
  if (provider !== 'OpenCode') return true;
  const flag = (model as { supportsTemperature?: boolean } | null | undefined)?.supportsTemperature;
  return flag !== false;
}

type TaskModelSelection = { modelId: string; thinkingVariant: string | null };
const TASK_MODEL_SELECTION_PREFIX = 'orvix.agentTaskModelSelection.';

function readTaskModelSelection(taskId: string | null): TaskModelSelection | null {
  if (!taskId || typeof window === 'undefined') return null;
  try {
    const raw = JSON.parse(window.localStorage.getItem(TASK_MODEL_SELECTION_PREFIX + taskId) ?? 'null');
    return raw && typeof raw.modelId === 'string'
      ? { modelId: normalizeOpenCodeModelId(raw.modelId), thinkingVariant: typeof raw.thinkingVariant === 'string' ? raw.thinkingVariant : null }
      : null;
  } catch { return null; }
}

function writeTaskModelSelection(taskId: string | null, modelId: string, thinkingVariant: string | null) {
  if (!taskId || typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(TASK_MODEL_SELECTION_PREFIX + taskId, JSON.stringify({ modelId, thinkingVariant }));
  } catch { /* Selection still works in memory if storage is full. */ }
}

import { runPhaseMessage, type AccessMode, type AgentSpecialty, type AgentTask, type AgentTurn } from './agentTypes';
export { runPhaseMessage, type AgentTask, type AgentTurn };

function parseAgentCommand(prompt: string): { content: string; specialty?: AgentSpecialty } {
  const trimmed = prompt.trim();
  const match3d = /^\/3d-website(?=\s|$)/i.exec(trimmed);
  if (match3d) {
    return { content: trimmed.slice(match3d[0].length).trim(), specialty: "3d-website" };
  }
  const matchCreate = /^\/create-new(?=\s|$)/i.exec(trimmed);
  if (matchCreate) {
    return { content: trimmed.slice(matchCreate[0].length).trim() };
  }
  return { content: trimmed };
}

type AgentImage = { name: string; mime: "image/jpeg" | "image/png" | "image/webp"; data: string };

const MAX_IMAGE_INPUT_BYTES = 20_000_000;
const MAX_PROCESSED_IMAGE_BYTES = 800_000;
const TOTAL_IMAGE_BUDGET_BYTES = 6_000_000;
const MAX_IMAGE_DIMENSION = 1600;
const MAX_IMAGE_PIXELS = 3_600_000;

function imageMimeFromName(name: string): string | null {
  const extension = name.toLowerCase().split(".").pop() ?? "";
  if (extension === "png") return "image/png";
  if (extension === "jpg" || extension === "jpeg") return "image/jpeg";
  if (extension === "webp") return "image/webp";
  if (extension === "gif") return "image/gif";
  return null;
}

function asciiSignature(bytes: Uint8Array, start: number, end: number): string {
  let value = "";
  for (let index = start; index < end && index < bytes.length; index += 1) value += String.fromCharCode(bytes[index]);
  return value;
}

function imageMimeFromBytes(bytes: Uint8Array): string | null {
  if (bytes.length >= 8 && bytes[0] === 137 && bytes[1] === 80 && bytes[2] === 78 && bytes[3] === 71 && bytes[4] === 13 && bytes[5] === 10 && bytes[6] === 26 && bytes[7] === 10) return "image/png";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 12 && asciiSignature(bytes, 0, 4) === "RIFF" && asciiSignature(bytes, 8, 12) === "WEBP") return "image/webp";
  if (bytes.length >= 6 && (asciiSignature(bytes, 0, 6) === "GIF87a" || asciiSignature(bytes, 0, 6) === "GIF89a")) return "image/gif";
  return null;
}

type DecodedImage = { source: ImageBitmap | HTMLImageElement; width: number; height: number; close: () => void };

async function decodeAgentImage(file: File, mime: string): Promise<DecodedImage> {
  try {
    const bitmap = await createImageBitmap(file);
    return { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close?.() };
  } catch {}
  const bytes = await file.arrayBuffer();
  const detected = imageMimeFromBytes(new Uint8Array(bytes)) ?? mime;
  const blob = new Blob([bytes], { type: detected });
  try {
    const bitmap = await createImageBitmap(blob);
    return { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close?.() };
  } catch {}
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.decoding = "async";
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("Could not decode the reference image."));
      image.src = url;
    });
    return { source: image, width: image.naturalWidth, height: image.naturalHeight, close: () => URL.revokeObjectURL(url) };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",", 2)[1] ?? "");
    reader.onerror = () => reject(new Error("Could not read the processed image."));
    reader.readAsDataURL(blob);
  });
}

async function prepareAgentImage(file: File, maxBytes = MAX_PROCESSED_IMAGE_BYTES): Promise<AgentImage> {
  if (file.size > MAX_IMAGE_INPUT_BYTES) throw new Error(`${file.name} is too large. Use an image under 20 MB.`);
  const mime = file.type && /^image\//i.test(file.type) ? file.type.toLowerCase() : imageMimeFromName(file.name) ?? "image/png";
  const decoded = await decodeAgentImage(file, mime);
  try {
    const scale = Math.min(
      1,
      MAX_IMAGE_DIMENSION / Math.max(decoded.width, decoded.height),
      Math.sqrt(MAX_IMAGE_PIXELS / Math.max(decoded.width * decoded.height, 1)),
    );
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(decoded.width * scale));
    canvas.height = Math.max(1, Math.round(decoded.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Could not process the reference image.");
    const keepPng = mime === "image/png";
    if (!keepPng) {
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, canvas.width, canvas.height);
    }
    context.drawImage(decoded.source, 0, 0, canvas.width, canvas.height);
    const attempts: { mime: AgentImage["mime"]; quality?: number }[] = keepPng
      ? [{ mime: "image/png" }, { mime: "image/jpeg", quality: 0.82 }, { mime: "image/jpeg", quality: 0.7 }, { mime: "image/jpeg", quality: 0.56 }]
      : [{ mime: "image/jpeg", quality: 0.82 }, { mime: "image/jpeg", quality: 0.7 }, { mime: "image/jpeg", quality: 0.56 }];
    for (const attempt of attempts) {
      const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error("Could not encode the image.")), attempt.mime, attempt.quality));
      if (blob.size > maxBytes) continue;
      return { name: file.name, mime: attempt.mime, data: await blobToBase64(blob) };
    }
    throw new Error(`${file.name} remains too large after resizing. Try a smaller image.`);
  } finally {
    decoded.close();
  }
}

type ContextUsage = {
  historyBytes: number;
  estimatedTokens: number;
  budgetTokens?: number;
  budgetSource?: 'model' | 'catalog' | 'fallback';
  lastInputTokens: number | null;
  contextSource?: 'provider' | 'estimate';
  estimateBasis?: 'engine-history' | 'saved-chat';
  compactions: number;
  modelId?: string;
  measuredAt?: number;
};

const CONTEXT_USAGE_STORAGE_KEY = 'orvix.agentContextUsage.v1';

function readAgentContextUsage(): Record<string, ContextUsage> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(CONTEXT_USAGE_STORAGE_KEY) ?? '{}');
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return {};
    return Object.fromEntries(Object.entries(saved).filter(([, value]) => {
      const item = value as Partial<ContextUsage> | null;
      return !!item && Number.isFinite(item.historyBytes) && Number.isFinite(item.estimatedTokens)
        && (item.budgetTokens === undefined || Number.isFinite(item.budgetTokens))
        && (item.lastInputTokens === null || item.lastInputTokens === undefined || Number.isFinite(item.lastInputTokens));
    }).map(([taskId, value]) => {
      const item = value as ContextUsage;
      const lastInputTokens = Number.isFinite(item.lastInputTokens) && item.lastInputTokens! > 0 ? item.lastInputTokens! : null;
      return [taskId, { ...item, lastInputTokens,
        contextSource: item.contextSource === 'provider' && lastInputTokens !== null ? 'provider' : 'estimate',
        budgetSource: item.budgetSource === 'model' || item.budgetSource === 'catalog' || item.budgetSource === 'fallback' ? item.budgetSource : 'fallback' }];
    }).slice(-100)) as Record<string, ContextUsage>;
  } catch { return {}; }
}

function boundTaskHistory(tasks: AgentTask[], _activeTaskId?: string | null) {
  return tasks.map(task => {
    const totalTurns = task.totalTurns ?? task.turns.length;
    const targetTurns = task.turns;
    const turnsCount = targetTurns.length;
    return {
      ...task,
      totalTurns,
      turns: targetTurns.map((turn, index) => {
        const isLatestTurn = index === turnsCount - 1;
        const outLimit = isLatestTurn ? MAX_SAVED_TOOL_OUTPUT : 4_000;
        let liveFileChanges = turn.liveFileChanges;
        if (liveFileChanges && Array.isArray(liveFileChanges)) {
          if (turn.turnReport?.changes?.length && (!isLatestTurn || turn.status !== 'pending')) {
            liveFileChanges = null;
          } else if (!isLatestTurn) {
            liveFileChanges = liveFileChanges.map(c => {
              const fileObj = c as Record<string, unknown>;
              const { before: _b, after: _a, ...rest } = fileObj;
              return rest as unknown as Change;
            });
          }
        }
        return {
          ...turn,
          liveFileChanges,
          activity: boundActivity(turn.activity, outLimit),
        };
      }),
    };
  });
}

function finishActivity(activity?: AgentActivityItem[]): AgentActivityItem[] | undefined {
  return activity?.flatMap(item => {
    if (typeof item === "string" || item.kind === "steer" || item.status !== "running") return [item];
    if (item.kind === "progress") {
      const isReasoning = item.category === "provider_reasoning" || item.category === "reasoning_summary";
      if (item.category === "waiting" || (isReasoning && !item.text?.trim())) return [];
      return [{ ...item, status: "completed" as const, durationMs: item.durationMs ?? Math.max(0, Date.now() - item.startedAt) }];
    }
    return [{ ...item, status: "completed" as const, failed: false, stopped: true, output: item.output ?? "Cancelled or interrupted before this tool returned; its result is unknown." }];
  });
}


function sameFileChanges(left: Change[], right: Change[]) {
  if (left === right) return true;
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index++) {
    const a = left[index], b = right[index];
    if (a.path !== b.path || a.folder !== b.folder || a.kind !== b.kind || a.directory !== b.directory
      || a.binary !== b.binary || a.added !== b.added || a.deleted !== b.deleted || a.diffAvailable !== b.diffAvailable) return false;
  }
  return true;
}

function recoverInterruptedTurn(turn: AgentTurn): AgentTurn {
  if (turn.runState?.status === 'running') return turn;
  if (turn.status !== "pending") return turn;
  return {
    ...turn,
    status: "error",
    error: "This request ended without a saved final result. Review Task memory for the last action, then resume if available.",
    completedAt: Date.now(),
    activity: finishActivity(turn.activity),
  };
}

function contextMessages(turns: AgentTurn[], liveContent?: (turn: AgentTurn) => string | undefined) {
  const activeTurns = turns.filter(turn => !turn.keyCheck);
  const total = activeTurns.length;
  return activeTurns.flatMap((turn, index) => {
    const isRecent = index >= total - 2;
    const request = { role: "user" as const, content: liveContent?.(turn) ?? turn.sentContent ?? parseAgentCommand(turn.prompt).content };
    if (turn.status === "done" && turn.reply) {
      const replyContent = isRecent || turn.reply.length <= 2000
        ? turn.reply
        : `${turn.reply.slice(0, 1200)}\n\n[... Prior turn reply summarized for context efficiency (${turn.reply.length} chars total) ...]\n\n${turn.reply.slice(-600)}`;
      return [request, { role: "assistant" as const, content: replyContent }];
    }
    if (turn.status !== "error") return [];
    const progress = turn.activity?.filter((item): item is AgentProgressActivity => typeof item !== "string" && item.kind === "progress" && item.category === "agent_update").at(-1)?.text;
    const tool = turn.activity?.filter((item): item is AgentToolActivity => typeof item !== "string" && item.kind === "tool").at(-1);
    const observed = [turn.error ? `Stopped: ${turn.error}` : "Stopped before a final answer.",
      progress ? `Last progress: ${progress.slice(-1800)}` : "",
      tool ? `Last tool: ${tool.name} ${tool.detail}; ${tool.status}${tool.failed ? " (failed)" : ""}` : ""].filter(Boolean).join("\n");
    return [request, { role: "assistant" as const, content: `The previous attempt did not finish. Recorded state:\n${observed}` }];
  });
}

function normalizeOpenCodeModelId(modelId: string | undefined): string {
  if (!modelId) return "opencode-go/deepseek-v4.1-flash";
  if (modelId.startsWith("antigravity/")) return "opencode-go/deepseek-v4.1-flash";
  if (modelId === "opencode-go/deepseek-v4-flash") {
    return "opencode-go/deepseek-v4.1-flash";
  }
  return modelId;
}

function shortModelName(rawModelId: string | undefined, openCodeModels: { id: string; name: string }[], kiloModels: { id: string; name: string }[]) {
  const modelId = rawModelId ? normalizeOpenCodeModelId(rawModelId) : rawModelId;
  if (!modelId) return "Model not set";
  const name = kiloModels.find(model => model.id === modelId)?.name ?? openCodeModels.find(model => model.id === modelId)?.name ?? API_MODELS.find(model => model.id === modelId)?.name
    ?? modelId.split("/").at(-1)?.replaceAll("-", " ") ?? modelId;
  return name.replace(/\s+(?:Free|Contributor)$/i, "").trim();
}

function sanitizeTask(task: AgentTask): AgentTask {
  const legacyMode = task.accessModeVersion !== 2;
  const accessMode: AccessMode = legacyMode && task.accessMode === "Full access" ? "Controlled" : task.accessMode ?? "Controlled";
  const voiceStatus = task.voice?.status === "ended" ? "ended" : "idle";
  return {
    ...task, accessMode, accessModeVersion: 2, title: redactApiKeys(task.title),
    voice: task.voice
      ? {
        ...task.voice,
        status: voiceStatus,
        ...(voiceStatus === "ended" ? {} : { statusDetail: undefined, lastError: undefined, stopReason: undefined }),
      }
      : undefined,
    turns: task.turns.map(turn => recoverInterruptedTurn({
      ...turn, provider: turn.modelId?.startsWith('kilo/') ? 'Kilo' : apiProviderForModel(turn.modelId) ?? 'OpenCode', accessMode: legacyMode ? (turn.accessMode === "Plan" || task.accessMode === "Plan" ? "Plan" : "Controlled") : turn.accessMode ?? "Controlled",
      prompt: redactApiKeys(turn.prompt), sentContent: turn.sentContent ? redactApiKeys(turn.sentContent) : undefined,
      reply: turn.reply ? redactApiKeys(turn.reply) : undefined, error: turn.error ? redactApiKeys(turn.error) : undefined,
      activity: boundActivity(turn.activity?.map(item => typeof item === "string" ? redactApiKeys(item) : item.kind === "steer" ? item : item.kind === "progress"
        ? { ...item, text: redactApiKeys(item.text) }
        : { ...item, detail: redactApiKeys(item.detail), input: item.input ? redactApiKeys(item.input) : undefined,
          output: item.output ? redactApiKeys(item.output) : undefined })),
    }))
  };
}

function readSavedProfile(): UserIdentity | null {
  try {
    const raw = JSON.parse(localStorage.getItem("orvix.profile") || "null");
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw as UserIdentity : null;
  } catch {
    return null;
  }
}

function cardVoiceState(status?: AgentVoiceStatus): AgentVoiceState {
  if (status === "connecting") return "connecting";
  if (status === "listening") return "listening";
  if (status === "speaking") return "speaking";
  if (status === "working") return "working";
  if (status === "error") return "error";
  return "idle";
}

function readAgentTasks(): AgentTask[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem("orvix.agentTasks") ?? "[]");
    return Array.isArray(saved) ? saved.filter((task): task is AgentTask =>
      typeof task?.id === "string" && typeof task?.title === "string" &&
      typeof task?.updatedAt === "number" && Array.isArray(task?.turns))
      .map(sanitizeTask) : [];
  } catch {
    return [];
  }
}

function normalizeTasks(value: unknown): AgentTask[] {
  return Array.isArray(value) ? value.filter((task): task is AgentTask =>
    typeof task?.id === "string" && typeof task?.title === "string" && Array.isArray(task?.turns))
    .map(sanitizeTask) : [];
}

function readThinkingPreferences(): Record<string, string> {
  try {
    const saved = JSON.parse(localStorage.getItem("orvix.agentThinkingVariants") ?? "{}");
    if (!saved || typeof saved !== "object" || Array.isArray(saved)) return {};
    return Object.fromEntries(Object.entries(saved).filter(([modelId, variant]) =>
      typeof variant === "string" && (modelId.startsWith('kilo/') || modelId.startsWith('opencode/') || defaultThinkingVariantsFor(modelId).includes(variant)))) as Record<string, string>;
  } catch { return {}; }
}

function sameBackgroundProcesses(a: BackgroundCommandItem[], b: BackgroundCommandItem[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i], y = b[i];
    if (x.id !== y.id || x.status !== y.status || x.url !== y.url || x.detail !== y.detail || x.directory !== y.directory || x.isServer !== y.isServer) return false;
  }
  return true;
}

// Kept out of the dashboard render: stream flushes change only preview state,
// so this memoized list is never reconciled while text streams.
const AgentHistoryList = memo(function AgentHistoryList(props: AgentHistoryListProps) {
  return <AgentHistoryListContent {...props} />;
});

export default function AgentDashboard({ notificationTarget, onNotificationHandled, onServerStatus, visible }: {
  notificationTarget: Extract<NotificationOpenTarget, { type: 'agent' }> | null;
  onNotificationHandled: (notificationId: string) => void;
  onServerStatus: (status: AgentServerIndicator | null) => void;
  visible: boolean;
}) {
  const [activeTaskId, setActiveTaskId] = useState<string | null>(() => {
    try { return localStorage.getItem("orvix.activeAgentTask") || null; }
    catch { return null; }
  });
  const {
    subagentsByTask,
    activeSwarmBoard,
    swarmLoading,
    swarmError,
    activeSubagentId,
    activeSubagent,
    activeSubagentSession,
    activeSubagentIndex,
    taskSubagents,
    subagentLoading,
    subagentError,
    subagentIdsRef,
    subagentLiveStore,
    openSubagent,
    closeSubagent,
    cancelActiveSubagent,
    resumeActiveSubagent,
    mergeActiveSubagent,
    refreshSwarmBoard,
    postToSwarmBoard,
    actOnSwarmWorker,
    loadSubagentSession,
    handleSubagentRecordEvent,
    handleSubagentLiveEvent,
    handleSwarmBoardEvent,
  } = useSubagentController(activeTaskId);
  const [swarmBoardOpen, setSwarmBoardOpen] = useState(false);
  useEffect(() => {
    setSwarmBoardOpen(false);
  }, [activeTaskId]);
  const subagentsByTaskRef = useRef(subagentsByTask);
  subagentsByTaskRef.current = subagentsByTask;
  const { catalog: openCodeCatalog, loading: openCodeLoading, refresh: refreshOpenCode } = useOpenCodeModels();
  const ZEN_FREE_MODELS = useMemo(() => orderModels(openCodeCatalog.models), [openCodeCatalog.models]);
  // Only the live Go catalog may decide what the plan offers. A shipped list
  // would keep advertising models the vendor has unlisted, which then fail at
  // the provider, so an unloaded catalog shows nothing instead of guesswork.
  const GO_MODELS = useMemo(() => orderModels(openCodeCatalog.goModels ?? []), [openCodeCatalog.goModels]);
  const ALL_OPEN_CODE_MODELS = useMemo(() => [...ZEN_FREE_MODELS, ...GO_MODELS], [ZEN_FREE_MODELS, GO_MODELS]);
  const thinkingVariantsFor = (id: string): string[] => {
    if (id.startsWith('opencode/')) {
      const freeVariants = ZEN_FREE_MODELS.find(model => model.id === id)?.variants;
      if (freeVariants && freeVariants.length > 0) return freeVariants;
    }
    const goVariants = GO_MODELS.find(model => model.id === id)?.variants;
    if (goVariants && goVariants.length > 0) return goVariants;
    return defaultThinkingVariantsFor(id);
  };
  const [provider, setProvider] = useAgentSessionState<Provider>(activeTaskId, () => {
    const saved = localStorage.getItem('orvix.agentProvider');
    return saved === 'Kilo' || saved === 'Google' || saved === 'Nara' || saved === 'Groq' || saved === 'Cerebras' || saved === 'Routeway' || saved === 'Requesty' || saved === 'Inception AI' ? saved : 'OpenCode';
  });
  const [selectedOpenCodeModelId, setSelectedOpenCodeModelId] = useAgentSessionState(activeTaskId, () => {
    const saved = localStorage.getItem("orvix.agentOpenCodeModel");
    const normalized = saved ? normalizeOpenCodeModelId(saved) : null;
    return normalized && ALL_OPEN_CODE_MODELS.some(model => model.id === normalized) ? normalized : "opencode-go/deepseek-v4.1-flash";
  });
  useEffect(() => {
    const normalized = normalizeOpenCodeModelId(selectedOpenCodeModelId);
    if (normalized !== selectedOpenCodeModelId) {
      setSelectedOpenCodeModelId(normalized);
      return;
    }
    const catalogReady = !openCodeLoading && openCodeCatalog.updatedAt > 0;
    if (catalogReady && ALL_OPEN_CODE_MODELS.length > 0 && !ALL_OPEN_CODE_MODELS.some(model => model.id === selectedOpenCodeModelId)) {
      setSelectedOpenCodeModelId((GO_MODELS[0] ?? ZEN_FREE_MODELS[0])?.id ?? "opencode-go/deepseek-v4.1-flash");
    }
  }, [ALL_OPEN_CODE_MODELS, GO_MODELS, ZEN_FREE_MODELS, openCodeCatalog.updatedAt, openCodeLoading, selectedOpenCodeModelId, setSelectedOpenCodeModelId]);
  const [openCodeKeepAlive, setOpenCodeKeepAlive] = useState(false);
  const [openCodeKeepAliveReady, setOpenCodeKeepAliveReady] = useState(false);
  const [openCodeKeepAliveSaving, setOpenCodeKeepAliveSaving] = useState(false);
  const [providerOverlayOpen, setProviderOverlayOpen] = useState(false);
  const [composerOverlayOpen, setComposerOverlayOpen] = useState(false);
  const [toolbarOverflowOpen, setToolbarOverflowOpen] = useState(false);
  const toolbarOverflowRef = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (!toolbarOverflowOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (toolbarOverflowRef.current && !toolbarOverflowRef.current.contains(event.target as Node)) {
        toolbarOverflowRef.current.open = false;
        setToolbarOverflowOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && toolbarOverflowRef.current?.open) {
        event.preventDefault();
        toolbarOverflowRef.current.open = false;
        setToolbarOverflowOpen(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [toolbarOverflowOpen]);
  const [composerActive, setComposerActive] = useState(false);
  const [selectedApiProvider, setSelectedApiProvider] = useAgentSessionState<ApiProvider | null>(activeTaskId, () => null);
  const [selectedApiModels, setSelectedApiModels] = useAgentSessionState<Record<ApiProvider, string>>(activeTaskId, () => ({
    Google: "google/gemini-3.8-flash",
    Cerebras: "cerebras/gpt-oss-120b",
    Groq: "groq/openai/gpt-oss-120b",
    Nara: "nara/agnes-2.5-flash",
    Routeway: `routeway/${ROUTEWAY_DEFAULT_MODEL}`,
    Requesty: `requesty/${REQUESTY_DEFAULT_MODEL}`,
    'Inception AI': `inception/${INCEPTION_DEFAULT_MODEL}`,
  }));
  const setApiModelForProvider = useCallback((providerName: ApiProvider, modelId: string) => {
    setSelectedApiModels(current => (current[providerName] === modelId ? current : { ...current, [providerName]: modelId }));
  }, [setSelectedApiModels]);
  const [selectedKiloModelId, setSelectedKiloModelId] = useAgentSessionState(activeTaskId, () => localStorage.getItem('orvix.agentKiloModel') || 'kilo/kilo-auto/free');
  const { catalog: kiloCatalog, loading: kiloLoading, refresh: refreshKilo } = useKiloModels();
  const [thinkingPreferences, setThinkingPreferences] = useAgentSessionState<Record<string, string>>(activeTaskId, readThinkingPreferences);
  const [taskThinkingOverrides, setTaskThinkingOverrides] = useAgentSessionState<Record<string, string | null>>(activeTaskId, () => {
    const savedSelection = readTaskModelSelection(activeTaskId);
    return savedSelection ? { [savedSelection.modelId]: savedSelection.thinkingVariant } : {};
  });
  const [accessMode, setAccessMode] = useAgentSessionState<AccessMode>(activeTaskId, () => {
    const saved = localStorage.getItem('orvix.agentAccessMode');
    return saved === 'Plan' || saved === 'Full access' || saved === 'Controlled' ? saved : 'Controlled';
  });
  useEffect(() => { localStorage.setItem('orvix.agentAccessMode', accessMode); }, [accessMode]);
  const [designReviewMode, setDesignReviewMode] = useAgentSessionState<"balanced" | "fast" | "quality" | "off">(activeTaskId, () => {
    const saved = localStorage.getItem('orvix.agentDesignReviewMode');
    return saved === 'balanced' || saved === 'fast' || saved === 'quality' || saved === 'off' ? saved : 'fast';
  });
  useEffect(() => { localStorage.setItem('orvix.agentDesignReviewMode', designReviewMode); }, [designReviewMode]);
  const [designProfile, setDesignProfile] = useAgentSessionState<AgentDesignProfile>(activeTaskId, () => savedDesignProfile(localStorage.getItem('orvix.agentDesignProfile.v1') ?? 'normal'));
  const selectedDesignPack = useDesignPack();
  const designProfileRef = useRef(designProfile);
  designProfileRef.current = designProfile;
  useEffect(() => { localStorage.setItem('orvix.agentDesignProfile.v1', designProfile); }, [designProfile]);
  const [autoStepDownEnabled, setAutoStepDownEnabled] = useState<boolean>(() => {
    const saved = localStorage.getItem('orvix.autoStepDownDesign.v1');
    return saved === null ? true : saved === 'true';
  });
  const autoStepDownEnabledRef = useRef(autoStepDownEnabled);
  autoStepDownEnabledRef.current = autoStepDownEnabled;

  useEffect(() => {
    const handleSettingsUpdated = () => {
      const saved = localStorage.getItem('orvix.autoStepDownDesign.v1');
      const val = saved === null ? true : saved === 'true';
      setAutoStepDownEnabled(val);
      autoStepDownEnabledRef.current = val;
    };
    window.addEventListener('orvix:settings-updated', handleSettingsUpdated);
    window.addEventListener('storage', handleSettingsUpdated);
    return () => {
      window.removeEventListener('orvix:settings-updated', handleSettingsUpdated);
      window.removeEventListener('storage', handleSettingsUpdated);
    };
  }, []);
  const [autoStepDownNotice, setAutoStepDownNotice] = useState<{ taskId: string; text: string } | null>(null);
  const [outputProfile, setOutputProfile] = useAgentSessionState<AgentOutputProfile>(activeTaskId, () => loadSavedOutputProfile().profile);
  const [customOutputPrompt, setCustomOutputPrompt] = useState<string>(() => loadSavedOutputProfile().customPrompt);
  const outputProfileRef = useRef(outputProfile);
  outputProfileRef.current = outputProfile;
  const setOutputProfileRef = useRef(setOutputProfile);
  setOutputProfileRef.current = setOutputProfile;
  const customOutputPromptRef = useRef(customOutputPrompt);
  customOutputPromptRef.current = customOutputPrompt;
  const [uiElements, setUiElements] = useState(() => loadAgentBehaviorConfig().uiElements);
  useEffect(() => {
    const syncOutputStyle = () => {
      const saved = loadSavedOutputProfile();
      setOutputProfileRef.current(saved.profile);
      setCustomOutputPrompt(saved.customPrompt);
      setUiElements(loadAgentBehaviorConfig().uiElements);
    };
    window.addEventListener('orvix:settings-updated', syncOutputStyle);
    window.addEventListener('storage', syncOutputStyle);
    return () => {
      window.removeEventListener('orvix:settings-updated', syncOutputStyle);
      window.removeEventListener('storage', syncOutputStyle);
    };
  }, []);
  // UI-only model temperature (0-1). Not wired to backend yet — persisted per task + globally.
  const [modelTemperature, setModelTemperature] = useAgentSessionState<number>(activeTaskId, () => {
    const saved = Number(localStorage.getItem('orvix.agentModelTemperature.v1'));
    return Number.isFinite(saved) && saved >= 0 && saved <= 1 ? saved : 0.7;
  });
  useEffect(() => { localStorage.setItem('orvix.agentModelTemperature.v1', String(modelTemperature)); }, [modelTemperature]);
  const modelTemperatureRef = useRef(modelTemperature);
  modelTemperatureRef.current = modelTemperature;
  const [projectId, setProjectId] = useAgentSessionState<string | null>(activeTaskId, null);
  const [tasks, setTasksState] = useState<AgentTask[]>(() => boundTaskHistory(readAgentTasks(), activeTaskId));
  const tasksRef = useRef(tasks); tasksRef.current = tasks;
  const [voiceMuted, setVoiceMuted] = useState(false);
  const [voiceHandoff, setVoiceHandoff] = useState<VoiceHandoffDraft | null>(null);
  const voiceHandoffRef = useRef<VoiceHandoffDraft | null>(null);
  const [voiceHandoffSending, setVoiceHandoffSending] = useState(false);
  const voiceHandoffSendingRef = useRef(false);
  const [voiceHandoffError, setVoiceHandoffError] = useState("");
  const voiceHandoffErrorRef = useRef("");
  const voiceTransportRef = useRef<{ taskId: string; transport: AgentVoiceTransport } | null>(null);
  const voiceNarratedRunsRef = useRef(new Set<string>());
  const workspacesRef = useRef<string[]>([]);
  const pendingSteerRef = useRef<PendingVoiceSteer | null>(null);
  const pendingSteerInFlightRef = useRef(false);
  const lastVoiceAssistantTextRef = useRef("");
  const lastVoiceUtteranceRef = useRef("");
  const lastVoiceSteerRef = useRef<{ taskId: string; instruction: string; at: number; steerId?: string } | null>(null);
  const lastVoiceRequestRef = useRef<VoiceRequestMemory | null>(null);
  const autoHandoffInFlightRef = useRef(false);
  const lastAutoHandoffRef = useRef<{ taskId: string; goal: string; at: number } | null>(null);
  const updateVoiceHandoff = useCallback((value: VoiceHandoffDraft | null) => {
    voiceHandoffRef.current = value;
    setVoiceHandoff(value);
    if (value) {
      voiceHandoffErrorRef.current = "";
      setVoiceHandoffError("");
    }
    if (!value) {
      voiceHandoffErrorRef.current = "";
      setVoiceHandoffError("");
      setVoiceHandoffSending(false);
    }
  }, []);
  const setVoiceHandoffFailure = useCallback((message: string, narrate = false) => {
    const value = String(message || "").trim();
    if (!value) return;
    voiceHandoffErrorRef.current = value;
    setVoiceHandoffError(value);
    if (narrate) voiceTransportRef.current?.transport.narrate(`I couldn't send it: ${value}`, "progress");
  }, []);
  // Per-event writes must stay O(1) in history size. Activity rows are compacted
  // as they arrive (see agentActivityBounds), and full-history bounding runs
  // only on hydration/persistence. Wrapping every update in boundTaskHistory
  // re-scanned every task, turn and row and defeated memoization on turns.
  const setTasks = (update: AgentTask[] | ((current: AgentTask[]) => AgentTask[])) => {
    setTasksState(current => typeof update === "function" ? update(current) : update);
  };

  const handleRestoreMax = useCallback(() => {
    setDesignProfile('max');
    localStorage.setItem('orvix.agentDesignProfile.v1', 'max');
    setAutoStepDownNotice(null);
  }, [setDesignProfile]);

  const handleDismissAutoStepDown = useCallback(() => {
    setAutoStepDownNotice(null);
  }, []);
  const [tasksHydrated, setTasksHydrated] = useState(false);
  const tasksHydratedRef = useRef(false);
  tasksHydratedRef.current = tasksHydrated;
  const pendingPaletteActionAfterHydrationRef = useRef<PaletteActionDetail | null>(null);
  const lastSavedTasksRef = useRef<AgentTask[]>([]);
  // Keep pasted keys in live memory so the agent can use them and the user can
  // verify them in the current session. Task history stays redacted on disk.
  const liveKeyPromptsRef = useRef<Map<string, string>>(new Map());
  const liveSentContentRef = useRef<Map<string, string>>(new Map());
  const [historyVisible, setHistoryVisible] = useState(false);
  const [voicePageOpen, setVoicePageOpen] = useState(false);
  const [voicePageMounted, setVoicePageMounted] = useState(false);
  useEffect(() => {
    if (voicePageOpen && visible) setVoicePageMounted(true);
  }, [voicePageOpen, visible]);
  const closeVoicePage = useCallback(() => setVoicePageOpen(false), []);
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState("");
  const [keyDialogOpen, setKeyDialogOpen] = useState(false);
  const [keyStatus, setKeyStatus] = useState<OpenCodeKeyStatus>(null);
  const [keySettingsProvider, setKeySettingsProvider] = useState<ApiModel['credentialTier']>('google');
  const [notice, setNotice] = useAgentSessionState(activeTaskId, '');
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(''), 4800);
    return () => window.clearTimeout(timer);
  }, [notice, setNotice]);
  const [runningRequests, setRunningRequests] = useState<Record<string, string>>({});
  const runningRequestsRef = useRef<Record<string, string>>({});
  const observedRuns = useRef(new Map<string, { requestId: string; run: AgentRunState; result?: AgentRunResult; error?: string }>());
  const runningRequestId = activeTaskId ? runningRequests[activeTaskId] ?? null : null;
  const runningTaskId = runningRequestId ? activeTaskId : null;
  const streamBufferRef = useRef<Record<string, { taskId: string; requestId: string; text: string }>>({});
  const streamSuppressedRef = useRef<Set<string>>(new Set());
  const streamRafRef = useRef<number | null>(null);
  const lastStreamFlushTimeRef = useRef<number>(0);

  const MAX_LIVE_TURN_SNAPSHOTS = 24;
  const memoryOnlyPrunedTasksRef = useRef<WeakSet<AgentTask>>(new WeakSet());
  const changesReleasedForMemoryRef = useRef<string | null>(null);
  const liveTurnListenersRef = useRef<Map<string, Set<() => void>>>(new Map());
  const liveTurnSnapshotsRef = useRef<Map<string, LiveTurnOverlaySnapshot>>(new Map());
  const liveProgressMapRef = useRef<Map<string, Record<string, LiveProgressOverlayEntry>>>(new Map());
  const liveToolsMapRef = useRef<Map<string, Record<string, Partial<AgentToolActivity>>>>(new Map());

  const notifyLiveTurn = useCallback((key: string) => {
    const colon = key.indexOf(":");
    const taskId = colon >= 0 ? key.slice(0, colon) : "";
    const requestId = colon >= 0 ? key.slice(colon + 1) : "";
    const streamEntry = taskId ? streamBufferRef.current[taskId] : undefined;
    const streamText = streamEntry && streamEntry.requestId === requestId ? streamEntry.text : undefined;
    const progress = liveProgressMapRef.current.get(key);
    const tools = liveToolsMapRef.current.get(key);
    if (streamText === undefined && !progress && !tools) {
      liveTurnSnapshotsRef.current.delete(key);
    } else {
      liveTurnSnapshotsRef.current.delete(key);
      liveTurnSnapshotsRef.current.set(key, {
        ...(streamText !== undefined ? { streamText } : {}),
        ...(progress ? { progress } : {}),
        ...(tools ? { tools } : {}),
      });
      if (liveTurnSnapshotsRef.current.size > MAX_LIVE_TURN_SNAPSHOTS) {
        for (const candidateKey of Array.from(liveTurnSnapshotsRef.current.keys())) {
          if (liveTurnSnapshotsRef.current.size <= MAX_LIVE_TURN_SNAPSHOTS) break;
          if (candidateKey === key) continue;
          const sep = candidateKey.indexOf(':');
          const cTaskId = sep >= 0 ? candidateKey.slice(0, sep) : '';
          const cReqId = sep >= 0 ? candidateKey.slice(sep + 1) : '';
          if (cTaskId && runningRequestsRef.current[cTaskId] === cReqId) continue;
          if ((liveTurnListenersRef.current.get(candidateKey)?.size ?? 0) > 0) continue;
          liveTurnSnapshotsRef.current.delete(candidateKey);
        }
      }
    }
    const listeners = liveTurnListenersRef.current.get(key);
    if (listeners) {
      for (const listener of listeners) listener();
    }
  }, []);

  const pruneInactiveLiveOverlays = useCallback(() => {
    const activeRunKeys = new Set<string>();
    const protectedTaskIds = new Set<string>();
    for (const [taskId, requestId] of Object.entries(runningRequestsRef.current)) {
      if (!requestId) continue;
      activeRunKeys.add(`${taskId}:${requestId}`);
      protectedTaskIds.add(taskId);
    }
    for (const taskId of pendingFinishedRunsRef.current.keys()) {
      protectedTaskIds.add(taskId);
    }
    const isProtectedKey = (key: string) =>
      activeRunKeys.has(key) || (liveTurnListenersRef.current.get(key)?.size ?? 0) > 0;

    for (const key of Array.from(liveProgressMapRef.current.keys())) {
      if (!isProtectedKey(key)) liveProgressMapRef.current.delete(key);
    }
    for (const key of Array.from(liveToolsMapRef.current.keys())) {
      if (!isProtectedKey(key)) liveToolsMapRef.current.delete(key);
    }
    for (const key of Array.from(liveTurnSnapshotsRef.current.keys())) {
      if (!isProtectedKey(key)) liveTurnSnapshotsRef.current.delete(key);
    }
    for (const taskId of Object.keys(streamBufferRef.current)) {
      if (!protectedTaskIds.has(taskId)) {
        const entry = streamBufferRef.current[taskId];
        if (entry) streamDirtyKeysRef.current.delete(`${taskId}:${entry.requestId}`);
        delete streamBufferRef.current[taskId];
      }
    }
    if (tasksHydratedRef.current) {
      for (const taskId of Array.from(observedRuns.current.keys())) {
        if (!protectedTaskIds.has(taskId) && taskId !== activeTaskIdRef.current) {
          observedRuns.current.delete(taskId);
        }
      }
    }
  }, []);

  const liveTurnStore = useMemo<LiveTurnOverlayStore>(() => ({
    subscribe(key: string, listener: () => void) {
      let set = liveTurnListenersRef.current.get(key);
      if (!set) {
        set = new Set();
        liveTurnListenersRef.current.set(key, set);
      }
      set.add(listener);
      return () => {
        const current = liveTurnListenersRef.current.get(key);
        if (!current) return;
        current.delete(listener);
        if (current.size === 0) liveTurnListenersRef.current.delete(key);
      };
    },
    getSnapshot(key: string) {
      return liveTurnSnapshotsRef.current.get(key);
    },
  }), []);

  const streamDirtyKeysRef = useRef<Set<string>>(new Set());

  const flushStreamBatch = useCallback(() => {
    if (streamRafRef.current !== null) {
      cancelAnimationFrame(streamRafRef.current);
      clearTimeout(streamRafRef.current);
      streamRafRef.current = null;
    }
    lastStreamFlushTimeRef.current = performance.now();
    if (!streamDirtyKeysRef.current.size) return;
    const dirty = [...streamDirtyKeysRef.current];
    streamDirtyKeysRef.current.clear();
    for (const key of dirty) notifyLiveTurn(key);
  }, [notifyLiveTurn]);

  const progressBufferRef = useRef<Map<string, { taskId: string; requestId: string; progressId: string; progressKind: AgentProgressActivity["category"]; textDelta: string; providerId?: string; providerLabel?: string; modelId?: string }>>(new Map());
  const progressRafRef = useRef<number | null>(null);
  const lastProgressFlushTimeRef = useRef<number>(0);

  const flushProgressBatch = useCallback(() => {
    if (progressRafRef.current !== null) {
      cancelAnimationFrame(progressRafRef.current);
      clearTimeout(progressRafRef.current);
      progressRafRef.current = null;
    }
    lastProgressFlushTimeRef.current = performance.now();
    if (!progressBufferRef.current.size) return;
    const pendingUpdates = new Map(progressBufferRef.current);
    progressBufferRef.current.clear();

    const designUpdates: typeof pendingUpdates = new Map();
    const touchedLiveKeys = new Set<string>();
    const now = Date.now();
    for (const [entryKey, item] of pendingUpdates.entries()) {
      if (item.progressId === 'website-design-options') {
        designUpdates.set(entryKey, item);
        continue;
      }
      const turnKey = `${item.taskId}:${item.requestId}`;
      const existingBucket = liveProgressMapRef.current.get(turnKey) ?? {};
      const prevEntry = existingBucket[item.progressId];
      const startedAt = prevEntry?.progress.startedAt ?? now;
      const nextDelta = `${prevEntry?.textDelta ?? ""}${item.textDelta}`.slice(0, 16000);
      const nextProgress: AgentProgressActivity = {
        kind: "progress",
        id: item.progressId,
        category: item.progressKind,
        text: nextDelta,
        providerId: item.providerId ?? prevEntry?.progress.providerId ?? "provider",
        providerLabel: item.providerLabel ?? prevEntry?.progress.providerLabel ?? "Provider",
        modelId: item.modelId ?? prevEntry?.progress.modelId ?? "",
        status: "running",
        startedAt,
        durationMs: prevEntry?.progress.durationMs,
      };
      liveProgressMapRef.current.set(turnKey, {
        ...existingBucket,
        [item.progressId]: { progress: nextProgress, textDelta: nextDelta },
      });
      touchedLiveKeys.add(turnKey);
    }

    for (const turnKey of touchedLiveKeys) notifyLiveTurn(turnKey);

    if (!designUpdates.size) return;
    startTransition(() => {
      setTasks(current => current.map(task => {
        let taskMatched = false;
        for (const item of designUpdates.values()) {
          if (item.taskId === task.id) { taskMatched = true; break; }
        }
        if (!taskMatched) return task;
        return {
          ...task,
          turns: task.turns.map(turn => {
            const matching = Array.from(designUpdates.values()).filter(p => p.taskId === task.id && p.requestId === turn.id);
            if (!matching.length) return turn;
            let activity = turn.activity ?? [];
            for (const item of matching) {
              const index = activity.findIndex(act => typeof act !== "string" && act.kind === "progress" && act.id === item.progressId);
              const existing = index >= 0 ? activity[index] as AgentProgressActivity : null;
              const startedAt = existing?.startedAt ?? Date.now();
              const text = `${existing?.text ?? ""}${item.textDelta}`.slice(0, 66000);
              const progress: AgentProgressActivity = {
                kind: "progress", id: item.progressId, category: item.progressKind, text,
                providerId: item.providerId ?? existing?.providerId ?? "provider",
                providerLabel: item.providerLabel ?? existing?.providerLabel ?? "Provider",
                modelId: item.modelId ?? existing?.modelId ?? "",
                status: "running", startedAt,
                durationMs: existing?.durationMs,
              };
              activity = replaceActivityItem(activity, index, progress);
            }
            return { ...turn, activity };
          })
        };
      }));
    });
  }, [notifyLiveTurn]);

  const takeLiveTurnProgress = useCallback((taskId: string, requestId: string, progressId?: string): LiveProgressOverlayEntry[] => {
    const turnKey = `${taskId}:${requestId}`;
    const bucket = liveProgressMapRef.current.get(turnKey);
    if (!bucket) return [];
    if (progressId !== undefined) {
      const hit = bucket[progressId];
      if (!hit) return [];
      const rest = { ...bucket };
      delete rest[progressId];
      if (Object.keys(rest).length) liveProgressMapRef.current.set(turnKey, rest);
      else liveProgressMapRef.current.delete(turnKey);
      notifyLiveTurn(turnKey);
      return [hit];
    }
    const entries = Object.values(bucket);
    liveProgressMapRef.current.delete(turnKey);
    notifyLiveTurn(turnKey);
    return entries;
  }, [notifyLiveTurn]);

  const toolUpdateBufferRef = useRef<Map<string, { taskId: string; requestId: string; callId: string; patch: Partial<AgentToolActivity> }>>(new Map());
  const toolUpdateRafRef = useRef<number | null>(null);
  const lastToolUpdateFlushRef = useRef<number>(0);

  const flushToolUpdateBatch = useCallback(() => {
    if (toolUpdateRafRef.current !== null) {
      cancelAnimationFrame(toolUpdateRafRef.current);
      clearTimeout(toolUpdateRafRef.current);
      toolUpdateRafRef.current = null;
    }
    lastToolUpdateFlushRef.current = performance.now();
    if (!toolUpdateBufferRef.current.size) return;
    const pending = Array.from(toolUpdateBufferRef.current.values());
    toolUpdateBufferRef.current.clear();
    const touchedKeys = new Set<string>();
    for (const item of pending) {
      const turnKey = `${item.taskId}:${item.requestId}`;
      const bucket = liveToolsMapRef.current.get(turnKey) ?? {};
      const prev = bucket[item.callId] ?? {};
      liveToolsMapRef.current.set(turnKey, {
        ...bucket,
        [item.callId]: { ...prev, ...item.patch },
      });
      touchedKeys.add(turnKey);
    }
    for (const turnKey of touchedKeys) notifyLiveTurn(turnKey);
  }, [notifyLiveTurn]);

  const clearLiveTool = useCallback((taskId: string, requestId: string, callId?: string) => {
    const turnKey = `${taskId}:${requestId}`;
    if (callId !== undefined) {
      toolUpdateBufferRef.current.delete(`${turnKey}:${callId}`);
      const bucket = liveToolsMapRef.current.get(turnKey);
      if (bucket && bucket[callId]) {
        const rest = { ...bucket };
        delete rest[callId];
        if (Object.keys(rest).length) liveToolsMapRef.current.set(turnKey, rest);
        else liveToolsMapRef.current.delete(turnKey);
        notifyLiveTurn(turnKey);
      }
      return;
    }
    for (const k of [...toolUpdateBufferRef.current.keys()]) {
      if (k.startsWith(`${turnKey}:`)) toolUpdateBufferRef.current.delete(k);
    }
    if (liveToolsMapRef.current.has(turnKey)) {
      liveToolsMapRef.current.delete(turnKey);
      notifyLiveTurn(turnKey);
    }
  }, [notifyLiveTurn]);

  const toolBufferRef = useRef<Map<string, {
    taskId: string;
    requestId: string;
    callId: string;
    name: string;
    detail: string;
    input?: unknown;
    startedAt?: number;
    durationMs?: number;
    evidenceId?: string;
    output?: string;
    failed?: boolean;
    truncated?: boolean;
    reviewImages?: Array<{ id: string; name: string; mime: "image/png" | "image/jpeg" | "image/webp" }>;
    phase: "started" | "update" | "completed";
  }>>(new Map());
  const toolRafRef = useRef<number | null>(null);
  const lastToolFlushTimeRef = useRef<number>(0);

  const applyToolUpdates = useCallback((updates: Map<string, {
    taskId: string;
    requestId: string;
    callId: string;
    name: string;
    detail: string;
    input?: unknown;
    startedAt?: number;
    durationMs?: number;
    evidenceId?: string;
    output?: string;
    failed?: boolean;
    truncated?: boolean;
    reviewImages?: Array<{ id: string; name: string; mime: "image/png" | "image/jpeg" | "image/webp" }>;
    phase: "started" | "update" | "completed";
  }>) => {
    if (!updates.size) return;
    startTransition(() => {
      setTasks(current => current.map(task => {
        let taskMatched = false;
        for (const item of updates.values()) {
          if (item.taskId === task.id) { taskMatched = true; break; }
        }
        if (!taskMatched) return task;
        return {
          ...task,
          turns: task.turns.map(turn => {
            const matching = Array.from(updates.values()).filter(p => p.taskId === task.id && p.requestId === turn.id);
            if (!matching.length) return turn;
            let activity = turn.activity ?? [];
            for (const event of matching) {
              const existing = activity.findIndex(item => typeof item !== "string" && item.id === event.callId);
              const previousTool = existing >= 0 && typeof activity[existing] !== "string" ? activity[existing] as AgentToolActivity : undefined;
              const isEdit = isEditTool(event.name);
              const toolInput = event.input !== undefined
                ? (isEdit
                    ? (typeof event.input === "string" ? event.input : JSON.stringify(event.input, null, 2))
                    : (compactActivityText(event.input, 8_000) ?? ""))
                : (previousTool?.input ?? "");
              const tool: AgentToolActivity = {
                kind: "tool",
                id: event.callId,
                name: event.name,
                detail: event.detail ?? previousTool?.detail ?? "",
                input: toolInput,
                startedAt: event.startedAt ?? previousTool?.startedAt ?? Date.now(),
                durationMs: event.durationMs ?? previousTool?.durationMs,
                taskId: event.taskId,
                requestId: event.requestId,
                evidenceId: event.evidenceId ?? previousTool?.evidenceId,
                output: event.output !== undefined ? event.output : previousTool?.output,
                failed: event.failed ?? previousTool?.failed,
                truncated: event.truncated ?? previousTool?.truncated,
                reviewImages: event.reviewImages ?? previousTool?.reviewImages,
                status: event.phase === "completed" ? "completed" : "running",
              };
              activity = replaceActivityItem(activity, existing, { ...(existing >= 0 ? activity[existing] as AgentToolActivity : {} as AgentToolActivity), ...tool } as AgentToolActivity);
            }
            return { ...turn, activity };
          })
        };
      }));
    });
  }, []);

  const flushToolBatch = useCallback(() => {
    if (toolRafRef.current !== null) {
      cancelAnimationFrame(toolRafRef.current);
      clearTimeout(toolRafRef.current);
      toolRafRef.current = null;
    }
    lastToolFlushTimeRef.current = performance.now();
    if (!toolBufferRef.current.size) return;
    const pending = new Map(toolBufferRef.current);
    toolBufferRef.current.clear();
    applyToolUpdates(pending);
  }, [applyToolUpdates]);

  const activityBufferRef = useRef<Array<{ taskId: string; requestId: string; message: string }>>([]);
  const activityRafRef = useRef<number | null>(null);
  const lastActivityFlushTimeRef = useRef<number>(0);

  const flushActivityBatch = useCallback(() => {
    if (activityRafRef.current !== null) {
      cancelAnimationFrame(activityRafRef.current);
      clearTimeout(activityRafRef.current);
      activityRafRef.current = null;
    }
    lastActivityFlushTimeRef.current = performance.now();
    if (!activityBufferRef.current.length) return;
    const pending = [...activityBufferRef.current];
    activityBufferRef.current = [];

    startTransition(() => {
      setTasks(current => current.map(task => {
        const taskMessages = pending.filter(item => item.taskId === task.id);
        if (!taskMessages.length) return task;
        return {
          ...task,
          turns: task.turns.map(turn => {
            const turnMessages = taskMessages.filter(item => item.requestId === turn.id);
            if (!turnMessages.length) return turn;
            // One array copy for the whole batch, no re-scan of existing rows.
            const activity = appendActivityItems(turn.activity, turnMessages.map(item => item.message));
            return { ...turn, activity };
          })
        };
      }));
    });
  }, []);

  const clearStreamForTask = useCallback((taskId: string, requestId?: string) => {
    const existing = streamBufferRef.current[taskId];
    if (existing) {
      if (!requestId || existing.requestId === requestId) {
        delete streamBufferRef.current[taskId];
        const key = `${taskId}:${existing.requestId}`;
        streamDirtyKeysRef.current.delete(key);
        notifyLiveTurn(key);
      }
    } else if (requestId) {
      const key = `${taskId}:${requestId}`;
      streamDirtyKeysRef.current.delete(key);
      notifyLiveTurn(key);
    }
    if (streamRafRef.current !== null) {
      cancelAnimationFrame(streamRafRef.current);
      clearTimeout(streamRafRef.current);
      streamRafRef.current = null;
    }
    flushProgressBatch();
    flushToolUpdateBatch();
    flushToolBatch();
    flushActivityBatch();
  }, [flushProgressBatch, flushToolUpdateBatch, flushToolBatch, flushActivityBatch, notifyLiveTurn]);
  const suppressStreamForTask = useCallback((taskId: string, requestId: string) => {
    const key = streamKey(taskId, requestId);
    if (streamSuppressedRef.current.has(key)) return;
    streamSuppressedRef.current.add(key);
    clearStreamForTask(taskId, requestId);
  }, [clearStreamForTask]);

  const beginRun = (taskId: string, requestId: string) => {
    runningRequestsRef.current = { ...runningRequestsRef.current, [taskId]: requestId };
    setRunningRequests(runningRequestsRef.current);
    streamSuppressedRef.current.delete(streamKey(taskId, requestId));
    clearStreamForTask(taskId);
  };
  const endRun = (taskId: string, requestId: string) => {
    if (runningRequestsRef.current[taskId] !== requestId) return;
    flushProgressBatch();
    flushToolUpdateBatch();
    flushToolBatch();
    flushActivityBatch();
    const unmerged = takeLiveTurnProgress(taskId, requestId);
    clearLiveTool(taskId, requestId);
    if (unmerged.length) {
      setTasks(current => current.map(task => task.id !== taskId ? task : {
        ...task,
        turns: task.turns.map(turn => turn.id !== requestId ? turn : {
          ...turn,
          activity: finishActivity(mergeProgressActivity(turn.activity ?? [], unmerged)),
        }),
      }));
    }
    const next = { ...runningRequestsRef.current }; delete next[taskId];
    runningRequestsRef.current = next; setRunningRequests(next);
    sendingRef.current.delete(taskId);
    streamSuppressedRef.current.delete(streamKey(taskId, requestId));
    clearStreamForTask(taskId, requestId);
    pruneInactiveLiveOverlays();
    setApprovals(current => current.filter(item => item.taskId !== taskId || item.requestId !== requestId));
    setQuestions(current => { const next = { ...current }; delete next[taskId]; return next; });
  };
  const [taskQueues, setTaskQueues] = useState<Record<string, QueuedMessage[]>>({});
  const taskQueuesRef = useRef<Record<string, QueuedMessage[]>>({});
  taskQueuesRef.current = taskQueues;
  const [queueMenuId, setQueueMenuId] = useState<string | null>(null);
  const [changesOpen, setChangesOpen] = useState(false);
  const [checkpointsRequest, setCheckpointsRequest] = useState(0);
  const [workspaceRevision, setWorkspaceRevision] = useState(0);
  const [filePreview, setFilePreview] = useState<{ taskId: string; file: string } | null>(null);
  const [codeFocusTarget, setCodeFocusTarget] = useState<(FileReadTarget & { taskId: string; revision: number }) | null>(null);
  const [designOptionsPreview, setDesignOptionsPreview] = useState<{ taskId: string; turnId?: string; choices: DesignOptionsPresentationResult; option: "A" | "B" } | null>(null);
  const [, setDesignOptionsPreviewRevision] = useState(0);
  const [livePreviewDirectory, setLivePreviewDirectory] = useState<string | undefined>(undefined);
  const [livePreviewUrl, setLivePreviewUrl] = useState<string | undefined>(undefined);
  const [nativeBrowserOpen, setNativeBrowserOpen] = useState(false);
  const [nativeBrowserInitialUrl, setNativeBrowserInitialUrl] = useState<string | undefined>(undefined);
  const suppressBrowserAutoOpenUntilRef = useRef(0);
  const [terminalOpen, setTerminalOpen] = useState(false);
  const [openTerminalIds, setOpenTerminalIds] = useState<string[]>([]);
  const [activeTerminalId, setActiveTerminalId] = useState<string | null>(null);
  const [liveTerminalSeeds, setLiveTerminalSeeds] = useState<Record<string, ShellCommandItem>>({});
  const dismissedTerminalIdsRef = useRef<Set<string>>(new Set());
  const openTerminalIdsRef = useRef<string[]>([]);
  openTerminalIdsRef.current = openTerminalIds;
  const terminalOpenRef = useRef(terminalOpen);
  terminalOpenRef.current = terminalOpen;
  const viewerOpenRef = useRef(false);
  const [stoppedCommandIds, setStoppedCommandIds] = useState<Set<string>>(() => {
    try {
      const saved = localStorage.getItem("orvix.stoppedCommandIds");
      return saved ? new Set(JSON.parse(saved)) : new Set();
    } catch {
      return new Set();
    }
  });
  const [stoppedServerUrls, setStoppedServerUrls] = useState<Set<string>>(() => new Set());
  const [liveEngineProcesses, setLiveEngineProcesses] = useState<BackgroundCommandItem[]>([]);

  // Clear legacy poisoned orvix.stoppedPreviewUrls on mount
  useEffect(() => {
    try { localStorage.removeItem("orvix.stoppedPreviewUrls"); } catch {}
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem("orvix.stoppedCommandIds", JSON.stringify([...stoppedCommandIds]));
    } catch {}
  }, [stoppedCommandIds]);

  useEffect(() => {
    if (!activeTaskId || !tasksHydrated || !visible) return;
    let cancelled = false;
    const syncProcesses = async () => {
      if (document.hidden) return;
      if (!window.orvixDesktop?.getActiveBackgroundProcesses) return;
      try {
        const procs = await window.orvixDesktop.getActiveBackgroundProcesses(activeTaskId);
        if (!cancelled && Array.isArray(procs)) {
          const next = procs as BackgroundCommandItem[];
          setLiveEngineProcesses(current => sameBackgroundProcesses(current, next) ? current : next);
        }
      } catch {}
    };
    void syncProcesses();
    const onVisibility = () => {
      if (!document.hidden) void syncProcesses();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [activeTaskId, tasksHydrated, visible]);
  useEffect(() => {
    setFilePreview(null);
    setDesignOptionsPreview(null);
    setLivePreviewDirectory(undefined);
    setLivePreviewUrl(undefined);
    setNativeBrowserOpen(false);
    setNativeBrowserInitialUrl(undefined);
    setTerminalOpen(false);
    setOpenTerminalIds([]);
    setActiveTerminalId(null);
    setLiveTerminalSeeds({});
    dismissedTerminalIdsRef.current.clear();
    setChangesMinimized(false);
    setChangesMaximized(false);
  }, [activeTaskId]);

  const openNativeBrowser = useCallback((url?: string) => {
    setNativeBrowserInitialUrl(url);
    setNativeBrowserOpen(true);
    setTerminalOpen(false);
    setChangesOpen(true);
    setScorecardOpen(false);
    setMemoryOpen(false);
    setChangesMinimized(false);
  }, []);
  const openLiveInBrowser = useCallback(async (directory?: string, url?: string) => {
    if (directory !== undefined) setLivePreviewDirectory(directory);
    if (url) {
      setStoppedServerUrls(prev => {
        if (!prev.has(url)) return prev;
        const next = new Set(prev);
        next.delete(url);
        return next;
      });
      if (await isUrlAlive(url)) {
        setLivePreviewUrl(url);
        openNativeBrowser(url);
        return;
      }
    }
    const taskId = activeTaskIdRef.current;
    if (taskId && window.orvixDesktop?.startWorkspacePreview) {
      try {
        const res = await window.orvixDesktop.startWorkspacePreview(taskId, directory);
        if (res?.url) {
          setLivePreviewUrl(res.url);
          if (res.directory) setLivePreviewDirectory(res.directory);
          openNativeBrowser(res.url);
          return;
        }
      } catch {}
    }
    if (url) {
      setLivePreviewUrl(url);
      openNativeBrowser(url);
    } else {
      openNativeBrowser();
    }
  }, [openNativeBrowser]);
  const handleOpenLivePreview = useCallback((directory?: string, url?: string) => {
    void openLiveInBrowser(directory, url);
  }, [openLiveInBrowser]);
  const toggleNativeBrowser = () => {
    if (nativeBrowserOpen) {
      setNativeBrowserOpen(false);
    } else {
      openNativeBrowser(livePreviewUrl);
    }
  };
  useEffect(() => {
    // Task switching hides the native browser for the previous session but
    // keeps its tabs and partition alive for when the user returns.
    const setForeground = window.orvixDesktop?.browserSetForeground;
    if (!setForeground) return;
    void setForeground({ taskId: activeTaskId || "default" }).catch(() => {});
  }, [activeTaskId]);
  useEffect(() => {
    if (visible) return;
    const taskId = activeTaskIdRef.current || "default";
    void window.orvixDesktop?.browserSetVisible?.({ taskId, visible: false }).catch(() => {});
  }, [visible]);
  useEffect(() => {
    const subscribe = window.orvixDesktop?.onBrowserState;
    if (!subscribe) return;
    return subscribe(state => {
      if (!visible || !state?.agentActivated || !state?.visible || state.taskId !== (activeTaskId || "default") || !state.tabs?.length || nativeBrowserOpen) return;
      if (Date.now() < suppressBrowserAutoOpenUntilRef.current) return;
      openNativeBrowser();
    });
  }, [activeTaskId, nativeBrowserOpen, openNativeBrowser, visible]);
  const [changesDock, setChangesDock] = useState<"left" | "right">(() => localStorage.getItem("orvix.agentChangesDock") === "left" ? "left" : "right");
  const [changesWidth, setChangesWidth] = useState(() => {
    const saved = Number(localStorage.getItem("orvix.agentChangesWidth"));
    return Number.isFinite(saved) && saved >= 280 ? Math.min(saved, 800) : 560;
  });
  const [changesMinimized, setChangesMinimized] = useState(false);
  const [changesMaximized, setChangesMaximized] = useState(false);
  const preCollapseChangesWidthRef = useRef<number>(560);
  const [reviewTurnId, setReviewTurnId] = useState<string | null>(null);
  const [reviewFile, setReviewFile] = useState<string | null>(null);
  const [changes, setChanges] = useState<Change[]>([]);
  const changesRef = useRef<Change[]>(changes);
  changesRef.current = changes;
  const [turnChanges, setTurnChanges] = useState<Change[]>([]);
  void turnChanges;
  void setTurnChanges;
  const [workspaces, setWorkspaces] = useState<string[]>([]);
  workspacesRef.current = workspaces;
  const [workspaceTaskId, setWorkspaceTaskId] = useState<string | null>(null);
  const [settingsTaskId, setSettingsTaskId] = useState<string | null>(null);
  const [contexts, setContexts] = useState<Record<string, ContextUsage>>(readAgentContextUsage);
  const contextUsage = activeTaskId ? contexts[activeTaskId] ?? null : null;
  const contextTokens = contextUsage
    ? contextUsage.contextSource === 'provider' && contextUsage.lastInputTokens && contextUsage.lastInputTokens > 0
      ? contextUsage.lastInputTokens : contextUsage.estimatedTokens
    : null;
  const contextBudget = contextUsage?.budgetTokens && contextUsage.budgetTokens > 0 ? contextUsage.budgetTokens : 200000;
  const rawContextPercent = contextTokens && contextTokens > 0 ? contextTokens / contextBudget * 100 : null;
  const contextReported = contextUsage?.contextSource === 'provider'
    || contextUsage?.contextSource === undefined && !!contextUsage?.lastInputTokens && contextUsage.lastInputTokens > 0;
  const contextPercent = rawContextPercent === null ? '—'
    : `${!contextReported || contextUsage?.budgetSource === 'fallback' ? '~' : ''}${rawContextPercent > 0 && rawContextPercent < 1 ? '<1%' : `${Math.round(rawContextPercent)}%`}`;
  const contextTooltip = contextUsage && contextTokens !== null
    ? `${contextReported ? 'Provider-reported' : contextUsage.estimateBasis === 'saved-chat' ? 'Saved-chat estimate' : 'Engine-history estimate'} ${contextTokens.toLocaleString()} tokens of ${contextBudget.toLocaleString()} ${contextUsage.budgetSource === 'fallback' || !contextUsage.budgetSource ? 'assumed' : 'model'} context${contextUsage.estimateBasis === 'saved-chat' ? ' · excludes hidden system and tool context' : ''}${contextUsage.measuredAt ? ` · updated ${formatDateTime(contextUsage.measuredAt)}` : ''}`
    : 'Context usage will appear after the first context measurement for this session.';
  const setContextUsage = (taskId: string | null, value: ContextUsage | null) => {
    if (!value || !taskId) return;
    const lastInputTokens = Number.isFinite(value.lastInputTokens) && value.lastInputTokens! > 0 ? Math.floor(value.lastInputTokens!) : null;
    setContexts(current => ({ ...current, [taskId]: {
      ...value,
      estimatedTokens: Number.isFinite(value.estimatedTokens) && value.estimatedTokens > 0 ? Math.floor(value.estimatedTokens) : Math.ceil(Math.max(0, value.historyBytes) / 4),
      budgetTokens: Number.isFinite(value.budgetTokens) && value.budgetTokens! > 0 ? Math.floor(value.budgetTokens!) : 200000,
      lastInputTokens,
      contextSource: value.contextSource === 'provider' && lastInputTokens !== null ? 'provider' : 'estimate',
      measuredAt: Number.isFinite(value.measuredAt) ? value.measuredAt : Date.now(),
    } }));
  };
  useDeferredStorage(CONTEXT_USAGE_STORAGE_KEY, contexts, 500, current => {
    const newest = Object.entries(current).sort((a, b) => (b[1].measuredAt ?? 0) - (a[1].measuredAt ?? 0)).slice(0, 100);
    return JSON.stringify(Object.fromEntries(newest));
  });
  const [checkpoint, setCheckpoint] = useState<Awaited<ReturnType<NonNullable<Window["orvixDesktop"]>["getAgentCheckpoint"]>>>(null);
  const [taskMemory, setTaskMemory] = useState<AgentTaskMemory | null>(null);
  const [scorecardOpen, setScorecardOpen] = useState(false);
  const [scorecardTabOpen, setScorecardTabOpen] = useState(true);
  const [memoryOpen, setMemoryOpen] = useState(false);
  const [memoryTabOpen, setMemoryTabOpen] = useState(true);
  const [rewindDialogState, setRewindDialogState] = useState<{ open: boolean; initialTurnId: string | null }>({ open: false, initialTurnId: null });
  const [restoredDraft, setRestoredDraft] = useState<{ taskId: string | null; prompt: string; files: File[]; seq: number } | null>(null);
  const restoredDraftSeqRef = useRef(0);
  const [approvals, setApprovals] = useState<AgentApprovalRequest[]>([]);
  const removedApprovals = useRef(new Set<string>());
  const approval = approvals.find(item => item.taskId === activeTaskId) ?? null;
  const [questions, setQuestions] = useState<Record<string, string>>({});
  const dismissApproval = (id: string) => { removedApprovals.current.add(id); setApprovals(current => current.filter(item => item.approvalId !== id)); };
  const composerHandleRef = useRef<AgentComposerHandle>(null);
  const [isDraggingPageFiles, setIsDraggingPageFiles] = useState(false);
  const pageDragDepthRef = useRef(0);
  useEffect(() => {
    const reset = () => {
      pageDragDepthRef.current = 0;
      setIsDraggingPageFiles(false);
    };
    window.addEventListener('dragend', reset);
    window.addEventListener('drop', reset);
    return () => {
      window.removeEventListener('dragend', reset);
      window.removeEventListener('drop', reset);
    };
  }, []);
  const providerBarHandleRef = useRef<AgentProviderBarHandle>(null);
  const threadScrollRef = useRef<HTMLDivElement>(null);
  const threadInnerRef = useRef<HTMLDivElement>(null);
  const dashboardRef = useRef<HTMLDivElement>(null);
  const sendingRef = useRef(new Set<string>());
  const activeTaskIdRef = useRef(activeTaskId);
  const serverModelIdRef = useRef(selectedOpenCodeModelId);
  serverModelIdRef.current = selectedOpenCodeModelId;
  const seenEventSeqsRef = useRef(new Set<number>());

  useEffect(() => {
    if (!visible) { onServerStatus(null); return; }
    if (!window.orvixDesktop?.getAgentWorkers) {
      onServerStatus({ taskId: activeTaskId ?? '', state: 'offline', idleMs: 120000, idleExpiresAt: null });
      return;
    }
    let active = true, inFlight = false;
    const poll = async () => {
      const bridge = window.orvixDesktop;
      if (!bridge?.getAgentWorkers || inFlight) return;
      inFlight = true;
      try {
        const snapshot = await bridge.getAgentWorkers();
        if (!active) return;
        const worker = activeTaskId ? snapshot.workers?.[activeTaskId] : undefined;
        const activeRequestId = activeTaskId ? runningRequestsRef.current[activeTaskId] : undefined;
        const activeTurn = activeRequestId
          ? tasksRef.current.find(task => task.id === activeTaskId)?.turns.find(turn => turn.id === activeRequestId)
          : undefined;
        // The titlebar describes this task's OpenCode server, regardless of the composer provider.
        const activeOpenCodeRun = activeTurn?.provider === 'OpenCode' && (activeTurn?.modelId ? activeTurn.modelId.startsWith('opencode/') : false);
        onServerStatus({ taskId: activeTaskId ?? '', state: resolveAgentServerState(worker, activeOpenCodeRun),
          prepared: worker?.prepared && worker.preparedModelId === serverModelIdRef.current,
          responseState: activeOpenCodeRun && worker?.running ? (activeTurn?.reply || activeTurn?.activity?.some(item => typeof item !== 'string' && (item.kind === 'tool' || item.kind === 'progress' && item.category !== 'waiting' && item.text)) ? 'working' : 'waiting') : undefined,
          idleMs: worker?.idleMs ?? 120000, idleExpiresAt: worker?.running ? worker.idleExpiresAt ?? null : null });
      } catch {
        if (active) onServerStatus({ taskId: activeTaskId ?? '', state: 'checking', idleMs: 120000, idleExpiresAt: null });
      } finally { inFlight = false; }
    };
    onServerStatus({ taskId: activeTaskId ?? '', state: 'checking', idleMs: 120000, idleExpiresAt: null });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const scheduleNextPoll = () => {
      if (timer) clearTimeout(timer);
      if (document.hidden || !active) return;
      const isTaskRunning = Boolean(activeTaskId && runningRequestsRef.current[activeTaskId]);
      const delay = isTaskRunning ? 4000 : 1500;
      timer = setTimeout(async () => {
        if (!document.hidden && active) {
          await poll();
        }
        scheduleNextPoll();
      }, delay);
    };
    const syncVisibility = () => {
      if (timer) clearTimeout(timer);
      timer = undefined;
      if (document.hidden) return;
      void poll();
      scheduleNextPoll();
    };
    document.addEventListener('visibilitychange', syncVisibility);
    syncVisibility();
    return () => { active = false; if (timer) clearTimeout(timer); document.removeEventListener('visibilitychange', syncVisibility); onServerStatus(null); };
  }, [activeTaskId, visible, onServerStatus]);

  const preparationDirectory = workspaces.at(-1);
  // Support check placed before the prepare effect (used in its dependency list).
  const prepTempSupported = modelSupportsTemperature(provider, ALL_OPEN_CODE_MODELS.find(model => model.id === selectedOpenCodeModelId));
  useEffect(() => {
    if (!visible || !activeTaskId || workspaceTaskId !== activeTaskId || settingsTaskId !== activeTaskId || provider !== 'OpenCode' || !selectedOpenCodeModelId.startsWith('opencode/') || !openCodeKeepAlive) return;
    let active = true;
    let idleTimer: ReturnType<typeof setTimeout> | undefined;

    const doPrepare = () => {
      if (!active) return;
      void window.orvixDesktop?.prepareAgentWorker?.(activeTaskId, preparationDirectory, selectedOpenCodeModelId, prepTempSupported ? modelTemperatureRef.current : undefined).catch(error => {
        if (active) setNotice(error instanceof Error ? error.message : 'Could not prepare the OpenCode task server.');
      });
    };

    if (composerActive) {
      doPrepare();
    } else {
      idleTimer = setTimeout(doPrepare, 3500);
    }

    return () => {
      active = false;
      if (idleTimer) clearTimeout(idleTimer);
    };
  }, [activeTaskId, visible, provider, openCodeKeepAlive, workspaceTaskId, settingsTaskId, preparationDirectory, selectedOpenCodeModelId, composerActive, prepTempSupported]);

  const prepareWorkerNow = useCallback(() => {
    if (
      activeTaskId &&
      openCodeKeepAlive &&
      provider === 'OpenCode' &&
      selectedOpenCodeModelId.startsWith('opencode/') &&
      workspaceTaskId === activeTaskId &&
      settingsTaskId === activeTaskId
    ) {
      void window.orvixDesktop?.prepareAgentWorker?.(
        activeTaskId,
        preparationDirectory,
        selectedOpenCodeModelId,
        prepTempSupported ? modelTemperatureRef.current : undefined,
      ).catch(() => {});
    }
  }, [activeTaskId, openCodeKeepAlive, provider, selectedOpenCodeModelId, workspaceTaskId, settingsTaskId, preparationDirectory, prepTempSupported]);

  const activeTask = tasks.find(task => task.id === activeTaskId);
  const activeTaskTurnsCount = activeTask?.turns.length ?? 0;
  const activeTaskLastTurn = activeTask?.turns.at(-1);
  const activeTaskModelKey = activeTask?.modelId ?? activeTaskLastTurn?.modelId;
  const activeTaskLastTurnId = activeTaskLastTurn?.id;
  const activeTaskLastTurnStatus = activeTaskLastTurn?.status;
  const activeTaskLastTurnReplyLen = activeTaskLastTurn?.reply?.length ?? 0;
  useEffect(() => {
    const currentTask = activeTaskId ? tasksRef.current.find(task => task.id === activeTaskId) : undefined;
    if (!activeTaskId || !currentTask?.turns.length) return;
    const taskModelId = activeTaskModelKey;
    const existing = contexts[activeTaskId];
    const sameModel = !taskModelId || !existing?.modelId || existing.modelId === taskModelId;
    const modelContextLimit = taskModelId?.startsWith('kilo/')
      ? kiloCatalog.models.find(model => model.id === taskModelId)?.contextLength ?? undefined
      : apiModelFor(taskModelId)?.contextLength ?? openCodeCatalog.models.find(model => model.id === taskModelId)?.contextLength ?? GO_MODELS.find(model => model.id === taskModelId)?.contextLength ?? undefined;
    if (existing && sameModel && existing.contextSource === 'provider' && existing.lastInputTokens) {
      // A provider-reported measurement is the source of truth for this model.
      // Do not replace it with the much smaller saved-chat estimate just because
      // the turn list changed; the engine will publish a fresh measurement when
      // the next request starts.
      if (!modelContextLimit || existing.budgetTokens === modelContextLimit) return;
      setContexts(current => {
        const prev = current[activeTaskId];
        if (!prev || prev.contextSource !== 'provider' || !prev.lastInputTokens) return current;
        return { ...current, [activeTaskId]: {
          ...prev, budgetTokens: modelContextLimit, budgetSource: 'model', measuredAt: Date.now(),
        } };
      });
      return;
    }
    if (existing && sameModel && existing.historyBytes && (!modelContextLimit || existing.budgetSource === 'model')) {
      return;
    }
    if (existing && sameModel && existing.estimateBasis === 'engine-history') {
      return;
    }
    const savedMessages = contextMessages(currentTask.turns);
    const historyBytes = new TextEncoder().encode(JSON.stringify(savedMessages)).byteLength;
    const estimatedTokens = Math.ceil(historyBytes / 4);
    if (!estimatedTokens) return;
    setContexts(current => {
      const prev = current[activeTaskId];
      if (prev && sameModel && prev.contextSource === 'provider' && prev.lastInputTokens) return current;
      if (prev && sameModel && prev.estimateBasis === 'engine-history' && prev.historyBytes >= historyBytes) return current;
      if (prev && sameModel && prev.historyBytes === historyBytes && prev.budgetTokens === (modelContextLimit ?? prev.budgetTokens)) {
        return current;
      }
      return { ...current, [activeTaskId]: {
        historyBytes, estimatedTokens, budgetTokens: modelContextLimit ?? 200000,
        budgetSource: modelContextLimit ? 'model' : 'fallback',
        lastInputTokens: null, contextSource: 'estimate', estimateBasis: 'saved-chat',
        compactions: 0, modelId: taskModelId, measuredAt: Date.now(),
      } };
    });
  }, [activeTaskId, activeTaskModelKey, activeTaskTurnsCount, activeTaskLastTurnId, activeTaskLastTurnStatus, activeTaskLastTurnReplyLen, openCodeCatalog.models, kiloCatalog.models]);
  const selectedOpenCodeModel = ALL_OPEN_CODE_MODELS.find(model => model.id === selectedOpenCodeModelId) ?? { id: selectedOpenCodeModelId, name: 'Unavailable model · choose another', route: 'chat' as const };
  const resolveModelThinking = (
    modelId: string | undefined,
    fallbackPrefs: Record<string, string>,
  ): string | null | undefined => {
    if (!modelId) return undefined;
    if (Object.prototype.hasOwnProperty.call(taskThinkingOverrides, modelId)) {
      return taskThinkingOverrides[modelId];
    }
    if (activeTask?.modelId === modelId && activeTask.thinkingVariant !== undefined) {
      return activeTask.thinkingVariant;
    }
    return fallbackPrefs[modelId];
  };
  const preferredThinkingVariant = resolveModelThinking(selectedOpenCodeModelId, thinkingPreferences);
  const selectedThinkingVariant = preferredThinkingVariant && thinkingVariantsFor(selectedOpenCodeModelId).includes(preferredThinkingVariant) ? preferredThinkingVariant : null;
  const selectedKiloModel = kiloCatalog.models.find(model => model.id === selectedKiloModelId);
  const preferredKiloVariant = resolveModelThinking(selectedKiloModelId, thinkingPreferences);
  const selectedKiloVariant = preferredKiloVariant && selectedKiloModel?.variants[preferredKiloVariant] ? preferredKiloVariant : null;
  const activeModelId = provider === 'Kilo' ? selectedKiloModelId
    : provider in selectedApiModels ? selectedApiModels[provider as ApiProvider] : selectedOpenCodeModelId;
  const activeModel = provider === 'Kilo' ? selectedKiloModel : apiProviderForModel(activeModelId) ? apiModelFor(activeModelId) : selectedOpenCodeModel;
  const selectedApiModel = apiModelFor(activeModelId);
  const selectedApiMenuModelId = selectedApiProvider ? selectedApiModels[selectedApiProvider] : undefined;
  const apiMenuModel = apiModelFor(selectedApiMenuModelId);
  const preferredApiMenuVariant = resolveModelThinking(selectedApiMenuModelId, thinkingPreferences);
  const apiMenuThinkingVariant = preferredApiMenuVariant && apiMenuModel?.variants?.includes(preferredApiMenuVariant) ? preferredApiMenuVariant : null;
  const preferredApiVariant = resolveModelThinking(activeModelId, thinkingPreferences);
  const activeThinkingVariant = provider === 'Kilo' ? selectedKiloVariant : selectedApiModel
    ? preferredApiVariant && selectedApiModel.variants?.includes(preferredApiVariant) ? preferredApiVariant : null : selectedThinkingVariant;
  const activeProviderLabel = provider === 'Kilo' ? selectedKiloModel?.access === 'byok' ? 'Kilo · OpenAI' : 'Kilo Free'
    : provider === 'OpenCode' ? '' : `${provider} API`;
  const tempSupported = modelSupportsTemperature(provider, activeModel);
  const overlayThinkingOverrides = (base: Record<string, string>, prefix: string) => {
    const next = { ...base };
    if (activeTask?.modelId?.startsWith(prefix) && activeTask.thinkingVariant !== undefined) {
      if (activeTask.thinkingVariant) next[activeTask.modelId] = activeTask.thinkingVariant;
      else delete next[activeTask.modelId];
    }
    for (const [id, variant] of Object.entries(taskThinkingOverrides)) {
      if (!id.startsWith(prefix)) continue;
      if (variant) next[id] = variant;
      else delete next[id];
    }
    return next;
  };
  const kiloThinkingPreferences = overlayThinkingOverrides(thinkingPreferences, 'kilo/');
  const turns = activeTask?.turns ?? [];
  const terminalCommands = useMemo(() => {
    const items: ShellCommandItem[] = [];
    const seen = new Set<string>();
    const taskId = activeTask?.id ?? "";
    for (const turn of turns) {
      for (const act of turn.activity ?? []) {
        if (typeof act === "string" || act.kind !== "tool" || !isShellToolName(act.name)) continue;
        if (seen.has(act.id)) continue;
        seen.add(act.id);
        const parsedInput = parseShellInput(act.input, act.detail, act.name);
        items.push({
          callId: act.id,
          taskId: act.taskId ?? taskId,
          turnId: act.requestId ?? turn.id,
          name: act.name,
          command: parsedInput.command,
          directory: parsedInput.directory,
          label: parsedInput.label,
          shortTitle: formatShellShortTitle(parsedInput.command, parsedInput.label, act.name),
          status: act.status,
          startedAt: act.startedAt,
          durationMs: act.durationMs,
          output: act.output,
          failed: act.failed,
          stopped: act.stopped,
          truncated: act.truncated,
          evidenceId: act.evidenceId,
          background: parsedInput.background,
        });
      }
    }
    for (const seed of Object.values(liveTerminalSeeds)) {
      if (seed.taskId !== taskId || seen.has(seed.callId)) continue;
      seen.add(seed.callId);
      items.push(seed);
    }
    return items;
  }, [activeTask?.id, turns, liveTerminalSeeds]);
  const terminalCommandsRef = useRef<ShellCommandItem[]>([]);
  terminalCommandsRef.current = terminalCommands;
  const backgroundCommands = useMemo(() => {
    const list: BackgroundCommandItem[] = [];
    const seenUrls = new Set<string>();
    const seenIds = new Set<string>();

    // 1. Live OS-grounded processes from Electron Main engine
    for (const proc of liveEngineProcesses) {
      if (stoppedCommandIds.has(proc.id)) continue;
      if (proc.url && stoppedServerUrls.has(proc.url)) continue;
      list.push(proc);
      if (proc.url) seenUrls.add(proc.url.toLowerCase());
      seenIds.add(proc.id);
    }

    // 2. Running or historical preview servers / commands from task turns
    for (const turn of turns) {
      const activity = turn.activity ?? [];
      for (const item of activity) {
        if (typeof item === 'string' || item.kind !== 'tool') continue;
        if (stoppedCommandIds.has(item.id) || seenIds.has(item.id)) continue;

        // Currently running terminal or shell commands
        if (["bash", "shell", "execute_command", "run_computer_command", "run_command", "git_status", "verify", "verify_work"].includes(item.name)) {
          if (item.status === 'running') {
            list.push({
              id: item.id,
              name: item.name,
              detail: item.detail,
              status: 'running',
              failed: item.failed,
              output: item.output,
              turnId: turn.id,
            });
            seenIds.add(item.id);
          }
        }

        // Preview server (running or active completed server)
        if (["preview_server", "start_preview_server", "orvix_visual_preview_server", "orvix_visual_start_preview_server"].includes(item.name)) {
          if (item.status === 'running') {
            list.push({
              id: item.id,
              name: item.name,
              detail: item.detail || 'Starting local preview server…',
              status: 'running',
              isServer: true,
              turnId: turn.id,
            });
            seenIds.add(item.id);
          } else if (item.status === 'completed' && !item.failed) {
            try {
              const data = JSON.parse(item.output ?? '');
              const url = data?.url;
              if (url && !seenUrls.has(url.toLowerCase()) && !stoppedServerUrls.has(url)) {
                list.push({
                  id: item.id,
                  name: item.name,
                  detail: `Local preview on ${url}`,
                  status: 'running',
                  url,
                  directory: data.directory,
                  isServer: true,
                  turnId: turn.id,
                });
                seenUrls.add(url.toLowerCase());
                seenIds.add(item.id);
              }
            } catch {}
          }
        }
      }
    }

    // 3. Live preview URL if active and not already tracked
    if (livePreviewUrl && !seenUrls.has(livePreviewUrl.toLowerCase()) && !stoppedServerUrls.has(livePreviewUrl) && !stoppedCommandIds.has('active-web-preview')) {
      list.unshift({
        id: 'active-web-preview',
        name: 'preview_server',
        detail: `Web preview (${livePreviewUrl})`,
        status: 'running',
        url: livePreviewUrl,
        directory: livePreviewDirectory,
        isServer: true,
      });
      seenUrls.add(livePreviewUrl.toLowerCase());
    }

    return list;
  }, [turns, liveEngineProcesses, livePreviewUrl, livePreviewDirectory, stoppedCommandIds, stoppedServerUrls]);

  const backgroundCommandCount = backgroundCommands.length;

  // Automatically probe and prune dead / unreachable preview servers from historical turns
  useEffect(() => {
    if (!activeTaskId || !tasksHydrated) return;
    const serversToCheck = backgroundCommands.filter(cmd => cmd.isServer && cmd.url && !cmd.id.includes('active-web-preview'));
    if (serversToCheck.length === 0) return;

    let cancelled = false;
    for (const cmd of serversToCheck) {
      const url = cmd.url!;
      void isUrlAlive(url, 2500).then(alive => {
        if (cancelled || alive) return;
        setStoppedServerUrls(prev => {
          if (prev.has(url)) return prev;
          const next = new Set(prev);
          next.add(url);
          return next;
        });
      });
    }

    return () => {
      cancelled = true;
    };
  }, [activeTaskId, tasksHydrated, backgroundCommands]);
  const reviewedTurn = reviewTurnId ? activeTask?.turns.find(turn => turn.id === reviewTurnId) : undefined;
  const reviewedTurnFiles = useMemo(
    () => reviewedTurn ? turnReportForPresentation(reviewedTurn)?.changes ?? [] : [],
    [reviewedTurn],
  );
  const isCurrentTaskRunning = Boolean(activeTaskId && runningRequestsRef.current[activeTaskId]);
  // OpenCode parity: when a preview server URL appears for the running task,
  // show it in the side preview automatically — passive watching, zero agent
  // cost. Opens once per URL; never closes or reopens on its own.
  const autoPreviewInitRef = useRef<string | null>(null);
  const prevServerUrlsRef = useRef<Set<string>>(new Set());
  const autoOpenedPreviewRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!activeTaskId || !tasksHydrated) return;
    const live = backgroundCommands.filter(cmd => cmd.isServer && cmd.url).map(cmd => cmd.url!.toLowerCase());
    if (autoPreviewInitRef.current !== activeTaskId) {
      autoPreviewInitRef.current = activeTaskId;
      prevServerUrlsRef.current = new Set(live);
      return;
    }
    if (!isCurrentTaskRunning) {
      prevServerUrlsRef.current = new Set(live);
      return;
    }
    for (const cmd of backgroundCommands) {
      if (!cmd.isServer || !cmd.url) continue;
      const lowered = cmd.url.toLowerCase();
      const key = `${activeTaskId}:${lowered}`;
      if (!prevServerUrlsRef.current.has(lowered) && !autoOpenedPreviewRef.current.has(key)) {
        autoOpenedPreviewRef.current.add(key);
        void openLiveInBrowser(cmd.directory, cmd.url);
        break;
      }
    }
    prevServerUrlsRef.current = new Set(live);
  }, [activeTaskId, tasksHydrated, isCurrentTaskRunning, backgroundCommands, openLiveInBrowser]);
  const { showJumpToLatest, jumpToLatest, jumpToMessage } = useAgentAutoScroll(threadScrollRef, threadInnerRef, activeTaskId, turns.length > 0, isCurrentTaskRunning);

  const INITIAL_VISIBLE_TURNS = VISIBLE_TURNS_CAP;
  const TURNS_BATCH_SIZE = LOAD_EARLIER_BATCH_SIZE;

  const [visibleTurnCount, setVisibleTurnCount] = useState(INITIAL_VISIBLE_TURNS);
  const [loadingEarlierTurns, setLoadingEarlierTurns] = useState(false);
  const visibleTurnCountRef = useRef(visibleTurnCount);
  visibleTurnCountRef.current = visibleTurnCount;
  const showJumpToLatestRef = useRef(showJumpToLatest);
  showJumpToLatestRef.current = showJumpToLatest;
  const loadingEarlierRef = useRef(false);
  const loadCooldownUntilRef = useRef(0);
  const userScrolledUpRef = useRef(false);
  const collapseAnchorRef = useRef(false);
  const scrollAnchorRef = useRef<{ scrollHeight: number; scrollTop: number } | null>(null);
  const pendingJumpMessageIdRef = useRef<string | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const previousTurnsLengthRef = useRef(turns.length);

  // Reset visible turn count when switching tasks & load latest turns if task was pruned
  useEffect(() => {
    setVisibleTurnCount(INITIAL_VISIBLE_TURNS);
    visibleTurnCountRef.current = INITIAL_VISIBLE_TURNS;
    loadingEarlierRef.current = false;
    setLoadingEarlierTurns(false);
    loadCooldownUntilRef.current = Date.now() + 300;
    userScrolledUpRef.current = false;
    collapseAnchorRef.current = false;
    scrollAnchorRef.current = null;
    pendingJumpMessageIdRef.current = null;
    previousTurnsLengthRef.current = turns.length;

    if (!activeTaskId) return;
    const current = tasks.find(t => t.id === activeTaskId);
    const total = current?.totalTurns ?? current?.turns.length ?? 0;
    const isPruned = Boolean(
      current && (
        (current.totalTurns !== undefined && current.totalTurns > current.turns.length) ||
        current.turns.length === 0
      )
    );

    if (isPruned) {
      // Turn indexes run oldest-to-newest and the visible window shows the
      // newest turns, so load the last page instead of the whole history.
      const page = latestTurnPage(total, INITIAL_TURN_PAGE);
      void getTurnsFromHistory(activeTaskId, page.offset, page.limit).then(loaded => {
        if (loaded && loaded.length > 0) {
          setTasks(prev => prev.map(t => {
            if (t.id !== activeTaskId) return t;
            const loadedMap = new Map(loaded.map(turn => [turn.id, turn]));
            const merged = t.turns.map(turn => loadedMap.get(turn.id) || turn);
            for (let i = loaded.length - 1; i >= 0; i--) {
              const item = loaded[i];
              if (!merged.some(m => m.id === item.id)) {
                merged.unshift(item);
              }
            }
            return {
              ...t,
              turns: merged,
              totalTurns: Math.max(t.totalTurns ?? 0, merged.length)
            };
          }));
        }
      });
    }
  }, [activeTaskId]);

  // Keep at most INITIAL_VISIBLE_TURNS mounted while working near the latest turn
  // so older turns auto-hide without ever deleting them from history/storage.
  useEffect(() => {
    if (turns.length > previousTurnsLengthRef.current) {
      const nextCount = nextVisibleTurnCountOnAppend(
        previousTurnsLengthRef.current,
        turns.length,
        visibleTurnCountRef.current,
        !showJumpToLatestRef.current,
        INITIAL_VISIBLE_TURNS,
      );
      visibleTurnCountRef.current = nextCount;
      setVisibleTurnCount(nextCount);
    }
    previousTurnsLengthRef.current = turns.length;
  }, [turns.length, INITIAL_VISIBLE_TURNS]);

  const totalTurns = Math.max(activeTask?.totalTurns ?? 0, turns.length);
  const startIndex = Math.max(0, totalTurns - visibleTurnCount);
  const visibleTurns = useMemo(() => turns.slice(Math.max(0, turns.length - visibleTurnCount)), [turns, visibleTurnCount]);
  const hasEarlierTurns = startIndex > 0 || (activeTask && (activeTask.totalTurns ?? 0) > turns.length);
  const earlierTurnsCount = Math.max(startIndex, (activeTask?.totalTurns ?? 0) - turns.length);

  const handleLoadEarlier = useCallback(async () => {
    if (!hasEarlierTurns || !activeTaskId || loadingEarlierRef.current) return;
    loadingEarlierRef.current = true;
    setLoadingEarlierTurns(true);
    try {
      const viewport = threadScrollRef.current;
      if (viewport) {
        scrollAnchorRef.current = {
          scrollHeight: viewport.scrollHeight,
          scrollTop: viewport.scrollTop,
        };
      }

      // On-demand load earlier turns from indexed history store if not yet in memory
      if (turns.length < totalTurns) {
        const needed = Math.min(TURNS_BATCH_SIZE, totalTurns - turns.length);
        const fromIndex = Math.max(0, totalTurns - turns.length - needed);
        try {
          const earlier = await getTurnsFromHistory(activeTaskId, fromIndex, needed);
          if (earlier && earlier.length > 0) {
            setTasks(current => current.map(task => {
              if (task.id !== activeTaskId) return task;
              const existingIds = new Set(task.turns.map(t => t.id));
              const newTurns = [...earlier.filter(t => !existingIds.has(t.id)), ...task.turns];
              return { ...task, turns: newTurns };
            }));
          }
        } catch (err) {
          console.warn('Failed to load earlier turns from history store:', err);
        }
      }

      setVisibleTurnCount(prev => {
        const next = expandVisibleTurnCount(prev, TURNS_BATCH_SIZE, totalTurns);
        visibleTurnCountRef.current = next;
        return next;
      });
    } finally {
      loadingEarlierRef.current = false;
      setLoadingEarlierTurns(false);
      loadCooldownUntilRef.current = Date.now() + 260;
    }
  }, [hasEarlierTurns, totalTurns, activeTaskId, turns.length, TURNS_BATCH_SIZE]);

  const handleCollapseEarlier = useCallback(() => {
    userScrolledUpRef.current = false;
    if (visibleTurnCountRef.current <= INITIAL_VISIBLE_TURNS) return;
    collapseAnchorRef.current = true;
    visibleTurnCountRef.current = INITIAL_VISIBLE_TURNS;
    setVisibleTurnCount(INITIAL_VISIBLE_TURNS);
  }, [INITIAL_VISIBLE_TURNS]);

  const handleJumpToLatest = useCallback(() => {
    handleCollapseEarlier();
    jumpToLatest();
  }, [handleCollapseEarlier, jumpToLatest]);

  // Preserve scroll position when older turns are prepended to the top,
  // or keep bottom pinned when older off-screen turns auto-hide back under the cap.
  useLayoutEffect(() => {
    const viewport = threadScrollRef.current;
    if (!viewport) {
      scrollAnchorRef.current = null;
      collapseAnchorRef.current = false;
      return;
    }
    if (scrollAnchorRef.current) {
      const { scrollHeight: prevHeight, scrollTop: prevTop } = scrollAnchorRef.current;
      const diff = viewport.scrollHeight - prevHeight;
      if (diff > 0) {
        viewport.scrollTop = prevTop + diff;
      }
      scrollAnchorRef.current = null;
    }
    if (collapseAnchorRef.current) {
      viewport.scrollTop = viewport.scrollHeight;
      collapseAnchorRef.current = false;
    }
  }, [visibleTurns]);

  // If a jumpToMessage was requested for an unmounted turn, jump once the turn is mounted
  useLayoutEffect(() => {
    if (pendingJumpMessageIdRef.current) {
      const id = pendingJumpMessageIdRef.current;
      pendingJumpMessageIdRef.current = null;
      jumpToMessage(id);
    }
  }, [visibleTurns, jumpToMessage]);

  const handleJumpToMessage = useCallback((messageId: string) => {
    const targetIndex = turns.findIndex(t => t.id === messageId);
    if (targetIndex !== -1) {
      const needed = turns.length - targetIndex;
      if (needed > visibleTurnCount) {
        scrollAnchorRef.current = null;
        loadCooldownUntilRef.current = Date.now() + 260;
        pendingJumpMessageIdRef.current = messageId;
        visibleTurnCountRef.current = needed;
        setVisibleTurnCount(needed);
        return;
      }
    }
    jumpToMessage(messageId);
  }, [turns, visibleTurnCount, jumpToMessage]);

  const [threadSearchOpenSignal, setThreadSearchOpenSignal] = useState(0);
  const hasTurnsRef = useRef(turns.length > 0);
  hasTurnsRef.current = turns.length > 0;
  const openThreadSearch = useCallback(() => {
    if (!hasTurnsRef.current) return;
    setThreadSearchOpenSignal(n => n + 1);
  }, []);

  // Automatically load 2-3 earlier turns when user scrolls up, and auto-hide
  // turns beyond the active cap once scrolled cleanly back down to the bottom.
  useEffect(() => {
    const viewport = threadScrollRef.current;
    if (!viewport) return;

    let lastTop = viewport.scrollTop;
    let touchStartY: number | null = null;
    const maybeLoadAtTop = () => {
      if (!hasEarlierTurns || loadingEarlierRef.current || Date.now() < loadCooldownUntilRef.current) return;
      if (viewport.scrollTop <= 160) {
        void handleLoadEarlier();
      }
    };

    const onWheel = (event: WheelEvent) => {
      if (event.deltaY < 0) {
        userScrolledUpRef.current = true;
        maybeLoadAtTop();
      }
    };
    const onTouchStart = (event: TouchEvent) => {
      touchStartY = event.touches[0]?.clientY ?? null;
    };
    const onTouchMove = (event: TouchEvent) => {
      const y = event.touches[0]?.clientY ?? null;
      if (touchStartY !== null && y !== null && y - touchStartY > 12) {
        userScrolledUpRef.current = true;
        maybeLoadAtTop();
      }
    };
    const onScroll = () => {
      const currentTop = viewport.scrollTop;
      if (currentTop < lastTop - 2) {
        userScrolledUpRef.current = true;
        maybeLoadAtTop();
      } else if (currentTop > lastTop + 2 && visibleTurnCountRef.current > INITIAL_VISIBLE_TURNS && !loadingEarlierRef.current && Date.now() >= loadCooldownUntilRef.current) {
        const distBottom = Math.max(0, viewport.scrollHeight - viewport.clientHeight - currentTop);
        if (distBottom <= 48 && currentTop > 80) {
          const turnNodes = viewport.querySelectorAll<HTMLElement>('.agent-turn');
          if (turnNodes.length > INITIAL_VISIBLE_TURNS) {
            const capBoundary = turnNodes[turnNodes.length - INITIAL_VISIBLE_TURNS];
            if (capBoundary && capBoundary.getBoundingClientRect().top <= viewport.getBoundingClientRect().top + 8) {
              handleCollapseEarlier();
            }
          }
        }
      }
      lastTop = currentTop;
    };

    viewport.addEventListener('wheel', onWheel, { passive: true });
    viewport.addEventListener('touchstart', onTouchStart, { passive: true });
    viewport.addEventListener('touchmove', onTouchMove, { passive: true });
    viewport.addEventListener('scroll', onScroll, { passive: true });

    let observer: IntersectionObserver | null = null;
    const sentinel = sentinelRef.current;
    if (hasEarlierTurns && sentinel) {
      observer = new IntersectionObserver(
        (entries) => {
          const entry = entries[0];
          if (entry?.isIntersecting && userScrolledUpRef.current && Date.now() >= loadCooldownUntilRef.current) {
            void handleLoadEarlier();
          }
        },
        { root: viewport, rootMargin: "160px 0px 0px 0px" }
      );
      observer.observe(sentinel);
    }

    return () => {
      viewport.removeEventListener('wheel', onWheel);
      viewport.removeEventListener('touchstart', onTouchStart);
      viewport.removeEventListener('touchmove', onTouchMove);
      viewport.removeEventListener('scroll', onScroll);
      observer?.disconnect();
    };
  }, [hasEarlierTurns, handleLoadEarlier, handleCollapseEarlier, INITIAL_VISIBLE_TURNS, activeTaskId, visibleTurns.length]);
  const threadTitle = activeTask?.title ?? "Agent workspace";
  const approvalTaskIds = useMemo(() => new Set(approvals.map(item => item.taskId)), [approvals]);
  const resolveHistoryModelName = useCallback((modelId?: string) => shortModelName(modelId, ALL_OPEN_CODE_MODELS, kiloCatalog.models), [ALL_OPEN_CODE_MODELS, kiloCatalog.models]);
  const historyItemsCacheRef = useRef<{ resolver: typeof resolveHistoryModelName; items: AgentHistoryListItem[] }>({ resolver: resolveHistoryModelName, items: [] });
  const historyItems = useMemo(() => {
    const cache = historyItemsCacheRef.current;
    const previous = cache.resolver === resolveHistoryModelName ? cache.items : [];
    const next = buildAgentHistoryItems({
      tasks,
      approvalTaskIds,
      questions,
      runningRequests,
      previous,
      modelNameFor: resolveHistoryModelName,
    });
    historyItemsCacheRef.current = { resolver: resolveHistoryModelName, items: next };
    return next;
  }, [tasks, approvalTaskIds, questions, runningRequests, resolveHistoryModelName]);
  const [changesPopoverOpen, setChangesPopoverOpen] = useState(false);

  useEffect(() => {
    let alive = true;
    void window.orvixDesktop?.readAgentTasks().then(saved => {
      if (!alive) return;
      const defaults = readThinkingPreferences();
      const disk = normalizeTasks(saved).map(task => {
        const last = task.turns.at(-1), modelId = task.modelId ?? last?.modelId ?? activeModelId;
        const observed = observedRuns.current.get(task.id);
        const turns = task.turns.map(turn => {
          if (!observed || observed.requestId !== turn.id || observed.run.startedAt < (turn.runState?.startedAt ?? 0)) return turn;
          return { ...turn, runState: observed.run, ...(observed.run.status === 'running' ? {} : observed.result
            ? { reply: observed.result.text, verification: observed.result.verification, turnReport: observed.result.turnReport, status: 'done' as const, error: undefined, completedAt: observed.run.completedAt, activity: finishActivity(turn.activity) }
            : { status: 'error' as const, error: observed.error || observed.run.error || 'The run was interrupted.', completedAt: observed.run.completedAt, activity: finishActivity(turn.activity) }) };
        });
        return { ...task, turns, modelId, thinkingVariant: task.thinkingVariant !== undefined ? task.thinkingVariant : last?.thinkingVariant !== undefined ? last.thinkingVariant : defaults[modelId] ?? null,
          designProfile: savedDesignProfile(task.designProfile ?? last?.designProfile, task.designReviewMode ?? last?.designReviewMode),
          designReviewMode: task.designReviewMode ?? last?.designReviewMode ?? designReviewMode };
      });
      // Disk/SQLite is the source of truth. IndexedDB is populated lazily for
      // tasks that actually change; re-indexing the entire history on every
      // dashboard mount makes startup scale with all old transcripts.

      // Prune inactive tasks from memory to keep RAM low
      const pruned = disk.map(task => pruneTaskForMemory(task, task.id === (activeTaskIdRef.current ?? activeTaskId), INITIAL_VISIBLE_TURNS));
      setTasks(current => [...pruned, ...current.filter(task => !pruned.some(item => item.id === task.id))]);
      const running = disk.flatMap(task => task.turns.map(turn => ({ taskId: task.id, turn }))).filter(item => item.turn.runState?.status === 'running');
      for (const item of running) {
        sendingRef.current.add(item.taskId); beginRun(item.taskId, item.turn.id);
        void window.orvixDesktop?.getAgentApproval?.(item.taskId).then(value => { if (alive && value && runningRequestsRef.current[item.taskId] === item.turn.id && !removedApprovals.current.has(value.approvalId)) setApprovals(current => [...current.filter(pending => pending.approvalId !== value.approvalId), value]); }).catch(() => {});
        void window.orvixDesktop?.getAgentQuestion?.(item.taskId, item.turn.id).then(value => { if (alive && value && runningRequestsRef.current[item.taskId] === item.turn.id) setQuestions(current => ({ ...current, [item.taskId]: value.questionId })); }).catch(() => {});
      }
      setTasksHydrated(true);
      lastSavedTasksRef.current = disk;
      const targetTaskId = activeTaskIdRef.current ?? activeTaskId;
      const currentTask = disk.find(task => task.id === targetTaskId);
      if (currentTask) {
        const modelId = currentTask.modelId ?? currentTask.turns.at(-1)?.modelId;
        if (modelId) syncProviderAndModel(modelId, currentTask.thinkingVariant ?? currentTask.turns.at(-1)?.thinkingVariant);
      } else if (targetTaskId && !sendingRef.current.has(targetTaskId)) {
        setActiveTaskId(null);
      }
    }).catch(() => { if (alive) setNotice("Saved agent history could not be read. Disk saves are paused to preserve it."); });
    return () => { alive = false; };
  }, []);
  useEffect(() => {
    if (!tasksHydrated) return;
    const isAnyRunning = Object.values(runningRequestsRef.current).some(Boolean);
    const delay = isAnyRunning ? 10000 : 450;
    const timer = window.setTimeout(() => {
      const previous = lastSavedTasksRef.current;
      const changed = tasks.filter(t => !memoryOnlyPrunedTasksRef.current.has(t) && t !== previous.find(p => p.id === t.id));
      lastSavedTasksRef.current = tasks;
      // Deleting a task changes only the list length; the deleted record is
      // cleaned up by deleteTask. Never rewrite every remaining transcript just
      // because one session disappeared.
      if (!changed.length) return;
      if (window.orvixDesktop?.updateAgentTask) {
        if (!window.orvixDesktop?.readTaskTurns) {
          void saveTasksToHistory(changed, previous).catch(() => {});
        }
        void Promise.all(changed.map(t => window.orvixDesktop!.updateAgentTask(t.id, t)))
          .then(() => localStorage.removeItem("orvix.agentTasks"))
          .catch(() => setNotice("Could not save agent history on this device."));
      } else {
        void saveTasksToHistory(changed, previous).catch(() => {});
        void window.orvixDesktop?.writeAgentTasks(tasks).then(() => localStorage.removeItem("orvix.agentTasks"))
          .catch(() => setNotice("Could not save agent history on this device."));
      }
    }, delay);
    return () => window.clearTimeout(timer);
  }, [tasks, tasksHydrated]);
  useEffect(() => {
    const openVoicePage = () => {
      if (!window.matchMedia("(max-width: 750px)").matches) return;
      setHistoryVisible(false);
      setVoicePageOpen(true);
    };
    window.addEventListener("orvix:open-voice-page", openVoicePage);
    const mobileQuery = window.matchMedia("(max-width: 750px)");
    const closeOnDesktop = () => { if (!mobileQuery.matches) setVoicePageOpen(false); };
    mobileQuery.addEventListener?.("change", closeOnDesktop);
    return () => {
      window.removeEventListener("orvix:open-voice-page", openVoicePage);
      mobileQuery.removeEventListener?.("change", closeOnDesktop);
    };
  }, []);

  useEffect(() => {
    if (!visible) {
      setVoicePageOpen(false);
      return;
    }
    try {
      const storedTaskId = localStorage.getItem("orvix.activeAgentTask");
      if (storedTaskId && storedTaskId !== activeTaskIdRef.current) {
        if (!tasksHydratedRef.current || tasksRef.current.some(task => task.id === storedTaskId)) {
          setActiveTaskId(storedTaskId);
        }
      }
    } catch { /* ignore storage restrictions */ }
  }, [visible]);
  useEffect(() => { localStorage.setItem("orvix.agentHistoryOpen.v2", String(historyVisible)); }, [historyVisible]);
  useEffect(() => { localStorage.setItem("orvix.agentChangesDock", changesDock); }, [changesDock]);
  useEffect(() => { localStorage.setItem("orvix.agentChangesWidth", String(changesWidth)); }, [changesWidth]);
  useEffect(() => { localStorage.setItem("orvix.agentOpenCodeModel", selectedOpenCodeModelId); }, [selectedOpenCodeModelId]);
  useEffect(() => { localStorage.setItem('orvix.agentKiloModel', selectedKiloModelId); }, [selectedKiloModelId]);
  useEffect(() => { localStorage.setItem('orvix.agentProvider', provider); }, [provider]);
  useEffect(() => {
    try {
      localStorage.removeItem('orvix.agentIoModel');
      localStorage.removeItem('orvix.agentIoThinking');
    } catch { /* ignore storage restrictions */ }
  }, []);
  useEffect(() => { localStorage.setItem("orvix.agentThinkingVariants", JSON.stringify(thinkingPreferences)); }, [thinkingPreferences]);
  useEffect(() => {
    let active = true;
    if (!window.orvixDesktop?.getOpenCodeKeepAlive) { setOpenCodeKeepAliveReady(true); return () => { active = false; }; }
    void window.orvixDesktop.getOpenCodeKeepAlive().then(value => {
      if (active) setOpenCodeKeepAlive(value.keepAlive === true);
    }).catch(() => {}).finally(() => { if (active) setOpenCodeKeepAliveReady(true); });
    return () => { active = false; };
  }, []);
  useEffect(() => { void window.orvixDesktop?.getOpenCodeStatus().then(setKeyStatus).catch(() => setKeyStatus(null)); }, []);
  useEffect(() => {
    if (!tasksHydrated) return;
    const saved = tasks.find(task => task.id === activeTaskId);
    setSettingsTaskId(activeTaskId);
    if (!saved) return;
    const preferredSelection = readTaskModelSelection(activeTaskId);
    const rawModelId = preferredSelection?.modelId ?? saved.modelId ?? saved.turns.at(-1)?.modelId;
    const modelId = rawModelId ? normalizeOpenCodeModelId(rawModelId) : rawModelId;
    const apiProvider = apiProviderForModel(modelId);
    const savedProvider: Provider = modelId?.startsWith('kilo/') ? 'Kilo' : apiProvider ?? 'OpenCode';
    startTransition(() => {
      setProvider(savedProvider);
      if (apiProvider) {
        setSelectedApiProvider(apiProvider);
        setApiModelForProvider(apiProvider, modelId!);
      }
      if (modelId?.startsWith('kilo/')) { setSelectedKiloModelId(modelId); setProvider('Kilo'); }
      if (modelId) setSelectedOpenCodeModelId(modelId);
      setAccessMode(saved.accessMode ?? "Controlled");
      setProjectId(saved.projectId);
      const reviewMode = saved.designReviewMode ?? saved.turns.at(-1)?.designReviewMode;
      if (reviewMode) setDesignReviewMode(reviewMode);
      setDesignProfile(savedDesignProfile(saved.designProfile ?? saved.turns.at(-1)?.designProfile, reviewMode));
    });
  }, [tasksHydrated, activeTaskId]);
  useEffect(() => {
    changesReleasedForMemoryRef.current = null;
    pruneInactiveLiveOverlays();
    if (!activeTaskId) {
      setChanges([]);
      setTurnChanges([]);
      setWorkspaces([]);
      setWorkspaceTaskId(null);
      setTaskMemory(null);
      setCheckpoint(null);
      return;
    }
    let active = true;
    activeTaskIdRef.current = activeTaskId;

    const desktop = window.orvixDesktop;
    if (!desktop) return;

    const targetTask = tasksRef.current.find(task => task.id === activeTaskId);
    const lastTurn = targetTask?.turns.at(-1);
    void Promise.all([
      desktop.getAgentChanges?.(activeTaskId).catch(() => []) ?? Promise.resolve([]),
      desktop.getAgentWorkspaces?.(activeTaskId).catch(() => []) ?? Promise.resolve([]),
      desktop.getAgentTaskMemory?.(activeTaskId).catch(() => null) ?? Promise.resolve(null),
      desktop.getAgentCheckpoint?.(activeTaskId).catch(() => null) ?? Promise.resolve(null),
      lastTurn ? (desktop.getAgentTurnReport?.(activeTaskId, lastTurn.id).catch(() => null) ?? Promise.resolve(null)) : Promise.resolve(null),
    ]).then(([nextChanges, nextWorkspaces, nextMemory, nextCheckpoint, nextTurnReport]) => {
      if (!active) return;
      const turnReportChanges = nextTurnReport?.changes ?? lastTurn?.turnReport?.changes ?? lastTurn?.liveFileChanges;
      const resolvedTurnChanges = turnReportChanges && turnReportChanges.length > 0
        ? turnReportChanges
        : (targetTask?.turns.length === 1 ? nextChanges : []);
      startTransition(() => {
        setChanges(nextChanges);
        setTurnChanges(resolvedTurnChanges);
        setWorkspaces(nextWorkspaces);
        setWorkspaceTaskId(activeTaskId);
        setTaskMemory(nextMemory);
        setCheckpoint(nextCheckpoint);
        if (nextCheckpoint?.context) setContextUsage(activeTaskId, nextCheckpoint.context);
      });
    }).catch(() => {});

    return () => {
      active = false;
    };
  }, [activeTaskId]);

  const dormantNeedsFlushRef = useRef<boolean>(false);
  const pendingFinishedRunsRef = useRef<Map<string, { run: AgentRunState; result?: AgentRunResult; error?: string; requestId: string }>>(new Map());
  const sseConnectedForTaskRef = useRef<string | null>(null);

  const flushDormantState = useCallback(() => {
    if (!dormantNeedsFlushRef.current) return;
    dormantNeedsFlushRef.current = false;

    // 1. Instantly notify subscribed turns of accumulated live stream preview text
    for (const entry of Object.values(streamBufferRef.current)) {
      streamDirtyKeysRef.current.add(`${entry.taskId}:${entry.requestId}`);
    }
    flushStreamBatch();

    // 2. Flush pending tool, progress, and activity batches via existing batched pipelines
    flushProgressBatch();
    flushToolUpdateBatch();
    flushToolBatch();
    flushActivityBatch();

    // 3. Apply any finished run records that completed while dormant
    if (pendingFinishedRunsRef.current.size) {
      const finishedRuns = new Map(pendingFinishedRunsRef.current);
      const finishedUnmerged = new Map<string, LiveProgressOverlayEntry[]>();
      pendingFinishedRunsRef.current.clear();
      for (const [finishedTaskId, finished] of finishedRuns.entries()) {
        finishedUnmerged.set(`${finishedTaskId}:${finished.requestId}`, takeLiveTurnProgress(finishedTaskId, finished.requestId));
        clearLiveTool(finishedTaskId, finished.requestId);
        if (finishedTaskId === activeTaskIdRef.current) {
          void window.orvixDesktop?.getAgentCheckpoint(finishedTaskId).then(setCheckpoint).catch(() => {});
        }
        if (finished.run.status === 'completed' || (finished.result && !finished.error)) {
          const taskObj = tasksRef.current.find(t => t.id === finishedTaskId);
          const activeTurn = taskObj?.turns.find(t => t.id === finished.requestId);
          const turnReport = finished.result?.turnReport;
          const turnChanges = turnReport?.changes ?? [];
          const wasMax = activeTurn?.designProfile === 'max'
            || taskObj?.designProfile === 'max'
            || (finishedTaskId === activeTaskIdRef.current && designProfileRef.current === 'max');
          const wasApp = activeTurn?.designProfile === 'app'
            || taskObj?.designProfile === 'app'
            || (finishedTaskId === activeTaskIdRef.current && designProfileRef.current === 'app');

          const hasFileChanges = turnChanges.some((c: { path?: string }) =>
            typeof c.path === 'string' && /\.(?:html|htm|css|js|jsx|ts|tsx|vue|svelte|php)$/i.test(c.path)
          ) || turnChanges.length > 0;

          if (autoStepDownEnabledRef.current && (wasMax || wasApp) && hasFileChanges) {
            if (finishedTaskId === activeTaskIdRef.current) {
              setDesignProfile('normal');
              setAutoStepDownNotice({
                taskId: finishedTaskId,
                text: wasApp ? "App built with Design App. Continue in App or edit in Default." : "Website built with Design MAX. Continue designing sections in MAX or edit in Default.",
              });
            }
            setTasks(current => current.map(task => task.id === finishedTaskId ? { ...task, designProfile: 'normal' } : task));
            localStorage.setItem('orvix.agentDesignProfile.v1', 'normal');
          }
        }
      }
      startTransition(() => {
        setTasks(current => current.map(task => {
          const finished = finishedRuns.get(task.id);
          if (!finished) return task;
          const record = finished.run;
          const unmerged = finishedUnmerged.get(`${task.id}:${finished.requestId}`) ?? [];
          return {
            ...task,
            unreadCompletion: record.status !== 'running' && task.id !== activeTaskIdRef.current ? true : task.unreadCompletion,
            turns: task.turns.map(turn => {
              if (turn.id !== finished.requestId) return turn;
              const baseAct = mergeProgressActivity(turn.activity ?? [], unmerged);
              return {
                ...turn,
                runState: record,
                ...(record.status === 'running' ? {} : finished.result ? {
                  reply: finished.result.text,
                  verification: finished.result.verification,
                  turnReport: finished.result.turnReport,
                  status: 'done' as const,
                  error: undefined,
                  completedAt: record.completedAt,
                  activity: finishActivity(baseAct)
                } : {
                  status: 'error' as const,
                  error: finished.error || record.error || 'The run was interrupted.',
                  completedAt: record.completedAt,
                  activity: finishActivity(baseAct)
                })
              };
            })
          };
        }));
      });
    }
    pruneInactiveLiveOverlays();
  }, [clearLiveTool, flushActivityBatch, flushProgressBatch, flushStreamBatch, flushToolBatch, flushToolUpdateBatch, pruneInactiveLiveOverlays, setDesignProfile, takeLiveTurnProgress]);

  // Listen for window wakeup / restore to perform atomic single-frame catchup
  useEffect(() => {
    const handleWakeup = () => {
      if (typeof document !== 'undefined' && !document.hidden) {
        flushDormantState();
      }
    };

    document.addEventListener('visibilitychange', handleWakeup);
    window.addEventListener('focus', handleWakeup);
    const unsubRestore = window.orvixDesktop?.onWindowRestore?.(handleWakeup);

    return () => {
      document.removeEventListener('visibilitychange', handleWakeup);
      window.removeEventListener('focus', handleWakeup);
      unsubRestore?.();
    };
  }, [flushDormantState]);

  const handleIncomingAgentEvent = useCallback((event: AgentEvent) => {
    // If Direct Daemon SSE stream is actively connected for this task, skip redundant unsequenced IPC stream tokens
    if (event.type === 'stream' && sseConnectedForTaskRef.current === event.taskId && typeof event.seq !== 'number') {
      return;
    }

    // Deduplicate sequenced daemon events to prevent duplicate token rendering
    if (typeof event.seq === 'number') {
      if (seenEventSeqsRef.current.has(event.seq)) return;
      seenEventSeqsRef.current.add(event.seq);
      if (seenEventSeqsRef.current.size > 2000) {
        const first = seenEventSeqsRef.current.values().next().value;
        if (first !== undefined) seenEventSeqsRef.current.delete(first);
      }
    }

    if (event.type === 'swarm' && event.swarm) {
      handleSwarmBoardEvent(event.swarm);
      return;
    }

    if (event.type === 'subagent' && event.subagent) {
      handleSubagentRecordEvent(event.subagent);
      return;
    }

    if (subagentIdsRef.current.has(event.taskId)) {
      handleSubagentLiveEvent(event);
      return;
    }

    // Pre-tool narration is activity, not the answer. Drop the chat draft as
    // soon as a tool or assistant update arrives, then allow the next model
    // step (or the final reply reset) to stream fresh text.
    if (suppressesStream(event)) suppressStreamForTask(event.taskId, event.requestId);
    else if (restoresStream(event)) streamSuppressedRef.current.delete(streamKey(event.taskId, event.requestId));

    if (event.type === 'run_state' && event.run) {
      const record = event.run;
      const resolvedRequestId = event.clearedGhostRun && (!event.requestId || runningRequestsRef.current[event.taskId] !== event.requestId)
        ? (runningRequestsRef.current[event.taskId] ?? event.requestId)
        : event.requestId;
      if (record.status !== 'running') {
        streamSuppressedRef.current.delete(streamKey(event.taskId, resolvedRequestId));
        clearStreamForTask(event.taskId, resolvedRequestId);
      }
      observedRuns.current.set(event.taskId, { requestId: resolvedRequestId, run: record, result: event.result, error: event.error });
      const isHidden = typeof document !== 'undefined' && document.hidden;
      if (isHidden && record.status !== 'running' && !event.clearedGhostRun) {
        pendingFinishedRunsRef.current.set(event.taskId, {
          run: record,
          result: event.result,
          error: event.error,
          requestId: resolvedRequestId
        });
        dormantNeedsFlushRef.current = true;
        endRun(event.taskId, resolvedRequestId);
      } else {
        if (record.status !== 'running') flushProgressBatch();
        const unmerged = record.status !== 'running' ? takeLiveTurnProgress(event.taskId, resolvedRequestId) : [];
        if (record.status !== 'running') clearLiveTool(event.taskId, resolvedRequestId);
        setTasks(current => current.map(task => task.id === event.taskId ? { ...task, unreadCompletion: record.status !== 'running' && !event.clearedGhostRun && event.taskId !== activeTaskIdRef.current ? true : task.unreadCompletion, turns: task.turns.map(turn => {
          const matchesTurn = turn.id === resolvedRequestId || (event.clearedGhostRun && (turn.status === 'pending' || turn.runState?.status === 'running'));
          if (!matchesTurn) return turn;
          const baseAct = unmerged.length ? mergeProgressActivity(turn.activity ?? [], unmerged) : turn.activity;
          return {
            ...turn, runState: record,
            ...(record.status === 'running' ? {} : event.result ? { reply: event.result.text, verification: event.result.verification, turnReport: event.result.turnReport, status: 'done' as const, error: undefined, completedAt: record.completedAt, activity: finishActivity(baseAct) } : { status: 'error' as const, error: event.error || record.error || 'The run was interrupted.', completedAt: record.completedAt, activity: finishActivity(baseAct) })
          };
        }) } : task));
        if (record.status !== 'running') {
          endRun(event.taskId, resolvedRequestId);
          if (event.taskId === activeTaskIdRef.current) void window.orvixDesktop?.getAgentCheckpoint(event.taskId).then(setCheckpoint).catch(() => {});
          if (record.status === 'completed' || (event.result && !event.error)) {
            const taskObj = tasksRef.current.find(t => t.id === event.taskId);
            const activeTurn = taskObj?.turns.find(t => t.id === event.requestId);
            const turnReport = event.result?.turnReport;
            const turnChanges = turnReport?.changes ?? [];
            const wasMax = activeTurn?.designProfile === 'max'
              || taskObj?.designProfile === 'max'
              || (event.taskId === activeTaskIdRef.current && designProfileRef.current === 'max');
            const wasApp = activeTurn?.designProfile === 'app'
              || taskObj?.designProfile === 'app'
              || (event.taskId === activeTaskIdRef.current && designProfileRef.current === 'app');

            const hasFileChanges = turnChanges.some((c: { path?: string }) =>
              typeof c.path === 'string' && /\.(?:html|htm|css|js|jsx|ts|tsx|vue|svelte|php)$/i.test(c.path)
            ) || turnChanges.length > 0;

            if (autoStepDownEnabledRef.current && (wasMax || wasApp) && hasFileChanges) {
              if (event.taskId === activeTaskIdRef.current) {
                setDesignProfile('normal');
                setAutoStepDownNotice({
                  taskId: event.taskId,
                  text: wasApp ? "App built with Design App. Continue in App or edit in Default." : "Website built with Design MAX. Continue designing sections in MAX or edit in Default.",
                });
              }
              setTasks(current => current.map(task => task.id === event.taskId ? { ...task, designProfile: 'normal' } : task));
              localStorage.setItem('orvix.agentDesignProfile.v1', 'normal');
            }
          }
        }
      }
    }
    if (event.type === "stream") {
      const isHidden = typeof document !== 'undefined' && document.hidden;
      const key = `${event.taskId}:${event.requestId}`;
      if (event.phase === "reset") {
        if (streamRafRef.current !== null) {
          cancelAnimationFrame(streamRafRef.current);
          clearTimeout(streamRafRef.current);
          streamRafRef.current = null;
        }
        streamBufferRef.current[event.taskId] = { taskId: event.taskId, requestId: event.requestId, text: "" };
        if (isHidden) {
          streamDirtyKeysRef.current.add(key);
          dormantNeedsFlushRef.current = true;
        } else {
          streamDirtyKeysRef.current.delete(key);
          notifyLiveTurn(key);
        }
      } else if (event.phase === "delta" && event.delta) {
        if (streamSuppressedRef.current.has(streamKey(event.taskId, event.requestId))) return;
        const current = streamBufferRef.current[event.taskId];
        const base = current?.taskId === event.taskId && current.requestId === event.requestId ? current.text : "";
        streamBufferRef.current[event.taskId] = {
          taskId: event.taskId,
          requestId: event.requestId,
          text: `${base}${event.delta}`.slice(-60000),
        };
        streamDirtyKeysRef.current.add(key);
        if (isHidden) {
          dormantNeedsFlushRef.current = true;
        } else {
          if (streamRafRef.current === null) {
            streamRafRef.current = requestAnimationFrame(flushStreamBatch);
          }
        }
      }
    }
    if (event.type === "background_processes" && event.taskId === activeTaskIdRef.current && Array.isArray(event.processes)) {
      const next = event.processes as BackgroundCommandItem[];
      setLiveEngineProcesses(current => sameBackgroundProcesses(current, next) ? current : next);
    }
    if (event.type === "changes") {
      if (event.taskId === activeTaskIdRef.current) {
        changesReleasedForMemoryRef.current = null;
        const nextFiles = event.files ?? [];
        setChanges(current => sameFileChanges(current, nextFiles) ? current : nextFiles);
        if (event.turnFiles !== undefined) {
          const nextTurnFiles = event.turnFiles ?? [];
          setTurnChanges(current => sameFileChanges(current, nextTurnFiles) ? current : nextTurnFiles);
        }
      }
      setTasks(current => current.map(task => {
        if (task.id !== event.taskId) return task;
        const nextLive = event.turnFiles ?? event.files ?? [];
        let changed = false;
        const turns = task.turns.map(turn => {
          if (turn.id !== event.requestId) return turn;
          if (turn.liveFileChanges && sameFileChanges(turn.liveFileChanges, nextLive)) return turn;
          changed = true;
          return { ...turn, liveFileChanges: nextLive };
        });
        return changed ? { ...task, turns } : task;
      }));
    }
    if (event.type === "workspaces" && event.taskId === activeTaskIdRef.current) { setWorkspaces(event.roots ?? []); setWorkspaceTaskId(event.taskId ?? null); }
    if (event.type === "context" && Number.isFinite(event.historyBytes) && event.historyBytes! >= 0) {
      const historyBytes = Math.floor(event.historyBytes!);
      const estimatedTokens = Number.isFinite(event.estimatedTokens) && event.estimatedTokens! > 0
        ? Math.floor(event.estimatedTokens!) : Math.ceil(historyBytes / 4);
      const lastInputTokens = Number.isFinite(event.lastInputTokens) && event.lastInputTokens! > 0
        ? Math.floor(event.lastInputTokens!) : null;
      setContexts(current => ({ ...current, [event.taskId]: {
        historyBytes, estimatedTokens, budgetTokens: Number.isFinite(event.budgetTokens) && event.budgetTokens! > 0 ? Math.floor(event.budgetTokens!) : 200000,
        budgetSource: event.budgetSource === 'model' || event.budgetSource === 'catalog' || event.budgetSource === 'fallback' ? event.budgetSource : event.budgetTokens ? 'model' : 'fallback',
        lastInputTokens, contextSource: event.contextSource === 'provider' && lastInputTokens !== null ? 'provider' : 'estimate',
        estimateBasis: event.estimateBasis === 'saved-chat' ? 'saved-chat' : 'engine-history',
        compactions: Number.isFinite(event.compactions) && event.compactions! >= 0 ? Math.floor(event.compactions!) : 0,
        modelId: event.modelId, measuredAt: Number.isFinite(event.measuredAt) ? event.measuredAt : Date.now(),
      } }));
    }
    if (event.type === 'approval') {
      if (event.phase === 'remove') removedApprovals.current.add(event.approvalId!);
      setApprovals(current => event.phase === 'remove' ? current.filter(item => item.approvalId !== event.approvalId) : [...current.filter(item => item.approvalId !== event.approvalId), { taskId: event.taskId, requestId: event.requestId, approvalId: event.approvalId!, command: event.command, directory: event.directory, verification: event.verification, kind: event.kind, rename: event.rename, sandboxAvailable: event.sandboxAvailable, files: event.deletions, destructiveCommand: event.destructiveCommand }]);
    }
    if (event.type === 'clarification') setQuestions(current => { const next = { ...current }; if (event.phase === 'remove') delete next[event.taskId]; else next[event.taskId] = event.questionId!; return next; });
    if (event.type === "steer") {
      streamSuppressedRef.current.delete(streamKey(event.taskId, event.requestId));
      if (event.reportOnly) {
        clearStreamForTask(event.taskId, event.requestId);
        clearLiveTool(event.taskId, event.requestId);
      }
      flushProgressBatch();
      const unmerged = takeLiveTurnProgress(event.taskId, event.requestId);
      const steerActivity: AgentSteerActivity = {
        kind: "steer",
        id: event.steerId || crypto.randomUUID(),
        text: event.steerText || "",
        at: event.at || Date.now()
      };
      setTasks(current => current.map(task => task.id === event.taskId
        ? {
          ...task, turns: task.turns.map(turn => {
            if (turn.id !== event.requestId) return turn;
            const merged = mergeProgressActivity(turn.activity ?? [], unmerged);
            const reconciled = merged.flatMap(item => {
              if (typeof item === "string" || item.kind !== "progress" || item.status !== "running") return [item];
              return item.category === "waiting" ? [] : [{ ...item, status: "completed" as const }];
            });
            return { ...turn, activity: appendActivityItem(reconciled, steerActivity) };
          })
        } : task));
    }
    if (event.type === "activity") {
      const msg = event.message ?? "Working";
      if (!/^(?:Running (?:on host|in Windows Sandbox):|Synthesizing observable requirements|Grounding acceptance checks|Verifying deliverables and outcomes|Grounding task requirements|Verifying (?:observed|proposed) tool check|Refreshing project context|Checking final claims|Task criteria updated)/i.test(msg)) {
        activityBufferRef.current.push({ taskId: event.taskId, requestId: event.requestId, message: msg });
        const isHidden = typeof document !== 'undefined' && document.hidden;
        if (isHidden) {
          dormantNeedsFlushRef.current = true;
        } else {
          const now = performance.now();
          const elapsed = now - lastActivityFlushTimeRef.current;
          const flushDelay = 200;
          if (activityRafRef.current === null) {
            if (elapsed >= flushDelay) {
              activityRafRef.current = requestAnimationFrame(flushActivityBatch);
            } else {
              activityRafRef.current = window.setTimeout(() => {
                activityRafRef.current = requestAnimationFrame(flushActivityBatch);
              }, flushDelay - elapsed) as unknown as number;
            }
          }
        }
      }
    }
    if (event.type === "model_progress" && event.progressId) {
      const isHidden = typeof document !== 'undefined' && document.hidden;
      if (event.phase === "delta" && event.progressKind) {
        const key = `${event.taskId}:${event.requestId}:${event.progressId}`;
        const existing = progressBufferRef.current.get(key);
        const nextDelta = `${existing?.textDelta ?? ""}${redactApiKeys(event.text ?? "")}`;
        const isReasoning = event.progressKind === "provider_reasoning" || event.progressKind === "reasoning_summary";
        if (isReasoning && !existing && isPlaceholderReasoningText(nextDelta)) {
          return;
        }
        progressBufferRef.current.set(key, {
          taskId: event.taskId,
          requestId: event.requestId,
          progressId: event.progressId!,
          progressKind: event.progressKind,
          textDelta: nextDelta,
          providerId: event.providerId,
          providerLabel: event.providerLabel,
          modelId: event.modelId,
        });
        if (isHidden) {
          dormantNeedsFlushRef.current = true;
        } else if (event.progressId === 'website-design-options') {
          const now = performance.now();
          const elapsed = now - lastProgressFlushTimeRef.current;
          const flushDelay = 80;
          if (progressRafRef.current === null) {
            if (!existing || elapsed >= flushDelay) {
              progressRafRef.current = requestAnimationFrame(flushProgressBatch);
            } else {
              progressRafRef.current = window.setTimeout(() => {
                progressRafRef.current = requestAnimationFrame(flushProgressBatch);
              }, flushDelay - elapsed) as unknown as number;
            }
          }
        } else if (progressRafRef.current === null) {
          progressRafRef.current = requestAnimationFrame(flushProgressBatch);
        }
      } else {
        if (isHidden) {
          dormantNeedsFlushRef.current = true;
        }
        flushProgressBatch();
        const liveEntry = takeLiveTurnProgress(event.taskId, event.requestId, event.progressId!)[0];
        setTasks(current => current.map(task => task.id === event.taskId
          ? { ...task, turns: task.turns.map(turn => {
            if (turn.id !== event.requestId) return turn;
            const previous = turn.activity ?? [];
            if (event.phase === "remove") {
              if (liveEntry && !previous.some(item => typeof item !== "string" && item.kind === "progress" && item.id === event.progressId)) {
                if (liveEntry.progress.category === "waiting") return turn;
                const isReasoning = liveEntry.progress.category === "provider_reasoning" || liveEntry.progress.category === "reasoning_summary";
                const liveText = liveEntry.textDelta.slice(0, 16000);
                if (isReasoning && isPlaceholderReasoningText(liveText)) return turn;
                const finished: AgentProgressActivity = {
                  ...liveEntry.progress,
                  text: liveText,
                  status: "completed",
                  durationMs: liveEntry.progress.durationMs ?? Math.max(0, Date.now() - liveEntry.progress.startedAt),
                };
                return { ...turn, activity: replaceActivityItem(previous, -1, finished) };
              }
              return { ...turn, activity: previous.flatMap(item => {
                if (typeof item === "string" || item.kind !== "progress" || item.id !== event.progressId) return [item];
                // Only live waiting indicators vanish; real progress stays in chat as completed.
                if (item.category === "waiting") return [];
                const isReasoning = item.category === "provider_reasoning" || item.category === "reasoning_summary";
                const mergedText = liveEntry ? `${item.text ?? ""}${liveEntry.textDelta}`.slice(0, 16000) : item.text;
                if (isReasoning && isPlaceholderReasoningText(mergedText)) return [];
                if (item.status !== "running") return [item];
                return [{ ...item, text: mergedText, status: "completed" as const, durationMs: item.durationMs ?? Math.max(0, Date.now() - item.startedAt) }];
              }) };
            }
            if (!event.progressKind) return turn;
            const index = previous.findIndex(item => typeof item !== "string" && item.kind === "progress" && item.id === event.progressId);
            const existing = (index >= 0 ? previous[index] as AgentProgressActivity : null) ?? liveEntry?.progress ?? null;
            const startedAt = existing?.startedAt ?? Date.now();
            const completedAt = event.phase === "complete" ? Date.now() : undefined;
            const fallbackBase = index >= 0 ? `${existing?.text ?? ""}${liveEntry?.textDelta ?? ""}` : (liveEntry?.textDelta ?? "");
            const incomingText = typeof event.text === "string" ? redactApiKeys(event.text) : "";
            const text = event.phase === "complete" || event.phase === "update"
              ? (incomingText.trim() ? incomingText : fallbackBase)
              : `${fallbackBase}${incomingText}`.slice(0, event.progressId === 'website-design-options' ? 66000 : 16000);
            const isReasoning = event.progressKind === "provider_reasoning" || event.progressKind === "reasoning_summary";
            if (isReasoning && completedAt && isPlaceholderReasoningText(text)) {
              return index >= 0
                ? { ...turn, activity: previous.filter((_, idx) => idx !== index) }
                : turn;
            }
            const progress: AgentProgressActivity = {
              kind: "progress", id: event.progressId!, category: event.progressKind!, text,
              providerId: event.providerId ?? existing?.providerId ?? "provider",
              providerLabel: event.providerLabel ?? existing?.providerLabel ?? "Provider",
              modelId: event.modelId ?? existing?.modelId ?? "",
              status: completedAt ? "completed" : "running", startedAt,
              durationMs: completedAt ? event.durationMs ?? existing?.durationMs ?? Math.max(0, completedAt - startedAt) : existing?.durationMs,
            };
            return { ...turn, activity: replaceActivityItem(previous, index, progress) };
          }) } : task));
      }
    }
    if (event.type === "tool" && event.callId && event.name) {
      const isHidden = typeof document !== 'undefined' && document.hidden;
      const key = `${event.taskId}:${event.requestId}:${event.callId}`;
      if (event.phase === "update") {
        const patch: Partial<AgentToolActivity> = {};
        if (event.detail !== undefined) patch.detail = event.detail;
        if (event.input !== undefined) {
          patch.input = isEditTool(event.name)
            ? (typeof event.input === "string" ? event.input : JSON.stringify(event.input, null, 2))
            : (compactActivityText(event.input, 8_000) ?? "");
        }
        if (event.output !== undefined) patch.output = event.output;
        if (event.failed !== undefined) patch.failed = event.failed;
        if (event.truncated !== undefined) patch.truncated = event.truncated;
        if (event.reviewImages !== undefined) patch.reviewImages = event.reviewImages;
        const prev = toolUpdateBufferRef.current.get(key);
        toolUpdateBufferRef.current.set(key, {
          taskId: event.taskId,
          requestId: event.requestId,
          callId: event.callId!,
          patch: prev ? { ...prev.patch, ...patch } : patch,
        });
        if (isHidden) {
          dormantNeedsFlushRef.current = true;
        } else if (toolUpdateRafRef.current === null) {
          toolUpdateRafRef.current = requestAnimationFrame(flushToolUpdateBatch);
        }
      } else {
        const phase = event.phase === "completed" ? "completed" : "started";
        if (phase === "started" && event.taskId === activeTaskIdRef.current && isShellToolName(event.name)) {
          const callId = event.callId;
          const rawInput = event.input !== undefined ? (typeof event.input === "string" ? event.input : JSON.stringify(event.input)) : undefined;
          const parsedSeed = parseShellInput(rawInput, event.detail, event.name);
          const seedItem: ShellCommandItem = {
            callId,
            taskId: event.taskId,
            turnId: event.requestId,
            name: event.name,
            command: parsedSeed.command,
            directory: parsedSeed.directory,
            label: parsedSeed.label,
            shortTitle: formatShellShortTitle(parsedSeed.command, parsedSeed.label, event.name),
            status: "running",
            startedAt: event.startedAt ?? Date.now(),
            output: event.output,
            background: parsedSeed.background,
          };
          setLiveTerminalSeeds(prev => ({ ...prev, [callId]: seedItem }));
          if (!dismissedTerminalIdsRef.current.has(callId)) {
            setOpenTerminalIds(prev => {
              if (prev.includes(callId)) return prev;
              const next = [...prev, callId];
              return next.length > 8 ? next.slice(next.length - 8) : next;
            });
            if (!viewerOpenRef.current || terminalOpenRef.current) {
              setActiveTerminalId(callId);
              setTerminalOpen(true);
              setScorecardOpen(false);
              setMemoryOpen(false);
              setNativeBrowserOpen(false);
              setFilePreview(null);
              setDesignOptionsPreview(null);
              setChangesMinimized(false);
              setChangesOpen(true);
              setChangesWidth(current => current < 320 ? (preCollapseChangesWidthRef.current >= 320 ? preCollapseChangesWidthRef.current : 560) : current);
            } else {
              setActiveTerminalId(prev => prev ?? callId);
            }
          }
        }
        if (phase === "completed") {
          clearLiveTool(event.taskId, event.requestId, event.callId);
          setLiveTerminalSeeds(prev => {
            if (!prev[event.callId!]) return prev;
            const next = { ...prev };
            delete next[event.callId!];
            return next;
          });
        }
        const prev = toolBufferRef.current.get(key);
        const wasEmpty = toolBufferRef.current.size === 0;
        toolBufferRef.current.set(key, {
          taskId: event.taskId,
          requestId: event.requestId,
          callId: event.callId!,
          name: event.name!,
          detail: event.detail ?? prev?.detail ?? "",
          input: event.input !== undefined ? event.input : prev?.input,
          startedAt: event.startedAt ?? prev?.startedAt,
          durationMs: event.durationMs ?? prev?.durationMs,
          evidenceId: event.evidenceId ?? prev?.evidenceId,
          output: event.output !== undefined ? event.output : prev?.output,
          failed: event.failed ?? prev?.failed,
          truncated: event.truncated ?? prev?.truncated,
          reviewImages: event.reviewImages ?? prev?.reviewImages,
          phase,
        });
        if (isHidden) {
          dormantNeedsFlushRef.current = true;
        } else {
          const now = performance.now();
          const elapsed = now - lastToolFlushTimeRef.current;
          const flushDelay = 120;
          if (toolRafRef.current === null) {
            if (wasEmpty && elapsed >= flushDelay) {
              toolRafRef.current = requestAnimationFrame(flushToolBatch);
            } else {
              toolRafRef.current = window.setTimeout(() => {
                toolRafRef.current = requestAnimationFrame(flushToolBatch);
              }, Math.max(0, flushDelay - elapsed)) as unknown as number;
            }
          }
        }
      }
    }
  }, [clearLiveTool, clearStreamForTask, flushActivityBatch, flushProgressBatch, flushStreamBatch, flushToolBatch, flushToolUpdateBatch, handleSubagentLiveEvent, handleSubagentRecordEvent, handleSwarmBoardEvent, notifyLiveTurn, suppressStreamForTask, takeLiveTurnProgress]);

  useEffect(() => {
    return window.orvixDesktop?.onAgentEvent(handleIncomingAgentEvent) ?? (() => undefined);
  }, [handleIncomingAgentEvent]);

  // Direct Browser-to-Daemon SSE: Connects native browser fetch() directly to 127.0.0.1:49490
  // Eliminates Electron Main IPC hops from the token relay for ultra-low latency streaming
  useEffect(() => {
    if (!activeTaskId) return;

    let aborted = false;
    const controller = new AbortController();
    const taskId = activeTaskId;

    async function streamDirectFromDaemon() {
      try {
        let daemonPort: number | null = null;
        try {
          const status = await window.orvixDesktop?.getDaemonsStatus?.();
          if (status?.agent?.port) {
            daemonPort = status.agent.port;
          }
        } catch {}

        if (!daemonPort || aborted) return;

        const response = await fetch(`http://127.0.0.1:${daemonPort}/api/stream?taskId=${encodeURIComponent(taskId)}`, {
          headers: { Accept: 'text/event-stream' },
          signal: controller.signal,
        });

        if (!response.ok || !response.body || aborted) return;

        sseConnectedForTaskRef.current = taskId;
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (!aborted) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const blocks = buffer.split('\n\n');
          buffer = blocks.pop() || '';

          for (const block of blocks) {
            if (!block.trim()) continue;
            const dataMatch = block.match(/(?:^|\n)data:\s*(.+)$/m);
            if (dataMatch) {
              try {
                const parsed = JSON.parse(dataMatch[1]);
                if (parsed && typeof parsed === 'object') {
                  handleIncomingAgentEvent(parsed as AgentEvent);
                }
              } catch {}
            }
          }
        }
      } catch {
        // Standalone daemon offline or aborted; gracefully falls back to IPC onAgentEvent
      }
    }

    void streamDirectFromDaemon();

    return () => {
      aborted = true;
      controller.abort();
      if (sseConnectedForTaskRef.current === taskId) {
        sseConnectedForTaskRef.current = null;
      }
    };
  }, [activeTaskId, handleIncomingAgentEvent]);
  useEffect(() => {
    return () => {
      if (streamRafRef.current !== null) {
        cancelAnimationFrame(streamRafRef.current);
        clearTimeout(streamRafRef.current);
        streamRafRef.current = null;
      }
      if (progressRafRef.current !== null) {
        cancelAnimationFrame(progressRafRef.current);
        clearTimeout(progressRafRef.current);
        progressRafRef.current = null;
      }
      if (toolRafRef.current !== null) {
        cancelAnimationFrame(toolRafRef.current);
        clearTimeout(toolRafRef.current);
        toolRafRef.current = null;
      }
      if (activityRafRef.current !== null) {
        cancelAnimationFrame(activityRafRef.current);
        clearTimeout(activityRafRef.current);
        activityRafRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (activeTaskId) localStorage.setItem("orvix.activeAgentTask", activeTaskId);
    else localStorage.removeItem("orvix.activeAgentTask");
  }, [activeTaskId]);

  const syncProviderAndModel = (rawModelId: string, variant?: string | null) => {
    if (!rawModelId) return;
    const modelId = normalizeOpenCodeModelId(rawModelId);
    if (modelId.startsWith('kilo/')) {
      setSelectedKiloModelId(modelId);
      setProvider('Kilo');
      if (variant !== undefined) {
        setThinkingPreferences(current => {
          const next = { ...current };
          if (variant) next[modelId] = variant;
          else delete next[modelId];
          return next;
        });
      }
    } else {
      const apiProvider = apiProviderForModel(modelId);
      if (apiProvider) {
        setSelectedApiProvider(apiProvider);
        setProvider(apiProvider);
        setApiModelForProvider(apiProvider, modelId);
        if (variant !== undefined) {
          setThinkingPreferences(current => {
            const next = { ...current };
            if (variant) next[modelId] = variant;
            else delete next[modelId];
            return next;
          });
        }
      } else {
        setSelectedOpenCodeModelId(modelId);
        setProvider('OpenCode');
        if (variant !== undefined) {
          setThinkingPreferences(current => {
            const next = { ...current };
            if (variant) next[modelId] = variant;
            else delete next[modelId];
            return next;
          });
        }
      }
    }
  };

  const selectionSyncSuppressedUntil = useRef(0);
  const selectionSyncProviderRef = useRef(syncProviderAndModel);
  const selectionPublishRef = useRef<() => void>(() => {});
  selectionSyncProviderRef.current = syncProviderAndModel;

  useEffect(() => {
    const api = window.orvixMobilePreview;
    if (!api?.onSelection) return;
    return api.onSelection(detail => {
      if (!detail || typeof detail.modelId !== 'string') return;
      const localTaskId = activeTaskIdRef.current ?? activeTaskId ?? null;
      const remoteTaskId = detail.taskId ?? null;
      if (localTaskId && remoteTaskId && localTaskId !== remoteTaskId) return;
      selectionSyncSuppressedUntil.current = Date.now() + 1500;
      selectionSyncProviderRef.current(detail.modelId, detail.thinkingVariant ?? null);
      if (['Plan', 'Controlled', 'Full access'].includes(detail.accessMode || '')) {
        setAccessMode(detail.accessMode as "Plan" | "Controlled" | "Full access");
      }
      if (['none', 'normal', 'medium', 'max', 'app'].includes(detail.designProfile || '')) {
        setDesignProfile(detail.designProfile as "none" | "normal" | "medium" | "max" | "app");
      }
      if (['balanced', 'fast', 'quality', 'off'].includes(detail.designReviewMode || '')) {
        setDesignReviewMode(detail.designReviewMode as "balanced" | "fast" | "quality" | "off");
      }
      if (typeof detail.temperature === 'number' && Number.isFinite(detail.temperature)) {
        setModelTemperature(Math.min(1, Math.max(0, Math.round(detail.temperature * 100) / 100)));
      }
    });
  }, [activeTaskId]);

  useEffect(() => {
    const api = window.orvixMobilePreview;
    if (!api?.publishSelection || !activeModelId) return;
    const publish = () => {
      if (Date.now() < selectionSyncSuppressedUntil.current) return;
      api.publishSelection?.({
        taskId: activeTaskIdRef.current ?? activeTaskId ?? null,
        modelId: activeModelId,
        thinkingVariant: activeThinkingVariant ?? null,
        provider,
        accessMode,
        designProfile,
        designReviewMode,
        temperature: modelTemperature,
        at: Date.now(),
      });
    };
    selectionPublishRef.current = publish;
    const timer = window.setTimeout(publish, 350);
    return () => window.clearTimeout(timer);
  }, [activeModelId, activeThinkingVariant, provider, activeTaskId, accessMode, designProfile, designReviewMode, modelTemperature]);

  useEffect(() => {
    const api = window.orvixMobilePreview;
    if (!api?.onSelectionRequest) return;
    return api.onSelectionRequest(() => {
      if (Date.now() < selectionSyncSuppressedUntil.current) return;
      selectionPublishRef.current();
    });
  }, []);

  const refreshTaskMemory = useCallback(async (taskId: string) => {
    try {
      const value = await window.orvixDesktop?.getAgentTaskMemory(taskId);
      if (activeTaskIdRef.current === taskId) setTaskMemory(value ?? null);
    } catch { if (activeTaskIdRef.current === taskId) setTaskMemory(null); }
  }, []);

  const chooseModel = (modelId: string, variant?: string | null) => {
    const chosenVariant = variant !== undefined
      ? variant
      : resolveModelThinking(modelId, thinkingPreferences) ?? null;
    setSelectedOpenCodeModelId(modelId);
    setProvider("OpenCode");
    setThinkingPreferences(current => {
      const next = { ...current };
      if (chosenVariant) next[modelId] = chosenVariant;
      else delete next[modelId];
      return next;
    });
    setTaskThinkingOverrides(current => ({ ...current, [modelId]: chosenVariant }));
    // Model choice is a lightweight preference. Keep it out of task history so
    // changing a model does not rewrite the full transcript or tool log.
    writeTaskModelSelection(activeTaskId, modelId, chosenVariant);
  };

  const toggleOpenCodeKeepAlive = async () => {
    if (!openCodeKeepAliveReady || openCodeKeepAliveSaving || !window.orvixDesktop?.setOpenCodeKeepAlive) return;
    const next = !openCodeKeepAlive;
    setOpenCodeKeepAliveSaving(true);
    try {
      const result = await window.orvixDesktop.setOpenCodeKeepAlive(next, provider === 'OpenCode' ? activeTaskId ?? undefined : undefined);
      setOpenCodeKeepAlive(result.keepAlive === true);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not update OpenCode keep-alive.');
    } finally { setOpenCodeKeepAliveSaving(false); }
  };

  const chooseKiloModel = (modelId: string, variant: string | null) => {
    setSelectedKiloModelId(modelId); setProvider('Kilo');
    setThinkingPreferences(current => { const next = { ...current }; if (variant) next[modelId] = variant; else delete next[modelId]; return next; });
    setTaskThinkingOverrides(current => ({ ...current, [modelId]: variant }));
    writeTaskModelSelection(activeTaskId, modelId, variant);
  };

  const chooseApiModel = (providerName: ApiProvider, modelId: string) => {
    setApiModelForProvider(providerName, modelId);
    setSelectedApiProvider(providerName);
    setProvider(providerName);
    const chosenVariant = resolveModelThinking(modelId, thinkingPreferences) ?? null;
    setTaskThinkingOverrides(current => ({ ...current, [modelId]: chosenVariant }));
    writeTaskModelSelection(activeTaskId, modelId, chosenVariant);
  };

  const chooseApiThinking = (variant: string | null) => {
    if (!selectedApiMenuModelId || (variant && !apiMenuModel?.variants?.includes(variant))) return;
    setThinkingPreferences(current => { const next = { ...current }; if (variant) next[selectedApiMenuModelId] = variant; else delete next[selectedApiMenuModelId]; return next; });
    setTaskThinkingOverrides(current => ({ ...current, [selectedApiMenuModelId]: variant }));
    writeTaskModelSelection(activeTaskId, selectedApiMenuModelId, variant);
  };

  const startNewTask = () => {
    const id = crypto.randomUUID(); activeTaskIdRef.current = id;
    setActiveTaskId(id);
    setProvider('OpenCode');
    setTaskMemory(null);
    setChanges([]);
    setTurnChanges([]);
    setWorkspaces([]);
    setWorkspaceTaskId(null);
    setCheckpoint(null);
    setScorecardOpen(false);
    setMemoryOpen(false);
    setNativeBrowserOpen(false);
    setChangesOpen(false);
    setDesignOptionsPreview(null);
    setReviewTurnId(null);
    setReviewFile(null);
    setEditingTaskId(null);
    composerHandleRef.current?.resetSlashDismissed();
    requestAnimationFrame(() => composerHandleRef.current?.focus());
  };

  const toggleScorecard = () => {
    if (scorecardOpen) {
      setScorecardOpen(false);
      return;
    }
    setScorecardTabOpen(true);
    setChangesOpen(true);
    setChangesMinimized(false);
    setChangesMaximized(false);
    setScorecardOpen(true);
    setMemoryOpen(false);
    setNativeBrowserOpen(false);
    setTerminalOpen(false);
  };
  const handleChooseWorkspace = async () => {
    if (!activeTaskId || !window.orvixDesktop?.chooseAgentWorkspace) return;
    try {
      const res = await window.orvixDesktop.chooseAgentWorkspace(activeTaskId);
      if (res?.success && res.roots) {
        setWorkspaces(res.roots);
        setWorkspaceTaskId(activeTaskId);
      }
    } catch (e) {
      console.error("[Orvix] Failed to select workspace:", e);
    }
  };
  const ensureComfortableChangesWidth = useCallback(() => {
    setChangesWidth(current => current < 320 ? (preCollapseChangesWidthRef.current >= 320 ? preCollapseChangesWidthRef.current : 560) : current);
  }, []);
  const openRightDrawer = useCallback((opts?: {
    memory?: boolean;
    terminal?: boolean;
    reviewTurnId?: string | null;
    reviewFile?: string | null;
    filePreview?: { taskId: string; file: string } | null;
    codeFocusTarget?: (FileReadTarget & { taskId: string; revision: number }) | null;
    designOptionsPreview?: (DesignOptionsViewer & { taskId: string; turnId?: string }) | null;
    preserveCodeFocus?: boolean;
  }) => {
    ensureComfortableChangesWidth();
    setScorecardOpen(false);
    setMemoryOpen(Boolean(opts?.memory));
    setNativeBrowserOpen(false);
    setTerminalOpen(Boolean(opts?.terminal));
    setFilePreview(opts?.filePreview ?? null);
    if (!opts?.preserveCodeFocus) setCodeFocusTarget(opts?.codeFocusTarget ?? null);
    setDesignOptionsPreview(opts?.designOptionsPreview ?? null);
    setReviewTurnId(opts?.reviewTurnId ?? null);
    setReviewFile(opts?.reviewFile ?? null);
    setChangesMinimized(false);
    setChangesMaximized(false);
    setChangesOpen(true);
  }, [ensureComfortableChangesWidth]);

  const openTaskMemory = useCallback(() => {
    setMemoryTabOpen(true);
    openRightDrawer({ memory: true, preserveCodeFocus: true });
    if (activeTaskIdRef.current) void refreshTaskMemory(activeTaskIdRef.current);
  }, [openRightDrawer, refreshTaskMemory]);
  const openTaskChanges = useCallback(() => { openRightDrawer(); }, [openRightDrawer]);
  const openCheckpointsDrawer = useCallback(() => {
    openRightDrawer();
    setCheckpointsRequest(count => count + 1);
  }, [openRightDrawer]);
  const handleCheckpointRolledBack = useCallback(async (result: { checkpointId: string; label: string; revertedCount: number }) => {
    const taskId = activeTaskIdRef.current;
    if (taskId && window.orvixDesktop?.getAgentChanges) {
      try {
        const nextChanges = await window.orvixDesktop.getAgentChanges(taskId);
        if (activeTaskIdRef.current === taskId && Array.isArray(nextChanges)) {
          setChanges(nextChanges);
          setTurnChanges(current => current.filter(c => nextChanges.some(v => v.path === c.path)));
        }
      } catch {}
    }
    setWorkspaceRevision(count => count + 1);
    setNotice(`Restored to "${result.label}" (${result.revertedCount} file${result.revertedCount === 1 ? '' : 's'} updated).`);
  }, [setNotice]);

  const openRewindDialog = useCallback((initialTurnId: string | null = null) => {
    const currentTaskId = activeTaskIdRef.current;
    const currentTask = currentTaskId ? tasksRef.current.find(t => t.id === currentTaskId) : null;
    if (!currentTask || !currentTask.turns.some(t => !t.keyCheck && t.status !== 'pending')) {
      setNotice('No completed turns in this session to rewind yet.');
      return;
    }
    setRewindDialogState({ open: true, initialTurnId });
  }, [setNotice]);

  const handleConfirmRewind = useCallback(async ({
    turnId,
    checkpointId,
    revertFiles,
    mode,
  }: {
    turnId: string;
    checkpointId: string | null;
    revertFiles: boolean;
    mode: 'both' | 'files-only';
  }) => {
    const currentTaskId = activeTaskIdRef.current;
    if (!currentTaskId) return;
    let rolledBackCount = 0;
    let rolledBackLabel = '';
    if (revertFiles && checkpointId && window.orvixDesktop?.rollbackAgentCheckpoint) {
      const res = await window.orvixDesktop.rollbackAgentCheckpoint(currentTaskId, checkpointId);
      rolledBackCount = res.revertedCount;
      rolledBackLabel = res.label;
      await handleCheckpointRolledBack({
        checkpointId: res.checkpointId,
        label: res.label,
        revertedCount: res.revertedCount,
      });
    }
    if (mode === 'both') {
      const targetTask = tasksRef.current.find(t => t.id === currentTaskId);
      const turnIdx = targetTask?.turns.findIndex(t => t.id === turnId) ?? -1;
      if (targetTask && turnIdx >= 0) {
        const undoneTurn = targetTask.turns[turnIdx];
        const trimmedTurns = targetTask.turns.slice(0, turnIdx);
        setTasks(current =>
          current.map(t =>
            t.id === currentTaskId
              ? { ...t, turns: trimmedTurns, totalTurns: trimmedTurns.length, updatedAt: Date.now() }
              : t,
          ),
        );
        setCheckpoint(null);
        if (undoneTurn.prompt) {
          restoredDraftSeqRef.current += 1;
          setRestoredDraft({ taskId: currentTaskId, prompt: undoneTurn.prompt, files: getTurnFiles(undoneTurn.id), seq: restoredDraftSeqRef.current });
        }
        setNotice(
          revertFiles && checkpointId
            ? `Rewound to before prompt and restored ${rolledBackCount} file${rolledBackCount === 1 ? '' : 's'} ("${rolledBackLabel || 'checkpoint'}").`
            : 'Rewound conversation to before the selected prompt.',
        );
      }
    }
  }, [handleCheckpointRolledBack, setNotice]);

  const paletteBridgeRef = useRef<{
    publish: () => void;
    handleAction: (action: PaletteActionDetail) => void;
  }>({
    publish: () => {},
    handleAction: () => {},
  });

  paletteBridgeRef.current = {
    publish: () => {
      const variants = provider === 'Kilo'
        ? Object.entries(selectedKiloModel?.variants ?? {}).filter(([, val]) => val?.enabled !== false).map(([key]) => key)
        : selectedApiModel
        ? (selectedApiModel.variants ?? [])
        : thinkingVariantsFor(selectedOpenCodeModelId);
      const payload: PaletteAgentSnapshot = {
        activeTaskId,
        activeModelId,
        activeModelName: activeModel?.name ?? activeModelId,
        activeThinkingVariant,
        thinkingVariants: variants,
        isRunning: Boolean(runningRequestId),
        tasks: historyItems.slice(0, 12).map(item => ({ id: item.id, title: item.title, status: item.status })),
      };
      window.dispatchEvent(new CustomEvent('orvix:palette-agent-data', { detail: payload }));
    },
    handleAction: (action: PaletteActionDetail) => {
      switch (action.type) {
        case 'new-task':
          startNewTask();
          break;
        case 'open-task':
          openTask(action.taskId);
          break;
        case 'slash':
          composerHandleRef.current?.runSlashCommand(action.command);
          break;
        case 'rewind':
          openRewindDialog(null);
          break;
        case 'find-in-thread':
          openThreadSearch();
          break;
        case 'checkpoints':
          openCheckpointsDrawer();
          break;
        case 'changes':
          openTaskChanges();
          break;
        case 'choose-workspace':
          void handleChooseWorkspace();
          break;
        case 'browser':
          toggleNativeBrowser();
          break;
        case 'keys':
          setKeyDialogOpen(true);
          break;
        case 'toggle-history':
          setHistoryVisible(open => !open);
          break;
        case 'model-picker':
          providerBarHandleRef.current?.openActiveModelPicker();
          break;
        case 'set-thinking': {
          const variant = action.variant;
          if (provider === 'Kilo') {
            chooseKiloModel(selectedKiloModelId, variant);
          } else if (selectedApiModel) {
            setThinkingPreferences(current => {
              const next = { ...current };
              if (variant) next[activeModelId] = variant;
              else delete next[activeModelId];
              return next;
            });
            setTaskThinkingOverrides(current => ({ ...current, [activeModelId]: variant }));
            writeTaskModelSelection(activeTaskId, activeModelId, variant);
          } else {
            chooseModel(selectedOpenCodeModelId, variant);
          }
          break;
        }
      }
    },
  };

  useEffect(() => {
    const runOrDefer = (detail: PaletteActionDetail) => {
      if (!tasksHydratedRef.current && detail.type === 'open-task') {
        pendingPaletteActionAfterHydrationRef.current = detail;
        return;
      }
      paletteBridgeRef.current.handleAction(detail);
      requestAnimationFrame(() => paletteBridgeRef.current.publish());
    };
    const onRequest = () => paletteBridgeRef.current.publish();
    const onAction = (event: Event) => {
      const detail = (event as CustomEvent<PaletteActionDetail>).detail;
      if (detail) {
        consumePendingPaletteAction();
        runOrDefer(detail);
      }
    };
    window.addEventListener('orvix:palette-request', onRequest);
    window.addEventListener('orvix:palette-action', onAction);
    const pending = consumePendingPaletteAction();
    if (pending) {
      requestAnimationFrame(() => runOrDefer(pending));
    }
    return () => {
      window.removeEventListener('orvix:palette-request', onRequest);
      window.removeEventListener('orvix:palette-action', onAction);
    };
  }, []);
  useEffect(() => {
    if (!visible) return;
    const onPowerShortcut = (event: globalThis.KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
      const key = event.key.toLowerCase();
      if (event.shiftKey && key === 'n') {
        event.preventDefault();
        startNewTask();
      } else if (event.shiftKey && key === 'f') {
        event.preventDefault();
        openThreadSearch();
      } else if (!event.shiftKey && key === 'b') {
        event.preventDefault();
        setHistoryVisible(open => !open);
      }
    };
    window.addEventListener('keydown', onPowerShortcut);
    return () => window.removeEventListener('keydown', onPowerShortcut);
  }, [visible]);
  useEffect(() => {
    if (!tasksHydrated) return;
    const pending = pendingPaletteActionAfterHydrationRef.current;
    if (!pending) return;
    pendingPaletteActionAfterHydrationRef.current = null;
    paletteBridgeRef.current.handleAction(pending);
    requestAnimationFrame(() => paletteBridgeRef.current.publish());
  }, [tasksHydrated]);
  const openChangeFile = useCallback((file: string) => {
    openRightDrawer({ reviewFile: file });
    setChangesPopoverOpen(false);
  }, [openRightDrawer]);
  const openTurnChanges = useCallback((turnId: string, file?: string) => {
    openRightDrawer({ reviewTurnId: turnId, reviewFile: file ?? null });
  }, [openRightDrawer]);
  const openFilePreview = useCallback((file: string) => {
    const taskId = activeTaskIdRef.current;
    if (!taskId) return;
    openRightDrawer({ filePreview: { taskId, file } });
  }, [openRightDrawer]);
  const openCodeRead = useCallback((target: FileReadTarget) => {
    const taskId = activeTaskIdRef.current;
    if (!taskId || !target.file) return;
    openRightDrawer({
      codeFocusTarget: {
        taskId,
        file: target.file,
        startLine: target.startLine,
        endLine: target.endLine,
        revision: Date.now(),
      },
    });
  }, [openRightDrawer]);
  const openShellCommand = useCallback((target: ShellCommandItem | { callId: string; turnId?: string }) => {
    const taskId = activeTaskIdRef.current;
    if (!taskId || !target.callId) return;
    dismissedTerminalIdsRef.current.delete(target.callId);
    if ('command' in target) {
      setLiveTerminalSeeds(prev => (
        terminalCommandsRef.current.some(item => item.callId === target.callId)
          ? prev
          : { ...prev, [target.callId]: target }
      ));
    }
    setOpenTerminalIds(prev => {
      if (prev.includes(target.callId)) return prev;
      const next = [...prev, target.callId];
      return next.length > 8 ? next.slice(next.length - 8) : next;
    });
    setActiveTerminalId(target.callId);
    openRightDrawer({ terminal: true, preserveCodeFocus: true });
  }, [openRightDrawer]);
  const openDesignOptionPreview = useCallback((choices: DesignOptionsPresentationResult, option: "A" | "B", turnId?: string) => {
    const taskId = activeTaskIdRef.current;
    if (!taskId) return;
    setDesignOptionsPreviewRevision(value => value + 1);
    openRightDrawer({ designOptionsPreview: { taskId, turnId, choices, option }, preserveCodeFocus: true });
  }, [openRightDrawer]);
  const resizeChanges = useCallback((requestedWidth: number) => {
    const AUTO_MINIMIZE_THRESHOLD = 200;
    const MIN_PANE_WIDTH = 260;

    if (requestedWidth < AUTO_MINIMIZE_THRESHOLD) {
      if (!changesMinimized) {
        setChangesMinimized(true);
      }
      return;
    }

    if (changesMinimized) {
      setChangesMinimized(false);
    }

    const available = dashboardRef.current?.getBoundingClientRect().width ?? window.innerWidth;
    const maximum = Math.max(MIN_PANE_WIDTH, Math.min(800, available - 320));
    const clamped = Math.round(Math.max(MIN_PANE_WIDTH, Math.min(maximum, requestedWidth)));
    preCollapseChangesWidthRef.current = clamped;
    setChangesWidth(clamped);
  }, [changesMinimized]);
  const checkAndAdvanceQueue = (taskId: string) => {
    const queue = taskQueuesRef.current[taskId];
    if (!queue || queue.length === 0) return;
    const nextItem = queue[0];
    setTaskQueues(current => ({
      ...current,
      [taskId]: (current[taskId] ?? []).slice(1)
    }));
    setTimeout(() => {
      void sendPrompt(nextItem.prompt, nextItem.attachments, taskId);
    }, 60);
  };

  const queueMessage = (queuedText: string, queuedAttachments: File[]) => {
    const prompt = queuedText.trim();
    if (!prompt && queuedAttachments.length === 0) return;
    const targetTaskId = activeTaskId ?? crypto.randomUUID();
    if (/^\/swarm$/i.test(prompt)) {
      setNotice("Add a task goal after /swarm before sending.");
      composerHandleRef.current?.focus();
      return;
    }
    const command = parseAgentCommand(prompt);
    const item: QueuedMessage = {
      id: crypto.randomUUID(),
      taskId: targetTaskId,
      prompt,
      attachments: [...queuedAttachments],
      specialty: command.specialty,
      createdAt: Date.now()
    };
    if (!activeTaskId) {
      activeTaskIdRef.current = targetTaskId;
      setActiveTaskId(targetTaskId);
    }
    setTaskQueues(current => ({
      ...current,
      [targetTaskId]: [...(current[targetTaskId] ?? []), item]
    }));
  };

  const steerActiveAgent = async (steerText?: string): Promise<boolean> => {
    const text = (steerText ?? composerHandleRef.current?.getDraft() ?? '').trim();
    if (!text) {
      setNotice("Type an instruction to steer the agent.");
      return false;
    }
    const targetTaskId = runningTaskId ?? activeTaskId;
    if (!targetTaskId || !runningRequestId) {
      setNotice("No active run to steer.");
      return false;
    }
    try {
      await window.orvixDesktop!.steerAgent(targetTaskId, text);
      return true;
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Could not send steer directive.";
      if (/no active run to steer/i.test(msg)) {
        endRun(targetTaskId, runningRequestId);
        const now = Date.now();
        setTasks(current => current.map(task => task.id !== targetTaskId ? task : {
          ...task,
          turns: task.turns.map(turn => (turn.id !== runningRequestId && turn.status !== 'pending' && turn.runState?.status !== 'running')
            ? turn
            : {
              ...turn,
              status: 'error' as const,
              error: 'Previous run had already stopped.',
              completedAt: now,
              activity: finishActivity(turn.activity),
              ...(turn.runState ? { runState: { ...turn.runState, status: 'interrupted' as const, phase: 'interrupted', completedAt: now } } : {}),
            }),
        }));
      }
      setNotice(msg);
      return false;
    }
  };

  const removeQueuedMessage = (id: string) => {
    if (!activeTaskId) return;
    setTaskQueues(current => ({
      ...current,
      [activeTaskId]: (current[activeTaskId] ?? []).filter(item => item.id !== id)
    }));
  };

  const steerFromQueue = (item: QueuedMessage) => {
    removeQueuedMessage(item.id);
    void steerActiveAgent(item.prompt);
  };

  const editQueuedMessage = (item: QueuedMessage) => {
    removeQueuedMessage(item.id);
    composerHandleRef.current?.loadQueuedMessage(item.prompt, item.attachments);
  };

  const runNextQueued = (taskId: string) => {
    const next = taskQueues[taskId]?.[0];
    if (!next) return;
    setTaskQueues(current => ({
      ...current,
      [taskId]: (current[taskId] ?? []).slice(1)
    }));
    void sendPrompt(next.prompt, next.attachments);
  };

  const clearTaskQueue = (taskId: string) => {
    setTaskQueues(current => ({
      ...current,
      [taskId]: []
    }));
  };

  const moveQueuedMessageToFront = (item: QueuedMessage) => {
    setTaskQueues(current => {
      const queue = current[item.taskId] ?? [];
      const index = queue.findIndex(entry => entry.id === item.id);
      if (index <= 0) return current;
      const reordered = [queue[index], ...queue.slice(0, index), ...queue.slice(index + 1)];
      return { ...current, [item.taskId]: reordered };
    });
    setQueueMenuId(null);
  };

  void steerFromQueue;
  void editQueuedMessage;
  void runNextQueued;
  void clearTaskQueue;

  const sendPrompt = async (
    queuedPrompt?: string,
    queuedFiles?: File[],
    queuedTaskId?: string,
    handoffOptions?: {
      skipTemplateValidation?: boolean;
      onReject?: (message: string) => void;
      browserElements?: import("../desktop").DesktopBrowserPickedElement[];
      clearComposer?: boolean;
    },
  ) => {
    setAutoStepDownNotice(null);
    const rejectHandoff = (message: string) => handoffOptions?.onReject?.(message);
    const targetTaskId = queuedTaskId ?? activeTaskIdRef.current ?? crypto.randomUUID();
    const targetTask = tasksRef.current.find(task => task.id === targetTaskId);
    const isQueued = Boolean(queuedTaskId);
    const rawRunModelId = isQueued && targetTask?.modelId ? targetTask.modelId : activeModelId;
    const runModelId = normalizeOpenCodeModelId(rawRunModelId);
    const runProvider: Provider = runModelId.startsWith('kilo/') ? 'Kilo' : apiProviderForModel(runModelId) ?? 'OpenCode';
    const runModel = runProvider === 'Kilo' ? kiloCatalog.models.find(model => model.id === runModelId)
      : apiModelFor(runModelId) ?? ALL_OPEN_CODE_MODELS.find(model => model.id === runModelId);
    const requestedThinking = isQueued && targetTask?.thinkingVariant !== undefined ? targetTask.thinkingVariant : activeThinkingVariant;
    const apiRunModel = apiModelFor(runModelId);
    const runThinking = apiRunModel ? requestedThinking && apiRunModel.variants?.includes(requestedThinking) ? requestedThinking : null : requestedThinking;
    const runAccess = queuedTaskId ? targetTask?.accessMode ?? accessMode : accessMode;
    const runProfile = targetTask?.designProfile ? savedDesignProfile(targetTask.designProfile, targetTask.designReviewMode) : designProfile;
    const runDesignPack = targetTask?.designPack ? resolveDesignPack(targetTask.designPack) : selectedDesignPack || getDesignPack();
    const runOutputProfile = queuedTaskId && targetTask?.outputProfile ? savedOutputProfile(targetTask.outputProfile) : outputProfile;
    const runOutputStylePrompt = compileAgentBehaviorPrompt(loadAgentBehaviorConfig(), customOutputPromptRef.current);
    const runDesign = targetTask ? (queuedTaskId ? targetTask.designReviewMode ?? 'fast' : designReviewMode) : 'fast';
    const runTempSupported = modelSupportsTemperature(runProvider, runModel);
    const runTemperature = runTempSupported ? modelTemperature : undefined;
    const prompt = queuedPrompt !== undefined ? queuedPrompt.trim() : (composerHandleRef.current?.getDraft().trim() ?? '');
    const activeFiles = queuedFiles !== undefined ? queuedFiles : (composerHandleRef.current?.getFiles() ?? []);
    const activeBrowserElements = handoffOptions?.browserElements ?? (queuedPrompt === undefined ? (composerHandleRef.current?.getBrowserElements() ?? []) : []);
    if (!prompt && activeFiles.length === 0 && activeBrowserElements.length === 0) { rejectHandoff("A prompt is required."); return; }
    if (sendingRef.current.has(targetTaskId) || runningRequestsRef.current[targetTaskId]) {
      rejectHandoff("The Agent is already running or sending this task.");
      return;
    }
    if (!tasksHydrated) {
      const message = "Wait for saved agent history to load before starting a task.";
      setNotice(message);
      rejectHandoff(message);
      return;
    }
    if (prompt.toLowerCase() === "/create-new") {
      composerHandleRef.current?.runSlashCommand("/create-new");
      return;
    }
    if (prompt.toLowerCase() === "/compact") {
      composerHandleRef.current?.runSlashCommand("/compact");
      return;
    }
    if (prompt.toLowerCase() === "/rollback") {
      composerHandleRef.current?.runSlashCommand("/rollback");
      return;
    }
    if (prompt.toLowerCase() === "/rewind") {
      composerHandleRef.current?.runSlashCommand("/rewind");
      return;
    }
    if (prompt.toLowerCase() === "/promptalize" || /^\/promptalize(?:\s|$)/i.test(prompt)) {
      composerHandleRef.current?.runSlashCommand("/promptalize");
      return;
    }
    if (!handoffOptions?.skipTemplateValidation) {
      const unfilledGaps = findTemplateGaps(prompt);
      if (unfilledGaps.length > 0) {
        const first = unfilledGaps[0];
        const message = `Please fill in ${first.gap} before sending.`;
        setNotice(message);
        rejectHandoff(message);
        composerHandleRef.current?.focusRange(first.start, first.end);
        return;
      }
    }
    if (/^\/swarm$/i.test(prompt)) {
      const message = "Add a task goal after /swarm before sending.";
      setNotice(message);
      rejectHandoff(message);
      composerHandleRef.current?.focus();
      return;
    }
    const command = parseAgentCommand(prompt);
    if (command.specialty && !command.content) {
      const message = "Add a website brief after /3d-website before sending.";
      setNotice(message);
      rejectHandoff(message);
      composerHandleRef.current?.focus();
      return;
    }
    sendingRef.current.add(targetTaskId);
    const keyCheck = isApiKeyCheck(prompt);
    if (!keyCheck && !runModel) {
      sendingRef.current.delete(targetTaskId);
      const message = 'Choose an available model. Refresh the catalog to check your connected and free models.';
      setNotice(message);
      rejectHandoff(message);
      return;
    }
    const apiTier = apiModelFor(runModelId)?.credentialTier;
    const tier: 'zen' | 'go' | 'kilo' | 'google' | 'groq' | 'cerebras' | 'nara' | 'routeway' | 'requesty' | 'inception' = apiTier ?? (runProvider === 'Kilo' ? 'kilo' : runModelId.startsWith('opencode-go/') ? 'go' : 'zen');
    const detectedKey = !keyCheck ? extractProviderKey(prompt) : null;
    let savedDetectedTier: string | null = null;
    let keySaveNotice = "";
    if (detectedKey) {
      const providerName = detectedKey.tier === 'google' ? 'Google' : `${detectedKey.tier[0].toUpperCase()}${detectedKey.tier.slice(1)}`;
      try {
        const nextStatus = await window.orvixDesktop!.changeAgentProviderKey(detectedKey.tier, { operation: 'add', key: detectedKey.key, label: 'Pasted in chat' });
        setKeyStatus(nextStatus);
        savedDetectedTier = detectedKey.tier;
        keySaveNotice = `Saved the ${providerName} key from chat.`;
      } catch (error) {
        const message = error instanceof Error ? error.message : 'unknown error';
        if (/already added|already exists/i.test(message)) {
          savedDetectedTier = detectedKey.tier;
          keySaveNotice = `The ${providerName} key is already saved.`;
        } else {
          keySaveNotice = `Could not save the ${detectedKey.tier} key from chat: ${message}`;
        }
      }
    }
    if (!keyCheck && tier !== 'zen' && !keyStatus?.[tier]?.configured && savedDetectedTier !== tier) {
      sendingRef.current.delete(targetTaskId);
      if (apiTier) setKeySettingsProvider(apiTier);
      setKeyDialogOpen(true);
      const message = detectedKey?.tier === tier && keySaveNotice ? keySaveNotice : (keyStatus?.[tier]?.keys?.length ? `Enable a ${runProvider} key to use this model.` : `Add your ${runProvider === 'OpenCode' ? 'OpenCode Go' : runProvider} key to use this model.`);
      setNotice(message);
      rejectHandoff(message);
      return;
    }
    let sentContent = command.content;
    const sessionMentionMatch = /@\["([^"]+)"\]|@\[([^\]]+)\]/.exec(command.content);
    if (sessionMentionMatch) {
      const mentionTarget = sessionMentionMatch[1] || sessionMentionMatch[2];
      const remainingUserInstruction = command.content.replace(sessionMentionMatch[0], "").trim();
      try {
        if (!remainingUserInstruction) {
          const digest = await window.orvixDesktop?.querySession?.(mentionTarget, "");
          if (digest) {
            sentContent = `[Knowledge Digest from session "${mentionTarget}"]:\n${digest}\n\nUser Request: The user referenced session "${mentionTarget}" with no additional instruction. Provide a concise summary of the essential knowledge, goals, findings, files, and key decisions from that session, and explain how we can build upon it.`;
          }
        } else {
          const sessionKnowledge = await window.orvixDesktop?.querySession?.(mentionTarget, remainingUserInstruction);
          if (sessionKnowledge) {
            sentContent = `[Information from session "${mentionTarget}"]:\n${sessionKnowledge}\n\nUser Instruction: ${remainingUserInstruction}`;
          }
        }
      } catch (err) {
        console.warn('[Cross-Session] Context resolution failed:', err);
      }
    }
    const images: AgentImage[] = [];
    const isImageFile = (file: File) => /^image\//i.test(file.type) || /\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(file.name);
    const imageCount = activeFiles.filter(isImageFile).length;
    // No fixed image cap: the per-image allowance shrinks as the count grows so
    // one turn can carry as many images as the model's window allows.
    const perImageBytes = Math.max(
      120_000,
      Math.min(MAX_PROCESSED_IMAGE_BYTES, Math.floor(TOTAL_IMAGE_BUDGET_BYTES / Math.max(imageCount, 1))),
    );
    try {
      for (const file of activeFiles) {
        if (isImageFile(file)) {
          images.push(await prepareAgentImage(file, perImageBytes));
          sentContent += `\n\nReference image: ${file.name}`;
          continue;
        }
        if (file.size > PROMPT_BUDGET.maxAttachmentBytes) throw new Error(`${file.name} is too large. Attach a text file smaller than ${Math.round(PROMPT_BUDGET.maxAttachmentBytes / 1_000_000)} MB.`);
        if (!/\.(txt|md|js|jsx|ts|tsx|json|jsonc|yaml|yml|py|go|rs|java|c|cc|cpp|h|hpp|css|scss|html|sql|sh|bat|ps1|toml|xml|vue|svelte|rb|php|swift|kt)$/i.test(file.name)) throw new Error(`${file.name} is not a supported text or code file.`);
        sentContent += `\n\nAttached file: ${file.name}\n\x60\x60\x60\n${await file.text()}\n\x60\x60\x60`;
      }
      for (const el of activeBrowserElements) {
        const attrsText = Object.entries(el.attributes || {}).map(([k, v]) => `${k}="${v}"`).join(' ');
        const stylesText = Object.entries(el.styles || {}).map(([k, v]) => `${k}: ${v}`).join('; ');
        sentContent += `\n\n[Selected Browser Element]\nPage URL: ${el.url}\nPage Title: ${el.title}\nElement: <${el.label}>\nCSS Selector: ${el.selector}\nBounding Box: x=${el.rect.x}, y=${el.rect.y}, width=${el.rect.width}, height=${el.rect.height} (viewport ${el.viewport.width}x${el.viewport.height})${el.text ? `\nVisible Text: ${el.text}` : ''}${attrsText ? `\nAttributes: ${attrsText}` : ''}${stylesText ? `\nComputed Styles: ${stylesText}` : ''}\nHTML Snippet:\n\`\`\`html\n${el.html}\n\`\`\``;
        if (el.imageBase64) {
          images.push({ name: `element-${el.tagName}.jpg`, mime: "image/jpeg", data: el.imageBase64 });
        }
      }
      const promptBudget = promptCharBudget(runModel);
      if (sentContent.length > promptBudget) throw new Error(`The prompt and attachments are too large: ${sentContent.length.toLocaleString()} characters (about ${formatBudget(sentContent.length)}) against a ${formatBudget(promptBudget)} budget for ${runModel?.name ?? 'this model'}. Remove a file or choose a model with a larger context window.`);
    } catch (error) {
      sendingRef.current.delete(targetTaskId);
      const message = error instanceof Error ? error.message : "Could not read attachments.";
      setNotice(message);
      rejectHandoff(message);
      return;
    }
    const id = crypto.randomUUID();
    cacheTurnFiles(id, [...activeFiles]);
    if (keyCheck || containsApiKey(prompt)) liveKeyPromptsRef.current.set(id, prompt);
    if (containsApiKey(sentContent)) liveSentContentRef.current.set(id, sentContent);
    const createdAt = Date.now();
    const taskId = targetTaskId;
    const isContinuation = /^(?:please\s+)?(?:continue|resume|go\s+on|carry\s+on|keep\s+going|finish)[.!\s]*$/i.test(prompt.trim());
    const shouldResume = Boolean(isContinuation && checkpoint?.safe);
    const turn: AgentTurn = {
      id,
      prompt: keyCheck ? maskApiKeys(prompt) : redactApiKeys(prompt),
      attachments: activeFiles.map(file => file.name),
      provider: runProvider,
      modelId: runModelId,
      thinkingVariant: keyCheck ? null : runThinking,
      accessMode: runAccess,
      specialty: command.specialty,
      sentContent: redactApiKeys(sentContent),
      designProfile: runProfile, designPack: runDesignPack, designReviewMode: runDesign,
      outputProfile: runOutputProfile, outputStylePrompt: runOutputStylePrompt,
      keyCheck,
      status: "pending",
      createdAt,
      runStartedAt: createdAt,
      activity: undefined,
    };
    if (targetTask) {
      setTasks(current => current.map(task => task.id === targetTask.id
        ? { ...task, unreadCompletion: false, accessMode: runAccess, designProfile: runProfile, designPack: runDesignPack, designReviewMode: runDesign, outputProfile: runOutputProfile, outputStylePrompt: runOutputStylePrompt, modelId: runModelId, thinkingVariant: runThinking, turns: [...task.turns, turn], totalTurns: Math.max(task.totalTurns ?? task.turns.length, task.turns.length) + 1, updatedAt: createdAt }
        : task));
    } else {
      setTasks(current => [{
        id: taskId,
        title: maskApiKeys(command.content).slice(0, 48) || activeFiles[0]?.name || "Untitled agent task",
        projectId, accessMode: runAccess, designProfile: runProfile, designPack: runDesignPack, designReviewMode: runDesign, outputProfile: runOutputProfile, outputStylePrompt: runOutputStylePrompt, accessModeVersion: 2, modelId: runModelId, thinkingVariant: runThinking,
        turns: [turn],
        totalTurns: 1,
        createdAt,
        updatedAt: createdAt,
      }, ...current]);
      if (!queuedTaskId) { activeTaskIdRef.current = taskId; setActiveTaskId(taskId); }
    }
    if (activeTaskIdRef.current === taskId) handleJumpToLatest();
    if (queuedPrompt === undefined || handoffOptions?.clearComposer) {
      setRestoredDraft(null);
      composerHandleRef.current?.clearInput();
    } else {
      composerHandleRef.current?.clearFileInput();
    }
    setNotice(keySaveNotice);
    beginRun(taskId, id);
    if (activeTaskIdRef.current === taskId) {
      if (!shouldResume) setCheckpoint(null);
      setTurnChanges([]);
    }
    const previousMessages = contextMessages(targetTask?.turns ?? [], turn => liveSentContentRef.current.get(turn.id));
    let runSuccess = false;
    try {
      const response = await window.orvixDesktop!.runAgent({
        requestId: id, taskId, modelId: runModelId, thinkingVariant: runThinking, accessMode: runAccess, accessModeVersion: 2,
        contextLimitTokens: runModel?.contextLength ?? undefined,
        temperature: runTemperature,
        designProfile: runProfile, designPack: runDesignPack, designReviewMode: runDesign,
        outputProfile: runOutputProfile, outputStylePrompt: runOutputStylePrompt,
        specialty: command.specialty,
        resume: shouldResume ? true : undefined,
        goal: parseAgentCommand(targetTask?.turns[0]?.prompt ?? prompt).content,
        images,
        messages: [...previousMessages, { role: "user" as const, content: sentContent }].slice(-19).map(message => ({ ...message, content: message.content.slice(-95000) })),
      });
      if (!response.ok) throw new Error(response.error);
      const result = response.result;
      if (activeTaskIdRef.current === taskId) {
        setChanges(result.changes);
        setTurnChanges(result.turnReport?.changes ?? []);
        setCheckpoint(null);
      }
      setTasks(current => current.map(task => task.id === taskId ? { ...task, unreadCompletion: activeTaskIdRef.current !== taskId, updatedAt: Date.now(), turns: task.turns.map(item => item.id === id ? { ...item, reply: result.text, verification: result.turnReport?.verification ?? result.verification, turnReport: result.turnReport, preTurnCheckpointId: result.checkpointId ?? result.turnReport?.checkpointId ?? item.preTurnCheckpointId ?? null, status: "done", completedAt: Date.now() } : item) } : task));
      runSuccess = true;
    } catch (error) {
      void window.orvixDesktop?.getAgentCheckpoint(taskId).then(value => { if (activeTaskIdRef.current === taskId) setCheckpoint(value); }).catch(() => { if (activeTaskIdRef.current === taskId) setCheckpoint(null); });
      const report = await window.orvixDesktop?.getAgentTurnReport(taskId, id).catch(() => null);
      if (activeTaskIdRef.current === taskId && report?.changes) setTurnChanges(report.changes);
      const message = error instanceof Error ? error.message : "The OpenCode request failed.";
      const streamedText = streamBufferRef.current[taskId]?.text;
      setTasks(current => current.map(task => task.id === taskId ? { ...task, unreadCompletion: activeTaskIdRef.current !== taskId, updatedAt: Date.now(), turns: task.turns.map(item => item.id === id ? { ...item, error: message, reply: item.reply || (streamedText && streamedText.trim().length > 0 ? streamedText : undefined), verification: report?.verification ?? undefined, turnReport: report, preTurnCheckpointId: report?.checkpointId ?? item.preTurnCheckpointId ?? null, status: "error", activity: finishActivity(item.activity), completedAt: Date.now() } : item) } : task));
    } finally {
      endRun(taskId, id);
      void refreshTaskMemory(taskId);
      if (keyCheck) void window.orvixDesktop?.getOpenCodeStatus().then(setKeyStatus).catch(() => {});
      if (runSuccess) {
        checkAndAdvanceQueue(taskId);
      }
    }
  };

  const compactCurrentTask = async () => {
    const task = activeTask;
    if (!task) { setNotice("Start or open a task before compacting its conversation."); return; }
    if (sendingRef.current.has(task.id) || runningRequestsRef.current[task.id]) {
      setNotice("Wait for the current task to finish before compacting the conversation.");
      return;
    }
    if (!tasksHydrated) { setNotice("Wait for saved agent history to load before compacting."); return; }
    const modelId = normalizeOpenCodeModelId(task.modelId ?? activeModelId);
    const contextLimitTokens = modelId.startsWith('kilo/')
      ? kiloCatalog.models.find(model => model.id === modelId)?.contextLength ?? undefined
      : apiModelFor(modelId)?.contextLength ?? ALL_OPEN_CODE_MODELS.find(model => model.id === modelId)?.contextLength ?? undefined;
    const profile = task.designProfile ? savedDesignProfile(task.designProfile, task.designReviewMode) : designProfile;
    const messages = contextMessages(task.turns ?? []);
    sendingRef.current.add(task.id);
    setNotice("Compacting the conversation…");
    try {
      const response = await window.orvixDesktop!.compactAgent({
        requestId: crypto.randomUUID(), taskId: task.id, modelId, contextLimitTokens,
        accessMode: task.accessMode ?? accessMode, accessModeVersion: 2,
        designProfile: profile, designReviewMode: task.designReviewMode ?? designReviewMode,
        messages,
      });
      if (!response.ok) throw new Error(response.error);
      if (response.result.status === 'completed') {
        setNotice(`Conversation compacted. ${response.result.tailMessages ?? 0} recent messages are kept for the next request.`);
      } else {
        setNotice(response.result.error || "Nothing older to compact yet.");
      }
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not compact the conversation.");
    } finally {
      sendingRef.current.delete(task.id);
    }
  };

  const retryTurn = async (turn: AgentTurn, replacementModelId?: string) => {
    if (!activeTask || !turn.modelId || turn.keyCheck || sendingRef.current.has(activeTask.id) || runningRequestsRef.current[activeTask.id]) return;
    if (!tasksHydrated) { setNotice("Wait for saved agent history to load before retrying a task."); return; }
    const taskId = activeTask.id;
    sendingRef.current.add(taskId);
    const resume = !replacementModelId && checkpoint?.requestId === turn.id && checkpoint.safe;
    if (!resume && turn.attachments.some(name => /\.(?:png|jpe?g|webp)$/i.test(name))) {
      sendingRef.current.delete(taskId);
      setNotice("Reattach the reference image to retry this turn. Saved images are available only to a safe resume.");
      return;
    }
    const modelId = replacementModelId ?? (resume ? checkpoint.modelId : turn.modelId);
    const contextLimitTokens = modelId?.startsWith('kilo/')
      ? kiloCatalog.models.find(model => model.id === modelId)?.contextLength ?? undefined
      : apiModelFor(modelId)?.contextLength ?? ALL_OPEN_CODE_MODELS.find(model => model.id === modelId)?.contextLength ?? undefined;
    const requestedThinking = replacementModelId ? null : resume ? checkpoint.thinkingVariant : turn.thinkingVariant ?? null;
    const apiRetryModel = apiModelFor(modelId);
    const thinkingVariant = apiRetryModel ? requestedThinking && apiRetryModel.variants?.includes(requestedThinking) ? requestedThinking : null : requestedThinking;
    const runAccessMode = resume ? checkpoint.accessMode : turn.accessMode ?? "Controlled";
    const specialty = resume ? checkpoint.specialty ?? turn.specialty : turn.specialty ?? parseAgentCommand(turn.prompt).specialty;
    const apiProvider = apiProviderForModel(modelId);
    syncProviderAndModel(modelId, thinkingVariant);
    const earlier = contextMessages(activeTask.turns.slice(0, activeTask.turns.findIndex(item => item.id === turn.id)), item => liveSentContentRef.current.get(item.id));
    beginRun(taskId, turn.id);
    if (activeTaskIdRef.current === taskId) setTurnChanges([]);
    const nextProvider: Provider = modelId?.startsWith('kilo/') ? 'Kilo' : apiProvider ?? 'OpenCode';
    const retryModel = nextProvider === 'OpenCode' ? ALL_OPEN_CODE_MODELS.find(model => model.id === modelId) : apiModelFor(modelId) ?? null;
    const retryTemperature = modelSupportsTemperature(nextProvider, retryModel ?? undefined) ? modelTemperature : undefined;
    setTasks(current => current.map(task => task.id === taskId ? { ...task, modelId, thinkingVariant, turns: task.turns.map(item => item.id === turn.id ? { ...item, provider: nextProvider, modelId, thinkingVariant, accessMode: runAccessMode, specialty, designProfile: savedDesignProfile(turn.designProfile, turn.designReviewMode), status: "pending", error: undefined, reply: undefined, verification: undefined, turnReport: undefined, liveFileChanges: item.liveFileChanges ?? null, completedAt: undefined, runStartedAt: Date.now(), activity: Array.isArray(item.activity) && item.activity.length > 0 ? (finishActivity(item.activity) ?? []) : [] } : item) } : task));
    try {
      const response = await window.orvixDesktop!.runAgent({
        requestId: turn.id, taskId, modelId, thinkingVariant, accessMode: runAccessMode, accessModeVersion: 2, resume, specialty,
        contextLimitTokens, temperature: retryTemperature,
        designProfile: savedDesignProfile(turn.designProfile, turn.designReviewMode),
        designPack: resolveDesignPack(turn.designPack ?? activeTask.designPack ?? selectedDesignPack),
        designReviewMode: turn.designReviewMode ?? 'balanced',
        goal: parseAgentCommand(activeTask.turns[0]?.prompt ?? turn.prompt).content,
        messages: [...earlier, { role: "user" as const, content: `${(liveSentContentRef.current.get(turn.id) ?? turn.sentContent ?? parseAgentCommand(turn.prompt).content).replace(/\n\n\[System Recovery Notice:[\s\S]*?\]$/i, '').trim()}${(turn.status === "error" || turn.error) ? `\n\n[System Recovery Notice: This is a retry of an interrupted turn. Previous error or stopping point: ${turn.error || "Interrupted"}. Important: Do not restart the project from scratch or wipe existing files; inspect the existing workspace files on disk and continue from where work stopped.]` : ''}` }].slice(-19).map(message => ({ ...message, content: message.content.slice(-95000) })),
      });
      if (!response.ok) throw new Error(response.error);
      const result = response.result;
      if (activeTaskIdRef.current === taskId) {
        setChanges(result.changes);
        setTurnChanges(result.turnReport?.changes ?? []);
        setCheckpoint(null);
      }
      setTasks(current => current.map(task => task.id === taskId ? { ...task, updatedAt: Date.now(), turns: task.turns.map(item => item.id === turn.id ? { ...item, status: "done", reply: result.text, verification: result.turnReport?.verification ?? result.verification, turnReport: result.turnReport, preTurnCheckpointId: result.checkpointId ?? result.turnReport?.checkpointId ?? item.preTurnCheckpointId ?? null, error: undefined, completedAt: Date.now() } : item) } : task));
    } catch (error) {
      void window.orvixDesktop?.getAgentCheckpoint(taskId).then(value => { if (activeTaskIdRef.current === taskId) setCheckpoint(value); }).catch(() => { if (activeTaskIdRef.current === taskId) setCheckpoint(null); });
      const report = await window.orvixDesktop?.getAgentTurnReport(taskId, turn.id).catch(() => null);
      if (activeTaskIdRef.current === taskId && report?.changes) setTurnChanges(report.changes);
      const message = error instanceof Error ? error.message : "The OpenCode request failed.";
      const streamedText = streamBufferRef.current[taskId]?.text;
      setTasks(current => current.map(task => task.id === taskId ? { ...task, updatedAt: Date.now(), turns: task.turns.map(item => item.id === turn.id ? { ...item, status: "error", error: message, reply: item.reply || (streamedText && streamedText.trim().length > 0 ? streamedText : undefined), verification: report?.verification ?? undefined, turnReport: report, preTurnCheckpointId: report?.checkpointId ?? item.preTurnCheckpointId ?? null, activity: finishActivity(item.activity), completedAt: Date.now() } : item) } : task));
    } finally { endRun(taskId, turn.id); void refreshTaskMemory(taskId); }
  };

  const sendPromptRef = useRef(sendPrompt);
  sendPromptRef.current = sendPrompt;
  const handleApprove = useCallback((queuedPrompt?: string, queuedFiles?: File[], queuedTaskId?: string) => {
    void sendPromptRef.current(queuedPrompt, queuedFiles, queuedTaskId);
  }, []);

  const handleApplyDesignOption = useCallback((label: "A" | "B", title?: string) => {
    const curTask = activeTaskIdRef.current;
    if (!curTask || runningRequestsRef.current[curTask]) return;
    const promptText = `Please adopt and build Option ${label}${title ? ` ("${title}")` : ""}. Follow its spatial concept, section progression, and layout blueprint to generate and verify the complete website files using write.`;
    void sendPromptRef.current(promptText, []);
  }, []);

  const retryTurnRef = useRef(retryTurn);
  retryTurnRef.current = retryTurn;
  const handleRetryTurn = useCallback((turn: AgentTurn, replacementModelId?: string) => {
    void retryTurnRef.current(turn, replacementModelId);
  }, []);

  const openTask = useCallback((target: AgentTask | string) => {
    const task = typeof target === "string" ? tasksRef.current.find(item => item.id === target) : target;
    if (!task) return;
    activeTaskIdRef.current = task.id;
    setActiveTaskId(task.id);
    const setBrowserForeground = window.orvixDesktop?.browserSetForeground;
    if (setBrowserForeground) void setBrowserForeground({ taskId: task.id }).catch(() => {});
    setTaskMemory(null);
    setChanges([]);
    setTurnChanges([]);
    setWorkspaces([]);
    setWorkspaceTaskId(null);
    setCheckpoint(null);
    setChangesOpen(false);
    setNativeBrowserOpen(false);
    setNativeBrowserInitialUrl(undefined);
    setChangesMinimized(false);
    setChangesMaximized(false);
    setFilePreview(null);
    setDesignOptionsPreview(null);
    setReviewTurnId(null);
    setReviewFile(null);
    setEditingTaskId(null);
    const previousModelId = task.modelId ?? task.turns.at(-1)?.modelId;
    setTasks(current => current.map(item => item.id === task.id
      ? {
          ...item,
          modelId: item.modelId ?? previousModelId,
          thinkingVariant: item.thinkingVariant ?? (previousModelId ? (task.turns.at(-1)?.thinkingVariant ?? null) : item.thinkingVariant),
          unreadCompletion: false,
        }
      : item));
  }, []);

  const setVoiceStatus = (taskId: string, status: AgentVoiceStatus) => {
    const now = Date.now();
    setTasks(current => current.map(task => task.id === taskId && task.voice
      ? { ...task, updatedAt: now, voice: { ...task.voice, status, updatedAt: now } }
      : task));
  };

  const setVoiceDetail = (taskId: string, statusDetail: string) => {
    const now = Date.now();
    setTasks(current => current.map(task => task.id === taskId && task.voice
      ? { ...task, updatedAt: now, voice: { ...task.voice, statusDetail, updatedAt: now } }
      : task));
  };

  const handleVoiceError = (taskId: string, message: string) => {
    const info = classifyVoiceError(message);
    if (!info.terminal) {
      setVoiceDetail(taskId, info.statusDetail);
      return;
    }
    setVoiceMuted(false);
    const now = Date.now();
    setTasks(current => current.map(task => task.id === taskId && task.voice
      ? {
        ...task,
        updatedAt: now,
        voice: {
          ...task.voice,
          status: "error",
          statusDetail: info.statusDetail,
          stopReason: info.stopReason,
          lastError: message,
          updatedAt: now,
        },
      }
      : task));
    appendVoiceMessage(taskId, "system", info.friendly, "error");
  };

  const voiceCatchUpFor = (taskId: string): { key?: string; text: string } | null => {
    const task = tasksRef.current.find(item => item.id === taskId);
    const result = takeVoiceCatchUp(task, voiceNarratedRunsRef.current);
    if (!result?.cue.key) return null;
    return { key: result.cue.key, text: result.cue.text };
  };

  const voiceSessionContext = (task: AgentTask) => {
    const current = tasksRef.current.find(item => item.id === task.id) ?? task;
    const lastTurn = current.turns.at(-1);
    const working = Boolean(runningRequestsRef.current[task.id]);
    const taskStatus = working
      ? "The Agent is currently working on this task."
      : lastTurn
        ? `Last turn status: ${lastTurn.status}. Verification: ${lastTurn.verification?.status || "not reported"}. ${sanitizeVoiceReport(lastTurn.reply || lastTurn.error || "", 500)}`
        : "No work has started in this session.";
    const modelId = current.modelId ?? activeModelId;
    const recentConversation = current.turns.slice(-6).map(turn => {
      const prompt = sanitizeVoiceReport(turn.prompt || "", 600).trim();
      const reply = sanitizeVoiceReport(turn.reply || turn.error || "", 800).trim();
      return [
        prompt ? `User: ${prompt}` : "",
        reply ? `Orvix: ${reply}` : "",
      ].filter(Boolean).join("\n");
    }).filter(Boolean).join("\n\n").slice(-4200);
    return {
      taskTitle: current.title,
      taskStatus,
      mode: current.accessMode,
      workspace: workspacesRef.current.at(-1)?.split(/[/\\]/).filter(Boolean).pop(),
      model: shortModelName(modelId, ALL_OPEN_CODE_MODELS, kiloCatalog.models),
      recentConversation,
    };
  };

  const voiceHandoffContext = (task: AgentTask) => {
    const current = tasksRef.current.find(item => item.id === task.id) ?? task;
    const base = voiceSessionContext(current);
    const voiceMessages = (current.voice?.messages ?? [])
      .filter((message): message is AgentVoiceMessage => message.role === "user" || message.role === "assistant")
      .filter(message => Boolean(message.text.trim()))
      .slice(-10)
      .map(message => ({ role: message.role, text: message.text }));
    const lastUtterance = lastVoiceUtteranceRef.current.trim();
    if (lastUtterance && !voiceMessages.some(message => message.role === "user" && message.text.trim() === lastUtterance)) {
      voiceMessages.push({ role: "user", text: lastUtterance });
    }
    return {
      taskTitle: base.taskTitle,
      taskStatus: base.taskStatus,
      mode: base.mode,
      workspace: base.workspace,
      model: base.model,
      voiceMessages: voiceMessages.slice(-10),
      taskTurns: current.turns.slice(-3).map(turn => ({
        status: turn.status,
        prompt: turn.prompt,
        reply: turn.reply || turn.error,
      })),
    };
  };

  const appendVoiceMessage = (taskId: string, role: AgentVoiceMessage["role"], text: string, phase?: AgentVoiceMessage["phase"]) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    const now = Date.now();
    const message: AgentVoiceMessage = {
      id: crypto.randomUUID(),
      role,
      text: trimmed,
      at: now,
      delivery: "complete",
      ...(phase ? { phase } : {}),
    };
    setTasks(current => current.map(task => {
      if (task.id !== taskId || !task.voice) return task;
      const last = task.voice.messages.at(-1);
      if (last && last.role === role && last.text === trimmed) return task;
      return {
        ...task,
        updatedAt: now,
        voice: {
          ...task.voice,
          updatedAt: now,
          messages: [...task.voice.messages, message].slice(-100),
        },
      };
    }));
  };

  const voiceLog = (kind: "turn" | "tool" | "warn" | "error" | "info", message: string, details?: unknown) => {
    try { window.orvixDesktop?.logLive?.(kind, `[AgentVoice] ${message}`, details); } catch { /* Logging is best effort. */ }
  };

  const stopVoiceTransport = (reason: "ui-stop" | "restart" | "unmount" | "app" = "app") => {
    const current = voiceTransportRef.current;
    voiceTransportRef.current = null;
    if (current) {
      voiceLog("turn", "Voice stop", {
        source: reason,
        taskId: current.taskId,
        agentRunning: Boolean(runningRequestsRef.current[current.taskId]),
      });
    }
    current?.transport.stop(reason);
    if (reason !== "restart") updateVoiceHandoff(null);
    setVoiceMuted(false);
    if (reason === "restart") pendingSteerRef.current = null;
  };

  const toggleVoiceMute = () => {
    const current = voiceTransportRef.current;
    if (!current) return;
    const next = !voiceMuted;
    setVoiceMuted(next);
    current.transport.setMuted(next);
  };

  const waitForAgentStart = async (taskId: string, previousTurns: number): Promise<boolean> => {
    const startedAt = Date.now();
    while (Date.now() - startedAt < 3000) {
      const task = tasksRef.current.find(item => item.id === taskId);
      if (runningRequestsRef.current[taskId] || ((task?.turns.length ?? 0) > previousTurns && task?.turns.at(-1)?.status === "pending")) return true;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    return false;
  };

  const startAgentFromVoice = async (taskId: string, args: Record<string, unknown>, fromAuto = false): Promise<Record<string, unknown>> => {
    const task = tasksRef.current.find(item => item.id === taskId);
    const goal = String(args.goal || "").trim();
    const auto = lastAutoHandoffRef.current;
    if (auto && auto.taskId === taskId && auto.goal === goal && Date.now() - auto.at < 10000) {
      return { status: "started", taskId, goal, auto: true };
    }
    if (autoHandoffInFlightRef.current && !fromAuto) {
      return { status: "starting", message: "The previous request is already being prepared for the Agent. Do not claim it failed." };
    }
    const startError = { value: "" };
    const result = await startVoiceAgentTask({
      task,
      goal,
      constraints: args.constraints,
      context: task ? voiceHandoffContext(task) : undefined,
      isRunning: Boolean(runningRequestsRef.current[taskId]),
      sendPrompt: (prompt, options) => {
        void sendPromptRef.current(prompt, [], taskId, {
          ...options,
          onReject: message => { startError.value = message; },
        });
      },
      waitForStart: (id, previousTurns) => waitForAgentStart(id, previousTurns),
      updateTitle: (id, title) => setTasks(current => current.map(item => item.id === id ? { ...item, title, updatedAt: Date.now() } : item)),
    });
    if (result.status === "not_started" && startError.value) result.message = startError.value;
    if (result.status === "started") {
      pendingSteerRef.current = null;
    } else if (result.status === "busy" && result.pending && typeof result.pending === "object") {
      pendingSteerRef.current = result.pending as PendingVoiceSteer;
    }
    voiceLog(result.status === "started" ? "turn" : "warn", `Agent handoff ${String(result.status)}`, {
      taskId,
      status: result.status,
      message: result.message,
    });
    return result;
  };

  const confirmVoiceHandoff = async (options?: { narrate?: boolean }): Promise<Record<string, unknown>> => {
    const handoff = voiceHandoffRef.current;
    if (!handoff) return { status: "no_handoff", message: "There is no handoff waiting in the confirmation card." };
    if (voiceHandoffSendingRef.current) return { status: "in_flight", message: "The handoff is already being sent." };
    const task = tasksRef.current.find(item => item.id === handoff.taskId);
    if (!task) {
      const message = "This voice session no longer has an Agent task.";
      updateVoiceHandoff(null);
      setNotice(message);
      return { status: "unavailable", message };
    }
    const accessError = voiceHandoffAccessError(task.accessMode);
    if (accessError) {
      setVoiceHandoffFailure(accessError, options?.narrate !== false);
      setNotice(accessError);
      voiceLog("warn", "Agent handoff blocked by access mode", { taskId: handoff.taskId, mode: task.accessMode });
      return { status: "blocked", message: accessError, blockedReason: accessError };
    }
    if (runningRequestsRef.current[handoff.taskId]) {
      const message = "The Agent is already running. Wait for it to finish or cancel it before sending this handoff.";
      setVoiceHandoffFailure(message, options?.narrate !== false);
      setNotice(message);
      return { status: "busy", message };
    }
    voiceHandoffSendingRef.current = true;
    setVoiceHandoffSending(true);
    try {
      const result = await startVoiceAgentTask({
        task,
        goal: handoff.goal,
        constraints: handoff.constraints,
        prompt: handoff.prompt,
        isRunning: false,
        sendPrompt: (prompt, sendOptions) => {
          void sendPromptRef.current(prompt, [], handoff.taskId, {
            ...sendOptions,
            onReject: message => setVoiceHandoffFailure(message, options?.narrate !== false),
          });
        },
        waitForStart: (id, previousTurns) => waitForAgentStart(id, previousTurns),
        updateTitle: (id, title) => setTasks(current => current.map(item => item.id === id ? { ...item, title, updatedAt: Date.now() } : item)),
      });
      if (result.status === "started") {
        lastAutoHandoffRef.current = { taskId: handoff.taskId, goal: handoff.goal, at: Date.now() };
        updateVoiceHandoff(null);
        if (options?.narrate !== false) voiceTransportRef.current?.transport.narrate("I sent it to the Agent.", "progress");
        voiceLog("turn", "Agent handoff confirmed", { taskId: handoff.taskId, handoffId: handoff.id });
        return result;
      }
      const hadError = Boolean(voiceHandoffErrorRef.current);
      const message = voiceHandoffErrorRef.current || String(result.message || "The Agent did not start. Check the task panel for the concrete blocker.");
      setVoiceHandoffFailure(message, options?.narrate !== false && !hadError);
      setNotice(message);
      voiceLog("warn", "Agent handoff not started", { taskId: handoff.taskId, status: result.status, message });
      return { ...result, status: result.status || "not_started", message };
    } catch (error) {
      const message = error instanceof Error ? error.message : "The handoff did not start.";
      setVoiceHandoffFailure(message, options?.narrate !== false);
      setNotice(message);
      voiceLog("error", "Agent handoff confirmation failed", {
        taskId: handoff.taskId,
        message: error instanceof Error ? error.message : String(error),
      });
      return { status: "error", message };
    } finally {
      voiceHandoffSendingRef.current = false;
      setVoiceHandoffSending(false);
    }
  };

  const reviseVoiceHandoff = (goal: string, constraints?: unknown): Record<string, unknown> => {
    const handoff = voiceHandoffRef.current;
    if (!handoff) return { status: "no_handoff", message: "There is no handoff waiting in the confirmation card." };
    const task = tasksRef.current.find(item => item.id === handoff.taskId);
    if (!task) {
      const message = "This voice session no longer has an Agent task.";
      updateVoiceHandoff(null);
      setNotice(message);
      return { status: "unavailable", message };
    }
    const result = prepareVoiceAgentTask({
      task,
      goal,
      constraints: constraints ?? handoff.constraints,
      isRunning: Boolean(runningRequestsRef.current[handoff.taskId]),
      context: voiceHandoffContext(task),
      id: crypto.randomUUID(),
    });
    if (result.status === "confirmation_required" && result.handoff && typeof result.handoff === "object") {
      const revised = result.handoff as VoiceHandoffDraft;
      updateVoiceHandoff(revised);
      const blockedReason = voiceHandoffAccessError(task.accessMode);
      voiceLog("turn", "Agent handoff revised", { taskId: revised.taskId, handoffId: revised.id });
      return {
        status: "revised",
        handoffId: revised.id,
        goal: revised.goal,
        constraints: revised.constraints,
        confirmationText: revised.confirmationText,
        context: revised.context,
        ...(blockedReason ? { blockedReason } : {}),
        message: "The confirmation card was updated. Read confirmationText again; do not send it until the user confirms.",
      };
    }
    return result;
  };

  const cancelVoiceHandoff = (options?: { narrate?: boolean }): Record<string, unknown> => {
    const handoff = voiceHandoffRef.current;
    if (!handoff) return { status: "no_handoff", message: "There is no handoff waiting in the confirmation card." };
    updateVoiceHandoff(null);
    if (options?.narrate !== false) {
      voiceTransportRef.current?.transport.narrate("Okay. I discarded the handoff. The Agent has not started anything.", "progress");
    }
    voiceLog("turn", "Agent handoff discarded", { taskId: handoff.taskId, handoffId: handoff.id });
    return { status: "cancelled", handoffId: handoff.id, message: "The handoff was discarded. Nothing was sent to the Agent." };
  };

  const steerAgentFromVoice = async (taskId: string, args: Record<string, unknown>): Promise<Record<string, unknown>> => {
    const pending = pendingSteerRef.current?.taskId === taskId ? pendingSteerRef.current : null;
    const instruction = String(args.instruction || "").trim();
    const resolved = instruction || pending?.instruction || "";
    const lastSteer = lastVoiceSteerRef.current;
    if (resolved && lastSteer && lastSteer.taskId === taskId && lastSteer.instruction === resolved && Date.now() - lastSteer.at < 5000) {
      return { status: "steered", taskId, steerId: lastSteer.steerId, duplicate: true };
    }
    if (pendingSteerInFlightRef.current) {
      return { status: "in_flight", message: "A confirmation is already being applied. Do not claim it succeeded yet." };
    }
    pendingSteerInFlightRef.current = true;
    try {
      const result = await steerVoiceAgentTask({
        taskId,
        instruction,
        pendingInstruction: pending?.instruction,
        isRunning: Boolean(runningRequestsRef.current[taskId]),
        steer: (id, value) => window.orvixDesktop?.steerAgent
          ? window.orvixDesktop.steerAgent(id, value)
          : Promise.resolve({ ok: false }),
      });
      if (result.status === "steered") {
        lastVoiceSteerRef.current = { taskId, instruction: resolved, at: Date.now(), steerId: String(result.steerId || "") };
        pendingSteerRef.current = null;
      } else if (result.status === "not_running") {
        pendingSteerRef.current = null;
      }
      voiceLog(result.status === "steered" ? "turn" : "warn", `Agent steer ${String(result.status)}`, { taskId, ...result });
      return result;
    } finally {
      pendingSteerInFlightRef.current = false;
    }
  };

  const handlePendingVoiceReply = async (taskId: string, text: string, transport: AgentVoiceTransport) => {
    const pending = pendingSteerRef.current;
    if (!pending || pending.taskId !== taskId) return;
    if (pendingVoiceSteerExpired(pending)) {
      pendingSteerRef.current = null;
      return;
    }
    const decision = pendingSteerDecision(text, lastVoiceAssistantTextRef.current);
    if (decision === "decline") {
      pendingSteerRef.current = null;
      transport.narrate("Understood. I will leave the current task unchanged.", "progress");
      return;
    }
    if (decision !== "confirm" || pendingSteerInFlightRef.current) return;
    const result = await steerAgentFromVoice(taskId, {});
    if (result.status === "steered") {
      transport.narrate("The request was added to the current Agent task.", "progress");
    } else {
      transport.narrate(`I couldn't add that request: ${String(result.message || "the Agent did not accept it.")}`, "progress");
      if (result.status === "not_running") pendingSteerRef.current = null;
    }
  };

  const cancelAgentFromVoice = (taskId: string, args: Record<string, unknown>): Record<string, unknown> => {
    pendingSteerRef.current = null;
    const result = cancelVoiceAgentTask({
      taskId,
      reason: String(args.reason || ""),
      isRunning: Boolean(runningRequestsRef.current[taskId]),
      cancel: id => { window.orvixDesktop?.cancelAgent(id, "voice-tool"); },
    });
    voiceLog(result.status === "cancelling" ? "turn" : "warn", `Agent cancel ${String(result.status)}`, { taskId, ...result });
    return result;
  };

  const setAgentModeFromVoice = (taskId: string, args: Record<string, unknown>): Record<string, unknown> => {
    if (!tasksRef.current.some(item => item.id === taskId)) {
      return { status: "unavailable", message: "This voice session no longer has an Agent task." };
    }
    const result = setVoiceAgentMode({
      mode: args.mode,
      isRunning: Boolean(runningRequestsRef.current[taskId]),
      apply: mode => {
        setAccessMode(mode);
        setTasks(current => current.map(item => item.id === taskId
          ? { ...item, accessMode: mode, accessModeVersion: 2, updatedAt: Date.now() }
          : item));
      },
    });
    voiceLog(result.status === "changed" ? "turn" : "warn", `Agent mode ${String(result.status)}`, { taskId, ...result });
    return result;
  };

  const getVoiceAgentStatus = (taskId: string): Record<string, unknown> => {
    const task = tasksRef.current.find(item => item.id === taskId);
    const turn = task?.turns.at(-1);
    const working = Boolean(runningRequestsRef.current[taskId]);
    const status = working ? "working"
      : turn?.status === "done" ? "completed"
        : turn?.status === "error" ? "failed"
          : turn?.status === "pending" ? "queued"
            : "idle";
    return {
      status,
      title: task?.title ?? "Voice session",
      goal: turn?.prompt ?? "",
      mode: task?.accessMode,
      workspace: workspacesRef.current.at(-1)?.split(/[/\\]/).filter(Boolean).pop(),
      model: shortModelName(task?.modelId ?? activeModelId, ALL_OPEN_CODE_MODELS, kiloCatalog.models),
      verification: turn?.verification?.status ?? "not reported",
      reply: sanitizeVoiceReport(turn?.reply ?? "", 600),
    };
  };

  const autoHandoffLastRequest = async (taskId: string, goal: string, transport: AgentVoiceTransport) => {
    if (autoHandoffInFlightRef.current) return;
    autoHandoffInFlightRef.current = true;
    try {
      const result = await startAgentFromVoice(taskId, { goal }, true);
      if (result.status === "started") {
        lastAutoHandoffRef.current = { taskId, goal, at: Date.now() };
        lastVoiceRequestRef.current = null;
        voiceLog("turn", "Agent handoff auto-confirmed", { taskId, goal });
        transport.narrate(String(result.sentText || "I sent your previous request to the Agent."), "progress");
      } else if (result.status === "busy") {
        transport.narrate("The Agent is already working. I saved your previous request as a pending change.", "progress");
      } else {
        transport.narrate(`I couldn't send that request: ${String(result.message || "the Agent did not start.")}`, "progress");
      }
    } catch (error) {
      voiceLog("error", "Agent handoff auto-confirm failed", {
        taskId,
        message: error instanceof Error ? error.message : String(error),
      });
      transport.narrate("I couldn't send that request to the Agent.", "progress");
    } finally {
      autoHandoffInFlightRef.current = false;
    }
  };

  const startVoiceRuntime = async (task: AgentTask) => {
    if (!task.voice) return;
    const isRetry = task.voice.status === "error" || task.voice.status === "ended";
    stopVoiceTransport("restart");
    if (!isRetry) voiceNarratedRunsRef.current.clear();
    pendingSteerRef.current = null;
    pendingSteerInFlightRef.current = false;
    lastVoiceAssistantTextRef.current = "";
    lastVoiceUtteranceRef.current = "";
    lastVoiceSteerRef.current = null;
    lastVoiceRequestRef.current = null;
    autoHandoffInFlightRef.current = false;
    lastAutoHandoffRef.current = null;
    setVoiceMuted(false);
    setVoiceStatus(task.id, "connecting");
    setVoiceDetail(task.id, "Connecting voice…");
    const profile = readSavedProfile();
    const language = profile?.language && /bangla|bengali|banglish|bn/i.test(profile.language) ? "bn" : "en";
    let transportCreated = false;
    let startedTransport: AgentVoiceTransport | null = null;
    const endAbandonedStart = () => {
      const now = Date.now();
      setTasks(current => current.map(item => item.id === task.id && item.voice
        ? { ...item, updatedAt: now, voice: endAgentVoiceSession(item.voice, now, "app") }
        : item));
    };
    try {
      const { AgentVoiceTransport } = await import("../agentVoice");
      if (activeTaskIdRef.current !== task.id) {
        endAbandonedStart();
        return;
      }
      const initialContext = voiceSessionContext(task);
      const transport = new AgentVoiceTransport({
        profile,
        taskTitle: task.title,
        taskStatus: initialContext.taskStatus,
        language,
        sessionRefreshMs: 12 * 60 * 1000,
        getSessionContext: () => voiceSessionContext(task),
        getCatchUp: () => voiceCatchUpFor(task.id),
        onStatus: status => setVoiceStatus(task.id, status),
        onStatusDetail: detail => setVoiceDetail(task.id, detail),
        onUserText: text => {
          lastVoiceUtteranceRef.current = text;
          appendVoiceMessage(task.id, "user", text);
          if (isExplicitAgentHandoff(text)) {
            const previous = takeVoiceRequest(lastVoiceRequestRef.current, Date.now());
            if (previous) {
              voiceLog("turn", "Agent handoff recognized", { taskId: task.id, goal: previous.text.slice(0, 160) });
              if (startedTransport) void autoHandoffLastRequest(task.id, previous.text, startedTransport);
            } else {
              voiceLog("warn", "Agent handoff requested without a previous request", { taskId: task.id });
            }
          } else {
            lastVoiceRequestRef.current = rememberVoiceRequest(lastVoiceRequestRef.current, text, Date.now());
          }
          if (startedTransport) void handlePendingVoiceReply(task.id, text, startedTransport);
        },
        onAssistantText: (text, kind) => {
          lastVoiceAssistantTextRef.current = text;
          appendVoiceMessage(task.id, "assistant", text, kind === "summary" ? "summary" : kind === "progress" ? "progress" : undefined);
        },
        onError: message => handleVoiceError(task.id, message),
        onToolCall: (name, args) => name === "start_agent_task"
          ? startAgentFromVoice(task.id, args)
          : name === "steer_agent_task"
            ? steerAgentFromVoice(task.id, args)
            : name === "cancel_agent_task"
              ? Promise.resolve(cancelAgentFromVoice(task.id, args))
              : name === "set_agent_mode"
                ? Promise.resolve(setAgentModeFromVoice(task.id, args))
                : name === "get_agent_status"
                  ? Promise.resolve(getVoiceAgentStatus(task.id))
                  : Promise.resolve({ status: "unavailable", message: "That voice tool is not available." }),
      });
      transportCreated = true;
      startedTransport = transport;
      voiceTransportRef.current = { taskId: task.id, transport };
      await transport.start();
      if (activeTaskIdRef.current !== task.id) {
        if (voiceTransportRef.current?.transport === transport) {
          voiceTransportRef.current = null;
          transport.stop("app");
          setVoiceMuted(false);
        }
        endAbandonedStart();
        return;
      }
      if (isRetry && transport.sessionActive) {
        const catchUp = voiceCatchUpFor(task.id);
        if (catchUp) transport.narrate(catchUp.text, "summary");
      }
    } catch (error) {
      if (!transportCreated) {
        handleVoiceError(task.id, `Voice start failed: ${error instanceof Error ? error.message : "Voice connection failed."}`);
      }
    }
  };

  const endVoiceForTask = (taskId: string, reason: "ui-stop" | "app" = "ui-stop") => {
    stopVoiceTransport(reason);
    const now = Date.now();
    setTasks(current => current.map(task => task.id === taskId && task.voice
      ? { ...task, updatedAt: now, voice: endAgentVoiceSession(task.voice, now, reason) }
      : task));
    appendVoiceMessage(
      taskId,
      "system",
      reason === "ui-stop"
        ? "Voice stopped. The Agent task is unaffected."
        : "Voice stopped because the active session changed.",
      "progress",
    );
  };

  const startVoiceSession = () => {
    if (!tasksHydrated) { setNotice("Wait for saved agent history to load before starting a voice session."); return; }
    const currentTaskId = activeTaskIdRef.current ?? activeTaskId;
    const activeTaskValue = currentTaskId ? tasksRef.current.find(task => task.id === currentTaskId) : null;

    if (activeTaskValue) {
      const hasLiveTransport = voiceTransportRef.current?.taskId === activeTaskValue.id;
      if (hasLiveTransport) {
        endVoiceForTask(activeTaskValue.id, "ui-stop");
        return;
      }
      if (activeTaskValue.voice?.status === "connecting") return;
      const voiceTask = activeTaskValue.voice
        ? activeTaskValue
        : { ...activeTaskValue, voice: createAgentVoiceSession(), updatedAt: Date.now() };
      if (!activeTaskValue.voice) {
        setTasks(current => current.map(task => task.id === activeTaskValue.id ? voiceTask : task));
      }
      setHistoryVisible(false);
      setNotice("");
      void startVoiceRuntime(voiceTask);
      return;
    }

    const id = crypto.randomUUID();
    const task: AgentTask = createVoiceAgentTask({
      id,
      accessMode,
      modelId: activeModelId,
      thinkingVariant: activeThinkingVariant,
      designProfile,
      designReviewMode,
    });
    setTasks(current => [task, ...current]);
    activeTaskIdRef.current = id;
    setActiveTaskId(id);
    setHistoryVisible(false);
    setChangesOpen(false);
    setChangesMinimized(false);
    setChangesMaximized(false);
    setScorecardOpen(false);
    setMemoryOpen(false);
    setNativeBrowserOpen(false);
    setFilePreview(null);
    setDesignOptionsPreview(null);
    setReviewTurnId(null);
    setReviewFile(null);
    setEditingTaskId(null);
    setNotice("");
    localStorage.setItem("orvix.activeAgentTask", id);
    void startVoiceRuntime(task);
  };

  useEffect(() => {
    const current = voiceTransportRef.current;
    if (current && current.taskId !== activeTaskId) endVoiceForTask(current.taskId, "app");
    const handoff = voiceHandoffRef.current;
    if (handoff && handoff.taskId !== activeTaskId) updateVoiceHandoff(null);
  }, [activeTaskId, updateVoiceHandoff]);

  useEffect(() => {
    const draft = voiceHandoffRef.current;
    if (!draft || voiceHandoffSendingRef.current) return;
    const task = tasksRef.current.find(item => item.id === draft.taskId);
    if (!task || draft.context.mode === task.accessMode) return;
    const prepared = prepareVoiceAgentTask({
      task,
      goal: draft.goal,
      constraints: draft.constraints,
      isRunning: Boolean(runningRequestsRef.current[task.id]),
      context: voiceHandoffContext(task),
      id: crypto.randomUUID(),
    });
    if (prepared.status === "confirmation_required" && prepared.handoff && typeof prepared.handoff === "object") {
      updateVoiceHandoff(prepared.handoff as VoiceHandoffDraft);
      voiceLog("turn", "Agent handoff refreshed after mode change", {
        taskId: draft.taskId,
        mode: task.accessMode,
      });
    }
  }, [activeTask?.accessMode, activeTaskId, updateVoiceHandoff]);

  useEffect(() => () => {
    const current = voiceTransportRef.current;
    voiceTransportRef.current = null;
    current?.transport.stop("unmount");
  }, []);

  useEffect(() => {
    const unsubscribe = window.orvixDesktop?.onAgentEvent(event => {
      const current = voiceTransportRef.current;
      if (!current || !current.transport.sessionActive || event.taskId !== current.taskId) return;
      const task = tasksRef.current.find(item => item.id === event.taskId);
      const result = voiceNarrationCue(event, task);
      if (!result) return;
      if (result.cue.key) {
        if (voiceNarratedRunsRef.current.has(result.cue.key)) return;
        voiceNarratedRunsRef.current.add(result.cue.key);
      }
      voiceLog("info", "Agent cue matched", {
        type: event.type,
        phase: event.run?.phase,
        message: event.message,
        key: result.cue.key,
        text: result.cue.text.slice(0, 160),
      });
      current.transport.narrate(result.cue.text, result.cue.kind);
    });
    return () => unsubscribe?.();
  }, []);

  useEffect(() => {
    if (!notificationTarget || !tasksHydrated) return;
    let alive = true;
    const finish = () => { if (alive) onNotificationHandled(notificationTarget.notificationId); };
    const task = tasksRef.current.find(item => item.id === notificationTarget.taskId);
    if (!task) {
      setNotice('This Agent task is no longer available.');
      finish();
      return () => { alive = false; };
    }
    openTask(task);
    if (notificationTarget.eventKind === 'question' && notificationTarget.questionId) {
      void window.orvixDesktop?.getAgentQuestion(notificationTarget.taskId, notificationTarget.requestId).then(value => {
        if (!alive || !value || value.questionId !== notificationTarget.questionId) return;
        setQuestions(current => ({ ...current, [notificationTarget.taskId]: value.questionId }));
        if (runningRequestsRef.current[notificationTarget.taskId] !== notificationTarget.requestId) beginRun(notificationTarget.taskId, notificationTarget.requestId);
      }).catch(() => {}).finally(finish);
    } else if (notificationTarget.eventKind === 'permission' && notificationTarget.approvalId) {
      void window.orvixDesktop?.getAgentApproval(notificationTarget.taskId).then(value => {
        if (!alive || !value || value.approvalId !== notificationTarget.approvalId || value.requestId !== notificationTarget.requestId || removedApprovals.current.has(value.approvalId)) return;
        setApprovals(current => [...current.filter(item => item.approvalId !== value.approvalId), value]);
      }).catch(() => {}).finally(finish);
    } else finish();
    return () => { alive = false; };
  }, [notificationTarget, tasksHydrated, openTask]);

  const startRename = useCallback((id: string, title: string) => {
    setEditingTaskId(id);
    setEditingTitle(title);
  }, []);

  const saveRename = useCallback((event: FormEvent, id: string) => {
    event.preventDefault();
    setEditingTitle(currentTitle => {
      const title = currentTitle.trim();
      if (title) {
        setTasks(current => current.map(task => task.id === id ? { ...task, title, updatedAt: Date.now() } : task));
      }
      return currentTitle;
    });
    setEditingTaskId(null);
  }, []);

  const cancelRename = useCallback(() => {
    setEditingTaskId(null);
  }, []);

  const deleteTask = useCallback((id: string) => {
    const deleting = tasksRef.current.find(task => task.id === id);
    if (deleting?.turns.some(turn => turn.status === "pending")) {
      setNotice("Stop the running agent before deleting this task.");
      return;
    }
    deleting?.turns.forEach(turn => {
      liveKeyPromptsRef.current.delete(turn.id);
      liveSentContentRef.current.delete(turn.id);
    });
    // Remove the session from the UI immediately. The filesystem/SQLite cleanup
    // is deliberately backgrounded; deleting evidence and change folders can
    // take seconds and must not block rendering the remaining history.
    setTasks(current => current.filter(task => task.id !== id));
    setTaskQueues(current => {
      if (!current[id]) return current;
      const next = { ...current };
      delete next[id];
      return next;
    });
    if (activeTaskIdRef.current === id) {
      activeTaskIdRef.current = null;
      setActiveTaskId(null);
      setTaskMemory(null);
      setChangesOpen(false);
      setChangesMinimized(false);
      setChangesMaximized(false);
      setFilePreview(null);
      setDesignOptionsPreview(null);
      setReviewTurnId(null);
      setReviewFile(null);
      composerHandleRef.current?.clearInput();
    }
    setEditingTaskId(current => (current === id ? null : current));
    try { localStorage.removeItem(TASK_MODEL_SELECTION_PREFIX + id); } catch {}
    window.setTimeout(() => {
      const desktop = window.orvixDesktop;
      if (!desktop?.forgetAgentChanges) {
        setNotice('Could not delete the chat records. Desktop cleanup is unavailable.');
        return;
      }
      void desktop.forgetAgentChanges(id).catch(error => {
        setNotice(error instanceof Error ? error.message : 'Could not delete the chat records. Please retry.');
      });
      void deleteTaskFromHistory(id).catch(() => {});
    }, 0);
  }, []);

  const currentQueue = activeTaskId ? (taskQueues[activeTaskId] ?? []) : [];
  const turnLineCountsLimited = turnChanges.some(change => !change.directory && !change.binary && change.diffAvailable === false);
  const queueBar = currentQueue.length > 0 ? (
    <div className="agent-queue-bar" role="region" aria-label={`Queued messages, ${currentQueue.length}`}>
      <div className="agent-queue-list">
        {currentQueue.map((item, idx) => (
          <div className="agent-queue-card" key={item.id}>
            <CornerDownRight size={14} className="agent-queue-leading-icon" aria-hidden="true" />
            <span className="agent-queue-card-index" aria-hidden="true">{idx + 1}.</span>
            <div className="agent-queue-card-content" title={item.prompt || "Attachments only"}>
              <p className="agent-queue-card-text">{item.prompt || "Attachments only"}</p>
              {item.attachments.length > 0 && <span className="agent-queue-attachment-count"><Paperclip size={11} />{item.attachments.length}</span>}
            </div>
            <div className="agent-queue-card-actions" onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setQueueMenuId(null); }} onKeyDown={event => { if (event.key === "Escape") setQueueMenuId(null); }}>
              {runningRequestId && runningTaskId === activeTaskId ? <button type="button" className="agent-queue-steer" title="Steer the running agent with this instruction" aria-label="Steer agent with queued message" onClick={() => steerFromQueue(item)}><CornerDownRight size={13} /></button>
                : !runningRequestId ? <button type="button" className="agent-queue-steer" title="Run this queued message now" aria-label="Run queued message now" onClick={() => { removeQueuedMessage(item.id); void sendPrompt(item.prompt, item.attachments); }}><span>Run</span><Play size={12} /></button> : null}
              <button type="button" className="agent-queue-icon-action is-remove" title="Remove from queue" aria-label="Remove queued message" onClick={() => removeQueuedMessage(item.id)}><Trash2 size={14} /></button>
              <div className="agent-queue-more-wrap">
                <button type="button" className="agent-queue-icon-action" title="More queue options" aria-label={`More options for queued message ${idx + 1}`} aria-haspopup="menu" aria-expanded={queueMenuId === item.id} onClick={() => setQueueMenuId(id => id === item.id ? null : item.id)}><Ellipsis size={16} /></button>
                {queueMenuId === item.id && <div className="agent-queue-more-menu" role="menu" aria-label="Queued message options">
                  <button type="button" role="menuitem" onClick={() => { setQueueMenuId(null); editQueuedMessage(item); }}><Pencil size={13} />Edit in composer</button>
                  {idx > 0 && <button type="button" role="menuitem" onClick={() => moveQueuedMessageToFront(item)}><CornerDownRight size={13} />Move to next</button>}
                  {!runningRequestId && <button type="button" role="menuitem" onClick={() => { setQueueMenuId(null); removeQueuedMessage(item.id); void sendPrompt(item.prompt, item.attachments); }}><Play size={13} />Run now</button>}
                  <button type="button" role="menuitem" className="is-remove" onClick={() => { setQueueMenuId(null); removeQueuedMessage(item.id); }}><Trash2 size={13} />Remove from queue</button>
                </div>}
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  ) : null;

  const handleDesignProfileChange = useCallback((profile: AgentDesignProfile) => {
    setDesignProfile(profile);
    const taskId = activeTaskIdRef.current;
    if (taskId) {
      setTasks(current => current.map(task => (task.id === taskId ? { ...task, designProfile: profile } : task)));
    }
    setAutoStepDownNotice(null);
  }, [setDesignProfile]);

  const handleSaveOutputStyle = useCallback((profile: AgentOutputProfile, customPrompt?: string) => {
    if (customPrompt !== undefined) {
      setCustomOutputPrompt(customPrompt);
    }
    setOutputProfile(profile);
    saveOutputProfileSettings(profile, customPrompt);
  }, [setOutputProfile]);

  const handleKeepMaxAlways = useCallback(() => {
    localStorage.setItem('orvix.autoStepDownDesign.v1', 'false');
    setAutoStepDownEnabled(false);
    autoStepDownEnabledRef.current = false;
    handleRestoreMax();
    window.dispatchEvent(new CustomEvent('orvix:settings-updated'));
  }, [handleRestoreMax]);

  const handleOpenModelPicker = useCallback(() => {
    providerBarHandleRef.current?.openActiveModelPicker();
  }, []);

  const handleSendFromComposer = useCallback((prompt?: string, attachments?: File[], pickedElements?: import("../desktop").DesktopBrowserPickedElement[]) => {
    void sendPromptRef.current(prompt, attachments, undefined, {
      clearComposer: true,
      ...(pickedElements ? { browserElements: pickedElements } : {}),
    });
  }, []);

  const handleCompactFromComposer = useCallback(() => {
    void compactCurrentTask();
  }, [compactCurrentTask]);

  const handleConsumeRestoredDraft = useCallback((seq: number) => {
    setRestoredDraft(current => (current && current.seq === seq ? null : current));
  }, []);

  const promptHistory = useMemo(
    () => turns.map(t => t.prompt.trim()).filter(Boolean),
    [turns],
  );

  const composer = (
    <AgentComposer
      ref={composerHandleRef}
      activeTaskId={activeTaskId}
      workspaces={workspaces}
      hasTurns={turns.length > 0}
      promptHistory={promptHistory}
      runningRequestId={runningRequestId}
      runningTaskId={runningTaskId}
      activeModelId={activeModelId}
      activeModelName={activeModel?.name}
      activeThinkingVariant={activeThinkingVariant}
      activeProviderLabel={activeProviderLabel}
      designProfileLabelText={designProfileLabel(designProfile)}
      accessMode={accessMode}
      onAccessModeChange={setAccessMode}
      designProfile={designProfile}
      onDesignProfileChange={handleDesignProfileChange}
      outputProfile={outputProfile}
      customOutputPrompt={customOutputPrompt}
      onSaveOutputStyle={handleSaveOutputStyle}
      modelTemperature={modelTemperature}
      tempSupported={tempSupported}
      onModelTemperatureChange={setModelTemperature}
      uiElements={uiElements}
      autoStepDownNotice={autoStepDownNotice}
      onRestoreMax={handleRestoreMax}
      onDismissAutoStepDown={handleDismissAutoStepDown}
      onKeepMaxAlways={handleKeepMaxAlways}
      onNotice={setNotice}
      onOpenModelPicker={handleOpenModelPicker}
      onCompact={handleCompactFromComposer}
      onOpenCheckpoints={openCheckpointsDrawer}
      onOpenRewind={() => openRewindDialog(null)}
      restoredDraft={restoredDraft}
      onConsumeRestoredDraft={handleConsumeRestoredDraft}
      onSteer={steerActiveAgent}
      onQueueMessage={queueMessage}
      onSendPrompt={handleSendFromComposer}
      onPrepareWorkerNow={prepareWorkerNow}
      onComposerActiveChange={setComposerActive}
      onOverlayOpenChange={setComposerOverlayOpen}
    />
  );

  const activeFilePreview = filePreview?.taskId === activeTaskId;
  const activeCodeFocus = codeFocusTarget?.taskId === activeTaskId ? codeFocusTarget : null;
  const activeDesignOptionsPreview = designOptionsPreview?.taskId === activeTaskId;
  const designOptionsTurn = activeDesignOptionsPreview ? activeTask?.turns.find(turn => turn.id === designOptionsPreview?.turnId) : undefined;
  const liveOptionsActivity = designOptionsTurn?.activity?.find((item): item is AgentProgressActivity => typeof item !== 'string' && item.kind === 'progress' && item.id === designOptionsPreview?.choices.sourceId);
  const liveOptionsChoices = useMemo(
    () => liveOptionsActivity ? designOptionsPresentation(liveOptionsActivity.text, liveOptionsActivity.status === 'running' && designOptionsTurn?.status === 'pending') : null,
    [liveOptionsActivity, designOptionsTurn?.status],
  );
  const liveOptionsPreview = useMemo(
    () => activeDesignOptionsPreview ? { ...designOptionsPreview!, choices: liveOptionsChoices ?? designOptionsPreview!.choices } : null,
    [activeDesignOptionsPreview, designOptionsPreview, liveOptionsChoices],
  );
  const viewerOpen = changesOpen || activeFilePreview || Boolean(activeCodeFocus) || activeDesignOptionsPreview || scorecardOpen || memoryOpen || nativeBrowserOpen || (terminalOpen && terminalCommands.length > 0);
  viewerOpenRef.current = viewerOpen;

  useEffect(() => {
    if (!visible || !viewerOpen || !activeTaskId) return;
    if (changesReleasedForMemoryRef.current !== activeTaskId) return;
    changesReleasedForMemoryRef.current = null;
    let alive = true;
    void window.orvixDesktop?.getAgentChanges?.(activeTaskId).then(nextChanges => {
      if (!alive || activeTaskIdRef.current !== activeTaskId || !Array.isArray(nextChanges)) return;
      startTransition(() => {
        setChanges(current => sameFileChanges(current, nextChanges) ? current : nextChanges);
      });
    }).catch(() => {});
    return () => { alive = false; };
  }, [activeTaskId, viewerOpen, visible]);

  const anyAgentRunActive = useMemo(
    () => Object.values(runningRequests).some(Boolean),
    [runningRequests],
  );

  useEffect(() => {
    if (visible || !tasksHydrated || anyAgentRunActive) return;
    const timer = window.setTimeout(() => {
      if (Object.values(runningRequestsRef.current).some(Boolean)) return;
      pruneInactiveLiveOverlays();
      const keepSubagents = new Set<string>();
      if (activeSubagentId) keepSubagents.add(activeSubagentId);
      for (const list of Object.values(subagentsByTaskRef.current)) {
        for (const record of list) {
          if (record.status === 'running' || record.status === 'queued') {
            keepSubagents.add(record.id);
          }
        }
      }
      subagentLiveStore.prune(keepSubagents);
      if (!viewerOpenRef.current && activeTaskIdRef.current && changesRef.current.length > 0) {
        changesReleasedForMemoryRef.current = activeTaskIdRef.current;
        setChanges([]);
      }
      setTasks(current => {
        let changed = false;
        const savedSet = new Set(lastSavedTasksRef.current);
        const next = current.map(task => {
          if (runningRequestsRef.current[task.id] || !savedSet.has(task)) return task;
          const keepCount = task.id === activeTaskIdRef.current ? INITIAL_VISIBLE_TURNS : 2;
          const cutoff = Math.max(0, task.turns.length - keepCount);
          let needsPrune = false;
          for (let i = 0; i < cutoff; i += 1) {
            const act = task.turns[i]?.activity;
            if (!act?.length) continue;
            if (act.some(item => (typeof item === 'string' && item.length > 500) || (typeof item !== 'string' && item.kind === 'tool' && Boolean(item.output && item.output.length > 600)))) {
              needsPrune = true;
              break;
            }
          }
          if (!needsPrune) return task;
          changed = true;
          const pruned = pruneTaskForMemory(task, task.id === activeTaskIdRef.current, keepCount);
          memoryOnlyPrunedTasksRef.current.add(pruned);
          return pruned;
        });
        return changed ? next : current;
      });
    }, 15000);
    return () => window.clearTimeout(timer);
  }, [activeSubagentId, anyAgentRunActive, pruneInactiveLiveOverlays, subagentLiveStore, tasksHydrated, visible]);

  const activeVoice = activeTask?.voice;
  const voiceTransportTaskId = voiceTransportRef.current?.taskId ?? null;
  const voiceLive = Boolean(
    activeTaskId
    && activeVoice
    && ["connecting", "listening", "speaking", "working"].includes(activeVoice.status)
    && (voiceTransportTaskId === activeTaskId || activeVoice.status === "connecting"),
  );
  const voicePageStatus: AgentVoiceStatus = voiceLive
    ? activeVoice!.status
    : activeVoice?.status === "error"
      ? "error"
      : activeVoice?.status === "ended"
        ? "ended"
        : "idle";
  const voicePageDetail = voicePageStatus === "error"
    ? activeVoice?.statusDetail || "Voice unavailable. Tap Voice to retry."
    : voicePageStatus === "connecting"
      ? activeVoice?.statusDetail || "Connecting voice…"
      : "";
  const voiceHandoffForActive = voiceHandoff && activeTaskId && voiceHandoff.taskId === activeTaskId ? voiceHandoff : null;
  const voiceHandoffBlockedReason = voiceHandoffForActive && activeTask ? voiceHandoffAccessError(activeTask.accessMode) || "" : "";
  const voicePageNode = voicePageMounted ? createPortal(
    <Suspense fallback={null}>
      <AgentMobileVoicePage
        open={voicePageOpen && visible}
        status={voicePageStatus}
        live={voiceLive}
        detail={voicePageDetail}
        messages={activeVoice?.messages ?? []}
        context={{
          usedTokens: contextTokens,
          limitTokens: contextBudget,
          percent: rawContextPercent,
          percentLabel: contextPercent,
          reported: contextReported,
          hasSession: Boolean(activeTask),
          tooltip: contextTooltip,
        }}
        handoff={voiceHandoffForActive}
        handoffSending={voiceHandoffSending}
        handoffError={voiceHandoffError}
        handoffBlockedReason={voiceHandoffBlockedReason}
        onConfirmHandoff={() => void confirmVoiceHandoff({ narrate: true })}
        onCancelHandoff={() => void cancelVoiceHandoff({ narrate: true })}
        onReviseHandoff={goal => { reviseVoiceHandoff(goal); }}
        onToggleVoice={startVoiceSession}
        onClose={closeVoicePage}
      />
    </Suspense>,
    document.body,
  ) : null;
  const focusedPanel = viewerOpen && changesMaximized;
  const navigatorKey = useMemo(() => turns.map(t => `${t.id}:${t.status}:${t.prompt.slice(0, 240)}:${(t.reply ?? t.error ?? '').slice(0, 360)}`).join('|'), [turns]);
  const navigatorMessages = useMemo(() => turns.map(turn => ({
    id: turn.id,
    prompt: (turn.prompt || turn.attachments.join(", ")).slice(0, 240),
    reply: (turn.reply ?? turn.error ?? "").slice(0, 360),
    pending: turn.status === "pending"
  })), [navigatorKey]);
  const openKeyDialog = useCallback(() => setKeyDialogOpen(true), []);
  const closeKeyDialog = useCallback(() => setKeyDialogOpen(false), []);
  const clearDashboardNotice = useCallback(() => setNotice(''), [setNotice]);
  const hideHistory = useCallback(() => setHistoryVisible(false), []);
  const showHistory = useCallback(() => setHistoryVisible(true), []);
  const closeRewindDialog = useCallback(() => setRewindDialogState({ open: false, initialTurnId: null }), []);
  const handleChooseWorkspaceRef = useRef(handleChooseWorkspace);
  handleChooseWorkspaceRef.current = handleChooseWorkspace;
  const handleChooseWorkspaceClick = useCallback(() => {
    void handleChooseWorkspaceRef.current();
  }, []);
  const setTasksRef = useRef(setTasks);
  setTasksRef.current = setTasks;
  const openLiveInBrowserRef = useRef(openLiveInBrowser);
  openLiveInBrowserRef.current = openLiveInBrowser;
  const jumpToMessageRef = useRef(jumpToMessage);
  jumpToMessageRef.current = jumpToMessage;
  const handleSelectOverviewCommand = useCallback((cmd: BackgroundCommandItem) => {
    if (cmd.isServer && cmd.url) {
      void openLiveInBrowserRef.current(cmd.directory, cmd.url);
    } else if (cmd.id && terminalCommandsRef.current.some(item => item.callId === cmd.id)) {
      openShellCommand({ callId: cmd.id, turnId: cmd.turnId });
    } else if (cmd.turnId) {
      jumpToMessageRef.current(cmd.turnId);
    }
  }, [openShellCommand]);
  const handleCancelOverviewCommand = useCallback((cmd: BackgroundCommandItem) => {
    const currentTaskId = activeTaskIdRef.current;
    if (cmd.id) {
      setStoppedCommandIds(prev => {
        const next = new Set(prev).add(cmd.id);
        try { localStorage.setItem("orvix.stoppedCommandIds", JSON.stringify([...next])); } catch {}
        return next;
      });
    }
    if (cmd.url) {
      setStoppedServerUrls(prev => new Set(prev).add(cmd.url!));
    }

    // Permanently persist as stopped in task turn activity on disk
    setTasksRef.current(current => current.map(task => {
      if (currentTaskId && task.id !== currentTaskId) return task;
      let changed = false;
      const updatedTurns = task.turns.map(turn => {
        if (!turn.activity || turn.activity.length === 0) return turn;
        let turnChanged = false;
        const updatedActivity = turn.activity.map((act): AgentActivityItem => {
          if (typeof act === 'string' || act.kind !== 'tool') return act;
          const tool = act as AgentToolActivity;
          const matchesId = tool.id && tool.id === cmd.id;
          const matchesUrl = cmd.url && typeof tool.output === 'string' && tool.output.includes(cmd.url);
          if (matchesId || matchesUrl) {
            try {
              const data = JSON.parse(tool.output ?? '{}');
              if (data.running !== false || data.status !== 'stopped') {
                turnChanged = true;
                return {
                  ...tool,
                  status: 'completed' as const,
                  output: JSON.stringify({ ...data, running: false, status: 'stopped' })
                };
              }
            } catch {
              turnChanged = true;
              return { ...tool, status: 'completed' as const };
            }
          }
          return act;
        });
        if (turnChanged) {
          changed = true;
          return { ...turn, activity: updatedActivity };
        }
        return turn;
      });
      return changed ? { ...task, turns: updatedTurns, updatedAt: Date.now() } : task;
    }));

    if (cmd.isServer) {
      setLivePreviewUrl(current => (current === cmd.url ? undefined : current));
      if (currentTaskId) {
        void window.orvixDesktop?.stopWorkspacePreview?.(currentTaskId, cmd.url);
      }
    }
    if (currentTaskId) {
      window.orvixDesktop?.cancelAgentCommand?.(currentTaskId, cmd.id, cmd.url);
    }
  }, []);
  const resolveThreadModelName = useCallback(
    (modelId?: string) => ALL_OPEN_CODE_MODELS.find(model => model.id === modelId)?.name,
    [ALL_OPEN_CODE_MODELS],
  );
  const handleThreadApprovalDecision = useCallback((approvalId: string, accepted: boolean | 'sandbox' | 'host') => {
    void window.orvixDesktop?.approveAgentCommand(approvalId, accepted);
    dismissApproval(approvalId);
  }, []);
  const handleCancelSubagent = useCallback(() => { void cancelActiveSubagent(); }, [cancelActiveSubagent]);
  const handleResumeSubagent = useCallback(() => { void resumeActiveSubagent(); }, [resumeActiveSubagent]);
  const handleMergeSubagent = useCallback(() => { void mergeActiveSubagent(); }, [mergeActiveSubagent]);
  const handleRefreshSubagent = useCallback(() => {
    if (activeSubagent) void loadSubagentSession(activeSubagent.parentTaskId, activeSubagent.id);
  }, [activeSubagent, loadSubagentSession]);
  const handlePrevSubagent = useCallback(() => {
    const previous = taskSubagents[activeSubagentIndex - 1];
    if (previous) openSubagent(previous);
  }, [taskSubagents, activeSubagentIndex, openSubagent]);
  const handleNextSubagent = useCallback(() => {
    const next = taskSubagents[activeSubagentIndex + 1];
    if (next) openSubagent(next);
  }, [taskSubagents, activeSubagentIndex, openSubagent]);
  const approvalTaskTitle = useMemo(
    () => (approval ? (tasks.find(task => task.id === approval.taskId)?.title ?? approval.taskId) : ''),
    [approval, tasks],
  );
  const handleSendBrowserElementToAgent = useCallback((element: DesktopBrowserPickedElement, instruction: string) => {
    const merged = composerHandleRef.current?.mergeBrowserElement(element) ?? [element];
    if (runningRequestId && runningTaskId === activeTaskId) {
      composerHandleRef.current?.appendInstruction(instruction, element);
      return;
    }
    const currentFiles = composerHandleRef.current?.getFiles() ?? [];
    composerHandleRef.current?.clearInput();
    void sendPromptRef.current(instruction, currentFiles, undefined, { browserElements: merged });
  }, [activeTaskId, runningRequestId, runningTaskId]);
  const handleAttachBrowserElementToChat = useCallback((element: DesktopBrowserPickedElement, instruction?: string) => {
    composerHandleRef.current?.appendInstruction(instruction ?? '', element);
  }, []);

  const overviewCardNode = !viewerOpen && !historyVisible ? (
    <AgentOverviewCard
      workspaces={workspaces}
      backgroundCommandCount={backgroundCommandCount}
      commands={backgroundCommands}
      contextPercent={contextPercent}
      contextTooltip={contextTooltip}
      onOpenArtifact={openTaskChanges}
      onOpenMemory={openTaskMemory}
      memoryStatus={taskMemory?.status}
      onChooseWorkspace={handleChooseWorkspaceClick}
      onOpenKeys={openKeyDialog}
      onStartVoice={startVoiceSession}
      voiceState={cardVoiceState(voicePageStatus === "error" ? "error" : voiceLive ? activeVoice?.status : "idle")}
      voiceMuted={voiceMuted}
      onToggleVoiceMute={toggleVoiceMute}
      onSelectCommand={handleSelectOverviewCommand}
      onCancelCommand={handleCancelOverviewCommand}
    />
  ) : null;
  const voiceConversationActive = Boolean(
    (activeVoice && ["connecting", "listening", "speaking", "working"].includes(activeVoice.status))
    || voiceHandoffForActive,
  );
  const showVoiceConversation = !viewerOpen && !historyVisible && voiceConversationActive;
  const voiceConversationNode = showVoiceConversation || voiceHandoffForActive
    ? <AgentVoiceConversation
        messages={activeVoice?.messages ?? []}
        handoff={voiceHandoffForActive}
        handoffSending={voiceHandoffSending}
        handoffError={voiceHandoffError}
        handoffBlockedReason={voiceHandoffBlockedReason}
        onConfirmHandoff={() => void confirmVoiceHandoff({ narrate: true })}
        onCancelHandoff={() => void cancelVoiceHandoff({ narrate: true })}
        onReviseHandoff={goal => { reviseVoiceHandoff(goal); }}
      />
    : null;

  const closeScorecardTab = useCallback(() => {
    setScorecardOpen(false);
    setScorecardTabOpen(false);
  }, []);
  const closeMemoryTab = useCallback(() => {
    setMemoryOpen(false);
    setMemoryTabOpen(false);
  }, []);
  const closeTerminalTab = useCallback((callId: string) => {
    dismissedTerminalIdsRef.current.add(callId);
    const nextOpen = openTerminalIdsRef.current.filter(id => id !== callId);
    setOpenTerminalIds(nextOpen);
    setActiveTerminalId(current => (current === callId ? (nextOpen.at(-1) ?? null) : current));
    if (nextOpen.length === 0) {
      setTerminalOpen(false);
      const hasOtherViewer = Boolean(
        changes.length > 0
        || turnChanges.length > 0
        || filePreview
        || codeFocusTarget
        || designOptionsPreview
        || scorecardOpen
        || memoryOpen
        || nativeBrowserOpen
        || reviewTurnId
        || reviewFile,
      );
      if (!hasOtherViewer) {
        setChangesOpen(false);
      }
    }
  }, [changes.length, codeFocusTarget, designOptionsPreview, filePreview, memoryOpen, nativeBrowserOpen, reviewFile, reviewTurnId, scorecardOpen, turnChanges.length]);
  const stopTerminalCommand = useCallback((cmd: ShellCommandItem) => {
    handleCancelOverviewCommand({
      id: cmd.callId,
      name: cmd.name,
      detail: cmd.command,
      status: cmd.status,
      failed: cmd.failed,
      output: cmd.output,
      turnId: cmd.turnId,
      directory: cmd.directory,
    });
  }, [handleCancelOverviewCommand]);
  const handleNativeBrowserActiveChange = useCallback((active: boolean, opts?: { closeDrawerIfEmpty?: boolean }) => {
    setNativeBrowserOpen(active);
    if (active) {
      suppressBrowserAutoOpenUntilRef.current = 0;
      setChangesOpen(true);
      setScorecardOpen(false);
      setMemoryOpen(false);
      setTerminalOpen(false);
    } else {
      suppressBrowserAutoOpenUntilRef.current = Date.now() + 1000;
      setNativeBrowserInitialUrl(undefined);
      const targetTaskId = activeTaskIdRef.current || "default";
      void window.orvixDesktop?.browserSetVisible?.({ taskId: targetTaskId, visible: false }).catch(() => {});
      if (!opts?.closeDrawerIfEmpty) return;
      const hasOtherViewer = Boolean(
        changes.length > 0
        || turnChanges.length > 0
        || filePreview
        || codeFocusTarget
        || designOptionsPreview
        || scorecardOpen
        || memoryOpen
        || (terminalOpen && openTerminalIdsRef.current.length > 0)
        || reviewTurnId
        || reviewFile,
      );
      if (!hasOtherViewer) {
        setChangesOpen(false);
      }
    }
  }, [changes.length, codeFocusTarget, designOptionsPreview, filePreview, memoryOpen, reviewFile, reviewTurnId, scorecardOpen, terminalOpen, turnChanges.length]);
  const toggleChangesMinimize = useCallback(() => {
    setChangesMinimized(value => {
      const next = !value;
      if (next && nativeBrowserOpen) {
        void window.orvixDesktop?.browserSetVisible?.({ taskId: activeTaskIdRef.current || "default", visible: false }).catch(() => {});
      }
      if (!next && changesWidth < 320) {
        setChangesWidth(preCollapseChangesWidthRef.current >= 320 ? preCollapseChangesWidthRef.current : 560);
      }
      return next;
    });
    setChangesMaximized(false);
  }, [changesWidth, nativeBrowserOpen]);
  const toggleChangesMaximize = useCallback(() => {
    setChangesMaximized(value => !value);
    setChangesMinimized(false);
  }, []);
  const closeChangesViewer = useCallback(() => {
    suppressBrowserAutoOpenUntilRef.current = Date.now() + 1000;
    const targetTaskId = activeTaskIdRef.current || "default";
    void window.orvixDesktop?.browserSetVisible?.({ taskId: targetTaskId, visible: false }).catch(() => {});
    for (const id of openTerminalIdsRef.current) dismissedTerminalIdsRef.current.add(id);
    setChangesOpen(false);
    setScorecardOpen(false);
    setMemoryOpen(false);
    setNativeBrowserOpen(false);
    setTerminalOpen(false);
    setNativeBrowserInitialUrl(undefined);
    setFilePreview(null);
    setCodeFocusTarget(null);
    setDesignOptionsPreview(null);
    setChangesMinimized(false);
    setChangesMaximized(false);
  }, []);
  const handleChangesUpdated = useCallback((value: Change[]) => {
    if (activeTaskIdRef.current === activeTaskId) {
      setChanges(value);
      setTurnChanges(current => current.filter(c => value.some(v => v.path === c.path)));
    }
  }, [activeTaskId]);

  const dragHasFiles = (event: DragEvent<HTMLDivElement>) => Array.from(event.dataTransfer?.types ?? []).includes('Files');

  const handlePageDragEnter = (event: DragEvent<HTMLDivElement>) => {
    if (!dragHasFiles(event)) return;
    event.preventDefault();
    pageDragDepthRef.current += 1;
    setIsDraggingPageFiles(true);
  };

  const handlePageDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (!dragHasFiles(event) && !(event.dataTransfer?.files?.length)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
  };

  const handlePageDragLeave = (event: DragEvent<HTMLDivElement>) => {
    if (!isDraggingPageFiles) return;
    event.preventDefault();
    pageDragDepthRef.current = Math.max(0, pageDragDepthRef.current - 1);
    if (pageDragDepthRef.current === 0) setIsDraggingPageFiles(false);
  };

  const handlePageDrop = (event: DragEvent<HTMLDivElement>) => {
    const dropped = Array.from(event.dataTransfer?.files ?? []);
    if (!dragHasFiles(event) && !dropped.length) return;
    event.preventDefault();
    pageDragDepthRef.current = 0;
    setIsDraggingPageFiles(false);
    if (dropped.length) composerHandleRef.current?.addDroppedFiles(dropped);
  };

  return <div className="agent-workspace-frame">
    <div
      ref={dashboardRef}
      style={{ "--agent-changes-width": `${changesWidth}px` } as CSSProperties}
      className={`agent-dashboard${historyVisible ? "" : " history-hidden"}${viewerOpen ? ` changes-open changes-${changesDock}` : ""}${changesMinimized ? " changes-minimized" : ""}${changesMaximized ? " changes-maximized" : ""}${activeSubagent ? " subagent-live-active" : ""}${isDraggingPageFiles ? " is-dragging-page-files" : ""}`}
      onDragEnter={handlePageDragEnter}
      onDragOver={handlePageDragOver}
      onDragLeave={handlePageDragLeave}
      onDrop={handlePageDrop}
    >
    <div className="agent-toolbar" inert={focusedPanel} aria-hidden={focusedPanel}>
      <div className="agent-toolbar-layout">
      <div className="agent-toolbar-title">
        <strong title={threadTitle}>{threadTitle}</strong>
      </div>
      {uiElements.showProviderSwitch && (
        <AgentProviderBar
          ref={providerBarHandleRef}
          provider={provider}
          onSelectProvider={setProvider}
          activeModelId={activeModelId}
          runningRequestId={runningRequestId}
          openCodeCatalog={openCodeCatalog}
          openCodeLoading={openCodeLoading}
          zenFreeModels={ZEN_FREE_MODELS}
          goModels={GO_MODELS}
          allOpenCodeModels={ALL_OPEN_CODE_MODELS}
          selectedOpenCodeModelId={selectedOpenCodeModelId}
          onRefreshOpenCode={force => void refreshOpenCode(force)}
          openCodeKeepAlive={openCodeKeepAlive}
          openCodeKeepAliveReady={openCodeKeepAliveReady}
          openCodeKeepAliveSaving={openCodeKeepAliveSaving}
          showKeepAliveControl={uiElements.showKeepAliveControl}
          onToggleOpenCodeKeepAlive={() => void toggleOpenCodeKeepAlive()}
          thinkingVariantsFor={thinkingVariantsFor}
          resolveModelThinking={resolveModelThinking}
          thinkingPreferences={thinkingPreferences}
          onChooseOpenCodeModel={chooseModel}
          kiloCatalog={kiloCatalog}
          kiloLoading={kiloLoading}
          selectedKiloModelId={selectedKiloModelId}
          kiloThinkingPreferences={kiloThinkingPreferences}
          onRefreshKilo={force => void refreshKilo(force)}
          onChooseKiloModel={chooseKiloModel}
          selectedApiProvider={selectedApiProvider}
          onSelectApiProvider={setSelectedApiProvider}
          selectedApiModels={{
            google: selectedApiModels.Google,
            groq: selectedApiModels.Groq,
            cerebras: selectedApiModels.Cerebras,
            nara: selectedApiModels.Nara,
            routeway: selectedApiModels.Routeway,
            requesty: selectedApiModels.Requesty,
            inception: selectedApiModels['Inception AI'],
          }}
          apiMenuModel={apiMenuModel}
          apiMenuThinkingVariant={apiMenuThinkingVariant}
          onChooseApiModel={chooseApiModel}
          onChooseApiThinking={chooseApiThinking}
          onOpenKeys={() => setKeyDialogOpen(true)}
          onOverlayOpenChange={setProviderOverlayOpen}
        />
      )}
      <div className="agent-toolbar-actions">
        {activeSwarmBoard && (
          <button
            type="button"
            className="agent-history-toggle"
            onClick={() => { closeSubagent(); setSwarmBoardOpen(v => !v); }}
            aria-label="Toggle Swarm Agent Board"
            title="Swarm Agent Board"
          >
            <Users size={15} />
          </button>
        )}
        <details
          ref={toolbarOverflowRef}
          className="agent-toolbar-overflow"
          onToggle={event => setToolbarOverflowOpen(event.currentTarget.open)}
          onKeyDown={event => {
            if (event.key === 'Escape' && event.currentTarget.open) {
              event.preventDefault();
              event.stopPropagation();
              event.currentTarget.open = false;
              setToolbarOverflowOpen(false);
              (event.currentTarget.querySelector('summary') as HTMLElement | null)?.focus();
            }
          }}
        >
          <summary aria-label="More agent actions" title="More actions"><EllipsisVertical size={16} /></summary>
          <div className="agent-toolbar-overflow-menu">
            <button type="button" onClick={event => { window.dispatchEvent(new CustomEvent('orvix:open-command-palette')); event.currentTarget.closest("details")?.removeAttribute("open"); }}><Search size={15} /><span>Command palette (Ctrl+K)</span></button>
            {turns.length > 0 && <button type="button" onClick={event => { openThreadSearch(); event.currentTarget.closest("details")?.removeAttribute("open"); }}><Search size={15} /><span>Find in thread (Ctrl+Shift+F)</span></button>}
            <button type="button" onClick={event => { startNewTask(); event.currentTarget.closest("details")?.removeAttribute("open"); }}><Plus size={15} /><span>New</span></button>
            <button type="button" onClick={event => { void handleChooseWorkspace(); event.currentTarget.closest("details")?.removeAttribute("open"); }}><FolderPlus size={15} /><span>Choose workspace</span></button>
            <button type="button" onClick={event => { toggleNativeBrowser(); event.currentTarget.closest("details")?.removeAttribute("open"); }}><Compass size={15} /><span>Orvix browser</span></button>
            <button type="button" onClick={event => { toggleScorecard(); event.currentTarget.closest("details")?.removeAttribute("open"); }}><ListOrdered size={15} /><span>Coding run scorecard</span></button>
            <button type="button" onClick={event => { closeSubagent(); setSwarmBoardOpen(v => !v); event.currentTarget.closest("details")?.removeAttribute("open"); }}><Users size={15} /><span>Swarm Agent Board</span></button>
            <button type="button" onClick={event => { openTaskChanges(); event.currentTarget.closest("details")?.removeAttribute("open"); }}><FileCode2 size={15} /><span>Workspace files and changes</span></button>
            <button type="button" onClick={event => { openCheckpointsDrawer(); event.currentTarget.closest("details")?.removeAttribute("open"); }}><History size={15} /><span>Checkpoints and rollback</span></button>
            <button type="button" onClick={event => { const details = event.currentTarget.closest("details"); const summary = details?.querySelector("summary") as HTMLElement | null; details?.removeAttribute("open"); summary?.focus(); setKeyDialogOpen(true); }}><KeyRound size={15} /><span>Provider keys</span></button>
            {!historyVisible && <button type="button" onClick={event => { showHistory(); event.currentTarget.closest("details")?.removeAttribute("open"); }}><PanelRightOpen size={15} /><span>Show task history</span></button>}
          </div>
        </details>
        {!historyVisible && <button className="agent-history-toggle" onClick={showHistory} aria-label="Show agent history" title="Show agent history"><PanelRightOpen size={16} /></button>}
      </div>
      </div>
    </div>
    <div className="agent-toolbar-fade" aria-hidden="true" />
    {activeSubagent ? <div className="agent-thread-shell subagent-live-shell" inert={focusedPanel} aria-hidden={focusedPanel}>
      <Suspense fallback={null}>
        <AgentSubagentView record={activeSubagent} session={activeSubagentSession} loading={subagentLoading} error={subagentError} liveStore={subagentLiveStore} onBack={closeSubagent} onCancel={handleCancelSubagent} onResume={handleResumeSubagent} onMerge={handleMergeSubagent} onRefresh={handleRefreshSubagent} hasPrevious={activeSubagentIndex > 0} hasNext={activeSubagentIndex >= 0 && activeSubagentIndex < taskSubagents.length - 1} onPrevious={handlePrevSubagent} onNext={handleNextSubagent} />
      </Suspense>
    </div> : swarmBoardOpen ? <div className="agent-thread-shell subagent-live-shell" inert={focusedPanel} aria-hidden={focusedPanel}>
      <Suspense fallback={null}>
        <AgentSwarmBoard
          board={activeSwarmBoard}
          subagents={taskSubagents}
          loading={swarmLoading}
          error={swarmError}
          availableModels={[...new Set([...ALL_OPEN_CODE_MODELS.map(m => m.id), ...API_MODELS.map(m => m.id)])]}
          onBack={() => setSwarmBoardOpen(false)}
          onRefresh={() => { if (activeTaskId) void refreshSwarmBoard(activeTaskId); }}
          onPost={postToSwarmBoard}
          onOpenWorkerSession={rec => { setSwarmBoardOpen(false); openSubagent(rec); }}
          onWorkerAction={actOnSwarmWorker}
        />
      </Suspense>
    </div> : <AgentThread
      activeTaskId={activeTaskId}
      historyVisible={historyVisible}
      viewerOpen={viewerOpen}
      focusedPanel={focusedPanel}
      visible={visible}
      turns={turns}
      visibleTurns={visibleTurns}
      visibleTurnsCap={INITIAL_VISIBLE_TURNS}
      hasEarlierTurns={Boolean(hasEarlierTurns)}
      earlierTurnsCount={earlierTurnsCount}
      turnsBatchSize={TURNS_BATCH_SIZE}
      loadingEarlierTurns={loadingEarlierTurns}
      runningRequestId={runningRequestId}
      checkpointRecoveryReason={checkpoint?.recoveryReason}
      checkpointSafe={checkpoint?.safe}
      checkpointRequestId={checkpoint?.requestId}
      liveTurnStore={liveTurnStore}
      liveKeyPrompts={liveKeyPromptsRef.current}
      resolveModelName={resolveThreadModelName}
      threadScrollRef={threadScrollRef}
      threadInnerRef={threadInnerRef}
      sentinelRef={sentinelRef}
      showJumpToLatest={showJumpToLatest}
      navigatorMessages={navigatorMessages}
      approval={approval}
      approvalTaskTitle={approvalTaskTitle}
      onApprovalDecision={handleThreadApprovalDecision}
      turnChanges={turnChanges}
      turnLineCountsLimited={turnLineCountsLimited}
      changesPopoverOpen={changesPopoverOpen}
      onChangesPopoverOpenChange={setChangesPopoverOpen}
      onOpenChangeFile={openChangeFile}
      onOpenTaskChanges={openTaskChanges}
      onLoadEarlier={handleLoadEarlier}
      onCollapseEarlier={handleCollapseEarlier}
      onJumpToLatest={handleJumpToLatest}
      onNavigateMessage={handleJumpToMessage}
      onOpenDesignOptionPreview={openDesignOptionPreview}
      onOpenLivePreview={handleOpenLivePreview}
      onOpenFilePreview={openFilePreview}
      onOpenFileRead={openCodeRead}
      onOpenShellCommand={openShellCommand}
      onOpenTurnChanges={openTurnChanges}
      onApprove={handleApprove}
      onRetryTurn={handleRetryTurn}
      onApplyDesignOption={handleApplyDesignOption}
      onRewindTurn={openRewindDialog}
      searchOpenSignal={threadSearchOpenSignal}
      queueBar={queueBar}
      composer={composer}
      voiceConversationNode={voiceConversationNode}
    />}

    {overviewCardNode && (
      <div className="agent-overview-layer" inert={focusedPanel} aria-hidden={focusedPanel}>
        {overviewCardNode}
      </div>
    )}

    <AgentHistorySidebarShell
      hidden={!historyVisible || viewerOpen}
      onHide={hideHistory}
      onNewTask={startNewTask}
    >
      <AgentHistoryList
        items={historyItems}
        activeTaskId={activeTaskId}
        editingTaskId={editingTaskId}
        editingTitle={editingTitle}
        onOpen={openTask}
        onStartRename={startRename}
        onDelete={deleteTask}
        onSaveRename={saveRename}
        onEditingTitleChange={setEditingTitle}
        onCancelRename={cancelRename}
        subagentsByTask={subagentsByTask}
        activeSubagentId={activeSubagentId}
        onOpenSubagent={rec => { setSwarmBoardOpen(false); openSubagent(rec); }}
        swarmBoard={activeSwarmBoard}
        swarmBoardOpen={swarmBoardOpen && !activeSubagent}
        onOpenSwarmBoard={() => { closeSubagent(); setSwarmBoardOpen(true); }}
      />
    </AgentHistorySidebarShell>
    {viewerOpen && (
      <Suspense fallback={null}>
        <AgentChanges key={`${activeTaskId ?? "none"}:${reviewTurnId ?? "task"}`} taskId={activeTaskId} turnId={reviewTurnId} initialFile={activeFilePreview ? filePreview?.file ?? null : activeCodeFocus ? activeCodeFocus.file : reviewFile}
        initialMode={activeFilePreview || activeDesignOptionsPreview ? "preview" : activeCodeFocus ? "code" : reviewFile ? "changes" : "code"}
        codeFocusTarget={activeCodeFocus}
        designOptions={liveOptionsPreview as DesignOptionsViewer | null} onApplyDesignOption={handleApplyDesignOption} workspaces={workspaces}
        files={reviewTurnId ? reviewedTurnFiles : changes}
        checkpointsOpenSignal={checkpointsRequest}
        workspaceRevision={workspaceRevision}
        scorecardActive={scorecardOpen} scorecardTabOpen={scorecardTabOpen}
        onScorecardActiveChange={setScorecardOpen} onScorecardTabClose={closeScorecardTab}
        memoryActive={memoryOpen} memoryTabOpen={memoryTabOpen}
        onMemoryActiveChange={setMemoryOpen} onMemoryTabClose={closeMemoryTab}
        onOpenMemory={openTaskMemory}
        taskMemory={taskMemory}
        onOpenLivePreview={handleOpenLivePreview}
        nativeBrowserActive={nativeBrowserOpen}
        nativeBrowserInitialUrl={nativeBrowserInitialUrl}
        onNativeBrowserActiveChange={handleNativeBrowserActiveChange}
        terminalActive={terminalOpen}
        terminalCommands={terminalCommands}
        openTerminalIds={openTerminalIds}
        activeTerminalId={activeTerminalId}
        liveStore={liveTurnStore}
        onTerminalActiveChange={setTerminalOpen}
        onSelectTerminalTab={setActiveTerminalId}
        onCloseTerminalTab={closeTerminalTab}
        onStopTerminalCommand={stopTerminalCommand}
        hostVisible={visible}
        hostOverlayOpen={Boolean(keyDialogOpen || approval?.kind === "rename" || providerOverlayOpen || composerOverlayOpen || toolbarOverflowOpen || changesPopoverOpen || queueMenuId)}
        onSendBrowserElementToAgent={handleSendBrowserElementToAgent}
        onAttachBrowserElementToChat={handleAttachBrowserElementToChat}
        dockSide={changesDock} width={changesWidth} minimized={changesMinimized} maximized={changesMaximized}
        onDockChange={setChangesDock} onResize={resizeChanges}
        onToggleMinimize={toggleChangesMinimize}
        onToggleMaximize={toggleChangesMaximize}
        onClose={closeChangesViewer}
        onUpdated={handleChangesUpdated} />
      </Suspense>
    )}
    {approval?.kind === "rename" && (
      <Suspense fallback={null}>
        <AgentRenameReview key={approval.approvalId} approvalId={approval.approvalId} summary={approval.rename}
          onDecision={approved => { void window.orvixDesktop?.approveAgentCommand(approval.approvalId, approved); dismissApproval(approval.approvalId); }} />
      </Suspense>
    )}
    {keyDialogOpen && (
      <Suspense fallback={null}>
        <AgentKeyDialog
          open={keyDialogOpen}
          keyStatus={keyStatus}
          onKeyStatusChange={setKeyStatus}
          selectedTier={keySettingsProvider}
          onSelectedTierChange={setKeySettingsProvider}
          onClearDashboardNotice={clearDashboardNotice}
          onClose={closeKeyDialog}
        />
      </Suspense>
    )}
    {rewindDialogState.open && activeTaskId && (
      <Suspense fallback={null}>
        <AgentRewindDialog
          taskId={activeTaskId}
          turns={turns
            .filter(t => !t.keyCheck && t.status !== 'pending')
            .map(t => ({
              id: t.id,
              prompt: t.prompt,
              createdAt: t.createdAt,
              status: t.status ?? 'done',
              checkpointId: t.preTurnCheckpointId ?? t.turnReport?.checkpointId ?? null,
            }))}
          initialTurnId={rewindDialogState.initialTurnId}
          disabled={Boolean(runningRequestId)}
          onClose={closeRewindDialog}
          onConfirmRewind={handleConfirmRewind}
        />
      </Suspense>
    )}
      {isDraggingPageFiles && (
        <div className="agent-page-drop-overlay" aria-hidden="true">
          <div className="agent-page-drop-card">
            <Paperclip size={22} />
            <strong>Drop files anywhere to attach</strong>
            <span>Images and documents are added to this task</span>
          </div>
        </div>
      )}
    </div>
    {visible && notice && createPortal(
      <div className="agent-notice-toast" role="status" aria-live="polite">
        <span className="agent-notice-toast-dot" aria-hidden="true" />
        <span className="agent-notice-toast-text">{notice}</span>
        <button
          type="button"
          className="agent-notice-toast-close"
          aria-label="Dismiss notification"
          title="Dismiss"
          onClick={clearDashboardNotice}
        >
          <X size={13} aria-hidden="true" />
        </button>
      </div>,
      document.body,
    )}
    {voicePageNode}
  </div>;
}
