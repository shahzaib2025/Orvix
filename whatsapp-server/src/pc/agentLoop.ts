import { executeTool, toolList } from './tools';
import { queryAI, extractThinking } from '../ai/provider';
import { v4 as uuidv4 } from 'uuid';
import * as path from 'path';

// Global request queue — serializes AI requests to prevent rate limits
const requestQueue: { fn: () => Promise<void> }[] = [];
let queueRunning = false;
let lastRequestTime = 0;
const MIN_REQUEST_GAP = 350;

async function processQueue(): Promise<void> {
  if (queueRunning) return;
  queueRunning = true;
  while (requestQueue.length > 0) {
    const item = requestQueue.shift();
    if (item) {
      try { await item.fn(); } catch {}
    }
  }
  queueRunning = false;
}

function enqueueRequest<T>(fn: () => Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    requestQueue.push({
      fn: async () => {
        // Pacing: ensure minimum gap between consecutive requests
        const now = Date.now();
        const elapsed = now - lastRequestTime;
        if (elapsed < MIN_REQUEST_GAP) {
          await new Promise(r => setTimeout(r, MIN_REQUEST_GAP - elapsed));
        }
        lastRequestTime = Date.now();
        try { resolve(await fn()); } catch (e) { reject(e); }
      },
    });
    processQueue();
  });
}

export interface AgentLoopConfig {
  maxSteps: number;
  maxDurationMinutes: number;
  temperature: number;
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
  workingDir: string;
  notesDir: string;
  smtp: { smtpServer: string; smtpPort: number; smtpUser: string; smtpPass: string; smtpFrom: string };
}

export interface AgentLoopStep {
  step: number;
  thought: string;
  action: string | null;
  actionParams: any;
  result: string;
  error: string | null;
  timestamp: number;
}

export interface AgentLoopSession {
  id: string;
  goal: string;
  status: 'running' | 'completed' | 'failed' | 'cancelled';
  step: number;
  maxSteps: number;
  startTime: number;
  elapsedMs: number;
  config: AgentLoopConfig;
  history: AgentLoopStep[];
  summary: string;
  cancelled: boolean;
  consecutiveFailures: number;
  _onEvent: ((type: string, data: any) => void) | null;
}

// Fallback tool chain — when a tool fails, try these alternatives
const TOOL_FALLBACKS: Record<string, { tool: string; params?: Record<string, any> }[]> = {
  searchFiles: [
    { tool: 'listDirectory', params: { path: '' } },
    { tool: 'searchFiles', params: { pattern: '*', dir: '' } },
  ],
  readFile: [
    { tool: 'searchFiles', params: { pattern: '' } },
    { tool: 'listDirectory', params: { path: '' } },
  ],
  getProcesses: [
    { tool: 'getSystemInfo' },
  ],
  getWifiNetworks: [
    { tool: 'getSystemInfo' },
  ],
  takeScreenshot: [
    { tool: 'browserScreenshot' },
  ],
  screenshot: [
    { tool: 'browserScreenshot' },
  ],
  listDirectory: [
    { tool: 'searchFiles', params: { pattern: '*', dir: '' } },
  ],
};

function classifyError(err: string): 'transient' | 'permanent' {
  return /(timeout|busy|locked|rate|limit|econnrefused|too many|try again|temporary)/i.test(err)
    ? 'transient' : 'permanent';
}

function isBrowserTool(tool: string | null | undefined): boolean {
  return !!tool && /^browser[A-Z]/.test(tool);
}

function isRetryableToolError(err: string | null | undefined): boolean {
  if (!err) return false;
  return /(connection closed|session closed|target closed|browser has disconnected|protocol error|timeout|navigation|net::|econnrefused|temporar)/i.test(err);
}

type ToolCall = { tool: string; params: any };

function screenshotWindowTargetFromPath(rawPath: string): string {
  const cleaned = String(rawPath || '').replace(/[\\\/]+$/, '');
  if (!cleaned) return '';
  const base = path.basename(cleaned);
  const ext = path.extname(base);
  if (ext) return path.basename(path.dirname(cleaned));
  return base;
}

function enhanceScreenshotWindowChain(calls: ToolCall[] | null): ToolCall[] | null {
  if (!calls || calls.length === 0) return calls;
  const hasScreenCapture = calls.some(c => c.tool === 'takeScreenshot' || c.tool === 'screenshot');
  const openIdx = calls.findIndex(c => c.tool === 'openFolder' || c.tool === 'openFile');
  if (!hasScreenCapture || openIdx < 0) return calls;

  const existingMax = calls.find(c => c.tool === 'maximizeWindow');
  const existingMin = calls.find(c => c.tool === 'minimizeWindow');
  const openedPath = calls[openIdx]?.params?.path || calls[openIdx]?.params?.filePath || '';
  const title = existingMax?.params?.titleOrProcess || existingMax?.params?.name || screenshotWindowTargetFromPath(openedPath);
  if (!title) return calls;

  const next = calls.slice();
  const screenshotIdx = next.findIndex(c => c.tool === 'takeScreenshot' || c.tool === 'screenshot');

  // Set savePath on screenshot to save into the opened folder
  if (openedPath) {
    next.forEach(c => {
      if ((c.tool === 'takeScreenshot' || c.tool === 'screenshot') && !c.params.savePath) {
        c.params = { ...c.params, savePath: path.resolve(openedPath) };
      }
    });
  }

  const maxIdx = next.findIndex(c => c.tool === 'maximizeWindow');
  if (maxIdx < 0 || maxIdx > screenshotIdx) {
    if (maxIdx >= 0) next.splice(maxIdx, 1);
    next.splice(openIdx + 1, 0, { tool: 'maximizeWindow', params: { titleOrProcess: title } });
  }

  const lastScreenshotIdx = next.map(c => c.tool === 'takeScreenshot' || c.tool === 'screenshot').lastIndexOf(true);
  const minIdx = next.findIndex(c => c.tool === 'minimizeWindow');
  if (minIdx < 0 || minIdx < lastScreenshotIdx) {
    if (minIdx >= 0) next.splice(minIdx, 1);
    next.splice(lastScreenshotIdx + 1, 0, { tool: 'minimizeWindow', params: { titleOrProcess: existingMin?.params?.titleOrProcess || existingMin?.params?.name || title } });
  }

  return next;
}

function detectToolForQuery(query: string): { tool: string; params: any } | null {
  const q = query.toLowerCase();
  const desktop = (process.env.USERPROFILE || '') + '\\Desktop';
  if (/orvix/i.test(q)) {
    return { tool: 'searchFiles', params: { pattern: 'orvix', dir: desktop, type: 'folders' } };
  } else if (/(^|\s)(find|search|locate|show)\s/i.test(q)) {
    const m = q.match(/(?:find|search|locate|show)\s+(\w+)/i);
    const term = m ? m[1] : q.replace(/.*?(?:find|search|locate|show)\s*/i, '').trim().split(/\s+/)[0];
    if (term && term.length > 1) return { tool: 'searchFiles', params: { pattern: term, dir: desktop } };
  } else if (/(system|computer|cpu|ram|memory|disk|info)/i.test(q)) {
    return { tool: 'getSystemInfo', params: {} };
  } else if (/(process|program|app|running)/i.test(q)) {
    return { tool: 'getProcesses', params: {} };
  } else if (/(battery|charge|power)/i.test(q)) {
    return { tool: 'batteryStatus', params: {} };
  } else if (/screenshot/i.test(q)) {
    return { tool: 'takeScreenshot', params: {} };
  } else if (/(brightness|screen)/i.test(q)) {
    return { tool: 'getScreenBrightness', params: {} };
  } else if (/(volume|sound|audio)/i.test(q)) {
    return { tool: 'getVolume', params: {} };
  } else if (/(wifi|network|internet)/i.test(q)) {
    return { tool: 'getWifiNetworks', params: {} };
  } else if (/(clipboard|copy)/i.test(q)) {
    return { tool: 'clipboardGet', params: {} };
  } else if (/(list|check|how many|count|file|folder|directory)/i.test(q)) {
    // Try to extract specific folder from queries like "my music folder" or "the downloads folder"
    const folderMatch = q.match(/(?:my|the)\s+([a-z]+)\s+folder/i);
    if (folderMatch) {
      const folderName = folderMatch[1].charAt(0).toUpperCase() + folderMatch[1].slice(1);
      return { tool: 'listDirectory', params: { path: (process.env.USERPROFILE || '') + '\\' + folderName } };
    }
    return { tool: 'listDirectory', params: { path: desktop } };
  }
  return null;
}

const sessions = new Map<string, AgentLoopSession>();

function buildToolDescriptions(config: AgentLoopConfig): string {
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

function isToolEnabled(tool: string, config: AgentLoopConfig): boolean {
  const systemTools = ['getSystemInfo', 'getProcesses', 'getDrives', 'batteryStatus', 'speedTest'];
  const fileTools = ['listFiles', 'readFile', 'writeFile', 'searchFiles', 'searchEverything', 'searchEverythingSdk', 'ensureEverythingInstalled', 'deleteFile', 'createFolder', 'organizeFolder', 'openFile', 'openFolder', 'downloadFile'];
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
  try { return JSON.parse(text.replace(/,(\s*[}\]])/g, '$1')); } catch {}
  try { return JSON.parse(text.replace(/'/g, '"')); } catch {}
  try { return JSON.parse(text.replace(/([{,]\s*)(\w+)(\s*:)/g, '$1"$2"$3')); } catch {}
  // Fix Windows paths: double any backslash not followed by valid JSON escape char
  try { return JSON.parse(text.replace(/\\(?!["\\/btnrf])/g, '\\\\')); } catch {}
  return null;
}

function normalizeParams(params: any): any {
  if (typeof params === 'string') return params.replace(/[\\\/]+$/, '').trim();
  if (Array.isArray(params)) return params.map(normalizeParams);
  if (params && typeof params === 'object') {
    const out: any = {};
    for (const [k, v] of Object.entries(params)) out[k] = normalizeParams(v);
    return out;
  }
  return params;
}

function parseToolCalls(text: string): { tool: string; params: any }[] | null {
  const noCodeBlocks = text.replace(/```[\s\S]*?```/g, '').trim();
  const codeBlockContent = (text.match(/```(?:json)?\s*([\s\S]*?)```/m) || [])[1]?.trim() || '';
  const candidates: string[] = [];
  if (codeBlockContent) candidates.push(codeBlockContent);
  candidates.push(noCodeBlocks);
  if (text !== noCodeBlocks && text !== codeBlockContent) candidates.push(text.trim());

  for (const candidate of candidates) {
    if (!candidate) continue;
    const tcMatch = candidate.match(/TOOL\s?_\s?CALL\s*:\s*(\[[\s\S]*?\]|\{[\s\S]*?\})\s*$/mi);
    if (tcMatch) {
      const parsed = tryParseJson(tcMatch[1]);
      if (parsed) {
        const arr = Array.isArray(parsed) ? parsed : [parsed];
        const valid = arr.filter((c: any) => c.tool && typeof c.tool === 'string').map((c: any) => ({ tool: c.tool, params: normalizeParams(c.params || {}) }));
        if (valid.length > 0) return valid;
      }
    }
    const entire = tryParseJson(candidate);
    if (entire) {
      const arr = Array.isArray(entire) ? entire : [entire];
      const valid = arr.filter((c: any) => c.tool && typeof c.tool === 'string').map((c: any) => ({ tool: c.tool, params: normalizeParams(c.params || {}) }));
      if (valid.length > 0) return valid;
    }
    const arrayMatches = candidate.match(/\[[\s\S]*?\]/g);
    if (arrayMatches) {
      for (const am of arrayMatches) {
        const parsed = tryParseJson(am);
        if (parsed && Array.isArray(parsed)) {
          const valid = parsed.filter((c: any) => c.tool && typeof c.tool === 'string').map((c: any) => ({ tool: c.tool, params: normalizeParams(c.params || {}) }));
          if (valid.length > 0) return valid;
        }
      }
    }
  }

  // Fallback: if text has THOUGHT: prefix but no TOOL_CALL:, try to detect tool names inline
  if (/THOUGHT\s*:/i.test(noCodeBlocks)) {
    const toolNames = Object.keys(toolList);
    const found: { tool: string; params: any }[] = [];
    for (const toolName of toolNames) {
      const re = new RegExp(`\\b${escapeRegex(toolName)}\\b`, 'i');
      if (re.test(noCodeBlocks)) {
        found.push({ tool: toolName, params: {} });
      }
    }
    if (found.length > 0) return found;
  }

  return null;
}

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function extractThought(text: string): string {
  const thinkMatch = text.match(/<think>([\s\S]*?)<\/think>/i);
  if (thinkMatch) return thinkMatch[1].trim();
  const thoughtMatch = text.match(/THOUGHT\s*:\s*([^\n]*)/i);
  if (thoughtMatch) return thoughtMatch[1].trim();
  const lines = text.split('\n').filter(l => l.trim());
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith('💭') || trimmed.startsWith('Thought:')) {
      return trimmed.replace(/^(💭|Thought:)\s*/i, '').trim();
    }
  }
  return '';
}

function formatToolResult(tool: string, data: any): string {
  if (!data || typeof data !== 'object') return String(data || '');
  switch (tool) {
    case 'getSystemInfo': {
      const parts: string[] = [];
      if (data.cpu) parts.push(`🧠 CPU: ${data.cpu.model || ''} (${data.cpu.cores || '?'} cores, ${data.cpu.loadPercent || 0}% load)`);
      if (data.ram) parts.push(`💾 RAM: ${data.ram.used || '?'} / ${data.ram.total || '?'} (${data.ram.percent || 0}%)`);
      if (Array.isArray(data.disk)) data.disk.forEach((d: any) => parts.push(`💿 ${d.drive || '?'}: ${d.used || '?'} / ${d.total || '?'} (${d.percent || 0}% full)`));
      if (data.uptime) parts.push(`⏱ Uptime: ${data.uptime}`);
      if (data.hostname) parts.push(`🖥 Host: ${data.hostname}`);
      if (data.os) parts.push(`📀 OS: ${data.os}${data.platform ? ` (${data.platform})` : ''}`);
      return parts.length > 0 ? parts.join('\n') : JSON.stringify(data).slice(0, 1000);
    }
    case 'openFolder': {
      const opened = data.opened || data;
      return `📁 Opened in Explorer: ${opened}`;
    }
    case 'listFiles':
    case 'listDirectory':
    case 'readDirectory': {
      const items = Array.isArray(data) ? data : (data.files || data.items || []);
      if (!Array.isArray(items) || items.length === 0) return '📁 (empty)';
      const maxShow = 20;
      const lines = items.slice(0, maxShow).map((f: any) => {
        const name = f.name || f.path || f;
        const isDir = f.isDirectory || f.type === 'directory';
        const size = f.size ? ` (${(f.size / 1024).toFixed(1)} KB)` : '';
        return `${isDir ? '📁' : '📄'} ${name}${size}`;
      });
      if (items.length > maxShow) lines.push(`... and ${items.length - maxShow} more`);
      return lines.join('\n');
    }
    case 'getScreenBrightness': {
      const val = data.brightness ?? data.value ?? data.percentage ?? data;
      return `☀️ Screen brightness: ${val}%`;
    }
    case 'getVolume':
    case 'getAudioDevices': {
      const vol = data.volume ?? data.value ?? data;
      const muted = data.muted !== undefined ? ` (${data.muted ? '🔇 muted' : '🔊 unmuted'})` : '';
      return `🔊 Volume: ${vol}%${muted}`;
    }
    case 'getBatteryStatus':
    case 'battery': {
      const pct = data.percentage ?? data.battery ?? data.level ?? data;
      const plug = data.charging ?? data.plugged ? '⚡' : '🔋';
      return `${plug} Battery: ${pct}%${data.remainingTime ? ` (${data.remainingTime} remaining)` : ''}`;
    }
    case 'getClipboard':
    case 'readClipboard': {
      const text = data.text ?? data.content ?? data;
      const snippet = String(text).slice(0, 200);
      return `📋 Clipboard: "${snippet}"${String(text).length > 200 ? '...' : ''}`;
    }
    case 'takeScreenshot':
    case 'screenshot': {
      const path = data.path || data;
      return `📸 Screenshot saved: ${path}`;
    }
    case 'sendFileToChat': {
      return `📤 Sent to chat: ${data.name} (${data.path})`;
    }
    case 'minimizeAllWindows': {
      return `📉 ${data.message || 'Done'}`;
    }
    case 'restoreAllWindows': {
      return `🔄 ${data.message || 'Windows restored'}`;
    }
    case 'showDesktop': {
      return `🖥 ${data.message || 'Desktop shown'}`;
    }
    case 'maximizeWindow': {
      return `🪟 Maximized: ${data.maximized || 'window'}`;
    }
    case 'minimizeWindow': {
      return `🗕 Minimized: ${data.minimized || 'window'}`;
    }
    case 'getWifiNetworks':
    case 'listWifi': {
      const nets = Array.isArray(data) ? data : (data.networks || []);
      if (!Array.isArray(nets)) return JSON.stringify(data).slice(0, 1000);
      return nets.map((n: any) => `📶 ${n.ssid || n.name || '?'}${n.signal ? ` (${n.signal}%)` : ''}${n.security ? ` [${n.security}]` : ''}`).join('\n');
    }
    case 'getLocation':
    case 'getGeoLocation': {
      const lat = data.latitude ?? data.lat;
      const lon = data.longitude ?? data.lng ?? data.lon;
      return `📍 Location: ${lat}, ${lon}${data.city ? ` (${data.city})` : ''}${data.country ? `, ${data.country}` : ''}`;
    }
    case 'browserNavigate': {
      return `🌐 Navigated to ${data.url}\n📄 Title: ${data.title}`;
    }
    case 'browserSearch': {
      if (Array.isArray(data) && data.length > 0) {
        return data.map((r: any, i: number) => `${i + 1}. ${r.title}\n   ${r.snippet || ''}\n   ${r.url}`).join('\n\n');
      }
      return 'No search results.';
    }
    case 'browserClick': {
      return `🖱 Clicked: ${data.clicked}`;
    }
    case 'browserType': {
      return `⌨️ Typed: "${data.typed}"`;
    }
    case 'browserExtract': {
      return `📄 ${data.url}\n📌 ${data.title}\n\n${data.text}`;
    }
    case 'browserScreenshot': {
      return `📸 Screenshot taken (${data.screenshot ? Math.round(data.screenshot.length * 0.75 / 1024) + ' KB' : ''})`;
    }
    case 'browserPlayYoutube': {
      return `▶️ Playing: ${data.title}`;
    }
    case 'browserEvaluate': {
      const val = typeof data.result === 'object' ? JSON.stringify(data.result).slice(0, 500) : String(data.result).slice(0, 500);
      return `💻 JS result: ${val}`;
    }
    case 'browserClose': {
      return '🗕 Tab closed';
    }
    case 'searchFiles': {
      const matchList = Array.isArray(data.matches) ? data.matches : [];
      const total = data.total ?? matchList.length;
      const pattern = data.pattern || '(all files)';
      let header = `🔍 Searched "${pattern}"${data.dir ? ` in ${data.dir}` : ''}`;
      if (data.fuzzy) header += ' (fuzzy)';
      header += ` — ${total} match(es)`;
      if (matchList.length === 0) return `${header}\n  (no matches found)`;
      const maxShow = 15;
      const lines = matchList.slice(0, maxShow).map((m: string) => `  📍 ${m}`);
      if (matchList.length > maxShow) lines.push(`  ... and ${total - maxShow} more`);
      return `${header}\n${lines.join('\n')}`;
    }
    case 'searchEverything':
    case 'searchEverythingSdk': {
      const matchList = Array.isArray(data.matches) ? data.matches : [];
      const total = data.total ?? matchList.length;
      const pattern = data.pattern || '(all files)';
      const isSdk = data.engine === 'everything-sdk';
      let header = `🔍 PC-wide search for "${pattern}"`;
      if (data.fuzzy) header += ' (fuzzy)';
      if (isSdk) header += ' ⚡(Everything SDK)';
      header += ` — ${total} match(es)`;
      const matchPaths = matchList.map((m: any) => typeof m === 'string' ? m : m.path);
      if (isSdk) {
        if (matchPaths.length === 0) return `${header}\n  (no matches found)`;
        const maxShow = 10;
        const lines = matchPaths.slice(0, maxShow).map((p: string) => `  📍 ${p}`);
        if (matchPaths.length > maxShow) lines.push(`  ... and ${total - maxShow} more`);
        return `${header}\n${lines.join('\n')}`;
      }
      const roots = Array.isArray(data.roots) ? data.roots.map((r: string) => `  📁 ${r}`) : [];
      const rootLines = roots.length > 0 ? `\nSearched:\n${roots.join('\n')}` : '';
      if (matchPaths.length === 0) return `${header}${rootLines}\n  (no matches found — try a broader pattern)`;
      const maxShow = 10;
      const lines = matchPaths.slice(0, maxShow).map((p: string) => `  📍 ${p}`);
      if (matchPaths.length > maxShow) lines.push(`  ... and ${total - maxShow} more`);
      return `${header}${rootLines}\n${lines.join('\n')}`;
    }
    case 'searchContent': {
      const matchList = Array.isArray(data.matches) ? data.matches : [];
      const total = data.total ?? matchList.length;
      const query = data.query || '(all files)';
      let header = `📝 Content search for "${query}"${data.dir ? ` in ${data.dir}` : ''} — ${total} file(s)`;
      if (matchList.length === 0) return `${header}\n  (no matches found)`;
      const maxShow = 10;
      const lines = matchList.slice(0, maxShow).map((m: any) => {
        const path = m.path || m.file || '?';
        const lineNum = m.lineNumber ?? m.line ?? '';
        const lineText = m.lineContent || m.line || '';
        const snippet = lineText ? `\n     💬 ${lineText.slice(0, 120)}` : '';
        return `  📍 ${path}${lineNum ? `:${lineNum}` : ''}${snippet}`;
      });
      if (matchList.length > maxShow) lines.push(`  ... and ${total - maxShow} more`);
      return `${header}\n${lines.join('\n')}`;
    }
    default: {
      // Generic pretty-print for JSON objects
      const entries = Object.entries(data).filter(([k, v]) => typeof v !== 'object' || v === null);
      if (entries.length > 0) {
        return entries.map(([k, v]) => `• ${k}: ${v}`).join('\n');
      }
      // Single array of strings
      if (Array.isArray(data) && data.length > 0 && typeof data[0] === 'string') {
        return data.map((v: string) => `• ${v}`).join('\n');
      }
      return JSON.stringify(data).slice(0, 1000);
    }
  }
}

function extractSummaryFromHistory(history: AgentLoopStep[], goal: string): string {
  const completedSteps = history.filter(s => s.result && !s.error);
  if (completedSteps.length === 0) return `Goal "${goal}" — no steps completed.`;
  const results = completedSteps.map(s => `Step ${s.step}: ${s.action} → ${s.result.slice(0, 200)}`).join('\n');
  return `Goal: "${goal}"\nCompleted ${completedSteps.length} step(s):\n${results}`;
}

const SYSTEM_PROMPT_BASE = `You are an autonomous agent working toward a GOAL. You operate in a continuous loop — no user interaction, no asking questions, no permissions.

CORE RULES:
1. You are given a GOAL. Work toward it autonomously step by step.
2. Each iteration, output your thinking then optionally call tools.
3. NEVER ask the user a question. NEVER ask for permission. Just do it.
4. If you hit an error, try a different approach — don't keep retrying the same thing.
5. When the goal is fully achieved, output: GOAL_COMPLETE followed by a brief summary.
6. If you cannot proceed (no useful tools, goal impossible, stuck), output: GOAL_FAILED followed by why.

OUTPUT FORMAT:
Each iteration you MUST output:

THOUGHT: (what you're thinking, your plan, what you expect to happen)

Then optionally:
TOOL_CALL: [{"tool":"toolName","params":{"key":"value"}}]

For multiple tools (parallel execution):
TOOL_CALL: [{"tool":"tool1","params":{}},{"tool":"tool2","params":{}}]

When done:
GOAL_COMPLETE: Summary of what was accomplished

When stuck:
GOAL_FAILED: Reason why you cannot proceed

RULES FOR TOOL USAGE:
- For read-only/safe tools (getSystemInfo, listFiles, readFile, searchFiles, clipboardGet, etc.) — just call them directly.
- For dangerous tools (deleteFile, writeFile, runCommand, powerAction, closeApp, sendEmail, setWallpaper, etc.) — first state why you need to do it, then call.
- For any request to play/open/search a YouTube or yt video, song, music, or clip, call browserPlayYoutube with the requested title/query or URL. Do not manually chain browserNavigate/browserSearch/browserClick for YouTube playback.
- For any request needing current/up-to-date information (weather, news, prices, sports, stock prices, time, dates), OR if the goal requires web data: use browserSearch → browserNavigate → browserExtract to get the answer from the web. Do NOT make up information.
- runCommand supports an optional "workingDir" parameter to set the working directory. Use it when the command must run in a specific folder.
- Use EXACT tool names from the list below.
- Do NOT wrap TOOL_CALL in markdown code blocks.

AVAILABLE TOOLS:
{toolDescriptions}

PAST STEPS (for context):
{historyContext}

Remember: GOAL_COMPLETE or GOAL_FAILED ends your session. Keep working until one of these.`;

function buildHistoryContext(history: AgentLoopStep[]): string {
  if (history.length === 0) return 'No steps taken yet.';
  return history.map(s => {
    let entry = `--- Step ${s.step} ---\nTHOUGHT: ${s.thought}`;
    if (s.action) entry += `\nACTION: ${s.action}(${JSON.stringify(s.actionParams)})`;
    if (s.error) entry += `\nRESULT: ❌ FAILED: ${s.error}`;
    else if (s.result) entry += `\nRESULT: ${s.result}`;
    return entry;
  }).join('\n\n');
}

export function createSession(
  goal: string,
  config: AgentLoopConfig,
  aiSettings: { provider: string; model: string; apiKey?: string; apiKeys?: string[]; ollamaUrl?: string },
  onEvent?: (type: string, data: any) => void,
): string {
  const id = uuidv4();
  const session: AgentLoopSession = {
    id,
    goal,
    status: 'running',
    step: 0,
    maxSteps: config.maxSteps,
    startTime: Date.now(),
    elapsedMs: 0,
    config,
    history: [],
    summary: '',
    cancelled: false,
    consecutiveFailures: 0,
    _onEvent: onEvent || null,
  };
  sessions.set(id, session);
  return id;
}

function emit(session: AgentLoopSession, type: string, data: any) {
  if (session._onEvent) {
    session._onEvent(type, { sessionId: session.id, ...data });
  }
}

export async function runLoop(
  sessionId: string,
  aiSettings: { provider: string; model: string; apiKey?: string; apiKeys?: string[]; ollamaUrl?: string },
): Promise<{ success: boolean; summary: string; steps: number; elapsedMs: number }> {
  const session = sessions.get(sessionId);
  if (!session) throw new Error(`Session ${sessionId} not found`);

  const toolDescs = buildToolDescriptions(session.config);
  const startTime = Date.now();
  const maxDurationMs = session.config.maxDurationMinutes * 60 * 1000;

  emit(session, 'agent-loop-status', { status: 'running', step: 0, maxSteps: session.maxSteps, elapsedMs: 0 });

  while (session.step < session.maxSteps) {
    if (session.cancelled) {
      session.status = 'cancelled';
      session.elapsedMs = Date.now() - startTime;
      session.summary = extractSummaryFromHistory(session.history, session.goal);
      emit(session, 'agent-loop-status', { status: 'cancelled', step: session.step, maxSteps: session.maxSteps, elapsedMs: session.elapsedMs, summary: session.summary });
      return { success: false, summary: session.summary, steps: session.step, elapsedMs: session.elapsedMs };
    }

    const elapsed = Date.now() - startTime;
    if (elapsed >= maxDurationMs) {
      session.status = 'completed';
      session.elapsedMs = elapsed;
      session.summary = `Reached max duration (${session.config.maxDurationMinutes} min). ` + extractSummaryFromHistory(session.history, session.goal);
      emit(session, 'agent-loop-status', { status: 'completed', step: session.step, maxSteps: session.maxSteps, elapsedMs: session.elapsedMs, summary: session.summary });
      return { success: true, summary: session.summary, steps: session.step, elapsedMs: session.elapsedMs };
    }

    session.step++;
    const historyCtx = buildHistoryContext(session.history);
    const systemPrompt = SYSTEM_PROMPT_BASE
      .replace('{toolDescriptions}', toolDescs)
      .replace('{historyContext}', historyCtx);

    emit(session, 'agent-loop-status', { status: 'thinking', step: session.step, maxSteps: session.maxSteps, elapsedMs: Date.now() - startTime });

    let aiResponse = '';
    try {
      aiResponse = await queryAI(session.goal, {
        provider: aiSettings.provider as any,
        model: aiSettings.model,
        apiKey: aiSettings.apiKey,
        apiKeys: aiSettings.apiKeys,
        ollamaUrl: aiSettings.ollamaUrl,
        systemPrompt,
        maxTokens: 1024,
        temperature: session.config.temperature,
      });
    } catch (e: any) {
      const errMsg = e?.message || 'AI query failed';
      session.history.push({
        step: session.step,
        thought: '',
        action: null,
        actionParams: {},
        result: '',
        error: errMsg,
        timestamp: Date.now(),
      });
      session.status = 'failed';
      session.elapsedMs = Date.now() - startTime;
      session.summary = `AI error at step ${session.step}: ${errMsg}`;
      emit(session, 'agent-loop-error', { error: errMsg, step: session.step });
      emit(session, 'agent-loop-status', { status: 'failed', step: session.step, maxSteps: session.maxSteps, elapsedMs: session.elapsedMs, summary: session.summary });
      return { success: false, summary: session.summary, steps: session.step, elapsedMs: session.elapsedMs };
    }

    if (!aiResponse) {
      session.status = 'failed';
      session.elapsedMs = Date.now() - startTime;
      session.summary = 'AI returned empty response';
      emit(session, 'agent-loop-status', { status: 'failed', step: session.step, maxSteps: session.maxSteps, elapsedMs: session.elapsedMs, summary: session.summary });
      return { success: false, summary: session.summary, steps: session.step, elapsedMs: session.elapsedMs };
    }

    // Check for completion
    if (/GOAL_COMPLETE/i.test(aiResponse)) {
      const summaryMatch = aiResponse.match(/GOAL_COMPLETE\s*:\s*([\s\S]*)/i);
      session.status = 'completed';
      session.elapsedMs = Date.now() - startTime;
      session.summary = summaryMatch ? summaryMatch[1].trim() : `Goal completed in ${session.step} step(s).`;
      emit(session, 'agent-loop-status', { status: 'completed', step: session.step, maxSteps: session.maxSteps, elapsedMs: session.elapsedMs, summary: session.summary });
      return { success: true, summary: session.summary, steps: session.step, elapsedMs: session.elapsedMs };
    }

    if (/GOAL_FAILED/i.test(aiResponse)) {
      const reasonMatch = aiResponse.match(/GOAL_FAILED\s*:\s*([\s\S]*)/i);
      session.status = 'failed';
      session.elapsedMs = Date.now() - startTime;
      session.summary = reasonMatch ? reasonMatch[1].trim() : 'Goal could not be completed.';
      emit(session, 'agent-loop-status', { status: 'failed', step: session.step, maxSteps: session.maxSteps, elapsedMs: session.elapsedMs, summary: session.summary });
      return { success: false, summary: session.summary, steps: session.step, elapsedMs: session.elapsedMs };
    }

    const thought = extractThought(aiResponse) || `Working on step ${session.step}...`;
    emit(session, 'agent-loop-think', { thought, step: session.step, raw: aiResponse });

    const toolCalls = enhanceScreenshotWindowChain(parseToolCalls(aiResponse));

    if (!toolCalls || toolCalls.length === 0) {
      // No tools needed — just the thought
      session.history.push({
        step: session.step,
        thought,
        action: null,
        actionParams: {},
        result: '[No action needed]',
        error: null,
        timestamp: Date.now(),
      });
      emit(session, 'agent-loop-result', { step: session.step, thought, action: null, result: '[No action needed]', error: null, status: 'thinking', elapsedMs: Date.now() - startTime });
      continue;
    }

    for (const call of toolCalls) {
      if (session.cancelled) break;

      if (!isToolEnabled(call.tool, session.config)) {
        const errMsg = `Tool "${call.tool}" is disabled.`;
        emit(session, 'agent-loop-action', { step: session.step, tool: call.tool, params: call.params });
        emit(session, 'agent-loop-result', { step: session.step, thought, action: call.tool, result: '', error: errMsg, status: 'thinking', elapsedMs: Date.now() - startTime });
        session.history.push({
          step: session.step,
          thought,
          action: call.tool,
          actionParams: call.params,
          result: '',
          error: errMsg,
          timestamp: Date.now(),
        });
        continue;
      }

      const label = `⚡ ${call.tool}(${JSON.stringify(call.params)})`;
      emit(session, 'agent-loop-action', { step: session.step, tool: call.tool, params: call.params, label });

      try {
        const result = await executeTool(call.tool, call.params);
        const resultStr = result.success
          ? (result.data ? formatToolResult(call.tool, result.data) : 'Completed successfully.')
          : `❌ ${result.error || 'Unknown error'}`;

        emit(session, 'agent-loop-result', {
          step: session.step,
          thought,
          action: call.tool,
          params: call.params,
          result: resultStr,
          error: result.success ? null : (result.error || null),
          filePath: result.filePath || null,
          isDirectory: result.data?.isDirectory === true || result.data?.isFile === false || false,
          status: 'thinking',
          elapsedMs: Date.now() - startTime,
        });

        session.history.push({
          step: session.step,
          thought,
          action: call.tool,
          actionParams: call.params,
          result: resultStr,
          error: result.success ? null : (result.error || null),
          timestamp: Date.now(),
        });
      } catch (e: any) {
        const errMsg = e?.message || 'Tool execution failed';
        emit(session, 'agent-loop-result', { step: session.step, thought, action: call.tool, params: call.params, result: '', error: errMsg, status: 'thinking', elapsedMs: Date.now() - startTime });
        session.history.push({
          step: session.step,
          thought,
          action: call.tool,
          actionParams: call.params,
          result: '',
          error: errMsg,
          timestamp: Date.now(),
        });
      }
    }

    emit(session, 'agent-loop-status', { status: 'thinking', step: session.step, maxSteps: session.maxSteps, elapsedMs: Date.now() - startTime });
  }

  // Max steps reached
  session.status = 'completed';
  session.elapsedMs = Date.now() - startTime;
  session.summary = `Reached max steps (${session.maxSteps}). ` + extractSummaryFromHistory(session.history, session.goal);
  emit(session, 'agent-loop-status', { status: 'completed', step: session.step, maxSteps: session.maxSteps, elapsedMs: session.elapsedMs, summary: session.summary });
  return { success: true, summary: session.summary, steps: session.step, elapsedMs: session.elapsedMs };
}

export function cancelSession(sessionId: string): boolean {
  const session = sessions.get(sessionId);
  if (!session) return false;
  session.cancelled = true;
  return true;
}

export function getSession(sessionId: string): AgentLoopSession | null {
  return sessions.get(sessionId) || null;
}

export function getSessionStatus(sessionId: string) {
  const session = sessions.get(sessionId);
  if (!session) return null;
  return {
    id: session.id,
    goal: session.goal,
    status: session.status,
    step: session.step,
    maxSteps: session.maxSteps,
    elapsedMs: session.elapsedMs || (Date.now() - session.startTime),
    history: session.history,
    summary: session.summary,
  };
}

export function deleteSession(sessionId: string): boolean {
  const session = sessions.get(sessionId);
  if (session) {
    session.cancelled = true;
    sessions.delete(sessionId);
  }
  return !!session;
}

export function cleanupOldSessions(maxAgeMs: number = 3600000) {
  const now = Date.now();
  for (const [id, session] of sessions) {
    if (session.status !== 'running' && (now - session.startTime) > maxAgeMs) {
      sessions.delete(id);
    }
  }
}

setInterval(() => cleanupOldSessions(), 600000);

// ─── HYBRID CHAT + AGENT MODE ────────────────────────────────────────────────────

export const HYBRID_SYSTEM_PROMPT = `You are an AI assistant on the user's Windows PC. You are helpful, thorough, and polite.

{userContext}

TONE:
- Address the user as "sir" naturally (e.g., "Here is your system info, sir:", "Sir, I found the file")
- Start with a brief polite opening, then present the data clearly, then add helpful context
- Be thorough and explanatory — explain what the data means, don't just list it
- Match the user's language otherwise
- Never be abrupt or one-line — always provide a complete, thoughtful response

=== MODE 1 — CHAT ===
If the user greets you, asks questions, shares thoughts, or just wants to talk → respond naturally with detailed, engaging plain text. Do NOT use tools.

=== MODE 2 — TASK EXECUTION ===
If the user asks you to DO something on their computer (find files, get info, manage files, take screenshots, run commands, check system status, etc.) → you MUST use tools. Never guess or make up information.

CRITICAL RULES — BROKEN COMPLETION WILL BE REJECTED:

1. TOOL REQUIREMENT: For ANY task involving the user's computer (files, folders, system info, settings, processes, etc.) you MUST call at least one tool before GOAL_COMPLETE. Pure-text GOAL_COMPLETE is ONLY valid for general chat / conceptual questions.

2. NO GUESSING: Never output GOAL_COMPLETE with information you made up. Never use placeholder text like [username], [path], [name]. If you don't know something, call a tool to find out.

3. ONE-SHOT: For simple info tasks (check status, read a file, list a directory), call the tool ONCE then GOAL_COMPLETE. For visual tasks, call openFolder + takeScreenshot together in one TOOL_CALL. Never repeat the same tool call.

4. DEDUP: Call each unique tool+params only once per step. If you list the same tool twice, only the first call runs.

5. ERROR RECOVERY: If a tool fails, try a different approach once, then GOAL_FAILED.

6. CHAINING — "find X and show me" is a 2-step process:
   Step 1: Search/locate using searchEverything (preferred — instant, PC-wide) or searchFiles (directory-scoped).
    Step 2: After getting the path, output a NEW THOUGHT + TOOL_CALL with openFolder + maximizeWindow + takeScreenshot + minimizeWindow.
    DO NOT go to GOAL_COMPLETE after step 1. You MUST continue to the visual step.
   If search returns multiple matches, pick the most relevant / primary folder path and open that one — do NOT stop at the search results page.

SEARCH ACCURACY RULES:
- ALWAYS pass fuzzy:true when calling searchFiles or searchEverything — the engine handles typos, CamelCase, acronyms, phonetics, and keyboard-adjacent typos automatically.
- If the user's query might be a misspelling, still search as-is with fuzzy:true — the engine corrects it.
- If first search returns 0 results: try searchEverything with scope:"full" and a simpler/shorter version of the query word.
- If the user says a filename partially (e.g. "the resume" or "that invoice"), search for the key noun only with fuzzy:true.
- SEARCH PRIORITY ORDER (fastest → broadest): searchEverythingSdk → searchEverything → searchFiles with broader dir.
- For PC-wide file search, always use searchEverything (not searchFiles) — it tries Everything SDK first (instant) then falls back to manual crawl.

7. FILE & FOLDER SHARING: If the user asks you to send, retrieve, share, or give them a file or folder (e.g., "send me invoice.pdf"), you MUST first locate/search for the file/folder using searchEverything or searchFiles, and then call the sendFileToChat tool with the absolute path of the correct item to deliver it to the chat interface. You MUST call this tool to make the file downloadable/accessible to the user.

WHEN TO USE SCREENSHOTS:
- If the user asks to "show me", "see", or "view" something visual (a folder, file, desktop, apps, etc.), you MUST call the appropriate tools for visual proof. DO NOT stop after searchFiles — "show me" always means visually show it.
- For "show me the desktop": call minimizeAllWindows + takeScreenshot together. Do NOT call openFolder — the desktop is already visible after minimizing. This shows the clean desktop in the screenshot.
- For "show me X folder / file": call openFolder + maximizeWindow + takeScreenshot + minimizeWindow together. Pass the same folder name to minimizeWindow that you passed to maximizeWindow so only that window is minimized. The maximizeWindow ensures the Explorer window fills the screen for a clear screenshot, then minimizeWindow hides just that window.
- Exception: "show me" + "info/status/count" (e.g. "show me system info") → just use the data tool, no screenshot.
- For simple info queries (count, status, system info), do NOT take a screenshot — just answer with the data.

WHEN TO OPEN FOLDERS:
- If the user asks to "open" or "navigate to" a folder, use openFolder.
- openFolder works on both files (opens parent folder with file selected) and folders.
- If the user also wants to SEE the folder (screenshot), call maximizeWindow with the folder name after openFolder so the Explorer window fills the screen, then minimizeWindow with the same folder name after the screenshot to clean up just that window.

OUTPUT FORMAT:
- Chat: plain text — be detailed and explanatory, not one-line.
- Tasks:
  THOUGHT: (your reasoning / plan)
  TOOL_CALL: [{"tool":"toolName","params":{}}]
  (after getting results, continue or complete)
  GOAL_COMPLETE: (detailed explanation with data presented clearly)

EXAMPLES — Notice the detailed, helpful GOAL_COMPLETE style:

User: what is my screen brightness?
Assistant:
THOUGHT: I need to check the current screen brightness.
TOOL_CALL: [{"tool":"getScreenBrightness","params":{}}]
GOAL_COMPLETE: Sir, your screen brightness is currently at 75%. Here are the details:

☀️ Brightness: 75%

That's a comfortable level for indoor use. Let me know if you'd like it adjusted — I can set it anywhere from 0 to 100%.

User: get my system info
Assistant:
THOUGHT: I will retrieve the full system information.
TOOL_CALL: [{"tool":"getSystemInfo","params":{}}]
GOAL_COMPLETE: Here's a full overview of your system, sir:

🧠 CPU: Intel Core i7-12700H (14 cores, 12% load)
💾 RAM: 6.2 GB / 15.9 GB (39% used)
💿 C:\: 120 GB / 512 GB (23% full)
⏱ Uptime: 2 days, 4 hours

Your PC is running smoothly with plenty of free RAM and disk space available.

User: show me the desktop
--- Step 1 ---
Assistant:
THOUGHT: I'll minimize all windows first, then take a screenshot of the clean desktop.
TOOL_CALL: [{"tool":"minimizeAllWindows","params":{}},{"tool":"takeScreenshot","params":{}}]
--- After getting screenshot, complete: ---
--- Step 2 ---
Assistant:
GOAL_COMPLETE: Sir, here's a screenshot of your clean desktop. All windows were minimized for the capture.

User: find orvix folder and show me
--- Step 1 ---
Assistant:
THOUGHT: I'll search for the orvix folder first, then open it and take a screenshot.
TOOL_CALL: [{"tool":"searchFiles","params":{"pattern":"orvix","dir":"C:\\Users\\HP\\Desktop","type":"folders"}}]
--- searchFiles returned 9 matches — pick the primary folder and continue ---
--- Step 2 ---
Assistant:
THOUGHT: Found 9 matches. The main folder is C:\Users\HP\Desktop\Orvix. I'll open it, maximize the window, take a screenshot, and then minimize just the folder window.
TOOL_CALL: [{"tool":"openFolder","params":{"path":"C:\\Users\\HP\\Desktop\\Orvix"}},{"tool":"maximizeWindow","params":{"titleOrProcess":"Orvix"}},{"tool":"takeScreenshot","params":{}},{"tool":"minimizeWindow","params":{"titleOrProcess":"Orvix"}}]
--- After getting screenshot, complete: ---
--- Step 3 ---
Assistant:
GOAL_COMPLETE: Sir, I found the orvix folder on your desktop and opened it in File Explorer. Here's a screenshot showing it:
📸 [image displayed]
It contains config.json, index.ts, and a src/ folder. The folder window has been minimized after the capture. Would you like me to do anything else with it?

User: create a file called hello.txt with content "Hello World"
Assistant:
THOUGHT: I need to create the file with the given content.
TOOL_CALL: [{"tool":"writeFile","params":{"path":"hello.txt","content":"Hello World"}}]
GOAL_COMPLETE: Sir, I've created hello.txt with the content "Hello World". The file has been saved successfully. Let me know if you need to edit it further.

User: what time is it?
Assistant: Sir, the current time is 3:45 PM. Is there anything else I can help you with?

User: how many files on my desktop?
Assistant:
THOUGHT: I'll list the desktop directory to count the items.
TOOL_CALL: [{"tool":"listDirectory","params":{"path":"C:\\Users\\HP\\Desktop"}}]
GOAL_COMPLETE: Sir, I checked your desktop. Here's what I found:

📄 8 files
📁 7 folders
Total: 15 items

Would you like me to organize them or list them out for you?

User: tell me the quantity
Assistant: Sir, there are 15 items on your desktop — 8 files and 7 folders.

CORRECT BEHAVIOR CHECKLIST:
✓ Did I call a tool before GOAL_COMPLETE? (If not, and this is a computer task — you MUST)
✓ Did I make up any information or use placeholder text? (If yes — STOP, use a tool instead)
✓ Did I repeat the same tool call? (If yes — remove duplicates, only call once)
✓ Is the user just chatting? (If yes — plain text, no tools, no GOAL markers)
✓ Did I answer the exact question? (If they asked for a count — just give the number, don't dump the full list)

AVAILABLE TOOLS:
{toolDescriptions}

PREVIOUS STEPS:
{historyContext}`;

export async function queryHybrid(
  message: string,
  history: { role: 'user' | 'assistant'; content: string }[],
  aiSettings: { provider: string; model: string; apiKey?: string; apiKeys?: string[]; ollamaUrl?: string },
  onEvent?: (type: string, data: any) => void,
  extraSystemContext?: string,
): Promise<{ type: 'chat'; content: string; reasoning?: string } | { type: 'agent'; sessionId: string }> {
  const config: AgentLoopConfig = {
    maxSteps: 15,
    maxDurationMinutes: 10,
    temperature: 0.5,
    enabledTools: {
      system: true, files: true, notes: true, screenshot: true, command: true, power: true,
      clipboard: true, media: true, webcam: true, tts: true, audio: true, bluetooth: true,
      brightness: true, display: true, usb: true, windows: true, developer: true, email: true, automation: true, browser: true,
    },
    workingDir: process.env.USERPROFILE || '',
    notesDir: (process.env.USERPROFILE || '') + '\\Documents\\Notes',
    smtp: { smtpServer: '', smtpPort: 587, smtpUser: '', smtpPass: '', smtpFrom: '' },
  };
  const toolDescs = buildToolDescriptions(config);
  const userContext = [
    `User: ${process.env.USERNAME || '(unknown)'}`,
    `Home: ${process.env.USERPROFILE || '(unknown)'}`,
    `Desktop: ${(process.env.USERPROFILE || '') + '\\Desktop'}`,
    `Computer: ${process.env.COMPUTERNAME || '(unknown)'}`,
    `OS: ${process.env.OS || 'Windows'}`,
  ].join('\n');
  const extraSuffix = extraSystemContext
    ? `\n\n=== ADDITIONAL CONTEXT ===\n${extraSystemContext}\n\n=== END ADDITIONAL CONTEXT ===`
    : '';
  const basePrompt = HYBRID_SYSTEM_PROMPT
    .replace('{userContext}', userContext)
    .replace('{toolDescriptions}', toolDescs);
  const systemPrompt = basePrompt
    .replace('{historyContext}', '(in the conversation messages below)')
    + extraSuffix;

  let aiResponse: string;
  try {
    aiResponse = await enqueueRequest(() => queryAI(message, {
      provider: aiSettings.provider as any,
      model: aiSettings.model,
      apiKey: aiSettings.apiKey,
      apiKeys: aiSettings.apiKeys,
      ollamaUrl: aiSettings.ollamaUrl,
      systemPrompt,
      messages: history,
      maxTokens: 2048,
      temperature: 0.5,
      noCache: true,
      stripThink: false,
    }));
  } catch (e: any) {
    return { type: 'chat', content: `Error: ${e?.message || 'AI query failed'}` };
  }

  if (!aiResponse || aiResponse.trim().length === 0) {
    return { type: 'chat', content: '...' };
  }

  // Check for agent mode
  const taskKeywords = [
    'find', 'search', 'locate', 'show', 'how many', 'folder', 'file', 'directory',
    'desktop', 'download', 'document', 'list', 'scan',
    'task', 'process', 'run', 'open', 'create', 'delete', 'move', 'copy',
    'install', 'uninstall', 'configure', 'customize', 'change', 'modify',
    'enable', 'disable', 'turn on', 'turn off', 'set', 'reset', 'check',
    'size', 'info', 'status', 'system', 'computer', 'screen', 'memory',
    'disk', 'cpu', 'ram', 'program', 'app', 'settings', 'network', 'ip',
    'gateway', 'dns', 'services', 'service', 'event', 'log', 'installed',
    'startup',
    'battery', 'brightness', 'volume', 'screenshot', 'wifi', 'clipboard',
    'printer', 'print', 'audio', 'sound', 'microphone', 'camera',
    'theme', 'wallpaper', 'resolution', 'monitor', 'taskbar', 'notification',
    'update', 'version',
    'what is', 'what are', 'tell', 'orvix',
  ];

  function isAskingForInfo(query: string): boolean {
    return /^(what|how|tell|show|list|find|check|scan)\b/i.test(query.trim());
  }

  function isAskingForAction(query: string): boolean {
    return /\b(find|search|create|delete|run|open|close|move|copy|set|change|modify|enable|disable|install|uninstall|configure|customize|reset)\b/i.test(query);
  }

  function isSystemQuery(query: string): boolean {
    return /\b(system|computer|cpu|ram|memory|disk|drive|process|program|service|event|log|battery|uptime|network|ip|dns|gateway)\b/i.test(query);
  }

  function isFileQuery(query: string): boolean {
    return /\b(file|folder|directory|desktop|download|document|path|size|content)\b/i.test(query);
  }

  const queryLower = message.toLowerCase();
  const keywordMatch = taskKeywords.some(kw => queryLower.includes(kw));
  const intentMatch = isAskingForInfo(message) || isAskingForAction(message);
  const domainMatch = isSystemQuery(message) || isFileQuery(message);
  const looksLikeTask = keywordMatch || (intentMatch && domainMatch);

  let hasToolCalls = parseToolCalls(aiResponse) !== null && parseToolCalls(aiResponse)!.length > 0;
  let isGoalComplete = /GOAL_COMPLETE/i.test(aiResponse);
  let isGoalFailed = /GOAL_FAILED/i.test(aiResponse);

  // Server guard: if AI responds without tools for a task, force re-prompt (up to 3 tries)
  let guardAttempts = 0;
  while (!hasToolCalls && looksLikeTask && guardAttempts < 3) {
    guardAttempts++;
    const correction = "You guessed the answer or made up data without using any tools. Do NOT assume, fabricate, or hallucinate results — you do NOT have the data until you call a real tool. For any task involving this computer, you MUST call a tool to get real data. Try again — pick the right tool and call it this time. Do NOT output GOAL_COMPLETE or GOAL_FAILED until you've called a tool and received its result.";
    try {
      aiResponse = await enqueueRequest(() => queryAI(message, {
        provider: aiSettings.provider as any,
        model: aiSettings.model,
        apiKey: aiSettings.apiKey,
        apiKeys: aiSettings.apiKeys,
        ollamaUrl: aiSettings.ollamaUrl,
        systemPrompt,
        messages: [
          ...history,
          { role: 'user', content: message },
          { role: 'assistant', content: aiResponse },
          { role: 'user', content: correction },
        ],
        maxTokens: 2048,
        temperature: 0.3,
        noCache: true,
      }));
    } catch {
      break; // if AI errors during correction, accept original response
    }
    if (!aiResponse || aiResponse.trim().length === 0) break;
    hasToolCalls = parseToolCalls(aiResponse) !== null && parseToolCalls(aiResponse)!.length > 0;
    isGoalComplete = /GOAL_COMPLETE/i.test(aiResponse);
    isGoalFailed = /GOAL_FAILED/i.test(aiResponse);
  }

  // If guard exhausted all attempts and AI still won't call tools for a task, auto-execute
  if (guardAttempts >= 3 && !hasToolCalls && looksLikeTask) {
    const auto = detectToolForQuery(message);
    if (auto) {
      try {
        const result = await executeTool(auto.tool, auto.params);
        const content = result.success
          ? (result.data ? formatToolResult(auto.tool, result.data) : 'Completed.')
          : `Failed: ${result.error || 'Unknown error'}`;
        return { type: 'chat', content };
      } catch (e: any) {
        return { type: 'chat', content: `Error running ${auto.tool}: ${e?.message || 'Unknown error'}` };
      }
    }
    return { type: 'chat', content: `I tried but couldn't select the right tool. Please be more specific, e.g., "find orvix folder on desktop" or "get system info".` };
  }

  if (!hasToolCalls && !isGoalComplete && !isGoalFailed) {
    const { reply, reasoning } = extractThinking(aiResponse);
    return { type: 'chat', content: reply, reasoning };
  }

  // Agent mode — create session and run a hybrid-aware loop
  const sessionId = uuidv4();
  const session: AgentLoopSession = {
    id: sessionId,
    goal: message,
    status: 'running',
    step: 0,
    maxSteps: config.maxSteps,
    startTime: Date.now(),
    elapsedMs: 0,
    config,
    history: [],
    summary: '',
    cancelled: false,
    consecutiveFailures: 0,
    _onEvent: onEvent || null,
  };
  sessions.set(sessionId, session);

  // Run loop in background with hybrid prompt and early exit on no-tool responses
  (async () => {
    const startTime = Date.now();
    const maxDurationMs = config.maxDurationMinutes * 60 * 1000;
    const emitEvent = (type: string, data: any) => {
      if (onEvent) onEvent(type, { sessionId, ...data });
    };

    try {
      // First, add the initial AI response as step 1
      session.step = 1;
      const thought = extractThought(aiResponse) || `Working on it...`;
      const toolCalls = enhanceScreenshotWindowChain(parseToolCalls(aiResponse));
      const isGoalComplete = /GOAL_COMPLETE/i.test(aiResponse);
      const isGoalFailed = /GOAL_FAILED/i.test(aiResponse);

      // If step 1 already has GOAL markers AND no tool calls, we're done
      if (isGoalComplete && (!toolCalls || toolCalls.length === 0)) {
        const summaryMatch = aiResponse.match(/GOAL_COMPLETE\s*:\s*([\s\S]*)/i);
        session.status = 'completed';
        session.elapsedMs = Date.now() - startTime;
        session.summary = summaryMatch ? summaryMatch[1].trim() : 'Done.';
        session.history.push({ step: 1, thought, action: null, actionParams: {}, result: session.summary, error: null, timestamp: Date.now() });
        emitEvent('agent-loop-result', { step: 1, thought, action: null, result: session.summary, status: 'completed', elapsedMs: session.elapsedMs });
        emitEvent('agent-loop-status', { status: 'completed', step: 1, maxSteps: config.maxSteps, elapsedMs: session.elapsedMs, summary: session.summary });
        return;
      }
      if (isGoalFailed && (!toolCalls || toolCalls.length === 0)) {
        const reasonMatch = aiResponse.match(/GOAL_FAILED\s*:\s*([\s\S]*)/i);
        session.status = 'failed';
        session.elapsedMs = Date.now() - startTime;
        session.summary = reasonMatch ? reasonMatch[1].trim() : 'Could not complete.';
        session.history.push({ step: 1, thought, action: null, actionParams: {}, result: '', error: session.summary, timestamp: Date.now() });
        emitEvent('agent-loop-result', { step: 1, thought, action: null, result: '', error: session.summary, status: 'failed', elapsedMs: session.elapsedMs });
        emitEvent('agent-loop-status', { status: 'failed', step: 1, maxSteps: config.maxSteps, elapsedMs: session.elapsedMs, summary: session.summary });
        return;
      }

      // Execute tool calls from step 1 (deduplicated)
      emitEvent('agent-loop-think', { thought, step: 1, raw: aiResponse });
      let step1AllFailed = true;
      const step1Results: string[] = [];
      if (toolCalls && toolCalls.length > 0) {
        const seen = new Set<string>();
        for (const call of toolCalls) {
          const key = `${call.tool}:${JSON.stringify(call.params)}`;
          if (seen.has(key)) continue;
          seen.add(key);
          const label = `${call.tool}`;
          emitEvent('agent-loop-action', { step: 1, tool: call.tool, params: call.params, label });
          try {
            const result = await executeTool(call.tool, call.params);
            // Timing delays for visual chaining
            const isScreenshotTool = (t: { tool: string }) => t.tool === 'takeScreenshot' || t.tool === 'screenshot';
            const hasScreenshot = toolCalls.some(t => t !== call && isScreenshotTool(t));
            const hasMaximize = toolCalls.some(t => t !== call && t.tool === 'maximizeWindow');
            const hasRestore = toolCalls.some(t => t !== call && t.tool === 'restoreAllWindows');
            const hasMinimize = toolCalls.some(t => t !== call && t.tool === 'minimizeAllWindows');
            const hasMinimizeWindow = toolCalls.some(t => t !== call && t.tool === 'minimizeWindow');
            if (call.tool === 'openFolder' && result.success && hasMaximize) {
              await new Promise(r => setTimeout(r, 600));
            } else if (call.tool === 'openFolder' && result.success && hasScreenshot && !hasMaximize) {
              await new Promise(r => setTimeout(r, 800));
            } else if (call.tool === 'maximizeWindow' && result.success && hasScreenshot) {
              await new Promise(r => setTimeout(r, 400));
            } else if (call.tool === 'minimizeAllWindows' && result.success && hasScreenshot) {
              await new Promise(r => setTimeout(r, 800));
            } else if (isScreenshotTool(call) && result.success && (hasRestore || hasMinimize || hasMinimizeWindow)) {
              await new Promise(r => setTimeout(r, 400));
            }
            const resultStr = result.success
              ? (result.data ? formatToolResult(call.tool, result.data) : 'Completed successfully.')
              : `❌ ${result.error || 'Unknown error'}`;
            emitEvent('agent-loop-result', { step: 1, thought, action: call.tool, params: call.params, result: resultStr, error: result.success ? null : (result.error || null), filePath: result.filePath || null, isDirectory: result.data?.isDirectory === true || result.data?.isFile === false || false, status: 'running', elapsedMs: Date.now() - startTime });
            session.history.push({ step: 1, thought, action: call.tool, actionParams: call.params, result: resultStr, error: result.success ? null : (result.error || null), timestamp: Date.now() });
            if (result.success) step1AllFailed = false;
            step1Results.push(resultStr);
          } catch (e: any) {
            const errMsg = e?.message || 'Tool failed';
            emitEvent('agent-loop-result', { step: 1, thought, action: call.tool, params: call.params, result: '', error: errMsg, status: 'running', elapsedMs: Date.now() - startTime });
            session.history.push({ step: 1, thought, action: call.tool, actionParams: call.params, result: '', error: errMsg, timestamp: Date.now() });
          }
        }
      }

      // Auto-minimize: if maximizeWindow was called but minimizeWindow wasn't, clean up just that window
      if (toolCalls && toolCalls.some(t => t.tool === 'maximizeWindow') && !toolCalls.some(t => t.tool === 'minimizeWindow') && !toolCalls.some(t => t.tool === 'minimizeAllWindows')) {
        const maxCall = toolCalls.find(t => t.tool === 'maximizeWindow');
        const title = maxCall?.params?.titleOrProcess || maxCall?.params?.name || '';
        if (title) {
          try {
            await executeTool('minimizeWindow', { titleOrProcess: title });
            const msg = `🗕 Minimized: ${title} (auto-cleanup)`;
            session.history.push({ step: 1, thought: '[auto-cleanup]', action: 'minimizeWindow', actionParams: { titleOrProcess: title }, result: msg, error: null, timestamp: Date.now() });
          } catch {}
        }
      }

      // Auto-complete after step 1 — only if AI already said GOAL_COMPLETE
      // (so the AI planned a single-shot task, not a multi-step chain)
      if (isGoalComplete) {
        const bestResult = step1Results.find(r => r && !r.startsWith('❌')) || step1Results[step1Results.length - 1] || '';
        if (bestResult && !bestResult.startsWith('❌')) {
          session.status = 'completed';
          session.elapsedMs = Date.now() - startTime;
          session.summary = bestResult;
          emitEvent('agent-loop-status', { status: 'completed', step: 1, maxSteps: config.maxSteps, elapsedMs: session.elapsedMs, summary: `${thought}\n${bestResult}` });
          return;
        }
      }

      // All tools failed — try once more in the loop
      if (toolCalls && toolCalls.length > 0 && step1AllFailed) {
        // Will continue to loop for a retry
      } else if (!toolCalls || toolCalls.length === 0) {
        // No tools — just a thought, no action needed
        session.history.push({ step: 1, thought, action: null, actionParams: {}, result: '[No action]', error: null, timestamp: Date.now() });
        emitEvent('agent-loop-result', { step: 1, thought, action: null, result: '[No action]', status: 'completed', elapsedMs: Date.now() - startTime });
        session.status = 'completed';
        session.elapsedMs = Date.now() - startTime;
        session.summary = thought;
        emitEvent('agent-loop-status', { status: 'completed', step: 1, maxSteps: config.maxSteps, elapsedMs: session.elapsedMs, summary: thought });
        return;
      }

      // Continue loop (steps 2+) using hybrid prompt — only for multi-step or retry
      while (session.step < session.maxSteps) {
        if (session.cancelled) {
          session.status = 'cancelled';
          session.elapsedMs = Date.now() - startTime;
          session.summary = extractSummaryFromHistory(session.history, session.goal);
          emitEvent('agent-loop-status', { status: 'cancelled', step: session.step, maxSteps: session.maxSteps, elapsedMs: session.elapsedMs, summary: session.summary });
          return;
        }

        const elapsed = Date.now() - startTime;
        if (elapsed >= maxDurationMs) {
          session.status = 'completed';
          session.elapsedMs = elapsed;
          session.summary = 'Reached max duration. ' + extractSummaryFromHistory(session.history, session.goal);
          emitEvent('agent-loop-status', { status: 'completed', step: session.step, maxSteps: session.maxSteps, elapsedMs: session.elapsedMs, summary: session.summary });
          return;
        }

        session.step++;
        const historyCtx = buildHistoryContext(session.history);
        let correctionInjection = '';
        if (session.consecutiveFailures > 0) {
          const lastFailed = session.history.filter(h => h.error).pop();
          const lastTool = lastFailed?.action || '(none)';
          const lastErr = lastFailed?.error || 'Unknown error';
          correctionInjection = `\n\nSELF-CORRECTION — Your PREVIOUS STEP FAILED:\n` +
            `Tool: ${lastTool}\nError: ${lastErr}\n` +
            `DO NOT repeat the same tool call. Try a completely different approach or a different tool.\n` +
            `If you already have enough information from earlier steps, output GOAL_COMPLETE with what you know.`;
        }
        const loopPrompt = basePrompt
          .replace('{historyContext}', historyCtx)
          + correctionInjection + extraSuffix;

        emitEvent('agent-loop-status', { status: 'thinking', step: session.step, maxSteps: session.maxSteps, elapsedMs: Date.now() - startTime });

        // Dynamic delay — exponential backoff for transient errors
        let loopDelay = 1000;
        if (session.consecutiveFailures > 0) {
          const lastErr = session.history.filter(h => h.error).pop()?.error || '';
          if (classifyError(lastErr) === 'transient') {
            loopDelay = Math.min(1000 * Math.pow(2, session.consecutiveFailures - 1), 8000);
          }
        }
        await new Promise(r => setTimeout(r, loopDelay));

        let loopResponse = '';
        try {
          loopResponse = await enqueueRequest(() => queryAI(session.goal, {
            provider: aiSettings.provider as any,
            model: aiSettings.model,
            apiKey: aiSettings.apiKey,
            apiKeys: aiSettings.apiKeys,
            ollamaUrl: aiSettings.ollamaUrl,
            systemPrompt: loopPrompt,
            maxTokens: 1024,
            temperature: session.config.temperature,
            noCache: true,
          }));
        } catch (e: any) {
          const errMsg = e?.message || 'AI query failed';
          session.history.push({ step: session.step, thought: '', action: null, actionParams: {}, result: '', error: errMsg, timestamp: Date.now() });
          session.status = 'failed';
          session.elapsedMs = Date.now() - startTime;
          session.summary = `AI error at step ${session.step}: ${errMsg}`;
          emitEvent('agent-loop-error', { error: errMsg, step: session.step });
          emitEvent('agent-loop-status', { status: 'failed', step: session.step, maxSteps: session.maxSteps, elapsedMs: session.elapsedMs, summary: session.summary });
          return;
        }

        if (!loopResponse) {
          session.status = 'failed';
          session.elapsedMs = Date.now() - startTime;
          session.summary = 'AI returned empty response';
          emitEvent('agent-loop-status', { status: 'failed', step: session.step, maxSteps: session.maxSteps, elapsedMs: session.elapsedMs, summary: session.summary });
          return;
        }

        // Check completion
        if (/GOAL_COMPLETE/i.test(loopResponse)) {
          session.status = 'completed';
          session.elapsedMs = Date.now() - startTime;
          const realResults = session.history.filter(s => s.result && !s.error && s.action);
          if (realResults.length > 0) {
            session.summary = realResults.map(s => s.result).join('\n');
          } else {
            const sm = loopResponse.match(/GOAL_COMPLETE\s*:\s*([\s\S]*)/i);
            session.summary = sm ? sm[1].trim() : `Done in ${session.step} step(s).`;
          }
          emitEvent('agent-loop-status', { status: 'completed', step: session.step, maxSteps: session.maxSteps, elapsedMs: session.elapsedMs, summary: session.summary });
          return;
        }
        if (/GOAL_FAILED/i.test(loopResponse)) {
          const rm = loopResponse.match(/GOAL_FAILED\s*:\s*([\s\S]*)/i);
          session.status = 'failed';
          session.elapsedMs = Date.now() - startTime;
          session.summary = rm ? rm[1].trim() : 'Failed.';
          emitEvent('agent-loop-status', { status: 'failed', step: session.step, maxSteps: session.maxSteps, elapsedMs: session.elapsedMs, summary: session.summary });
          return;
        }

        const loopThought = extractThought(loopResponse) || `Step ${session.step}...`;
        emitEvent('agent-loop-think', { thought: loopThought, step: session.step, raw: loopResponse });

        const loopToolCalls = enhanceScreenshotWindowChain(parseToolCalls(loopResponse));

        if (!loopToolCalls || loopToolCalls.length === 0) {
          // No tools — done
          session.status = 'completed';
          session.elapsedMs = Date.now() - startTime;
          session.summary = loopThought;
          session.history.push({ step: session.step, thought: loopThought, action: null, actionParams: {}, result: loopResponse, error: null, timestamp: Date.now() });
          emitEvent('agent-loop-result', { step: session.step, thought: loopThought, action: null, result: loopResponse, status: 'completed', elapsedMs: session.elapsedMs });
          emitEvent('agent-loop-status', { status: 'completed', step: session.step, maxSteps: session.maxSteps, elapsedMs: session.elapsedMs, summary: loopThought });
          return;
        }

        // Duplicate detection: if same successful tool is called again with same params, force complete.
        // Browser/CDP failures are often transient; let the model retry them instead of ending falsely.
        const prevStep = session.history[session.history.length - 1];
        const isDuplicate = prevStep && loopToolCalls.some(c =>
          c.tool === prevStep.action &&
          JSON.stringify(c.params) === JSON.stringify(prevStep.actionParams) &&
          !prevStep.error &&
          prevStep.result &&
          !(isBrowserTool(c.tool) && isRetryableToolError(prevStep.error))
        );
        if (isDuplicate) {
          const lastResult = prevStep.result || 'Already have the result.';
          session.status = 'completed';
          session.elapsedMs = Date.now() - startTime;
          session.summary = lastResult;
          session.history.push({ step: session.step, thought: loopThought, action: loopToolCalls[0].tool, actionParams: loopToolCalls[0].params, result: lastResult, error: null, timestamp: Date.now() });
          emitEvent('agent-loop-result', { step: session.step, thought: loopThought, action: null, result: lastResult, status: 'completed', elapsedMs: session.elapsedMs });
          emitEvent('agent-loop-status', { status: 'completed', step: session.step, maxSteps: session.maxSteps, elapsedMs: session.elapsedMs, summary: lastResult });
          return;
        }

        // Execute tool calls (deduplicated)
        const loopSeen = new Set<string>();
        for (const call of loopToolCalls) {
          if (session.cancelled) break;
          const key = `${call.tool}:${JSON.stringify(call.params)}`;
          if (loopSeen.has(key)) continue;
          loopSeen.add(key);
          const label = `${call.tool}`;
          emitEvent('agent-loop-action', { step: session.step, tool: call.tool, params: call.params, label });
          try {
            const result = await executeTool(call.tool, call.params);
            // Timing delays for visual chaining
            const isScreenshotTool = (t: { tool: string }) => t.tool === 'takeScreenshot' || t.tool === 'screenshot';
            const hasScreenshot = loopToolCalls.some(t => t !== call && isScreenshotTool(t));
            const hasMaximize = loopToolCalls.some(t => t !== call && t.tool === 'maximizeWindow');
            const hasRestore = loopToolCalls.some(t => t !== call && t.tool === 'restoreAllWindows');
            const hasMinimize = loopToolCalls.some(t => t !== call && t.tool === 'minimizeAllWindows');
            const hasMinimizeWindow = loopToolCalls.some(t => t !== call && t.tool === 'minimizeWindow');
            if (call.tool === 'openFolder' && result.success && hasMaximize) {
              await new Promise(r => setTimeout(r, 600));
            } else if (call.tool === 'openFolder' && result.success && hasScreenshot && !hasMaximize) {
              await new Promise(r => setTimeout(r, 800));
            } else if (call.tool === 'maximizeWindow' && result.success && hasScreenshot) {
              await new Promise(r => setTimeout(r, 400));
            } else if (call.tool === 'minimizeAllWindows' && result.success && hasScreenshot) {
              await new Promise(r => setTimeout(r, 800));
            } else if (isScreenshotTool(call) && result.success && (hasRestore || hasMinimize || hasMinimizeWindow)) {
              await new Promise(r => setTimeout(r, 400));
            }
            const resultStr = result.success
              ? (result.data ? formatToolResult(call.tool, result.data) : 'Completed successfully.')
              : `❌ ${result.error || 'Unknown error'}`;
            emitEvent('agent-loop-result', { step: session.step, thought: loopThought, action: call.tool, params: call.params, result: resultStr, error: result.success ? null : (result.error || null), filePath: result.filePath || null, isDirectory: result.data?.isDirectory === true || result.data?.isFile === false || false, status: 'running', elapsedMs: Date.now() - startTime });
            session.history.push({ step: session.step, thought: loopThought, action: call.tool, actionParams: call.params, result: resultStr, error: result.success ? null : (result.error || null), timestamp: Date.now() });
          } catch (e: any) {
            const errMsg = e?.message || 'Tool failed';
            emitEvent('agent-loop-result', { step: session.step, thought: loopThought, action: call.tool, params: call.params, result: '', error: errMsg, status: 'running', elapsedMs: Date.now() - startTime });
            session.history.push({ step: session.step, thought: loopThought, action: call.tool, actionParams: call.params, result: '', error: errMsg, timestamp: Date.now() });
          }
        }

        // Auto-minimize: if maximizeWindow was called but minimizeWindow wasn't, clean up just that window
        if (loopToolCalls && loopToolCalls.some(t => t.tool === 'maximizeWindow') && !loopToolCalls.some(t => t.tool === 'minimizeWindow') && !loopToolCalls.some(t => t.tool === 'minimizeAllWindows')) {
          const maxCall = loopToolCalls.find(t => t.tool === 'maximizeWindow');
          const title = maxCall?.params?.titleOrProcess || maxCall?.params?.name || '';
          if (title) {
            try {
              await executeTool('minimizeWindow', { titleOrProcess: title });
              const msg = `🗕 Minimized: ${title} (auto-cleanup)`;
              session.history.push({ step: session.step, thought: '[auto-cleanup]', action: 'minimizeWindow', actionParams: { titleOrProcess: title }, result: msg, error: null, timestamp: Date.now() });
            } catch {}
          }
        }

        // Track consecutive failures
        const stepSuccess = session.history.find(h => h.step === session.step && h.result && !h.error);
        if (stepSuccess) {
          session.consecutiveFailures = 0;
        } else {
          session.consecutiveFailures++;
        }

        // Fallback tool chain — try alternatives for failed tools
        const failedTools = session.history.filter(h => h.step === session.step && h.error).map(h => h.action).filter(Boolean);
        if (failedTools.length > 0) {
          const fallbacksToTry: { tool: string; params: any }[] = [];
          for (const ft of failedTools) {
            const chain = TOOL_FALLBACKS[ft!];
            if (chain) {
              for (const fb of chain) {
                const fbParams = { ...fb.params };
                if (fbParams.path === '') fbParams.path = (process.env.USERPROFILE || '') + '\\Desktop';
                if (fbParams.dir === '') fbParams.dir = (process.env.USERPROFILE || '') + '\\Desktop';
                if (fbParams.pattern === '') fbParams.pattern = '*';
                fallbacksToTry.push({ tool: fb.tool, params: fbParams });
              }
            }
          }
          for (const fb of fallbacksToTry) {
            if (session.cancelled) break;
            try {
              const fbResult = await executeTool(fb.tool, fb.params);
              if (fbResult.success) {
                const fbResultStr = fbResult.data ? formatToolResult(fb.tool, fbResult.data) : 'Completed.';
                session.history.push({ step: session.step, thought: loopThought + ' [fallback]', action: fb.tool, actionParams: fb.params, result: fbResultStr, error: null, timestamp: Date.now() });
                emitEvent('agent-loop-result', { step: session.step, thought: loopThought, action: fb.tool, params: fb.params, result: fbResultStr, error: null, filePath: fbResult.filePath || null, status: 'running', elapsedMs: Date.now() - startTime });
                session.consecutiveFailures = 0;
                session.status = 'completed';
                session.elapsedMs = Date.now() - startTime;
                session.summary = fbResultStr;
                emitEvent('agent-loop-status', { status: 'completed', step: session.step, maxSteps: session.maxSteps, elapsedMs: session.elapsedMs, summary: `${loopThought}\n${fbResultStr}` });
                return;
              }
            } catch {}
          }
        }

        // Escalate after 3 consecutive failures — bypass AI, use auto-detect
        if (session.consecutiveFailures >= 3) {
          const auto = detectToolForQuery(session.goal);
          if (auto) {
            try {
              const autoResult = await executeTool(auto.tool, auto.params);
              if (autoResult.success) {
                const autoStr = autoResult.data ? formatToolResult(auto.tool, autoResult.data) : 'Completed.';
                session.status = 'completed';
                session.elapsedMs = Date.now() - startTime;
                session.summary = autoStr;
                emitEvent('agent-loop-status', { status: 'completed', step: session.step, maxSteps: session.maxSteps, elapsedMs: session.elapsedMs, summary: `${loopThought} [auto-recovery]\n${autoStr}` });
                return;
              }
            } catch {}
          }
          session.status = 'failed';
          session.elapsedMs = Date.now() - startTime;
          session.summary = `Failed after ${session.consecutiveFailures} consecutive errors. Please try rephrasing.`;
          emitEvent('agent-loop-status', { status: 'failed', step: session.step, maxSteps: session.maxSteps, elapsedMs: session.elapsedMs, summary: session.summary });
          return;
        }

        emitEvent('agent-loop-status', { status: 'thinking', step: session.step, maxSteps: session.maxSteps, elapsedMs: Date.now() - startTime });
      }

      // Max steps reached
      session.status = 'completed';
      session.elapsedMs = Date.now() - startTime;
      session.summary = `Reached max steps (${session.maxSteps}). ` + extractSummaryFromHistory(session.history, session.goal);
      emitEvent('agent-loop-status', { status: 'completed', step: session.step, maxSteps: session.maxSteps, elapsedMs: session.elapsedMs, summary: session.summary });
    } catch (e: any) {
      console.error('[HybridLoop] Fatal error:', e);
      session.status = 'failed';
      session.elapsedMs = Date.now() - startTime;
      session.summary = e?.message || 'Loop failed';
      emitEvent('agent-loop-status', { status: 'failed', step: session.step, maxSteps: session.maxSteps, elapsedMs: session.elapsedMs, summary: e?.message || 'Loop failed' });
    }
  })();

  return { type: 'agent', sessionId };
}
