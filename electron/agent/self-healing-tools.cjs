const path = require('node:path');

const TOOL_ALIASES = {
  // Command execution
  bash: 'shell',
  sh: 'shell',
  terminal: 'shell',
  cmd: 'shell',
  powershell: 'shell',
  exec: 'shell',
  execute_command: 'shell',
  run_command: 'shell',

  // File reading (read also lists directories)
  cat: 'read',
  view_file: 'read',
  read_project_file: 'read',
  read_file: 'read',
  read_file_range: 'read',
  ls: 'read',
  dir: 'read',
  list_directory: 'read',

  // File writing & editing
  create_file: 'write',
  save_file: 'write',
  write_file: 'write',
  edit_file: 'edit',
  apply_edit: 'edit',
  str_replace_editor: 'edit',
  str_replace: 'edit',
  replace_string: 'edit',
  patch: 'edit',

  // Search
  search: 'grep',
  search_content: 'grep',
  find_text: 'grep',
  find_in_files: 'grep',
  find_files: 'glob',
  list_files: 'glob',
  search_files: 'glob',

  // Workspace & folders
  cd: 'open_workspace',
  mkdir: 'create_folder',

  // Deletion routes through the approval-gated delete_file tool
  rm: 'delete_file',
  del: 'delete_file',

  // Testing & workflows
  test: 'test_page',
  test_workflow: 'test_page',
  browser_test: 'test_page',
  playwright: 'test_page',

  // Short canonical names (model-facing). Old names keep working as aliases.
  set_design_brief: 'design_brief',
  read_agent_skill: 'read_skill',
  list_agent_skills: 'list_skills',
  find_visual_assets: 'find_images',
  read_visual_asset: 'read_image',
  start_preview_server: 'preview_server',
  preview_website: 'preview',
  verify_work: 'verify',
  verify_native_workflow: 'verify_native',
  update_task_contract: 'task_contract',
  get_relevant_context: 'get_context',

  // Checkpoints & ledger
  checkpoint: 'create_checkpoint',
  save_checkpoint: 'create_checkpoint',
  rollback: 'rollback_checkpoint',
  revert: 'rollback_checkpoint',
  save_finding: 'record_finding',
  record_decision: 'record_finding',
  get_ledger: 'read_ledger',
  view_ledger: 'read_ledger',

  // Tool pack activation
  enable_tools: 'activate_toolpack',
  enable_toolpack: 'activate_toolpack',
  load_tools: 'activate_toolpack',
  load_toolpack: 'activate_toolpack',
  use_toolpack: 'activate_toolpack',
  import_tools: 'activate_toolpack',
};

function resolveToolName(name) {
  if (typeof name !== 'string') return name;
  const clean = name.trim();
  return TOOL_ALIASES[clean] || TOOL_ALIASES[clean.toLowerCase()] || clean;
}

function sanitizePath(raw) {
  if (typeof raw !== 'string') return raw;
  let p = raw.trim();
  // Strip surrounding quotes
  if ((p.startsWith('"') && p.endsWith('"')) || (p.startsWith("'") && p.endsWith("'"))) {
    p = p.slice(1, -1).trim();
  }
  return p;
}

function coerceValue(value, schema) {
  if (!schema || value === undefined) return value;
  const expectedTypes = Array.isArray(schema.type) ? schema.type : [schema.type].filter(Boolean);

  // 1. JSON string parsing for objects or arrays
  if (typeof value === 'string' && (expectedTypes.includes('object') || expectedTypes.includes('array'))) {
    const trimmed = value.trim();
    if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
      try {
        value = JSON.parse(trimmed);
      } catch {}
    }
  }

  // 2. Integer / Number coercion
  if (expectedTypes.includes('integer') || expectedTypes.includes('number')) {
    if (typeof value === 'string' && /^-?\d+(?:\.\d+)?$/.test(value.trim())) {
      const num = Number(value.trim());
      if (!Number.isNaN(num)) return num;
    }
  }

  // 3. Boolean coercion
  if (expectedTypes.includes('boolean')) {
    if (typeof value === 'string') {
      const lower = value.trim().toLowerCase();
      if (lower === 'true' || lower === '1' || lower === 'yes') return true;
      if (lower === 'false' || lower === '0' || lower === 'no') return false;
    }
    if (typeof value === 'number') {
      return value === 1;
    }
  }

  // 4. String coercion
  if (expectedTypes.includes('string')) {
    if (typeof value === 'number' || typeof value === 'boolean') {
      return String(value);
    }
  }

  // 5. Array coercion
  if (expectedTypes.includes('array')) {
    if (typeof value === 'string') {
      if (value.includes(',')) {
        return value.split(',').map(s => s.trim()).filter(Boolean);
      }
      return [value.trim()];
    }
    if (!Array.isArray(value) && value !== null && typeof value === 'object') {
      return [value];
    }
  }

  return value;
}

function healToolArguments(input, schema) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return input;
  if (!schema || !schema.properties) return input;

  const healed = { ...input };
  const props = schema.properties;

  // Common aliases mapping
  const ALIAS_MAP = {
    file: ['path', 'filePath', 'filepath', 'Path', 'filename', 'target_file', 'source_file', 'file_path'],
    path: ['file', 'filePath', 'filepath', 'Path', 'filename', 'target_file', 'source_file'],
    directory: ['path', 'dir', 'folder', 'cwd', 'workdir', 'target_dir', 'project_root'],
    query: ['pattern', 'q', 'search', 'text'],
    command: ['cmd', 'CommandLine', 'script', 'exec'],
    content: ['Content', 'text', 'code', 'contents', 'body'],
    start_line: ['startLine', 'StartLine', 'start'],
    end_line: ['endLine', 'EndLine', 'end'],
    old_text: ['oldString', 'Target', 'target', 'search', 'find'],
    new_text: ['newString', 'Replacement', 'replacement', 'replace'],
    summary: ['title', 'overview', 'description'],
    steps: ['workflow', 'actions'],
    pack: ['pack_name', 'name', 'toolpack', 'category', 'tools'],
  };

  // 1. Resolve missing properties from known aliases
  for (const [canonicalProp, aliases] of Object.entries(ALIAS_MAP)) {
    if (props[canonicalProp] && healed[canonicalProp] === undefined) {
      for (const alias of aliases) {
        if (healed[alias] !== undefined) {
          healed[canonicalProp] = healed[alias];
          break;
        }
      }
    }
  }

  // 2. Coerce types and sanitize values according to schema
  for (const [key, propSchema] of Object.entries(props)) {
    if (healed[key] !== undefined) {
      healed[key] = coerceValue(healed[key], propSchema);

      // Path sanitization for file/directory keys
      if (['file', 'path', 'directory', 'filePath'].includes(key) && typeof healed[key] === 'string') {
        healed[key] = sanitizePath(healed[key]);
      }

      // Recursive healing for arrays of objects
      if (propSchema.type === 'array' && Array.isArray(healed[key]) && propSchema.items?.type === 'object') {
        healed[key] = healed[key].map(item => healToolArguments(item, propSchema.items));
      }

      // Recursive healing for nested objects
      if (propSchema.type === 'object' && typeof healed[key] === 'object' && !Array.isArray(healed[key])) {
        healed[key] = healToolArguments(healed[key], propSchema);
      }
    }
  }

  // 3. If schema disallows additional properties, prune extraneous alias remnants
  if (schema.additionalProperties === false) {
    for (const key of Object.keys(healed)) {
      if (!props[key]) {
        delete healed[key];
      }
    }
  }

  return healed;
}

function formatSelfHealingDiagnostic(toolName, schema, error) {
  const required = schema?.required || [];
  const supported = schema?.properties ? Object.keys(schema.properties) : [];
  return `[Tool Call Self-Healing Error]: "${toolName}" failed validation: ${error.message}\n` +
    `Supported arguments: [${supported.join(', ')}]\n` +
    (required.length ? `Required arguments: [${required.join(', ')}]\n` : '') +
    `Ensure arguments match the declared schema.`;
}

function validateValue(value, schema, location) {
  const types = Array.isArray(schema.type) ? schema.type : [schema.type];
  const actual = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
  if (schema.type && !types.includes(actual) && !(types.includes('integer') && Number.isSafeInteger(value))) throw new Error(`${location} must be ${types.join(' or ')}.`);
  if (schema.enum && !schema.enum.includes(value)) throw new Error(`${location} must be one of: ${schema.enum.join(', ')}.`);
  if (actual === 'object') {
    for (const key of schema.required ?? []) if (value[key] === undefined) throw new Error(`${location}.${key} is required.`);
    for (const [key, item] of Object.entries(value)) {
      if (schema.additionalProperties === false && !schema.properties?.[key]) throw new Error(`${location}.${key} is not a supported argument.`);
      if (schema.properties?.[key]) validateValue(item, schema.properties[key], `${location}.${key}`);
    }
  }
  if (actual === 'array') {
    if (schema.minItems && value.length < schema.minItems || schema.maxItems && value.length > schema.maxItems) throw new Error(`${location} has an invalid number of items.`);
    value.forEach((item, index) => validateValue(item, schema.items ?? {}, `${location}[${index}]`));
  }
}

function validateTool(definition, input) {
  if (!definition) throw new Error('Tool unavailable in this access mode.');
  try {
    healToolArguments(input, definition.parameters);
    validateValue(input, definition.parameters, definition.name);
    if (definition.name === 'verify' && input.phase === 'reproduce' && !String(input.expected_output ?? '').trim()) throw new Error('Reproduction requires expected_output: use a stable assertion/error fragment from the source or observed baseline, not a guessed test reporter summary.');
  } catch (error) {
    if (error.message.startsWith('[Tool Call Self-Healing Error]')) throw error;
    throw new Error(formatSelfHealingDiagnostic(definition.name, definition.parameters, error));
  }
}

module.exports = {
  TOOL_ALIASES,
  resolveToolName,
  coerceValue,
  healToolArguments,
  formatSelfHealingDiagnostic,
  validateTool,
  sanitizePath,
};
