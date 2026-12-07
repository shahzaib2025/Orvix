const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { redactApiKeys } = require('./api-key-check.cjs');
const { resolveAgent } = require('./subagent-registry.cjs');
const { createSubagentStaging } = require('./subagent-staging.cjs');
const { createWorktreeIsolation } = require('./worktree-isolation.cjs');

const TERMINAL = new Set(['completed', 'failed', 'cancelled']);
const ISOLATED_DENIED_TOOLS = new Set([
  'shell', 'run_command', 'run_computer_command', 'verify', 'verify_native', 'preview_server',
]);
const WORKTREE_DENIED_TOOLS = new Set([
  'run_computer_command', 'preview_server',
]);

function short(value, limit = 500) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, limit);
}

function createSubagentManager({
  app,
  runChild,
  cancelChild,
  workspaces,
  lease,
  emit,
  readSession,
  readTaskMemory,
  readTrace,
  forgetTrace,
  swarmBoard,
  onSwarmWorkerSettled,
}) {
  const base = path.join(app.getPath('userData'), 'agent-subagents');
  fs.mkdirSync(base, { recursive: true });
  const staging = createSubagentStaging();
  const worktree = createWorktreeIsolation();
  const jobs = new Map();
  const active = new Set();
  const runningSlots = new Set();
  const slotQueue = [];

  function maxConcurrency() {
    const raw = Number(swarmBoard?.getConfig?.()?.maxConcurrentWorkers);
    return Number.isFinite(raw) ? Math.max(1, Math.min(6, Math.round(raw))) : 3;
  }

  function acquireSlot(id, signal) {
    if (runningSlots.size < maxConcurrency()) {
      runningSlots.add(id);
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      const entry = {
        id,
        resolve: () => {
          signal?.removeEventListener('abort', onAbort);
          runningSlots.add(id);
          resolve();
        },
        reject: error => {
          signal?.removeEventListener('abort', onAbort);
          reject(error);
        },
      };
      const onAbort = () => {
        const idx = slotQueue.indexOf(entry);
        if (idx >= 0) slotQueue.splice(idx, 1);
        reject(new Error('Task cancelled.'));
      };
      if (signal?.aborted) return reject(new Error('Task cancelled.'));
      signal?.addEventListener('abort', onAbort, { once: true });
      slotQueue.push(entry);
    });
  }

  function releaseSlot(id) {
    runningSlots.delete(id);
    while (slotQueue.length > 0 && runningSlots.size < maxConcurrency()) {
      const next = slotQueue.shift();
      if (next) next.resolve();
    }
  }

  function file(id) {
    if (typeof id !== 'string' || !/^sub-[a-f0-9-]{36}$/.test(id)) throw new Error('Invalid subagent session ID.');
    return path.join(base, `${id}.json`);
  }
  function read(id) {
    try {
      const value = JSON.parse(fs.readFileSync(file(id), 'utf8'));
      return value?.version === 1 && value.id === id ? value : null;
    } catch { return null; }
  }
  function write(record) {
    const target = file(record.id);
    const text = redactApiKeys(JSON.stringify({ version: 1, ...record, updatedAt: Date.now() }));
    if (Buffer.byteLength(text) > 2_000_000) throw new Error('Subagent metadata is too large.');
    const temp = `${target}.tmp`;
    fs.writeFileSync(temp, text, { mode: 0o600 });
    fs.renameSync(temp, target);
    return record;
  }
  function partialHandoff(id) {
    const session = readSession?.(id);
    const history = Array.isArray(session?.history) ? session.history : [];
    const lastAssistant = [...history].reverse().find(message =>
      message?.role === 'assistant' && typeof message.content === 'string' && message.content.trim());
    const tools = [];
    for (const message of history.slice(-30)) {
      for (const call of message?.tool_calls ?? []) {
        const name = call?.function?.name ?? call?.name;
        if (name && name !== 'tool') tools.push(String(name));
      }
    }
    const memory = readTaskMemory?.(id);
    const trace = readTrace?.(id);
    const parts = [];
    if (lastAssistant?.content) parts.push(lastAssistant.content.trim().slice(0, 4000));
    if (memory?.lastReply && memory.lastReply.trim() !== (lastAssistant?.content ?? '').trim()) {
      parts.push(memory.lastReply.trim().slice(0, 4000));
    }
    if (!parts.length && typeof trace?.streamText === 'string' && trace.streamText.trim()) {
      parts.push(trace.streamText.trim().slice(0, 4000));
    }
    for (const item of Array.isArray(trace?.activity) ? trace.activity : []) {
      if (item && typeof item === 'object' && item.kind === 'tool' && item.name) tools.push(String(item.name));
    }
    if (tools.length) parts.push(`Recent tools: ${[...new Set(tools)].slice(-10).join(', ')}`);
    if (memory?.recentActions?.length) {
      parts.push(`Recent actions:\n${memory.recentActions.slice(-8).map(action => `- ${action}`).join('\n')}`);
    }
    return parts.join('\n\n').trim().slice(0, 6000);
  }

  function list(parentTaskId) {
    try {
      return fs.readdirSync(base)
        .filter(name => /^sub-[a-f0-9-]{36}\.json$/.test(name))
        .map(name => read(name.slice(0, -5)))
        .filter(item => item?.parentTaskId === parentTaskId)
        .sort((a, b) => (a.startedAt ?? 0) - (b.startedAt ?? 0));
    } catch { return []; }
  }
  function cancelForParent(parentTaskId) {
    for (const item of list(parentTaskId)) {
      if (item.status === 'running' || item.status === 'queued') cancel(item.id);
    }
  }
  function forgetParent(parentTaskId, forgetSession) {
    cancelForParent(parentTaskId);
    for (const item of list(parentTaskId)) {
      try { fs.unlinkSync(file(item.id)); } catch {}
      try { workspaces.forget(item.id); } catch {}
      try { forgetSession?.(item.id); } catch {}
      try { forgetTrace?.(item.id); } catch {}
      void staging.remove(item.id).catch(() => {});
      void worktree.remove(item.id).catch(() => {});
      jobs.delete(item.id);
    }
  }
  function notify(record) {
    try {
      emit?.({
        type: 'subagent',
        phase: 'updated',
        taskId: record.parentTaskId,
        requestId: record.parentRequestId,
        subagent: record,
      });
    } catch {}
  }
  function update(id, patch) {
    const current = read(id);
    if (!current) return null;
    const next = write({ ...current, ...patch, id });
    notify(next);
    return next;
  }

  function isolationMode(agent, input) {
    const raw = String(input.isolation ?? agent.isolation ?? 'shared').trim().toLowerCase();
    const value = raw === 'inherit' ? 'shared' : raw;
    if (!['shared', 'staging', 'share', 'branch'].includes(value)) {
      throw new Error(`Unknown subagent isolation mode "${value}".`);
    }
    return value;
  }

  function isWorktreeMode(mode) {
    return mode === 'branch' || mode === 'share';
  }

  function childAllowTool(agent, isolation) {
    const allow = typeof agent.allowTool === 'function' ? agent.allowTool : () => true;
    if (isolation === 'staging') {
      return name => !ISOLATED_DENIED_TOOLS.has(name) && allow(name);
    }
    if (isWorktreeMode(isolation)) {
      const allowWorktreeShell = swarmBoard?.getConfig?.()?.allowWorktreeShell !== false;
      const blocked = allowWorktreeShell ? WORKTREE_DENIED_TOOLS : ISOLATED_DENIED_TOOLS;
      return name => !blocked.has(name) && allow(name);
    }
    return allow;
  }

  async function openChildWorkspace({ id, agent, title, sourceRoot, isolation }) {
    let opened = null;
    let workspace = sourceRoot || '';
    let stagingRoot = '';
    let originalRoot = '';
    let branchName = '';
    let actualIsolation = isolation;
    try {
      if (isWorktreeMode(isolation)) {
        if (!sourceRoot) throw new Error('Isolated swarm workers require an approved parent workspace.');
        try {
          const wt = await worktree.create(sourceRoot, id, { mode: isolation });
          workspace = wt.root;
          stagingRoot = wt.root;
          originalRoot = wt.sourceRoot;
          branchName = wt.branchName || '';
        } catch {
          // Non-Git repositories or unborn HEAD fall back cleanly to staging directory copies.
          const copy = await staging.create(sourceRoot, id);
          workspace = copy.root;
          stagingRoot = copy.root;
          originalRoot = copy.sourceRoot;
          actualIsolation = 'staging';
        }
      } else if (isolation === 'staging') {
        if (!sourceRoot) throw new Error('Isolated subagents require an approved parent workspace.');
        const copy = await staging.create(sourceRoot, id);
        workspace = copy.root;
        stagingRoot = copy.root;
        originalRoot = copy.sourceRoot;
      }
      if (workspace) {
        opened = await workspaces.open(id, workspace, async () => true);
        if (opened?.declined) throw new Error('The child workspace could not be assigned to the subagent.');
        workspace = opened?.root ?? workspace;
        if (agent.write) lease.acquire(workspace, id, `${agent.label} subagent "${title}"`);
      }
      return { workspace, stagingWorkspace: stagingRoot, sourceWorkspace: originalRoot, branchName, isolation: actualIsolation, opened };
    } catch (error) {
      if (opened) try { workspaces.forget(id); } catch {}
      if (stagingRoot) {
        await worktree.remove(id).catch(() => {});
        await staging.remove(id).catch(() => {});
      }
      throw error;
    }
  }

  async function isolatedPatch(id, current) {
    if (!current?.stagingWorkspace) return {};
    const wt = isWorktreeMode(current.isolation);
    if (!wt && current.isolation !== 'staging') return {};
    try {
      const changes = wt ? await worktree.diff(id) : await staging.diff(id);
      if (!changes.length && !current.swarmMemberName) {
        if (wt) await worktree.remove(id);
        else await staging.remove(id);
        return {
          mergeStatus: 'clean',
          mergeChanges: [],
          stagingWorkspace: '',
          workspace: current.sourceWorkspace || current.workspace,
        };
      }
      return {
        mergeStatus: changes.length ? 'pending' : 'clean',
        mergeChanges: changes.slice(0, 200),
        mergeConflicts: [],
      };
    } catch (error) {
      return {
        mergeStatus: 'pending',
        mergeChanges: [],
        mergeError: short(error instanceof Error ? error.message : String(error), 1000),
      };
    }
  }
  function forkSeedMessages(forkFromTaskId, finalUserContent) {
    const forked = [];
    if (forkFromTaskId) {
      const parentSession = readSession?.(forkFromTaskId);
      const rawHistory = Array.isArray(parentSession?.history) ? parentSession.history : [];
      for (const msg of rawHistory.slice(-24)) {
        if (!msg || (msg.role !== 'user' && msg.role !== 'assistant')) continue;
        if (typeof msg.content === 'string' && msg.content.trim()) {
          forked.push({ role: msg.role, content: msg.content.slice(0, 6000) });
        }
      }
    }
    forked.push({ role: 'user', content: finalUserContent });
    return forked;
  }

  function syncSwarmAfterRun(id, outcome) {
    const current = read(id);
    if (!current?.swarmMemberName || !swarmBoard) return;
    const boardTaskId = current.swarmParentTaskId || current.parentTaskId;
    const isSleep = outcome?.waiting === true;
    const nextState = current.status === 'cancelled'
      ? 'killed'
      : isSleep
        ? 'waiting'
        : current.status === 'failed'
          ? 'stopped'
          : 'waiting';
    swarmBoard.updateMember(boardTaskId, current.swarmMemberName, {
      state: nextState,
      subagentId: id,
      workspacePath: current.workspace || '',
      branchName: current.branchName || '',
      lastSummary: current.summary || '',
      lastError: current.error || null,
    });
    try {
      onSwarmWorkerSettled?.(read(id), outcome);
    } catch {}
  }

  function executeChildRun({
    id, requestId, owner, agent, isolation, modelId, thinkingVariant, temperature,
    messages, goal, childDepth, designProfile, designReviewMode, parentSignal, queueIfBusy,
    swarmMemberName, swarmParentTaskId,
  }) {
    const abortChild = () => cancel(id);
    if (parentSignal?.aborted) abortChild();
    else parentSignal?.addEventListener('abort', abortChild, { once: true });

    const execute = async () => {
      let slotAcquired = false;
      try {
        if (queueIfBusy && runningSlots.size >= maxConcurrency()) {
          update(id, { status: 'queued' });
          await acquireSlot(id, parentSignal);
          slotAcquired = true;
          update(id, { status: 'running', startedAt: Date.now() });
        } else {
          runningSlots.add(id);
          slotAcquired = true;
        }
        const current = read(id);
        if (current?.status === 'cancelled') return current;
        if (swarmMemberName && swarmBoard) {
          swarmBoard.updateMember(swarmParentTaskId, swarmMemberName, { state: 'working', subagentId: id });
        }
        const result = await runChild({
          taskId: id,
          requestId,
          modelId,
          thinkingVariant,
          temperature,
          accessMode: agent.accessMode,
          accessModeVersion: 2,
          designProfile,
          designReviewMode,
          messages,
          goal,
          subagentDepth: childDepth,
          subagentOwner: owner,
          swarmMemberName: swarmMemberName || undefined,
          swarmParentTaskId: swarmParentTaskId || undefined,
          allowTool: childAllowTool(agent, isolation),
        });
        const isolated = await isolatedPatch(id, read(id));
        const completed = update(id, {
          status: result?.stalled ? 'failed' : 'completed',
          completedAt: Date.now(),
          summary: short(result?.text || 'Child session completed without a text summary.', 4000),
          partial: false,
          error: result?.stalled ? short(result.stopReason || 'Subagent stopped without progress.', 1000) : null,
          usage: result?.usage ?? null,
          writeLease: 'none',
          ...isolated,
          changes: Array.isArray(result?.changes) ? result.changes.slice(0, 40).map(item => ({
            path: short(item.path, 500), kind: short(item.kind, 40),
            added: Number(item.added) || 0, deleted: Number(item.deleted) || 0,
          })) : [],
        });
        syncSwarmAfterRun(id, result);
        return { ...completed, result };
      } catch (error) {
        const current = read(id);
        if (current?.status === 'cancelled') {
          syncSwarmAfterRun(id);
          return current;
        }
        const partial = partialHandoff(id);
        const isolated = await isolatedPatch(id, current);
        const failed = update(id, {
          status: 'failed',
          completedAt: Date.now(),
          error: short(error instanceof Error ? error.message : String(error), 2000),
          summary: partial,
          partial: Boolean(partial),
          writeLease: 'none',
          ...isolated,
        });
        syncSwarmAfterRun(id);
        return failed;
      } finally {
        parentSignal?.removeEventListener('abort', abortChild);
        if (slotAcquired) releaseSlot(id);
        active.delete(id);
        lease.release(owner);
        jobs.delete(id);
      }
    };

    const promise = execute();
    jobs.set(id, promise);
    return promise;
  }

  async function spawn(input) {
    if (input.parentAccessMode !== 'Full access') {
      throw new Error('Subagents require the parent session to use Full access.');
    }
    const parentDepth = Number(input.parentDepth ?? 0);
    const maxDepth = input.swarmMemberName ? 2 : 1;
    const childDepth = parentDepth + 1;
    if (childDepth > maxDepth) {
      throw new Error(`Maximum agent spawn depth (${maxDepth}) reached.`);
    }
    const agent = resolveAgent(input.agent);
    const parentRoots = workspaces.list(input.parentTaskId);
    const sourceRoot = input.workspace
      ? workspaces.assert(input.parentTaskId, input.workspace)
      : parentRoots[0] ?? null;
    const title = short(input.description || input.prompt, 120);
    if (!title) throw new Error('A short subagent description is required.');
    if (!String(input.prompt ?? '').trim()) throw new Error('A complete subagent prompt is required.');
    const requestedIsolation = isolationMode(agent, input);
    const modelId = input.explicitModelId ?? agent.modelId ?? input.modelId;
    const thinkingVariant = input.thinkingVariant ?? agent.thinkingVariant ?? null;
    const temperature = Number.isFinite(agent.temperature) ? agent.temperature : input.temperature;
    const childPrompt = [agent.systemPrompt, String(input.prompt).trim()].filter(Boolean).join('\n\n---\n\n');
    const messages = forkSeedMessages(input.forkFromTaskId, childPrompt);

    const id = `sub-${crypto.randomUUID()}`;
    const requestId = `turn-${crypto.randomUUID()}`;
    const owner = id;
    const prepared = await openChildWorkspace({
      id, agent, title, sourceRoot, isolation: requestedIsolation,
    });
    const childWorkspace = prepared.workspace;
    const isolation = prepared.isolation;

    const record = write({
      version: 1,
      id,
      parentTaskId: input.parentTaskId,
      parentRequestId: input.parentRequestId,
      agentId: agent.id,
      agentLabel: agent.label,
      agentColor: agent.color ?? null,
      title,
      description: short(input.description || input.prompt, 500),
      status: input.queueIfBusy && runningSlots.size >= maxConcurrency() ? 'queued' : 'running',
      accessMode: agent.accessMode,
      modelId: modelId ?? null,
      thinkingVariant,
      temperature: Number.isFinite(temperature) ? temperature : null,
      workspace: childWorkspace,
      sourceWorkspace: prepared.sourceWorkspace,
      stagingWorkspace: prepared.stagingWorkspace,
      branchName: prepared.branchName || '',
      isolation,
      mergeStatus: (isolation === 'staging' || isWorktreeMode(isolation)) ? 'pending' : null,
      mergeChanges: [],
      mergeConflicts: [],
      writeLease: agent.write && childWorkspace ? 'held' : 'none',
      swarmMemberName: input.swarmMemberName || null,
      swarmParentTaskId: input.swarmParentTaskId || input.parentTaskId,
      spawnedByName: input.spawnedByName || null,
      subagentDepth: childDepth,
      startedAt: Date.now(),
      completedAt: null,
      summary: '',
      partial: false,
      error: null,
      usage: null,
      changes: [],
      sessionId: id,
      requestId,
      background: input.background === true,
    });
    active.add(id);
    notify(record);

    const promise = executeChildRun({
      id,
      requestId,
      owner,
      agent,
      isolation,
      modelId,
      thinkingVariant,
      temperature,
      messages,
      goal: childPrompt,
      childDepth,
      designProfile: input.designProfile,
      designReviewMode: input.designReviewMode,
      parentSignal: input.parentSignal,
      queueIfBusy: input.queueIfBusy === true,
      swarmMemberName: input.swarmMemberName || null,
      swarmParentTaskId: input.swarmParentTaskId || input.parentTaskId,
    });

    if (input.background === true) {
      promise.catch(() => {});
      return {
        status: record.status,
        session_id: id,
        agent: agent.id,
        workspace: record.workspace,
        source_workspace: record.sourceWorkspace,
        staging_workspace: record.stagingWorkspace,
        branch: record.branchName || undefined,
        isolation,
        message: (isolation === 'staging' || isWorktreeMode(isolation))
          ? `The worker started in an isolated ${isWorktreeMode(isolation) ? 'worktree' : 'staging copy'}. Continue independent work; merge its result after its handoff.`
          : 'The subagent started. Continue independent work; the parent will wait for its handoff before the final report.',
      };
    }
    const finished = await promise;
    return {
      status: finished?.status ?? 'failed',
      session_id: id,
      agent: agent.id,
      workspace: finished?.workspace ?? record.workspace,
      source_workspace: finished?.sourceWorkspace ?? record.sourceWorkspace,
      staging_workspace: finished?.stagingWorkspace ?? record.stagingWorkspace,
      branch: finished?.branchName || undefined,
      isolation,
      merge_status: finished?.mergeStatus ?? null,
      summary: finished?.summary ?? '',
      error: finished?.error ?? null,
      files: (finished?.changes ?? []).map(item => item.path),
      usage: finished?.usage ?? null,
      message: (isolation === 'staging' || isWorktreeMode(isolation))
        ? 'Subagent finished. Its isolated changes are ready; call merge_subagent with this session_id to merge them.'
        : 'Subagent finished. Combine this handoff with the parent work in the final report.',
    };
  }
  function cancel(id) {
    const record = read(id);
    if (!record) throw new Error('Unknown subagent session.');
    const partial = partialHandoff(id);
    cancelChild?.(id, 'subagent cancelled');
    const updated = update(id, {
      status: 'cancelled',
      completedAt: Date.now(),
      writeLease: 'none',
      summary: partial,
      partial: Boolean(partial),
      error: partial
        ? 'The child was stopped before its final handoff. This is a partial handoff; the full transcript is still available.'
        : 'The child was cancelled before it returned a final handoff. Its transcript is still available.',
    });
    if (updated?.swarmMemberName && swarmBoard) {
      const boardTaskId = updated.swarmParentTaskId || updated.parentTaskId;
      swarmBoard.updateMember(boardTaskId, updated.swarmMemberName, {
        state: 'killed',
        lastSummary: updated.summary || '',
        lastError: updated.error || null,
      });
      try {
        onSwarmWorkerSettled?.(read(id), { waiting: false, cancelled: true });
      } catch {}
    }
    return read(id);
  }

  async function cleanup(id) {
    const record = read(id);
    if (record && (record.status === 'running' || record.status === 'queued')) {
      cancel(id);
      await wait(id).catch(() => {});
    }
    try { workspaces.forget(id); } catch {}
    await worktree.remove(id).catch(() => {});
    await staging.remove(id).catch(() => {});
    return read(id);
  }

  async function merge(id) {
    const record = read(id);
    if (!record) throw new Error('Unknown subagent session.');
    const isolatedWt = isWorktreeMode(record.isolation);
    if (record.isolation !== 'staging' && !isolatedWt) {
      throw new Error('This child has no isolated staging or worktree workspace to merge.');
    }
    if (record.status === 'running' || record.status === 'queued') throw new Error('Wait for the child to finish before merging.');
    if (!record.stagingWorkspace) {
      return {
        record,
        merge: { status: 'no_changes', changes: [] },
      };
    }
    const sourceRoot = record.sourceWorkspace || '';
    const mergeOwner = `merge:${id}`;
    if (sourceRoot) lease.acquire(sourceRoot, mergeOwner, `Merge for subagent "${record.title}"`);
    let result;
    try {
      result = isolatedWt ? await worktree.merge(id) : await staging.merge(id);
    } finally {
      lease.release(mergeOwner);
    }
    let patch;
    if (result.status === 'merged' || result.status === 'no_changes') {
      patch = {
        mergeStatus: result.status,
        mergeChanges: result.changes ?? [],
        mergeConflicts: [],
        stagingWorkspace: '',
        branchName: '',
        workspace: record.sourceWorkspace || record.workspace,
      };
    } else if (result.status === 'conflict') {
      patch = {
        mergeStatus: 'conflict',
        mergeChanges: result.changes ?? [],
        mergeConflicts: result.conflicts ?? [],
      };
    } else {
      patch = {
        mergeStatus: 'pending',
        mergeError: short(result.error || 'The isolated changes could not be merged.', 1000),
      };
    }
    return { record: update(id, patch), merge: result };
  }

  function switchModel(id, modelId, thinkingVariant = null) {
    const current = read(id);
    if (!current) throw new Error('Unknown subagent session.');
    if (current.status === 'running' || current.status === 'queued') {
      throw new Error('Cannot switch model while worker is actively running. Wait until it sleeps.');
    }
    const updated = update(id, {
      modelId: modelId ?? null,
      ...(thinkingVariant !== undefined ? { thinkingVariant } : {}),
    });
    if (updated?.swarmMemberName && swarmBoard) {
      swarmBoard.updateMember(updated.parentTaskId, updated.swarmMemberName, {
        modelId: updated.modelId,
        thinkingVariant: updated.thinkingVariant ?? null,
      });
    }
    return updated;
  }

  async function resume(id, prompt, options = {}) {
    const current = read(id);
    if (!current) throw new Error('Unknown subagent session.');
    if (current.status === 'running' || current.status === 'queued') {
      throw new Error('This child is already running.');
    }
    const agent = resolveAgent(current.agentId);
    const owner = id;
    let isolation = current.isolation || 'shared';
    let sourceWorkspace = String(current.sourceWorkspace ?? '');
    let stagingWorkspace = String(current.stagingWorkspace ?? '');
    let workspace = String(current.workspace ?? '');
    let branchName = String(current.branchName ?? '');
    let opened = null;
    let createdIsolation = false;
    try {
      if (isWorktreeMode(isolation)) {
        if (!worktree.exists(id)) {
          if (!sourceWorkspace) throw new Error('The isolated source workspace is missing; resume the parent task first.');
          try {
            const wt = await worktree.create(sourceWorkspace, id, { mode: isolation });
            workspace = wt.root;
            sourceWorkspace = wt.sourceRoot;
            stagingWorkspace = wt.root;
            branchName = wt.branchName || '';
            createdIsolation = true;
          } catch {
            const copy = await staging.create(sourceWorkspace, id);
            workspace = copy.root;
            sourceWorkspace = copy.sourceRoot;
            stagingWorkspace = copy.root;
            isolation = 'staging';
            createdIsolation = true;
          }
        } else {
          workspace = stagingWorkspace || workspace;
        }
      } else if (isolation === 'staging') {
        if (!staging.exists(id)) {
          if (!sourceWorkspace) throw new Error('The isolated source workspace is missing; resume the parent task first.');
          const copy = await staging.create(sourceWorkspace, id);
          workspace = copy.root;
          sourceWorkspace = copy.sourceRoot;
          stagingWorkspace = copy.root;
          createdIsolation = true;
        } else {
          workspace = stagingWorkspace || workspace;
        }
      }
      if (workspace) {
        opened = await workspaces.open(id, workspace, async () => true);
        if (opened?.declined) throw new Error('The child workspace could not be reopened.');
        workspace = opened?.root ?? workspace;
        if (agent.write) lease.acquire(workspace, owner, `${agent.label} subagent "${current.title}"`);
      }
    } catch (error) {
      if (opened) try { workspaces.forget(id); } catch {}
      if (createdIsolation) {
        await worktree.remove(id).catch(() => {});
        await staging.remove(id).catch(() => {});
      }
      throw error;
    }
    const requestId = `turn-${crypto.randomUUID()}`;
    const startedAt = Date.now();
    const record = update(id, {
      status: options.queueIfBusy && runningSlots.size >= maxConcurrency() ? 'queued' : 'running',
      requestId,
      startedAt,
      completedAt: null,
      summary: '',
      partial: false,
      error: null,
      usage: null,
      changes: [],
      isolation,
      sourceWorkspace,
      stagingWorkspace,
      branchName,
      mergeStatus: (isolation === 'staging' || isWorktreeMode(isolation)) ? 'pending' : null,
      mergeChanges: [],
      mergeConflicts: [],
      writeLease: agent.write && workspace ? 'held' : 'none',
      workspace,
    });
    active.add(id);
    const body = String(prompt || '').trim() ||
      'Continue from the saved session. Complete the original task and return the final handoff.';
    const content = [agent.systemPrompt, body].filter(Boolean).join('\n\n---\n\n');
    const promise = executeChildRun({
      id,
      requestId,
      owner,
      agent,
      isolation,
      modelId: current.modelId,
      thinkingVariant: current.thinkingVariant ?? null,
      temperature: current.temperature,
      messages: [{ role: 'user', content }],
      goal: String(prompt || current.description || current.title).trim(),
      childDepth: current.subagentDepth ?? 1,
      parentSignal: options.parentSignal,
      queueIfBusy: options.queueIfBusy === true,
      swarmMemberName: current.swarmMemberName || null,
      swarmParentTaskId: current.parentTaskId,
    });
    promise.catch(() => {});
    return record;
  }

  async function wait(id) {
    const job = jobs.get(id);
    if (job) await job;
    return read(id);
  }

  // A renderer/main crash cannot keep a child run alive. Preserve its saved
  // session and trace, mark the interrupted run resumable, and release any
  // on-disk metadata that still says it is running.
  function recoverInterruptedRuns() {
    try {
      for (const name of fs.readdirSync(base)) {
        if (!/^sub-[a-f0-9-]{36}\.json$/.test(name)) continue;
        const id = name.slice(0, -5);
        const record = read(id);
        if (!record || (record.status !== 'running' && record.status !== 'queued')) continue;
        const partial = partialHandoff(id);
        write({
          ...record,
          status: 'failed',
          completedAt: Date.now(),
          summary: partial || record.summary || '',
          partial: Boolean(partial),
          error: 'Orvix closed while this child was running. Resume it to continue from its saved session.',
          writeLease: 'none',
        });
      }
    } catch (error) {
      console.warn('[Orvix agent] Could not recover interrupted child runs:', error?.message || error);
    }
  }
  recoverInterruptedRuns();

  return {
    spawn, cancel, cancelForParent, cleanup, wait, resume, merge, switchModel,
    read, list, forgetParent, activeCount: () => active.size, runningCount: () => runningSlots.size,
  };
}

module.exports = { createSubagentManager };
