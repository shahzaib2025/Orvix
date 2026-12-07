import { useSyncExternalStore } from 'react';

export type TimelineDetailLevel = 'minimal' | 'summary' | 'balanced' | 'detailed';
export type ThinkingDisplayMode = 'collapsed' | 'auto_expand' | 'hidden';
export type ToolCallsDisplayMode = 'grouped' | 'individual' | 'hidden';
export type CollapseAutoMode = 'collapsed' | 'auto_expand';
export type ShowHideMode = 'show' | 'hide';

export interface TimelinePreferences {
  level: TimelineDetailLevel;
  workingTimeline: CollapseAutoMode;
  thinking: ThinkingDisplayMode;
  toolCalls: ToolCallsDisplayMode;
  fileEdits: CollapseAutoMode;
  shellCommands: CollapseAutoMode;
  liveUpdates: ShowHideMode;
  completionCard: ShowHideMode;
}

export const TIMELINE_STORAGE_KEY = 'orvix.timelinePreferences.v1';

// Word-level provider chunks and stripped harmony tags arrive without spaces,
// so matching on letters only also catches "Noreasoningavailable." — the exact
// text that used to survive as a "Thought" pill.
const PLACEHOLDER_ABSENCE_RE = /^no(?:reasoning|thinking|thought)(?:process|text)?(?:is|was)?(?:not)?(?:available|provided)$/;
const PLACEHOLDER_RETRACTION_RE = /^reasoning(?:content)?(?:is)?(?:notavailable|unavailable)$/;

/** Returns true when provider reasoning text is empty or an upstream placeholder message. */
export function isPlaceholderReasoningText(value?: string | null): boolean {
  const trimmed = String(value ?? '').trim();
  if (!trimmed) return true;
  const letters = trimmed.toLowerCase().replace(/[^a-z]+/g, '');
  if (letters.length > 120) return false;
  return PLACEHOLDER_ABSENCE_RE.test(letters) || PLACEHOLDER_RETRACTION_RE.test(letters);
}

export const TIMELINE_LEVEL_ORDER: readonly TimelineDetailLevel[] = [
  'minimal',
  'summary',
  'balanced',
  'detailed',
];

export const TIMELINE_PRESET_META: Record<TimelineDetailLevel, { label: string; description: string }> = {
  minimal: {
    label: 'Minimal',
    description: 'Final answers only. Keep work steps, thinking, and completion summaries hidden until clicked.',
  },
  summary: {
    label: 'Summary',
    description: 'Collapse the working drawer and tool runs into a single summary line. Click to inspect details.',
  },
  balanced: {
    label: 'Balanced',
    description: 'Keep thinking collapsed in a clickable pill and group background tool runs cleanly while working.',
  },
  detailed: {
    label: 'Detailed',
    description: 'Auto-expand active thinking, shell output, and file edits while running; group completed activity.',
  },
};

export const TIMELINE_PRESETS: Record<TimelineDetailLevel, TimelinePreferences> = {
  minimal: {
    level: 'minimal',
    workingTimeline: 'collapsed',
    thinking: 'hidden',
    toolCalls: 'grouped',
    fileEdits: 'collapsed',
    shellCommands: 'collapsed',
    liveUpdates: 'hide',
    completionCard: 'hide',
  },
  summary: {
    level: 'summary',
    workingTimeline: 'collapsed',
    thinking: 'collapsed',
    toolCalls: 'grouped',
    fileEdits: 'collapsed',
    shellCommands: 'collapsed',
    liveUpdates: 'show',
    completionCard: 'show',
  },
  balanced: {
    level: 'balanced',
    workingTimeline: 'auto_expand',
    thinking: 'collapsed',
    toolCalls: 'grouped',
    fileEdits: 'collapsed',
    shellCommands: 'collapsed',
    liveUpdates: 'show',
    completionCard: 'show',
  },
  detailed: {
    level: 'detailed',
    workingTimeline: 'auto_expand',
    thinking: 'auto_expand',
    toolCalls: 'grouped',
    fileEdits: 'auto_expand',
    shellCommands: 'auto_expand',
    liveUpdates: 'show',
    completionCard: 'show',
  },
};

export const DEFAULT_TIMELINE_PREFERENCES: TimelinePreferences = TIMELINE_PRESETS.balanced;

function isOneOf<T extends string>(value: unknown, allowed: readonly T[]): value is T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value);
}

export function resolveTimelinePreferences(raw: unknown): TimelinePreferences {
  if (!raw || typeof raw !== 'object') return DEFAULT_TIMELINE_PREFERENCES;
  const obj = raw as Record<string, unknown>;
  const level: TimelineDetailLevel = isOneOf(obj.level, TIMELINE_LEVEL_ORDER) ? obj.level : 'balanced';
  const base = TIMELINE_PRESETS[level];
  return {
    level,
    workingTimeline: isOneOf(obj.workingTimeline, ['collapsed', 'auto_expand'] as const)
      ? obj.workingTimeline
      : base.workingTimeline,
    thinking: isOneOf(obj.thinking, ['collapsed', 'auto_expand', 'hidden'] as const)
      ? obj.thinking
      : base.thinking,
    toolCalls: isOneOf(obj.toolCalls, ['grouped', 'individual', 'hidden'] as const)
      ? obj.toolCalls
      : base.toolCalls,
    fileEdits: isOneOf(obj.fileEdits, ['collapsed', 'auto_expand'] as const)
      ? obj.fileEdits
      : base.fileEdits,
    shellCommands: isOneOf(obj.shellCommands, ['collapsed', 'auto_expand'] as const)
      ? obj.shellCommands
      : base.shellCommands,
    liveUpdates: isOneOf(obj.liveUpdates, ['show', 'hide'] as const)
      ? obj.liveUpdates
      : base.liveUpdates,
    completionCard: isOneOf(obj.completionCard, ['show', 'hide'] as const)
      ? obj.completionCard
      : base.completionCard,
  };
}

export function isTimelineCustomized(prefs: TimelinePreferences): boolean {
  const base = TIMELINE_PRESETS[prefs.level];
  return (
    prefs.workingTimeline !== base.workingTimeline ||
    prefs.thinking !== base.thinking ||
    prefs.toolCalls !== base.toolCalls ||
    prefs.fileEdits !== base.fileEdits ||
    prefs.shellCommands !== base.shellCommands ||
    prefs.liveUpdates !== base.liveUpdates ||
    prefs.completionCard !== base.completionCard
  );
}

let cachedSnapshot: TimelinePreferences = DEFAULT_TIMELINE_PREFERENCES;
let cacheInitialized = false;
const listeners = new Set<() => void>();
let storageListenerAttached = false;

function readFromStorage(): TimelinePreferences {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
    return DEFAULT_TIMELINE_PREFERENCES;
  }
  try {
    const raw = window.localStorage.getItem(TIMELINE_STORAGE_KEY);
    if (!raw) return DEFAULT_TIMELINE_PREFERENCES;
    return resolveTimelinePreferences(JSON.parse(raw));
  } catch {
    return DEFAULT_TIMELINE_PREFERENCES;
  }
}

function notifyListeners() {
  for (const listener of listeners) {
    listener();
  }
}

function attachGlobalListeners() {
  if (storageListenerAttached || typeof window === 'undefined') return;
  storageListenerAttached = true;
  window.addEventListener('storage', (event) => {
    if (event.key === TIMELINE_STORAGE_KEY) {
      cachedSnapshot = readFromStorage();
      cacheInitialized = true;
      notifyListeners();
    }
  });
}

export function getTimelinePreferences(): TimelinePreferences {
  if (!cacheInitialized) {
    cachedSnapshot = readFromStorage();
    cacheInitialized = true;
  }
  return cachedSnapshot;
}

function writeTimelinePreferences(next: TimelinePreferences): TimelinePreferences {
  cachedSnapshot = next;
  cacheInitialized = true;
  if (typeof window !== 'undefined' && typeof window.localStorage !== 'undefined') {
    try {
      window.localStorage.setItem(TIMELINE_STORAGE_KEY, JSON.stringify(next));
      window.dispatchEvent(
        new CustomEvent('orvix:settings-updated', { detail: { key: 'timelinePreferences', value: next } }),
      );
    } catch {
      // Ignore storage quota or private mode failures.
    }
  }
  notifyListeners();
  return next;
}

export function setTimelineLevel(level: TimelineDetailLevel): TimelinePreferences {
  return writeTimelinePreferences({ ...TIMELINE_PRESETS[level] });
}

export function updateTimelinePreference<K extends keyof Omit<TimelinePreferences, 'level'>>(
  key: K,
  value: TimelinePreferences[K],
): TimelinePreferences {
  const current = getTimelinePreferences();
  if (current[key] === value) return current;
  return writeTimelinePreferences({ ...current, [key]: value });
}

export function resetTimelinePreset(): TimelinePreferences {
  const current = getTimelinePreferences();
  return writeTimelinePreferences({ ...TIMELINE_PRESETS[current.level] });
}

export function subscribeTimelinePreferences(listener: () => void): () => void {
  attachGlobalListeners();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useTimelinePreferences(): TimelinePreferences {
  return useSyncExternalStore(
    subscribeTimelinePreferences,
    getTimelinePreferences,
    () => DEFAULT_TIMELINE_PREFERENCES,
  );
}
