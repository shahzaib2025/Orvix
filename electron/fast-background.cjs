const { randomUUID } = require('node:crypto');
const { apiModels } = require('./agent/api-models.cjs');
const { providerFor } = require('./agent/provider-registry.cjs');

const PREFERRED_GOOGLE_MODELS = [
  'google/gemini-3.8-flash',
  'google/gemini-3.6-flash',
  'google/gemini-2.5-flash',
  'google/gemini-2.5-pro',
];

function createFastBackground({
  runAgentRequest,
  agentEngine,
  fastWork,
  fastWorker,
  credentials,
  getTaskStore,
  emit = () => {},
} = {}) {
  const jobs = new Map();
  const byTaskId = new Map();

  function pruneOldJobs() {
    while (jobs.size > 50) {
      const oldestKey = jobs.keys().next().value;
      const oldest = jobs.get(oldestKey);
      if (oldest && !['running', 'awaiting_approval', 'awaiting_question'].includes(oldest.status)) {
        jobs.delete(oldestKey);
        if (oldest.taskId) byTaskId.delete(oldest.taskId);
      } else {
        break;
      }
    }
  }

  function pickAgentModel() {
    try {
      const recentTasks = getTaskStore?.()?.listHeaders?.() || [];
      for (const header of recentTasks) {
        if (!header?.modelId) continue;
        if (header.modelId.startsWith('opencode/')) {
          return header.modelId;
        }
        const model = apiModels.find(m => m.id === header.modelId);
        if (model && credentials?.getKey?.(providerFor(model).credentialTier)) {
          return model.id;
        }
      }
    } catch { /* Fall back to preferred credentialed models. */ }

    for (const candidate of PREFERRED_GOOGLE_MODELS) {
      const model = apiModels.find(m => m.id === candidate);
      if (model && credentials?.getKey?.(providerFor(model).credentialTier)) return model.id;
    }

    for (const model of apiModels) {
      try {
        if (credentials?.getKey?.(providerFor(model).credentialTier)) return model.id;
      } catch { /* Skip unconfigured provider. */ }
    }
    return null;
  }

  function snapshot(job) {
    if (!job) return null;
    return {
      jobId: job.jobId,
      taskId: job.taskId,
      requestId: job.requestId,
      kind: job.kind,
      goal: job.goal,
      modelId: job.modelId,
      status: job.status,
      latestMilestone: job.latestMilestone,
      milestones: job.milestones.slice(-5),
      pendingApproval: job.pendingApproval || null,
      pendingQuestion: job.pendingQuestion || null,
      summary: job.summary || '',
      error: job.error || '',
      startedAt: job.startedAt,
      updatedAt: job.updatedAt,
      completedAt: job.completedAt || null,
    };
  }

  function recordMilestone(job, text) {
    const clean = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 240);
    if (!clean) return;
    if (job.latestMilestone === clean) return;
    job.latestMilestone = clean;
    job.milestones.push({ text: clean, at: Date.now() });
    if (job.milestones.length > 20) job.milestones.shift();
    job.updatedAt = Date.now();
    const now = Date.now();
    if (now - job.lastNotifiedAt >= 8000) {
      job.lastNotifiedAt = now;
      emit({ type: 'milestone', ...snapshot(job) });
    }
  }

  async function start(input = {}) {
    const goal = String(input.goal || '').trim();
    if (!goal) return { status: 'invalid_request', message: 'A concrete task goal is required.' };
    const kind = ['coding', 'research', 'pc_workflow'].includes(String(input.kind)) ? String(input.kind) : 'research';

    // Route multi-step browser/Windows UI automation to fastWorker when enabled.
    if (kind === 'pc_workflow' && fastWork && fastWorker) {
      if (!fastWork.settings().workerEnabled) {
        return {
          status: 'setup_required',
          message: 'Enable the reasoning worker in Settings, or ask Fast directly for simple window/browser commands.',
        };
      }
      const fastTask = fastWork.update({ text: goal, replace: true });
      const jobId = randomUUID();
      const job = {
        jobId,
        taskId: fastTask.id,
        requestId: '',
        kind,
        goal,
        modelId: fastWork.settings().workerModel,
        status: 'running',
        latestMilestone: 'Started PC/browser background worker.',
        milestones: [{ text: 'Started PC/browser background worker.', at: Date.now() }],
        pendingApproval: null,
        pendingQuestion: null,
        summary: '',
        error: '',
        startedAt: Date.now(),
        updatedAt: Date.now(),
        lastNotifiedAt: Date.now(),
      };
      jobs.set(jobId, job);
      byTaskId.set(fastTask.id, job);
      pruneOldJobs();
      emit({ type: 'started', ...snapshot(job) });

      void fastWorker.run(fastTask.id).then(res => {
        if (job.status === 'cancelled') return;
        job.updatedAt = Date.now();
        job.completedAt = Date.now();
        if (res?.status === 'confirmation_required') {
          job.status = 'awaiting_approval';
          job.pendingApproval = { approvalId: res.approvalId, action: res.action, target: res.target };
          emit({ type: 'approval_needed', ...snapshot(job) });
          return;
        }
        job.status = ['completed', 'ok'].includes(res?.status) ? 'completed' : res?.status === 'cancelled' ? 'cancelled' : 'partial';
        job.summary = String(res?.completionReview?.answer || res?.message || `Background workflow finished with status: ${res?.status}`).slice(0, 2000);
        emit({ type: job.status === 'completed' ? 'completed' : 'milestone', ...snapshot(job) });
      }).catch(err => {
        job.status = 'failed';
        job.error = err instanceof Error ? err.message : String(err);
        job.completedAt = Date.now();
        job.updatedAt = Date.now();
        emit({ type: 'failed', ...snapshot(job) });
      });

      return { ...snapshot(job), jobStatus: job.status, status: 'started', message: 'Background PC workflow started.' };
    }

    if (!runAgentRequest || !agentEngine) {
      return { status: 'unavailable', message: 'Orvix Agent runtime is unavailable for background delegation.' };
    }
    const modelId = pickAgentModel();
    if (!modelId) {
      return {
        status: 'setup_required',
        message: 'No configured Agent provider key was found. Configure a Google or OpenCode provider key in Settings to run deep background tasks.',
      };
    }

    const jobId = randomUUID();
    const taskId = `fast-bg-${jobId.slice(0, 12)}`;
    const requestId = randomUUID();
    const contextPrefix = input.context ? `Context from voice conversation:\n${String(input.context).slice(0, 2000)}\n\n` : '';
    const workspaceHint = input.workspace ? `Preferred workspace/directory: ${String(input.workspace).slice(0, 300)}\n` : '';
    const prompt = `${contextPrefix}${workspaceHint}Task requested via voice:\n${goal}\n\nWork autonomously to completion, verify key results/sources, and produce a concise, accurate final summary suitable for speaking back to the user.`;

    const job = {
      jobId,
      taskId,
      requestId,
      kind,
      goal,
      modelId,
      status: 'running',
      latestMilestone: 'Starting background task…',
      milestones: [{ text: 'Starting background task…', at: Date.now() }],
      pendingApproval: null,
      pendingQuestion: null,
      summary: '',
      error: '',
      startedAt: Date.now(),
      updatedAt: Date.now(),
      lastNotifiedAt: Date.now(),
    };
    jobs.set(jobId, job);
    byTaskId.set(taskId, job);
    pruneOldJobs();
    emit({ type: 'started', ...snapshot(job) });

    void runAgentRequest({
      taskId,
      requestId,
      modelId,
      accessMode: 'Controlled',
      accessModeVersion: 2,
      outputProfile: 'concise',
      specialty: kind === 'coding' ? 'coding' : 'general',
      designProfile: 'none',
      goal,
      messages: [{ role: 'user', content: prompt }],
    }, { source: 'fast-voice' }).then(res => {
      if (job.status === 'cancelled') return;
      job.updatedAt = Date.now();
      job.completedAt = Date.now();
      job.pendingApproval = null;
      job.pendingQuestion = null;
      if (res?.ok && res?.result) {
        const text = String(res.result.text || '').trim();
        job.status = res.result.cancelled ? 'cancelled' : 'completed';
        job.summary = text.slice(0, 3500) || 'Background task finished.';
        emit({ type: job.status === 'cancelled' ? 'cancelled' : 'completed', ...snapshot(job) });
      } else {
        job.status = 'failed';
        job.error = String(res?.error || 'Background task failed.');
        emit({ type: 'failed', ...snapshot(job) });
      }
    }).catch(err => {
      job.status = 'failed';
      job.error = err instanceof Error ? err.message : String(err);
      job.updatedAt = Date.now();
      job.completedAt = Date.now();
      emit({ type: 'failed', ...snapshot(job) });
    });

    return { ...snapshot(job), jobStatus: job.status, status: 'started', message: 'Background task started in Orvix Agent.' };
  }

  function handleAgentEvent(event) {
    if (!event?.taskId) return;
    const job = byTaskId.get(event.taskId);
    if (!job) return;
    if (event.type === 'approval') {
      if (event.status === 'pending' && event.approvalId) {
        job.status = 'awaiting_approval';
        job.pendingApproval = { approvalId: event.approvalId, kind: event.kind, command: event.command, file: event.file, summary: event.summary };
        job.updatedAt = Date.now();
        emit({ type: 'approval_needed', ...snapshot(job) });
      } else if (event.status && event.status !== 'pending') {
        job.pendingApproval = null;
        if (job.status === 'awaiting_approval') job.status = 'running';
      }
      return;
    }
    if (event.type === 'clarification') {
      if (event.status === 'pending' && event.questionId) {
        job.status = 'awaiting_question';
        job.pendingQuestion = { questionId: event.questionId, question: event.question, options: event.options };
        job.updatedAt = Date.now();
        emit({ type: 'question_needed', ...snapshot(job) });
      } else {
        job.pendingQuestion = null;
        if (job.status === 'awaiting_question') job.status = 'running';
      }
      return;
    }
    if (event.type === 'activity' && event.text) {
      recordMilestone(job, event.text);
      return;
    }
    if (event.type === 'tool' && event.phase === 'start' && event.name) {
      recordMilestone(job, `Running ${event.name}${event.detail ? `: ${String(event.detail).slice(0, 80)}` : ''}`);
    }
  }

  function handleFastWorkEvent(event) {
    if (!event?.taskId) return;
    const job = byTaskId.get(event.taskId);
    if (!job) return;
    if (event.type === 'approval') {
      job.status = 'awaiting_approval';
      job.pendingApproval = { approvalId: event.approvalId, action: event.action, target: event.target };
      job.updatedAt = Date.now();
      emit({ type: 'approval_needed', ...snapshot(job) });
    } else if (event.type === 'approval_closed') {
      job.pendingApproval = null;
      if (job.status === 'awaiting_approval') job.status = 'running';
    }
  }

  function status(jobId) {
    if (jobId) {
      const job = jobs.get(jobId) || byTaskId.get(jobId);
      return job ? { status: 'ok', job: snapshot(job) } : { status: 'not_found', message: 'Background task not found.' };
    }
    const list = [...jobs.values()].slice(-8).reverse().map(snapshot);
    return { status: 'ok', jobs: list };
  }

  async function steer(jobId, instruction) {
    const job = (jobId ? jobs.get(jobId) || byTaskId.get(jobId) : [...jobs.values()].reverse().find(j => j.status === 'running'));
    if (!job) return { status: 'not_found', message: 'No active background task matches that ID.' };
    const clean = String(instruction || '').trim();
    if (!clean) return { status: 'invalid_request', message: 'Provide a steering instruction.' };
    if (job.kind === 'pc_workflow') {
      fastWork?.update?.({ taskId: job.taskId, text: clean, intent: 'refine' });
      return { status: 'ok', job: snapshot(job), message: 'Updated the background PC workflow.' };
    }
    if (!agentEngine?.steer) return { status: 'unavailable', message: 'Steering is unavailable.' };
    await agentEngine.steer(job.taskId, clean);
    recordMilestone(job, `Steered: ${clean}`);
    return { status: 'ok', job: snapshot(job), message: 'Steering instruction sent to the background task.' };
  }

  function cancel(jobId) {
    const job = (jobId ? jobs.get(jobId) || byTaskId.get(jobId) : [...jobs.values()].reverse().find(j => ['running', 'awaiting_approval', 'awaiting_question'].includes(j.status)));
    if (!job) return { status: 'not_found', message: 'No matching active background task found.' };
    job.status = 'cancelled';
    job.completedAt = Date.now();
    job.updatedAt = Date.now();
    if (job.kind === 'pc_workflow') {
      fastWork?.cancel?.(job.taskId);
      fastWorker?.cancel?.(job.taskId);
    } else {
      agentEngine?.cancel?.(job.taskId, 'fast-voice');
    }
    emit({ type: 'cancelled', ...snapshot(job) });
    return { status: 'cancelled', job: snapshot(job), message: 'Background task cancelled.' };
  }

  return { start, status, steer, cancel, handleAgentEvent, handleFastWorkEvent };
}

module.exports = { createFastBackground };
