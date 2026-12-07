const { resolveAgent, listSwarmRoles } = require('./subagent-registry.cjs');
const { validateWorkerName } = require('./swarm-board.cjs');

/**
 * Coordinates Swarm Agent creation, reactive @mention wakeups, model hot-swapping,
 * concurrency scheduling, and user/UI actions over `swarmBoard` + `subagentManager`.
 */
function createSwarmCoordinator({ swarmBoard, subagentManager, listModels, emit, onWakeCoordinator }) {
  const coordinatorWaiters = new Map();
  const settledHandled = new Set();

  function notifyCoordinator(taskId) {
    const set = coordinatorWaiters.get(taskId);
    if (!set) return;
    for (const entry of [...set]) {
      entry.resolve();
    }
  }

  function hasActiveWorkers(taskId) {
    const board = swarmBoard.read(taskId);
    if (!board) return false;
    return Object.values(board.members ?? {}).some(member => {
      if (member.state === 'killed') return false;
      if (member.state === 'working') return true;
      const rec = member.subagentId ? subagentManager.read(member.subagentId) : null;
      return rec && (rec.status === 'running' || rec.status === 'queued');
    });
  }

  function reconcileWorkerStates(taskId) {
    const board = swarmBoard.read(taskId);
    if (!board) return board;
    let updated = board;
    for (const [name, member] of Object.entries(board.members ?? {})) {
      if (member.state === 'killed') continue;
      const rec = member.subagentId ? subagentManager.read(member.subagentId) : null;
      if (!rec) continue;
      const desired = rec.status === 'running' || rec.status === 'queued'
        ? 'working'
        : rec.status === 'cancelled'
          ? 'killed'
          : rec.status === 'failed'
            ? 'stopped'
            : 'waiting';
      if (member.state !== desired || member.lastSummary !== (rec.summary || '') || member.lastError !== (rec.error || null)) {
        const res = swarmBoard.updateMember(taskId, name, {
          state: desired,
          lastSummary: rec.summary || member.lastSummary || '',
          lastError: rec.error || null,
          workspacePath: rec.workspace || member.workspacePath || '',
          branchName: rec.branchName || member.branchName || '',
        });
        if (res?.board) updated = res.board;
      }
    }
    return updated;
  }

  function waitForCoordinatorEvent(taskId, signal) {
    reconcileWorkerStates(taskId);
    if (swarmBoard.read(taskId)?.coordinator?.mailbox?.length) return Promise.resolve();
    if (!hasActiveWorkers(taskId)) return Promise.resolve();

    return new Promise((resolve, reject) => {
      let set = coordinatorWaiters.get(taskId);
      if (!set) {
        set = new Set();
        coordinatorWaiters.set(taskId, set);
      }
      const cleanup = () => {
        clearInterval(pollTimer);
        signal?.removeEventListener('abort', onAbort);
        set.delete(entry);
        if (set.size === 0) coordinatorWaiters.delete(taskId);
      };
      const entry = {
        resolve: () => {
          cleanup();
          resolve();
        },
      };
      const onAbort = () => {
        cleanup();
        reject(new Error('Task cancelled.'));
      };
      if (signal?.aborted) {
        cleanup();
        return reject(new Error('Task cancelled.'));
      }
      const pollTimer = setInterval(() => {
        reconcileWorkerStates(taskId);
        if (swarmBoard.read(taskId)?.coordinator?.mailbox?.length || !hasActiveWorkers(taskId)) {
          entry.resolve();
        }
      }, 1500);
      signal?.addEventListener('abort', onAbort, { once: true });
      set.add(entry);
    });
  }

  function formatMailboxDigest(taskId, items, board) {
    const lines = [];
    if (items.length) {
      lines.push('New Swarm Board messages addressed to you:');
      for (const item of items) {
        lines.push(`\n- **@${item.from}** (seq #${item.seq}):\n${item.body}`);
      }
    }
    if (board) {
      const summaryLines = Object.values(board.members ?? {}).map(m => {
        const rec = m.subagentId ? subagentManager.read(m.subagentId) : null;
        const mergeNote = rec?.isolation && rec.isolation !== 'shared' && rec.mergeStatus
          ? ` | merge: ${rec.mergeStatus}${rec.mergeChanges?.length ? ` (${rec.mergeChanges.length} files)` : ''}`
          : '';
        const sessionNote = rec?.id ? ` | session_id: ${rec.id}` : '';
        const tail = m.lastError
          ? ` | error: ${m.lastError}`
          : m.lastSummary
            ? ` | summary: ${m.lastSummary.slice(0, 360)}`
            : '';
        return `- @${m.name} [${m.role}]: state=${m.state}${mergeNote}${sessionNote}${tail}`;
      });
      if (summaryLines.length) {
        lines.push('\nCurrent Swarm Roster:');
        lines.push(...summaryLines);
      }
    }
    return lines.join('\n').trim();
  }

  function wakeWorker(taskId, memberName, { parentSignal } = {}) {
    const board = swarmBoard.read(taskId);
    const member = board?.members?.[memberName];
    if (!member || member.state === 'killed' || !member.subagentId) return null;
    const rec = subagentManager.read(member.subagentId);
    if (!rec || rec.status === 'running' || rec.status === 'queued') return null;

    const mail = swarmBoard.drainMailbox(taskId, memberName);
    const prompt = mail.length
      ? formatMailboxDigest(taskId, mail, null)
      : 'Resume your swarm assignment and post an update with board_post when finished.';
    swarmBoard.updateMember(taskId, memberName, { state: 'working' });
    return subagentManager.resume(member.subagentId, prompt, {
      queueIfBusy: true,
      parentSignal,
    });
  }

  function createToolsContext({
    taskId, requestId, swarmParentTaskId, memberName, depth = 0,
    accessMode, modelId, thinkingVariant, temperature, designProfile, designReviewMode,
    controller,
  }) {
    const boardTaskId = swarmParentTaskId || taskId;
    const actorName = memberName || 'coordinator';
    const isCoordinator = !memberName;

    async function handleSwarm(input = {}) {
      const action = String(input.action ?? '').trim().toLowerCase();
      if (!action) throw new Error('Specify a swarm action: title, status, models, add, model, or kill.');

      if (action === 'models') {
        const available = typeof listModels === 'function' ? listModels(input.all === true) : [];
        return {
          status: 'ok',
          currentModel: modelId ?? null,
          models: available,
        };
      }

      if (action === 'status') {
        const board = reconcileWorkerStates(boardTaskId) ?? swarmBoard.snapshot(boardTaskId);
        if (!board) {
          return { status: 'empty', message: 'No active swarm board exists for this task yet.' };
        }
        const snap = swarmBoard.snapshot(boardTaskId);
        const members = Object.values(snap.members ?? {}).map(m => {
          const rec = m.subagentId ? subagentManager.read(m.subagentId) : null;
          return {
            ...m,
            mergeStatus: rec?.mergeStatus ?? null,
            mergeChanges: rec?.mergeChanges?.length ?? 0,
          };
        });
        return {
          status: 'ok',
          title: snap.title,
          goal: snap.goal,
          boardStatus: snap.status,
          config: swarmBoard.getConfig(),
          coordinator: snap.coordinator,
          groups: snap.groups,
          members,
          recentPosts: snap.posts.slice(-15),
        };
      }

      if (action === 'title') {
        if (!isCoordinator) throw new Error('Only the swarm coordinator can set the swarm title.');
        const title = String(input.title ?? '').trim();
        if (!title) throw new Error('Provide a non-empty swarm title.');
        const board = swarmBoard.setTitle(boardTaskId, title, input.brief);
        emit?.(boardTaskId, requestId, { type: 'activity', message: `Swarm initialized: ${title}` });
        return { status: 'ok', title: board.title };
      }

      if (action === 'add') {
        if (accessMode !== 'Full access') {
          throw new Error('Swarm spawning requires Full access.');
        }
        if (depth >= 2) {
          throw new Error('Maximum swarm hierarchy depth (2) reached.');
        }
        const role = String(input.role ?? 'worker').trim().toLowerCase();
        const roleDef = resolveAgent(role);
        const briefBase = String(input.brief ?? '').trim();
        if (!briefBase) throw new Error('Provide a clear brief explaining ownership and what done looks like.');
        const baseName = validateWorkerName(input.name);

        const slices = Array.isArray(input.tasks) && input.tasks.length
          ? input.tasks.map(item => String(item ?? '').trim()).filter(Boolean)
          : (Number.isFinite(input.n) && Number(input.n) > 1
            ? Array.from({ length: Math.min(8, Math.round(Number(input.n))) }, (_, idx) => `Shard ${idx + 1}`)
            : null);

        const targets = slices
          ? slices.map((slice, idx) => ({
            name: validateWorkerName(`${baseName}-${idx + 1}`),
            brief: `${briefBase}\n\nAssigned slice: ${slice}`,
          }))
          : [{ name: baseName, brief: briefBase }];

        const cfg = swarmBoard.getConfig();
        const defaultAuthorIso = cfg.defaultIsolation || 'branch';
        const requestedWs = input.workspace
          ? String(input.workspace).trim().toLowerCase()
          : (roleDef.write ? defaultAuthorIso : 'inherit');
        const isolation = requestedWs === 'inherit' ? 'shared' : requestedWs;

        let forkFromTaskId = null;
        if (input.fork) {
          if (input.fork === 'coordinator') forkFromTaskId = boardTaskId;
          else {
            const forkMember = swarmBoard.read(boardTaskId)?.members?.[String(input.fork).trim()];
            if (!forkMember?.subagentId) throw new Error(`Cannot fork from unknown member "${input.fork}".`);
            forkFromTaskId = forkMember.subagentId;
          }
        }

        const workerModelId = input.model && input.model !== 'inherit' ? String(input.model).trim() : modelId;
        swarmBoard.ensure(boardTaskId, { title: input.title || '', modelId });

        const spawned = [];
        for (const target of targets) {
          const workerInstruction = [
            target.brief,
            `You are swarm worker "@${target.name}" (parent: @${actorName}) in task "${boardTaskId}".`,
            `Use board_post to post your findings or handoff mentioning @${actorName}. Call board_post(..., { wait_for_mentions: true }) or finish cleanly when your slice is done.`,
          ].join('\n\n');

          swarmBoard.registerMember(boardTaskId, {
            name: target.name,
            parentName: actorName,
            role,
            agentId: roleDef.id,
            modelId: workerModelId,
            thinkingVariant,
            workspaceMode: requestedWs,
            state: 'working',
            brief: target.brief,
          });

          const { post } = swarmBoard.postMessage(boardTaskId, {
            author: actorName,
            body: `@${target.name} ${target.brief}`,
            kind: 'brief',
            explicitMentions: [target.name],
          });
          // Clear initial brief delivery since it is passed as initial user prompt.
          swarmBoard.drainMailbox(boardTaskId, target.name);

          const res = await subagentManager.spawn({
            parentTaskId: boardTaskId,
            parentRequestId: requestId,
            parentAccessMode: accessMode,
            parentDepth: depth,
            modelId,
            explicitModelId: workerModelId,
            thinkingVariant,
            designProfile,
            designReviewMode,
            agent: roleDef.id,
            description: `@${target.name} (${roleDef.label})`,
            prompt: workerInstruction,
            isolation,
            temperature,
            forkFromTaskId,
            swarmMemberName: target.name,
            swarmParentTaskId: boardTaskId,
            spawnedByName: actorName,
            queueIfBusy: true,
            parentSignal: controller.signal,
            background: true,
          });

          swarmBoard.updateMember(boardTaskId, target.name, {
            subagentId: res.session_id,
            workspacePath: res.workspace || '',
            branchName: res.branch || '',
            workspaceMode: res.isolation || requestedWs,
            state: 'working',
          });
          spawned.push({
            name: target.name,
            session_id: res.session_id,
            modelId: workerModelId,
            isolation: res.isolation,
            workspace: res.workspace,
            branch: res.branch,
            postId: post.id,
          });
        }

        if (input.title || targets.length > 1) {
          swarmBoard.upsertGroup(boardTaskId, {
            id: input.title || `${baseName}-group`,
            title: input.title || `${baseName} (${targets.length})`,
            workerNames: targets.map(t => t.name),
          });
        }

        emit?.(boardTaskId, requestId, {
          type: 'activity',
          message: `Swarm spawned ${spawned.map(s => `@${s.name}`).join(', ')}`,
        });

        return {
          status: 'spawned',
          spawned,
          roles: listSwarmRoles().map(r => r.id),
          message: isCoordinator
            ? 'Workers started asynchronously. You may continue inspecting/editing disjoint files or return cleanly while workers finish; the coordinator wakes automatically on completion or @mention.'
            : 'Helper workers started. Report back to your parent when their handoff arrives.',
        };
      }

      if (action === 'model') {
        const targetName = input.name ? String(input.name).trim() : actorName;
        const newModel = String(input.model ?? '').trim();
        if (!newModel) throw new Error('Provide model ID for swarm model switch.');
        if (targetName === 'coordinator') {
          if (!isCoordinator) throw new Error('Only the coordinator can switch its own model.');
          swarmBoard.setCoordinatorState(boardTaskId, 'working', { modelId: newModel });
          return { status: 'ok', target: 'coordinator', modelId: newModel };
        }
        const member = swarmBoard.read(boardTaskId)?.members?.[targetName];
        if (!member || !member.subagentId) throw new Error(`Unknown swarm worker "${targetName}".`);
        const memberParent = member.parentName || member.spawnedByName || 'coordinator';
        if (!isCoordinator && memberParent !== actorName) {
          throw new Error('Workers may only switch models on helpers they spawned.');
        }
        const updated = subagentManager.switchModel(member.subagentId, newModel, input.thinkingVariant ?? null);
        swarmBoard.postMessage(boardTaskId, {
          author: actorName,
          body: `@${targetName} switched model to ${newModel}. Resume any pending work cleanly.`,
          kind: 'system',
          explicitMentions: [targetName],
        });
        await wakeWorker(boardTaskId, targetName, { parentSignal: controller.signal });
        return { status: 'ok', target: targetName, modelId: updated.modelId };
      }

      if (action === 'kill') {
        const targetName = validateWorkerName(input.name);
        const member = swarmBoard.read(boardTaskId)?.members?.[targetName];
        if (!member) throw new Error(`Unknown swarm worker "${targetName}".`);
        const memberParent = member.parentName || member.spawnedByName || 'coordinator';
        if (!isCoordinator && memberParent !== actorName) {
          throw new Error('Workers may only kill helpers they spawned.');
        }
        if (member.subagentId) {
          await subagentManager.cleanup(member.subagentId);
        }
        swarmBoard.updateMember(boardTaskId, targetName, { state: 'killed' });
        swarmBoard.postMessage(boardTaskId, {
          author: actorName,
          body: `Worker @${targetName} ended permanently and its isolated workspace was cleaned up.`,
          kind: 'system',
        });
        notifyCoordinator(boardTaskId);
        return { status: 'killed', name: targetName };
      }

      throw new Error(`Unsupported swarm action "${action}".`);
    }

    async function handleBoardPost(input = {}) {
      const message = String(input.message ?? '').trim();
      if (!message) throw new Error('Provide a non-empty message for the swarm board.');
      const { post, wakeTargets } = swarmBoard.postMessage(boardTaskId, {
        author: actorName,
        body: message,
        kind: 'post',
      });
      for (const target of wakeTargets) {
        if (target === 'coordinator') {
          notifyCoordinator(boardTaskId);
        } else {
          void wakeWorker(boardTaskId, target, { parentSignal: controller.signal })?.catch?.(() => {});
        }
      }
      if (input.wait_for_mentions === true) {
        controller.swarmWaiting = true;
      }
      return {
        status: 'posted',
        postId: post.id,
        seq: post.seq,
        mentions: post.mentions,
        woken: wakeTargets,
        waiting: input.wait_for_mentions === true,
      };
    }

    return {
      swarm: handleSwarm,
      boardPost: handleBoardPost,
      boardTaskId,
      actorName,
    };
  }

  async function postFromUser(taskId, message, options = {}) {
    const clean = String(message ?? '').trim();
    if (!clean) throw new Error('Message cannot be empty.');
    const board = swarmBoard.ensure(taskId);
    const wakeFn = options?.onWakeCoordinator ?? onWakeCoordinator;
    const { post, wakeTargets } = swarmBoard.postMessage(taskId, {
      author: 'user',
      body: clean,
      kind: 'post',
    });
    for (const target of wakeTargets) {
      if (target === 'coordinator') {
        notifyCoordinator(taskId);
        if (board.coordinator?.state !== 'working' && typeof wakeFn === 'function') {
          void Promise.resolve(wakeFn(taskId, clean)).catch(() => {});
        }
      } else {
        void wakeWorker(taskId, target)?.catch?.(() => {});
      }
    }
    return { board: swarmBoard.snapshot(taskId), post, wakeTargets };
  }

  async function workerAction(taskId, name, action, payload = {}) {
    const board = swarmBoard.read(taskId);
    const member = board?.members?.[name];
    if (!member) throw new Error(`Unknown swarm worker "${name}".`);
    if (action === 'kill') {
      if (member.subagentId) await subagentManager.cleanup(member.subagentId);
      swarmBoard.updateMember(taskId, name, { state: 'killed' });
      swarmBoard.postMessage(taskId, {
        author: 'user',
        body: `User terminated worker @${name}.`,
        kind: 'system',
      });
      notifyCoordinator(taskId);
      return swarmBoard.snapshot(taskId);
    }
    if (action === 'merge') {
      if (!member.subagentId) throw new Error('Worker has no subagent workspace.');
      const res = await subagentManager.merge(member.subagentId);
      swarmBoard.postMessage(taskId, {
        author: 'system',
        body: res.merge?.status === 'merged'
          ? `Merged isolated changes from @${name}.`
          : `Merge status for @${name}: ${res.merge?.status || 'pending'}.`,
        kind: 'system',
      });
      return { board: swarmBoard.snapshot(taskId), merge: res.merge, record: res.record };
    }
    if (action === 'switch_model') {
      if (!member.subagentId) throw new Error('Worker has no subagent session.');
      const modelId = String(payload.modelId ?? '').trim();
      if (!modelId) throw new Error('Provide modelId.');
      const updated = subagentManager.switchModel(member.subagentId, modelId, payload.thinkingVariant ?? null);
      swarmBoard.postMessage(taskId, {
        author: 'user',
        body: `@${name} switched to ${modelId}.`,
        kind: 'system',
        explicitMentions: [name],
      });
      await wakeWorker(taskId, name);
      return { board: swarmBoard.snapshot(taskId), record: updated };
    }
    if (action === 'resume') {
      await wakeWorker(taskId, name);
      return { board: swarmBoard.snapshot(taskId) };
    }
    throw new Error(`Unknown swarm worker action "${action}".`);
  }

  function onWorkerSettled(record, outcome = {}) {
    if (!record?.swarmMemberName) return;
    const boardTaskId = record.swarmParentTaskId || record.parentTaskId;
    const board = swarmBoard.read(boardTaskId);
    if (!board) return;
    const name = record.swarmMemberName;
    const member = board.members?.[name];
    const parentName = record.spawnedByName || member?.parentName || 'coordinator';

    const settleKey = `${record.id}:${record.requestId || record.completedAt || record.status}:${record.status}`;
    if (settledHandled.has(settleKey)) {
      notifyCoordinator(boardTaskId);
      return;
    }
    settledHandled.add(settleKey);
    if (settledHandled.size > 400) {
      const oldest = settledHandled.values().next().value;
      if (oldest) settledHandled.delete(oldest);
    }

    if ((member?.state === 'killed' && outcome?.cancelled) || outcome?.waiting === true) {
      notifyCoordinator(boardTaskId);
      return;
    }

    const startedAt = Number(record.startedAt || 0);
    const alreadyPostedToParent = (board.posts ?? []).some(post => {
      if (post.author !== name || (post.at ?? 0) < startedAt) return false;
      const mentions = Array.isArray(post.mentions) ? post.mentions : [];
      if (mentions.includes(parentName) || mentions.includes('all')) return true;
      if (parentName === 'coordinator' && mentions.length === 0) return true;
      return false;
    });

    if (!alreadyPostedToParent && member?.state !== 'killed') {
      const isIsolated = record.isolation && record.isolation !== 'shared' && record.isolation !== 'inherit';
      const statusLine = record.status === 'failed'
        ? `failed${record.error ? `: ${record.error}` : ''}`
        : record.status === 'cancelled'
          ? 'cancelled'
          : 'completed';
      const parts = [`@${parentName} Worker @${name} ${statusLine}.`];
      if (record.summary) parts.push(`Summary: ${record.summary}`);
      if (record.changes?.length) {
        parts.push(`Changed files (${record.changes.length}): ${record.changes.slice(0, 12).map(c => c.path).join(', ')}`);
      }
      if (isIsolated && record.mergeStatus !== 'clean' && record.mergeStatus !== 'merged') {
        parts.push(`Isolation (${record.isolation}): call merge_subagent with session_id "${record.id}" (or merge via Swarm Board) to apply changes.`);
      }
      const { wakeTargets } = swarmBoard.postMessage(boardTaskId, {
        author: name,
        body: parts.join('\n\n'),
        kind: 'handoff',
        explicitMentions: [parentName],
      });
      if (parentName !== 'coordinator' && wakeTargets.includes(parentName)) {
        void wakeWorker(boardTaskId, parentName)?.catch?.(() => {});
      }
    }

    notifyCoordinator(boardTaskId);
    const latestBoard = swarmBoard.read(boardTaskId);
    if (
      parentName === 'coordinator'
      && !(coordinatorWaiters.get(boardTaskId)?.size)
      && latestBoard?.coordinator?.state === 'waiting'
      && typeof onWakeCoordinator === 'function'
    ) {
      const pendingMail = latestBoard.coordinator?.mailbox?.length ?? 0;
      if (pendingMail > 0 || !hasActiveWorkers(boardTaskId)) {
        void Promise.resolve(onWakeCoordinator(boardTaskId, `Swarm worker @${name} settled.`)).catch(() => {});
      }
    }
  }

  return {
    createToolsContext,
    waitForCoordinatorEvent,
    reconcileWorkerStates,
    hasActiveWorkers,
    formatMailboxDigest,
    notifyCoordinator,
    onWorkerSettled,
    postFromUser,
    workerAction,
  };
}

module.exports = { createSwarmCoordinator };
