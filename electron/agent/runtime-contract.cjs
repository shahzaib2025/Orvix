// Phase 0/1 runtime contract. This freezes the shared vocabulary used by the
// native loop, run journal, progress recovery, UI, and future verification
// work. It intentionally does not rename or expose any tool.
const TASK_STATUS = Object.freeze({
  RUNNING: 'running',
  COMPLETED: 'completed',
  FAILED: 'failed',
  CANCELLED: 'cancelled',
  INTERRUPTED: 'interrupted',
});

const TASK_PHASE = Object.freeze({
  STARTING: 'starting',
  PLANNING: 'planning',
  THINKING: 'thinking',
  TOOL: 'tool',
  VERIFYING: 'verifying',
  REPAIRING: 'repairing',
  RECOVERING: 'recovering',
  STALLED: 'stalled',
  WAITING_PROVIDER: 'waiting for provider',
  WAITING_TOOL: 'waiting for tool',
  WAITING_BACKGROUND: 'waiting for background command',
  BLOCKED: 'blocked',
  COMPLETED: 'completed',
  FAILED: 'failed',
  CANCELLED: 'cancelled',
  INTERRUPTED: 'interrupted',
});

const ERROR_KINDS = Object.freeze({
  PROVIDER: 'provider',
  INVOCATION: 'invocation',
  ENVIRONMENT: 'environment',
  SOURCE: 'source',
  PERMISSION: 'permission',
  VERIFICATION: 'verification',
  DELIVERY: 'delivery',
});

const PROGRESS_SIGNALS = Object.freeze([
  'file_changed',
  'finding_resolved',
  'check_passed',
  'evidence_added',
  'plan_step_completed',
  'provider_recovered',
]);

const TERMINAL_TASK_STATUSES = new Set([
  TASK_STATUS.COMPLETED,
  TASK_STATUS.FAILED,
  TASK_STATUS.CANCELLED,
  TASK_STATUS.INTERRUPTED,
]);

// A finite value is an explicit environment override, not a default runtime
// budget. The native loop otherwise runs while real progress is being made.
const DEFAULT_MAX_AUTONOMOUS_STEPS = Infinity;

function isTerminalStatus(status) {
  return TERMINAL_TASK_STATUSES.has(status);
}

module.exports = {
  TASK_STATUS,
  TASK_PHASE,
  ERROR_KINDS,
  PROGRESS_SIGNALS,
  TERMINAL_TASK_STATUSES,
  DEFAULT_MAX_AUTONOMOUS_STEPS,
  isTerminalStatus,
};
