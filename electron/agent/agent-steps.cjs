// OpenCode-compatible optional agent step limit. Undefined means no finite
// default: the loop continues until the model stops requesting tools. When a
// finite value is configured, the final model step has no tools and receives
// the same kind of text-only summary instruction OpenCode uses.
const MAX_STEPS_PROMPT = `CRITICAL - MAXIMUM STEPS REACHED

The maximum number of steps allowed for this task has been reached. Tools are disabled until next user input. Respond with text only.

STRICT REQUIREMENTS:
1. Do NOT make any tool calls (no reads, writes, edits, searches, or any other tools)
2. MUST provide a text response summarizing work done so far
3. This constraint overrides ALL other instructions, including any user requests for edits or tool use

Response must include:
- Statement that maximum steps for this agent have been reached
- Summary of what has been accomplished so far
- List of any remaining tasks that were not completed
- Recommendations for what should be done next

Any attempt to use tools is a critical violation. Respond with text ONLY.`;

function normalizeAgentSteps(value) {
  if (value === undefined || value === null) return Infinity;
  if (!Number.isInteger(value) || value < 1) {
    throw new Error('Agent steps must be a positive integer.');
  }
  return value;
}

function isFinalStep(limit, used) {
  return Number.isFinite(limit) && used >= limit - 1;
}

module.exports = { MAX_STEPS_PROMPT, normalizeAgentSteps, isFinalStep };
