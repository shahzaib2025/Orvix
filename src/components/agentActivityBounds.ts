import type { AgentActivityItem } from "./AgentActivityTimeline";
import { redactApiKeys } from "./agentSecrets";

// Activity rows are retained without limit (an explicit product requirement),
// so bounding must never walk the whole history on every event. These helpers
// compact a row when it enters the live task state; historical rows keep their
// object identity and are never re-scanned. `boundActivity` remains for
// hydration and persistence, where a full pass is appropriate and rare.

export const MAX_SAVED_TOOL_OUTPUT = 8_000;
const MESSAGE_LIMIT = 1_200;
const DESIGN_PROGRESS_TEXT_LIMIT = 66_000;
const INPUT_LIMIT = 8_000;
const DETAIL_LIMIT = 500;

export function compactActivityText(value: unknown, limit: number): string | undefined {
  if (value === undefined || value === null) return undefined;
  let text: string;
  if (typeof value === "string") text = redactApiKeys(value);
  else {
    try { text = redactApiKeys(JSON.stringify(value, null, 2) ?? String(value)); }
    catch { text = redactApiKeys(String(value)); }
  }
  if (text.length <= limit) return text;
  const marker = "\n… earlier details condensed …\n";
  const available = Math.max(0, limit - marker.length);
  const head = Math.ceil(available * 0.65);
  return text.slice(0, head) + marker + text.slice(-(available - head));
}

const EDIT_TOOL_NAMES = new Set([
  "edit", "write", "apply_patch", "apply_edit", "edit_file", "write_file", "delete_file",
  "apply_patch_batch", "semantic_rename", "patch", "create_file", "update_file", "str_replace_editor", "text_editor"
]);

export function isEditTool(name?: string): boolean {
  if (!name) return false;
  return EDIT_TOOL_NAMES.has(name) || /edit|write|patch|create_file|update_file|replace_editor|text_editor/i.test(name);
}

// Compact one row. Returns the SAME reference when nothing needed to change,
// which is what lets memoized rows and turns bail out of re-rendering.
export function compactActivityItem(item: AgentActivityItem, outputLimit = MAX_SAVED_TOOL_OUTPUT): AgentActivityItem {
  if (typeof item === "string") {
    const compacted = compactActivityText(item, MESSAGE_LIMIT);
    return compacted === item ? item : compacted!;
  }
  if (item.kind === "progress") {
    const text = compactActivityText(item.text, item.id === "website-design-options" ? DESIGN_PROGRESS_TEXT_LIMIT : outputLimit);
    return text === item.text ? item : { ...item, text: text! };
  }
  if (item.kind === "steer") return item;
  const output = compactActivityText(item.output, outputLimit);
  const isEdit = isEditTool(item.name);
  const input = isEdit
    ? (typeof item.input === "string" ? item.input : (item.input !== undefined ? JSON.stringify(item.input, null, 2) : ""))
    : compactActivityText(item.input, INPUT_LIMIT);
  const detail = compactActivityText(item.detail, DETAIL_LIMIT) ?? "";
  const truncated = item.truncated || output !== item.output;
  // Treat a missing `truncated` flag as false: writing `truncated: false` onto an
  // otherwise unchanged row would break identity and force needless re-renders.
  if (output === item.output && input === item.input && detail === item.detail && Boolean(item.truncated) === truncated) return item;
  return { ...item, detail, input, output, truncated };
}

// Append one row: O(array copy), no scan of existing rows.
export function appendActivityItem(
  activity: AgentActivityItem[] | undefined,
  item: AgentActivityItem,
  outputLimit = MAX_SAVED_TOOL_OUTPUT,
): AgentActivityItem[] {
  return [...(activity ?? []), compactActivityItem(item, outputLimit)];
}

// Append several rows with a single array copy.
export function appendActivityItems(
  activity: AgentActivityItem[] | undefined,
  items: AgentActivityItem[],
  outputLimit = MAX_SAVED_TOOL_OUTPUT,
): AgentActivityItem[] {
  if (!items.length) return activity ?? [];
  return [...(activity ?? []), ...items.map(item => compactActivityItem(item, outputLimit))];
}

// Replace one row in place (or append when the index is absent): O(array copy).
export function replaceActivityItem(
  activity: AgentActivityItem[] | undefined,
  index: number,
  item: AgentActivityItem,
  outputLimit = MAX_SAVED_TOOL_OUTPUT,
): AgentActivityItem[] {
  const rows = activity ?? [];
  const compacted = compactActivityItem(item, outputLimit);
  if (index < 0 || index >= rows.length) return [...rows, compacted];
  if (rows[index] === compacted) return rows;
  const next = rows.slice();
  next[index] = compacted;
  return next;
}

// Full pass, for hydration and persistence only — never on a per-event path.
export function boundActivity(activity?: AgentActivityItem[], outputLimit = MAX_SAVED_TOOL_OUTPUT): AgentActivityItem[] | undefined {
  if (!activity) return undefined;
  return activity.map(item => compactActivityItem(item, outputLimit));
}
