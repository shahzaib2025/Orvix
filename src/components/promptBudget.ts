/**
 * Prompt size budget.
 *
 * Orvix used to reject anything over a flat 95,000 characters, which capped a
 * 1M-token model at roughly 7% of its window and made large code attachments
 * impossible. The ceiling is now derived from the selected model's own context
 * window, so a big-context model accepts a big prompt and a small one still
 * gets a safe limit.
 *
 * The estimate is deliberately conservative: it assumes 3.5 characters per
 * token (code and prose mixed), reserves headroom for the system prompt, tool
 * schemas and prior turns, and subtracts the model's output allowance.
 */

export type PromptBudgetModel = {
  contextLength?: number | null;
  outputLimit?: number | null;
};

export const PROMPT_BUDGET = {
  /** Conservative characters-per-token for mixed code and prose. */
  charsPerToken: 3.5,
  /** Headroom for system prompt, tool schemas and the existing transcript. */
  reserveTokens: 20_000,
  /** Assumed output allowance when the model does not publish one. */
  defaultOutputTokens: 8_192,
  /** Context assumed when the provider does not publish a window. */
  fallbackContextTokens: 200_000,
  /** Absolute ceiling (~1M tokens). Guards against a bogus context value. */
  hardMaxChars: 4_000_000,
  /** Legacy flat limit, kept as a floor so small models never get stricter. */
  minChars: 95_000,
  /** Ignore advertised windows beyond this; no shipped model is larger. */
  maxContextTokens: 2_000_000,
  /** Largest single text attachment, in bytes. */
  maxAttachmentBytes: 2_000_000,
} as const;

const positive = (value: number | null | undefined): number | null =>
  Number.isFinite(value) && (value as number) > 0 ? (value as number) : null;

/** Character budget for the composed prompt, including attachments. */
export function promptCharBudget(model?: PromptBudgetModel | null): number {
  const context = Math.min(
    positive(model?.contextLength) ?? PROMPT_BUDGET.fallbackContextTokens,
    PROMPT_BUDGET.maxContextTokens,
  );
  const output = Math.min(
    positive(model?.outputLimit) ?? PROMPT_BUDGET.defaultOutputTokens,
    128_000,
  );
  const usableTokens = Math.max(8_000, context - output - PROMPT_BUDGET.reserveTokens);
  const chars = Math.round(usableTokens * PROMPT_BUDGET.charsPerToken);
  return Math.max(PROMPT_BUDGET.minChars, Math.min(PROMPT_BUDGET.hardMaxChars, chars));
}

/** Human-readable size used in notices, e.g. "412k tokens". */
export function formatBudget(chars: number): string {
  const tokens = Math.round(chars / PROMPT_BUDGET.charsPerToken);
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M tokens`;
  if (tokens >= 1000) return `${Math.round(tokens / 1000)}k tokens`;
  return `${tokens} tokens`;
}
