const http = require('node:http');
const https = require('node:https');

function registerAgentIpcHandlers({
  ipcMain,
  dialog,
  fs,
  path,
  baseDir,
  requireMainWindow,
  getMainWindow,
  runAgentRequest,
  getAgentEngine,
  getTaskStore,
  getOpenCodeHeadless,
  getAgentNotifications,
  deletingAgentTasks,
  syncPetAgentState,
  logTime,
}) {
  const requireSubagentRecord = (event, taskId, childId) => {
    requireMainWindow(event);
    const engine = getAgentEngine();
    const record = engine.subagents.read(childId);
    if (!record || record.parentTaskId !== taskId) {
      throw new Error('Unknown subagent session.');
    }
    return { engine, record };
  };

  ipcMain.handle('orvix:agent-run', async (event, input) => {
    requireMainWindow(event);
    return runAgentRequest(input, { source: 'desktop' });
  });

  ipcMain.handle('orvix:agent-compact', async (event, input) => {
    requireMainWindow(event);
    const taskStore = getTaskStore();
    if (deletingAgentTasks.has(input?.taskId) || taskStore.isDeleted(input?.taskId)) {
      return { ok: false, error: 'This chat is being deleted or has already been deleted.' };
    }
    try {
      const result = await getAgentEngine().compact(input);
      return { ok: true, result };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.on('orvix:agent-cancel', (event, taskId, source = 'unknown') => {
    requireMainWindow(event);
    // Cancel before logging: a logging failure must never block a user stop.
    getAgentEngine().cancel(taskId);
    syncPetAgentState();
    try { console.log(`[${logTime()}] [Orvix Agent] Cancel request received`, { taskId, source }); } catch {}
  });

  ipcMain.on('orvix:agent-command-cancel', (event, taskId, callId, url) => {
    requireMainWindow(event);
    getAgentEngine()?.cancelCommand?.(taskId, callId, url);
  });

  ipcMain.handle('orvix:get-active-background-processes', (event, taskId) => {
    requireMainWindow(event);
    return getAgentEngine()?.getActiveProcesses?.(taskId) ?? [];
  });

  ipcMain.handle('orvix:check-server-url', async (event, url, timeoutMs = 2500) => {
    requireMainWindow(event);
    if (!url || typeof url !== 'string' || !/^https?:\/\//i.test(url)) return false;
    return new Promise(resolve => {
      try {
        const parsed = new URL(url);
        const httpModule = parsed.protocol === 'https:' ? https : http;
        const clampedTimeout = Math.max(500, Math.min(timeoutMs, 10000));
        const requestOpts = (method) => ({
          hostname: parsed.hostname,
          port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
          path: parsed.pathname || '/',
          method,
          timeout: clampedTimeout,
        });
        const req = httpModule.request(requestOpts('HEAD'), res => {
          resolve(res.statusCode >= 200 && res.statusCode < 500);
        });
        req.on('timeout', () => { req.destroy(); resolve(false); });
        req.on('error', () => {
          try {
            const getReq = httpModule.request(requestOpts('GET'), res => {
              getReq.destroy();
              resolve(res.statusCode >= 200 && res.statusCode < 500);
            });
            getReq.on('timeout', () => { getReq.destroy(); resolve(false); });
            getReq.on('error', () => resolve(false));
            getReq.end();
          } catch {
            resolve(false);
          }
        });
        req.end();
      } catch {
        resolve(false);
      }
    });
  });

  ipcMain.handle('orvix:agent-steer', (event, taskId, text) => { requireMainWindow(event); return getAgentEngine().steer(taskId, text); });
  ipcMain.handle('orvix:agent-approve', (event, approvalId, accepted) => { requireMainWindow(event); return getAgentEngine().decide(approvalId, accepted); });
  ipcMain.handle('orvix:agent-approval-diff', (event, approvalId, file) => { requireMainWindow(event); return getAgentEngine().approvalDiff(approvalId, file); });
  ipcMain.handle('orvix:agent-changes', (event, taskId) => { requireMainWindow(event); return getAgentEngine().changes.list(taskId); });
  ipcMain.handle('orvix:agent-workspaces', (event, taskId) => { requireMainWindow(event); return getAgentEngine().workspaces.list(taskId); });

  ipcMain.handle('orvix:agent-choose-workspace', async (event, taskId) => {
    requireMainWindow(event);
    const mainWindow = getMainWindow();
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Select Project Workspace',
      properties: ['openDirectory'],
      defaultPath: process.cwd(),
    });
    if (result.canceled || !result.filePaths?.[0]) return null;
    const targetDir = result.filePaths[0];
    const engine = getAgentEngine();
    try {
      const opened = await engine.workspaces.open(taskId, targetDir, async () => true);
      mainWindow?.webContents.send('orvix:agent-event', { taskId, type: 'workspaces', roots: engine.workspaces.list(taskId) });
      return { success: true, root: opened.root, roots: engine.workspaces.list(taskId) };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('orvix:agent-workspace-files', (event, taskId, root) => { requireMainWindow(event); return getAgentEngine().workspaceBrowser.list(taskId, root); });
  ipcMain.handle('orvix:agent-workspace-file', (event, taskId, file) => { requireMainWindow(event); return getAgentEngine().workspaceBrowser.read(taskId, file); });
  ipcMain.handle('orvix:agent-pending-approval', (event, taskId) => { requireMainWindow(event); return getAgentEngine().pendingApproval(taskId); });
  ipcMain.handle('orvix:agent-scorecard', (event, taskId) => { requireMainWindow(event); return getAgentEngine().runState.scorecard(taskId); });
  ipcMain.handle('orvix:agent-run-state', (event, taskId, requestId) => { requireMainWindow(event); return getAgentEngine().runState.latest(taskId, requestId); });
  ipcMain.handle('orvix:agent-checkpoint', (event, taskId) => { requireMainWindow(event); return getAgentEngine().journal.metadata(taskId); });
  ipcMain.handle('orvix:agent-subagents', (event, taskId) => { requireMainWindow(event); return getAgentEngine().subagents.list(taskId); });
  ipcMain.handle('orvix:agent-subagent-profiles', event => { requireMainWindow(event); return getAgentEngine().subagentProfiles.list(); });
  ipcMain.handle('orvix:agent-subagent-profile-save', (event, input) => { requireMainWindow(event); return getAgentEngine().subagentProfiles.save(input); });
  ipcMain.handle('orvix:agent-subagent-profile-delete', (event, id) => { requireMainWindow(event); return getAgentEngine().subagentProfiles.remove(id); });

  ipcMain.handle('orvix:agent-subagent-session', (event, taskId, childId) => {
    const { engine, record } = requireSubagentRecord(event, taskId, childId);
    return {
      record,
      session: engine.sessions.read(childId),
      trace: engine.subagentTrace.read(childId),
    };
  });
  ipcMain.handle('orvix:agent-subagent-cancel', (event, taskId, childId) => {
    const { engine } = requireSubagentRecord(event, taskId, childId);
    return engine.subagents.cancel(childId);
  });
  ipcMain.handle('orvix:agent-subagent-resume', (event, taskId, childId, prompt) => {
    const { engine } = requireSubagentRecord(event, taskId, childId);
    return engine.subagents.resume(childId, typeof prompt === 'string' ? prompt : '');
  });
  ipcMain.handle('orvix:agent-subagent-merge', (event, taskId, childId) => {
    const { engine } = requireSubagentRecord(event, taskId, childId);
    return engine.subagents.merge(childId);
  });
  ipcMain.handle('orvix:agent-swarm-board', (event, taskId) => {
    requireMainWindow(event);
    const engine = getAgentEngine();
    engine.swarmCoordinator.reconcileWorkerStates(taskId);
    return engine.swarmBoard.snapshot(taskId);
  });
  ipcMain.handle('orvix:agent-swarm-post', (event, taskId, message) => {
    requireMainWindow(event);
    return getAgentEngine().swarmCoordinator.postFromUser(taskId, message);
  });
  ipcMain.handle('orvix:agent-swarm-worker-action', (event, taskId, name, action, payload) => {
    requireMainWindow(event);
    return getAgentEngine().swarmCoordinator.workerAction(taskId, name, action, payload ?? {});
  });
  ipcMain.handle('orvix:agent-swarm-config-get', event => {
    requireMainWindow(event);
    return getAgentEngine().swarmBoard.getConfig();
  });
  ipcMain.handle('orvix:agent-swarm-config-save', (event, patch) => {
    requireMainWindow(event);
    return getAgentEngine().swarmBoard.saveConfig(patch);
  });

  ipcMain.handle('orvix:agent-question', (event, taskId, requestId) => { requireMainWindow(event); return getAgentEngine().pendingQuestion(taskId, requestId); });
  ipcMain.handle('orvix:agent-answer-question', (event, questionId, answer) => { requireMainWindow(event); return getAgentEngine().answerQuestion(questionId, answer); });

  ipcMain.handle('orvix:agent-review-image', (event, taskId, requestId, imageId) => {
    requireMainWindow(event);
    const taskStore = getTaskStore();
    if (deletingAgentTasks.has(taskId) || taskStore.isDeleted(taskId)) throw new Error('This Agent task is no longer available.');
    const savedTask = (taskStore.getTask ? taskStore.getTask(taskId) : null) || taskStore.read().find(task => task.id === taskId);
    const savedTurn = savedTask?.turns?.find(turn => turn.id === requestId);
    const savedActivityAllowsImage = savedTurn?.activity?.some(item => item && typeof item === 'object'
      && Array.isArray(item.reviewImages)
      && item.reviewImages.some(image => image?.id === imageId)) === true;
    return getAgentEngine().imageStore.readReviewImage(taskId, requestId, imageId, savedActivityAllowsImage);
  });

  ipcMain.handle('orvix:agent-task-memory', (event, taskId) => {
    requireMainWindow(event);
    const engine = getAgentEngine();
    const memory = engine.taskMemory.read(taskId);
    return memory?.status === 'running' && !engine.isRunning(taskId)
      ? { ...memory, status: 'stopped', stopReason: 'The previous run ended before a final result was saved.' }
      : memory;
  });

  ipcMain.handle('orvix:agent-execution', (event, taskId, requestId, refresh) => { requireMainWindow(event); return getAgentEngine().getExecution(taskId, requestId, { refresh: refresh === true }); });
  ipcMain.handle('orvix:agent-evidence-list', (event, taskId, requestId, offset) => { requireMainWindow(event); return getAgentEngine().evidence.list(taskId, requestId, offset); });
  ipcMain.handle('orvix:agent-evidence-read', (event, taskId, requestId, id, offset) => { requireMainWindow(event); return getAgentEngine().evidence.read(taskId, requestId, id, offset); });
  ipcMain.handle('orvix:agent-sandbox-status', event => { requireMainWindow(event); return getAgentEngine().sandbox.status(); });
  ipcMain.handle('orvix:agent-diff', (event, taskId, file) => { requireMainWindow(event); return getAgentEngine().changes.diff(taskId, file); });
  ipcMain.handle('orvix:agent-turn-report', (event, taskId, requestId) => { requireMainWindow(event); return getAgentEngine().turnReports.report(taskId, requestId); });
  ipcMain.handle('orvix:agent-turn-diff', (event, taskId, requestId, file) => { requireMainWindow(event); return getAgentEngine().turnReports.diff(taskId, requestId, file); });

  ipcMain.handle('orvix:agent-restore', (event, taskId, file) => {
    requireMainWindow(event);
    const engine = getAgentEngine();
    if (engine.isRunning(taskId)) throw new Error('Stop the agent before restoring changes.');
    return file ? engine.changes.restore(taskId, file) : engine.changes.restoreAll(taskId);
  });

  ipcMain.handle('orvix:agent-checkpoints', (event, taskId) => { requireMainWindow(event); return getAgentEngine().changes.listCheckpoints(taskId); });
  ipcMain.handle('orvix:agent-preview-checkpoint-rollback', (event, taskId, checkpointId) => {
    requireMainWindow(event);
    return getAgentEngine().changes.previewCheckpointRollback(taskId, checkpointId);
  });
  ipcMain.handle('orvix:agent-create-checkpoint', (event, taskId, label) => {
    requireMainWindow(event);
    const safeLabel = typeof label === 'string' && label.trim() ? label.trim().slice(0, 80) : 'Manual checkpoint';
    return getAgentEngine().changes.createCheckpoint(taskId, safeLabel);
  });
  ipcMain.handle('orvix:agent-rollback-checkpoint', async (event, taskId, checkpointId) => {
    requireMainWindow(event);
    const engine = getAgentEngine();
    if (engine.isRunning(taskId)) throw new Error('Stop the agent before rolling back to a checkpoint.');
    return engine.changes.rollbackToCheckpoint(taskId, checkpointId);
  });

  ipcMain.handle('orvix:agent-forget', (event, taskId) => {
    requireMainWindow(event);
    require('./durable-store.cjs').validId(taskId);
    const engine = getAgentEngine();
    if (engine.isRunning(taskId) || deletingAgentTasks.has(taskId)) throw new Error('Stop the agent before deleting its records.');
    deletingAgentTasks.add(taskId);
    // Deletion is a background cleanup. Hide the session immediately and let the
    // main process remove evidence, changes and SQLite rows without blocking IPC.
    setImmediate(async () => {
      const taskStore = getTaskStore();
      const openCodeHeadless = getOpenCodeHeadless();
      try {
        try { taskStore.forget(taskId); } catch (error) { console.warn('[Orvix] Task-store cleanup failed:', error?.message || error); }
        try { await openCodeHeadless?.forget(taskId); } catch (error) { console.warn('[Orvix] Worker cleanup failed:', error?.message || error); }
        try { engine.stopTaskServers?.(taskId); } catch {}
        for (const forget of [
          () => engine.runState.forget(taskId),
          () => engine.evidence.forget(taskId),
          () => engine.execution.forget(taskId),
          () => engine.changes.forget(taskId),
          () => engine.turnReports.forget(taskId),
          () => engine.workspaces.forget(taskId),
          () => engine.journal.forget(taskId),
          () => engine.sessions?.forget(taskId),
          () => engine.subagents?.forgetParent(taskId, childId => engine.sessions?.forget(childId)),
          () => engine.taskMemory.forget(taskId),
          () => engine.imageStore.forget(taskId),
        ]) {
          try { forget(); } catch (error) { console.warn('[Orvix] Session cleanup step failed:', error?.message || error); }
        }
      } finally {
        deletingAgentTasks.delete(taskId);
      }
    });
    return { accepted: true };
  });

  ipcMain.handle('orvix:ack-clip', (event, file) => {
    requireMainWindow(event);
    if (typeof file !== 'string' || !/^ack-[a-f0-9]{12}(?:-\d+)?\.b64$/.test(file)) throw new Error('Invalid acknowledgment clip.');
    return fs.readFileSync(path.join(baseDir, '..', 'dist', 'audio', 'ack', file), 'utf8');
  });

  ipcMain.handle('orvix:agent-tasks-read', event => { requireMainWindow(event); return getAgentEngine().reconcileTasks(getTaskStore().read()); });
  ipcMain.handle('orvix:agent-task-headers-read', event => { requireMainWindow(event); const taskStore = getTaskStore(); return taskStore?.getTaskHeaders ? taskStore.getTaskHeaders() : []; });
  ipcMain.handle('orvix:agent-task-turns-read', (event, taskId, offset, limit) => {
    requireMainWindow(event);
    const taskStore = getTaskStore();
    if (!taskId || typeof taskId !== 'string' || taskStore.isDeleted(taskId)) return [];
    return taskStore?.getTaskTurns ? taskStore.getTaskTurns(taskId, Number(offset) || 0, Number(limit) || 10) : [];
  });
  ipcMain.handle('orvix:agent-tool-output-read', (event, taskId, turnId, activityId) => {
    requireMainWindow(event);
    if (!taskId || !turnId || !activityId) return null;
    const taskStore = getTaskStore();
    return taskStore?.getToolOutput ? taskStore.getToolOutput(taskId, turnId, activityId) : null;
  });

  ipcMain.handle('orvix:agent-notifications-read', event => { requireMainWindow(event); return getAgentNotifications()?.list() ?? { items: [], storageError: null }; });
  ipcMain.handle('orvix:agent-notifications-mark-read', (event, id) => { requireMainWindow(event); return getAgentNotifications()?.markRead(id) ?? false; });
  ipcMain.handle('orvix:agent-notifications-mark-all-read', event => { requireMainWindow(event); return getAgentNotifications()?.markAllRead() ?? { items: [], storageError: null }; });
  ipcMain.handle('orvix:agent-tasks-write', (event, tasks) => { requireMainWindow(event); return getTaskStore().write(tasks); });
  ipcMain.handle('orvix:agent-skill-read', (event, id) => {
    requireMainWindow(event);
    return require('./skill-library.cjs').readSkill(id);
  });
  ipcMain.handle('orvix:agent-task-update', (event, taskId, task) => {
    requireMainWindow(event);
    const hasPendingTurn = Array.isArray(task?.turns) && task.turns.some(turn => turn?.status === 'pending');
    return getTaskStore().updateTask(taskId, task, { deferMirror: hasPendingTurn });
  });
}

module.exports = {
  registerAgentIpcHandlers,
};
