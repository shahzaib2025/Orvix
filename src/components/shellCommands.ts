export const SHELL_TOOL_NAMES = new Set([
  "bash",
  "shell",
  "exec",
  "execute_command",
  "run_command",
  "run_computer_command",
  "verify",
  "verify_work",
]);

export function isShellToolName(name: string): boolean {
  return SHELL_TOOL_NAMES.has(name);
}

export type ShellCommandItem = {
  callId: string;
  taskId: string;
  turnId: string;
  name: string;
  command: string;
  directory?: string;
  label?: string;
  shortTitle: string;
  status: "running" | "completed";
  startedAt?: number;
  durationMs?: number;
  output?: string;
  failed?: boolean;
  stopped?: boolean;
  truncated?: boolean;
  evidenceId?: string;
  background?: boolean;
};

function decodeJsonFragment(raw: string): string {
  try {
    return JSON.parse(`"${raw}"`);
  } catch {
    return raw.replace(/\\n/g, "\n").replace(/\\r/g, "").replace(/\\t/g, "\t").replace(/\\([\\"/])/g, "$1");
  }
}

export function parseShellInput(
  rawInput?: string,
  detail?: string,
  name?: string,
): { command: string; directory?: string; label?: string; background: boolean } {
  let command = "";
  let directory: string | undefined;
  let label: string | undefined;
  let background = false;

  if (rawInput) {
    try {
      const parsed = JSON.parse(rawInput) as Record<string, unknown>;
      if (parsed && typeof parsed === "object") {
        const rawCmd = parsed.command ?? parsed.CommandLine ?? parsed.cmd;
        if (typeof rawCmd === "string") command = rawCmd.trim();
        const rawDir = parsed.directory ?? parsed.cwd ?? parsed.workdir;
        if (typeof rawDir === "string" && rawDir.trim()) directory = rawDir.trim();
        if (typeof parsed.label === "string" && parsed.label.trim()) label = parsed.label.trim();
        background = parsed.background === true;
      }
    } catch {
      const cmdMatch = /"(?:command|CommandLine|cmd)"\s*:\s*"([^"\\]*(?:\\.[^"\\]*)*)"/.exec(rawInput);
      if (cmdMatch?.[1]) command = decodeJsonFragment(cmdMatch[1]).trim();
      const dirMatch = /"(?:directory|cwd|workdir)"\s*:\s*"([^"\\]*(?:\\.[^"\\]*)*)"/.exec(rawInput);
      if (dirMatch?.[1]) directory = decodeJsonFragment(dirMatch[1]).trim();
      const labelMatch = /"label"\s*:\s*"([^"\\]*(?:\\.[^"\\]*)*)"/.exec(rawInput);
      if (labelMatch?.[1]) label = decodeJsonFragment(labelMatch[1]).trim();
      background = /"background"\s*:\s*true/i.test(rawInput);
    }
  }

  const cleanedDetail = String(detail ?? "")
    .replace(/^(?:Running|Ran|Checked|Check|Stopped:|Failed:)\s*/i, "")
    .trim();

  if (!command) {
    command = cleanedDetail || (name === "verify" || name === "verify_work" ? "verify" : String(name || "shell"));
  }

  return { command, directory, label, background };
}

export function formatShellShortTitle(command: string, label?: string, name?: string): string {
  const raw = (label || command || name || "Terminal").replace(/\s+/g, " ").trim();
  const concise = raw
    .replace(/^(?:cmd(?:\.exe)?\s+\/[dc]\s+|powershell(?:\.exe)?\s+(?:-\w+\s+)*)/i, "")
    .replace(/^["']|["']$/g, "")
    .trim();
  const base = concise || raw || "Terminal";
  return base.length > 34 ? `${base.slice(0, 31).trimEnd()}…` : base;
}

const ANSI_ESCAPE_RE = /\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\u001b[@-_]/g;

export function normalizeTerminalText(text: string): string {
  if (!text) return "";
  const stripped = text.replace(ANSI_ESCAPE_RE, "").replace(/\r\n/g, "\n");
  if (!stripped.includes("\r")) return stripped;
  return stripped
    .split("\n")
    .map(line => {
      if (!line.includes("\r")) return line;
      const parts = line.split("\r");
      for (let i = parts.length - 1; i >= 0; i--) {
        if (parts[i] !== "") return parts[i];
      }
      return "";
    })
    .join("\n");
}

export function parseShellOutputInfo(
  rawOutput?: string,
  status?: "running" | "completed",
  failed?: boolean,
  stopped?: boolean,
): {
  lines: string[];
  cleanText: string;
  exitCode: number | null;
  evidenceId: string | null;
  isBackgroundNotice: boolean;
} {
  let body = String(rawOutput ?? "");
  let exitCode: number | null = null;
  let evidenceId: string | null = null;

  // Handle JSON output format from verify or structured runners
  if (body.trimStart().startsWith("{")) {
    try {
      const parsed = JSON.parse(body) as Record<string, unknown>;
      if (parsed && typeof parsed === "object") {
        if (typeof parsed.exitCode === "number") exitCode = parsed.exitCode;
        else if (typeof parsed.code === "number") exitCode = parsed.code;
        if (typeof parsed.commandEvidenceId === "string" && parsed.commandEvidenceId) {
          evidenceId = parsed.commandEvidenceId;
        }
        if (typeof parsed.output === "string") {
          body = parsed.output;
        } else if (typeof parsed.stdout === "string" || typeof parsed.stderr === "string") {
          const out = typeof parsed.stdout === "string" ? parsed.stdout : "";
          const err = typeof parsed.stderr === "string" ? parsed.stderr : "";
          body = [out.trimEnd(), err.trimEnd()].filter(Boolean).join("\n");
        }
      }
    } catch {
      /* Streaming or plain text output falls through to line normalization. */
    }
  }

  const exitMatch = /^Exit (-?\d+)\r?\n?/.exec(body);
  if (exitMatch) {
    if (exitCode === null) exitCode = Number(exitMatch[1]);
    body = body.slice(exitMatch[0].length);
  }

  const evMatch = /\r?\nFull command log evidence:\s*([\w-]+)\s*$/.exec(body);
  if (evMatch) {
    if (!evidenceId) evidenceId = evMatch[1];
    body = body.slice(0, evMatch.index);
  }

  const isBackgroundNotice = /\[Started background command /i.test(body);
  const normalized = normalizeTerminalText(body).replace(/\n+$/, "");

  // Drop empty trailing lines only; preserve internal spacing cleanly
  const lines = normalized ? normalized.split("\n") : [];

  // Infer exit status cleanly if not explicit
  if (exitCode === null && status === "completed") {
    if (stopped) exitCode = 130;
    else if (!failed) exitCode = 0;
  }

  return { lines, cleanText: normalized, exitCode, evidenceId, isBackgroundNotice };
}

export type CommandTokenKind = "executable" | "string" | "flag" | "operator" | "text";

export function tokenizeShellCommand(command: string): Array<{ kind: CommandTokenKind; text: string }> {
  const tokens: Array<{ kind: CommandTokenKind; text: string }> = [];
  const re = /("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|&&|\|\||[|;]|(?:\s|^)--?[A-Za-z0-9_.-]+|\s+|[^\s"'|;&]+)/g;
  let seenCommand = false;
  let match: RegExpExecArray | null;
  while ((match = re.exec(command)) !== null) {
    const chunk = match[0];
    if (/^\s+$/.test(chunk)) {
      tokens.push({ kind: "text", text: chunk });
      continue;
    }
    if (/^(?:&&|\|\||[|;])$/.test(chunk)) {
      tokens.push({ kind: "operator", text: chunk });
      seenCommand = false;
      continue;
    }
    if (chunk.startsWith('"') || chunk.startsWith("'")) {
      tokens.push({ kind: "string", text: chunk });
      seenCommand = true;
      continue;
    }
    if (/^\s*--?[A-Za-z0-9_.-]+$/.test(chunk)) {
      tokens.push({ kind: "flag", text: chunk });
      continue;
    }
    if (!seenCommand) {
      tokens.push({ kind: "executable", text: chunk });
      seenCommand = true;
      continue;
    }
    tokens.push({ kind: "text", text: chunk });
  }
  return tokens;
}

export type TerminalLineTone = "error" | "success" | "warn" | "meta" | "normal";

export function classifyTerminalLine(line: string): TerminalLineTone {
  const trimmed = line.trim();
  if (!trimmed) return "normal";
  if (/^(?:[✖✗×]|ERR!|error\b|fatal:|AssertionError|TypeError|ReferenceError|SyntaxError)|error TS\d+:|FAIL\b/i.test(trimmed)) {
    return "error";
  }
  if (/^(?:[✓✔]|PASS\b|built in\b)/i.test(trimmed) || /\bpassed\b/i.test(trimmed) && !/0 passed/i.test(trimmed)) {
    return "success";
  }
  if (/^(?:\[!\]|warn(?:ing)?:|⚠)/i.test(trimmed)) {
    return "warn";
  }
  if (/^(?:>\s|ℹ\s|vite v\d|Prepared bundled)/i.test(trimmed)) {
    return "meta";
  }
  return "normal";
}
