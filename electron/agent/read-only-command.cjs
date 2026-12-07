// Conservative observation recognition. Unknown commands retain ordinary write
// tracking/approval; they are never labelled read-only based on a model claim.
function isGitReadOnly(segment) {
  const afterGit = segment.trim().replace(/^git(?:\.exe)?\b/i, '').trim();
  if (!afterGit) return false;
  const tokens = [];
  let current = '', inQuote = '';
  for (let i = 0; i < afterGit.length; i++) {
    const char = afterGit[i];
    if (inQuote) {
      if (char === inQuote && afterGit[i - 1] !== '\\') inQuote = '';
      else current += char;
      continue;
    }
    if (char === '"' || char === "'") {
      inQuote = char;
      continue;
    }
    if (/\s/.test(char)) {
      if (current) { tokens.push(current); current = ''; }
    } else {
      current += char;
    }
  }
  if (current) tokens.push(current);
  let idx = 0;
  while (idx < tokens.length) {
    const token = tokens[idx];
    if (token === '-C' || token === '-c' || token === '--git-dir' || token === '--work-tree') {
      idx += 2;
    } else if (token.startsWith('-C') || token.startsWith('--git-dir=') || token.startsWith('--work-tree=') || token.startsWith('-c')) {
      idx += 1;
    } else if (token === '--no-pager' || token === '--bare' || token === '--no-replace-objects') {
      idx += 1;
    } else {
      break;
    }
  }
  const subCommand = tokens[idx]?.toLowerCase();
  const readOnlySubCommands = new Set([
    'status', 'diff', 'log', 'branch', 'show', 'grep', 'rev-parse', 'tag',
    'remote', 'describe', 'shortlog', 'check-ignore', 'ls-files', 'cat-file', 'version'
  ]);
  return readOnlySubCommands.has(subCommand);
}

function isReadOnlyCommand(value) {
  const command = String(value ?? '').trim();
  if (!command || /[\r\n]/.test(command)) return false;

  // Track quotes so arguments with regex, globs (e.g. -g "!node_modules"), and pipes inside strings are preserved.
  // Reject command substitutions even inside double quotes.
  const segments = [];
  let quote = '', start = 0;
  for (let i = 0; i < command.length; i++) {
    const char = command[i];
    const prev = i > 0 ? command[i - 1] : '';

    if (quote) {
      if (char === quote && prev !== '\\') {
        quote = '';
        continue;
      }
      // In double quotes, backticks and $( command substitution execute code in shells
      if (quote === '"') {
        if (char === '`' && prev !== '\\') return false;
        if (char === '$' && (command[i + 1] === '(' || command[i + 1] === '{') && prev !== '\\') return false;
      }
      continue;
    }

    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }

    // Dangerous shell operators outside quotes:
    // Variables, substitutions, blocks, and redirections
    if (char === '`' || char === '$' || char === '%' || char === '{' || char === '}' || char === '!' || char === '>' || char === '<' || char === '(' || char === ')') return false;

    // Segment separators outside quotes: ';', '|', or '&&'
    if (char === ';') {
      if (prev === '\\') return false;
      segments.push(command.slice(start, i).trim());
      start = i + 1;
    } else if (char === '|') {
      if (prev === '\\') return false;
      if (command[i + 1] === '|') {
        segments.push(command.slice(start, i).trim());
        i++;
        start = i + 1;
      } else {
        segments.push(command.slice(start, i).trim());
        start = i + 1;
      }
    } else if (char === '&') {
      if (command[i + 1] === '&') {
        segments.push(command.slice(start, i).trim());
        i++;
        start = i + 1;
      } else {
        // Single '&' is background execution
        return false;
      }
    }
  }

  if (quote) return false;
  segments.push(command.slice(start).trim());

  const allowed = /^(?:Select-String|Get-Content|Get-ChildItem|Get-Item|Get-ItemProperty|Test-Path|Resolve-Path|Get-Location|Get-Process|Get-CimInstance|Get-Counter|Select-Object|Measure-Object|Sort-Object|Format-Table|Format-List|pwd|ls|dir|cat|type|head|tail|wc|where(?:\.exe)?|which|rg|grep|findstr|find)$/i;
  const versionQuery = /^(?:node|npm|git|python|python3|py|php|bun|deno|ruby|perl|gcc|clang|opencode|rustc|cargo|go|dotnet|java)\s+(?:-v|--version|-V|version|models)$/i;

  return segments.every(segment => {
    const trimmed = segment.trim();
    if (!trimmed) return true;
    if (versionQuery.test(trimmed)) return true;
    if (isGitReadOnly(trimmed)) return true;
    const match = /^([\w.-]+)(?:\s+(.*))?$/.exec(trimmed);
    if (!match || !allowed.test(match[1])) return false;
    // Select-Object calculated properties / rg preprocessors execute code.
    if (/--pre(?:\b|-)|--config\b|-(?:ExpandProperty|Property)\s+["']?\s*[@{]/i.test(match[2] ?? '')) return false;
    return true;
  });
}
module.exports = { isReadOnlyCommand };
