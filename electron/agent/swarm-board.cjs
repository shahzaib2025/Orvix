const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { redactApiKeys } = require('./api-key-check.cjs');

const WORKER_NAME_RE = /^[a-z0-9][a-z0-9_-]{0,23}$/;
const MEMBER_STATES = new Set(['working', 'waiting', 'stopped', 'killed']);
const WORKSPACE_MODES = new Set(['inherit', 'share', 'branch', 'shared', 'staging']);
const DEFAULT_SWARM_CONFIG = Object.freeze({
  maxConcurrentWorkers: 3,
  defaultIsolation: 'branch',
  allowWorktreeShell: true,
});
const MAX_POSTS = 400;
const MAX_GROUPS = 40;

function validTaskId(taskId) {
  if (typeof taskId !== 'string' || !/^[\w-]{1,100}$/.test(taskId)) {
    throw new Error('Invalid task ID for swarm board.');
  }
  return taskId;
}

function validateWorkerName(name) {
  const clean = String(name ?? '').trim();
  if (!WORKER_NAME_RE.test(clean) || clean === 'all' || clean === 'coordinator' || clean.startsWith('coordinator-')) {
    throw new Error(
      `Invalid worker name "${name}". Use 1-24 lowercase characters (a-z, 0-9, -, _), starting with a letter or digit, and not "all", "coordinator", or "coordinator-*".`,
    );
  }
  return clean;
}

function clampText(value, limit = 8000) {
  return String(value ?? '').trim().slice(0, limit);
}

/**
 * Extracts @mentions from markdown text while ignoring inline code, fenced code blocks,
 * and email addresses.
 */
function parseMentions(body, knownNames = new Set()) {
  const raw = String(body ?? '');
  const stripped = raw
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`\n]+`/g, ' ');
  const found = new Set();
  const re = /(^|[^a-zA-Z0-9_.+-])@([a-z0-9][a-z0-9_-]{0,23})\b/g;
  let match;
  while ((match = re.exec(stripped))) {
    const candidate = match[2];
    if (candidate === 'all' || candidate === 'coordinator' || knownNames.has(candidate)) {
      found.add(candidate);
    }
  }
  return [...found];
}

function normalizeConfig(input) {
  const rawConcurrency = Number(input?.maxConcurrentWorkers);
  const maxConcurrentWorkers = Number.isFinite(rawConcurrency)
    ? Math.max(1, Math.min(6, Math.round(rawConcurrency)))
    : DEFAULT_SWARM_CONFIG.maxConcurrentWorkers;
  const rawIso = String(input?.defaultIsolation ?? '').trim().toLowerCase();
  const defaultIsolation = ['branch', 'share', 'staging'].includes(rawIso)
    ? rawIso
    : DEFAULT_SWARM_CONFIG.defaultIsolation;
  const allowWorktreeShell = input?.allowWorktreeShell === undefined
    ? DEFAULT_SWARM_CONFIG.allowWorktreeShell
    : Boolean(input.allowWorktreeShell);
  return { maxConcurrentWorkers, defaultIsolation, allowWorktreeShell };
}

function atomicWriteJson(targetPath, data) {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const text = redactApiKeys(JSON.stringify(data, null, 2));
  const temp = `${targetPath}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(temp, text, { mode: 0o600 });
  try {
    fs.renameSync(temp, targetPath);
  } catch (error) {
    try { fs.unlinkSync(temp); } catch {}
    throw error;
  }
}

/**
 * Persistent coordinator + worker blackboard for Swarm Agent mode.
 * Stores roster state, mailboxes for selective reactive wakeups, work groups,
 * and chronological board posts under `<userData>/agent-swarms/`.
 */
function createSwarmBoard(app, { emit } = {}) {
  const base = path.join(app.getPath('userData'), 'agent-swarms');
  const configFile = path.join(base, '_config.json');
  fs.mkdirSync(base, { recursive: true });

  function boardPath(taskId) {
    return path.join(base, `${validTaskId(taskId)}.json`);
  }

  function getConfig() {
    try {
      const parsed = JSON.parse(fs.readFileSync(configFile, 'utf8'));
      return normalizeConfig(parsed);
    } catch {
      return { ...DEFAULT_SWARM_CONFIG };
    }
  }

  function saveConfig(patch) {
    const next = normalizeConfig({ ...getConfig(), ...(patch && typeof patch === 'object' ? patch : {}) });
    atomicWriteJson(configFile, { version: 1, ...next, updatedAt: Date.now() });
    return next;
  }

  function sanitizeBoard(board) {
    if (!board) return null;
    return {
      version: 1,
      taskId: board.taskId,
      title: board.title || '',
      goal: board.goal || '',
      status: board.status || 'active',
      coordinator: {
        state: board.coordinator?.state ?? 'waiting',
        modelId: board.coordinator?.modelId ?? null,
        unreadCount: Array.isArray(board.coordinator?.mailbox) ? board.coordinator.mailbox.length : 0,
        updatedAt: board.coordinator?.updatedAt ?? board.updatedAt,
      },
      members: Object.fromEntries(
        Object.entries(board.members ?? {}).map(([name, m]) => [
          name,
          {
            name: m.name,
            subagentId: m.subagentId ?? null,
            parentName: m.parentName ?? 'coordinator',
            role: m.role ?? 'worker',
            agentId: m.agentId ?? 'general',
            modelId: m.modelId ?? null,
            thinkingVariant: m.thinkingVariant ?? null,
            workspaceMode: m.workspaceMode ?? 'inherit',
            workspacePath: m.workspacePath ?? '',
            branchName: m.branchName ?? '',
            state: m.state ?? 'waiting',
            unreadCount: Array.isArray(m.mailbox) ? m.mailbox.length : 0,
            lastSummary: m.lastSummary ?? '',
            lastError: m.lastError ?? null,
            createdAt: m.createdAt ?? board.createdAt,
            updatedAt: m.updatedAt ?? board.updatedAt,
          },
        ]),
      ),
      groups: Array.isArray(board.groups) ? board.groups.slice(-MAX_GROUPS) : [],
      posts: Array.isArray(board.posts) ? board.posts.slice(-MAX_POSTS) : [],
      createdAt: board.createdAt,
      updatedAt: board.updatedAt,
    };
  }

  function read(taskId) {
    try {
      const parsed = JSON.parse(fs.readFileSync(boardPath(taskId), 'utf8'));
      return parsed?.version === 1 && parsed.taskId === taskId ? parsed : null;
    } catch {
      return null;
    }
  }

  function write(board) {
    const next = {
      ...board,
      version: 1,
      groups: Array.isArray(board.groups) ? board.groups.slice(-MAX_GROUPS) : [],
      posts: Array.isArray(board.posts) ? board.posts.slice(-MAX_POSTS) : [],
      updatedAt: Date.now(),
    };
    atomicWriteJson(boardPath(board.taskId), next);
    try {
      emit?.({ type: 'swarm', phase: 'updated', taskId: board.taskId, swarm: sanitizeBoard(next) });
    } catch {}
    return next;
  }

  function ensure(taskId, defaults = {}) {
    const existing = read(taskId);
    if (existing) return existing;
    const now = Date.now();
    return write({
      version: 1,
      taskId: validTaskId(taskId),
      title: clampText(defaults.title, 160),
      goal: clampText(defaults.goal, 4000),
      status: 'active',
      coordinator: {
        state: 'working',
        modelId: defaults.modelId ?? null,
        mailbox: [],
        updatedAt: now,
      },
      members: {},
      groups: [],
      posts: [],
      nextSeq: 1,
      createdAt: now,
      updatedAt: now,
    });
  }

  function setTitle(taskId, title, goal) {
    const board = ensure(taskId, { title, goal });
    board.title = clampText(title, 160) || board.title;
    if (goal !== undefined) board.goal = clampText(goal, 4000);
    board.status = 'active';
    return write(board);
  }

  function setCoordinatorState(taskId, state, patch = {}) {
    const board = ensure(taskId);
    if (!MEMBER_STATES.has(state)) throw new Error(`Unknown coordinator state "${state}".`);
    board.coordinator = {
      ...(board.coordinator ?? { mailbox: [] }),
      ...patch,
      state,
      updatedAt: Date.now(),
    };
    return write(board);
  }

  function registerMember(taskId, memberInput) {
    const board = ensure(taskId);
    const name = validateWorkerName(memberInput.name);
    if (board.members[name] && board.members[name].state !== 'killed') {
      throw new Error(`A swarm worker named "${name}" already exists on the board.`);
    }
    const workspaceMode = WORKSPACE_MODES.has(memberInput.workspaceMode) ? memberInput.workspaceMode : 'inherit';
    const state = MEMBER_STATES.has(memberInput.state) ? memberInput.state : 'working';
    const now = Date.now();
    const record = {
      name,
      subagentId: memberInput.subagentId ?? null,
      parentName: String(memberInput.parentName || 'coordinator'),
      role: clampText(memberInput.role || 'worker', 60),
      agentId: clampText(memberInput.agentId || 'general', 60),
      modelId: memberInput.modelId ?? null,
      thinkingVariant: memberInput.thinkingVariant ?? null,
      workspaceMode,
      workspacePath: String(memberInput.workspacePath || ''),
      branchName: String(memberInput.branchName || ''),
      state,
      mailbox: Array.isArray(memberInput.mailbox) ? memberInput.mailbox : [],
      brief: clampText(memberInput.brief || '', 8000),
      lastSummary: '',
      lastError: null,
      createdAt: now,
      updatedAt: now,
    };
    board.members[name] = record;
    const saved = write(board);
    return { board: saved, member: saved.members[name] };
  }

  function updateMember(taskId, name, patch = {}) {
    const board = read(taskId);
    if (!board || !board.members?.[name]) return null;
    const current = board.members[name];
    if (patch.state && !MEMBER_STATES.has(patch.state)) {
      throw new Error(`Unknown worker state "${patch.state}".`);
    }
    board.members[name] = {
      ...current,
      ...patch,
      name,
      updatedAt: Date.now(),
    };
    const saved = write(board);
    return { board: saved, member: saved.members[name] };
  }

  function upsertGroup(taskId, { id, title, workerNames = [], status = 'active' }) {
    const board = ensure(taskId);
    const cleanId = clampText(id || title || crypto.randomUUID(), 80);
    const existingIdx = board.groups.findIndex(g => g.id === cleanId);
    const prev = existingIdx >= 0 ? board.groups[existingIdx] : null;
    const mergedNames = [...new Set([...(prev?.workerNames ?? []), ...workerNames].map(v => String(v).trim()).filter(Boolean))];
    const nextGroup = {
      id: cleanId,
      title: clampText(title || prev?.title || cleanId, 160),
      workerNames: mergedNames,
      status: ['active', 'done', 'stalled'].includes(status) ? status : (prev?.status ?? 'active'),
      createdAt: prev?.createdAt ?? Date.now(),
      updatedAt: Date.now(),
    };
    if (existingIdx >= 0) board.groups[existingIdx] = nextGroup;
    else board.groups.push(nextGroup);
    return write(board);
  }

  function postMessage(taskId, { author = 'coordinator', body, kind = 'post', explicitMentions = [] }) {
    const cleanBody = clampText(body, 12000);
    if (!cleanBody) throw new Error('Swarm board post message cannot be empty.');
    const board = ensure(taskId);
    const knownNames = new Set(Object.keys(board.members));
    const parsedMentions = parseMentions(cleanBody, knownNames);
    const mentions = [...new Set([...parsedMentions, ...(Array.isArray(explicitMentions) ? explicitMentions : [])])];
    const now = Date.now();
    const seq = board.nextSeq || (board.posts.length + 1);
    board.nextSeq = seq + 1;

    const post = {
      id: `post-${crypto.randomUUID()}`,
      seq,
      author: String(author || 'coordinator'),
      mentions,
      kind: ['brief', 'post', 'handoff', 'system'].includes(kind) ? kind : 'post',
      body: cleanBody,
      at: now,
    };
    board.posts.push(post);

    const targets = new Set();
    const isAll = mentions.includes('all');
    for (const m of mentions) {
      if (m === 'coordinator' && author !== 'coordinator') targets.add('coordinator');
      else if (m !== 'all' && m !== author && board.members[m] && board.members[m].state !== 'killed') {
        targets.add(m);
      }
    }
    if (isAll) {
      if (author !== 'coordinator') targets.add('coordinator');
      for (const [name, member] of Object.entries(board.members)) {
        if (name !== author && member.state !== 'killed') targets.add(name);
      }
    }
    // Worker status reports / handoffs without explicit mentions notify coordinator so progress never strands silently.
    if (targets.size === 0 && author !== 'coordinator' && author !== 'system') {
      targets.add('coordinator');
    }

    const delivery = { id: post.id, seq: post.seq, from: post.author, kind: post.kind, body: post.body, at: now };
    const wakeTargets = [];
    for (const target of targets) {
      if (target === 'coordinator') {
        board.coordinator ??= { state: 'waiting', modelId: null, mailbox: [] };
        board.coordinator.mailbox ??= [];
        board.coordinator.mailbox.push(delivery);
        if (board.coordinator.state === 'waiting' || board.coordinator.state === 'stopped') {
          wakeTargets.push('coordinator');
        }
      } else if (board.members[target]) {
        const member = board.members[target];
        member.mailbox ??= [];
        member.mailbox.push(delivery);
        if (member.state === 'waiting' || member.state === 'stopped') {
          wakeTargets.push(target);
        }
      }
    }

    const saved = write(board);
    return { board: saved, post, wakeTargets };
  }

  function drainMailbox(taskId, recipient = 'coordinator') {
    const board = read(taskId);
    if (!board) return [];
    if (recipient === 'coordinator') {
      const items = Array.isArray(board.coordinator?.mailbox) ? [...board.coordinator.mailbox] : [];
      if (!items.length) return [];
      board.coordinator.mailbox = [];
      write(board);
      return items;
    }
    const member = board.members?.[recipient];
    if (!member) return [];
    const items = Array.isArray(member.mailbox) ? [...member.mailbox] : [];
    if (!items.length) return [];
    member.mailbox = [];
    write(board);
    return items;
  }

  function markStatus(taskId, status) {
    const board = read(taskId);
    if (!board) return null;
    board.status = status;
    if (status === 'cancelled' || status === 'completed') {
      if (board.coordinator?.state === 'working') board.coordinator.state = 'waiting';
      for (const member of Object.values(board.members)) {
        if (member.state === 'working') member.state = 'stopped';
      }
    }
    return write(board);
  }

  function forgetTask(taskId) {
    try { fs.unlinkSync(boardPath(taskId)); } catch {}
  }

  function resetForRestart() {
    try {
      for (const name of fs.readdirSync(base)) {
        if (!name.endsWith('.json') || name === '_config.json') continue;
        const taskId = name.slice(0, -5);
        const board = read(taskId);
        if (!board) continue;
        let changed = false;
        if (board.coordinator?.state === 'working') {
          board.coordinator.state = 'stopped';
          changed = true;
        }
        for (const member of Object.values(board.members ?? {})) {
          if (member.state === 'working') {
            member.state = 'stopped';
            changed = true;
          }
        }
        if (changed) write(board);
      }
    } catch (error) {
      console.warn('[Orvix swarm] Could not reconcile interrupted swarm boards:', error?.message || error);
    }
  }
  resetForRestart();

  return {
    ensure,
    read,
    snapshot: taskId => sanitizeBoard(read(taskId)),
    setTitle,
    setCoordinatorState,
    registerMember,
    updateMember,
    upsertGroup,
    postMessage,
    drainMailbox,
    markStatus,
    forgetTask,
    resetForRestart,
    getConfig,
    saveConfig,
    validateWorkerName,
    parseMentions,
  };
}

module.exports = {
  createSwarmBoard,
  validateWorkerName,
  parseMentions,
  DEFAULT_SWARM_CONFIG,
};
