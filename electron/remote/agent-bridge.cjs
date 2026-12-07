const crypto = require('node:crypto');

const { normalizeAccessMode } = require('../agent/access-mode.cjs');
const { redactApiKeys } = require('../agent/api-key-check.cjs');

const DEFAULT_MODEL_ID = 'opencode-go/deepseek-v4.1-flash';
const MAX_MESSAGE_CHARS = 8000;
const MAX_CONTEXT_CHARS = 8000;
const MAX_CONTEXT_MESSAGES = 19;

function text(value, limit = MAX_MESSAGE_CHARS) {
  if (typeof value !== 'string') return '';
  return redactApiKeys(value).trim().slice(0, limit);
}

function normalizeModelId(value) {
  const modelId = typeof value === 'string' ? value.trim() : '';
  if (!modelId) return DEFAULT_MODEL_ID;
  if (modelId === 'opencode-go/deepseek-v4-flash') return 'opencode-go/deepseek-v4.1-flash';
  if (modelId.startsWith('antigravity/')) return DEFAULT_MODEL_ID;
  return modelId;
}

function taskMode(task) {
  const normalized = normalizeAccessMode(task?.accessMode, task?.accessModeVersion);
  return normalized || 'Controlled';
}

function turnStatus(turn) {
  if (!turn) return 'idle';
  if (turn.status === 'pending') return 'working';
  if (turn.status === 'error') return 'failed';
  if (turn.status === 'done') return 'completed';
  return 'idle';
}

function remoteTurnStatus(turn) {
  if (!turn) return 'idle';
  if (turn.status === 'pending') return 'running';
  if (turn.status === 'error') return 'error';
  if (turn.status === 'done') return 'done';
  return turn.status || 'idle';
}

function createRemoteAgentBridge({ getEngine, getTaskStore, runAgent } = {}) {
  let starting = null;
  let lastStartError = '';

  function engine() {
    return typeof getEngine === 'function' ? getEngine() : null;
  }

  function taskStore() {
    return typeof getTaskStore === 'function' ? getTaskStore() : null;
  }

  function runningRuns() {
    const activeEngine = engine();
    if (!activeEngine?.runState?.list) return [];
    try {
      return activeEngine.runState.list()
        .filter(run => run?.status === 'running')
        .sort((left, right) => (right.startedAt || 0) - (left.startedAt || 0));
    } catch {
      return [];
    }
  }

  function latestTask() {
    const store = taskStore();
    if (!store) return null;
    try {
      const headers = typeof store.getTaskHeaders === 'function' ? store.getTaskHeaders() : [];
      const latest = [...headers]
        .filter(header => header?.id && (header.totalTurns ?? 0) > 0)
        .sort((left, right) => (right.updatedAt || 0) - (left.updatedAt || 0))[0];
      if (!latest?.id) return null;
      return typeof store.getTask === 'function' ? store.getTask(latest.id) : null;
    } catch {
      return null;
    }
  }

  function eligibleTask() {
    const task = latestTask();
    if (!task || !Array.isArray(task.turns) || !task.turns.length) return null;
    if (task.voice) return null;
    // Never continue a desktop task that is in Full access. A new remote turn
    // would otherwise inherit an approval-free policy.
    return taskMode(task) === 'Full access' ? null : task;
  }

  function hasApproval(taskId) {
    try {
      return Boolean(engine()?.pendingApproval?.(taskId));
    } catch {
      return false;
    }
  }

  function hasQuestion(taskId, requestId) {
    try {
      return Boolean(engine()?.pendingQuestion?.(taskId, requestId));
    } catch {
      return false;
    }
  }

  function messagesFor(task) {
    if (!task || !Array.isArray(task.turns)) return [];
    const messages = [];
    for (const turn of task.turns.slice(-40)) {
      const prompt = text(turn.prompt, 4000);
      if (prompt) messages.push({ role: 'user', text: prompt, at: turn.createdAt || 0 });
      const reply = text(turn.reply, 8000);
      if (reply) messages.push({ role: 'assistant', text: reply, at: turn.completedAt || turn.createdAt || 0 });
      if (!reply && turn.status === 'error') {
        messages.push({
          role: 'notice',
          text: 'This attempt stopped before completing. Open Orvix on the desktop for details.',
          at: turn.completedAt || turn.createdAt || 0,
        });
      }
    }
    return messages.slice(-80);
  }

  function isRemoteAllowed(task) {
    if (!task || task.voice) return false;
    return taskMode(task) !== 'Full access';
  }

  function taskHeaders() {
    const store = taskStore();
    try {
      return typeof store?.getTaskHeaders === 'function' ? store.getTaskHeaders() : [];
    } catch {
      return [];
    }
  }

  function taskById(taskId) {
    const store = taskStore();
    if (!store || !taskId) return null;
    const header = taskHeaders().find(item => item?.id === taskId);
    if (!header) return null;
    let turns = [];
    try {
      turns = typeof store.getTaskTurns === 'function' ? store.getTaskTurns(taskId, 0, 200) : [];
    } catch {}
    return { ...header, turns: Array.isArray(turns) ? turns : [] };
  }

  function activityFor(turn) {
    const activity = Array.isArray(turn?.activity) ? turn.activity : [];
    return activity
      .filter(item => item && typeof item === 'object')
      .filter(item => item.kind !== 'progress' || item.category !== 'provider_reasoning')
      .slice(-40)
      .map(item => ({
        id: String(item.id || item.callId || crypto.randomUUID()),
        kind: item.kind || 'progress',
        name: item.name || item.category || item.kind || 'progress',
        title: item.kind === 'tool' ? (item.name || 'Tool action')
          : item.kind === 'approval' ? 'Approval needed'
            : item.kind === 'clarification' ? 'Orvix needs an answer'
              : 'Progress',
        text: text(item.detail || item.message || item.text || item.question || item.input || '', 1500),
        status: item.status || item.phase || 'completed',
        callId: item.callId || null,
        approvalId: item.approvalId || null,
        command: item.command || null,
        directory: item.directory || null,
        question: item.question || null,
        options: Array.isArray(item.options) ? item.options : [],
        startedAt: item.startedAt || null,
        durationMs: item.durationMs || null,
      }));
  }

  function summaryFor(task) {
    const latest = task?.turns?.at(-1) || null;
    const status = remoteTurnStatus(latest);
    return {
      id: task.id,
      title: task.title || 'Orvix session',
      preview: text(latest?.reply || latest?.prompt || 'No messages yet', 240),
      status,
      modelId: task.modelId || latest?.modelId || null,
      projectId: task.projectId || null,
      updatedAt: task.updatedAt || latest?.completedAt || latest?.createdAt || 0,
      totalTurns: task.turns?.length || task.totalTurns || 0,
      hasError: status === 'error',
      remoteAllowed: isRemoteAllowed(task),
    };
  }

  function sessions() {
    return taskHeaders()
      .filter(task => task?.id && (task.totalTurns ?? 0) > 0)
      .sort((left, right) => (right.updatedAt || 0) - (left.updatedAt || 0))
      .slice(0, 80)
      .map(header => summaryFor(header));
  }

  function session(taskId) {
    const task = taskById(taskId);
    if (!task) return null;
    return {
      id: task.id,
      title: task.title || 'Orvix session',
      projectId: task.projectId || null,
      accessMode: taskMode(task),
      modelId: task.modelId || task.turns?.at(-1)?.modelId || null,
      updatedAt: task.updatedAt || 0,
      totalTurns: task.turns?.length || task.totalTurns || 0,
      status: remoteTurnStatus(task.turns?.at(-1)),
      preview: text(task.turns?.at(-1)?.reply || task.turns?.at(-1)?.prompt || 'No messages yet', 240),
      remoteAllowed: isRemoteAllowed(task),
      messages: messagesFor(task),
      turns: (task.turns || []).map((turn, index) => ({
        id: turn.id,
        index,
        prompt: text(turn.prompt, 8000),
        reply: text(turn.reply, 12000),
        status: turn.status || 'unknown',
        error: turn.error || null,
        createdAt: turn.createdAt || null,
        completedAt: turn.completedAt || null,
        activity: activityFor(turn),
      })),
    };
  }

  function createSession({ title = 'New session' } = {}) {
    const store = taskStore();
    if (!store?.updateTask) throw new Error('The Agent store is not ready.');
    const id = crypto.randomUUID();
    const now = Date.now();
    const task = {
      id,
      title: text(title, 80) || 'New session',
      projectId: null,
      accessMode: 'Controlled',
      accessModeVersion: 2,
      modelId: DEFAULT_MODEL_ID,
      thinkingVariant: null,
      designProfile: 'normal',
      designReviewMode: 'fast',
      turns: [],
      totalTurns: 0,
      updatedAt: now,
      unreadCompletion: 0,
      voice: null,
    };
    store.updateTask(id, task);
    return summaryFor(task);
  }

  function status() {
    const activeEngine = engine();
    const store = taskStore();
    if (!activeEngine || !store) {
      return {
        bridge: false,
        control: false,
        phase: 'unavailable',
        busy: false,
        multiple: false,
        fullAccess: false,
        mode: 'Controlled',
        waitingForApproval: false,
        waitingForDesktop: false,
        canChat: false,
        canSteer: false,
        canCancel: false,
        active: null,
        lastTask: null,
        messages: [],
        notice: 'The Agent bridge is not ready.',
        messageLimit: MAX_MESSAGE_CHARS,
        updatedAt: Date.now(),
      };
    }

    const runs = runningRuns();
    const multiple = runs.length > 1;
    const activeRun = runs.length === 1 ? runs[0] : null;
    const activeTask = activeRun ? store.getTask?.(activeRun.taskId) : null;
    const activeMode = activeRun ? normalizeAccessMode(activeRun.accessMode, 2) || 'Controlled' : null;
    const fullAccess = activeMode === 'Full access';
    const waitingForApproval = Boolean(activeRun && hasApproval(activeRun.taskId));
    const waitingForDesktop = Boolean(activeRun && activeRun.requestId && hasQuestion(activeRun.taskId, activeRun.requestId));
    const startingRun = starting && !activeRun ? starting : null;
    const idleTask = !activeRun && !startingRun ? eligibleTask() : null;
    const displayTask = activeTask || idleTask;
    const lastTurn = displayTask?.turns?.at(-1) || null;
    // A pending turn without a live run is an interrupted desktop/remote run,
    // not something the phone should wait on forever.
    const lastTaskStatus = activeRun ? 'working' : lastTurn?.status === 'pending' ? 'failed' : turnStatus(lastTurn);
    const canChat = !multiple && !activeRun && !startingRun;
    const canSteer = Boolean(activeRun && !fullAccess && !waitingForApproval && !waitingForDesktop);
    const canCancel = Boolean(activeRun && !fullAccess);

    let phase = 'idle';
    let notice = 'Ready.';
    if (multiple) {
      phase = 'unavailable';
      notice = 'More than one Agent task is running. Use Orvix on the desktop for control.';
    } else if (fullAccess) {
      phase = 'unavailable';
      notice = 'The Agent is running in Full access. Remote control is disabled.';
    } else if (waitingForApproval) {
      phase = 'waiting_approval';
      notice = 'Waiting for approval on the desktop. This phone cannot approve it.';
    } else if (waitingForDesktop) {
      phase = 'waiting_desktop';
      notice = 'The Agent needs input on the desktop.';
    } else if (startingRun) {
      phase = 'starting';
      notice = 'Starting the Agent.';
    } else if (activeRun) {
      phase = 'working';
      notice = 'The Agent is working.';
    } else if (lastStartError) {
      notice = lastStartError;
    } else if (lastTaskStatus === 'failed') {
      notice = 'Ready. The last attempt stopped before completing; open the desktop for details.';
    }

    return {
      bridge: true,
      control: true,
      phase,
      busy: Boolean(activeRun || startingRun),
      multiple,
      fullAccess,
      mode: activeMode || (idleTask ? taskMode(idleTask) : 'Controlled'),
      waitingForApproval,
      waitingForDesktop,
      canChat,
      canSteer,
      canCancel,
      active: activeRun ? {
        title: text(activeTask?.title || 'Agent task', 120) || 'Agent task',
        mode: activeMode,
        phase,
        startedAt: activeRun.startedAt || 0,
      } : null,
      lastTask: displayTask && !fullAccess ? {
        title: text(displayTask.title || 'Agent task', 120) || 'Agent task',
        status: activeRun ? 'working' : lastTaskStatus,
        mode: taskMode(displayTask),
        updatedAt: displayTask.updatedAt || 0,
      } : null,
      messages: fullAccess || multiple ? [] : messagesFor(displayTask),
      notice,
      messageLimit: MAX_MESSAGE_CHARS,
      updatedAt: Date.now(),
    };
  }

  function contextMessages(task, current) {
    const messages = [];
    for (const turn of (task?.turns ?? []).slice(-12)) {
      const prompt = text(turn.prompt, MAX_CONTEXT_CHARS);
      if (prompt) messages.push({ role: 'user', content: prompt });
      const reply = text(turn.reply, MAX_CONTEXT_CHARS);
      if (reply) messages.push({ role: 'assistant', content: reply });
    }
    messages.push({ role: 'user', content: current });
    return messages.slice(-MAX_CONTEXT_MESSAGES);
  }

  function updateTaskTurn(taskId, requestId, update) {
    const store = taskStore();
    if (!store?.updateTask) return;
    try {
      store.updateTask(taskId, task => {
        if (!task || !Array.isArray(task.turns)) return task;
        return {
          ...task,
          updatedAt: Date.now(),
          turns: task.turns.map(turn => turn.id === requestId ? { ...turn, ...update } : turn),
        };
      });
    } catch (error) {
      console.warn('[Remote] Could not persist remote Agent turn:', error.message);
    }
  }

  function applyRemoteResult(taskId, requestId, response) {
    if (!response?.ok) {
      lastStartError = 'The Agent could not start that request. Open the desktop for details.';
      updateTaskTurn(taskId, requestId, {
        status: 'error',
        error: 'The remote Agent request could not complete.',
        completedAt: Date.now(),
      });
      return;
    }
    lastStartError = '';
    const result = response.result ?? {};
    updateTaskTurn(taskId, requestId, {
      status: 'done',
      reply: typeof result.text === 'string' ? result.text : '',
      completedAt: Date.now(),
      verification: result.verification,
      turnReport: result.turnReport,
    });
  }

  function applyRemoteError(taskId, requestId, error) {
    lastStartError = 'The Agent could not complete that request. Open the desktop for details.';
    updateTaskTurn(taskId, requestId, {
      status: 'error',
      error: error instanceof Error ? error.message : 'The remote Agent request failed.',
      completedAt: Date.now(),
    });
  }

  function chat(rawMessage, requestedTaskId = null) {
    if (typeof rawMessage !== 'string' || !rawMessage.trim()) {
      return { ok: false, status: 400, code: 'invalid', message: 'Write a message first.' };
    }
    if (rawMessage.length > MAX_MESSAGE_CHARS) {
      return { ok: false, status: 400, code: 'invalid', message: `Keep the message under ${MAX_MESSAGE_CHARS} characters.` };
    }
    const activeEngine = engine();
    if (!activeEngine) return { ok: false, status: 503, code: 'unavailable', message: 'The Agent is not ready.' };
    const runs = runningRuns();
    if (runs.length > 1) {
      return { ok: false, status: 409, code: 'multiple', message: 'More than one Agent task is running. Use the desktop.' };
    }
    if (runs.length === 1 && normalizeAccessMode(runs[0].accessMode, 2) === 'Full access') {
      return { ok: false, status: 403, code: 'full_access', message: 'Remote control is disabled in Full access.' };
    }
    if (starting || runs.length) {
      return { ok: false, status: 409, code: 'busy', message: 'The Agent is already working. Use steer or cancel.' };
    }
    const store = taskStore();
    if (!store || typeof runAgent !== 'function') {
      return { ok: false, status: 503, code: 'unavailable', message: 'The Agent bridge is not ready.' };
    }
    lastStartError = '';
    const task = requestedTaskId ? taskById(requestedTaskId) : eligibleTask();
    if (requestedTaskId && !task) {
      return { ok: false, status: 404, code: 'not_found', message: 'That session no longer exists.' };
    }
    if (task && !isRemoteAllowed(task)) {
      return { ok: false, status: 403, code: 'full_access', message: 'This session is not available for remote control.' };
    }
    const taskId = task?.id || requestedTaskId || crypto.randomUUID();
    const requestId = crypto.randomUUID();
    const modelId = normalizeModelId(task?.modelId || task?.turns?.at(-1)?.modelId);
    const accessMode = task && taskMode(task) === 'Plan' ? 'Plan' : 'Controlled';
    const thinkingVariant = task?.thinkingVariant ?? task?.turns?.at(-1)?.thinkingVariant ?? null;
    const message = text(rawMessage, MAX_MESSAGE_CHARS);
    const input = {
      requestId,
      taskId,
      modelId,
      thinkingVariant,
      accessMode,
      accessModeVersion: 2,
      goal: text(task?.turns?.[0]?.prompt || message, 1000) || 'Remote Agent request',
      messages: contextMessages(task, message),
      resume: false,
    };
    starting = { taskId, requestId, at: Date.now(), title: text(message, 80) };
    Promise.resolve()
      .then(() => runAgent(input))
      .then(response => applyRemoteResult(taskId, requestId, response))
      .catch(error => applyRemoteError(taskId, requestId, error))
      .finally(() => {
        if (starting?.taskId === taskId && starting?.requestId === requestId) starting = null;
      });
    return { ok: true, status: 202, accepted: true, message: 'Agent request accepted.', agent: status() };
  }

  async function steer(rawMessage, requestedTaskId = null) {
    if (typeof rawMessage !== 'string' || !rawMessage.trim()) {
      return { ok: false, status: 400, code: 'invalid', message: 'Write a steer instruction first.' };
    }
    if (rawMessage.length > MAX_MESSAGE_CHARS) {
      return { ok: false, status: 400, code: 'invalid', message: `Keep the instruction under ${MAX_MESSAGE_CHARS} characters.` };
    }
    const runs = runningRuns();
    if (!runs.length) return { ok: false, status: 409, code: 'no_active', message: 'No Agent task is running.' };
    const active = requestedTaskId ? runs.find(run => run.taskId === requestedTaskId) : runs.length === 1 ? runs[0] : null;
    if (!active) return { ok: false, status: 409, code: 'no_active', message: 'That Agent task is not running.' };
    const mode = normalizeAccessMode(active.accessMode, 2) || 'Controlled';
    if (mode === 'Full access') return { ok: false, status: 403, code: 'full_access', message: 'Remote control is disabled in Full access.' };
    if (hasApproval(active.taskId) || hasQuestion(active.taskId, active.requestId)) {
      return { ok: false, status: 409, code: 'waiting_desktop', message: 'Finish the desktop approval or input first.' };
    }
    try {
      await engine().steer(active.taskId, text(rawMessage, MAX_MESSAGE_CHARS));
      return { ok: true, status: 202, accepted: true, message: 'Steer instruction accepted.', agent: status() };
    } catch (error) {
      console.warn('[Remote] Agent steer rejected:', error?.message || error);
      return { ok: false, status: 409, code: 'steer_rejected', message: 'The Agent could not be steered.' };
    }
  }

  function cancel(requestedTaskId = null) {
    const runs = runningRuns();
    if (!runs.length) return { ok: false, status: 409, code: 'no_active', message: 'No Agent task is running.' };
    const active = requestedTaskId ? runs.find(run => run.taskId === requestedTaskId) : runs.length === 1 ? runs[0] : null;
    if (!active) return { ok: false, status: 409, code: 'no_active', message: 'That Agent task is not running.' };
    const mode = normalizeAccessMode(active.accessMode, 2) || 'Controlled';
    if (mode === 'Full access') return { ok: false, status: 403, code: 'full_access', message: 'Remote control is disabled in Full access.' };
    try {
      engine().cancel(active.taskId);
      return { ok: true, status: 202, accepted: true, message: 'Cancel requested.', agent: status() };
    } catch (error) {
      console.warn('[Remote] Agent cancel rejected:', error?.message || error);
      return { ok: false, status: 409, code: 'cancel_rejected', message: 'The Agent could not be cancelled.' };
    }
  }

  return { status, chat, steer, cancel, sessions, session, createSession };
}

module.exports = {
  DEFAULT_MODEL_ID,
  MAX_MESSAGE_CHARS,
  createRemoteAgentBridge,
};
