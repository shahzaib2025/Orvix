const { redactApiKeys } = require('./api-key-check.cjs');

const MAX_FIELD = 3000;
const MAX_EDIT_FIELD = 64000;

function visibleText(value, limit = MAX_FIELD) {
  const clean = redactApiKeys(String(value ?? ''));
  return clean.length > limit ? `${clean.slice(0, limit)}\n… (${clean.length - limit} more characters in the tool call)` : clean;
}

let diffLines = null;
try {
  diffLines = require('diff').diffLines;
} catch {
  // Diff package fallback
}

function countLines(text) {
  if (!text) return 0;
  return String(text).split(/\r?\n/).length;
}

function computeDiff(oldText, newText) {
  if (oldText === newText) return { added: 0, deleted: 0 };
  const strOld = typeof oldText === 'string' ? oldText : '';
  const strNew = typeof newText === 'string' ? newText : '';
  if (!strOld) return { added: countLines(strNew), deleted: 0 };
  if (!strNew) return { added: 0, deleted: countLines(strOld) };
  if (diffLines && (strOld.length + strNew.length <= 8000)) {
    try {
      let added = 0, deleted = 0;
      for (const part of diffLines(strOld, strNew)) {
        if (part.added) added += part.count ?? 0;
        if (part.removed) deleted += part.count ?? 0;
      }
      return { added, deleted };
    } catch { /* fallback below */ }
  }
  const oldLines = strOld.split(/\r?\n/);
  const newLines = strNew.split(/\r?\n/);
  let prefix = 0;
  while (prefix < oldLines.length && prefix < newLines.length && oldLines[prefix] === newLines[prefix]) prefix++;
  let oldSuffix = oldLines.length - 1, newSuffix = newLines.length - 1;
  while (oldSuffix >= prefix && newSuffix >= prefix && oldLines[oldSuffix] === newLines[newSuffix]) {
    oldSuffix--;
    newSuffix--;
  }
  return {
    added: Math.max(0, newSuffix - prefix + 1),
    deleted: Math.max(0, oldSuffix - prefix + 1),
  };
}

function toolInput(name, args) {
  if (!args || typeof args !== 'object') return '';
  const selected = {};
  const add = (key, limit) => {
    if (args[key] !== undefined) selected[key] = typeof args[key] === 'string' ? visibleText(args[key], limit) : args[key];
  };
  for (const key of ['directory', 'purpose', 'file', 'filePath', 'filepath', 'file_path', 'path', 'Path', 'operations', 'query', 'url', 'symbol', 'action', 'item', 'line', 'column', 'start_line', 'end_line', 'regex', 'new_name', 'phase', 'expected_exit', 'expected_output', 'label', 'cmd', 'command', 'to', 'subject', 'body', 'jid', 'phone', 'message', 'text', 'query', 'limit', 'unread_only', 'uid', 'sessionTitle', 'instruction', 'targetSessionTitle', 'target', 'ref', 'appName', 'key']) add(key, 2000);
  if (['run_computer_command', 'run_command', 'verify', 'verify_work', 'bash', 'shell', 'exec', 'execute_command'].includes(name)) {
    add('command', 6000);
    add('cmd', 6000);
    add('description', 2000);
    add('workdir', 2000);
    add('directory', 2000);
  }
  if (['apply_edit', 'edit', 'edit_file'].includes(name)) {
    const oldVal = args.old_text ?? args.oldString ?? args.old_string ?? args.Target ?? args.target ?? args.search;
    const newVal = args.new_text ?? args.newString ?? args.new_string ?? args.Replacement ?? args.replacement ?? args.replace;
    if (oldVal !== undefined) {
      selected.old_text = visibleText(oldVal, MAX_EDIT_FIELD);
      if (args.oldString !== undefined) selected.oldString = selected.old_text;
      if (args.Target !== undefined) selected.Target = selected.old_text;
    }
    if (newVal !== undefined) {
      selected.new_text = visibleText(newVal, MAX_EDIT_FIELD);
      if (args.newString !== undefined) selected.newString = selected.new_text;
      if (args.Replacement !== undefined) selected.Replacement = selected.new_text;
    }
    if (Array.isArray(args.edits)) {
      selected.edits = args.edits.map(edit => {
        const o = edit?.old_text ?? edit?.oldString ?? edit?.old_string ?? edit?.Target ?? edit?.target ?? edit?.search;
        const n = edit?.new_text ?? edit?.newString ?? edit?.new_string ?? edit?.Replacement ?? edit?.replacement ?? edit?.replace;
        return {
          ...(o !== undefined ? { old_text: visibleText(o, 16000) } : {}),
          ...(n !== undefined ? { new_text: visibleText(n, 16000) } : {}),
        };
      });
      let totalAdded = 0, totalDeleted = 0;
      for (const edit of args.edits) {
        const d = computeDiff(
          edit?.old_text ?? edit?.oldString ?? edit?.old_string ?? edit?.Target ?? edit?.target ?? edit?.search,
          edit?.new_text ?? edit?.newString ?? edit?.new_string ?? edit?.Replacement ?? edit?.replacement ?? edit?.replace
        );
        totalAdded += d.added;
        totalDeleted += d.deleted;
      }
      if (totalAdded > 0 || totalDeleted > 0) selected.diff = { added: totalAdded, deleted: totalDeleted };
    } else if (oldVal !== undefined || newVal !== undefined) {
      const d = computeDiff(oldVal, newVal);
      if (d.added > 0 || d.deleted > 0) selected.diff = d;
    }
    if (args.context_before !== undefined) selected.context_before = visibleText(args.context_before, 2000);
    if (args.context_after !== undefined) selected.context_after = visibleText(args.context_after, 2000);
  }
  if (['write_file', 'write'].includes(name)) {
    const rawContent = args.content ?? args.Content ?? args.contents ?? args.text ?? '';
    selected.content = visibleText(rawContent, MAX_EDIT_FIELD);
    selected.contentNote = 'Preview only. Review the recorded file diff for the full change.';
    const origStr = typeof (args.expected_original ?? args.old_text) === 'string' ? (args.expected_original ?? args.old_text) : '';
    const contentStr = typeof rawContent === 'string' ? rawContent : '';
    if (contentStr.length > 0 || origStr.length > 0) {
      const d = origStr ? computeDiff(origStr, contentStr) : { added: contentStr ? contentStr.split(/\r?\n/).length : 0, deleted: 0 };
      if (d.added > 0 || d.deleted > 0) selected.diff = d;
    }
  }
  if (['apply_patch'].includes(name)) {
    const patchText = args.patch ?? args.diff;
    if (patchText !== undefined) {
      selected.patch = visibleText(patchText, MAX_EDIT_FIELD);
      let added = 0, deleted = 0;
      for (const line of String(patchText).split(/\r?\n/)) {
        if (line.startsWith('+') && !line.startsWith('+++')) added++;
        else if (line.startsWith('-') && !line.startsWith('---')) deleted++;
      }
      if (added > 0 || deleted > 0) selected.diff = { added, deleted };
    }
  }
  if (name === 'apply_patch_batch' && Array.isArray(args.operations)) {
    let totalAdded = 0, totalDeleted = 0;
    selected.operations = args.operations.map(operation => {
      let opEdits = undefined;
      if (Array.isArray(operation.edits)) {
        opEdits = operation.edits.map(edit => {
          const o = edit?.old_text ?? edit?.oldString;
          const n = edit?.new_text ?? edit?.newString;
          const d = computeDiff(o, n);
          totalAdded += d.added;
          totalDeleted += d.deleted;
          return { old_text: visibleText(o, 16000), new_text: visibleText(n, 16000) };
        });
      }
      return {
        type: operation.type,
        file: visibleText(operation.file, 2000),
        ...(opEdits ? { edits: opEdits } : {}),
        ...(typeof operation.content === 'string' ? { content: visibleText(operation.content, MAX_EDIT_FIELD) } : {}),
      };
    });
    if (totalAdded > 0 || totalDeleted > 0) selected.diff = { added: totalAdded, deleted: totalDeleted };
  }
  if (name === 'delete_file') selected.note = 'The previous contents are available in the recorded file diff.';
  if (Object.keys(selected).length === 0 && Object.keys(args).length > 0) {
    for (const [k, v] of Object.entries(args)) {
      if (/key|secret|token|password|auth/i.test(k)) continue;
      selected[k] = typeof v === 'string' ? visibleText(v, 2000) : v;
    }
  }
  return visibleText(JSON.stringify(selected, null, 2), 28000);
}

function toolDetail(name, args) {
  if (name === 'list_roots') return '';
  if (name === 'apply_patch_batch' && Array.isArray(args?.operations)) {
    return visibleText(args.operations.map(item => `${item.type ?? 'edit'} ${item.file ?? ''}`).join(', '), 2000);
  }
  if (name === 'read_file_ranges' && Array.isArray(args?.ranges)) {
    return visibleText(args.ranges.map(range => {
      const file = range.file ?? '';
      if (!Number.isInteger(range.start_line)) return file;
      const start = range.start_line;
      const end = Number.isInteger(range.end_line) ? range.end_line
        : Number.isInteger(range.max_lines) && range.max_lines > 0 ? start + range.max_lines - 1 : null;
      if (end !== null && end >= start) {
        const count = end - start + 1;
        return `${file} lines ${start}–${end} (${count} ${count === 1 ? 'line' : 'lines'})`;
      }
      return `${file} from line ${start}`;
    }).join(', '), 3000);
  }
  const target = (name === 'verify' || name === 'verify_work') ? `${args?.label ?? 'Check'} (${args?.phase ?? 'verification'})`
    : ['run_command', 'run_computer_command', 'bash', 'shell', 'exec', 'execute_command'].includes(name) ? (args?.command ?? args?.cmd ?? '')
    : name === 'send_email' ? `${args?.to ? `to ${args.to}` : ''}${args?.subject ? ` (${args.subject})` : ''}`
    : name === 'whatsapp_send_message' ? `${args?.jid ?? args?.phone ?? ''}: ${args?.message ? `"${visibleText(args.message, 30)}"` : ''}`
    : name === 'google_maps_research' ? `"${args?.query ?? ''}"`
    : ['glob', 'search_files', 'grep', 'search_content'].includes(name) ? `${args?.query ?? ''} in ${args?.directory ?? ''}`
      : name === 'find_symbol' ? `${args?.symbol ?? ''} in ${args?.directory ?? ''}`
        : args?.file ?? args?.filePath ?? args?.filepath ?? args?.file_path ?? args?.path ?? args?.Path ?? args?.directory ?? args?.query ?? args?.url ?? args?.command ?? args?.cmd ?? args?.item ?? args?.symbol ?? '';
  let location = '';
  if (['read_file', 'read_file_range', 'read'].includes(name) && Number.isInteger(args?.start_line)) {
    const start = args.start_line;
    const end = Number.isInteger(args?.end_line) ? args.end_line
      : Number.isInteger(args?.max_lines) && args.max_lines > 0 ? start + args.max_lines - 1 : null;
    if (end !== null && end >= start) {
      const count = end - start + 1;
      location = ` lines ${start}–${end} (${count} ${count === 1 ? 'line' : 'lines'})`;
    } else {
      location = ` from line ${start}`;
    }
  }
  return visibleText(`${target}${location}`, 2000);
}

module.exports = { toolInput, toolDetail, visibleText };
