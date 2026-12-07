const fs = require('node:fs');
const path = require('node:path');
const { redactApiKeys } = require('./api-key-check.cjs');

const MAX_ACTIVITY = 400;
const MAX_STREAM = 60_000;
const MAX_TOOL_OUTPUT = 8_000;
const MAX_PROGRESS_TEXT = 16_000;

function text(value, limit = 1_200) {
  return redactApiKeys(String(value ?? '')).slice(0, limit);
}

function compactInput(value) {
  if (value === undefined || value === null) return undefined;
  try {
    return text(typeof value === 'string' ? value : JSON.stringify(value, null, 2), 8_000);
  } catch {
    return text(value, 8_000);
  }
}

function createSubagentTraceStore(app) {
  const base = path.join(app.getPath('userData'), 'agent-subagent-traces');
  fs.mkdirSync(base, { recursive: true });
  const pending = new Map();
  const timers = new Map();

  function file(id) {
    if (typeof id !== 'string' || !/^sub-[a-f0-9-]{36}$/.test(id)) throw new Error('Invalid subagent trace ID.');
    return path.join(base, `${id}.json`);
  }

  function empty() {
    return { version: 1, activity: [], streamText: '', updatedAt: Date.now() };
  }

  function read(id) {
    const inMemory = pending.get(id);
    if (inMemory) return inMemory;
    try {
      const value = JSON.parse(fs.readFileSync(file(id), 'utf8'));
      if (!value || value.version !== 1) return empty();
      return {
        version: 1,
        activity: Array.isArray(value.activity) ? value.activity : [],
        streamText: typeof value.streamText === 'string' ? value.streamText.slice(-MAX_STREAM) : '',
        updatedAt: Number(value.updatedAt) || Date.now(),
      };
    } catch {
      return empty();
    }
  }

  function write(id, value) {
    const target = file(id);
    const safe = {
      version: 1,
      activity: (Array.isArray(value.activity) ? value.activity : []).slice(-MAX_ACTIVITY),
      streamText: String(value.streamText ?? '').slice(-MAX_STREAM),
      updatedAt: Date.now(),
    };
    const temp = `${target}.tmp`;
    fs.writeFileSync(temp, redactApiKeys(JSON.stringify(safe)), { mode: 0o600 });
    try {
      fs.renameSync(temp, target);
    } catch (error) {
      try { fs.unlinkSync(temp); } catch {}
      throw error;
    }
    return safe;
  }

  function flush(id) {
    const timer = timers.get(id);
    if (timer) {
      clearTimeout(timer);
      timers.delete(id);
    }
    const value = pending.get(id);
    if (!value) return;
    pending.delete(id);
    try { write(id, value); } catch (error) {
      console.warn(`[Orvix agent] Could not save child trace for ${id}:`, error?.message || error);
    }
  }

  function schedule(id) {
    if (timers.has(id)) return;
    const timer = setTimeout(() => {
      timers.delete(id);
      flush(id);
    }, 120);
    timer.unref?.();
    timers.set(id, timer);
  }

  function append(id, event) {
    if (!event || !['activity', 'model_progress', 'tool', 'stream'].includes(event.type)) return;
    const trace = pending.get(id) ?? read(id);
    let activity = trace.activity;
    let streamText = trace.streamText;

    if (event.type === 'stream') {
      if (event.phase === 'reset') streamText = '';
      else if (event.phase === 'delta' && event.delta) streamText = `${streamText}${text(event.delta, 4_000)}`.slice(-MAX_STREAM);
    } else if (event.type === 'activity') {
      const message = text(event.message, 1_200).trim();
      if (message) activity = [...activity, message].slice(-MAX_ACTIVITY);
    } else if (event.type === 'model_progress' && event.progressId && event.progressKind && event.progressKind !== 'waiting') {
      const index = activity.findIndex(item => item && typeof item === 'object' && item.kind === 'progress' && item.id === event.progressId);
      const previous = index >= 0 ? activity[index] : null;
      if (event.phase === 'remove') {
        if (previous?.status === 'running') {
          const next = [...activity];
          next[index] = { ...previous, status: 'completed', durationMs: previous.durationMs ?? Math.max(0, Date.now() - previous.startedAt) };
          activity = next;
        }
      } else if (event.phase === 'delta' || event.text !== undefined) {
        const valueText = event.phase === 'delta'
          ? `${previous?.text ?? ''}${text(event.text, 4_000)}`.slice(0, MAX_PROGRESS_TEXT)
          : text(event.text ?? previous?.text ?? '', MAX_PROGRESS_TEXT);
        const startedAt = previous?.startedAt ?? Date.now();
        const completed = event.phase === 'complete' || event.phase === 'update';
        const progress = {
          kind: 'progress',
          id: event.progressId,
          category: event.progressKind,
          providerId: event.providerId ?? previous?.providerId ?? 'provider',
          providerLabel: event.providerLabel ?? previous?.providerLabel ?? 'Provider',
          modelId: event.modelId ?? previous?.modelId ?? '',
          text: valueText,
          status: completed ? 'completed' : 'running',
          startedAt,
          durationMs: completed ? event.durationMs ?? Math.max(0, Date.now() - startedAt) : previous?.durationMs,
        };
        const next = [...activity];
        if (index >= 0) next[index] = progress;
        else next.push(progress);
        activity = next.slice(-MAX_ACTIVITY);
      }
    } else if (event.type === 'tool' && event.callId && event.name) {
      const index = activity.findIndex(item => item && typeof item === 'object' && item.kind === 'tool' && item.id === event.callId);
      const previous = index >= 0 ? activity[index] : null;
      const tool = {
        kind: 'tool',
        id: event.callId,
        name: event.name,
        detail: text(event.detail ?? previous?.detail ?? '', 500),
        input: event.input !== undefined ? compactInput(event.input) : previous?.input,
        startedAt: event.startedAt ?? previous?.startedAt ?? Date.now(),
        durationMs: event.durationMs ?? previous?.durationMs,
        taskId: id,
        requestId: event.requestId,
        evidenceId: event.evidenceId ?? previous?.evidenceId,
        output: event.output !== undefined ? text(event.output, MAX_TOOL_OUTPUT) : previous?.output,
        failed: event.failed ?? previous?.failed,
        truncated: event.truncated ?? previous?.truncated,
        reviewImages: event.reviewImages ?? previous?.reviewImages,
        status: event.phase === 'completed' ? 'completed' : 'running',
      };
      const next = [...activity];
      if (index >= 0) next[index] = tool;
      else next.push(tool);
      activity = next.slice(-MAX_ACTIVITY);
    }

    const next = { version: 1, activity, streamText, updatedAt: Date.now() };
    pending.set(id, next);
    schedule(id);
  }

  function forget(id) {
    const timer = timers.get(id);
    if (timer) clearTimeout(timer);
    timers.delete(id);
    pending.delete(id);
    try { fs.unlinkSync(file(id)); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }

  function flushAll() {
    for (const id of [...pending.keys()]) flush(id);
  }

  return { read, append, flush, flushAll, forget };
}

module.exports = { createSubagentTraceStore };
