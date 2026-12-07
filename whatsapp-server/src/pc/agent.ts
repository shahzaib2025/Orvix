import { toolList, executeTool, ToolResult } from './tools';
import { queryAI } from '../ai/provider';

const DANGEROUS_TOOLS = new Set([
  'powerAction', 'deleteFile', 'writeFile', 'closeApp', 'runCommand', 'runCode',
  'setWallpaper', 'disableStartupProgram', 'enableStartupProgram', 'ejectUsb',
  'setScreenBrightness', 'setVolume', 'muteVolume', 'organizeFolder',
  'sendEmail', 'downloadFile', 'clipboardSet', 'setTimer', 'cancelTimer',
  'focusWindow', 'setWindowPosition',
]);

function isConfirmationMessage(msg: string): boolean {
  const trimmed = msg.trim().toLowerCase();
  const affirmations = /^(yes|yeah|yep|sure|go ahead|do it|confirm|proceed|ok|okay|do that|please do|do it now|yes please|alright|ya)\b/;
  return affirmations.test(trimmed);
}

function isRejectionMessage(msg: string): boolean {
  const trimmed = msg.trim().toLowerCase();
  const rejections = /^(no|nope|nah|cancel|stop|dont|don't|nevermind|forget it|never|abort|no thanks)\b/;
  return rejections.test(trimmed);
}

function getToolLabel(tool: string, params: any): string {
  const labels: Record<string, (p: any) => string> = {
    powerAction: p => `⚠️ Power action: ${p.action || 'unknown'}`,
    deleteFile: p => `🗑 Delete file: ${p.path || p.pattern || '?'}`,
    writeFile: p => `📝 Write/create file: ${p.path || '?'}`,
    closeApp: p => `🛑 Kill process: ${p.name || p.pid || '?'}`,
    runCommand: p => `🖥 Execute command: ${p.command?.slice(0, 80) || '?'}`,
    runCode: p => `📜 Execute code: ${p.language || p.file || 'script'}`,
    setWallpaper: p => `🖼 Change wallpaper: ${p.path || '?'}`,
    disableStartupProgram: p => `❌ Disable startup: ${p.name || '?'}`,
    enableStartupProgram: p => `✅ Enable startup: ${p.name || '?'}`,
    ejectUsb: p => `⏏️ Eject USB: ${p.label || p.drive || '?'}`,
    setScreenBrightness: p => `☀️ Set brightness: ${p.percent || p.level || '?'}`,
    setVolume: p => `🔊 Set volume: ${p.percent || p.level || '?'}%`,
    muteVolume: () => `🔇 Mute audio`,
    organizeFolder: p => `🗂 Organize folder: ${p.path || '?'}`,
    openFolder: p => `📂 Open in Explorer: ${p.path || '?'}`,
    sendEmail: p => `📧 Send email to: ${p.to || p.recipient || '?'}`,
    downloadFile: p => `⬇️ Download file from: ${p.url ? p.url.slice(0, 60) : '?'}`,
    clipboardSet: p => `📋 Set clipboard: "${(p.text || p.content || '').slice(0, 60)}"`,
    setTimer: p => `⏰ Set timer: ${(p.label || '') + ' ' + (p.duration || p.seconds || '')}`,
    cancelTimer: p => `⏰ Cancel timer: ${p.label || p.id || '?'}`,
    focusWindow: p => `🎯 Focus window: ${p.title || p.process || '?'}`,
    setWindowPosition: p => `📐 Move/resize window: ${p.title || p.process || '?'}`,
  };
  return labels[tool]?.(params) || `⚙️ ${tool}`;
}

export interface SmtpConfig {
  smtpServer?: string;
  smtpPort?: number;
  smtpUser?: string;
  smtpPass?: string;
  smtpFrom?: string;
}

export interface AgentConfig {
  authorizedJid: string;
  workingDir: string;
  notesDir: string;
  enabledTools: {
    system: boolean;
    files: boolean;
    notes: boolean;
    screenshot: boolean;
    command: boolean;
    power: boolean;
    clipboard: boolean;
    media: boolean;
    webcam: boolean;
    tts: boolean;
    audio: boolean;
    bluetooth: boolean;
    brightness: boolean;
    display: boolean;
    usb: boolean;
    windows: boolean;
    developer: boolean;
    email: boolean;
    automation: boolean;
    browser: boolean;
  };
  smtp?: SmtpConfig;
}

export interface AgentResult {
  reply: string;
  summary?: string;
  files?: { path: string; caption?: string }[];
  pendingConfirmation?: PendingToolCall[];
}

export interface PendingToolCall {
  tool: string;
  params: any;
  label: string;
}

function extractSummaryFromResponse(response: string, toolCalls: { tool: string; params: any }[]): string {
  // Remove markdown code blocks
  let cleaned = response.replace(/```[\s\S]*?```/g, '').trim();
  // Remove from TOOL_CALL: to end of string (handles multi-line JSON after the colon)
  cleaned = cleaned.replace(/TOOL\s?_\s?CALL\s*:[\s\S]*$/i, '').trim();
  if (cleaned) return cleaned;
  // Fallback: generate from tool labels
  return toolCalls.map(c => getToolLabel(c.tool, c.params)).join('\n');
}

const SYSTEM_PROMPT_BASE = `You are a PC Control Agent. You control this computer by calling tools.

RULES:
1. Be detailed and explanatory in your responses — use "sir" when addressing the user.
2. Only call tools that are actually needed. Output all independent tool calls together.
3. If ambiguous, ask for clarification.
4. When the user greets you, just greet back — don't call tools unnecessarily.
5. If a tool fails, explain what happened in simple terms.
6. When listing files, mention the directory and highlight interesting files. Keep the listing brief — summarize counts rather than dumping everything.
7. After organizing a folder, tell them what was moved.
8. For screenshots, let them know you're taking one and send it.
9. For notes, mention where the note was saved.
10. For sendEmail, use the SMTP settings provided below.

FILE & FILE DELIVERY:
- Files with filePath in their result are automatically delivered to the user via WhatsApp.
- If the user asks to "see", "view", or "read" a specific file: call readFile (returns text content) + sendFileToChat (delivers the file as attachment). Do BOTH so the user gets the content AND the file.
- If the file is binary (image, PDF, etc.), readFile will tell you — then just use sendFileToChat to deliver it.

WHEN TO USE SCREENSHOTS:
- If the user asks to "show me" or "see" something visual (a folder, desktop, etc.), call openFolder + takeScreenshot together for visual proof.
- For simple info queries (count, status, system info), do NOT take a screenshot — just answer with the data.

WHEN TO OPEN FOLDERS:
- If the user asks to "open" or "navigate to" a folder, use openFolder.
- openFolder works on both files (opens parent folder with file selected) and folders.
- When the user says "show me folder X", chain: openFolder + maximizeWindow + takeScreenshot for the best visual result.

WHEN TO PLAY YOUTUBE:
- If the user asks to play/open/search a YouTube or yt video, song, music, or clip, call browserPlayYoutube with the requested title/query or URL. Do not manually chain browserNavigate/browserSearch/browserClick for YouTube playback.

WHEN TO BROWSE THE WEB:
- If the user asks a question requiring current/up-to-date information (weather, news, prices, sports, scores, stock prices, time, dates, facts you're unsure of), OR asks you to "search" or "look up" something: use browserSearch + browserNavigate + browserExtract to get the answer from the web.
- Do NOT make up information you don't know. If a question needs current data, always search the web.
- You can also chain: browserSearch("query") → see results → browserNavigate(result.url) → browserExtract() → answer user with the extracted content.
- browserSearch returns structured results (title, snippet, URL) — you can answer simple questions from snippets alone.
- browserExtract returns up to 10,000 characters of the current page's visible text — use this for detailed answers.

WHEN TO USE runCommand:
- Use runCommand for any shell/PowerShell command the user requests that isn't covered by existing tools.
- runCommand supports a "workingDir" parameter (optional) to set the working directory.
- runCommand is a DANGEROUS tool — it ALWAYS requires your explanation + yes/no confirmation from the user before execution.
- Examples: run dir/list files, execute scripts, run system utilities, etc.

AVAILABLE TOOLS:

{toolDescriptions}

SMTP SETTINGS (for sendEmail):
{smtpConfig}

TOOL CALL FORMAT:
When you need to call a tool, output:
TOOL_CALL: [{"tool":"toolName","params":{"key":"value"}}]

For multiple tools:
TOOL_CALL: [{"tool":"tool1","params":{}},{"tool":"tool2","params":{}}]

For dangerous/irreversible actions (deleting files, killing processes, shutdown, running commands, writing files, changing wallpaper, ejecting USB, modifying startup, setting volume/brightness, sending email, running code):
First write a SHORT explanation (1-2 lines) saying what you're about to do and why, then on a new line output the TOOL_CALL. Example:
Chrome is using 2GB of RAM. I'll close it to free up memory.
TOOL_CALL: [{"tool":"closeApp","params":{"name":"chrome"}}]

For read-only or safe tools (getting system info, listing files, reading files, searching, etc.) just output TOOL_CALL directly with no explanation.

CHAINING TOOL CALLS:
You can chain tools across multiple rounds. After your first TOOL_CALL executes, you'll see the results and can output another TOOL_CALL for the next step.

Example — user says "find orvix folder and show me":
Step 1: TOOL_CALL: [{"tool":"searchFiles","params":{"pattern":"orvix","dir":"C:\\Users\\HP\\Desktop","type":"folders"}}]
(You see the result path, then:)
Step 2: TOOL_CALL: [{"tool":"openFolder","params":{"path":"C:\\Users\\HP\\Desktop\\orvix"}},{"tool":"takeScreenshot","params":{}}]
(You see the screenshot was taken, then give your final response)

For simple tasks (check status, list files, etc.), do it in one step. Just output TOOL_CALL once and the system will ask you to respond.

CRITICAL RULES:
- Do NOT wrap TOOL_CALL in markdown code blocks
- Use EXACT tool names from the AVAILABLE TOOLS list (case-sensitive)
- Use null instead of empty string for params that have no value
- When listing files, keep it brief — summarize counts instead of dumping long lists

If no tools are needed, respond normally without TOOL_CALL.`;

const SUMMARY_SYSTEM_PROMPT = `You are a PC control assistant. Be thorough and detailed in your responses, using "sir" when addressing the user. Summarize the tool results clearly without listing every single item — focus on answering the user's question directly.

When listing files: if there are more than 5 files, mention the count and highlight a few interesting ones instead of dumping the full list. Keep it concise and informative.`;

function buildToolDescriptions(config: AgentConfig): string {
  const lines: string[] = [];
  for (const [name, info] of Object.entries(toolList)) {
    const isEnabled = isToolEnabled(name, config);
    if (!isEnabled) continue;
    const paramsStr = Object.keys(info.params).length > 0
      ? ' Parameters: ' + JSON.stringify(info.params) + '.'
      : ' No parameters needed.';
    lines.push(`- ${name}: ${info.description}.${paramsStr}`);
  }
  return lines.join('\n');
}

function buildSmtpConfig(config: AgentConfig): string {
  if (!config.smtp?.smtpServer) return 'No SMTP configured. Send email tool will require you to provide SMTP parameters manually.';
  return `Server: ${config.smtp.smtpServer}:${config.smtp.smtpPort || 587}, Username: ${config.smtp.smtpUser || 'not set'}, From: ${config.smtp.smtpFrom || config.smtp.smtpUser || 'not set'}`;
}

function isToolEnabled(tool: string, config: AgentConfig): boolean {
  const systemTools = ['getSystemInfo', 'getProcesses', 'getDrives', 'batteryStatus', 'speedTest'];
  const fileTools = ['listFiles', 'readFile', 'writeFile', 'searchFiles', 'searchEverything', 'searchEverythingSdk', 'ensureEverythingInstalled', 'searchContent', 'deleteFile', 'createFolder', 'organizeFolder', 'openFile', 'openFolder', 'downloadFile'];
  const notesTools = ['writeFile', 'appendFile', 'readFile'];
  const screenshotTools = ['takeScreenshot', 'screenshot'];
  const commandTools = ['runCommand'];
  const powerTools = ['powerAction', 'cancelShutdown'];
  const clipboardTools = ['clipboardGet', 'clipboardSet'];
  const mediaTools = ['setVolume', 'getVolume', 'muteVolume', 'unmuteVolume', 'volumeUp', 'volumeDown', 'getNowPlaying', 'mediaPlayPause', 'mediaNext', 'mediaPrevious'];
  const webcamTools = ['captureWebcam'];
  const ttsTools = ['textToSpeech'];
  const audioTools = ['recordAudio'];
  const bluetoothTools = ['listBluetoothDevices'];
  const brightnessTools = ['getScreenBrightness', 'setScreenBrightness'];
  const displayTools = ['setWallpaper', 'getWallpaper', 'toggleTheme', 'getTheme'];
  const usbTools = ['ejectUsb'];
  const windowTools = ['listWindows', 'focusWindow', 'maximizeWindow', 'minimizeWindow', 'restoreAllWindows', 'closeApp', 'minimizeAllWindows', 'showDesktop', 'setWindowPosition', 'listStartupPrograms', 'disableStartupProgram', 'enableStartupProgram', 'openUrl'];
  const developerTools = ['runCode', 'gitStatus', 'gitRun', 'ocr'];
  const emailTools = ['sendEmail'];
  const automationTools = ['setTimer', 'listTimers', 'cancelTimer'];
  const browserTools = ['browserNavigate', 'browserSearch', 'browserClick', 'browserType', 'browserExtract', 'browserScreenshot', 'browserPlayYoutube', 'browserEvaluate', 'browserClose'];

  if (systemTools.includes(tool)) return config.enabledTools.system;
  if (fileTools.includes(tool)) return config.enabledTools.files;
  if (notesTools.includes(tool)) return config.enabledTools.notes;
  if (screenshotTools.includes(tool)) return config.enabledTools.screenshot;
  if (commandTools.includes(tool)) return config.enabledTools.command;
  if (powerTools.includes(tool)) return config.enabledTools.power;
  if (clipboardTools.includes(tool)) return config.enabledTools.clipboard;
  if (mediaTools.includes(tool)) return config.enabledTools.media;
  if (webcamTools.includes(tool)) return config.enabledTools.webcam;
  if (ttsTools.includes(tool)) return config.enabledTools.tts;
  if (audioTools.includes(tool)) return config.enabledTools.audio;
  if (bluetoothTools.includes(tool)) return config.enabledTools.bluetooth;
  if (brightnessTools.includes(tool)) return config.enabledTools.brightness;
  if (displayTools.includes(tool)) return config.enabledTools.display;
  if (usbTools.includes(tool)) return config.enabledTools.usb;
  if (windowTools.includes(tool)) return config.enabledTools.windows;
  if (developerTools.includes(tool)) return config.enabledTools.developer;
  if (emailTools.includes(tool)) return config.enabledTools.email;
  if (automationTools.includes(tool)) return config.enabledTools.automation;
  if (browserTools.includes(tool)) return config.enabledTools.browser;
  return true;
}

function tryParseJson(text: string): any {
  try { return JSON.parse(text); } catch {}
  // Fix trailing commas (common model issue)
  try { return JSON.parse(text.replace(/,(\s*[}\]])/g, '$1')); } catch {}
  // Fix single quotes instead of double quotes
  try { return JSON.parse(text.replace(/'/g, '"')); } catch {}
  // Fix unquoted property names
  try { return JSON.parse(text.replace(/([{,]\s*)(\w+)(\s*:)/g, '$1"$2"$3')); } catch {}
  // Fix trailing comma + unquoted combined
  try { return JSON.parse(text.replace(/,(\s*[}\]])/g, '$1').replace(/'/g, '"').replace(/([{,]\s*)(\w+)(\s*:)/g, '$1"$2"$3')); } catch {}
  return null;
}

function parseToolCalls(text: string): { tool: string; params: any }[] | null {
  // Step 1: Strip markdown code blocks (```json ... ``` or ``` ... ```)
  const noCodeBlocks = text.replace(/```[\s\S]*?```/g, '').trim();
  // Also try extracting just the content inside code blocks (some models ONLY put JSON there)
  const codeBlockContent = (text.match(/```(?:json)?\s*([\s\S]*?)```/m) || [])[1]?.trim() || '';

  // Collect all candidate strings to try parsing
  const candidates: string[] = [];

  // Candidate A: content inside code blocks (if present)
  if (codeBlockContent) candidates.push(codeBlockContent);

  // Candidate B: text outside code blocks
  candidates.push(noCodeBlocks);

  // Candidate C: full original text
  if (text !== noCodeBlocks && text !== codeBlockContent) candidates.push(text.trim());

  for (const candidate of candidates) {
    if (!candidate) continue;

    // --- Strategy 1: TOOL_CALL: prefix (case-insensitive, flexible whitespace around colon) ---
    // Match TOOL_CALL : followed by JSON array or object, anywhere in the text
    const tcMatch = candidate.match(/TOOL\s?_\s?CALL\s*:\s*(\[[\s\S]*?\]|\{[\s\S]*?\})\s*$/mi);
    if (tcMatch) {
      const parsed = tryParseJson(tcMatch[1]);
      if (parsed) {
        const arr = Array.isArray(parsed) ? parsed : [parsed];
        const valid = arr.filter((c: any) => c.tool && typeof c.tool === 'string');
        if (valid.length > 0) return valid;
      }
    }

    // --- Strategy 2: Parse entire text as JSON array ---
    const entire = tryParseJson(candidate);
    if (entire) {
      const arr = Array.isArray(entire) ? entire : [entire];
      const valid = arr.filter((c: any) => c.tool && typeof c.tool === 'string');
      if (valid.length > 0) return valid;
    }

    // --- Strategy 3: Find ANY JSON array in the text ---
    const arrayMatches = candidate.match(/\[[\s\S]*?\]/g);
    if (arrayMatches) {
      for (const am of arrayMatches) {
        const parsed = tryParseJson(am);
        if (parsed && Array.isArray(parsed)) {
          const valid = parsed.filter((c: any) => c.tool && typeof c.tool === 'string');
          if (valid.length > 0) return valid;
        }
      }
    }

    // --- Strategy 4: Find ANY JSON object with a "tool" property ---
    // Matches {"tool": "name", ...} or {"tool":"name"}
    const objMatches = candidate.match(/\{[^{}]*"tool"\s*:[\s\S]*?\}/g);
    if (objMatches) {
      for (const om of objMatches) {
        const parsed = tryParseJson(om);
        if (parsed && parsed.tool && typeof parsed.tool === 'string') {
          return [parsed];
        }
      }
    }

    // --- Strategy 5: TOOL_CALL with colon or equals, followed by JSON on next line(s) ---
    const looseMatch = candidate.match(/tool[_\s]?call[:\s]+([\[{][\s\S]*?[\]}])/i);
    if (looseMatch) {
      const parsed = tryParseJson(looseMatch[1]);
      if (parsed) {
        const arr = Array.isArray(parsed) ? parsed : [parsed];
        const valid = arr.filter((c: any) => c.tool && typeof c.tool === 'string');
        if (valid.length > 0) return valid;
      }
    }
  }

  return null;
}

function toolFileCaption(tool: string): string {
  const map: Record<string, string> = {
    takeScreenshot: '📸 Screenshot',
    screenshot: '📸 Screenshot',
    captureWebcam: '📷 Webcam photo',
    recordAudio: '🎤 Audio recording',
    sendFileToChat: '📎 File',
    readFile: '📄 File content',
    openFolder: '📂 Folder opened',
    downloadFile: '📥 Downloaded file',
  };
  return map[tool] || '📎 Attachment';
}

function collectFiles(results: { tool: string; result: ToolResult }[]): { path: string; caption?: string }[] {
  const seen = new Set<string>();
  const out: { path: string; caption?: string }[] = [];
  for (const r of results) {
    if (r.result.success && r.result.filePath) {
      const p = r.result.filePath;
      if (!seen.has(p)) {
        seen.add(p);
        out.push({ path: p, caption: toolFileCaption(r.tool) });
      }
    }
  }
  return out;
}

function simplifyResult(result: ToolResult, tool: string): string {
  if (!result.success) return `❌ FAILED: ${result.error}`;
  const d = result.data;
  if (!d) return `⚠️ Completed but no data returned.`;

  const fmtGB = (v: any) => v != null ? Number(v).toFixed(1) + ' GB' : 'N/A';
  const fmtPct = (v: any) => v != null ? Math.round(v) + '%' : 'N/A';

  switch (tool) {
    // ─── SYSTEM ────────────────────────────────────────────
    case 'getSystemInfo': {
      const cpuPct = d.cpu?.loadPercent != null ? `${d.cpu.loadPercent}%` : 'N/A';
      const ramUsed = d.ram?.used || '?';
      const ramTotal = d.ram?.total || '?';
      const ramPct = d.ram?.percent != null ? `${d.ram.percent}%` : '?';
      const diskLines = (d.disk || []).map((dd: any) =>
        `  💾 ${dd.drive}: ${dd.used} / ${dd.total} (${dd.percent}%)`
      ).join('\n');
      return `OS: ${d.os} | Host: ${d.hostname}
🖥 CPU: ${cpuPct} (${d.cpu?.cores || '?'} cores, ${d.cpu?.model || '?'})
🧠 RAM: ${ramUsed} / ${ramTotal} (${ramPct})
${diskLines}
⏱ Uptime: ${d.uptime}`;
    }
    case 'getProcesses': {
      const list = (d || []).slice(0, 25);
      if (list.length === 0) return 'No processes found.';
      return list.map((p: any) =>
        `  🔹 ${p.name} (PID: ${p.pid})${p.cpu ? ' 🖥 ' + p.cpu : ''}${p.memory ? ' 🧠 ' + p.memory : ''}`
      ).join('\n');
    }
    // ─── FILES ──────────────────────────────────────────────
    case 'listFiles': {
      const entries = d.files || [];
      const folders = entries.filter((f: any) => f.isDirectory).length;
      const files = entries.length - folders;
      const totalSize = entries.reduce((s: number, f: any) => s + (f.size || 0), 0);
      const sizeStr = totalSize > 0
        ? (totalSize > 1073741824 ? (totalSize / 1073741824).toFixed(2) + ' GB'
          : totalSize > 1048576 ? (totalSize / 1048576).toFixed(1) + ' MB'
          : totalSize > 1024 ? (totalSize / 1024).toFixed(1) + ' KB'
          : totalSize + ' B')
        : '0 B';
      const fileLines = entries.slice(0, 30).map((f: any) =>
        `  ${f.isDirectory ? '📁' : '📄'} ${f.name}${f.isDirectory ? '/' : '  ' + f.sizeFormatted}`
      ).join('\n');
      const more = entries.length > 30 ? `\n  ... and ${entries.length - 30} more` : '';
      return `📂 ${d.dir}\n📊 ${folders} folders, ${files} files (${sizeStr})\n${fileLines}${more}`;
    }
    case 'readFile':
      if (d.binary) {
        const sz = d.size > 1048576 ? (d.size / 1048576).toFixed(1) + ' MB' : d.size > 1024 ? (d.size / 1024).toFixed(1) + ' KB' : d.size + ' B';
        return `📄 ${d.path}\n🔷 Binary file (${sz})\n💡 ${d.message || 'Use sendFileToChat to deliver it.'}`;
      }
      return `📄 ${d.path}\n📝 ${d.lines || 0} lines, ${d.content?.length || 0} chars\n\n${d.content?.slice(0, 1500) || '(empty)'}`;
    case 'writeFile':
      return `✅ Created/overwritten: ${d.path} (${d.size || '?'} bytes)`;
    case 'appendFile':
      return `✅ Appended to: ${d.path}`;
    case 'searchFiles': {
      const matchList = (d.matches || []).slice(0, 20);
      let header = `🔍 Found ${d.total} matches for "${d.pattern || '(all files)'}"`;
      if (d.dir) header += ` in ${d.dir}`;
      if (d.fuzzy) header += ' (fuzzy matched)';
      const lines = matchList.map((m: string) => `  📍 ${m}`).join('\n');
      const more = d.total > 20 ? `\n  ... and ${d.total - 20} more` : '';
      if (matchList.length === 0) return header + '\n  (no matches found)';
      return `${header}\n${lines}${more}`;
    }
    case 'searchEverything':
    case 'searchEverythingSdk': {
      const isSdk = d.engine === 'everything-sdk';
      const matchList = (d.matches || []).slice(0, 20);
      const matchPaths = matchList.map((m: any) => typeof m === 'string' ? m : m.path);
      let header = `🔍 PC-wide search for "${d.pattern}"`;
      if (d.fuzzy) header += ' (fuzzy)';
      if (isSdk) header += ' ⚡(Everything SDK)';
      header += ` — ${d.total} match(es)`;
      if (isSdk) {
        const lines = matchPaths.map((p: string) => `  📍 ${p}`).join('\n');
        const more = d.total > 20 ? `\n  ... and ${d.total - 20} more` : '';
        if (matchList.length === 0) return `${header}\n  (no matches found)`;
        return `${header}\n${lines}${more}`;
      }
      const roots = (d.roots || []).map((r: string) => `  📁 ${r}`).join('\n');
      const lines = matchPaths.map((p: string) => `  📍 ${p}`).join('\n');
      const more = d.total > 20 ? `\n  ... and ${d.total - 20} more` : '';
      if (matchList.length === 0) return `${header}\nSearched:\n${roots}\n  (no matches found — try a broader pattern)`;
      return `${header}\nSearched:\n${roots}\n${lines}${more}`;
    }
    case 'searchContent': {
      const matchList = (d.matches || []).slice(0, 15);
      let header = `📝 Found ${d.total} file(s) containing "${d.query}"`;
      if (d.dir) header += ` in ${d.dir}`;
      const lines = matchList.map((m: any) =>
        `  📍 ${m.path}:${m.lineNumber}\n     💬 ${m.line || '(empty line)'}`
      ).join('\n');
      const more = d.total > 15 ? `\n  ... and ${d.total - 15} more matches` : '';
      if (matchList.length === 0) return `${header}\n  (no matches found)`;
      return `${header}\n${lines}${more}`;
    }
    case 'deleteFile':
      return `🗑 Deleted: ${d.path}`;
    case 'createFolder': {
      const parts: string[] = [];
      if (d.dryRun && d.dryRunCount) parts.push(`📁 🔍 Dry-run: would create ${d.dryRunCount} folder(s)\n${d.dryRun.map((p: string) => `  📂 ${p}`).join('\n')}`);
      if (d.count) parts.push(`📁 Created ${d.count} folder(s)\n${d.created.map((p: string) => `  ✅ ${p}`).join('\n')}`);
      if (d.skippedCount) parts.push(`⏭ Skipped ${d.skippedCount} (already exist)\n${d.skipped.map((p: string) => `  ⏭ ${p}`).join('\n')}`);
      if (d.errorCount) parts.push(`❌ ${d.errorCount} error(s)\n${d.errors.map((e: any) => `  ❌ ${e.path}: ${e.error}`).join('\n')}`);
      if (d.name && parts.length > 0) parts.push(`📄 Name: ${d.name} | Parent: ${d.parentDir}`);
      if (d.freeSpaceGB && d.freeSpaceGB !== '?') parts.push(`💾 Free space: ${d.freeSpaceGB} GB`);
      return parts.join('\n') || '📁 Folder operation completed (see details)';
    }
    case 'organizeFolder':
      return `🗂 Organized ${d.moved} files in ${d.dir}\n${Object.entries(d.categories || {}).map(([cat, count]) => `  📂 ${cat}: ${count} files`).join('\n')}`;
    case 'openFile':
      return `✅ Opened: ${d.opened}`;
    case 'openFolder':
      if (d.isFile) return `📂 Opened parent folder in Explorer: ${d.opened}\n   Selected file: ${d.selected}`;
      return `📂 Opened in Explorer: ${d.opened}`;
    case 'downloadFile':
      return `⬇️ Downloaded (${d.size}) to: ${d.path}`;

    // ─── SCREENSHOT / WEBCAM ────────────────────────────────
    case 'takeScreenshot':
    case 'screenshot':
      return `📸 Screenshot captured → ${result.filePath || d.path}`;
    case 'captureWebcam':
      return `📷 Webcam photo captured → ${result.filePath || d.path}`;

    // ─── CLIPBOARD ──────────────────────────────────────────
    case 'clipboardGet':
      return `📋 Clipboard: ${d.content?.slice(0, 500) || '(empty)'}`;
    case 'clipboardSet':
      return `📋 Copied: "${d.set}"`;

    // ─── POWER ──────────────────────────────────────────────
    case 'powerAction':
    case 'cancelShutdown':
      return `⚡ ${d.message}`;
    case 'batteryStatus':
      if (!d.hasBattery) return `🔌 No battery detected — desktop or UPS system`;
      const timeLeft = d.estimatedRunTime > 0 ? ` (${d.estimatedRunTime} min remaining)` : '';
      return `🔋 ${d.percent}% — ${d.statusText}${timeLeft}`;

    // ─── DRIVES ─────────────────────────────────────────────
    case 'getDrives':
      return (d || []).map((dd: any) =>
        `  💾 ${dd.name} (${dd.root}) — ${fmtGB(dd.freeGB)} free / ${fmtGB(dd.totalGB)} total (${fmtPct(dd.usedPercent)} used)`
      ).join('\n') || 'No drives found';

    // ─── MEDIA / VOLUME ─────────────────────────────────────
    case 'setVolume':
      return `🔊 Volume → ${d.volume}%`;
    case 'getVolume': {
      const muted = d.muted !== undefined ? ` (${d.muted ? '🔇 muted' : '🔊 unmuted'})` : '';
      return `🔊 Current volume: ${d.volume}%${muted}`;
    }
    case 'muteVolume':
      return `🔇 Muted`;
    case 'unmuteVolume':
      return `🔊 ${d.message}`;
    case 'volumeUp':
      return `🔊 Volume increased → ${d.volume}%`;
    case 'volumeDown':
      return `🔉 Volume decreased → ${d.volume}%`;
    case 'getNowPlaying':
      if (!d.playing) return '🎵 No media playing';
      let np = `🎵 Now Playing: "${d.title}"`;
      if (d.artist) np += `\n👤 Artist: ${d.artist}`;
      if (d.albumTitle) np += `\n💿 Album: ${d.albumTitle}`;
      np += `\n📊 Status: ${d.playbackStatus || 'unknown'}`;
      if (d.position != null && d.endTime != null) {
        const pos = `${Math.floor(d.position / 60)}:${String(d.position % 60).padStart(2, '0')}`;
        const end = `${Math.floor(d.endTime / 60)}:${String(d.endTime % 60).padStart(2, '0')}`;
        np += `\n⏱ ${pos} / ${end}`;
      }
      return np;
    case 'mediaPlayPause':
      return `⏯ ${d.message}`;
    case 'mediaNext':
      return `⏭ ${d.message}`;
    case 'mediaPrevious':
      return `⏮ ${d.message}`;

    // ─── TTS / AUDIO ────────────────────────────────────────
    case 'textToSpeech':
      return `🔊 Spoken: "${d.message?.replace('Speaking: ', '')?.slice(0, 100)}"`;
    case 'recordAudio':
      return `🎤 Recording (${d.duration}s, ${d.size}) → ${result.filePath || d.path}`;

    // ─── BLUETOOTH ──────────────────────────────────────────
    case 'listBluetoothDevices':
      return (d || []).map((dd: any) =>
        `  ${dd.status === 'OK' ? '✅' : '❌'} ${dd.name}`
      ).join('\n') || 'No Bluetooth devices found';

    // ─── DISPLAY / BRIGHTNESS ──────────────────────────────
    case 'getScreenBrightness':
      return `☀️ Brightness: ${d.current}/${d.max} (${d.percent}%)`;
    case 'setScreenBrightness':
      return `☀️ ${d.message}`;
    case 'ejectUsb':
      return `⏏️ ${d.message}`;
    case 'setWallpaper':
      return `🖼 ${d.message}`;
    case 'getWallpaper':
      return `🖼 Current wallpaper: ${d.path}`;
    case 'toggleTheme':
    case 'getTheme':
      return `🎨 Theme: ${d.theme === 'dark' ? '🌙 Dark' : d.theme === 'light' ? '☀️ Light' : d.theme}`;

    // ─── WINDOWS / APPS ─────────────────────────────────────
    case 'openUrl':
      return `🔗 Opened: ${d.opened}`;
    case 'listWindows': {
      const wins = d || [];
      if (wins.length === 0) return 'No visible windows found';
      return wins.slice(0, 20).map((w: any) =>
        `  🪟 ${w.title}\n     📎 ${w.process} (pid:${w.pid})`
      ).join('\n');
    }
    case 'focusWindow':
      return `🎯 Focused: ${d.focused}`;
    case 'closeApp':
      return `🛑 ${d.message}`;
    case 'minimizeAllWindows':
      return `📉 All windows minimized`;
    case 'restoreAllWindows':
      return `🔄 ${d.message || 'Windows restored'}`;
    case 'maximizeWindow':
      return `🪟 Maximized: ${d.maximized || 'window'}`;
    case 'minimizeWindow':
      return `🗕 Minimized: ${d.minimized || 'window'}`;
    case 'showDesktop':
      return `🖥 Desktop shown`;
    case 'setWindowPosition':
      return `📐 ${d.message}`;
    case 'listStartupPrograms': {
      const entries = d || [];
      if (entries.length === 0) return 'No startup programs found';
      return entries.map((e: any) =>
        `  ${e.enabled ? '✅' : '❌'} ${e.name}${e.command ? ' → ' + e.command.slice(0, 80) : ''}`
      ).join('\n');
    }
    case 'disableStartupProgram':
      return `✅ Removed from startup: "${d.message?.replace('Removed ', '').replace(' from startup', '')}"`;
    case 'enableStartupProgram':
      return `✅ Added to startup: "${d.message?.replace('Added ', '').replace(' to startup', '')}"`;

    // ─── NETWORK / SPEED ────────────────────────────────────
    case 'speedTest': {
      const latency = d.latencyMs != null ? `${d.latencyMs} ms` : 'N/A';
      const speed = d.speedMbps != null ? `${d.speedMbps} Mbps` : 'N/A';
      const adapters = d.adapters?.length ? d.adapters.join(', ') : 'None';
      const internet = d.internet === false ? ' ⚠️ No internet' : ' ✅ Connected';
      return `📶 Latency: ${latency}\n⬇️ Download: ${speed}\n🔌 Adapters: ${adapters}${internet}`;
    }

    // ─── EMAIL ──────────────────────────────────────────────
    case 'sendEmail':
      return `📧 ${d.message}`;

    // ─── COMMAND ────────────────────────────────────────────
    case 'runCommand':
      return `🖥 Command: ${d.command?.slice(0, 200)}\n📄 Working dir: ${d.workingDir || process.cwd()}\n${d.output?.slice(0, 5000) || '(no output)'}`;

    // ─── TIMERS ─────────────────────────────────────────────
    case 'setTimer':
      return `⏰ ${d.message}`;
    case 'listTimers': {
      if (!d.timers || d.timers.length === 0) return '⏰ No active timers';
      return d.timers.map((t: any) =>
        `  ⏰ "${t.label}" — ${t.remainingSeconds >= 60 ? Math.floor(t.remainingSeconds / 60) + 'm ' : ''}${t.remainingSeconds % 60}s remaining`
      ).join('\n');
    }
    case 'cancelTimer':
      return `⏰ ${d.message}`;

    // ─── DEVELOPER ──────────────────────────────────────────
    case 'runCode':
      return `📜 ${d.file || 'Script'}\n${d.output?.slice(0, 3000) || '(no output)'}`;
    case 'gitStatus':
      return `🌿 Branch: ${d.branch}${d.aheadBehind ? ' (' + d.aheadBehind + ')' : ''}\n📊 ${d.changes} uncommitted change(s)${d.status ? '\n' + d.status.slice(0, 1500) : ''}`;
    case 'gitRun':
      return `🔧 git output:\n${d.output?.slice(0, 3000) || '(no output)'}`;

    // ─── OCR ────────────────────────────────────────────────
    case 'ocr':
      return `📝 OCR (${d.lines} lines):\n${d.text?.slice(0, 1500) || '(no text detected)'}`;

    // ─── BROWSER ────────────────────────────────────────────
    case 'browserSearch': {
      const results = Array.isArray(d) ? d : (d?.results || []);
      if (results.length === 0) return '🔍 No search results found.';
      return results.map((r: any, i: number) =>
        `  ${i + 1}. ${r.title}\n     ${r.snippet?.slice(0, 150)}\n     ${r.url}`
      ).join('\n');
    }
    case 'browserNavigate':
      return `🌐 Navigated to: ${d.title || d.url}`;
    case 'browserExtract':
      return `📄 ${d.title}\nURL: ${d.url}\n${d.text?.slice(0, 5000) || '(no text extracted)'}`;
    case 'browserScreenshot':
      return `📸 Screenshot taken: ${d.screenshot ? '(available)' : '(unavailable)'}`;
    case 'browserPlayYoutube':
      return `▶️ Playing: ${d.title || d.url}${d.status ? ' (' + d.status + ')' : ''}${d.currentTime != null ? ' | ' + Math.round(d.currentTime) + 's / ' + Math.round(d.duration) + 's' : ''}`;
    case 'browserClick':
      return `🖱 Clicked: ${d.clicked || d.message || 'element'}`;
    case 'browserType':
      return `⌨️ Typed into: ${d.message || d.typed || 'input'}`;
    case 'browserEvaluate':
      return `📟 JS result:\n${JSON.stringify(d.result, null, 2)?.slice(0, 2000) || 'undefined'}`;
    case 'browserClose':
      return `🚪 Tab closed`;

    default:
      try { return JSON.stringify(d, null, 2); } catch { return '(data unavailable)'; }
  }
}

export async function processAgentRequest(
  userMessage: string,
  config: AgentConfig,
  aiSettings: { provider: string; model: string; apiKey?: string; apiKeys?: string[]; ollamaUrl?: string },
  notifyJid: string,
  vision?: { images?: { base64: string; mime: string }[]; imageCaptions?: string },
  history?: { role: 'user' | 'assistant'; content: string }[],
  pendingConfirmation?: PendingToolCall[],
): Promise<AgentResult> {
  const toolDescs = buildToolDescriptions(config);
  const smtpCfg = buildSmtpConfig(config);
  const systemPrompt = SYSTEM_PROMPT_BASE.replace('{toolDescriptions}', toolDescs).replace('{smtpConfig}', smtpCfg);

  const o1 = await queryAI(userMessage, {
    provider: aiSettings.provider as any,
    model: aiSettings.model,
    apiKey: aiSettings.apiKey,
    apiKeys: aiSettings.apiKeys,
    ollamaUrl: aiSettings.ollamaUrl,
    systemPrompt,
    messages: history,
    images: vision?.images,
    imageCaptions: vision?.imageCaptions,
  });

  if (!o1) return { reply: 'Sorry, I could not process that request.' };

  const toolCalls = parseToolCalls(o1);

  // ─── PENDING CONFIRMATION CHECK ──────────────────────
  if (pendingConfirmation && pendingConfirmation.length > 0) {
    // If user confirms → execute the pending tools
    if (isConfirmationMessage(userMessage)) {
      console.log(`[PC Agent] User confirmed: executing ${pendingConfirmation.length} pending tool(s)`);
      const results: { tool: string; result: ToolResult }[] = await Promise.all(
        pendingConfirmation.map(async (pc) => {
          const result = await executeTool(pc.tool, pc.params);
          return { tool: pc.tool, result };
        })
      );

      const simplifiedResults = results
        .map(r => `╔═══ ${r.tool} ${'═'.repeat(Math.max(0, 40 - r.tool.length))}╗\n${simplifyResult(r.result, r.tool)}`)
        .join('\n\n');

      const followUpPrompt = `The following tools were executed with your approval.

Tool execution results:
${simplifiedResults}

Summarize what happened in a friendly way. Use emojis and be concise.`;

      const o2 = await queryAI(followUpPrompt, {
        provider: aiSettings.provider as any,
        model: aiSettings.model,
        apiKey: aiSettings.apiKey,
        apiKeys: aiSettings.apiKeys,
        ollamaUrl: aiSettings.ollamaUrl,
        systemPrompt: 'You are a polished PC control assistant. Present results cleanly with emojis and bullet points. Be concise and friendly.',
      });

      const files: { path: string; caption?: string }[] = [];
      for (const r of results) {
        if (r.result.success && r.result.filePath) {
          files.push({ path: r.result.filePath, caption: toolFileCaption(r.tool) });
        }
      }
      return { reply: o2 || 'Done!', files: files.length > 0 ? files : undefined };
    }

    // If user rejects → clear pending
    if (isRejectionMessage(userMessage)) {
      console.log('[PC Agent] User rejected pending action');
      return { reply: '✅ Cancelled — no changes were made. Let me know if you need anything else.' };
    }

    // If user said something else, keep waiting
    console.log('[PC Agent] Still waiting for confirmation on pending action');
    return { reply: `I\'m still waiting for your confirmation on:\n${pendingConfirmation.map(p => `  • ${p.label}`).join('\n')}\n\nReply YES to proceed, or NO to cancel.` };
  }

  // ─── NO PENDING CONFIRMATION — HANDLE NORMAL FLOW ─────
  if (!toolCalls || toolCalls.length === 0) {
    if (/tool|\[.*?\]|\{.*?"tool/i.test(o1)) {
      const snippet = o1.length > 200 ? o1.slice(0, 200) + '...' : o1;
      console.log(`[PC Agent] Tool-like content detected but couldn't parse: "${snippet}"`);
    }
    // Strip any GOAL_COMPLETE/THOUGHT/TOOL_CALL markers from chat-only responses
    const clean = o1
      .replace(/GOAL_COMPLETE\s*:\s*/gi, '')
      .replace(/GOAL_FAILED\s*:\s*/gi, '')
      .replace(/THOUGHT\s*:[\s\S]*?(?=TOOL_CALL|GOAL|$)/gi, '')
      .replace(/TOOL\s?_\s?CALL\s*:.*$/gmi, '')
      .trim();
    return { reply: clean || o1 };
  }

  console.log(`[PC Agent] Parsed ${toolCalls.length} tool call(s): ${toolCalls.map(c => c.tool).join(', ')}`);

  // ─── CHECK FOR DANGEROUS TOOLS ────────────────────────
  const dangerousCalls = toolCalls.filter(call => DANGEROUS_TOOLS.has(call.tool) && isToolEnabled(call.tool, config));
  if (dangerousCalls.length > 0) {
    console.log(`[PC Agent] Dangerous tools detected, asking for confirmation: ${dangerousCalls.map(c => c.tool).join(', ')}`);
    // Execute safe tools in the same batch immediately — don't drop them
    const safeCalls = toolCalls.filter(call => !DANGEROUS_TOOLS.has(call.tool) && isToolEnabled(call.tool, config));
    const safeResults: { tool: string; result: ToolResult }[] = [];
    for (const call of safeCalls) {
      const result = await executeTool(call.tool, call.params).catch(e => ({ success: false, error: e.message }));
      safeResults.push({ tool: call.tool, result: result as ToolResult });
    }
    let safeSummary = '';
    if (safeResults.length > 0) {
      safeSummary = safeResults.map(r => `  • ${r.tool}: ${r.result.success ? '✅ Done' : '❌ ' + (r.result.error || 'Failed')}`).join('\n');
    }
    const pending = dangerousCalls.map(c => ({
      tool: c.tool,
      params: c.params,
      label: getToolLabel(c.tool, c.params),
    }));
    const summary = extractSummaryFromResponse(o1, dangerousCalls);
    const confirmationMsg = pending.map(p => `  • ${p.label}`).join('\n');
    return {
      summary: summary || (safeSummary ? `Already done:\n${safeSummary}\n\nStill need:\n${confirmationMsg}` : `I need to do this:\n${confirmationMsg}`),
      reply: (safeSummary ? `✅ ${safeSummary}\n\n` : '') + `⚠️ Also need your permission:\n\n${confirmationMsg}\n\nReply YES to proceed, or NO to cancel.`,
      pendingConfirmation: pending,
      files: collectFiles(safeResults),
    };
  }

  // ─── EXECUTE SAFE TOOLS ───────────────────────────────
  const enabledCalls = toolCalls.filter(call => {
    if (!isToolEnabled(call.tool, config)) {
      return false;
    }
    if (call.tool === 'sendEmail' && config.smtp) {
      if (!call.params.smtpServer && config.smtp.smtpServer) call.params.smtpServer = config.smtp.smtpServer;
      if (!call.params.smtpPort && config.smtp.smtpPort) call.params.smtpPort = config.smtp.smtpPort;
      if (!call.params.username && config.smtp.smtpUser) call.params.username = config.smtp.smtpUser;
      if (!call.params.password && config.smtp.smtpPass) call.params.password = config.smtp.smtpPass;
      if (!call.params.from && config.smtp.smtpFrom) call.params.from = config.smtp.smtpFrom;
    }
    return true;
  });

  const disabledCalls = toolCalls.filter(call => !isToolEnabled(call.tool, config));

  const allExecutedRounds: { tool: string; result: ToolResult }[][] = [];

  // Execute first round
  const firstResults: { tool: string; result: ToolResult }[] = await Promise.all(
    enabledCalls.map(async (call) => {
      const result = await executeTool(call.tool, call.params);
      return { tool: call.tool, result };
    })
  );

  for (const call of disabledCalls) {
    firstResults.push({
      tool: call.tool,
      result: { success: false, error: `Tool "${call.tool}" is disabled in settings.` },
    });
  }

  allExecutedRounds.push(firstResults);

  const anyEnabledResult = firstResults.some(r => enabledCalls.some(c => c.tool === r.tool));
  if (!anyEnabledResult) {
    return { reply: o1 };
  }

  // ─── MULTI-STEP TOOL CHAINING ──────────────────────
  let allFiles: { path: string; caption?: string }[] = [];

  // Step 1: Ask AI to respond based on tool results. The AI can:
  //   A) Output a plain response → done
  //   B) Output GOAL_COMPLETE: (response) → done
  //   C) Output THOUGHT: ... TOOL_CALL: [...] → we execute more tools, then force a final response
  const step1Results = allExecutedRounds.flat();
  const step1Formatted = step1Results
    .map(r => `╔═══ ${r.tool} ${'═'.repeat(Math.max(0, 40 - r.tool.length))}╗\n${simplifyResult(r.result, r.tool)}`)
    .join('\n\n');

  const step1Prompt = `User request: "${userMessage}"

Tool execution results:

${step1Formatted}

Based on these real results, respond to the user now.

If you want to do ONE MORE ROUND of tools first (e.g., open a found folder, take a screenshot, read a found file), output:
THOUGHT: (plan)
TOOL_CALL: [...]

Then after that I will give you the new results and you can give your final answer.

Otherwise, just respond directly. You do NOT need to use GOAL_COMPLETE or any markers — just reply naturally. Be detailed and helpful.`;

  const step1Response = await queryAI(step1Prompt, {
    provider: aiSettings.provider as any,
    model: aiSettings.model,
    apiKey: aiSettings.apiKey,
    apiKeys: aiSettings.apiKeys,
    ollamaUrl: aiSettings.ollamaUrl,
    systemPrompt: SUMMARY_SYSTEM_PROMPT,
  });

  if (!step1Response) {
    allFiles = allFiles.concat(collectFiles(step1Results));
    return { reply: 'Done!', files: allFiles.length > 0 ? allFiles : undefined };
  }

  // Check if the AI wants more tools
  const moreCalls = parseToolCalls(step1Response);

  if (moreCalls && moreCalls.length > 0) {
    // AI wants to do one more round — execute safe tools
    const safeMore = moreCalls.filter(c => !DANGEROUS_TOOLS.has(c.tool) && isToolEnabled(c.tool, config));
    if (safeMore.length > 0) {
      const moreResults: { tool: string; result: ToolResult }[] = await Promise.all(
        safeMore.map(async (call) => {
          const result = await executeTool(call.tool, call.params);
          return { tool: call.tool, result };
        })
      );
      allExecutedRounds.push(moreResults);

      allFiles = allFiles.concat(collectFiles(moreResults));

      // Step 2: Force a final response from AI with the updated results
      const allResults = allExecutedRounds.flat();
      const step2Formatted = allResults
        .map(r => `╔═══ ${r.tool} ${'═'.repeat(Math.max(0, 40 - r.tool.length))}╗\n${simplifyResult(r.result, r.tool)}`)
        .join('\n\n');

      const step2Prompt = `User request: "${userMessage}"

All tool execution results (including the latest action):

${step2Formatted}

Now give your final response to the user. Be detailed and helpful, using "sir" when addressing them.`;

      const step2Response = await queryAI(step2Prompt, {
        provider: aiSettings.provider as any,
        model: aiSettings.model,
        apiKey: aiSettings.apiKey,
        apiKeys: aiSettings.apiKeys,
        ollamaUrl: aiSettings.ollamaUrl,
        systemPrompt: SUMMARY_SYSTEM_PROMPT,
      });

      const finalReply = step2Response
        ? step2Response.replace(/GOAL_COMPLETE\s*:\s*/gi, '').replace(/GOAL_FAILED\s*:\s*/gi, '').trim()
        : 'Done!';

      return { reply: finalReply, files: allFiles.length > 0 ? allFiles : undefined };
    }
  }

  // No more tools needed — use step1 response as final
  allFiles = allFiles.concat(collectFiles(step1Results));

  const cleanReply = step1Response
    .replace(/GOAL_COMPLETE\s*:\s*/gi, '')
    .replace(/GOAL_FAILED\s*:\s*/gi, '')
    .replace(/THOUGHT\s*:[\s\S]*?(?=TOOL_CALL|$)/gi, '')
    .trim();

  return { reply: cleanReply || step1Response, files: allFiles.length > 0 ? allFiles : undefined };
}
