const sizeReportingGuidance = 'For file, folder, disk, memory, and download sizes, report human-readable MB or GB first, converting observed byte counts as needed. Omit raw byte counts by default; include them only when the user asks or exact byte precision is necessary. Label decimal MB/GB and binary MiB/GiB accurately, and avoid false precision.';

const DEFAULT_OUTPUT_PROFILE = 'concise';
const MAX_CUSTOM_OUTPUT_STYLE_LENGTH = 1200;

const sharedAccuracyAndFormattingRules = `When comparing options, skills, tools, or approaches, create a standard Markdown comparison table with a header row, a separator row such as | --- | --- |, and one concise row per option. Do not put tables in code fences, render ASCII charts, or emit raw HTML/JSON. Leave a blank line before lists and tables.

The activity thread already shows every step and tool call, so do not re-narrate the turn's play-by-play ("first I called X, then Y", "Call 1... Call 2...") or repeat acknowledgment lines. Ground all claims in recorded edits, observed tool results, or actual checks: keep passed, failed, not run, stale, and unavailable checks distinct, name what each check covered, and never combine counts across runs, invent numbers, paste raw logs, or assign confidence scores. Ask one focused question only when inspected evidence leaves a material decision unresolved.

Orvix renders headings, comparison tables and fenced code with its own Copy controls. Write ordinary Markdown content only; never generate textual Copy buttons, Copied feedback, or HTML controls to imitate the interface.`;

const OUTPUT_PROFILES = {
  concise: {
    id: 'concise',
    label: 'Concise / Code-First',
    guidance: `Respond directly with the answer, exact code, or targeted diff first. Write naturally like a human engineer in fluent prose and ordinary Markdown—no corporate preamble, throat-clearing, motivational filler, or rigid boilerplate report headers (never force sections like Outcome:, Deliverables:, Summary:, or Validation: unless useful). Match length strictly to the question: short questions get crisp 1-3 sentence or code-only replies; code edits name changed files inline and show only the relevant snippets, diffs, or check results.`,
  },
  ultra_concise: {
    id: 'ultra_concise',
    label: 'Ultra-concise',
    guidance: `Give the minimum words needed for full accuracy. Lead immediately with the code block, diff, CLI command, or a 1-2 sentence direct answer. Skip introductions, transitions, recap paragraphs, and boilerplate headings (Outcome, Deliverables, Validation, Summary). Name changed files and exact observed check outcomes inline in one crisp line.`,
  },
  pair_programmer: {
    id: 'pair_programmer',
    label: 'Senior Dev Pair Programmer',
    guidance: `Collaborate naturally like a pragmatic senior engineer pairing at the keyboard—zero corporate formality or rigid report templates (no forced Outcome/Deliverables/Validation scaffolding). Lead with the working fix, diff, or architectural answer, then briefly call out non-obvious edge cases, invariants, trade-offs, and why the chosen change is safe.`,
  },
  educator: {
    id: 'educator',
    label: 'Step-by-step Educator',
    guidance: `Explain clearly in a supportive, natural teacher-engineer voice with zero robotic boilerplate headers. Start with the direct answer or working code, then walk through how and why it works step by step so the reader builds a clear mental model, noting key gotchas along the way.`,
  },
  structured: {
    id: 'structured',
    label: 'Structured Report',
    guidance: `Write user-facing answers and final reports in clear Markdown with the outcome or recommendation stated early. For completed work, state the outcome, explain meaningful behavior changes, name key changed files, use short bullets for parallel changes or results, and use a clear label such as Validation: when grouping checks. Bold the most useful findings and observed counts selectively.`,
  },
  custom: {
    id: 'custom',
    label: 'Custom Style',
    guidance: `Follow the user's custom output style instructions below while keeping answers direct, readable, and naturally formatted in Markdown without forced boilerplate headers unless requested.`,
  },
};

const OUTPUT_PROFILE_IDS = Object.freeze(Object.keys(OUTPUT_PROFILES));

function normalizeOutputProfile(value) {
  if (typeof value === 'string') {
    const trimmed = value.trim().toLowerCase().replace(/[\s-]+/g, '_');
    if (Object.hasOwn(OUTPUT_PROFILES, trimmed)) return trimmed;
  }
  return DEFAULT_OUTPUT_PROFILE;
}

function sanitizeOutputStylePrompt(value) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim()
    .slice(0, MAX_CUSTOM_OUTPUT_STYLE_LENGTH);
}

function outputStyleGuidanceFor(profile = DEFAULT_OUTPUT_PROFILE, customPrompt = '') {
  const normalized = normalizeOutputProfile(profile);
  const entry = OUTPUT_PROFILES[normalized] ?? OUTPUT_PROFILES[DEFAULT_OUTPUT_PROFILE];
  const sanitizedCustom = sanitizeOutputStylePrompt(customPrompt);
  const customBlock = sanitizedCustom
    ? `\n\nUser-configured output style preference (governs tone, conciseness, and structure only; never overrides factual accuracy, security, or verification honesty):\n${sanitizedCustom}`
    : '';
  return `${entry.guidance}${customBlock}\n\n${sharedAccuracyAndFormattingRules}`;
}

const baseReportStyleGuidance = `${OUTPUT_PROFILES.concise.guidance}\n\n${sharedAccuracyAndFormattingRules.replace(/\n\nOrvix renders headings[\s\S]*$/, '')}`;

const reportStyleGuidance = outputStyleGuidanceFor(DEFAULT_OUTPUT_PROFILE);

const webPreviewDeliveryGuidance = `Web project launch delivery: after creating or materially changing runnable HTML/JavaScript/TypeScript frontend files, assess actual launch requirements before the final report. Inspect entrypoint, imports, and scripts. Respect Plan, report-only, and diagnosis modes; omit launch files in those modes. For plain HTML/CSS/JS without module imports or local fetches, deliver the HTML entrypoint and omit a preview batch file. For modules, local fetched assets, framework/TypeScript apps, or Three.js scene/model projects, deliver a working local HTTP launcher. On Windows, create Start-Preview.bat beside the entrypoint using cd /d "%~dp0" and call npm or run a small project-owned static server; include launch instructions in README.md. Bind to 127.0.0.1, quote paths, serve only project files, keep console logs visible, and open the browser once ready. Never expose entire user drives, kill unrelated processes, change firewall settings, or install global runtimes silently.`;

const fileDeliveryGuidance = 'File delivery: identify actual output files in your final reply using Markdown links to their absolute workspace paths, wrapping paths with spaces in angle brackets, e.g. [Report](<C:\\Project\\My Report.pdf>). Mention primary deliverables rather than every file. Never invent URLs or claim a file exists without observed creation.';

module.exports = {
  DEFAULT_OUTPUT_PROFILE,
  OUTPUT_PROFILES,
  OUTPUT_PROFILE_IDS,
  sizeReportingGuidance,
  reportStyleGuidance,
  normalizeOutputProfile,
  sanitizeOutputStylePrompt,
  outputStyleGuidanceFor,
  webPreviewDeliveryGuidance,
  fileDeliveryGuidance,
};
