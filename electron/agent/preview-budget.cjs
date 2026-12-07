// Bounded preview captures per rendered source state.
//
// A source edit starts a fresh allowance, because the previous screenshots are
// stale evidence. Recapturing an unchanged source is refused so a builder
// cannot loop on the same page. A task-wide state ceiling plus a task-wide
// total capture ceiling stop a runaway edit -> capture cycle: each micro-edit
// mints a fresh state, so per-state limits alone cannot stop ping-pong.
function createPreviewBudget({ perState = 3, maxStates = 16, maxTotal = 12 } = {}) {
  const callsByState = new Map();
  let last = '';
  let total = 0;

  const stateCount = () => [...callsByState.keys()].filter(Boolean).length;

  function begin(fingerprint) {
    const state = String(fingerprint ?? '');
    last = state;
    const used = callsByState.get(state) ?? 0;
    if (total >= maxTotal) {
      return { allowed: false, reason: 'total', perState, maxStates, maxTotal, calls: used, states: stateCount(), total, fingerprint: state };
    }
    if (state && !callsByState.has(state) && stateCount() >= maxStates) {
      return { allowed: false, reason: 'states', perState, maxStates, maxTotal, calls: used, states: stateCount(), total, fingerprint: state };
    }
    if (used >= perState) {
      return { allowed: false, reason: state ? 'state' : 'calls', perState, maxStates, maxTotal, calls: used, states: stateCount(), total, fingerprint: state };
    }
    return { allowed: true, perState, maxStates, maxTotal, calls: used, states: stateCount(), total, fingerprint: state };
  }

  function record(fingerprint, captured = true) {
    if (!captured) return;
    const state = String(fingerprint ?? '');
    last = state;
    callsByState.set(state, (callsByState.get(state) ?? 0) + 1);
    total++;
  }

  function snapshot() {
    return { fingerprint: last, calls: callsByState.get(last) ?? 0, total, states: stateCount(), perState, maxStates, maxTotal };
  }

  return { begin, record, snapshot };
}

function previewBudgetNotice(budget) {
  const notice = budget.reason === 'total'
    ? `Preview budget reached: ${budget.total}/${budget.maxTotal} browser captures already used in this task run. Conclude the run from the existing views or use command verification (no more edits-then-recapture cycles).`
    : budget.reason === 'states'
    ? `Preview budget reached: ${budget.maxStates} distinct source states already captured in this task run. Conclude the run or use command verification.`
    : budget.reason === 'state'
      ? `Preview budget reached for this source state: ${budget.perState} captures already exist. Reuse those views, or edit the website source to refresh the evidence.`
      : `Preview budget reached: ${budget.perState} browser captures permitted per task run. Conclude the run or use command verification.`;
  return JSON.stringify({
    views: [],
    notice,
    reviewStatus: 'not_run',
    budget: {
      exhausted: true,
      reason: budget.reason,
      perState: budget.perState,
      maxStates: budget.maxStates,
      maxTotal: budget.maxTotal,
      used: budget.calls,
      total: budget.total,
      states: budget.states,
      sourceFingerprint: budget.fingerprint
    }
  });
}

module.exports = { createPreviewBudget, previewBudgetNotice };
