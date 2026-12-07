// ============================================================================
// Agent Prompt Templates & Slash Command Helpers
// Provides structured prompt templates with fillable gap placeholders
// and in-composer snippet navigation for Orvix Agent.
// ============================================================================

export interface SlashCommandItem {
  command: string;
  label: string;
  description: string;
}

export const WEBSITE_PROMPT_TEMPLATE = `Create a complete, modern, high-converting website for [Brand Name] in the [Industry / Niche] space.

Key Specifications:
• Aesthetic & Vibe: [Theme & Aesthetic Vibe, e.g. Dark Minimalist Glassmorphic, Warm Editorial, Neo-Brutalist]
• Target Audience: [Target Audience, e.g. Developers, Luxury Consumers, Local Clients]
• Color Palette: [Accent Color, e.g. Electric Violet #8B5CF6 & Rich Zinc #09090b]
• Core Sections: [Key Sections, e.g. Hero with interactive preview, Bento feature grid, Live pricing calculator, FAQ]
• Primary Call to Action: [Primary CTA, e.g. Get Started Free, Book a Demo]

Design & Architecture Standards:
- High-end modern aesthetic (soft radii rounded-2xl to 3xl, subtle low-opacity borders border-white/[0.08], inner light ring-1 ring-white/10, rich dark zinc atmosphere).
- Real, engaging copywriting tailored to the audience (no generic lorem ipsum or filler sentences).
- Fully responsive layout with mobile-first navigation and tactile hover micro-interactions.`;

export const CLEANUP_PROMPT_TEMPLATE = `Perform a comprehensive workspace cleanup and project hygiene audit:

1. Identify & Remove Leftover AI Clutter:
   - Search for temporary scratch files, test scripts, reproduction snippets (e.g. test_*.js, scratch.*, temp.*, dummy.*).
   - Find and delete obsolete or superseded files, backup copies (.bak, .old, .tmp, .orig), and abandoned refactor files.
2. Code Purity & Dead Code Cleanup:
   - Check source files for commented-out dead code blocks, ad-hoc debug console.log statements, and unused imports.
3. Verification & Report:
   - Safely remove clutter with delete_file.
   - Run project tests or build to ensure zero breakage.
   - Summarize all cleaned items and confirmed project health.`;

export const REVIEW_PROMPT_TEMPLATE = `Review the current workspace and recent changes thoroughly:

1. Inspect changed files, diffs, edge cases, and error handling.
2. Flag concrete bugs, regressions, security issues, or UI/layout defects with exact file paths and line references.
3. Verify build/tests cleanly without making unrequested edits unless clearly needed for verification.`;

export const TEST_PROMPT_TEMPLATE = `Run the relevant project build, typecheck, and test suite now:

1. Execute focused unit/integration checks for recent modifications first, then build verification.
2. If anything fails, diagnose the exact root cause, fix it cleanly, and re-run to verify everything passes.
3. Report exact command names and observed pass/fail counts.`;

export const FIX_PROMPT_TEMPLATE = `Diagnose and fix the issue carefully:

1. Inspect relevant files, stack traces, or failing checks before editing.
2. Implement the minimal, clean root-cause fix without duplicating logic.
3. Run verification checks and report exact results.`;

export const SLASH_COMMANDS: SlashCommandItem[] = [
  {
    command: "/swarm",
    label: "/swarm",
    description: "Orchestrate coordinated parallel workers with a shared message board & isolated worktrees",
  },
  {
    command: "/compact",
    label: "/compact",
    description: "Summarize the conversation and keep the recent tail for this task",
  },
  {
    command: "/cleanup",
    label: "/cleanup",
    description: "Audit & remove temporary scratch files, dead code, and workspace mess",
  },
  {
    command: "/promptalize",
    label: "/promptalize",
    description: "Rewrite raw thoughts into an optimized prompt using current AI",
  },
  {
    command: "/create-new",
    label: "/create-new",
    description: "Scaffold modern website with design rules & fillable gaps",
  },
  {
    command: "/3d-website",
    label: "/3d-website",
    description: "Scroll responsive 3D website",
  },
  {
    command: "/review",
    label: "/review",
    description: "Review recent code changes, edge cases, and regressions",
  },
  {
    command: "/test",
    label: "/test",
    description: "Run build, typecheck, and tests and report observed results",
  },
  {
    command: "/fix",
    label: "/fix",
    description: "Diagnose an error or failing check and apply a verified fix",
  },
  {
    command: "/rollback",
    label: "/rollback",
    description: "Open Checkpoints drawer to inspect or restore an earlier snapshot",
  },
  {
    command: "/rewind",
    label: "/rewind",
    description: "Rewind turns or restore workspace files to before an earlier prompt (Esc Esc)",
  },
];

export interface TemplateGap {
  gap: string;
  start: number;
  end: number;
}

const KNOWN_TEMPLATE_GAPS: readonly string[] = Array.from(
  new Set(WEBSITE_PROMPT_TEMPLATE.match(/\[[A-Za-z][A-Za-z0-9\s/—,.\#]+\]/g) ?? []),
);

/**
 * Finds all unfilled template placeholder gaps from `WEBSITE_PROMPT_TEMPLATE` in the text
 * (e.g. `[Brand Name]`, `[Industry / Niche]`).
 * Ignores arbitrary bracketed text such as code arrays, HTML snippets, session mentions (`@[...]`),
 * and markdown links (`[text](url)`).
 */
export function findTemplateGaps(text: string): TemplateGap[] {
  if (!text || typeof text !== "string") return [];
  const results: TemplateGap[] = [];
  for (const gap of KNOWN_TEMPLATE_GAPS) {
    let searchFrom = 0;
    while (searchFrom < text.length) {
      const idx = text.indexOf(gap, searchFrom);
      if (idx === -1) break;
      const isSessionMention = idx > 0 && text[idx - 1] === "@";
      const isLink = text[idx + gap.length] === "(";
      if (!isSessionMention && !isLink) {
        results.push({
          gap,
          start: idx,
          end: idx + gap.length,
        });
      }
      searchFrom = idx + gap.length;
    }
  }
  results.sort((a, b) => a.start - b.start);
  return results;
}

/**
 * Filters available slash commands matching the user query (e.g. "/c", "/create-new").
 */
export function matchSlashCommands(query: string, dismissed = false): SlashCommandItem[] {
  if (dismissed) return [];
  const trimmed = query.trimStart().toLowerCase();
  if (!trimmed.startsWith("/") || /\s/.test(trimmed)) return [];
  return SLASH_COMMANDS.filter(cmd => cmd.command.startsWith(trimmed));
}
