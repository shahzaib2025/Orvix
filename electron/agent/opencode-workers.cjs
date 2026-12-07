const path = require('node:path');
const crypto = require('node:crypto');
const fs = require('node:fs');
const { createOpenCodeHeadless, BUILD_TEMPERATURE } = require('./opencode-headless.cjs');
const { openCodeModel } = require('./opencode-catalog.cjs');
const { normalizeAgentSteps } = require('./agent-steps.cjs');
const DEFAULT_CONTEXT_LIMIT = 200000;

// Per-task sampling temperature. undefined = keep the worker default,
// null = omit temperature (provider defaults), number 0-1 = explicit setting.
function normalizeTaskTemperature(value) {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1) throw new Error('OpenCode build temperature must be null or a number from 0 to 1.');
  return Math.round(parsed * 100) / 100;
}

// Catalog discovery never borrows a task's MCP configuration or execution queue.
function createOpenCodeWorkers(directory, dependencies = {}) {
  const create = dependencies.create ?? ((root, options) => createOpenCodeHeadless(root, { getProviderKey: dependencies.getProviderKey, ...options }));
  let keepAlive = dependencies.keepAlive === true;
  let focusedTaskId = null;
  let warmTaskId = null;
  // Reviews share the catalog lane, so retain provider defaults in that lane.
  // Catalog/review work remains lazy and uses the normal idle timeout. Only
  // the focused task needs a resident worker to make its Ready state useful.
  const catalog = create(directory, { buildTemperature: null });
  const workers = new Map();
  const workerContextLimits = new Map();
  const workerBuildTemperatures = new Map();
  const workerSteps = new Map();
  let closed = false;
  function focusTask(taskId) {
    if (focusedTaskId !== taskId) {
      // Retain one recently used task for its normal idle timeout. Older
      // workers retire after their in-flight jobs, keeping idle memory bounded.
      warmTaskId = focusedTaskId;
      focusedTaskId = taskId;
      for (const [id, worker] of workers) {
        if (id === focusedTaskId) worker.setKeepAlive?.(true);
        else if (id === warmTaskId) worker.setKeepAlive?.(false);
        else worker.retireIdle?.();
      }
    } else workers.get(taskId)?.setKeepAlive?.(true);
  }
  async function setKeepAlive(value, taskId) {
    if (typeof value !== 'boolean') throw new Error('OpenCode keep-alive must be a boolean.');
    if (taskId !== undefined && (typeof taskId !== 'string' || !/^[\w-]{1,100}$/.test(taskId))) throw new Error('Invalid OpenCode task identity.');
    const previous = keepAlive;
    keepAlive = value;
    catalog.setKeepAlive?.(false);
    if (value && taskId !== undefined) focusTask(taskId);
    else if (!value) {
      warmTaskId = null;
      for (const worker of workers.values()) worker.setKeepAlive?.(false);
    }
    if (value) {
      // Workspace/model preparation waits for the renderer's loaded task context.
      try { await Promise.all([catalog.connect?.(), taskId ? forTask(taskId).connect?.() : undefined]); }
      catch (error) {
        if (!previous) {
          keepAlive = false;
          catalog.setKeepAlive?.(false);
          for (const worker of workers.values()) worker.setKeepAlive?.(false);
        }
        throw error;
      }
    }
    return keepAlive;
  }
  function forTask(taskId, modelId, buildTemperature, steps) {
    if (closed) throw new Error('OpenCode workers are shutting down.');
    if (typeof taskId !== 'string' || !/^[\w-]{1,100}$/.test(taskId)) throw new Error('Invalid OpenCode task identity.');
    if (modelId !== undefined && (typeof modelId !== 'string' || !/^opencode\/[\w.-]{1,150}$/.test(modelId))) throw new Error('Invalid OpenCode preparation model.');
    const requestedTemperature = normalizeTaskTemperature(buildTemperature);
    const normalizedSteps = normalizeAgentSteps(steps);
    const requestedSteps = Number.isFinite(normalizedSteps) ? normalizedSteps : undefined;
    const contextLimitTokens = openCodeModel(modelId)?.contextLength ?? DEFAULT_CONTEXT_LIMIT;
    const existing = workers.get(taskId);
    // Remember effective worker settings, including workers created before tracking.
    let carriedTemperature, carriedSteps;
    if (existing) {
      carriedTemperature = workerBuildTemperatures.has(taskId)
        ? workerBuildTemperatures.get(taskId)
        : (() => { try { return existing.status?.()?.buildTemperature ?? undefined; } catch { return undefined; } })();
      carriedSteps = workerSteps.has(taskId)
        ? workerSteps.get(taskId)
        : (() => { try { return existing.status?.()?.steps ?? undefined; } catch { return undefined; } })();
    }
    const effectiveTemperature = requestedTemperature !== undefined ? requestedTemperature : carriedTemperature;
    const effectiveSteps = requestedSteps !== undefined ? requestedSteps : carriedSteps;
    const temperatureChanged = requestedTemperature !== undefined && carriedTemperature !== requestedTemperature;
    const stepsChanged = requestedSteps !== undefined && carriedSteps !== requestedSteps;
    if (existing && (workerContextLimits.get(taskId) !== contextLimitTokens || temperatureChanged || stepsChanged)) {
      if ((existing.status?.().queued ?? 0) > 0) throw new Error('Cannot change the OpenCode context profile while its task worker is active.');
      existing.shutdown?.();
      workers.delete(taskId);
      workerContextLimits.delete(taskId);
      workerBuildTemperatures.delete(taskId);
      workerSteps.delete(taskId);
    }
    if (!workers.has(taskId)) {
      const key = crypto.createHash('sha256').update(taskId).digest('hex');
      const taskOptions = (modelId !== undefined || effectiveTemperature !== undefined || effectiveSteps !== undefined || (keepAlive && taskId === focusedTaskId))
        ? { keepAlive: keepAlive && taskId === focusedTaskId, contextLimitTokens,
          ...(effectiveTemperature !== undefined ? { buildTemperature: effectiveTemperature } : {}),
          ...(effectiveSteps !== undefined ? { steps: effectiveSteps } : {}) }
        : undefined;
      const worker = create(path.join(directory, 'opencode-workers', key), taskOptions);
      workers.set(taskId, worker);
      workerContextLimits.set(taskId, contextLimitTokens);
      if (effectiveTemperature !== undefined) workerBuildTemperatures.set(taskId, effectiveTemperature);
      if (effectiveSteps !== undefined) workerSteps.set(taskId, effectiveSteps);
      if (keepAlive && taskId !== focusedTaskId) worker.retireIdle?.();
    }
    return workers.get(taskId);
  }
  function connectTask(taskId, signal, directory, modelId, buildTemperature, steps) {
    const worker = forTask(taskId, modelId, buildTemperature, steps);
    if (keepAlive) {
      focusTask(taskId);
    }
    return worker.prepare ? worker.prepare(directory, signal, modelId) : worker.connect?.(signal);
  }
  // Retire one task's worker after its run settles: background/parallel runs
  // release their server instead of lingering through the idle timeout.
  // Busy workers and the focused keep-alive resident are left untouched, and
  // a later turn re-warms through the normal focus/prepare path.
  function retireTask(taskId) {
    if (typeof taskId !== 'string' || !/^[\w-]{1,100}$/.test(taskId)) return false;
    const worker = workers.get(taskId);
    if (!worker) return false;
    let snapshot = null;
    try { snapshot = worker.status?.(); } catch { return false; }
    if ((snapshot?.queued ?? 0) > 0) return false;
    if (snapshot?.keepAlive) return false;
    try { worker.retireIdle?.(); } catch { return false; }
    return true;
  }
  return {
    forTask, exclusive: (...args) => catalog.exclusive(...args), retireTask,
    async forget(taskId) {
      if (typeof taskId !== 'string' || !/^[\w-]{1,100}$/.test(taskId)) throw new Error('Invalid OpenCode task identity.');
      const worker = workers.get(taskId);
      if (worker?.status().queued) throw new Error('Stop the agent before deleting its runtime records.');
      worker?.shutdown();
      workers.delete(taskId);
      workerContextLimits.delete(taskId);
      workerBuildTemperatures.delete(taskId);
      workerSteps.delete(taskId);
      const base = path.resolve(directory, 'opencode-workers');
      const target = path.resolve(base, crypto.createHash('sha256').update(taskId).digest('hex'));
      if (path.dirname(target) !== base) throw new Error('Invalid OpenCode cleanup path.');
      await fs.promises.rm(target, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    },
    setKeepAlive, connect: signal => catalog.connect?.(signal),
    connectTask,
    async restartTask(taskId, signal, directory, modelId, buildTemperature, steps) {
      if (closed) throw new Error('OpenCode workers are shutting down.');
      const targetId = taskId || focusedTaskId;
      if (targetId) {
        if (typeof targetId !== 'string' || !/^[\w-]{1,100}$/.test(targetId)) throw new Error('Invalid OpenCode task identity.');
        const existing = workers.get(targetId);
        let targetDir = directory;
        let targetModel = modelId;
        let targetTemperature = normalizeTaskTemperature(buildTemperature);
        const normalizedSteps = normalizeAgentSteps(steps);
        let targetSteps = Number.isFinite(normalizedSteps) ? normalizedSteps : undefined;
        if (existing) {
          const s = existing.status?.();
          if (!targetModel && s?.preparedModelId) targetModel = s.preparedModelId;
          if (targetTemperature === undefined) {
            targetTemperature = workerBuildTemperatures.has(targetId) ? workerBuildTemperatures.get(targetId) : (s?.buildTemperature ?? undefined);
          }
          if (targetSteps === undefined) targetSteps = workerSteps.has(targetId) ? workerSteps.get(targetId) : (s?.steps ?? undefined);
          try { existing.stop?.(); } catch {}
          await new Promise(resolve => setTimeout(resolve, 150));
        }
        return connectTask(targetId, signal, targetDir, targetModel, targetTemperature, targetSteps);
      } else {
        try { catalog.stop?.(); } catch {}
        for (const w of workers.values()) {
          try { w.stop?.(); } catch {}
        }
        await new Promise(resolve => setTimeout(resolve, 150));
        return catalog.connect?.(signal);
      }
    },
    status: () => ({ ...catalog.status(), keepAlive, catalog: catalog.status(), workers: Object.fromEntries([...workers].map(([id, worker]) => [id, worker.status()])) }),
    shutdown: () => { closed = true; for (const worker of [catalog, ...workers.values()]) worker.shutdown(); workers.clear(); workerContextLimits.clear(); workerBuildTemperatures.clear(); workerSteps.clear(); },
  };
}
module.exports = { createOpenCodeWorkers };
