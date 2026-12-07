const path = require('node:path');

const DENIED_CHILD_TOOLS = new Set([
  'subagent',
  'merge_subagent',
  'open_workspace',
  'send_email',
  'check_inbox',
  'read_email',
  'whatsapp_get_contacts',
  'whatsapp_list_chats',
  'whatsapp_read_messages',
  'whatsapp_send_message',
  'whatsapp_search_history',
  'google_maps_research',
  'query_session',
  'list_sessions',
  'create_checkpoint',
  'rollback_checkpoint',
  'list_checkpoints',
  'record_finding',
  'read_ledger',
]);

const EXPLORE_TOOLS = new Set([
  'read', 'read_file', 'read_file_ranges',
  'glob', 'grep', 'find_symbol', 'search_content', 'search_files', 'list_directory',
  'list_roots', 'project_setup', 'project_map', 'get_context', 'runtime_inspect',
  'browser', 'web_search', 'fetch_webpage', 'read_image', 'find_images',
  'list_skills', 'read_skill', 'test_page', 'list_evidence', 'read_evidence',
  'task_contract', 'read_execution_map',
]);

const SWARM_ROLES = Object.freeze({
  worker: Object.freeze({
    id: 'worker',
    label: 'Swarm Worker',
    description: 'Autonomous swarm implementation worker. Can read, edit files, run verification/build commands inside isolated worktrees, post to the swarm board, and spawn leaf helpers (depth <= 2).',
    accessMode: 'Full access',
    write: true,
    allowTool: name => !DENIED_CHILD_TOOLS.has(name),
  }),
  verifier: Object.freeze({
    id: 'verifier',
    label: 'Swarm Verifier',
    description: 'Read-only swarm verification & test worker. Inspects code, runs checks/tests/browser inspection, and posts findings on the swarm board.',
    accessMode: 'Full access',
    write: false,
    allowTool: name => EXPLORE_TOOLS.has(name) || ['verify', 'shell', 'run_command', 'swarm', 'board_post'].includes(name),
  }),
  monitor: Object.freeze({
    id: 'monitor',
    label: 'Swarm Monitor',
    description: 'Read-only stall watchdog that checks board progress and nudges stalled members.',
    accessMode: 'Plan',
    write: false,
    allowTool: name => EXPLORE_TOOLS.has(name) || ['swarm', 'board_post'].includes(name),
  }),
});

const AGENTS = Object.freeze({
  general: Object.freeze({
    id: 'general',
    label: 'General',
    description: 'Delegate a bounded implementation, repair or multi-step work. It can read, write, run shell commands, use the browser, search the web and run checks in the assigned workspace. It cannot spawn another subagent or perform account actions.',
    accessMode: 'Full access',
    write: true,
    allowTool: name => !DENIED_CHILD_TOOLS.has(name),
  }),
  explore: Object.freeze({
    id: 'explore',
    label: 'Explore',
    description: 'Delegate read-only investigation: map files, search code, inspect the browser or gather external sources. It cannot write files, run mutating shell commands, or change the project.',
    accessMode: 'Plan',
    write: false,
    allowTool: name => EXPLORE_TOOLS.has(name),
  }),
});

let customAgents = new Map();

function agentFromProfile(profile) {
  const accessMode = profile.accessMode === 'Full access' ? 'Full access' : 'Plan';
  const allowed = Array.isArray(profile.tools) && profile.tools.length ? new Set(profile.tools) : null;
  const writeTools = new Set([
    'write', 'write_file', 'edit', 'apply_edit', 'edit_file', 'delete_file',
    'apply_patch_batch', 'semantic_rename', 'shell', 'run_command',
    'run_computer_command', 'verify', 'create_folder', 'preview_server',
  ]);
  const write = accessMode === 'Full access' && (!allowed || [...allowed].some(name => writeTools.has(name)));
  const isolation = profile.isolation === 'staging' ? 'staging' : 'shared';
  return Object.freeze({
    id: profile.id,
    label: profile.label || profile.id,
    description: profile.description || `Custom ${profile.id} subagent.`,
    accessMode,
    write,
    custom: true,
    isolation,
    systemPrompt: profile.prompt || '',
    modelId: profile.modelId || null,
    thinkingVariant: profile.thinkingVariant || null,
    temperature: Number.isFinite(profile.temperature) ? profile.temperature : null,
    color: profile.color || null,
    allowTool: name => !DENIED_CHILD_TOOLS.has(name) && (!allowed || allowed.has(name)),
  });
}

function setCustomAgents(profiles) {
  customAgents = new Map();
  for (const profile of Array.isArray(profiles) ? profiles : []) {
    try {
      const agent = agentFromProfile(profile);
      customAgents.set(agent.id, agent);
    } catch { /* Invalid saved profiles are ignored until corrected. */ }
  }
}

function resolveAgent(id) {
  const key = String(id ?? '').trim().toLowerCase();
  const agent = AGENTS[key] ?? SWARM_ROLES[key] ?? customAgents.get(key);
  if (!agent) {
    const available = [...Object.keys(AGENTS), ...Object.keys(SWARM_ROLES), ...customAgents.keys()];
    throw new Error(`Unknown subagent "${id}". Available agents: ${available.join(', ')}.`);
  }
  return agent;
}

function listAgents() {
  return [...Object.values(AGENTS), ...customAgents.values()].map(agent => ({
    id: agent.id,
    label: agent.label,
    description: agent.description,
    accessMode: agent.accessMode,
    write: agent.write,
    custom: agent.custom === true,
    color: agent.color ?? null,
    modelId: agent.modelId ?? null,
    isolation: agent.isolation ?? 'shared',
  }));
}

function listSwarmRoles() {
  return [...Object.values(SWARM_ROLES), ...Object.values(AGENTS), ...customAgents.values()].map(agent => ({
    id: agent.id,
    label: agent.label,
    description: agent.description,
    accessMode: agent.accessMode,
    write: agent.write,
    custom: agent.custom === true,
    modelId: agent.modelId ?? null,
    isolation: agent.isolation ?? 'shared',
  }));
}

function childWorkspaceKey(value) {
  const resolved = path.resolve(value);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

module.exports = {
  AGENTS,
  SWARM_ROLES,
  DENIED_CHILD_TOOLS,
  EXPLORE_TOOLS,
  resolveAgent,
  listAgents,
  listSwarmRoles,
  setCustomAgents,
  childWorkspaceKey,
};
