export type AgentOutputProfile =
  | 'concise'
  | 'ultra_concise'
  | 'pair_programmer'
  | 'educator'
  | 'structured'
  | 'custom';

export interface AgentOutputProfileOption {
  value: AgentOutputProfile;
  label: string;
  shortLabel: string;
  summary: string;
  badge: string;
}

export const DEFAULT_AGENT_OUTPUT_PROFILE: AgentOutputProfile = 'concise';
export const AGENT_OUTPUT_PROFILE_STORAGE_KEY = 'orvix.agentOutputProfile.v1';
export const AGENT_OUTPUT_CUSTOM_PROMPT_STORAGE_KEY = 'orvix.agentCustomOutputPrompt.v1';
export const MAX_AGENT_OUTPUT_CUSTOM_PROMPT_LENGTH = 1200;

export const AGENT_OUTPUT_PROFILES: readonly AgentOutputProfileOption[] = [
  {
    value: 'concise',
    label: 'Concise / Code-First',
    shortLabel: 'Concise',
    badge: 'Default',
    summary: 'Direct answers, exact code & diffs first with natural prose and zero boilerplate headers.',
  },
  {
    value: 'ultra_concise',
    label: 'Ultra-concise',
    shortLabel: 'Ultra',
    badge: 'Minimal',
    summary: 'Shortest possible reply: lead immediately with code, commands, or 1–2 sentences.',
  },
  {
    value: 'pair_programmer',
    label: 'Senior Dev Pair Programmer',
    shortLabel: 'Pair Dev',
    badge: 'Pragmatic',
    summary: 'Collaborative engineer voice highlighting key edge cases, invariants, and trade-offs.',
  },
  {
    value: 'educator',
    label: 'Step-by-step Educator',
    shortLabel: 'Educator',
    badge: 'Guided',
    summary: 'Walks cleanly through how and why each step works without corporate templates.',
  },
  {
    value: 'structured',
    label: 'Structured Report',
    shortLabel: 'Report',
    badge: 'Formal',
    summary: 'Traditional report layout with outcomes early, summary bullets, and Validation checks.',
  },
  {
    value: 'custom',
    label: 'Custom Style',
    shortLabel: 'Custom',
    badge: 'Custom',
    summary: 'Applies your own custom tone, formatting, and verbosity rules on every reply.',
  },
];

const VALID_PROFILES = new Set<string>(AGENT_OUTPUT_PROFILES.map((item) => item.value));

export function savedOutputProfile(value?: string | null): AgentOutputProfile {
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase().replace(/[\s-]+/g, '_');
    if (VALID_PROFILES.has(normalized)) return normalized as AgentOutputProfile;
  }
  return DEFAULT_AGENT_OUTPUT_PROFILE;
}

export function sanitizeCustomOutputPrompt(value?: string | null): string {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim()
    .slice(0, MAX_AGENT_OUTPUT_CUSTOM_PROMPT_LENGTH);
}

export function outputProfileOption(value?: string | null): AgentOutputProfileOption {
  const normalized = savedOutputProfile(value);
  return AGENT_OUTPUT_PROFILES.find((item) => item.value === normalized) ?? AGENT_OUTPUT_PROFILES[0];
}

export function outputProfileLabel(value?: string | null): string {
  return outputProfileOption(value).label;
}

export function outputProfileShortLabel(value?: string | null): string {
  return outputProfileOption(value).shortLabel;
}

export function loadSavedOutputProfile(): { profile: AgentOutputProfile; customPrompt: string } {
  try {
    return {
      profile: savedOutputProfile(localStorage.getItem(AGENT_OUTPUT_PROFILE_STORAGE_KEY)),
      customPrompt: sanitizeCustomOutputPrompt(localStorage.getItem(AGENT_OUTPUT_CUSTOM_PROMPT_STORAGE_KEY)),
    };
  } catch {
    return { profile: DEFAULT_AGENT_OUTPUT_PROFILE, customPrompt: '' };
  }
}

export function saveOutputProfileSettings(profile: AgentOutputProfile, customPrompt?: string): void {
  const normalized = savedOutputProfile(profile);
  try {
    localStorage.setItem(AGENT_OUTPUT_PROFILE_STORAGE_KEY, normalized);
    if (customPrompt !== undefined) {
      localStorage.setItem(AGENT_OUTPUT_CUSTOM_PROMPT_STORAGE_KEY, sanitizeCustomOutputPrompt(customPrompt));
    }
    window.dispatchEvent(
      new CustomEvent('orvix:settings-updated', {
        detail: {
          key: 'outputProfile',
          profile: normalized,
          ...(customPrompt !== undefined ? { customPrompt: sanitizeCustomOutputPrompt(customPrompt) } : {}),
        },
      }),
    );
  } catch {
    // Ignore storage quota or sandbox restrictions.
  }
}
