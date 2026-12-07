const { spawn } = require('node:child_process');

const DEFAULT_FOREGROUND_TIMEOUT_MS = 120000;
const DEFAULT_MAX_TAIL = 24000;
const DEFAULT_RETENTION = 50;
const STOP_GRACE_MS = 3000;

function safeText(value, redact) {
  try {
    const text = String(value ?? '');
    return redact ? String(redact(text)) : text;
  } catch {
    return String(value ?? '');
  }
}

/**
 * Owns the lifecycle of long-running shell commands. The tool layer spawns the
 * child; this registry keeps it observable after the tool call returns and
 * notifies the engine exactly once when it reaches a terminal state.
 */
function createBackgroundCommands(options = {}) {
  const {
    onStart = () => {},
    onPromote = () => {},
    onComplete = () => {},
    redact = value => value,
    now = Date.now,
    maxTail = DEFAULT_MAX_TAIL,
    retention = DEFAULT_RETENTION,
    foregroundTimeoutMs = DEFAULT_FOREGROUND_TIMEOUT_MS,
    platform = process.platform,
  } = options;

  const records = new Map();
  let sequence = 0;

  function makeId() {
    sequence += 1;
    return `bg_${now().toString(36)}_${sequence.toString(36)}`;
  }

  function flushOutput(record) {
    if (!record) return;
    if (record.outputTimer) {
      clearTimeout(record.outputTimer);
      record.outputTimer = null;
    }
    record.lastOutputEmitAt = now();
    const text = safeText(record.output, redact);
    try { record.onOutput?.(text, record.outputBytes > 8000); } catch { /* UI progress must not interrupt a command. */ }
  }

  function updateOutput(record) {
    if (!record?.onOutput || record.finished) return;
    const elapsed = now() - (record.lastOutputEmitAt ?? 0);
    if (elapsed >= 90) {
      flushOutput(record);
      return;
    }
    if (!record.outputTimer) {
      record.outputTimer = setTimeout(() => {
        if (!record.finished) flushOutput(record);
      }, 90 - elapsed);
      record.outputTimer.unref?.();
    }
  }

  function finish(record, code, signal, error = null) {
    if (!record || record.finished) return record;
    record.finished = true;
    clearTimeout(record.outputTimer);
    record.outputTimer = null;
    clearTimeout(record.foregroundTimer);
    clearTimeout(record.backgroundTimer);
    clearTimeout(record.forceTimer);
    record.foregroundTimer = null;
    record.backgroundTimer = null;
    record.forceTimer = null;
    record.signal = signal ?? null;
    record.error = error ? safeText(error.message ?? error, redact) : null;

    if (record.stopReason === 'cancelled') record.status = 'stopped';
    else if (record.stopReason === 'timeout') record.status = 'timed_out';
    else if (record.stopReason === 'interrupted') record.status = 'interrupted';
    else if (error) record.status = 'failed';
    else if (code === 0 && !signal) record.status = 'completed';
    else record.status = 'failed';

    record.exitCode = Number.isInteger(code) ? code : null;
    record.cancelled = record.status === 'stopped';
    record.timedOut = record.status === 'timed_out';
    record.interrupted = record.status === 'interrupted';
    record.failed = record.status !== 'completed';
    record.completedAt = now();
    record.durationMs = Math.max(0, record.completedAt - record.startedAt);
    record.tail = safeText(record.output, redact).slice(-maxTail);

    try {
      if (record.capture && !record.captureClosed) {
        record.captureClosed = true;
        record.captureRecord = record.capture.finish({
          status: record.status === 'completed' ? 'passed' : 'failed',
          exitCode: record.cancelled ? 130 : (record.exitCode ?? 1),
          timedOut: record.timedOut,
          cancelled: record.cancelled,
          background: true,
        });
        record.evidenceId = record.captureRecord?.id ?? null;
      }
    } catch (captureError) {
      record.captureError = safeText(captureError.message ?? captureError, redact);
    }

    try {
      record.resultText = record.formatResult
        ? String(record.formatResult(record))
        : defaultResult(record);
    } catch (formatError) {
      record.resultText = defaultResult(record);
      record.formatError = safeText(formatError.message ?? formatError, redact);
    }

    try { record.signalSource?.removeEventListener?.('abort', record.abortListener); } catch {}
    try { record.resolveDone?.(record); } catch {}
    try { onComplete(record); } catch { /* Completion handlers must not break process cleanup. */ }

    prune();
    return record;
  }

  function defaultResult(record) {
    if (statusCompleted(record)) return `Exit 0\n${record.tail}`;
    if (record.cancelled) return 'Exit 130\n[Command was cancelled by user from Background Commands].';
    if (record.timedOut) return `Exit 1\n[Command timed out after ${Math.round((record.timeoutMs ?? 0) / 1000)} seconds].\n${record.tail}`;
    return `Exit ${record.exitCode ?? 1}\n${record.tail || record.error || 'Command failed.'}`;
  }

  function statusCompleted(record) {
    return record.status === 'completed';
  }

  function stopProcess(record) {
    const child = record.child;
    if (!child || child.exitCode !== null || record.finished) return false;
    if (platform === 'win32') {
      try {
        const killer = spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
        killer.once('error', () => { try { child.kill(); } catch {} });
        killer.once('close', code => { if (code !== 0) { try { child.kill(); } catch {} } });
      } catch {
        try { child.kill(); } catch {}
      }
    } else {
      try { child.kill('SIGTERM'); } catch {}
      record.forceTimer = setTimeout(() => {
        try { child.kill('SIGKILL'); } catch {}
      }, STOP_GRACE_MS);
      record.forceTimer.unref?.();
    }
    return true;
  }

  function stop(record, reason = 'cancelled') {
    if (!record || record.finished || !record.child) return false;
    if (record.stopReason) return false;
    record.stopReason = reason;
    record.stopping = true;
    clearTimeout(record.foregroundTimer);
    clearTimeout(record.backgroundTimer);
    record.foregroundTimer = null;
    record.backgroundTimer = null;
    try { record.onStop?.(record, reason); } catch {}
    return stopProcess(record);
  }

  function promote(record, timedOut = true) {
    if (!record || record.finished || record.background) return false;
    record.background = true;
    record.promoted = true;
    record.promotedAt = now();
    record.timedOut = timedOut;
    clearTimeout(record.foregroundTimer);
    record.foregroundTimer = null;
    try { record.resolvePromoted?.(record); } catch {}
    try { onPromote(record); } catch {}
    return true;
  }

  function start(input = {}) {
    const child = input.child;
    if (!child || typeof child.on !== 'function') throw new Error('A spawned child process is required for a background command.');
    if (!input.taskId || !input.requestId) throw new Error('A task and request are required for a background command.');
    const id = input.id || makeId();
    if (records.has(id)) throw new Error('A command with this identifier is already registered.');
    if (input.packageOperation === true) {
      const activePackage = [...records.values()].find(record =>
        !record.finished && record.packageOperation && record.taskId === String(input.taskId)
      );
      if (activePackage) throw new Error(`Another package operation is already running for this task: ${activePackage.command}`);
    }
    const duplicate = [...records.values()].find(record =>
      !record.finished && record.taskId === String(input.taskId) && record.requestId === String(input.requestId)
      && record.command === String(input.command ?? '')
    );
    if (duplicate) throw new Error(`This command is already running in background command ${duplicate.id}. Do NOT re-run it or poll Get-Process; wait for it to complete automatically.`);

    let resolveDone;
    const done = new Promise(resolve => { resolveDone = resolve; });
    let resolvePromoted;
    const promoted = new Promise(resolve => { resolvePromoted = resolve; });

    const record = {
      id,
      taskId: String(input.taskId),
      requestId: String(input.requestId),
      callId: input.callId ? String(input.callId) : null,
      name: input.name || 'shell',
      command: String(input.command ?? ''),
      directory: input.directory ?? '',
      args: input.args ?? null,
      detail: input.detail ?? '',
      pid: child.pid ?? null,
      child,
      capture: input.capture ?? null,
      captureClosed: false,
      captureRecord: null,
      captureError: null,
      evidenceId: null,
      onOutput: input.onOutput,
      formatResult: input.formatResult,
      onStop: input.onStop,
      trackChanges: input.trackChanges === true,
      packageOperation: input.packageOperation === true,
      signalSource: input.signal ?? null,
      status: 'running',
      background: input.background === true,
      promoted: false,
      promotedAt: null,
      timedOut: false,
      cancelled: false,
      failed: false,
      stopReason: null,
      stopping: false,
      finished: false,
      startedAt: now(),
      completedAt: null,
      durationMs: null,
      output: '',
      outputBytes: 0,
      lastOutputEmitAt: 0,
      outputTimer: null,
      tail: '',
      exitCode: null,
      signal: null,
      error: null,
      resultText: null,
      timeoutMs: 0,
      foregroundTimer: null,
      backgroundTimer: null,
      forceTimer: null,
      done,
      resolveDone,
      promotedPromise: promoted,
      resolvePromoted,
    };

    record.abortListener = () => stop(record, 'cancelled');
    try { input.signal?.addEventListener('abort', record.abortListener, { once: true }); } catch {}
    if (input.signal?.aborted) stop(record, 'cancelled');

    child.stdout?.setEncoding?.('utf8');
    child.stderr?.setEncoding?.('utf8');
    const take = chunk => {
      if (record.finished) return;
      const text = String(chunk);
      record.output = (record.output + text).slice(-maxTail);
      record.outputBytes += Buffer.byteLength(text);
      try { record.capture?.append?.(text); } catch (error) {
        record.captureError = safeText(error.message ?? error, redact);
        stop(record, 'cancelled');
      }
      updateOutput(record);
    };
    child.stdout?.on?.('data', take);
    child.stderr?.on?.('data', take);
    child.once?.('error', error => finish(record, null, null, error));
    child.once?.('close', (code, signal) => finish(record, code, signal));

    const timeout = Number(input.timeout);
    if (record.background) {
      if (Number.isFinite(timeout) && timeout > 0) {
        record.timeoutMs = timeout;
        record.backgroundTimer = setTimeout(() => stop(record, 'timeout'), timeout);
        record.backgroundTimer.unref?.();
      }
    } else {
      const foreground = Number.isFinite(Number(input.foregroundTimeoutMs)) && Number(input.foregroundTimeoutMs) > 0
        ? Number(input.foregroundTimeoutMs)
        : foregroundTimeoutMs;
      record.timeoutMs = foreground;
      record.foregroundTimer = setTimeout(() => promote(record, true), foreground);
      record.foregroundTimer.unref?.();
    }

    records.set(id, record);
    try { onStart(record); } catch {}
    return record;
  }

  function prune() {
    const finished = [...records.values()].filter(record => record.finished);
    while (finished.length > retention) {
      const oldest = finished.shift();
      records.delete(oldest.id);
    }
  }

  function get(id) { return records.get(String(id)) ?? null; }

  function list(taskId, requestId, { includeCompleted = false } = {}) {
    return [...records.values()].filter(record =>
      (!taskId || record.taskId === String(taskId))
      && (!requestId || record.requestId === String(requestId))
      && (includeCompleted || !record.finished)
    );
  }

  function active(taskId, requestId) {
    return list(taskId, requestId).filter(record => !record.finished && record.background === true);
  }

  function hasActive(taskId, requestId) { return active(taskId, requestId).length > 0; }

  function cancel(id, reason = 'cancelled') { return stop(get(id), reason); }

  function cancelTask(taskId, reason = 'cancelled') {
    let stopped = false;
    for (const record of records.values()) {
      if (record.taskId !== String(taskId) || record.finished) continue;
      if (stop(record, reason)) stopped = true;
    }
    return stopped;
  }

  function stopAll(reason = 'interrupted') {
    let stopped = false;
    for (const record of records.values()) {
      if (!record.finished && stop(record, reason)) stopped = true;
    }
    return stopped;
  }

  return {
    start,
    get,
    list,
    active,
    hasActive,
    cancel,
    cancelTask,
    stopAll,
    promote,
    defaultForegroundTimeoutMs: foregroundTimeoutMs,
  };
}

module.exports = { createBackgroundCommands, DEFAULT_FOREGROUND_TIMEOUT_MS };
