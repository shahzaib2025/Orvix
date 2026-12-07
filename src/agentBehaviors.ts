import type { AgentOutputProfile } from './agentOutputProfiles';
import { MAX_AGENT_OUTPUT_CUSTOM_PROMPT_LENGTH, sanitizeCustomOutputPrompt } from './agentOutputProfiles';

export type AgentTonePreset =
  | 'direct_pro'
  | 'collaborative_peer'
  | 'strict_architect'
  | 'mentor';

export type AgentAutonomyPreset =
  | 'autonomous'
  | 'balanced'
  | 'cautious';

export type AgentPlanningPreset =
  | 'fast'
  | 'deliberate'
  | 'deep_plan';

export interface AgentCodeConventions {
  strictTypeScript: boolean;
  modernUiAesthetic: boolean;
  conciseComments: boolean;
  verifyBeforeDone: boolean;
}

export interface AgentUiElements {
  showOutputStyleControl: boolean;
  showDesignProfileControl: boolean;
  showAccessModeControl: boolean;
  showTemperatureControl: boolean;
  showAttachmentsButton: boolean;
  showKeepAliveControl: boolean;
  showProviderSwitch: boolean;
}

export interface AgentBehaviorConfig {
  tone: AgentTonePreset;
  autonomy: AgentAutonomyPreset;
  planning: AgentPlanningPreset;
  conventions: AgentCodeConventions;
  uiElements: AgentUiElements;
  customDirectives: string;
}

export interface BehaviorOption<T extends string> {
  value: T;
  label: string;
  badge: string;
  summary: string;
  promptHint: string;
}

export const AGENT_BEHAVIORS_STORAGE_KEY = 'orvix.agentBehaviors.v1';

export const DEFAULT_AGENT_BEHAVIOR_CONFIG: AgentBehaviorConfig = {
  tone: 'direct_pro',
  autonomy: 'autonomous',
  planning: 'deliberate',
  conventions: {
    strictTypeScript: true,
    modernUiAesthetic: true,
    conciseComments: true,
    verifyBeforeDone: true,
  },
  uiElements: {
    showOutputStyleControl: true,
    showDesignProfileControl: true,
    showAccessModeControl: true,
    showTemperatureControl: true,
    showAttachmentsButton: true,
    showKeepAliveControl: true,
    showProviderSwitch: true,
  },
  customDirectives: '',
};

export const AGENT_TONE_OPTIONS: readonly BehaviorOption<AgentTonePreset>[] = [
  {
    value: 'direct_pro',
    label: 'Direct Technical Pro',
    badge: 'Default',
    summary: 'Zero corporate fluff. Straight to code, diffs, and concrete answers.',
    promptHint: '',
  },
  {
    value: 'collaborative_peer',
    label: 'Collaborative Pair',
    badge: 'Pragmatic',
    summary: 'Acts like a senior teammate: flags trade-offs and subtle edge cases briefly.',
    promptHint: 'Adopt a collaborative senior peer voice and briefly highlight key trade-offs.',
  },
  {
    value: 'strict_architect',
    label: 'Strict Architect',
    badge: 'Rigorous',
    summary: 'Prioritizes invariants, security boundaries, and clean abstractions first.',
    promptHint: 'Prioritize architectural invariants, type safety, and security boundaries before editing.',
  },
  {
    value: 'mentor',
    label: 'Teaching Guide',
    badge: 'Guided',
    summary: 'Explains the mental model and reasoning behind each implementation choice.',
    promptHint: 'Explain the reasoning and mental model behind key design choices concisely.',
  },
];

export const AGENT_AUTONOMY_OPTIONS: readonly BehaviorOption<AgentAutonomyPreset>[] = [
  {
    value: 'autonomous',
    label: 'Autonomous Pro',
    badge: 'Default',
    summary: 'Reads files, applies edits, and runs build/test verification without pausing.',
    promptHint: '',
  },
  {
    value: 'balanced',
    label: 'Balanced Guard',
    badge: 'Careful',
    summary: 'Auto-executes reads and checks; pauses to confirm major or destructive rewrites.',
    promptHint: 'Summarize major structural refactors or destructive file changes before applying them.',
  },
  {
    value: 'cautious',
    label: 'Interactive Review',
    badge: 'Step-by-step',
    summary: 'Proposes each file diff or plan clearly before writing changes to disk.',
    promptHint: 'Propose intended edits concisely and wait for confirmation before broad multi-file writes.',
  },
];

export const AGENT_PLANNING_OPTIONS: readonly BehaviorOption<AgentPlanningPreset>[] = [
  {
    value: 'fast',
    label: 'Fast & Immediate',
    badge: 'Low Latency',
    summary: 'Minimal planning overhead — jumps straight to targeted fixes for quick tasks.',
    promptHint: 'Keep planning overhead minimal and move immediately to targeted implementation.',
  },
  {
    value: 'deliberate',
    label: 'Deliberate & Verified',
    badge: 'Default',
    summary: 'Inspects related files and edge cases, then verifies with tests or build.',
    promptHint: '',
  },
  {
    value: 'deep_plan',
    label: 'Deep Architecture First',
    badge: 'Thorough',
    summary: 'Maps cross-file dependencies and data flow carefully before writing code.',
    promptHint: 'Map cross-file dependencies, state flow, and edge cases thoroughly before making edits.',
  },
];

export const AGENT_CONVENTION_OPTIONS: readonly {
  key: keyof AgentCodeConventions;
  label: string;
  description: string;
  promptHint: string;
}[] = [
  {
    key: 'strictTypeScript',
    label: 'Strict TypeScript',
    description: 'Prefer explicit interfaces, type narrowing, and avoid `any`.',
    promptHint: 'Use strict TypeScript types and avoid `any`.',
  },
  {
    key: 'modernUiAesthetic',
    label: 'Modern Glass & Soft UI',
    description: 'Generous radii, subtle glass borders, smooth transitions, zero harsh boxes.',
    promptHint: 'Style UI with soft radii, subtle low-opacity borders, glass depth, and smooth transitions.',
  },
  {
    key: 'conciseComments',
    label: 'Clean Self-Documenting Code',
    description: 'Avoid redundant comments; document only non-obvious "why" and public APIs.',
    promptHint: 'Keep code clean and comment only non-obvious "why" rationale.',
  },
  {
    key: 'verifyBeforeDone',
    label: 'Auto-Verify Build & Tests',
    description: 'Run relevant tests or typechecks after edits before declaring done.',
    promptHint: 'Run relevant build or test checks after editing to verify changes.',
  },
];

export const AGENT_UI_ELEMENT_OPTIONS: readonly {
  key: keyof AgentUiElements;
  label: string;
  description: string;
}[] = [
  {
    key: 'showOutputStyleControl',
    label: 'Response Style pill (Concise / Code-First)',
    description: 'Show the quick response style & output profile switcher in the composer.',
  },
  {
    key: 'showDesignProfileControl',
    label: 'Website Design Profile pill',
    description: 'Show the Design MAX / App / Medium / Default selector in the composer.',
  },
  {
    key: 'showAccessModeControl',
    label: 'Access Mode pill (Plan / Full / Controlled)',
    description: 'Show the permission and execution mode selector in the composer.',
  },
  {
    key: 'showTemperatureControl',
    label: 'Model Temperature pill',
    description: 'Show the temperature sampling control in the composer.',
  },
  {
    key: 'showAttachmentsButton',
    label: 'Attachments (+) button',
    description: 'Show the file attachment picker button in the composer.',
  },
  {
    key: 'showKeepAliveControl',
    label: 'OpenCode Keep-Alive pin',
    description: 'Show the pin toggle beside OpenCode in the top provider bar.',
  },
  {
    key: 'showProviderSwitch',
    label: 'Top Provider Switcher bar',
    description: 'Show the OpenCode / Kilo / API switcher in the top toolbar.',
  },
];

export const BEHAVIOR_DIRECTIVE_PRESETS: readonly { label: string; value: string }[] = [
  {
    label: 'TypeScript diffs only',
    value: 'Respond with concise TypeScript code diffs first; omit generic summaries.',
  },
  {
    label: 'Root-cause first',
    value: 'When debugging, state the exact root cause in one sentence before showing the fix.',
  },
  {
    label: 'Mobile-first CSS',
    value: 'Design all UI layouts mobile-first with clean responsive breakpoints at 768px and 480px.',
  },
  {
    label: 'Zero extra dependencies',
    value: 'Prefer native platform APIs and existing helpers; do not add new npm packages unless asked.',
  },
];

function isValidValue<T extends string>(options: readonly BehaviorOption<T>[], value: unknown): value is T {
  return typeof value === 'string' && options.some((opt) => opt.value === value);
}

export function normalizeAgentBehaviorConfig(raw: unknown): AgentBehaviorConfig {
  const input = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const rawConventions =
    input.conventions && typeof input.conventions === 'object'
      ? (input.conventions as Record<string, unknown>)
      : {};
  const rawUiElements =
    input.uiElements && typeof input.uiElements === 'object'
      ? (input.uiElements as Record<string, unknown>)
      : {};

  return {
    tone: isValidValue(AGENT_TONE_OPTIONS, input.tone)
      ? input.tone
      : DEFAULT_AGENT_BEHAVIOR_CONFIG.tone,
    autonomy: isValidValue(AGENT_AUTONOMY_OPTIONS, input.autonomy)
      ? input.autonomy
      : DEFAULT_AGENT_BEHAVIOR_CONFIG.autonomy,
    planning: isValidValue(AGENT_PLANNING_OPTIONS, input.planning)
      ? input.planning
      : DEFAULT_AGENT_BEHAVIOR_CONFIG.planning,
    conventions: {
      strictTypeScript:
        typeof rawConventions.strictTypeScript === 'boolean'
          ? rawConventions.strictTypeScript
          : DEFAULT_AGENT_BEHAVIOR_CONFIG.conventions.strictTypeScript,
      modernUiAesthetic:
        typeof rawConventions.modernUiAesthetic === 'boolean'
          ? rawConventions.modernUiAesthetic
          : DEFAULT_AGENT_BEHAVIOR_CONFIG.conventions.modernUiAesthetic,
      conciseComments:
        typeof rawConventions.conciseComments === 'boolean'
          ? rawConventions.conciseComments
          : DEFAULT_AGENT_BEHAVIOR_CONFIG.conventions.conciseComments,
      verifyBeforeDone:
        typeof rawConventions.verifyBeforeDone === 'boolean'
          ? rawConventions.verifyBeforeDone
          : DEFAULT_AGENT_BEHAVIOR_CONFIG.conventions.verifyBeforeDone,
    },
    uiElements: {
      showOutputStyleControl:
        typeof rawUiElements.showOutputStyleControl === 'boolean'
          ? rawUiElements.showOutputStyleControl
          : DEFAULT_AGENT_BEHAVIOR_CONFIG.uiElements.showOutputStyleControl,
      showDesignProfileControl:
        typeof rawUiElements.showDesignProfileControl === 'boolean'
          ? rawUiElements.showDesignProfileControl
          : DEFAULT_AGENT_BEHAVIOR_CONFIG.uiElements.showDesignProfileControl,
      showAccessModeControl:
        typeof rawUiElements.showAccessModeControl === 'boolean'
          ? rawUiElements.showAccessModeControl
          : DEFAULT_AGENT_BEHAVIOR_CONFIG.uiElements.showAccessModeControl,
      showTemperatureControl:
        typeof rawUiElements.showTemperatureControl === 'boolean'
          ? rawUiElements.showTemperatureControl
          : DEFAULT_AGENT_BEHAVIOR_CONFIG.uiElements.showTemperatureControl,
      showAttachmentsButton:
        typeof rawUiElements.showAttachmentsButton === 'boolean'
          ? rawUiElements.showAttachmentsButton
          : DEFAULT_AGENT_BEHAVIOR_CONFIG.uiElements.showAttachmentsButton,
      showKeepAliveControl:
        typeof rawUiElements.showKeepAliveControl === 'boolean'
          ? rawUiElements.showKeepAliveControl
          : DEFAULT_AGENT_BEHAVIOR_CONFIG.uiElements.showKeepAliveControl,
      showProviderSwitch:
        typeof rawUiElements.showProviderSwitch === 'boolean'
          ? rawUiElements.showProviderSwitch
          : DEFAULT_AGENT_BEHAVIOR_CONFIG.uiElements.showProviderSwitch,
    },
    customDirectives: sanitizeCustomOutputPrompt(
      typeof input.customDirectives === 'string' ? input.customDirectives : '',
    ),
  };
}

export function loadAgentBehaviorConfig(): AgentBehaviorConfig {
  try {
    const raw = localStorage.getItem(AGENT_BEHAVIORS_STORAGE_KEY);
    if (!raw) return DEFAULT_AGENT_BEHAVIOR_CONFIG;
    return normalizeAgentBehaviorConfig(JSON.parse(raw));
  } catch {
    return DEFAULT_AGENT_BEHAVIOR_CONFIG;
  }
}

export function saveAgentBehaviorConfig(config: AgentBehaviorConfig): AgentBehaviorConfig {
  const normalized = normalizeAgentBehaviorConfig(config);
  try {
    localStorage.setItem(AGENT_BEHAVIORS_STORAGE_KEY, JSON.stringify(normalized));
    window.dispatchEvent(
      new CustomEvent('orvix:settings-updated', {
        detail: { key: 'agentBehaviors', config: normalized },
      }),
    );
  } catch {
    // Ignore storage quota or sandbox errors
  }
  return normalized;
}

export function resetAgentBehaviorConfig(): AgentBehaviorConfig {
  return saveAgentBehaviorConfig(DEFAULT_AGENT_BEHAVIOR_CONFIG);
}

/**
 * Compiles active behavior selections and custom style instructions into a single
 * concise prompt string bounded safely for model injection.
 */
export function compileAgentBehaviorPrompt(
  config: AgentBehaviorConfig,
  customOutputPrompt = '',
): string {
  const parts: string[] = [];

  const toneHint = AGENT_TONE_OPTIONS.find((o) => o.value === config.tone)?.promptHint;
  if (toneHint) parts.push(toneHint);

  const autonomyHint = AGENT_AUTONOMY_OPTIONS.find((o) => o.value === config.autonomy)?.promptHint;
  if (autonomyHint) parts.push(autonomyHint);

  const planningHint = AGENT_PLANNING_OPTIONS.find((o) => o.value === config.planning)?.promptHint;
  if (planningHint) parts.push(planningHint);

  const activeConventions = AGENT_CONVENTION_OPTIONS.filter(
    (item) => config.conventions[item.key],
  ).map((item) => item.promptHint);
  if (activeConventions.length > 0 && activeConventions.length < AGENT_CONVENTION_OPTIONS.length) {
    parts.push(...activeConventions);
  } else if (activeConventions.length === 0) {
    parts.push('Skip default style/typecheck conventions unless explicitly asked.');
  }

  const sanitizedStyle = sanitizeCustomOutputPrompt(customOutputPrompt);
  if (sanitizedStyle) parts.push(sanitizedStyle);

  const sanitizedDirectives = sanitizeCustomOutputPrompt(config.customDirectives);
  if (sanitizedDirectives && sanitizedDirectives !== sanitizedStyle) {
    parts.push(sanitizedDirectives);
  }

  return parts.join(' ').slice(0, MAX_AGENT_OUTPUT_CUSTOM_PROMPT_LENGTH).trim();
}

export function isAgentBehaviorCustomized(config: AgentBehaviorConfig): boolean {
  return (
    config.tone !== DEFAULT_AGENT_BEHAVIOR_CONFIG.tone ||
    config.autonomy !== DEFAULT_AGENT_BEHAVIOR_CONFIG.autonomy ||
    config.planning !== DEFAULT_AGENT_BEHAVIOR_CONFIG.planning ||
    config.conventions.strictTypeScript !== DEFAULT_AGENT_BEHAVIOR_CONFIG.conventions.strictTypeScript ||
    config.conventions.modernUiAesthetic !== DEFAULT_AGENT_BEHAVIOR_CONFIG.conventions.modernUiAesthetic ||
    config.conventions.conciseComments !== DEFAULT_AGENT_BEHAVIOR_CONFIG.conventions.conciseComments ||
    config.conventions.verifyBeforeDone !== DEFAULT_AGENT_BEHAVIOR_CONFIG.conventions.verifyBeforeDone ||
    Object.values(config.uiElements).some((visible) => !visible) ||
    config.customDirectives.trim().length > 0
  );
}

export function buildLiveBehaviorPreview(
  outputProfile: AgentOutputProfile,
  config: AgentBehaviorConfig,
): { heading: string; body: string; code: string; footer: string } {
  const codeSample = config.conventions.strictTypeScript
    ? `const [theme, setTheme] = useState<'dark' | 'light'>('dark');\nreturn (\n  <button\n    type="button"\n    className="rounded-full border border-white/10 px-3 py-1.5 backdrop-blur-md"\n    onClick={() => setTheme(t => (t === 'dark' ? 'light' : 'dark'))}\n  >\n    {theme === 'dark' ? 'Light' : 'Dark'}\n  </button>\n);`
    : `const [theme, setTheme] = useState('dark');\nreturn <button onClick={() => setTheme(t => t === 'dark' ? 'light' : 'dark')}>{theme}</button>;`;

  if (outputProfile === 'ultra_concise') {
    return {
      heading: '',
      body: 'Added the theme toggle in `Navbar.tsx`:',
      code: codeSample,
      footer: config.conventions.verifyBeforeDone ? '`npm run build` passed.' : '',
    };
  }

  if (outputProfile === 'structured') {
    return {
      heading: 'Outcome',
      body: 'Implemented a responsive theme switcher inside `Navbar.tsx` with persistent state.',
      code: codeSample,
      footer: 'Validation: `tsc -b && vite build` passed (exit 0).',
    };
  }

  if (outputProfile === 'educator' || config.tone === 'mentor') {
    return {
      heading: 'How the toggle works',
      body: 'We store the active theme in local React state and toggle between `dark` and `light` on click so the UI re-renders cleanly without page reload.',
      code: codeSample,
      footer: config.planning === 'deep_plan'
        ? 'Dependency check: synced with root `data-theme` attribute and verified build.'
        : 'Verified with `npm run build`.',
    };
  }

  if (outputProfile === 'pair_programmer' || config.tone === 'collaborative_peer') {
    return {
      heading: '',
      body: 'Wired up the theme toggle in `Navbar.tsx`. Kept state local for now—if we need cross-tab sync later we can lift it to `localStorage`.',
      code: codeSample,
      footer: config.autonomy === 'cautious'
        ? 'Ready to apply this to `Navbar.tsx` — confirm if you want `localStorage` persistence too.'
        : 'Build verified cleanly (`npm run build`).',
    };
  }

  return {
    heading: '',
    body: config.tone === 'strict_architect'
      ? 'Added typed theme toggle in `Navbar.tsx` with isolated state transitions:'
      : 'Added the theme toggle in `Navbar.tsx`:',
    code: codeSample,
    footer: config.conventions.verifyBeforeDone
      ? 'Verified with `npm run build` (0 errors).'
      : 'Updated `Navbar.tsx`.',
  };
}
