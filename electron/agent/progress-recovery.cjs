const crypto = require('node:crypto');

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
}
const digest = value => crypto.createHash('sha256').update(value).digest('hex');

// Kept as a task-classification helper for callers and diagnostics. The
// source-write step cap itself has been removed; this no longer limits a run.
function taskRequiresMutation(request, accessMode = 'Controlled') {
  if (accessMode === 'Plan') return false;
  const text = String(request ?? '');
  if (/\b(?:research\s+only|read[- ]only|no\s+code|do\s+not\s+(?:edit|write|modify|change)|don['’]?t\s+(?:edit|write|modify|change)|plan\s+only|options\s+only|do\s+not\s+build|without\s+building)\b/i.test(text)) return false;
  return /\b(?:build|create|make|add|implement|wire|integrate|fix|repair|update|change|modify|edit|write|refactor|remove|delete|rename|install|configure|migrate|replace|upgrade|set\s*up)\b/i.test(text);
}

function createProgressRecovery(previous = {}, options = {}) {
  const state = {
    observations: [],
    sinceProgress: 0,
    recoveries: 0,
    cooldown: 0,
    fingerprint: '',
    requiresMutation: false,
    lastRecoverySignature: '',
    stopped: null,
    ...previous,
    ...options,
  };

  function observe(name, args, output, evidenceId, fingerprint, meaningful = false, failure = false) {
    if (state.stopped) return { ...state.stopped, stop: true };
    const signature = digest(JSON.stringify([name, canonical(args)]));
    const result = digest(String(output));
    const failed = failure || /^Error:|^Exit [1-9]/.test(String(output));
    const planFailure = failed && /Acceptance coverage needs revision:/.test(String(output));
    const repeatedPlanFailure = planFailure && state.observations.slice(-3).some(item => item.planFailure);
    const reviewFailure = failed && /Independent check review:|Incompatible verification phase|is required\.|Reproduction requires/.test(String(output));
    const repeatedReviewFailure = reviewFailure && state.observations.slice(-3).some(item => item.reviewFailure);
    const progressed = meaningful || Boolean(state.fingerprint && state.fingerprint !== fingerprint);

    // A real source change starts a new progress window. Old repeated reads and
    // old failures must not poison the next edit attempt.
    if (progressed) {
      state.sinceProgress = 0;
      state.observations = [];
      state.cooldown = 0;
      state.lastRecoverySignature = '';
    } else {
      state.sinceProgress++;
    }
    state.fingerprint = fingerprint;

    const repeats = state.observations.filter(item => item.signature === signature && item.result === result).length;
    state.observations.push({ name, signature, result, evidenceId, failed, planFailure, reviewFailure });
    state.observations = state.observations.slice(-48);

    const observations = state.observations;
    const cycle = state.sinceProgress >= 12
      && observations.slice(-6).length === 6
      && observations.slice(-6).every(item => observations.filter(other => other.signature === item.signature && other.result === item.result).length > 1);

    // Four identical calls is a loop, not exploration. Stop before the model can
    // burn another provider round; the engine records a text summary instead.
    // There is deliberately no source-write step cap. Installers, downloads,
    // research, and other legitimate work can run for an arbitrary number of
    // tool calls before the first mutation. Only repeated identical actions
    // are treated as a loop.
    const identicalStop = repeats >= 3;
    const stopReason = identicalStop
      ? `The same ${name} action returned unchanged evidence four times; no source progress was made.`
      : null;

    if (stopReason) {
      state.stopped = { reason: stopReason, evidenceIds: observations.slice(-6).map(item => item.evidenceId) };
      return {
        reason: stopReason,
        recovery: state.recoveries + 1,
        stop: true,
        evidenceIds: state.stopped.evidenceIds,
        instruction: `Stalled: ${stopReason} Stop repeating the same operation. Return a concise summary of the work already completed, the last observed evidence, and the concrete blocker. Do not claim completion.`,
      };
    }

    if (state.cooldown > 0 && repeats < 2) {
      state.cooldown--;
      return null;
    }
    if (!(repeats >= 2 || failed && repeats >= 1 || cycle || repeatedReviewFailure || repeatedPlanFailure)) return null;
    state.recoveries++;
    state.cooldown = repeats >= 2 ? 0 : 3;
    state.lastRecoverySignature = signature;
    const reason = failed
      ? 'The same failing action returned unchanged evidence.'
      : 'Repeated exploration returned unchanged evidence without advancing the task.';
    const isReadTool = ['read', 'read_file', 'read_file_range', 'read_file_ranges'].includes(name);
    const isEvidenceTool = name === 'read_evidence';
    const isFetchTool = ['fetch_webpage', 'web_search'].includes(name);
    const readAlert = isReadTool
      ? ` CRITICAL: Do NOT call ${name} with the same path/range again—one more identical read will abort the task. Apply your edit or write now from the code already in context (or read_evidence), or read a different line range.`
      : isEvidenceTool
        ? ' CRITICAL: Do NOT call read_evidence with the same evidence_id again—one more identical call will abort the task. Inspect the target file directly with read or search_content instead.'
        : isFetchTool
          ? ` CRITICAL: Do NOT call ${name} with the same URL or query again—one more identical call will abort the task. Stop retrying this unavailable URL/query, check for malformed or relative URLs missing a domain, and proceed with the user's task or report the limitation.`
          : repeats >= 2
            ? ` CRITICAL: Do NOT call ${name} with the same arguments again—one more identical call will abort the task. Change your approach or proceed with editing/answering.`
            : '';
    const evidenceHint = (isEvidenceTool || (isFetchTool && failed)) ? '' : 'Reuse saved evidence with read_evidence instead of repeating broad reads.';
    return {
      reason,
      recovery: state.recoveries,
      stop: false,
      evidenceIds: observations.slice(-6).map(item => item.evidenceId),
      instruction: `Progress recovery ${state.recoveries}: ${reason} Reconsider the current hypothesis. Choose the smallest unverified requirement using the supplied task map. ${planFailure ? 'The acceptance plan blocked this action before it ran. Do not retry the same edit or submit an empty execution-map update. Inspect the actual uncovered criteria and revise the relevant requirement or report the concrete blocker. ' : ''}${reviewFailure ? 'Do not revise the same compound command again. Link only compatible phases and select acceptance_ids for code behavior actually asserted. Final reply and preservation/scope are observed separately at finalization. Rejected proposals did not run. ' : ''}${evidenceHint}${readAlert} Narrow the next check, change the hypothesis, or explain a concrete blocker. Continue working; there is no step, tool-call, or time budget while you are making progress. Repeated identical calls or a source-free edit task will be stopped. Recent evidence IDs: ${observations.slice(-6).map(item => item.evidenceId).join(', ')}.`,
    };
  }

  return {
    observe,
    snapshot: () => structuredClone(state),
  };
}

module.exports = { createProgressRecovery, taskRequiresMutation };
