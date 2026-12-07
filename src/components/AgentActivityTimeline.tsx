import { lazy, memo, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useVisibleInterval } from '../useVisibleInterval';
import { useStickToBottom } from "./useStickToBottom";
import type { ReactNode } from "react";
import { designOptionsPresentation } from "./designOptionsPresentation";
import type { DesignOptionsPresentationResult } from "./designOptionsPresentation";
import { windowActivitySections } from "./agentActivityWindow";
import { AgentStreamingText } from "./AgentStreamingText";
import { streamIsDuplicate } from "./agentStreamGate";
import ThinkingFormatted from "./ThinkingFormatted";
import { FileTypeIcon } from "./agentFileTypeIcon";
const AgentDiff = lazy(() => import("./AgentDiff"));
import { getSyntaxTokens } from "./agentSyntaxHighlight";
import { formatClockTimeWithSeconds } from "../dateFormat";
import { DEFAULT_TIMELINE_PREFERENCES, isPlaceholderReasoningText, useTimelinePreferences } from "./timelinePreferences";
import type { ThinkingDisplayMode, TimelinePreferences } from "./timelinePreferences";
import { formatShellShortTitle, isShellToolName, parseShellInput, parseShellOutputInfo, type ShellCommandItem } from "./shellCommands";
import "./agent-changes.css";
import "./agent-terminal-artifact.css";
import { Check, ChevronDown, ChevronRight, Copy, FilePenLine, FileSearch2, FileText, FolderSearch, Globe2, Image, LoaderCircle, Search, SlidersHorizontal, Sparkles, TerminalSquare, X } from "lucide-react";

export type ShellCommandTarget = ShellCommandItem | { callId: string; turnId?: string };

export type FileReadTarget = {
  file: string;
  startLine?: number;
  endLine?: number;
};

export type AgentToolActivity = {
  kind: "tool"; id: string; name: string; detail: string; input?: string; startedAt: number;
  taskId?: string; requestId?: string; evidenceId?: string; durationMs?: number; output?: string; truncated?: boolean; failed?: boolean; stopped?: boolean;
  reviewImages?: Array<{ id: string; name: string; mime: "image/png" | "image/jpeg" | "image/webp" }>; status: "running" | "completed";
};
export type AgentFileLineChange = { path: string; added: number; deleted: number; binary?: boolean; directory?: boolean; diffAvailable?: boolean };
export type AgentProgressActivity = {
  kind: "progress"; id: string; category: "waiting" | "reasoning_summary" | "provider_reasoning" | "agent_update";
  providerId: string; providerLabel: string; modelId: string; text: string; status: "running" | "completed"; startedAt: number; durationMs?: number;
};
export type AgentSteerActivity = {
  kind: "steer"; id: string; text: string; at: number;
};
export type AgentActivityItem = string | AgentToolActivity | AgentProgressActivity | AgentSteerActivity;
type ToolGroup = { kind: "group"; key: string; family: string; tools: AgentToolActivity[] };
type Note = { kind: "note"; key: string; text: string };
type Progress = { kind: "progress"; key: string; progress: AgentProgressActivity };
type SteerBlock = { kind: "steer"; key: string; steer: AgentSteerActivity };
type Block = ToolGroup | Note | Progress | SteerBlock;
type ActivityRun = { kind: "activity_run"; key: string; blocks: Block[]; live: boolean };
type ActivitySection = Block | ActivityRun;

// Assistant updates delimit work intervals, but remain ordinary chat text.
function activitySections(blocks: Block[], pending: boolean): ActivitySection[] {
  const sections: ActivitySection[] = [];
  let work: Block[] = [];
  const flush = (live: boolean) => {
    if (!work.length) return;
    if (work.some(block => block.kind === "group")) {
      sections.push({ kind: "activity_run", key: `work-${work[0].key}`, blocks: work, live });
    } else sections.push(...work);
    work = [];
  };
  for (const block of blocks) {
    if (!work.length && block.kind === "progress" && (block.progress.category === "reasoning_summary" || block.progress.category === "provider_reasoning" || block.progress.category === "waiting")) {
      sections.push(block);
      continue;
    }
    if (block.kind === "steer" || block.kind === "note" || block.kind === "progress" && block.progress.category === "agent_update") {
      flush(false);
      const lastUpdate = [...sections].reverse().find((s): s is Progress => s.kind === "progress" && s.progress.category === "agent_update");
      if (block.kind === "progress" && lastUpdate && lastUpdate.progress.text.trim() === block.progress.text.trim()) {
        continue;
      }
      sections.push(block);
    } else work.push(block);
  }
  flush(pending);
  return sections;
}

const fileEditToolNames = new Set([
  "edit", "write", "apply_patch", "apply_edit", "edit_file", "write_file", "delete_file",
  "apply_patch_batch", "semantic_rename", "patch", "create_file", "update_file", "str_replace_editor", "text_editor"
]);

function isEditTool(name: string) {
  return fileEditToolNames.has(name) || /edit|write|patch|create_file|update_file|replace_editor|text_editor/i.test(name);
}

function workSummary(blocks: Block[], live: boolean) {
  const tools = blocks.flatMap(block => block.kind === "group" ? block.tools : []);
  const byFamily = new Map<string, AgentToolActivity[]>();
  for (const tool of tools) {
    const family = isShellToolName(tool.name) ? "commands"
      : isEditTool(tool.name) ? "edits"
        : tool.name === "read_skill" || tool.name === "read_agent_skill" ? "reads"
          : ["websearch", "webfetch", "web_search", "fetch_webpage"].includes(tool.name) ? "web"
            : ["glob", "grep", "list", "search_files", "search_content", "find_symbol", "semantic_code", "list_directory"].includes(tool.name) ? "searches"
              : familyFor(tool.name);
    const entries = byFamily.get(family) ?? [];
    entries.push(tool);
    byFamily.set(family, entries);
  }
  const countLabels: Record<string, [string, string, string, string]> = {
    commands: ["ran", "running", "command", "commands"],
    reads: ["read", "reading", "file", "files"],
    edits: ["edited", "editing", "file", "files"],
    searches: ["searched", "searching", "search", "searches"],
    web: ["checked", "researching", "web source", "web sources"],
    previews: ["captured", "capturing", "preview", "previews"],
    tools: ["used", "using", "tool", "tools"],
  };
  const parts = [...byFamily].map(([family, entries]) => {
    const [doneVerb, runVerb, singular, plural] = countLabels[family] ?? countLabels.tools;
    const count = entries.length;
    const noun = count === 1 ? singular : plural;
    if (live && entries.some(tool => tool.status === "running")) return `${runVerb} ${count} ${noun}`;
    if (entries.some(tool => tool.status === "completed" && !tool.failed)) return `${doneVerb} ${count} ${noun}`;
    return `${count} ${noun} ${entries.some(tool => tool.failed) ? "failed" : "stopped"}`;
  });
  const text = parts.join(", ");
  const failed = tools.filter(tool => tool.failed).length;
  const stopped = tools.filter(tool => tool.stopped || (!live && tool.status === "running")).length;
  const hasRunning = live && tools.some(tool => tool.status === "running");
  return {
    label: text.charAt(0).toUpperCase() + text.slice(1),
    family: byFamily.has("edits") ? "edits" : byFamily.keys().next().value ?? "tools",
    hasRunning,
    issues: [failed ? `${failed} failed` : "", stopped ? `${stopped} stopped` : ""].filter(Boolean).join(" · "),
  };
}

function familyFor(name: string) {
  if (["bash", "shell", "exec", "execute_command", "run_computer_command", "run_command", "git_status", "verify", "verify_work"].includes(name)) return "commands";
  if (name === "design_review") return "visual-reviews";
  if (["preview", "preview_website", "orvix_visual_preview", "orvix_visual_preview_website"].includes(name)) return "previews";
  if (["read", "read_file", "read_file_range", "read_file_ranges", "read_skill", "read_agent_skill"].includes(name) || name.includes("read_file") || name.endsWith(":read_file") || name.endsWith(":read")) return "reads";
  if (isEditTool(name)) return "edits";
  if (name === "web_search" || name === "fetch_webpage") return "web";
  if (["glob", "search_files", "grep", "search_content", "find_symbol", "semantic_code", "list_directory", "list_roots", "open_workspace"].includes(name)) return "searches";
  return "tools";
}

const manuallyExpandedToolNames = new Set([
  "browser_observe",
  "preview",
  "preview_website",
  "orvix_visual_preview",
  "orvix_visual_preview_website",
  "preview_server",
  "start_preview_server",
  "orvix_visual_preview_server",
  "orvix_visual_start_preview_server",
]);

function requiresManualExpansion(tool: AgentToolActivity) {
  return manuallyExpandedToolNames.has(tool.name) || familyFor(tool.name) === "reads";
}

function groupLabel(family: string, count: number, running: boolean) {
  const noun: Record<string, string> = { commands: "command", reads: "file", edits: "file", searches: "search", web: "web result", previews: "website preview", tools: "tool", "visual-reviews": "visual review" };
  const verb: Record<string, string> = running
    ? { commands: "Running", reads: "Reading", edits: "Editing", searches: "Searching", web: "Researching", previews: "Capturing", tools: "Using", "visual-reviews": "Reviewing" }
    : { commands: "Ran", reads: "Read", edits: "Edited", searches: "Searched", web: "Reviewed", previews: "Captured", tools: "Used", "visual-reviews": "Completed" };
  return `${verb[family] ?? "Used"} ${count} ${noun[family] ?? "tool"}${count === 1 ? "" : "s"}`;
}

function formatDuration(ms?: number) {
  if (ms === undefined) return "";
  if (ms < 1000) return `${Math.max(0.1, ms / 1000).toFixed(1)}s`;
  if (ms < 60000) return `${Math.round(ms / 1000)}s`;
  return `${Math.floor(ms / 60000)}m ${Math.round(ms % 60000 / 1000)}s`;
}

function formatThinkingDuration(ms?: number) {
  if (ms === undefined || !Number.isFinite(ms) || ms <= 0) return "";
  return ms < 60000 ? `${(ms / 1000).toFixed(1)}s` : formatDuration(ms);
}

function readTargets(tools: AgentToolActivity[]) {
  const targets = new Map<string, string>();
  for (const tool of tools.filter(item => familyFor(item.name) === "reads")) {
    try {
      const input = JSON.parse(tool.input ?? "{}");
      const add = (file: unknown, start?: unknown, end?: unknown, max?: unknown) => {
        if (typeof file !== "string" || !file) return;
        const first = Number.isInteger(start) && (start as number) > 0 ? start as number : null;
        const last = Number.isInteger(end) && (end as number) >= (first ?? 1) ? end as number
          : first && Number.isInteger(max) && (max as number) > 0 ? first + (max as number) - 1 : null;
        let rangeDesc = "";
        if (first) {
          if (last && last >= first) {
            const count = last - first + 1;
            rangeDesc = ` lines ${first}–${last} (${count} ${count === 1 ? 'line' : 'lines'})`;
          } else {
            rangeDesc = ` from line ${first}`;
          }
        }
        targets.set(`${file}${rangeDesc}`, file);
      };
      if (Array.isArray(input.ranges)) for (const range of input.ranges) add(range?.file, range?.start_line, range?.end_line, range?.max_lines);
      else add(input.file ?? input.filePath ?? input.filepath ?? input.path, input.start_line, input.end_line, input.max_lines);
      if (Array.isArray(input.files)) for (const file of input.files) add(typeof file === "string" ? file : file?.file);
    } catch { /* Older saved activity may not include structured tool input. */ }
  }
  const entries = [...targets];
  const compact = (file: string) => file.replace(/\\/g, "/").split("/").slice(-2).join("/");
  const visible = entries.slice(0, 2).map(([target, file]) => target.replace(file, compact(file)));
  const label = entries.length > 2 ? `${visible.join(", ")} +${entries.length - visible.length} more` : visible.join(", ");
  return { label, full: entries.map(([target]) => target).join("\n") };
}

const hiddenToolFamilies = new Set(["reads", "searches", "web", "tools"]);

function blocksFor(items: AgentActivityItem[], prefs: TimelinePreferences = DEFAULT_TIMELINE_PREFERENCES): Block[] {
  const blocks: Block[] = [];
  const hasTools = items.some(item => typeof item !== "string" && item.kind === "tool");
  let lastAgentUpdateText = "";
  items.forEach((item, index) => {
    if (typeof item === "string") {
      if (prefs.liveUpdates === "hide") return;
      if (
        /^(Working with |Response complete$)/.test(item) ||
        /^Connecting to the lightweight OpenCode agent\.?$/i.test(item.trim()) ||
        /The model connection was interrupted/i.test(item) ||
        (hasTools && item.startsWith("Running: ")) ||
        /^Running (?:on host|in Windows Sandbox):/i.test(item) ||
        /^(?:Synthesizing observable requirements|Grounding acceptance checks|Verifying deliverables and outcomes|Grounding task requirements|Verifying (?:observed|proposed) tool check|Refreshing project context|Checking final claims|Task criteria updated)/i.test(item) ||
        /^Folded \d+ older tool observation/i.test(item) ||
        /^Context condensed from/i.test(item) ||
        /^Continuing work at step \d+/i.test(item) ||
        /^(?:The same failing action|Repeated exploration) returned unchanged evidence/i.test(item) ||
        /Reconsidering the approach/i.test(item) ||
        /^Change tracking reached its directory limit/i.test(item) ||
        /^Some files changed during scanning/i.test(item) ||
        /^Could not (?:complete the final change scan|save the per-turn change report)/i.test(item) ||
        /^Using the recorded-results report/i.test(item) ||
        /^Step budget limit reached/i.test(item)
      ) return;
      const last = blocks.at(-1);
      if (last?.kind === "note" && last.text.trim() === item.trim()) return;
      blocks.push({ kind: "note", key: `note-${index}`, text: item });
      return;
    }
    if (item.kind === "steer") {
      blocks.push({ kind: "steer", key: item.id || `steer-${index}`, steer: item });
      return;
    }
    if (item.kind === "progress") {
      const isReasoning = item.category === "reasoning_summary" || item.category === "provider_reasoning";
      if (isReasoning && prefs.thinking === "hidden") return;
      if (item.category === "waiting" && (item.status !== "running" || prefs.liveUpdates === "hide")) return;
      if (item.category === "agent_update" && item.id !== "website-design-options" && prefs.liveUpdates === "hide") return;
      if (item.category === "agent_update") {
        const text = item.text.trim();
        if (!text || text === lastAgentUpdateText) return;
        lastAgentUpdateText = text;
      }
      blocks.push({ kind: "progress", key: item.id, progress: item });
      return;
    }
    const family = familyFor(item.name);
    if (prefs.toolCalls === "hidden" && hiddenToolFamilies.has(family)) return;
    const last = blocks.at(-1);
    if (last?.kind === "group" && last.family === family) last.tools.push(item);
    else blocks.push({ kind: "group", key: item.id, family, tools: [item] });
  });
  return blocks;
}

function GroupIcon({ family, running }: { family: string; running: boolean }) {
  if (running) return <LoaderCircle className="agent-tool-spinner" size={15} />;
  if (family === "previews" || family === "visual-reviews") return <Image size={15} />;
  if (family === "commands") return <TerminalSquare size={15} />;
  if (family === "reads") return <FileText size={15} />;
  if (family === "edits") return <FilePenLine size={15} />;
  if (family === "web") return <Globe2 size={15} />;
  return <FolderSearch size={15} />;
}

function RowIcon({ tool }: { tool: AgentToolActivity }) {
  if (tool.status === "running") return <LoaderCircle className="agent-tool-spinner" size={14} />;
  if (tool.failed) return <X size={14} />;
  const family = familyFor(tool.name);
  if (family === "commands") return <TerminalSquare size={14} />;
  if (family === "reads") return <FileText size={14} />;
  if (family === "edits") return <FilePenLine size={14} />;
  if (family === "web") return <Globe2 size={14} />;
  if (family === "visual-reviews") return <Image size={14} />;
  if (family === "searches") return <Search size={14} />;
  return <FileSearch2 size={14} />;
}

function toolTitle(tool: AgentToolActivity) {
  if (tool.stopped) return `Stopped: ${tool.name}${tool.detail ? ` ${tool.detail}` : ''}`;
  if (tool.failed) return `${/cancelled|canceled|stopped|interrupted/i.test(tool.output ?? '') ? 'Stopped' : 'Failed'}: ${tool.name}${tool.detail ? ` ${tool.detail}` : ''}`;
  if (["read", "read_file", "read_file_range", "read_file_ranges", "read_skill", "read_agent_skill"].includes(tool.name)) {
    const raw = (tool.detail ?? "").replace(/^Read\s+/i, "").trim();
    return raw || tool.name;
  }
  const prefix: Record<string, string> = {
    design_review: "Reviewed design", run_computer_command: "Ran computer command", inspect_storage: "Measured folders in", create_folder: "Created folder", run_command: "Ran", shell: "Ran", verify: "Checked", verify_work: "Checked", git_status: "Checked Git status in",
    search_files: "Searched files in", glob: "Searched files in", search_content: "Searched code in", grep: "Searched code in", find_symbol: "Found symbol in",
    semantic_code: "Inspected code in", list_directory: "Listed", list_roots: "Listed local folders",
    open_workspace: "Opened workspace", apply_edit: "Edited", edit: "Edited", apply_patch_batch: "Applied patch to",
    semantic_rename: "Renamed symbol in", write_file: "Wrote", write: "Wrote", delete_file: "Deleted", read: "Read",
    web_search: "Searched web for", fetch_webpage: "Fetched page", device_status: "Checked device status",
    bash: "Ran", exec: "Ran", execute_command: "Ran",
    send_email: "Sent email", check_inbox: "Checked inbox", read_email: "Read email",
    whatsapp_send_message: "Sent WhatsApp message", whatsapp_read_messages: "Read WhatsApp messages",
    whatsapp_list_chats: "Listed WhatsApp chats", whatsapp_get_contacts: "Checked WhatsApp contacts",
    google_maps_research: "Researched Google Maps", query_session: "Queried session knowledge", list_sessions: "Listed sessions",
  };
  if (tool.name === "list_roots") return prefix.list_roots;
  return `${prefix[tool.name] ?? tool.name}${tool.detail ? ` ${tool.detail}` : ""}`;
}

function resultText(output: string, running = false) {
  if (running || output.length > 26000 || !/^[\s]*[\[{]/.test(output)) return output;
  try { return JSON.stringify(JSON.parse(output), null, 2); } catch { return output; }
}

type PreviewView = { label: string; width?: number; height?: number; image?: { file?: string } | null; metrics?: { horizontalOverflow?: boolean; brokenImages?: number;
  loadMilliseconds?: number; largestContentfulPaintMilliseconds?: number; cumulativeLayoutShift?: number }; errors?: string[];
  accessibility?: { violations?: unknown[] }; referenceDifference?: number | null };
function previewFileUrl(file: string) {
  if (!/^[A-Za-z]:[\\/]/.test(file)) return "";
  return encodeURI(`file:///${file.replace(/\\/g, "/")}`);
}
function previewImageUrl(view: PreviewView | null | undefined) {
  return typeof view?.image?.file === "string" ? previewFileUrl(view.image.file) : "";
}
function PreviewResult({ output, directImage = false, onOpenLivePreview }: { output: string; directImage?: boolean; onOpenLivePreview?: (targetDir?: string, previewUrl?: string) => void }) {
  let preview: { url?: string; views?: PreviewView[]; referenceImage?: { file: string }; note?: string };
  try { preview = JSON.parse(output); } catch { return <ToolSection label="Result" value={output} status="Failed" />; }
  if (!Array.isArray(preview.views) || !preview.views.length) return <ToolSection label="Result" value={resultText(output)} status="Completed" />;
  // A capture can contain a missing image when one viewport fails while the
  // other succeeds. Render the usable views and keep the diagnostics visible
  // instead of dereferencing a null image and crashing the agent dashboard.
  const views = preview.views.filter(view => previewImageUrl(view));
  if (!views.length) return <ToolSection label="Result" value={resultText(output)} status="Completed" />;
  if (directImage) return <div className="agent-preview-direct-images" aria-label="Website preview images">
    {views.map((view, index) => <img key={`${view.label}-${index}`} src={previewImageUrl(view)} alt={`${view.label} website preview`} loading="lazy" />)}
  </div>;
  const referenceUrl = preview.referenceImage?.file ? previewFileUrl(preview.referenceImage.file) : "";
  return <div className="agent-preview-result">
    <div className="agent-tool-detail-head"><span>Captured preview<em>{views.map(view => view.width && view.height ? `${view.width} × ${view.height}` : view.label).join(" · ")}</em></span></div>
    <div className="agent-preview-gallery">
      {referenceUrl && <figure><img src={referenceUrl} alt="User reference" loading="lazy" /><figcaption>Reference</figcaption></figure>}
      {views.map((view, index) => <figure key={`${view.label}-${index}`}><img src={previewImageUrl(view)} alt={`${view.label} website preview`} loading="lazy" />
        <figcaption>{view.label}{typeof view.referenceDifference === "number" ? ` · ${view.referenceDifference}% pixel difference` : ""}</figcaption></figure>)}
    </div>
    <div className="agent-preview-signals">{views.map((view, index) => <span key={`${view.label}-${index}`}>{view.label}: {[
      view.metrics?.horizontalOverflow ? "horizontal overflow" : "no overflow",
      view.metrics?.brokenImages ? `${view.metrics.brokenImages} broken images` : "images loaded",
      view.errors?.length ? `${view.errors.length} browser errors` : "no browser errors",
      Array.isArray(view.accessibility?.violations) ? `${view.accessibility.violations.length} accessibility findings` : "accessibility not checked",
      typeof view.metrics?.loadMilliseconds === "number" ? `load ${view.metrics.loadMilliseconds}ms` : "load unavailable",
      view.metrics?.largestContentfulPaintMilliseconds ? `LCP ${view.metrics.largestContentfulPaintMilliseconds}ms` : "LCP unavailable",
      typeof view.metrics?.cumulativeLayoutShift === "number" ? `CLS ${view.metrics.cumulativeLayoutShift}` : "CLS unavailable",
    ].join(" · ")}</span>)}</div>
    {onOpenLivePreview && (
      <div className="agent-preview-live-bar">
        <button
          type="button"
          className="agent-preview-live-btn"
          onClick={() => onOpenLivePreview(undefined, preview.url)}
        >
          <Globe2 size={13} />
          <span>Open Interactive Live Preview</span>
        </button>
      </div>
    )}
    <details><summary>Full preview diagnostics</summary><ToolSection label="Result" value={resultText(output)} status="Completed" /></details>
    {preview.note && <p>{preview.note}</p>}
  </div>;
}

function StartPreviewServerResult({ tool, onOpenLivePreview }: { tool: AgentToolActivity; onOpenLivePreview?: (targetDir?: string, previewUrl?: string) => void }) {
  const output = tool.output ?? "";
  let parsed: { url?: string; status?: string; running?: boolean; directory?: string; note?: string } | null = null;
  try { parsed = JSON.parse(output); } catch {}
  const liveUrl = parsed?.url;
  return (
    <div className="agent-preview-server-result">
      {liveUrl && onOpenLivePreview && (
        <div className="agent-preview-live-bar" style={{ marginBottom: "10px" }}>
          <button
            type="button"
            className="agent-preview-live-btn"
            onClick={() => onOpenLivePreview(parsed?.directory, liveUrl)}
          >
            <Globe2 size={13} />
            <span>Open Interactive Live Preview</span>
          </button>
        </div>
      )}
      <ToolSection label="Result" value={resultText(output, tool.status === "running")} status={tool.status === "running" ? "Waiting for result" : tool.stopped ? "Stopped" : tool.failed ? "Failed" : "Completed"} />
    </div>
  );
}

function safeParseJsonRecord(value: string): Record<string, unknown> | null {
  const trimmed = value.trim();
  if (!trimmed.startsWith("{")) return null;
  try {
    const parsed = JSON.parse(trimmed);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function formatDetailKey(key: string): string {
  return key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/_/g, " ")
    .replace(/^\w/, c => c.toUpperCase());
}

function formatSimpleValue(value: unknown): string {
  if (value === null) return "null";
  if (value === undefined) return "—";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) {
    if (value.length === 0) return "None (0 items)";
    if (value.every(v => typeof v === "string" || typeof v === "number")) {
      const joined = value.slice(0, 6).join(", ");
      return value.length > 6 ? `${joined} (+${value.length - 6} more)` : joined;
    }
    return `${value.length} item${value.length === 1 ? "" : "s"}`;
  }
  return JSON.stringify(value);
}

function compactMatchPath(rawPath: string): string {
  const normalized = rawPath.replace(/\\/g, "/");
  const parts = normalized.split("/").filter(Boolean);
  return parts.length > 3 ? `…/${parts.slice(-3).join("/")}` : normalized;
}

function renderStructuredToolBody(label: string, toolName: string | undefined, value: string): { title: string; content: ReactNode } | null {
  const obj = safeParseJsonRecord(value);
  if (!obj) return null;

  const isInput = label.toLowerCase() === "input";
  const name = (toolName ?? "").toLowerCase();

  // 1. Shell / command inputs
  if (isInput && (["bash", "shell", "execute_command", "run_command", "run_computer_command", "verify", "verify_work"].includes(name) || typeof obj.command === "string" || typeof obj.cmd === "string")) {
    const cmd = typeof obj.command === "string" ? obj.command : typeof obj.cmd === "string" ? obj.cmd : "";
    const cwd = typeof obj.cwd === "string" ? obj.cwd : typeof obj.directory === "string" ? obj.directory : typeof obj.workdir === "string" ? obj.workdir : "";
    if (cmd) {
      return {
        title: "Command",
        content: (
          <div className="agent-tool-cmd-block">
            <div className="agent-tool-cmd-line">
              <span className="agent-tool-cmd-prefix" aria-hidden="true">$</span>
              <code>{cmd}</code>
            </div>
            {cwd && <div className="agent-tool-cmd-cwd" title={cwd}>in {cwd}</div>}
          </div>
        ),
      };
    }
  }

  // 2. Shell / command outputs
  if (!isInput && (typeof obj.stdout === "string" || typeof obj.stderr === "string" || typeof obj.exitCode === "number" || typeof obj.code === "number")) {
    const stdout = typeof obj.stdout === "string" ? obj.stdout.trimEnd() : "";
    const stderr = typeof obj.stderr === "string" ? obj.stderr.trimEnd() : "";
    const exitCode = typeof obj.exitCode === "number" ? obj.exitCode : typeof obj.code === "number" ? obj.code : undefined;
    return {
      title: exitCode !== undefined ? `Output (exit ${exitCode})` : "Output",
      content: (
        <div className="agent-tool-cmd-output">
          {stdout ? <pre>{stdout}</pre> : !stderr ? <div className="agent-tool-empty-result">Command finished with no console output.</div> : null}
          {stderr && <pre className="agent-tool-stderr">{stderr}</pre>}
        </div>
      ),
    };
  }

  // 3. Search / grep / glob results
  const resultList = Array.isArray(obj.results)
    ? obj.results
    : Array.isArray(obj.matches)
      ? obj.matches
      : Array.isArray(obj.files)
        ? obj.files
        : Array.isArray(obj.entries)
          ? obj.entries
          : null;

  if (!isInput && resultList !== null) {
    const truncated = Boolean(obj.truncated);
    const totalCount = typeof obj.total === "number" ? obj.total : typeof obj.count === "number" ? obj.count : resultList.length;
    const isFileList = Array.isArray(obj.files) || Array.isArray(obj.entries) || ["glob", "search_files", "list_directory", "list_roots"].includes(name);
    if (resultList.length === 0) {
      return {
        title: isFileList ? "Files" : "Matches",
        content: (
          <div className="agent-tool-empty-result">
            <Search size={12} aria-hidden="true" />
            <span>{isFileList ? "No matching files found" : "No matches found"}</span>
            <span className="agent-tool-count-pill">0 results</span>
            {truncated && <span className="agent-tool-count-pill">truncated</span>}
          </div>
        ),
      };
    }

    const visibleItems = resultList.slice(0, 60);
    return {
      title: isFileList ? `Files (${totalCount})` : `Matches (${totalCount})`,
      content: (
        <div className="agent-tool-match-list">
          {visibleItems.map((entry, idx) => {
            if (typeof entry === "string") {
              const colonMatch = /^(.+?):(\d+):(.*)$/.exec(entry);
              if (colonMatch) {
                return (
                  <div key={idx} className="agent-tool-match-row">
                    <span className="agent-tool-match-loc" title={colonMatch[1]}>{compactMatchPath(colonMatch[1])}:{colonMatch[2]}</span>
                    <code className="agent-tool-match-snippet">{colonMatch[3].trim()}</code>
                  </div>
                );
              }
              return (
                <div key={idx} className="agent-tool-match-row is-path-only">
                  <code className="agent-tool-match-path" title={entry}>{compactMatchPath(entry)}</code>
                </div>
              );
            }
            if (entry && typeof entry === "object") {
              const rec = entry as Record<string, unknown>;
              const filePath = String(rec.file ?? rec.path ?? rec.filePath ?? rec.name ?? rec.url ?? "");
              const line = rec.line ?? rec.lineNumber ?? rec.row;
              const snippet = typeof rec.text === "string"
                ? rec.text
                : typeof rec.lineContent === "string"
                  ? rec.lineContent
                  : typeof rec.match === "string"
                    ? rec.match
                    : typeof rec.snippet === "string"
                      ? rec.snippet
                      : typeof rec.title === "string"
                        ? rec.title
                        : "";
              const loc = line !== undefined && filePath ? `${compactMatchPath(filePath)}:${String(line)}` : filePath ? compactMatchPath(filePath) : `#${idx + 1}`;
              return (
                <div key={idx} className={`agent-tool-match-row${snippet ? "" : " is-path-only"}`}>
                  <span className="agent-tool-match-loc" title={filePath || undefined}>{loc}</span>
                  {snippet && <code className="agent-tool-match-snippet">{snippet.trim()}</code>}
                </div>
              );
            }
            return (
              <div key={idx} className="agent-tool-match-row">
                <code className="agent-tool-match-snippet">{String(entry)}</code>
              </div>
            );
          })}
          {(resultList.length > 60 || truncated) && (
            <div className="agent-tool-match-more">
              {resultList.length > 60 ? `Showing 60 of ${resultList.length} results` : "Output truncated by search limit"}
            </div>
          )}
        </div>
      ),
    };
  }

  // 4. Clean key-value parameter grid for flat or shallow JSON objects (including grep input, glob input, etc.)
  const entries = Object.entries(obj).filter(([, v]) => v !== undefined);
  if (entries.length > 0 && entries.length <= 14) {
    return {
      title: isInput ? "Parameters" : "Summary",
      content: (
        <dl className="agent-tool-kv-list">
          {entries.map(([key, val]) => {
            const formatted = formatSimpleValue(val);
            const isBool = typeof val === "boolean";
            const isCodeLike = key === "query" || key === "pattern" || key === "directory" || key === "path" || key === "file" || key === "url" || key === "command";
            return (
              <div key={key} className="agent-tool-kv-row">
                <dt>{formatDetailKey(key)}</dt>
                <dd title={typeof val === "string" ? val : undefined}>
                  {isBool ? (
                    <span className={`agent-tool-bool-pill${val ? " is-true" : ""}`}>{val ? "true" : "false"}</span>
                  ) : isCodeLike ? (
                    <code>{formatted}</code>
                  ) : (
                    <span>{formatted}</span>
                  )}
                </dd>
              </div>
            );
          })}
        </dl>
      ),
    };
  }

  return null;
}

function ToolSection({ label, value, status, toolName }: { label: string; value: string; status?: string; toolName?: string }) {
  const [full, setFull] = useState(false);
  const [showRaw, setShowRaw] = useState(false);
  const [copied, setCopied] = useState(false);
  const preRef = useStickToBottom<HTMLPreElement>(value);
  const isStreaming = status === "Waiting for result";
  const effectiveRawValue = showRaw && !isStreaming ? resultText(value, false) : value;
  const long = effectiveRawValue.length > 8000;
  const displayValue = !full && long
    ? (isStreaming ? `… (earlier output)\n${effectiveRawValue.slice(-8000)}` : `${effectiveRawValue.slice(0, 8000)}\n…`)
    : effectiveRawValue;

  const structured = useMemo(
    () => (!isStreaming && !showRaw && value ? renderStructuredToolBody(label, toolName, value) : null),
    [isStreaming, showRaw, value, label, toolName],
  );

  const handleCopy = () => {
    if (!value) return;
    navigator.clipboard?.writeText(value).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    }).catch(() => {});
  };

  const canToggleRaw = Boolean(!isStreaming && value && (structured || showRaw));
  const sectionTitle = structured?.title ?? label;

  return <div className="agent-tool-detail-section">
    <div className="agent-tool-section-bar">
      <span className="agent-tool-section-title">{sectionTitle}</span>
      {value && (
        <div className="agent-tool-section-actions">
          {canToggleRaw && (
            <button type="button" className="agent-tool-mini-btn" onClick={() => setShowRaw(v => !v)}>
              {showRaw ? "Formatted" : "Raw"}
            </button>
          )}
          <button type="button" className="agent-tool-mini-btn" onClick={handleCopy} aria-label={`Copy ${sectionTitle}`}>
            {copied ? <Check size={10} aria-hidden="true" /> : <Copy size={10} aria-hidden="true" />}
            <span>{copied ? "Copied" : "Copy"}</span>
          </button>
        </div>
      )}
    </div>
    {!value ? (
      <div className="agent-tool-no-output">{isStreaming ? "Waiting for tool output…" : "No text was returned."}</div>
    ) : structured ? (
      structured.content
    ) : (
      <>
        <pre ref={preRef}>{displayValue}</pre>
        {long && <button className="agent-tool-show-more" type="button" onClick={() => setFull(current => !current)}>{full ? "Show less" : "Show full captured text"}</button>}
      </>
    )}
  </div>;
}

function toolFileTargets(tool: AgentToolActivity) {
  if (!isEditTool(tool.name)) return [];
  const paths: string[] = [];
  const add = (value: unknown) => {
    if (typeof value === "string" && value.trim()) {
      paths.push(value.trim());
    }
  };

  if (tool.input) {
    try {
      const input = JSON.parse(tool.input);
      if (Array.isArray(input.operations)) {
        input.operations.forEach((operation: { file?: unknown; path?: unknown; Path?: unknown; filePath?: unknown; filepath?: unknown; file_path?: unknown }) => {
          add(operation?.file ?? operation?.path ?? operation?.Path ?? operation?.filePath ?? operation?.filepath ?? operation?.file_path);
        });
      } else {
        add(input.file ?? input.filePath ?? input.filepath ?? input.file_path ?? input.path ?? input.Path);
      }
    } catch {
      // Regex fallback if JSON was condensed, truncated or malformed
      const fileMatches = tool.input.matchAll(/"(?:file|filePath|filepath|file_path|path|Path)"\s*:\s*"([^"\\]*(?:\\.[^"\\]*)*)"/g);
      for (const m of fileMatches) {
        if (m[1]) {
          try {
            add(JSON.parse(`"${m[1]}"`));
          } catch {
            add(m[1].replace(/\\([\\"/])/g, "$1"));
          }
        }
      }
    }
  }

  if (tool.detail) {
    // detail may contain a single path or comma-separated paths (e.g. "update file1.css, update file2.js")
    const segments = tool.detail.split(/,\s*/);
    for (const segment of segments) {
      const cleaned = segment.trim().replace(/^(?:update|edit|write|patch|create|delete|apply_patch|apply_edit|write_file|delete_file|apply_patch_batch|semantic_rename)\s+/i, "").trim();
      if (/[\\/].+\.[^\\/]+$/.test(cleaned) || /^[^\s\\/]+\.[a-zA-Z0-9]+$/.test(cleaned)) {
        add(cleaned);
      }
    }
  }

  return [...new Set(paths)];
}

function normalizedFilePath(value: string) {
  return value
    .trim()
    .replace(/^file:\/{2,3}/i, "")
    .replace(/^\/?([a-zA-Z]:)/, "$1")
    .replace(/^\\\\\?\\/, "")
    .replace(/\\/g, "/")
    .replace(/^\/\/\?\//, "")
    .replace(/^\.\//, "")
    .replace(/\/{2,}/g, "/")
    .replace(/\/$/, "")
    .toLocaleLowerCase();
}

function lineChangesForPath(file: string, changes: AgentFileLineChange[]) {
  const target = normalizedFilePath(file);
  if (!target) return undefined;
  const targetIsAbsolute = /^[a-z]:\//.test(target) || target.startsWith("/");
  return changes.find(change => {
    if (change.directory || change.binary || change.diffAvailable === false) return false;
    const candidate = normalizedFilePath(change.path);
    if (!candidate) return false;
    if (target === candidate) return true;
    const candidateIsAbsolute = /^[a-z]:\//.test(candidate) || candidate.startsWith("/");
    if (targetIsAbsolute && candidateIsAbsolute) return false;
    return target.endsWith(`/${candidate}`) || candidate.endsWith(`/${target}`);
  });
}

function computeTextDiff(oldVal: unknown, newVal: unknown): { added: number; deleted: number } {
  const strOld = typeof oldVal === "string" ? oldVal : "";
  const strNew = typeof newVal === "string" ? newVal : "";
  if (strOld === strNew) return { added: 0, deleted: 0 };
  if (!strOld) return { added: strNew.split(/\r?\n/).length, deleted: 0 };
  if (!strNew) return { added: 0, deleted: strOld.split(/\r?\n/).length };
  const oldLines = strOld.split(/\r?\n/);
  const newLines = strNew.split(/\r?\n/);
  let prefix = 0;
  while (prefix < oldLines.length && prefix < newLines.length && oldLines[prefix] === newLines[prefix]) prefix++;
  let oldSuffix = oldLines.length - 1, newSuffix = newLines.length - 1;
  while (oldSuffix >= prefix && newSuffix >= prefix && oldLines[oldSuffix] === newLines[newSuffix]) {
    oldSuffix--;
    newSuffix--;
  }
  return {
    added: Math.max(0, newSuffix - prefix + 1),
    deleted: Math.max(0, oldSuffix - prefix + 1),
  };
}

const toolSelfLineCountsCache = new Map<string, { added: number; deleted: number } | null>();

function toolSelfLineCounts(tool: AgentToolActivity): { added: number; deleted: number } | null {
  if (!tool.input) return null;
  if (tool.status === "completed" && tool.id && toolSelfLineCountsCache.has(tool.id)) {
    return toolSelfLineCountsCache.get(tool.id) ?? null;
  }
  let result: { added: number; deleted: number } | null = null;
  try {
    const input = JSON.parse(tool.input);
    if (input.diff && typeof input.diff.added === "number" && typeof input.diff.deleted === "number") {
      if (input.diff.added > 0 || input.diff.deleted > 0) result = { added: input.diff.added, deleted: input.diff.deleted };
    }
    if (!result && Array.isArray(input.operations)) {
      let totalAdded = 0, totalDeleted = 0;
      for (const op of input.operations) {
        if (!op) continue;
        if (op.diff && typeof op.diff.added === "number" && typeof op.diff.deleted === "number") {
          totalAdded += op.diff.added;
          totalDeleted += op.diff.deleted;
        } else if (Array.isArray(op.edits)) {
          for (const edit of op.edits) {
            const d = computeTextDiff(
              edit?.old_text ?? edit?.oldString ?? edit?.old_string ?? edit?.Target ?? edit?.target ?? edit?.search,
              edit?.new_text ?? edit?.newString ?? edit?.new_string ?? edit?.Replacement ?? edit?.replacement ?? edit?.replace
            );
            totalAdded += d.added;
            totalDeleted += d.deleted;
          }
        } else if (typeof op.content === "string") {
          const oldText = op.old_text ?? op.oldString ?? op.old_string ?? op.Target ?? op.target ?? op.search;
          if (typeof oldText === "string" && oldText.length > 0) {
            const d = computeTextDiff(oldText, op.content);
            totalAdded += d.added;
            totalDeleted += d.deleted;
          } else {
            totalAdded += op.content.split(/\r?\n/).length;
          }
        } else if (typeof op.patch === "string") {
          for (const line of op.patch.split(/\r?\n/)) {
            if (line.startsWith("+") && !line.startsWith("+++")) totalAdded++;
            else if (line.startsWith("-") && !line.startsWith("---")) totalDeleted++;
          }
        }
      }
      if (totalAdded > 0 || totalDeleted > 0) result = { added: totalAdded, deleted: totalDeleted };
    }
    if (!result) {
      const oldText = input.old_text ?? input.oldString ?? input.old_string ?? input.Target ?? input.target ?? input.search ?? input.expected_original;
      const newText = input.new_text ?? input.newString ?? input.new_string ?? input.Replacement ?? input.replacement ?? input.replace;
      if (oldText !== undefined || newText !== undefined) {
        const diff = computeTextDiff(oldText, newText);
        if (diff.added > 0 || diff.deleted > 0) result = diff;
      }
    }
    if (!result) {
      const oldText = input.old_text ?? input.oldString ?? input.old_string ?? input.Target ?? input.target ?? input.search ?? input.expected_original;
      const content = input.content ?? input.Content ?? input.contents ?? input.text;
      if (typeof content === "string" && content.length > 0) {
        if (typeof oldText === "string" && oldText.length > 0) {
          const diff = computeTextDiff(oldText, content);
          if (diff.added > 0 || diff.deleted > 0) result = diff;
        } else {
          const lines = content.split(/\r?\n/).length;
          if (lines > 0) result = { added: lines, deleted: 0 };
        }
      }
    }
    if (!result && Array.isArray(input.edits)) {
      let totalAdded = 0, totalDeleted = 0;
      for (const edit of input.edits) {
        const d = computeTextDiff(
          edit?.old_text ?? edit?.oldString ?? edit?.old_string ?? edit?.Target ?? edit?.target ?? edit?.search,
          edit?.new_text ?? edit?.newString ?? edit?.new_string ?? edit?.Replacement ?? edit?.replacement ?? edit?.replace
        );
        totalAdded += d.added;
        totalDeleted += d.deleted;
      }
      if (totalAdded > 0 || totalDeleted > 0) result = { added: totalAdded, deleted: totalDeleted };
    }
    if (!result && typeof input.patch === "string") {
      let added = 0, deleted = 0;
      for (const line of input.patch.split(/\r?\n/)) {
        if (line.startsWith("+") && !line.startsWith("+++")) added++;
        else if (line.startsWith("-") && !line.startsWith("---")) deleted++;
      }
      if (added > 0 || deleted > 0) result = { added, deleted };
    }
  } catch {
    // Regex fallback if JSON was condensed or truncated
    const diffMatch = /"diff"\s*:\s*\{\s*"added"\s*:\s*(\d+)\s*,\s*"deleted"\s*:\s*(\d+)/.exec(tool.input);
    if (diffMatch) {
      const added = parseInt(diffMatch[1], 10);
      const deleted = parseInt(diffMatch[2], 10);
      if (added > 0 || deleted > 0) result = { added, deleted };
    }
    if (!result) {
      const oldMatches = [...tool.input.matchAll(/"(?:old_text|oldString|old_string|Target|target|search)"\s*:\s*"((?:[^"\\]|\\.)*)"/g)];
      const newMatches = [...tool.input.matchAll(/"(?:new_text|newString|new_string|Replacement|replacement|replace|content)"\s*:\s*"((?:[^"\\]|\\.)*)"/g)];
      if (oldMatches.length || newMatches.length) {
        let added = 0, deleted = 0;
        const count = Math.max(oldMatches.length, newMatches.length);
        for (let i = 0; i < count; i++) {
          const o = oldMatches[i] ? oldMatches[i][1].split('\\n').length : 0;
          const n = newMatches[i] ? newMatches[i][1].split('\\n').length : 0;
          added += n;
          deleted += o;
        }
        if (added > 0 || deleted > 0) result = { added, deleted };
      }
    }
  }
  if (tool.status === "completed" && tool.id) {
    if (toolSelfLineCountsCache.size > 2000) toolSelfLineCountsCache.clear();
    toolSelfLineCountsCache.set(tool.id, result);
  }
  return result;
}

function fileEditPresentation(tool: AgentToolActivity, changes: AgentFileLineChange[], lineCountOwners: Map<string, string>) {
  const paths = toolFileTargets(tool);
  if (!paths.length) return null;
  const baseName = (file: string) => file.replace(/\\/g, "/").split("/").filter(Boolean).at(-1) ?? file;
  const label = paths.length === 1 ? baseName(paths[0]) : `${baseName(paths[0])} +${paths.length - 1} files`;
  const fileChanges = paths.map(file => lineChangesForPath(file, changes));
  const selfCounts = toolSelfLineCounts(tool);
  let lineCounts: { added: number; deleted: number } | null = null;
  if (selfCounts) {
    lineCounts = selfCounts;
  } else {
    const ownedChanges = [...new Map(fileChanges
      .filter((change): change is AgentFileLineChange => change !== undefined && lineCountOwners.get(normalizedFilePath(change.path)) === tool.id)
      .map(change => [normalizedFilePath(change.path), change])).values()];
    lineCounts = ownedChanges.length
      ? ownedChanges.reduce((total, change) => ({ added: total.added + change.added, deleted: total.deleted + change.deleted }), { added: 0, deleted: 0 })
      : null;
  }
  const fullPaths = paths.map((file, index) => fileChanges[index]?.path ?? file);
  return { label, title: fullPaths.join("\n"), iconPath: paths[0], lineCounts };
}

const readToolNames = new Set(["read", "read_file", "read_file_range", "read_file_ranges", "read_skill", "read_agent_skill"]);

function isReadToolName(name: string): boolean {
  const n = name.toLowerCase();
  return readToolNames.has(n) || familyFor(n) === "reads" || n.includes("read_file") || n.endsWith(":read_file") || n.endsWith(":read");
}

function extractFilePathFromTool(tool: AgentToolActivity): string {
  if (tool.input) {
    try {
      const data = JSON.parse(tool.input);
      const path = data.file ?? data.path ?? data.filePath ?? data.filepath ?? data.Path ?? (Array.isArray(data.ranges) && (data.ranges[0]?.file ?? data.ranges[0]?.path));
      if (typeof path === "string" && path.trim()) return path.trim();
    } catch {
      const m = /"(?:file|path|filePath|filepath|Path)"\s*:\s*"([^"\\]*(?:\\.[^"\\]*)*)"/.exec(tool.input);
      if (m) {
        try { return JSON.parse(`"${m[1]}"`); } catch { return m[1]; }
      }
    }
  }
  if (tool.detail) {
    const raw = tool.detail.replace(/^Read\s+/i, "").trim();
    const seg = raw.split(/,\s*(?=[A-Za-z]:[\\/]|\/[^\s])/)[0] || raw;
    const clean = seg.replace(/\blines?\s+\d+.*$/i, "").trim();
    if (clean) return clean;
  }
  return "";
}

type FileReadInfo = {
  label: string;
  fullPath: string;
  iconPath: string;
  startLine?: number | null;
  endLine?: number | null;
  rangePrefix: string | null;
  rangeText: string | null;
  rangeTooltip: string | null;
  summaryTitle: string;
};

function fileReadPresentation(tool: AgentToolActivity): FileReadInfo | null {
  if (!readToolNames.has(tool.name) && familyFor(tool.name) !== "reads" && !isReadToolName(tool.name)) return null;

  let filePath = "";
  let startLine: number | null = null;
  let endLine: number | null = null;
  let lineCount: number | null = null;
  const extraFiles: string[] = [];
  const extraRanges: Array<{ file?: string; start: number; end: number; count?: number }> = [];

  const baseName = (file: string) => file.replace(/\\/g, "/").split("/").filter(Boolean).at(-1) ?? file;

  // 1. Try parsing structured tool.input
  if (tool.input) {
    try {
      const input = JSON.parse(tool.input);
      if (Array.isArray(input.ranges) && input.ranges.length > 0) {
        const first = input.ranges[0];
        filePath = first.file ?? first.path ?? first.filePath ?? "";
        const s = first.start_line ?? first.start ?? first.StartLine;
        if (Number.isInteger(s)) {
          startLine = s;
          const e = first.end_line ?? first.end ?? first.EndLine;
          if (Number.isInteger(e)) {
            endLine = e;
          } else if (Number.isInteger(first.max_lines) && first.max_lines > 0) {
            endLine = startLine! + first.max_lines - 1;
          }
        }
        for (let i = 1; i < input.ranges.length; i++) {
          const r = input.ranges[i];
          const f = r?.file ?? r?.path;
          if (f && f !== filePath && !extraFiles.includes(f)) extraFiles.push(f);
          const rs = r?.start_line ?? r?.start ?? r?.StartLine;
          const re = r?.end_line ?? r?.end ?? r?.EndLine ?? (rs && r?.max_lines ? rs + r.max_lines - 1 : null);
          if (Number.isInteger(rs) && Number.isInteger(re)) {
            extraRanges.push({ file: f, start: rs, end: re });
          }
        }
      } else {
        filePath = input.file ?? input.path ?? input.filePath ?? input.filepath ?? input.Path ?? "";
        const s = input.start_line ?? input.start ?? input.StartLine ?? input.line_start ?? input.from_line;
        if (Number.isInteger(s)) {
          startLine = s;
          const e = input.end_line ?? input.end ?? input.EndLine ?? input.line_end ?? input.to_line;
          if (Number.isInteger(e)) {
            endLine = e;
          } else if (Number.isInteger(input.max_lines) && input.max_lines > 0) {
            endLine = startLine! + input.max_lines - 1;
          }
        }
      }
    } catch {
      const fileMatch = /"(?:file|path|filePath|filepath|Path)"\s*:\s*"([^"\\]*(?:\\.[^"\\]*)*)"/.exec(tool.input);
      if (fileMatch) {
        try { filePath = JSON.parse(`"${fileMatch[1]}"`); } catch { filePath = fileMatch[1]; }
      }
      const startMatch = /"(?:start_line|start|StartLine)"\s*:\s*(\d+)/.exec(tool.input);
      if (startMatch) startLine = parseInt(startMatch[1], 10);
      const endMatch = /"(?:end_line|end|EndLine)"\s*:\s*(\d+)/.exec(tool.input);
      if (endMatch) endLine = parseInt(endMatch[1], 10);
    }
  }

  // 2. Parse from tool.detail if filePath or range is missing
  if (tool.detail) {
    const rawDetail = tool.detail.replace(/^Read\s+/i, "").trim();
    const segments = rawDetail.split(/,\s*(?=[A-Za-z]:[\\/]|\/[^\s])/);
    const primary = segments[0] || rawDetail;

    const rangeMatch = /\blines?\s+(\d+)\s*[–\-—]\s*(\d+)(?:\s*\((\d+)\s*lines?\))?/i.exec(primary);
    if (rangeMatch) {
      if (startLine === null) startLine = parseInt(rangeMatch[1], 10);
      if (endLine === null) endLine = parseInt(rangeMatch[2], 10);
      if (rangeMatch[3]) lineCount = parseInt(rangeMatch[3], 10);
      if (!filePath) {
        filePath = primary.slice(0, rangeMatch.index).trim();
      }
    } else {
      const fromMatch = /\bfrom line\s+(\d+)/i.exec(primary);
      if (fromMatch) {
        if (startLine === null) startLine = parseInt(fromMatch[1], 10);
        if (!filePath) filePath = primary.slice(0, fromMatch.index).trim();
      } else if (!filePath) {
        filePath = primary.trim();
      }
    }

    if (segments.length > 1 && extraFiles.length === 0) {
      for (let i = 1; i < segments.length; i++) {
        const seg = segments[i].replace(/\blines?\s+\d+.*$/i, "").trim();
        if (seg && seg !== filePath && !extraFiles.includes(seg)) extraFiles.push(seg);
      }
    }
  }

  filePath = filePath.replace(/^Read\s+/i, "").trim();
  if (!filePath) return null;

  const label = extraFiles.length > 0
    ? `${baseName(filePath)} +${extraFiles.length} file${extraFiles.length === 1 ? "" : "s"}`
    : baseName(filePath);

  const allFiles = [filePath, ...extraFiles];
  const fullPath = allFiles.join("\n");

  let rangePrefix: string | null = null;
  let rangeText: string | null = null;
  let rangeTooltip: string | null = null;

  if (startLine !== null) {
    if (endLine !== null && endLine >= startLine) {
      const count = lineCount ?? (endLine - startLine + 1);
      rangePrefix = startLine === endLine ? "line" : "lines";
      rangeText = extraRanges.length > 0
        ? `${startLine}–${endLine} +${extraRanges.length}`
        : startLine === endLine ? `${startLine}` : `${startLine}–${endLine}`;
      rangeTooltip = `Lines ${startLine}–${endLine} (${count} ${count === 1 ? "line" : "lines"})`;
    } else {
      rangePrefix = "from";
      rangeText = `line ${startLine}`;
      rangeTooltip = `From line ${startLine}`;
    }
  }

  const rangeSummary = rangeText ? ` ${rangePrefix ? `${rangePrefix} ` : ""}${rangeText}${lineCount ? ` (${lineCount} lines)` : ""}` : "";
  const summaryTitle = `${filePath}${rangeSummary}`;

  return {
    label,
    fullPath,
    iconPath: filePath,
    startLine,
    endLine,
    rangePrefix,
    rangeText,
    rangeTooltip,
    summaryTitle: tool.stopped ? `Stopped: ${tool.name} ${summaryTitle}` : tool.failed ? `Failed: ${tool.name} ${summaryTitle}` : summaryTitle,
  };
}

type ReadRow = { line: number; text: string };

function parseReadLines(
  rawText: string,
  tool: AgentToolActivity,
  fileRead?: FileReadInfo | null
): {
  rows: ReadRow[];
  startLine: number;
  endLine: number;
  rangeLabel: string;
  filePath?: string;
} {
  const text = rawText.trim();
  if (!text) return { rows: [], startLine: 1, endLine: 0, rangeLabel: "" };

  // 1. Try parsing structured JSON format
  if (text.startsWith("{") || text.includes('"lines":')) {
    try {
      const data = JSON.parse(text);
      if (Array.isArray(data.lines) && data.lines.length > 0) {
        const rows: ReadRow[] = [];
        for (const item of data.lines) {
          if (item && typeof item === "object" && typeof (item as { line?: unknown }).line === "number" && typeof (item as { text?: unknown }).text === "string") {
            rows.push({ line: (item as { line: number }).line, text: (item as { text: string }).text });
          }
        }
        if (rows.length > 0) {
          const s = typeof data.startLine === "number" ? data.startLine : rows[0].line;
          const e = typeof data.endLine === "number" ? data.endLine : rows[rows.length - 1].line;
          return {
            rows,
            startLine: s,
            endLine: e,
            rangeLabel: `Lines ${s}–${e} (${rows.length} ${rows.length === 1 ? "line" : "lines"})`,
            filePath: typeof data.file === "string" ? data.file : undefined,
          };
        }
      }
      const content = data.content ?? data.text ?? data.data ?? data.contents;
      if (typeof content === "string") {
        const s = typeof data.start_line === "number" ? data.start_line : (typeof data.start === "number" ? data.start : 1);
        const split = content.split(/\r?\n/);
        const rows = split.map((t: string, i: number) => ({ line: s + i, text: t }));
        const e = s + rows.length - 1;
        return {
          rows,
          startLine: s,
          endLine: e,
          rangeLabel: `Lines ${s}–${e} (${rows.length} ${rows.length === 1 ? "line" : "lines"})`,
          filePath: typeof data.file === "string" ? data.file : undefined,
        };
      }
    } catch {
      // JSON.parse failed (likely condensed or truncated)
    }

    // 2. Regex fallback for condensed JSON with lines array
    const lineRegex = /\{\s*"line"\s*:\s*(\d+)\s*,\s*"text"\s*:\s*("(?:[^"\\]|\\.)*")\s*\}/g;
    const rows: ReadRow[] = [];
    let match: RegExpExecArray | null;
    while ((match = lineRegex.exec(text)) !== null) {
      const lineNum = parseInt(match[1], 10);
      let lineText = "";
      try {
        lineText = JSON.parse(match[2]);
      } catch {
        lineText = match[2].slice(1, -1);
      }
      rows.push({ line: lineNum, text: lineText });
    }
    if (rows.length > 0) {
      const startMatch = /"startLine"\s*:\s*(\d+)/.exec(text);
      const endMatch = /"endLine"\s*:\s*(\d+)/.exec(text);
      const fileMatch = /"file"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(text);
      const s = startMatch ? parseInt(startMatch[1], 10) : rows[0].line;
      const endCandidate = endMatch ? parseInt(endMatch[1], 10) : rows[rows.length - 1].line;
      const e = Math.max(s, endCandidate);
      let fp: string | undefined;
      if (fileMatch) {
        try { fp = JSON.parse(`"${fileMatch[1]}"`); } catch { fp = fileMatch[1]; }
      }
      return {
        rows,
        startLine: s,
        endLine: e,
        rangeLabel: `Lines ${s}–${e} (${rows.length} ${rows.length === 1 ? "line" : "lines"})`,
        filePath: fp,
      };
    }
  }

  // 3. Fallback: plain text
  let start = 1;
  if (fileRead?.rangeText) {
    const m = /(\d+)/.exec(fileRead.rangeText);
    if (m) start = parseInt(m[1], 10);
  } else if (tool.input) {
    const sm = /"(?:start_line|start|StartLine)"\s*:\s*(\d+)/.exec(tool.input);
    if (sm) start = parseInt(sm[1], 10);
  }
  const split = text.split(/\r?\n/);
  const rows = split.map((t, i) => ({ line: start + i, text: t }));
  const end = start + rows.length - 1;
  return {
    rows,
    startLine: start,
    endLine: end,
    rangeLabel: rows.length > 1 ? `Lines ${start}–${end} (${rows.length} lines)` : `Line ${start}`,
  };
}

function ReadFileResult({ tool, fileRead }: { tool: AgentToolActivity; fileRead?: FileReadInfo | null }) {
  const [evidenceOutput, setEvidenceOutput] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);

  const rawOutput = tool.output ?? "";
  const isRunning = tool.status === "running";
  const isFailed = tool.failed;

  // Auto-fetch full evidence in background if history store condensed the lines or tool was truncated
  useEffect(() => {
    if (!tool.evidenceId || !tool.taskId || !tool.requestId) return;
    const isCondensed = rawOutput.includes("condensed in history store") || rawOutput.includes("more characters") || rawOutput.includes("clippedLine") || tool.truncated;
    if (!isCondensed && rawOutput.length > 0) return;

    let cancelled = false;
    window.orvixDesktop?.readAgentEvidence?.(tool.taskId, tool.requestId, tool.evidenceId, 0)
      .then(res => {
        if (cancelled || !res || typeof (res as { output?: unknown }).output !== "string") return;
        setEvidenceOutput((res as { output: string }).output);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [tool.evidenceId, tool.taskId, tool.requestId, rawOutput, tool.truncated]);

  const effectiveOutput = evidenceOutput ?? rawOutput;
  const parsed = parseReadLines(effectiveOutput, tool, fileRead);
  const { rows, filePath } = parsed;
  const visibleRows = !showAll && rows.length > 500 ? rows.slice(0, 500) : rows;
  const codeLinesRef = useStickToBottom<HTMLDivElement>(visibleRows.length);

  if (isRunning) {
    return (
      <div className="agent-tool-detail-section agent-tool-read-section">
        <div className="agent-tool-no-output">Waiting for file lines…</div>
      </div>
    );
  }

  if (isFailed && !rawOutput) {
    return (
      <div className="agent-tool-detail-section agent-tool-read-section">
        <div className="agent-tool-no-output">Failed to read file.</div>
      </div>
    );
  }

  if (rows.length === 0) {
    return (
      <div className="agent-tool-detail-section agent-tool-read-section">
        <div className="agent-tool-no-output">No file lines captured.</div>
      </div>
    );
  }

  const targetPath = filePath || fileRead?.iconPath || extractFilePathFromTool(tool);
  const extension = targetPath ? targetPath.split(".").pop() || "" : "";

  return (
    <div className="agent-tool-detail-section agent-tool-read-result">
      <div className="agent-tool-code-lines" role="table" ref={codeLinesRef}>
        {visibleRows.map((row, index) => {
          const tokens = getSyntaxTokens(row.text, extension);
          return (
            <div className="agent-tool-code-line" key={`${row.line}-${index}`} role="row">
              <span className="agent-tool-code-line-num" aria-hidden="true">
                {row.line}
              </span>
              <code role="cell">
                {tokens.length > 0 ? (
                  tokens.map((token, tokenIdx) =>
                    token.kind ? (
                      <span className={`agent-code-token-${token.kind}`} key={tokenIdx}>
                        {token.text}
                      </span>
                    ) : (
                      token.text
                    )
                  )
                ) : (
                  row.text || " "
                )}
              </code>
            </div>
          );
        })}
      </div>
      {rows.length > 500 && !showAll && (
        <div className="agent-tool-read-foot">
          <span>Showing first 500 of {rows.length} lines.</span>
          <button
            type="button"
            className="agent-tool-show-more"
            onClick={() => setShowAll(true)}
          >
            Show all {rows.length} lines
          </button>
        </div>
      )}
    </div>
  );
}

function ReviewImageGallery({ taskId, requestId, images, title }: {
  taskId: string; requestId: string; images: NonNullable<AgentToolActivity["reviewImages"]>; title?: string;
}) {
  const [expanded, setExpanded] = useState(true);
  const [visibleCount, setVisibleCount] = useState(Math.min(8, images.length));
  const [loaded, setLoaded] = useState<Record<string, string>>({});
  const [failed, setFailed] = useState<Record<string, boolean>>({});
  const [selectedImage, setSelectedImage] = useState<{ url: string; name: string } | null>(null);
  const loadedRef = useRef<Record<string, string>>({});
  const pendingRef = useRef(new Set<string>());
  const failedRef = useRef(new Set<string>());
  const imagesRef = useRef(images);
  imagesRef.current = images;
  const imageSignature = images.map(image => image.id).join("\n");

  useEffect(() => {
    if (!expanded) return;
    const count = Math.min(visibleCount, imagesRef.current.length);
    for (let index = 0; index < count; index++) {
      const image = imagesRef.current[index];
      if (!image) continue;
      const key = `${image.id}#${index}`;
      if (loadedRef.current[key] || pendingRef.current.has(key) || failedRef.current.has(key)) continue;
      const readImage = window.orvixDesktop?.getAgentReviewImage;
      if (!readImage) {
        failedRef.current.add(key);
        setFailed(current => ({ ...current, [key]: true }));
        continue;
      }
      pendingRef.current.add(key);
      void readImage(taskId, requestId, image.id).then(result => {
        const url = `data:${result.mime};base64,${result.data}`;
        loadedRef.current[key] = url;
        setLoaded(current => ({ ...current, [key]: url }));
      }).catch(() => {
        failedRef.current.add(key);
        setFailed(current => ({ ...current, [key]: true }));
      }).finally(() => pendingRef.current.delete(key));
    }
  }, [expanded, imageSignature, requestId, taskId, visibleCount]);

  const nextCount = Math.min(8, images.length - visibleCount);
  return <section className="agent-review-images">
    <button type="button" className="agent-review-images-toggle" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>
      <Image size={14} aria-hidden="true" /><span>{title || "Images included in review"}</span><small>{images.length}</small>
      <ChevronDown size={13} className="agent-review-images-chevron" />
    </button>
    {expanded && <>
      <div className="agent-review-gallery">
        {images.slice(0, visibleCount).map((image, index) => {
          const key = `${image.id}#${index}`;
          const isReady = Boolean(loaded[key]);
          return <figure
            key={key}
            title={isReady ? `Click to view full image: ${image.name}` : image.name}
            onClick={() => { if (isReady) setSelectedImage({ url: loaded[key], name: image.name }); }}
            style={{ cursor: isReady ? "zoom-in" : "default" }}
          >
            {isReady ? <img src={loaded[key]} alt={image.name} loading="lazy" />
              : failed[key] ? <div className="agent-review-image-placeholder"><Image size={18} /><span>Preview unavailable</span></div>
                : <div className="agent-review-image-placeholder"><LoaderCircle size={16} className="agent-tool-spinner" /><span>Loading image</span></div>}
            <figcaption>{image.name}</figcaption>
          </figure>;
        })}
      </div>
      <div className="agent-review-images-footer">
        <span>{visibleCount < images.length ? `Showing ${visibleCount} of ${images.length} images` : `${images.length} ${images.length === 1 ? "image" : "images"}`}</span>
        {nextCount > 0 && <button type="button" onClick={() => setVisibleCount(count => Math.min(images.length, count + 8))}>Show {nextCount} more</button>}
      </div>
    </>}
    {selectedImage && (
      <div
        role="dialog"
        aria-modal="true"
        className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-md transition-all duration-200"
        onClick={() => setSelectedImage(null)}
      >
        <div
          className="relative max-w-4xl max-h-[85vh] flex flex-col items-center bg-zinc-900/95 border border-white/10 rounded-2xl shadow-2xl p-3 overflow-hidden ring-1 ring-white/10"
          onClick={e => e.stopPropagation()}
        >
          <div className="w-full flex items-center justify-between pb-2 px-1 text-sm text-neutral-300 font-medium">
            <span className="truncate max-w-[80%]">{selectedImage.name}</span>
            <button
              type="button"
              onClick={() => setSelectedImage(null)}
              className="p-1 rounded-full text-neutral-400 hover:text-white hover:bg-white/10 transition-colors"
              aria-label="Close image preview"
            >
              <X size={16} />
            </button>
          </div>
          <img
            src={selectedImage.url}
            alt={selectedImage.name}
            className="max-h-[75vh] w-auto max-w-full rounded-xl object-contain shadow-inner"
          />
        </div>
      </div>
    )}
  </section>;
}

function parseUnifiedPatch(patch: string): { before: string; after: string } {
  const beforeLines: string[] = [];
  const afterLines: string[] = [];
  for (const line of patch.split(/\r?\n/)) {
    if (line.startsWith("---") || line.startsWith("+++") || line.startsWith("@@") || line.startsWith("\\")) continue;
    if (line.startsWith("-")) {
      beforeLines.push(line.slice(1));
    } else if (line.startsWith("+")) {
      afterLines.push(line.slice(1));
    } else {
      const cleanLine = line.startsWith(" ") ? line.slice(1) : line;
      beforeLines.push(cleanLine);
      afterLines.push(cleanLine);
    }
  }
  return { before: beforeLines.join("\n"), after: afterLines.join("\n") };
}

function parseDiffFromArgs(toolName: string, data: any): { before: string; after: string } | null {
  if (!data || typeof data !== "object") return null;

  // 1. Check for batch operations (apply_patch_batch)
  if (Array.isArray(data.operations) && data.operations.length > 0) {
    const beforeParts: string[] = [];
    const afterParts: string[] = [];
    for (const op of data.operations) {
      if (!op) continue;
      const filePath = op.file ?? op.path ?? op.filePath ?? "";
      const fileName = filePath ? filePath.replace(/\\/g, "/").split("/").filter(Boolean).at(-1) ?? filePath : "";
      const header = data.operations.length > 1 && fileName ? `// === ${fileName} ===\n` : "";

      if (Array.isArray(op.edits) && op.edits.length > 0) {
        for (const edit of op.edits) {
          beforeParts.push(header + (edit.old_text ?? edit.oldString ?? edit.old_string ?? edit.Target ?? edit.target ?? edit.search ?? ""));
          afterParts.push(header + (edit.new_text ?? edit.newString ?? edit.new_string ?? edit.Replacement ?? edit.replacement ?? edit.replace ?? ""));
        }
      } else if (typeof op.content === "string") {
        beforeParts.push(header + (op.old_text ?? op.oldString ?? op.old_string ?? op.Target ?? op.target ?? op.search ?? ""));
        afterParts.push(header + op.content);
      } else if (typeof op.patch === "string") {
        const patchResult = parseUnifiedPatch(op.patch);
        beforeParts.push(header + patchResult.before);
        afterParts.push(header + patchResult.after);
      }
    }
    if (beforeParts.length > 0 || afterParts.length > 0) {
      return { before: beforeParts.join("\n\n"), after: afterParts.join("\n\n") };
    }
  }

  // 2. Check for single edit with patch
  if (typeof data.patch === "string") {
    return parseUnifiedPatch(data.patch);
  }

  // 3. Check for array of edits
  if (Array.isArray(data.edits) && data.edits.length > 0) {
    const beforeParts: string[] = [];
    const afterParts: string[] = [];
    for (const edit of data.edits) {
      beforeParts.push(edit.old_text ?? edit.oldString ?? edit.old_string ?? edit.Target ?? edit.target ?? edit.search ?? "");
      afterParts.push(edit.new_text ?? edit.newString ?? edit.new_string ?? edit.Replacement ?? edit.replacement ?? edit.replace ?? "");
    }
    return { before: beforeParts.join("\n\n"), after: afterParts.join("\n\n") };
  }

  // 4. Standard single edit / write
  const oldText = data.old_text ?? data.oldString ?? data.old_string ?? data.Target ?? data.target ?? data.search ?? data.expected_original ?? "";
  let newText = data.new_text ?? data.newString ?? data.new_string ?? data.Replacement ?? data.replacement ?? data.replace ?? data.content ?? data.Content ?? data.text;
  if (typeof oldText === "string" && oldText.length > 0 && newText === undefined) {
    newText = "";
  }
  if (typeof newText === "string" && (typeof oldText === "string" || toolName === "write_file" || toolName === "write")) {
    const ctxBefore = typeof data.context_before === "string" && data.context_before.length > 0
      ? (data.context_before.endsWith("\n") ? data.context_before : data.context_before + "\n")
      : "";
    const ctxAfter = typeof data.context_after === "string" && data.context_after.length > 0
      ? (data.context_after.startsWith("\n") ? data.context_after : "\n" + data.context_after)
      : "";
    const before = ctxBefore + (typeof oldText === "string" ? oldText : "") + ctxAfter;
    const after = ctxBefore + newText + ctxAfter;
    return { before, after };
  }

  return null;
}

function parseToolDiff(tool: AgentToolActivity): { before: string; after: string } | null {
  if (!tool.input || !isEditTool(tool.name)) return null;

  try {
    let data: any;
    if (typeof tool.input === "object" && tool.input !== null) {
      data = tool.input;
    } else {
      try {
        data = JSON.parse(tool.input);
      } catch {
        try {
          data = JSON.parse(tool.input.replace(/\n… earlier details condensed …\n/g, "\\n[...earlier details condensed...]\\n"));
        } catch {
          // Fall back to regex
        }
      }
    }
    if (data && typeof data === "object") {
      const parsed = parseDiffFromArgs(tool.name, data);
      if (parsed) return parsed;
    }
  } catch {
    // ignore and fall back to regex
  }

  // If JSON is malformed or condensed, try regex extraction
  const oldMatches = [...tool.input.matchAll(/"(?:old_text|oldString|old_string|Target|target|search)"\s*:\s*"((?:[^"\\]|\\.)*)"/g)];
  const newMatches = [...tool.input.matchAll(/"(?:new_text|newString|new_string|Replacement|replacement|replace|content)"\s*:\s*"((?:[^"\\]|\\.)*)"/g)];
  if (oldMatches.length > 0 || newMatches.length > 0) {
    const unescapeStr = (raw: string) => {
      try { return JSON.parse(`"${raw}"`); } catch { return raw.replace(/\\n/g, "\n").replace(/\\"/g, '"').replace(/\\\\/g, "\\"); }
    };
    const before = oldMatches.map(m => unescapeStr(m[1])).join("\n\n");
    const after = newMatches.map(m => unescapeStr(m[1])).join("\n\n");
    return { before, after };
  }

  // Fallback for truncated content where closing quote is omitted
  const truncatedNewMatch = /"(?:new_text|newString|new_string|Replacement|replacement|replace|content|text)"\s*:\s*"((?:[^"\\]|\\.)*)/.exec(tool.input);
  if (truncatedNewMatch) {
    const cleaned = truncatedNewMatch[1].replace(/\n… \(\d+ more characters in the tool call\)$/, '');
    const unescapeStr = (str: string) => {
      try { return JSON.parse(`"${str}"`); } catch { return str.replace(/\\n/g, "\n").replace(/\\"/g, '"').replace(/\\\\/g, "\\"); }
    };
    return { before: "", after: unescapeStr(cleaned) };
  }

  // 5. Streaming preview
  if (tool.status === "running") {
    const match = /"(?:new_text|newString|new_string|content|text)"\s*:\s*"((?:[^"\\]|\\.)*)$/.exec(tool.input);
    if (match) {
      try {
        return { before: "", after: JSON.parse(`"${match[1]}"`) };
      } catch {
        return { before: "", after: match[1].replace(/\\n/g, "\n").replace(/\\"/g, '"').replace(/\\\\/g, "\\") };
      }
    }
  }

  return null;
}

function shouldAutoExpandTool(tool: AgentToolActivity, prefs: TimelinePreferences, shellOpensInArtifact = false) {
  const isPreview = ["preview", "preview_website", "orvix_visual_preview", "orvix_visual_preview_website"].includes(tool.name);
  const isVisualReview = tool.name === "design_review" || ((tool.name === "read_image" || tool.name === "find_images") && !!tool.reviewImages?.length);
  if (isPreview || isVisualReview) return prefs.level === "detailed";
  const family = familyFor(tool.name);
  if (family === "reads" || requiresManualExpansion(tool)) return false;
  if (family === "edits") return tool.status === "running" && prefs.fileEdits === "auto_expand";
  if (family === "commands") return !shellOpensInArtifact && tool.status === "running" && prefs.shellCommands === "auto_expand";
  return tool.status === "running" && (prefs.level === "detailed" || prefs.toolCalls === "individual");
}

const ToolRow = memo(function ToolRow({ tool, prefs = DEFAULT_TIMELINE_PREFERENCES, fileChanges, lineCountOwners, onOpenLivePreview, onOpenFileRead, onOpenShellCommand }: { tool: AgentToolActivity; prefs?: TimelinePreferences; fileChanges: AgentFileLineChange[]; lineCountOwners: Map<string, string>; onOpenLivePreview?: (targetDir?: string, previewUrl?: string) => void; onOpenFileRead?: (target: FileReadTarget) => void; onOpenShellCommand?: (target: ShellCommandTarget) => void }) {
  const isVisualReview = tool.name === "design_review" || ((tool.name === "read_image" || tool.name === "find_images") && !!tool.reviewImages?.length);
  const directVisualPreview = (tool.name === "orvix_visual_preview" || tool.name === "orvix_visual_preview_website") && tool.status === "completed" && !tool.failed;
  const fileEdit = fileEditPresentation(tool, fileChanges, lineCountOwners);
  const fileRead = !fileEdit ? fileReadPresentation(tool) : null;
  const isFileRead = !fileEdit && (Boolean(fileRead) || isReadToolName(tool.name));
  const isShellCommand = !fileEdit && !isFileRead && Boolean(onOpenShellCommand) && isShellToolName(tool.name);
  const shellOpensInArtifact = isShellCommand;
  const autoOpen = shouldAutoExpandTool(tool, prefs, shellOpensInArtifact);
  const [view, setView] = useState({ autoOpen, open: autoOpen });
  const open = view.autoOpen === autoOpen ? view.open : autoOpen;
  useEffect(() => {
    setView({ autoOpen, open: autoOpen });
  }, [autoOpen]);
  const time = formatClockTimeWithSeconds(tool.startedAt);
  const inlineDiff = !isShellCommand && open && fileEdit ? parseToolDiff(tool) : null;

  const shellInfo = useMemo(() => {
    if (!isShellCommand) return null;
    const parsed = parseShellInput(tool.input, tool.detail, tool.name);
    const title = formatShellShortTitle(parsed.command, parsed.label, tool.name);
    const outputInfo = parseShellOutputInfo(tool.output, tool.status, tool.failed, tool.stopped);
    const primaryLabel = parsed.label || parsed.command || title;
    const secondaryPath = parsed.label ? parsed.command : (parsed.directory ?? "");
    return { parsed, title, outputInfo, primaryLabel, secondaryPath };
  }, [isShellCommand, tool.input, tool.detail, tool.name, tool.output, tool.status, tool.failed, tool.stopped]);

  const [evidenceDiff, setEvidenceDiff] = useState<{ before: string; after: string } | null>(null);

  useEffect(() => {
    if (!open || !fileEdit || !tool.evidenceId || !tool.taskId || !tool.requestId) return;
    const currentDiff = parseToolDiff(tool);
    const isCondensed = !currentDiff || currentDiff.after.includes("condensed") || currentDiff.before.includes("condensed") || currentDiff.after.includes("more characters");
    if (!isCondensed) return;

    let cancelled = false;
    window.orvixDesktop?.readAgentEvidence?.(tool.taskId, tool.requestId, tool.evidenceId, 0)
      .then(res => {
        const record = res as any;
        const payload = record?.args || record?.input;
        if (cancelled || !record || !payload) return;
        const resolved = parseDiffFromArgs(tool.name, payload);
        if (resolved) setEvidenceDiff(resolved);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [open, fileEdit, tool]);

  const activeDiff = evidenceDiff ?? inlineDiff;
  const opensInArtifactPanel = Boolean((isFileRead && fileRead?.fullPath && onOpenFileRead) || (isShellCommand && onOpenShellCommand));

  return <div className={`agent-tool-row${tool.failed ? " is-error" : ""}${!opensInArtifactPanel && open ? " is-open" : ""}`}>
    <button
      type="button"
      className="agent-tool-row-summary"
      {...(!opensInArtifactPanel ? { "aria-expanded": open } : {})}
      onClick={() => {
        if (isFileRead && fileRead?.fullPath && onOpenFileRead) {
          onOpenFileRead({
            file: fileRead.fullPath,
            startLine: fileRead.startLine ?? undefined,
            endLine: fileRead.endLine ?? undefined,
          });
          return;
        }
        if (isShellCommand && onOpenShellCommand) {
          const parsed = shellInfo?.parsed ?? parseShellInput(tool.input, tool.detail, tool.name);
          onOpenShellCommand({
            callId: tool.id,
            taskId: tool.taskId ?? "",
            turnId: tool.requestId ?? "",
            name: tool.name,
            command: parsed.command,
            directory: parsed.directory,
            label: parsed.label,
            shortTitle: shellInfo?.title ?? formatShellShortTitle(parsed.command, parsed.label, tool.name),
            status: tool.status,
            startedAt: tool.startedAt,
            durationMs: tool.durationMs,
            output: tool.output,
            failed: tool.failed,
            stopped: tool.stopped,
            truncated: tool.truncated,
            evidenceId: tool.evidenceId,
            background: parsed.background || shellInfo?.outputInfo.isBackgroundNotice,
          });
          return;
        }
        setView({ autoOpen, open: !open });
      }}
      title={fileEdit?.title ?? fileRead?.summaryTitle ?? (shellInfo ? `View terminal output: ${shellInfo.parsed.command}` : toolTitle(tool))}
    >
      <RowIcon tool={tool} />{fileEdit ? <><FileTypeIcon path={fileEdit.iconPath} /><span className="agent-tool-row-file-name"><span className="agent-tool-row-file-basename">{fileEdit.label}</span><span className="agent-tool-row-file-path" aria-hidden="true">{fileEdit.title}</span></span>{fileEdit.lineCounts && <span className="agent-tool-row-lines" title="Final net change for this file during this turn" aria-label={`+${fileEdit.lineCounts.added} lines added, −${fileEdit.lineCounts.deleted} lines deleted`}><strong className="agent-tool-lines-added">+{fileEdit.lineCounts.added}</strong><strong className="agent-tool-lines-deleted">−{fileEdit.lineCounts.deleted}</strong></span>}</> : fileRead ? <><FileTypeIcon path={fileRead.iconPath} /><span className="agent-tool-row-file-name"><span className="agent-tool-row-file-basename">{fileRead.label}</span><span className="agent-tool-row-file-path" aria-hidden="true">{fileRead.fullPath}</span></span>{fileRead.rangeText && <span className="agent-tool-row-read-range" title={fileRead.rangeTooltip || undefined}>{fileRead.rangePrefix && <span className="agent-tool-row-read-range-prefix">{fileRead.rangePrefix}</span>}<span>{fileRead.rangeText}</span></span>}</> : shellInfo ? <><span className="agent-tool-row-file-name"><span className="agent-tool-row-file-basename">{shellInfo.primaryLabel}</span>{shellInfo.secondaryPath && <span className="agent-tool-row-file-path" aria-hidden="true">{shellInfo.secondaryPath}</span>}</span>{tool.status === "running" ? <span className="agent-tool-row-terminal-badge is-running">Live</span> : shellInfo.outputInfo.exitCode !== null && shellInfo.outputInfo.exitCode !== 0 ? <span className="agent-tool-row-terminal-badge is-failed">Exit {shellInfo.outputInfo.exitCode}</span> : shellInfo.outputInfo.lines.length > 0 ? <span className="agent-tool-row-terminal-badge">{shellInfo.outputInfo.lines.length}L</span> : null}</> : <span>{toolTitle(tool)}</span>}<small>{tool.status === "running" ? "Running" : tool.stopped ? "Stopped" : tool.failed ? "Failed" : formatDuration(tool.durationMs)}</small>{opensInArtifactPanel ? <ChevronRight size={13} className="agent-tool-row-chevron" /> : <ChevronDown size={13} className="agent-tool-row-chevron" />}
    </button>
    {!opensInArtifactPanel && <div className={`agent-tool-row-detail-body${open ? " is-open" : ""}`} aria-hidden={!open} inert={!open}>
    <div className={`agent-tool-detail${directVisualPreview ? " agent-tool-detail-direct-preview" : ""}`}>
      {!directVisualPreview && (
        <div className="agent-tool-detail-meta">
          <code>{tool.name}</code>
          <span className={`agent-tool-meta-status${tool.failed ? " is-failed" : tool.status === "running" ? " is-running" : ""}`}>
            {tool.status === "running" ? "Running" : tool.stopped ? "Stopped" : tool.failed ? "Failed" : "Completed"}
          </span>
          <span className="agent-tool-meta-time">{time}{tool.durationMs !== undefined ? ` · ${formatDuration(tool.durationMs)}` : ""}</span>
        </div>
      )}
      {isVisualReview && tool.reviewImages?.length && tool.taskId && tool.requestId && <ReviewImageGallery
        taskId={tool.taskId}
        requestId={tool.requestId}
        images={tool.reviewImages}
        title={tool.name === "read_image" ? "Viewed image" : tool.name === "find_images" ? "Found images" : undefined}
      />}
      {!directVisualPreview && (activeDiff ? (
        tool.status === "running" ? (
          <div className="agent-tool-inline-diff is-streaming">
            <div className="agent-diff-titles">
              <strong role="columnheader">Streaming incoming changes…</strong>
            </div>
            <pre className="agent-streaming-code-preview">
              <code>{activeDiff.after.length > 8000 ? `… (earlier stream)\n${activeDiff.after.slice(-8000)}` : activeDiff.after}</code>
            </pre>
          </div>
        ) : (
          <div className="agent-tool-inline-diff">
            <Suspense fallback={null}>
              <AgentDiff before={activeDiff.before} after={activeDiff.after} filePath={fileEdit?.iconPath} />
            </Suspense>
          </div>
        )
      ) : isFileRead ? null : tool.input ? (
        <ToolSection label="Input" toolName={tool.name} value={tool.input} status={tool.status === "running" ? "Running" : undefined} />
      ) : null)}
      {["preview", "preview_website", "orvix_visual_preview", "orvix_visual_preview_website"].includes(tool.name) && tool.status === "completed" && !tool.failed
        ? <PreviewResult output={tool.output ?? ""} directImage={directVisualPreview} onOpenLivePreview={onOpenLivePreview} />
        : ["preview_server", "start_preview_server", "orvix_visual_preview_server", "orvix_visual_start_preview_server"].includes(tool.name) && tool.status === "completed" && !tool.failed
        ? <StartPreviewServerResult tool={tool} onOpenLivePreview={onOpenLivePreview} />
        : isFileRead
        ? <ReadFileResult tool={tool} fileRead={fileRead} />
        : activeDiff
        ? null
        : <ToolSection label="Result" toolName={tool.name} value={resultText(tool.output ?? "", tool.status === "running")} status={tool.status === "running" ? "Waiting for result" : tool.stopped ? "Stopped" : tool.failed ? "Failed" : "Completed"} />}
      {!isEditTool(tool.name) && !fileEdit && !isFileRead && !/write|edit|patch/i.test(tool.name) && tool.truncated && <div className="agent-tool-truncated">This preview is shortened.</div>}
      </div>
    </div>}
  </div>;
});

function groupTargets(group: ToolGroup) {
  if (group.family === "reads") return readTargets(group.tools);
  if (group.family === "edits") {
    const paths = [...new Set(group.tools.flatMap(tool => toolFileTargets(tool)))];
    if (!paths.length) return { label: "", full: "" };
    const baseName = (f: string) => f.replace(/\\/g, "/").split("/").filter(Boolean).at(-1) ?? f;
    const visible = paths.slice(0, 2).map(baseName);
    const label = paths.length > 2 ? `${visible.join(", ")} +${paths.length - 2} more` : visible.join(", ");
    return { label, full: paths.join("\n") };
  }
  return { label: "", full: "" };
}

function shouldAutoExpandToolGroup(group: ToolGroup, running: boolean, prefs: TimelinePreferences, shellOpensInArtifact = false) {
  if (prefs.toolCalls === "individual") return true;
  if (group.family === "previews" || group.family === "visual-reviews") {
    return prefs.level === "detailed";
  }
  if (group.tools.some(requiresManualExpansion) || group.family === "reads") return false;
  if (group.family === "edits") return running && prefs.fileEdits === "auto_expand";
  if (group.family === "commands") return !shellOpensInArtifact && running && prefs.shellCommands === "auto_expand";
  return running && prefs.level === "detailed";
}

const ToolGroup = memo(function ToolGroup({ group, taskPending, prefs = DEFAULT_TIMELINE_PREFERENCES, fileChanges, lineCountOwners, onOpenLivePreview, onOpenFileRead, onOpenShellCommand }: { group: ToolGroup; taskPending: boolean; prefs?: TimelinePreferences; fileChanges: AgentFileLineChange[]; lineCountOwners: Map<string, string>; onOpenLivePreview?: (targetDir?: string, previewUrl?: string) => void; onOpenFileRead?: (target: FileReadTarget) => void; onOpenShellCommand?: (target: ShellCommandTarget) => void }) {
  const running = taskPending && group.tools.some(tool => tool.status === "running");
  const isVisualReviewGroup = group.family === "visual-reviews";
  const autoExpand = shouldAutoExpandToolGroup(group, running, prefs, Boolean(onOpenShellCommand));
  const [view, setView] = useState({ autoExpand, expanded: autoExpand });
  const expanded = view.autoExpand === autoExpand ? view.expanded : autoExpand;
  useEffect(() => {
    setView({ autoExpand, expanded: autoExpand });
  }, [autoExpand]);
  const failures = group.tools.filter(tool => tool.failed);
  const interrupted = group.tools.filter(tool => !taskPending && tool.status === 'running' || tool.failed && /cancelled|canceled|stopped|interrupted/i.test(tool.output ?? ''));
  const successful = group.tools.filter(tool => tool.status === 'completed' && !tool.failed);
  const operation = group.family === 'edits' ? 'edit' : group.family === 'commands' ? 'command' : 'operation';
  const groupedTools = new Map<string, number>();
  for (const tool of group.tools) groupedTools.set(tool.name, (groupedTools.get(tool.name) ?? 0) + 1);
  const reviewImageCount = group.tools.reduce((total, tool) => total + (tool.reviewImages?.length ?? 0), 0);
  const label = isVisualReviewGroup
    ? `${running ? `Reviewing design${reviewImageCount ? ` · ${reviewImageCount} ${reviewImageCount === 1 ? "image" : "images"}` : ""}` : reviewImageCount ? `Included ${reviewImageCount} ${reviewImageCount === 1 ? "image" : "images"} in visual review` : "Visual review completed"}${failures.length ? ` · ${failures.length} failed` : interrupted.length ? ` · ${interrupted.length} stopped` : ""}`
    : running ? groupLabel(group.family, group.tools.length, true)
    : !successful.length && interrupted.length ? `${interrupted.length} ${operation}${interrupted.length === 1 ? '' : 's'} stopped`
      : !successful.length && failures.length ? `${failures.length} ${operation}${failures.length === 1 ? '' : 's'} failed`
        : `${groupLabel(group.family, successful.length, false)}${failures.length ? ` · ${failures.length} failed` : interrupted.length ? ` · ${interrupted.length} stopped` : ''}`;
  const breakdown = [...groupedTools].map(([name, count]) => `${count} ${name}`).join(' · ');
  const summary = group.family === 'tools' && successful.length ? breakdown : label;
  const targets = groupTargets(group);
  const editLineCounts = useMemo(() => {
    if (group.family !== "edits" && !group.tools.some(t => isEditTool(t.name))) return null;
    return group.tools.reduce((total, tool) => {
      if (tool.status !== "completed" || tool.failed || !isEditTool(tool.name)) return total;
      const lineCounts = fileEditPresentation(tool, fileChanges, lineCountOwners)?.lineCounts;
      return lineCounts ? { added: total.added + lineCounts.added, deleted: total.deleted + lineCounts.deleted } : total;
    }, { added: 0, deleted: 0 });
  }, [group.family, group.tools, fileChanges, lineCountOwners]);
  const hasEditLineCounts = Boolean(!running && editLineCounts && (editLineCounts.added > 0 || editLineCounts.deleted > 0));
  const duration = group.tools.reduce((total, tool) => total + (tool.durationMs ?? 0), 0);
  return <section className={`agent-tool-group${expanded ? " is-open" : ""}`}>

    <button type="button" className="agent-tool-group-heading" aria-expanded={expanded} onClick={() => setView({ autoExpand, expanded: !expanded })}>
      <GroupIcon family={group.family} running={running} /><span title={targets.full || undefined}><span>{summary}</span></span>
      {hasEditLineCounts && editLineCounts && !expanded && <span className="agent-tool-group-lines" aria-label={`+${editLineCounts.added} lines added, −${editLineCounts.deleted} lines deleted`}><strong className="agent-tool-lines-added">+{editLineCounts.added}</strong><strong className="agent-tool-lines-deleted">−{editLineCounts.deleted}</strong></span>}
      {!running && duration > 0 && <small>{formatDuration(duration)}</small>}<ChevronDown size={13} className="agent-tool-group-chevron" />
    </button>
    <div className={`agent-tool-group-body${expanded ? " is-open" : ""}`} aria-hidden={!expanded} inert={!expanded}><div className="agent-tool-group-rows">{group.tools.map(tool => <ToolRow key={tool.id} prefs={prefs} fileChanges={fileChanges} lineCountOwners={lineCountOwners} onOpenLivePreview={onOpenLivePreview} onOpenFileRead={onOpenFileRead} onOpenShellCommand={onOpenShellCommand} tool={!taskPending && tool.status === "running" ? { ...tool, status: "completed", failed: true, output: tool.output || "Stopped before completion was confirmed." } : tool} />)}</div></div>
  </section>;
});

const ThinkingBody = memo(function ThinkingBody({
  open,
  modelId: _modelId,
  providerLabel: _providerLabel,
  text,
  status,
}: {
  open: boolean;
  modelId?: string;
  providerLabel: string;
  text: string;
  status: "running" | "completed";
}) {
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const isFollowingRef = useRef(status === "running");
  const touchStartYRef = useRef(0);
  const scrollRafRef = useRef<number | null>(null);

  const scheduleScrollToBottom = useCallback(() => {
    if (!isFollowingRef.current || scrollRafRef.current !== null) return;
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = null;
      const body = bodyRef.current;
      if (!body) return;
      body.scrollTop = body.scrollHeight;
    });
  }, []);

  useEffect(() => {
    if (open && status === "running") {
      isFollowingRef.current = true;
      scheduleScrollToBottom();
    }
  }, [open, status, scheduleScrollToBottom]);

  useEffect(() => {
    if (!open || !isFollowingRef.current) return;
    scheduleScrollToBottom();
  }, [text, open, scheduleScrollToBottom]);

  useEffect(() => {
    return () => {
      if (scrollRafRef.current !== null) {
        cancelAnimationFrame(scrollRafRef.current);
        scrollRafRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    const body = bodyRef.current;
    const content = contentRef.current;
    if (!body || !content || !open) return;

    const distanceFromBottom = () =>
      Math.max(0, body.scrollHeight - body.clientHeight - body.scrollTop);

    const onScroll = () => {
      const dist = distanceFromBottom();
      if (dist <= 18) {
        isFollowingRef.current = true;
      } else {
        isFollowingRef.current = false;
      }
    };

    const onWheel = (e: WheelEvent) => {
      if (e.deltaY < 0 && body.scrollHeight > body.clientHeight) {
        isFollowingRef.current = false;
      }
    };

    const onTouchStart = (e: TouchEvent) => {
      touchStartYRef.current = e.touches[0]?.clientY ?? 0;
    };

    const onTouchMove = (e: TouchEvent) => {
      const currentY = e.touches[0]?.clientY ?? touchStartYRef.current;
      if (currentY > touchStartYRef.current + 4 && body.scrollHeight > body.clientHeight) {
        isFollowingRef.current = false;
      }
      touchStartYRef.current = currentY;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (["ArrowUp", "PageUp", "Home"].includes(e.key) && body.scrollHeight > body.clientHeight) {
        isFollowingRef.current = false;
      } else if (e.key === "End") {
        isFollowingRef.current = true;
        scheduleScrollToBottom();
      }
    };

    const onTransitionEnd = (e: TransitionEvent) => {
      if (e.propertyName === "max-height" || e.propertyName === "grid-template-rows") {
        if (isFollowingRef.current) {
          scheduleScrollToBottom();
        }
      }
    };

    const resizeObserver = new ResizeObserver(() => {
      if (isFollowingRef.current) {
        scheduleScrollToBottom();
      }
    });

    body.addEventListener("scroll", onScroll, { passive: true });
    body.addEventListener("wheel", onWheel, { passive: true });
    body.addEventListener("touchstart", onTouchStart, { passive: true });
    body.addEventListener("touchmove", onTouchMove, { passive: true });
    body.addEventListener("keydown", onKeyDown);
    body.addEventListener("transitionend", onTransitionEnd);
    resizeObserver.observe(body);
    resizeObserver.observe(content);

    if (isFollowingRef.current) {
      scheduleScrollToBottom();
    }

    return () => {
      body.removeEventListener("scroll", onScroll);
      body.removeEventListener("wheel", onWheel);
      body.removeEventListener("touchstart", onTouchStart);
      body.removeEventListener("touchmove", onTouchMove);
      body.removeEventListener("keydown", onKeyDown);
      body.removeEventListener("transitionend", onTransitionEnd);
      resizeObserver.disconnect();
    };
  }, [open, scheduleScrollToBottom]);

  return (
    <div
      ref={bodyRef}
      className="agent-thinking-body"
      aria-hidden={!open}
      inert={!open}
    >
      <div ref={contentRef} className="agent-thinking-content">
        <div className="agent-progress-text">{!isPlaceholderReasoningText(text) ? <ThinkingFormatted text={text} /> : (status === "running" ? "Waiting for provider output…" : "No thinking text was provided.")}</div>
      </div>
    </div>
  );
});

const WaitingElapsedSeconds = memo(function WaitingElapsedSeconds({ startedAt }: { startedAt: number }) {
  const [now, setNow] = useState(() => Date.now());
  useVisibleInterval(() => setNow(Date.now()), 1000);
  const elapsed = Math.max(0, now - startedAt);
  return elapsed >= 5000 ? <>{` ${Math.floor(elapsed / 1000)}s`}</> : null;
});

const ProgressRow = memo(function ProgressRow({ progress, taskPending, thinkingMode = "collapsed", onOpenDesignOptionPreview, onApplyDesignOption }: { progress: AgentProgressActivity; taskPending?: boolean; thinkingMode?: ThinkingDisplayMode; onOpenDesignOptionPreview?: (choices: DesignOptionsPresentationResult, option: 'A' | 'B') => void; onApplyDesignOption?: (label: 'A' | 'B', title?: string) => void }) {
  const reasoning = progress.category === "reasoning_summary" || progress.category === "provider_reasoning";
  const isRunning = reasoning && progress.status === "running" && taskPending !== false;
  const waitingRunning = progress.category === "waiting" && progress.status === "running" && taskPending !== false;
  const autoOpen = reasoning && thinkingMode === "auto_expand";
  const [view, setView] = useState({ autoOpen, open: autoOpen });
  const open = view.autoOpen === autoOpen ? view.open : autoOpen;
  useEffect(() => { setView({ autoOpen, open: autoOpen }); }, [autoOpen]);

  const fallbackDuration = useMemo(() => {
    if (isRunning || progress.durationMs !== undefined || !progress.startedAt) return undefined;
    return Math.max(0, Date.now() - progress.startedAt);
  }, [isRunning, progress.durationMs, progress.startedAt]);

  if (reasoning && thinkingMode === "hidden") return null;
  if (reasoning && !isRunning && isPlaceholderReasoningText(progress.text)) return null;
  if (progress.category === "waiting") return waitingRunning ? <div className="agent-progress-waiting"><LoaderCircle className="agent-tool-spinner" size={13} /><span>Processing with {progress.providerLabel}...<WaitingElapsedSeconds startedAt={progress.startedAt ?? Date.now()} /></span></div> : null;
  if (reasoning) return <section className={`agent-progress-row agent-thinking-row${open ? " is-open" : ""}${isRunning ? " is-running" : ""}`} aria-label={`Thinking from ${progress.providerLabel}`}>
    <button type="button" className="agent-thinking-toggle" aria-expanded={open} onClick={() => setView({ autoOpen, open: !open })}>
      <strong>
        {isRunning ? (
          "Thinking..."
        ) : (
          <>
            Thought
            {(progress.durationMs !== undefined || (fallbackDuration !== undefined && fallbackDuration > 0)) && (
              <small className="agent-thinking-duration"> - {formatThinkingDuration(progress.durationMs ?? fallbackDuration ?? 0)}</small>
            )}
          </>
        )}
      </strong>
      {isRunning && <LoaderCircle className="agent-tool-spinner" size={12} />}
      <ChevronDown className="agent-thinking-chevron" size={14} />
    </button>
    <ThinkingBody
      open={open}
      modelId={progress.modelId}
      providerLabel={progress.providerLabel}
      text={progress.text}
      status={isRunning ? "running" : "completed"}
    />
  </section>;
  // The dedicated brief stream owns the design card. General agent updates
  // remain prose so narration cannot create a second options card.
  if (progress.id === "website-design-options") {
    const choices = designOptionsPresentation(progress.text, progress.status === 'running' && taskPending !== false);
    if (choices) return <section className="agent-design-options" aria-label="Design options and selection" aria-busy={choices.streaming || undefined}>
      <div className="agent-design-options-header">
        <p className="agent-design-options-title">Design directions</p>
        {choices.streaming ? <span className="agent-design-options-streaming" role="status"><LoaderCircle className="agent-tool-spinner" size={12} /> Writing design options…</span> : choices.incomplete ? <span className="agent-design-options-streaming">Incomplete draft</span> : choices.selected && <span className="agent-design-options-badge">Option {choices.selected} Selected</span>}
      </div>
      <div className="agent-design-options-grid">{choices.options.map(option => {
        const isSelected = option.label === choices.selected;
        return <button type="button" className={`agent-design-option${isSelected ? ' is-selected' : ''}`} key={option.label} aria-label={`Preview Option ${option.label}${option.title ? `: ${option.title}` : ''}`} onClick={() => onOpenDesignOptionPreview?.({ ...choices, sourceId: progress.id }, option.label)}>
          <span className="agent-design-option-top">
            <span className="agent-design-option-heading" role="heading" aria-level={3}>Option {option.label}{option.title ? `: ${option.title}` : ''}</span>
            {isSelected && <span className="agent-design-selected-tag">{choices.streaming || choices.incomplete ? 'Proposed' : 'Selected'}</span>}
          </span>
          <span className="agent-design-option-copy">{option.body || (choices.streaming ? 'Waiting for this option…' : 'This option was not completed.')}</span>
          {!choices.streaming && !choices.incomplete && onApplyDesignOption && (
            <span className="agent-design-option-actions">
              <span
                role="button"
                tabIndex={0}
                className={`agent-design-build-btn${isSelected ? ' is-primary' : ''}`}
                aria-label={`Build Option ${option.label}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onApplyDesignOption(option.label, option.title);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.stopPropagation();
                    e.preventDefault();
                    onApplyDesignOption(option.label, option.title);
                  }
                }}
              >
                <Sparkles size={11} aria-hidden="true" />
                <span>{isSelected ? `Build Option ${option.label}` : `Switch & Build ${option.label}`}</span>
              </span>
            </span>
          )}
        </button>;
      })}</div>
      {choices.reason && <div className="agent-design-selection">
        <strong>Selection reason</strong>
        <p>{choices.reason}</p>
      </div>}
      {choices.afterText && <div className="agent-design-selection agent-design-blueprint">
        <strong>Selected layout blueprint</strong>
        <p>{choices.afterText}</p>
      </div>}
      {choices.status && <p className="agent-design-options-status">{choices.status}</p>}
      <details className="agent-design-options-source"><summary>Expanded option record</summary><div>{progress.text}</div></details>
    </section>;
  }
  return <div className="agent-progress-row agent-live-output" aria-label="Assistant update">
    <div className="agent-progress-text">{progress.text ? <ThinkingFormatted text={progress.text} /> : ""}</div>
  </div>;
});

export const AgentActivityTimeline = memo(function AgentActivityTimeline({ items, pending, streamText, fileChanges = [], windowActivity = false, preferences, onOpenDesignOptionPreview, onOpenLivePreview, onApplyDesignOption, onOpenFileRead, onOpenShellCommand }: { items: AgentActivityItem[]; pending: boolean; streamText?: string; fileChanges?: AgentFileLineChange[]; windowActivity?: boolean; preferences?: TimelinePreferences; onOpenDesignOptionPreview?: (choices: DesignOptionsPresentationResult, option: 'A' | 'B') => void; onOpenLivePreview?: (targetDir?: string, previewUrl?: string) => void; onApplyDesignOption?: (label: 'A' | 'B', title?: string) => void; onOpenFileRead?: (target: FileReadTarget) => void; onOpenShellCommand?: (target: ShellCommandTarget) => void }) {
  const globalPrefs = useTimelinePreferences();
  const prefs = preferences ?? globalPrefs;
  const blocks = useMemo(() => blocksFor(items, prefs), [items, prefs]);
  const { visibleBlocks, activeBlock, lineCountOwners } = useMemo(() => {
    const cleanBlocks = blocks.filter(block => {
      if (block.kind !== "progress") return true;
      const isReasoning = block.progress.category === "provider_reasoning" || block.progress.category === "reasoning_summary";
      if (!isReasoning) return true;
      const isRunningReasoning = block.progress.status === "running" && pending;
      return isRunningReasoning || !isPlaceholderReasoningText(block.progress.text);
    });
    const firstToolGroup = cleanBlocks.findIndex(block => block.kind === "group");
    const preToolBlocks = firstToolGroup >= 0 ? cleanBlocks.slice(0, firstToolGroup) : cleanBlocks;
    const preToolUpdates = preToolBlocks.filter((block): block is Progress => block.kind === "progress"
      && (block.progress.category === "agent_update"
        ? Boolean(block.progress.text.trim())
        : (block.progress.category === "reasoning_summary" || block.progress.category === "provider_reasoning")
          && (!isPlaceholderReasoningText(block.progress.text) || (block.progress.status === "running" && pending))));
    const visibleBlocks = firstToolGroup >= 0 ? [...preToolUpdates, ...cleanBlocks.slice(firstToolGroup)]
      : cleanBlocks;
    // Older native events can leave finished reasoning marked running. Only the
    // latest reasoning phase can be active once a tool or assistant update follows.
    const activeBlock = [...visibleBlocks].reverse().find(block => block.kind === "group" || block.kind === "progress" && block.progress.category !== "waiting");

    // A turn's final diff belongs to files, not individual tool calls. Attach each
    // file's net count to only its last successful edit call so repeated edits do
    // not multiply the displayed totals. Tools with self-contained line diffs
    // display their own counts and yield ownership to file creation/write calls.
    const lineCountOwners = new Map<string, string>();
    const toolsWithoutSelfCounts = new Set<string>();
    for (const block of visibleBlocks) {
      if (block.kind !== 'group') continue;
      for (const tool of block.tools) {
        if (!isEditTool(tool.name) || tool.status !== 'completed' || tool.failed) continue;
        if (!toolSelfLineCounts(tool)) toolsWithoutSelfCounts.add(tool.id);
      }
    }
    for (const block of visibleBlocks) {
      if (block.kind !== 'group') continue;
      for (const tool of block.tools) {
        if (!isEditTool(tool.name) || tool.status !== 'completed' || tool.failed) continue;
        for (const file of toolFileTargets(tool)) {
          const change = lineChangesForPath(file, fileChanges);
          if (!change) continue;
          const norm = normalizedFilePath(change.path);
          const currentOwner = lineCountOwners.get(norm);
          if (!currentOwner || !toolsWithoutSelfCounts.has(currentOwner) || toolsWithoutSelfCounts.has(tool.id)) {
            lineCountOwners.set(norm, tool.id);
          }
        }
      }
    }
    return { visibleBlocks, activeBlock, lineCountOwners };
  }, [blocks, fileChanges]);

  const sections = useMemo(() => activitySections(visibleBlocks, pending), [visibleBlocks, pending]);

  // Completed turns mount only their most recent window, so a long task cannot
  // grow the DOM without bound. Expanding is explicit and keeps scroll stable.
  const [activityExpanded, setActivityExpanded] = useState(false);
  useEffect(() => { setActivityExpanded(false); }, [items]);
  const { visible: mountedSections, hidden: hiddenSections } = useMemo(
    () => windowActivitySections(sections, { enabled: windowActivity && !pending && prefs.level !== "detailed", expanded: activityExpanded }),
    [sections, windowActivity, pending, prefs.level, activityExpanded],
  );

  // Live model output streams here in the activity timeline while the turn is
  // pending. The report box only ever shows the finished report, never
  // in-progress chatter, so acknowledgments surface as activity, not prose.
  const lastActivityUpdate = [...items].reverse().find((item): item is AgentProgressActivity =>
    typeof item !== "string" && item.kind === "progress" && item.category === "agent_update"
  )?.text;
  const showStream = pending && Boolean(streamText?.trim()) && !streamIsDuplicate(streamText ?? "", lastActivityUpdate);

  if (!visibleBlocks.length && !showStream) return null;

  return <section className="agent-activity-timeline" aria-label="Agent activity">
    <div className="agent-activity-blocks">
      {hiddenSections > 0 && <div className="agent-activity-window-note">
        <button type="button" onClick={() => setActivityExpanded(true)}>
          Show {hiddenSections} earlier activit{hiddenSections === 1 ? 'y' : 'ies'}
        </button>
        <span>{hiddenSections} older rows are kept in saved history but not mounted while this turn is collapsed.</span>
      </div>}
      {mountedSections.map(section => section.kind === "activity_run"
      ? <ActivityWorkGroup key={section.key} run={section} taskPending={pending} prefs={prefs} activeBlock={activeBlock} visibleBlocks={visibleBlocks} fileChanges={fileChanges} lineCountOwners={lineCountOwners} onOpenDesignOptionPreview={onOpenDesignOptionPreview} onOpenLivePreview={onOpenLivePreview} onApplyDesignOption={onApplyDesignOption} onOpenFileRead={onOpenFileRead} onOpenShellCommand={onOpenShellCommand} />
      : renderActivityBlock(section, pending, prefs, activeBlock, visibleBlocks, fileChanges, lineCountOwners, onOpenDesignOptionPreview, onOpenLivePreview, onApplyDesignOption, onOpenFileRead, onOpenShellCommand))}
      {showStream && <AgentStreamingText text={streamText ?? ""} />}</div>
  </section>;
});

function renderActivityBlock(block: Block, taskPending: boolean, prefs: TimelinePreferences, activeBlock: Block | undefined, visibleBlocks: Block[], fileChanges: AgentFileLineChange[], lineCountOwners: Map<string, string>, onOpenDesignOptionPreview?: (choices: DesignOptionsPresentationResult, option: 'A' | 'B') => void, onOpenLivePreview?: (targetDir?: string, previewUrl?: string) => void, onApplyDesignOption?: (label: 'A' | 'B', title?: string) => void, onOpenFileRead?: (target: FileReadTarget) => void, onOpenShellCommand?: (target: ShellCommandTarget) => void) {
  if (block.kind === "group") return <ToolGroup key={block.key} group={block} taskPending={taskPending} prefs={prefs} fileChanges={fileChanges} lineCountOwners={lineCountOwners} onOpenLivePreview={onOpenLivePreview} onOpenFileRead={onOpenFileRead} onOpenShellCommand={onOpenShellCommand} />;
  if (block.kind === "progress") return <ProgressRow key={block.key} progress={block.progress} thinkingMode={prefs.thinking} taskPending={taskPending && (block.progress.category === "waiting" ? !activeBlock || visibleBlocks.indexOf(block) > visibleBlocks.indexOf(activeBlock) : block === activeBlock)} onOpenDesignOptionPreview={onOpenDesignOptionPreview} onApplyDesignOption={onApplyDesignOption} />;
  if (block.kind === "steer") return <div className="agent-steer-block" key={block.key}><div className="agent-steer-text"><ThinkingFormatted text={block.steer.text} /></div></div>;
  if (block.kind === "note") return <div className="agent-activity-note" key={block.key}>{block.text}</div>;
  return null;
}

function isReasoningBlock(block: Block): boolean {
  return block.kind === "progress" && (block.progress.category === "provider_reasoning" || block.progress.category === "reasoning_summary");
}

function shouldAutoExpandWorkRun(run: ActivityRun, taskPending: boolean, prefs: TimelinePreferences, shellOpensInArtifact = false): boolean {
  if (prefs.toolCalls === "individual") return true;
  if (prefs.level === "detailed") return true;
  if (prefs.thinking === "auto_expand" && run.blocks.some(isReasoningBlock)) return true;
  if (!run.live || !taskPending) return false;
  // Avoid redundant double-collapsing when a live run only contains a single block/tool-group.
  if (run.blocks.length <= 1) return true;
  for (const block of run.blocks) {
    if (block.kind === "progress") {
      if (isReasoningBlock(block) && block.progress.status === "running" && prefs.thinking === "auto_expand") return true;
    } else if (block.kind === "group") {
      if (block.family === "edits" && prefs.fileEdits === "auto_expand" && block.tools.some(t => t.status === "running")) return true;
      if (!shellOpensInArtifact && block.family === "commands" && prefs.shellCommands === "auto_expand" && block.tools.some(t => t.status === "running")) return true;
    }
  }
  return false;
}

const ActivityWorkGroup = memo(function ActivityWorkGroup({ run, taskPending, prefs = DEFAULT_TIMELINE_PREFERENCES, activeBlock, visibleBlocks, fileChanges, lineCountOwners, onOpenDesignOptionPreview, onOpenLivePreview, onApplyDesignOption, onOpenFileRead, onOpenShellCommand }: {
  run: ActivityRun; taskPending: boolean; prefs?: TimelinePreferences; activeBlock?: Block; visibleBlocks: Block[]; fileChanges: AgentFileLineChange[];
  lineCountOwners: Map<string, string>; onOpenDesignOptionPreview?: (choices: DesignOptionsPresentationResult, option: 'A' | 'B') => void; onApplyDesignOption?: (label: 'A' | 'B', title?: string) => void;
  onOpenLivePreview?: (targetDir?: string, previewUrl?: string) => void; onOpenFileRead?: (target: FileReadTarget) => void; onOpenShellCommand?: (target: ShellCommandTarget) => void;
}) {
  const autoOpen = shouldAutoExpandWorkRun(run, taskPending, prefs, Boolean(onOpenShellCommand));
  const [view, setView] = useState({ autoOpen, open: autoOpen });
  const open = view.autoOpen === autoOpen ? view.open : autoOpen;
  useEffect(() => { setView({ autoOpen, open: autoOpen }); }, [autoOpen]);
  const summary = useMemo(() => workSummary(run.blocks, taskPending), [run.blocks, taskPending]);
  const editLineCounts = useMemo(() => {
    return run.blocks.reduce((total, block) => {
      if (block.kind !== "group") return total;
      for (const tool of block.tools) {
        if (tool.status !== "completed" || tool.failed || !isEditTool(tool.name)) continue;
        const counts = fileEditPresentation(tool, fileChanges, lineCountOwners)?.lineCounts;
        if (counts) {
          total.added += counts.added;
          total.deleted += counts.deleted;
        }
      }
      return total;
    }, { added: 0, deleted: 0 });
  }, [run.blocks, fileChanges, lineCountOwners]);
  const hasEditLineCounts = Boolean(!summary.hasRunning && editLineCounts && (editLineCounts.added > 0 || editLineCounts.deleted > 0));
  return <section className={`agent-work-group${open ? " is-open" : ""}`} aria-label="Grouped agent activity">
    <button type="button" className="agent-work-group-heading" aria-expanded={open}
      onClick={() => setView({ autoOpen, open: !open })}>
      {summary.hasRunning ? <GroupIcon family={summary.family} running={true} /> : !summary.issues ? <Check size={13} className="agent-work-group-done-icon" aria-hidden="true" /> : <GroupIcon family={summary.family} running={false} />}
      <span title={summary.label}>{summary.label}</span>
      {hasEditLineCounts && !open && (
        <span className="agent-tool-group-lines" aria-label={`+${editLineCounts.added} lines added, −${editLineCounts.deleted} lines deleted`}>
          <strong className="agent-tool-lines-added">+{editLineCounts.added}</strong>
          <strong className="agent-tool-lines-deleted">−{editLineCounts.deleted}</strong>
        </span>
      )}
      {summary.issues && <small className="agent-work-group-issues">{summary.issues}</small>}
      <ChevronDown size={13} className="agent-work-group-chevron" aria-hidden="true" />
    </button>
    <div className="agent-work-group-body" aria-hidden={!open} inert={!open}>
      <div className="agent-work-group-content"><div className="agent-work-group-items">
        {run.blocks.map(block => renderActivityBlock(block, taskPending, prefs, activeBlock, visibleBlocks, fileChanges, lineCountOwners, onOpenDesignOptionPreview, onOpenLivePreview, onApplyDesignOption, onOpenFileRead, onOpenShellCommand))}
      </div></div>
    </div>
  </section>;
});

const TurnElapsedLabel = memo(function TurnElapsedLabel({
  startedAt,
  completedAt,
  status,
  visible,
}: {
  startedAt: number;
  completedAt?: number;
  status?: "pending" | "done" | "error";
  visible: boolean;
}) {
  const [now, setNow] = useState(() => Date.now());
  useVisibleInterval(() => setNow(Date.now()), status === 'pending' && visible ? 1000 : null);
  const elapsed = formatDuration(Math.max(0, (status === "pending" ? now : completedAt ?? startedAt) - startedAt));
  const label = status === "pending" ? `Working for ${elapsed}` : status === "error" ? `Stopped after ${elapsed}` : completedAt ? `Worked for ${elapsed}` : "Completed";
  return <span>{label}</span>;
});

export function AgentTurnStatus({ startedAt, completedAt, status, turnId, hasDetails, children, visible = true, defaultExpanded, preferences, summaryHint, turnVerboseOverride, onToggleTurnVerbose }: {
  startedAt: number; completedAt?: number; status?: "pending" | "done" | "error";
  turnId: string; hasDetails: boolean; children?: ReactNode; visible?: boolean; defaultExpanded?: boolean;
  preferences?: TimelinePreferences; summaryHint?: string; turnVerboseOverride?: boolean; onToggleTurnVerbose?: () => void;
}) {
  const globalPrefs = useTimelinePreferences();
  const prefs = preferences ?? globalPrefs;
  const expandedByDefault = defaultExpanded === undefined
    ? prefs.workingTimeline === "auto_expand" && (status === "pending" || prefs.level === "detailed" || prefs.thinking === "auto_expand")
    : defaultExpanded;
  const [view, setView] = useState({ status, startedAt, expandedByDefault, expanded: expandedByDefault });
  const expanded = view.status === status && view.startedAt === startedAt && view.expandedByDefault === expandedByDefault
    ? view.expanded
    : expandedByDefault;
  const [keepMounted, setKeepMounted] = useState(expanded);

  useEffect(() => {
    if (expanded) {
      setKeepMounted(true);
    } else if (keepMounted) {
      const timer = setTimeout(() => setKeepMounted(false), 260);
      return () => clearTimeout(timer);
    }
  }, [expanded, keepMounted]);

  const detailsId = `agent-turn-work-${turnId}`;
  return <>
    <div className="agent-turn-status">
      {hasDetails ? <button type="button" className="agent-activity-toggle" aria-expanded={expanded} aria-controls={detailsId}
        aria-label={expanded ? "Minimize working details" : "Maximize working details"} onClick={() => setView({ status, startedAt, expandedByDefault, expanded: !expanded })}>
        <TurnElapsedLabel startedAt={startedAt} completedAt={completedAt} status={status} visible={visible} />
        {!expanded && summaryHint && <span className="agent-turn-status-hint"> · {summaryHint}</span>}
        <ChevronDown size={13} aria-hidden="true" />
      </button> : <TurnElapsedLabel startedAt={startedAt} completedAt={completedAt} status={status} visible={visible} />}
      <i />
      {hasDetails && onToggleTurnVerbose && (
        <button
          type="button"
          className={`agent-turn-detail-override${turnVerboseOverride ? " is-active" : ""}`}
          aria-pressed={Boolean(turnVerboseOverride)}
          title={turnVerboseOverride ? "Return this turn to your default timeline detail" : "Show full timeline detail for this turn"}
          onClick={onToggleTurnVerbose}
        >
          <SlidersHorizontal size={11} aria-hidden="true" />
          <span>{turnVerboseOverride ? "Default view" : "Full detail"}</span>
        </button>
      )}
    </div>
    {hasDetails && <div id={detailsId} className={`agent-turn-work-details${expanded ? " is-expanded" : ""}`} aria-hidden={!expanded} inert={!expanded}>
      <div className="agent-turn-work-details-inner">{(expanded || keepMounted) ? children : null}</div>
    </div>}
  </>;
}

