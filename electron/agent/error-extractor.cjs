// High-signal compiler, test, and runtime error extractor for self-healing loops
const ANSI_REGEX = /\x1B(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~])/g;
const CLIXML_REGEX = /#<\s*CLIXML[\s\S]*?(?:<\/Objs>|_x000D__x000A_|\r?\n(?=[^<#]))/gi;
const SHELL_ENVIRONMENT_ERROR = /(?:ParserError|CommandNotFoundException|MissingOpenParenthesis|The term '.*' is not recognized|is not recognized as an internal or external command|The system cannot find the path specified|Syntax error:|The '<' operator is reserved|Bash\/CallMsi\/ERROR_FILE_NOT_FOUND|ERROR_FILE_NOT_FOUND|Variable reference is not valid)/i;
const NOT_FOUND_RESULT = /(?:No installed package found matching input criteria|No package found matching input criteria)/i;
const PACKAGE_MANAGER_COMMAND = /(?:^|[\s;&|])(?:winget|msiexec|choco|chocolatey|scoop)\b/i;
const MSI_PERMISSION_ERROR = /(?:Error 1730|You must be an Administrator|administrator privileges|requires administrator|requires elevation|access is denied|RunAs)/i;
const MSI_LOG_ERROR = /(?:1622|installation log file)/i;
const MSI_FATAL_ERROR = /(?:1603|1619|1620|1618|1616|1314|Uninstall failed with exit code)/i;
const BLOCKED_ERROR = /(?:Terminating host runtime processes|is blocked because|blocked by Orvix|Command declined by user|User rejected permission|Agent commands cannot access|System and credential folders are unavailable|permission denied|access is denied|\b(?:EACCES|EPERM)\b)/i;
const ENVIRONMENT_DEPENDENCY_ERROR = /(?:pdo_mysql|PDOException|could not find driver|SQLSTATE\[[A-Z0-9]+\]|Class ['"]?PDO['"]? not found|Access denied for user|Unknown database|Connection refused|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|extension .* is not loaded|PHP extension .* (?:missing|not loaded))/i;
const INVOCATION_ERROR = /(?:Could not open input file: [^\n]*;|The syntax of the command is incorrect|The filename, directory name, or volume label syntax is incorrect|Command line code.*(?:unexpected token|syntax error)|Broad (?:drive-wide|recursive) .* searches (?:are|of whole drives are) disabled|This host uses cmd\.exe|cmd\.exe does not use|PowerShell requires the call operator|does not support \/dev\/null|Use one command per call|verify accepts one command per check|No source repair is needed for this invocation error|Unicode(?:Encode|Decode)Error|charmap_encode|cp1252\.py|Direct package (?:installation|update|repair|removal) through shell is blocked|& was unexpected at this time)/i;
const HOST_DISCOVERY_COMMAND = /^(?:where(?:\.exe)?|get-childitem|get-itemproperty|get-command|get-content|test-path|reg\s+query|winget\s+(?:list|search|show))\b/i;
const WINDOWS_CRASH_CODES = new Map([
  [0xC0000005, 'access violation'],
  [0xC000007B, 'invalid image format'],
  [0xC0000135, 'required DLL was not found'],
  [0xC0000139, 'DLL entry point was not found'],
  [0xC0000142, 'DLL initialization failed'],
  [0xC0000374, 'heap corruption'],
  [0xC0000409, 'stack buffer overrun / fail-fast'],
  [0xC0000602, 'fail-fast process termination'],
]);

function windowsExitCode(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Number.isInteger(value) ? (value < 0 ? value + 0x100000000 : value) : null;
  }
  const text = String(value ?? '').trim();
  if (/^0x[0-9a-f]+$/i.test(text)) return parseInt(text, 16);
  if (/^-?\d+$/.test(text)) {
    const numeric = Number(text);
    return Number.isInteger(numeric) ? (numeric < 0 ? numeric + 0x100000000 : numeric) : null;
  }
  return null;
}

function windowsProcessCrash(exitCode, output = '') {
  const code = windowsExitCode(exitCode);
  const known = code === null ? null : WINDOWS_CRASH_CODES.get(code);
  if (known) return { code: `0x${code.toString(16).toUpperCase()}`, description: known };
  const text = String(output ?? '');
  if (/0x0?c0000005|3221225477|-1073741819|VCRUNTIME140\.dll|access violation/i.test(text)) {
    return { code: '0xC0000005', description: 'access violation' };
  }
  return null;
}

function interpolatedPhpInvocation(command, output) {
  if (!/php(?:\.exe)?\s+-r\b/i.test(String(command ?? ''))) return false;
  if (!/\$[A-Za-z_{]/.test(String(command ?? ''))) return false;
  return /(?:unexpected token|syntax error|Parse error)/i.test(String(output ?? ''));
}

function interpolatedPythonInvocation(command, output) {
  if (!/python(?:\.exe)?\s+-c\b/i.test(String(command ?? ''))) return false;
  return /(?:SyntaxError|IndentationError|TabError|File "<string>")/i.test(String(output ?? ''));
}

// Classify a failed command by cause. The repair gate uses this instead of
// reading the model's prose, so an explanation cannot suppress a real defect.
// Invocation failures are command-runner defects, not source defects.
function classifyCommandFailure(output, exitCode = null, command = '') {
  const clean = stripAnsi(output);
  const numericExit = Number(exitCode);
  const packageCommand = PACKAGE_MANAGER_COMMAND.test(String(command ?? ''));
  if (BLOCKED_ERROR.test(clean)) return 'blocked';
  if (windowsProcessCrash(exitCode, clean)) return 'environment';
  if (NOT_FOUND_RESULT.test(clean)) return 'not_found';
  if (packageCommand && (MSI_PERMISSION_ERROR.test(clean) || numericExit === 1730)) return 'blocked';
  if (packageCommand && (MSI_LOG_ERROR.test(clean) || numericExit === 1622)) return 'invocation';
  if (packageCommand && (MSI_FATAL_ERROR.test(clean) || [1603, 1618, 1619, 1620, 1314].includes(numericExit))) return 'environment';
  if (INVOCATION_ERROR.test(clean) || interpolatedPhpInvocation(command, clean) || interpolatedPythonInvocation(command, clean)) return 'invocation';
  if (SHELL_ENVIRONMENT_ERROR.test(clean)) return 'environment';
  if (ENVIRONMENT_DEPENDENCY_ERROR.test(clean)) return 'environment';
  if (/(?:COMMAND TIMED OUT AFTER|timed out after \d+ seconds)/i.test(clean)) return 'timeout';
  if (HOST_DISCOVERY_COMMAND.test(String(command ?? '').trim()) && (!clean.trim() || /Cannot find path|does not exist/i.test(clean))) return 'invocation';
  if (exitCode === 0 || String(exitCode) === '0') return 'none';
  return 'source';
}

function stripAnsi(text) {
  let cleaned = String(text || '').replace(ANSI_REGEX, '');
  if (cleaned.includes('#< CLIXML') || cleaned.includes('#<CLIXML')) {
    cleaned = cleaned.replace(CLIXML_REGEX, '');
  }
  return cleaned;
}

const ERROR_PATTERNS = [
  // TypeScript / JavaScript
  /(?:error\s+TS\d+|TS\d+:)/i,
  /(?:SyntaxError|TypeError|ReferenceError|RangeError|URIError|EvalError):/i,
  /Cannot find module\b/i,
  /\bFailed to resolve import\b/i,
  /\[vite\]\s+Internal server error/i,
  /\[esbuild\]|\[rollup\]/i,
  /^\s*at\s+.*(?:\([^\)]+:\d+:\d+\)|[^\s]+:\d+:\d+)/,

  // Test runners (Jest, Vitest, Mocha, Pytest, Oxlint)
  /^\s*(?:FAIL|✕|●|x)\s+/i,
  /(?:eslint|oxc)\([a-z-]+\):/i,
  /(?:Expected|Received):/i,
  /(?:AssertionError|Assertion failed|assert\s+.*failed)/i,

  // Python
  /Traceback \(most recent call last\):/i,
  /^\s*File\s+"[^"]+",\s+line\s+\d+/i,

  // Rust / Go / C / Compilers
  /error\[E\d+\]:/i,
  /-->\s+.*\.rs:\d+:\d+/i,
  /panic:\s+/i,
  /\.go:\d+:\d+:\s+/i,

  // Shell / Package managers
  /is not recognized as an internal or external command/i,
  /command not found/i,
  /permission denied/i,
  /\b(?:EACCES|ENOENT|EPERM)\b/i,
  /npm\s+ERR!/i,
  /yarn\s+error/i
];

function extractHighSignalErrors(cleanText, maxChars = 2500) {
  const lines = cleanText.split(/\r?\n/);
  const matchedIndices = new Set();

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (ERROR_PATTERNS.some(pattern => pattern.test(line))) {
      // Include 1 line before (if context) and 2 lines after
      const start = Math.max(0, i - 1);
      const end = Math.min(lines.length - 1, i + 3);
      for (let j = start; j <= end; j++) {
        matchedIndices.add(j);
      }
    }
  }

  if (matchedIndices.size === 0) {
    // Fallback: take the trailing 30 non-empty lines where the error reason usually resides
    const nonBlank = lines.filter(l => l.trim().length > 0);
    return nonBlank.slice(-30).join('\n').slice(0, maxChars);
  }

  const sortedIndices = Array.from(matchedIndices).sort((a, b) => a - b);
  const extractedLines = [];
  let lastIdx = -1;

  for (const idx of sortedIndices) {
    if (lastIdx !== -1 && idx > lastIdx + 1) {
      extractedLines.push('---');
    }
    extractedLines.push(lines[idx]);
    lastIdx = idx;
  }

  const result = extractedLines.join('\n');
  return result.length > maxChars ? result.slice(0, maxChars) + '\n... [additional diagnostics truncated]' : result;
}

function formatSelfHealingBanner(exitCode, output, timedOut = false, command = '') {
  const cleanOutput = stripAnsi(output);
  const crash = windowsProcessCrash(exitCode, cleanOutput);
  const highSignal = extractHighSignalErrors(cleanOutput);

  // Compact the full output to avoid token waste, taking head and tail
  let outputSummary = cleanOutput;
  if (cleanOutput.length > 6000) {
    outputSummary = cleanOutput.slice(0, 2000) + '\n\n... [intermediate console output omitted] ...\n\n' + cleanOutput.slice(-3000);
  }
  const crashSummary = crash
    ? `[HOST RUNTIME CRASH] ${crash.code} (${crash.description}). The process terminated before it could report a source diagnostic.`
    : '';
  const combinedSummary = [crashSummary, outputSummary.trim()].filter(Boolean).join('\n');

  const failureKind = timedOut ? 'timeout' : (crash ? 'environment' : classifyCommandFailure(cleanOutput, exitCode, command));
  const title = timedOut ? 'COMMAND TIMED OUT AFTER 180 SECONDS'
    : failureKind === 'not_found' ? `COMMAND COMPLETED: No Matching Item (Exit Code ${exitCode})`
      : `COMMAND FAILED: Exit Code ${exitCode}`;
  const directiveLines = failureKind === 'timeout'
    ? [
        'The command timed out. This is not a project source defect.',
        'Do NOT edit project source files. Narrow the target or scope, avoid recursive scans of user or system directories, and retry only with a bounded command.'
      ]
    : failureKind === 'not_found'
    ? [
        'The command completed but found no matching item. This is an empty query result, not a source defect or environment blocker.',
        'Do not edit project source files. Do not retry the same query unless the target or filter changes.'
      ]
    : failureKind === 'blocked'
      ? [
          `The command was blocked by host policy or an environment restriction (not a project source defect).`,
          'Do NOT edit project source files to work around the block. Use an allowed alternative, ask for the required permission, or report the limitation honestly.'
        ]
      : failureKind === 'invocation'
        ? [
            `The command invocation failed (not a project source defect).`,
            'Do NOT edit project source files to fix a shell quoting, inline-code, or command-construction error.',
            'Correct the command invocation, use one command per check, or move inline code into a temporary script, then retry the check.'
          ]
        : failureKind === 'environment'
          ? [
              `The command failed with exit code ${exitCode} due to an environment, runtime, or shell error (not a project source defect).`,
              'Do NOT edit project source files to fix this. Repair or replace the host runtime/shell, or use a valid alternative, then retry.',
              'A Windows access violation or missing DLL is a host blocker; report it and stop retrying the same interpreter.'
            ]
          : [
              `The command failed with exit code ${exitCode}. Address and resolve the specific errors`,
              'indicated above in the affected source files using edit,',
              'then re-run the verification command before concluding or marking work complete.'
            ];

  return [
    '================================================================================',
    `[${title}]`,
    'HIGH-PRIORITY COMPILER/TEST DIAGNOSTICS:',
    highSignal.trim(),
    '================================================================================',
    'COMMAND CONSOLE SUMMARY:',
    combinedSummary.trim(),
    '================================================================================',
    failureKind === 'not_found' ? '[COMMAND RESULT]:' : '[SELF-HEALING DIRECTIVE]:',
    ...directiveLines,
    '================================================================================'
  ].join('\n');
}

module.exports = {
  stripAnsi,
  extractHighSignalErrors,
  formatSelfHealingBanner,
  classifyCommandFailure,
  windowsProcessCrash
};
