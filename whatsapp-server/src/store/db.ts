import * as fs from 'fs';
import * as path from 'path';
import { DATA_DIR, writeJSONAtomic } from './paths';

const AUTOREPLY_FILE = path.join(DATA_DIR, 'autoreply.json');
const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');
const MODES_FILE = path.join(DATA_DIR, 'modes.json');
const SCHEDULES_FILE = path.join(DATA_DIR, 'schedules.json');
const GROUP_REPLIES_FILE = path.join(DATA_DIR, 'group-replies.json');
const AI_TASKS_FILE = path.join(DATA_DIR, 'ai-tasks.json');
const STATS_FILE = path.join(DATA_DIR, 'stats.json');
const BLACKLIST_FILE = path.join(DATA_DIR, 'blacklist.json');

function readJSON(filePath: string, defaultVal: any = {}) {
  try {
    if (fs.existsSync(filePath)) {
      return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    }
  } catch (e) { console.error('[DB] readJSON error:', e); }
  return defaultVal;
}

function writeJSON(filePath: string, data: any) {
  writeJSONAtomic(filePath, data);
}

// --- Stats ---
export function getStats() {
  return readJSON(STATS_FILE, { aiReplies: 0 });
}

export function incrementAiReplies(): number {
  const stats = getStats();
  stats.aiReplies = (stats.aiReplies || 0) + 1;
  writeJSON(STATS_FILE, stats);
  return stats.aiReplies;
}

// --- AutoReply ---
export interface AutoReplyRule {
  id: string;
  keyword: string;
  reply: string;
  matchType: 'exact' | 'contains';
  enabled: boolean;
  createdAt: string;
}

export interface Settings {
  /** Desktop UI preferences shared with Orvix AI through the bridge. */
  theme: 'system' | 'light' | 'dark';
  desktopNotifications: boolean;
  aiPillEnabled: boolean;
  /** Internal one-time migration marker for legacy renderer-local preferences. */
  uiPreferencesMigrated: boolean;
  botName: string;
  globalMode: 'active' | 'silent';
  workingHours: { start: string; end: string };
  workingDays: number[];
  defaultReply: string;
  replyDelay: number;
  filterUnknown: boolean;
  notifyJid: string;
  aiProvider: 'ollama' | 'groq' | 'cerebras' | 'llm7';
  aiApiKey: string;
  /** Multiple Groq API keys for auto-rotation on rate limits */
  aiApiKeys: string[];
  aiCerebrasApiKey: string;
  /** Multiple Cerebras API keys for auto-rotation on rate limits */
  aiCerebrasApiKeys: string[];
  /** Reasoning effort for Cerebras GPT-OSS models: low | medium | high */
  cerebrasReasoningEffort: 'low' | 'medium' | 'high';
  aiLlm7ApiKey: string;
  /** Multiple LLM7 API keys for auto-rotation on rate limits */
  aiLlm7ApiKeys: string[];
  /** LLM7 model selector: 'default' | 'fast' | 'pro' or specific model ID */
  llm7Model: string;
  aiModel: string;
  aiOllamaUrl: string;
  aiSystemPrompt: string;
  aiPersonalityMode: 'assistant' | 'friend' | 'clone';
  contextMode: 'small' | 'medium' | 'long';
  contextMessages: number;
  contextWordLimit: number;
  contextTokenLimit: number;
  memoryContextLimit: number;
  selfChatTest: boolean;
  typingSpeed: 'slow' | 'normal' | 'fast';
  delayMode: 'random' | 'fixed';
  delayMin: number;
  delayMax: number;
  enableTypingEffect: boolean;
  /** When true, bypass anti-ban warm-up / rate limits for instant AI replies */
  disableAiWarmup: boolean;
  /** Max concurrent requests per Groq API key (1-4) */
  groqMaxConcurrent: number;
  /** Seller mode: how many raw messages to keep (rest compressed into facts) */
  sellerContextMessages: number;
}

export function getAutoReplyRules(): AutoReplyRule[] {
  return readJSON(AUTOREPLY_FILE, []);
}
export function setAutoReplyRules(rules: AutoReplyRule[]) {
  writeJSON(AUTOREPLY_FILE, rules);
}
export function addAutoReplyRule(rule: AutoReplyRule): AutoReplyRule[] {
  const rules = getAutoReplyRules();
  rules.push(rule);
  setAutoReplyRules(rules);
  return rules;
}
export function deleteAutoReplyRule(id: string): AutoReplyRule[] {
  const rules = getAutoReplyRules().filter(r => r.id !== id);
  setAutoReplyRules(rules);
  return rules;
}

const DEFAULT_SETTINGS: Settings = {
  theme: 'system',
  desktopNotifications: true,
  aiPillEnabled: true,
  uiPreferencesMigrated: false,
  botName: 'Orvix WhatsApp',
  globalMode: 'active',
  workingHours: { start: '09:00', end: '18:00' },
  workingDays: [1, 2, 3, 4, 5],
  defaultReply: 'Thanks for your message! I will get back to you shortly.',
  replyDelay: 5,
  filterUnknown: false,
  notifyJid: '',
  aiProvider: 'ollama',
  aiApiKey: '',
  aiApiKeys: [],
  aiCerebrasApiKey: '',
  aiCerebrasApiKeys: [],
  cerebrasReasoningEffort: 'high',
  aiLlm7ApiKey: '',
  aiLlm7ApiKeys: [],
  llm7Model: 'default',
  aiModel: 'qwen2.5:0.5b',
  aiOllamaUrl: 'http://localhost:11434',
  aiSystemPrompt: '',
  aiPersonalityMode: 'assistant',
  contextMode: 'medium',
  contextMessages: 15,
  sellerContextMessages: 3,
  contextWordLimit: 500,
  contextTokenLimit: 1024,
  memoryContextLimit: 0,
  selfChatTest: false,
  typingSpeed: 'normal',
  delayMode: 'random',
  delayMin: 4,
  delayMax: 7,
  enableTypingEffect: true,
  disableAiWarmup: false,
  groqMaxConcurrent: 2,
};

export function getSettings(): Settings {
  const loaded = readJSON(SETTINGS_FILE, {});
  const merged: Settings = { ...DEFAULT_SETTINGS, ...loaded };
  
  if (merged.aiApiKeys) {
    merged.aiApiKeys = merged.aiApiKeys.map(k => k.trim()).filter(k => k !== '');
  }
  if (merged.aiCerebrasApiKeys) {
    merged.aiCerebrasApiKeys = merged.aiCerebrasApiKeys.map(k => k.trim()).filter(k => k !== '');
  }
  if (merged.aiLlm7ApiKeys) {
    merged.aiLlm7ApiKeys = merged.aiLlm7ApiKeys.map(k => k.trim()).filter(k => k !== '');
  }

  // Migrate single apiKey -> apiKeys array if keys array is empty
  if ((!merged.aiApiKeys || merged.aiApiKeys.length === 0) && merged.aiApiKey) {
    merged.aiApiKeys = [merged.aiApiKey.trim()];
  }
  // Reverse migration: ensure aiApiKey is set when aiApiKeys has entries
  if ((!merged.aiApiKey) && merged.aiApiKeys && merged.aiApiKeys.length > 0) {
    merged.aiApiKey = merged.aiApiKeys[0];
  }
  // Cerebras: migrate single key -> keys array
  if ((!merged.aiCerebrasApiKeys || merged.aiCerebrasApiKeys.length === 0) && merged.aiCerebrasApiKey) {
    merged.aiCerebrasApiKeys = [merged.aiCerebrasApiKey.trim()];
  }
  if ((!merged.aiCerebrasApiKey) && merged.aiCerebrasApiKeys && merged.aiCerebrasApiKeys.length > 0) {
    merged.aiCerebrasApiKey = merged.aiCerebrasApiKeys[0];
  }
  // LLM7: migrate single key -> keys array
  if ((!merged.aiLlm7ApiKeys || merged.aiLlm7ApiKeys.length === 0) && merged.aiLlm7ApiKey) {
    merged.aiLlm7ApiKeys = [merged.aiLlm7ApiKey.trim()];
  }
  if ((!merged.aiLlm7ApiKey) && merged.aiLlm7ApiKeys && merged.aiLlm7ApiKeys.length > 0) {
    merged.aiLlm7ApiKey = merged.aiLlm7ApiKeys[0];
  }
  // Migration: old default system prompt blocked personality modes from working
  if (merged.aiSystemPrompt === 'You are a helpful WhatsApp assistant. Keep responses concise.') {
    merged.aiSystemPrompt = '';
  }
  return merged;
}
/** Resolve the correct API key for the given provider from settings. */
export function resolveApiKey(settings: Settings): string {
  const p = settings.aiProvider || 'ollama';
  if (p === 'cerebras') {
    if (settings.aiCerebrasApiKey && settings.aiCerebrasApiKey.trim() !== '') return settings.aiCerebrasApiKey.trim();
    const validKeys = (settings.aiCerebrasApiKeys || []).map(k => k.trim()).filter(k => k !== '');
    if (validKeys.length > 0) return validKeys[0];
    return '';
  }
  if (p === 'llm7') {
    if (settings.aiLlm7ApiKey && settings.aiLlm7ApiKey.trim() !== '') return settings.aiLlm7ApiKey.trim();
    const validKeys = (settings.aiLlm7ApiKeys || []).map(k => k.trim()).filter(k => k !== '');
    if (validKeys.length > 0) return validKeys[0];
    return '';
  }
  if (settings.aiApiKey && settings.aiApiKey.trim() !== '') return settings.aiApiKey.trim();
  const validKeys = (settings.aiApiKeys || []).map(k => k.trim()).filter(k => k !== '');
  if (validKeys.length > 0) return validKeys[0];
  return '';
}

/** Build an AIOptions-compatible partial from settings (provider, model, apiKey, apiKeys, ollamaUrl). */
export function buildAiOptions(settings: Settings): {
  provider: 'ollama' | 'groq' | 'cerebras' | 'llm7';
  model: string;
  apiKey: string;
  apiKeys: string[];
  ollamaUrl: string;
} {
  const provider = settings.aiProvider || 'ollama';
  const model = provider === 'ollama'
    ? (settings.aiModel || 'qwen2.5:0.5b')
    : provider === 'cerebras'
      ? (settings.aiModel || 'gpt-oss-120b')
      : provider === 'llm7'
        ? (settings.llm7Model || 'default')
        : (settings.aiModel || 'llama-3.1-8b-instant');
  const isCerebras = provider === 'cerebras';
  const isLlm7 = provider === 'llm7';
  return {
    provider,
    model,
    apiKey: resolveApiKey(settings),
    apiKeys: isCerebras
      ? (settings.aiCerebrasApiKeys || []).map(k => k.trim()).filter(k => k !== '')
      : isLlm7
        ? (settings.aiLlm7ApiKeys || []).map(k => k.trim()).filter(k => k !== '')
        : (settings.aiApiKeys || []).map(k => k.trim()).filter(k => k !== ''),
    ollamaUrl: settings.aiOllamaUrl || 'http://localhost:11434',
  };
}

export function setSettings(s: Partial<Settings>): Settings {
  const current = getSettings();
  const updated = { ...current, ...s };

  // Clamp delay range: ensure delayMin <= delayMax
  if (updated.delayMode === 'random') {
    const dm = updated.delayMin ?? DEFAULT_SETTINGS.delayMin;
    const dx = updated.delayMax ?? DEFAULT_SETTINGS.delayMax;
    if (dm > dx) {
      updated.delayMin = dx;
      updated.delayMax = dm;
    }
    updated.delayMin = Math.max(1, updated.delayMin);
    updated.delayMax = Math.max(updated.delayMin, updated.delayMax);
  }

  // Always ensure model matches provider to prevent cross-provider errors
  const provider = updated.aiProvider || 'ollama';
  if (provider === 'ollama' && (!updated.aiModel || updated.aiModel.startsWith('llama-'))) {
    updated.aiModel = 'qwen2.5:0.5b';
  }
  if (provider === 'groq' && (!updated.aiModel || updated.aiModel === 'qwen2.5:0.5b')) {
    updated.aiModel = 'llama-3.1-8b-instant';
  }
  if (provider === 'cerebras' && (!updated.aiModel || updated.aiModel === 'qwen2.5:0.5b' || updated.aiModel.startsWith('llama-'))) {
    updated.aiModel = 'gpt-oss-120b';
  }
  if (provider === 'llm7') {
    updated.llm7Model = updated.llm7Model || 'default';
  }

  // Clean up keys
  if (updated.aiApiKeys) {
    updated.aiApiKeys = updated.aiApiKeys.map(k => k.trim()).filter(k => k !== '');
  }
  if (updated.aiCerebrasApiKeys) {
    updated.aiCerebrasApiKeys = updated.aiCerebrasApiKeys.map(k => k.trim()).filter(k => k !== '');
  }
  if (updated.aiLlm7ApiKeys) {
    updated.aiLlm7ApiKeys = updated.aiLlm7ApiKeys.map(k => k.trim()).filter(k => k !== '');
  }

  // Sync aiApiKey from aiApiKeys
  if (updated.aiApiKeys && updated.aiApiKeys.length > 0) {
    updated.aiApiKey = updated.aiApiKeys[0];
  } else if (updated.aiApiKey) {
    updated.aiApiKeys = [updated.aiApiKey.trim()];
  }

  // Sync aiCerebrasApiKey from aiCerebrasApiKeys
  if (updated.aiCerebrasApiKeys && updated.aiCerebrasApiKeys.length > 0) {
    updated.aiCerebrasApiKey = updated.aiCerebrasApiKeys[0];
  } else if (updated.aiCerebrasApiKey) {
    updated.aiCerebrasApiKeys = [updated.aiCerebrasApiKey.trim()];
  }

  // Sync aiLlm7ApiKey from aiLlm7ApiKeys
  if (updated.aiLlm7ApiKeys && updated.aiLlm7ApiKeys.length > 0) {
    updated.aiLlm7ApiKey = updated.aiLlm7ApiKeys[0];
  } else if (updated.aiLlm7ApiKey) {
    updated.aiLlm7ApiKeys = [updated.aiLlm7ApiKey.trim()];
  }

  writeJSON(SETTINGS_FILE, updated);
  return updated;
}

// --- Modes ---
export interface ModeConfig {
  id: string;
  enabled: boolean;
  config: any;
}

const DEFAULT_MODES: ModeConfig[] = [
  { id: 'observer', enabled: false, config: { watchedContacts: [], notifyJid: '' } },
  { id: 'block', enabled: false, config: { blockedContacts: [] } },
  { id: 'group-only', enabled: false, config: { allowedGroups: [] } },
  { id: 'vip', enabled: false, config: { vipContacts: [] } },
  { id: 'greeter', enabled: false, config: { groups: [], welcomeMessage: 'Welcome to the group!' } },
  { id: 'alert', enabled: false, config: { watchedContacts: [], keywords: [], notifyJid: '' } },
  { id: 'scheduler', enabled: false, config: { schedules: [] } },
  { id: 'ai-scheduler', enabled: false, config: {} },
  { id: 'spam-filter', enabled: false, config: { sensitivity: 'medium', action: 'delete' } },
  { id: 'command', enabled: false, config: { prefix: '/jarvis', systemPrompt: '' } },
  { id: 'autoreply', enabled: true, config: {} },
  { id: 'auto-reply-all', enabled: false, config: { systemPrompt: '' } },
  { id: 'game', enabled: false, config: {
    commands: {
      'emoji-guesser': { command: 'emoji', enabled: false },
      'hangman': { command: 'hangman', enabled: false },
      'trivia-battle': { command: 'trivia', enabled: false },
      '20-questions': { command: '20q', enabled: false },
      'word-scramble': { command: 'scramble', enabled: false },
      'would-you-rather': { command: 'wyr', enabled: false },
      'blackjack': { command: 'bj', enabled: false },
      'riddles': { command: 'riddle', enabled: false },
      'emoji-math': { command: 'emath', enabled: false },
    },
  } },
  { id: 'ai-chat', enabled: false, config: { chatGroupJids: [], systemPrompt: '' } },
  { id: 'hybrid-chat', enabled: false, config: { chatGroupJids: [] } },
  { id: 'ai-sender', enabled: false, config: { prefix: 'tell ', triggerGroupJid: '' } },
  { id: 'language-mode', enabled: false, config: { style: 'english', systemPrompt: '' } },
  { id: 'pc-agent', enabled: false, config: {
    authorizedJid: '',
    workingDir: '',
    notesDir: '',
    enabledTools: { system: true, files: true, notes: true, screenshot: true, command: false, power: false, clipboard: true, media: true, webcam: true, tts: true, audio: false, bluetooth: true, brightness: true, display: true, usb: true, windows: true, developer: true, email: false, automation: true },
  } },
  { id: 'silent-historian', enabled: false, config: { watchedGroups: [], queryChatJid: '', maxMessages: 50000 } },
  { id: 'informer', enabled: false, config: { messageTemplate: '', returnTime: '6:00 PM', offReason: '' } },
  { id: 'rehook', enabled: false, config: { timeoutMinutes: 60, maxFollowUps: 3, followUpIntervalMinutes: 1440, stopOnReply: true, workingHoursOnly: false, systemPrompt: '' } },
  { id: 'seller', enabled: false, config: {} },
];

export function getModes(): ModeConfig[] {
  const saved: ModeConfig[] | null = readJSON(MODES_FILE, null);
  if (!saved) return DEFAULT_MODES;

  const defs = new Map<string, ModeConfig>(DEFAULT_MODES.map(m => [m.id, m]));
  const validIds = new Set(defs.keys());
  const savedMap = new Map<string, ModeConfig>(saved.map((s: ModeConfig) => [s.id, s]));

  // Merge saved configs into defaults, dropping orphaned entries (e.g. after a rename)
  const merged = new Map<string, ModeConfig>(defs);
  for (const [id, savedCfg] of savedMap) {
    if (!validIds.has(id)) {
      console.warn(`[DB] Dropping orphaned mode: "${id}"`);
      continue;
    }
    const existing = merged.get(id);
    if (existing) {
      merged.set(id, { ...existing, ...savedCfg, config: { ...existing.config, ...(savedCfg.config || {}) } });
    }
  }
  return Array.from(merged.values());
}

export function setModes(modes: ModeConfig[]) {
  writeJSON(MODES_FILE, modes);
}

export function updateMode(id: string, data: Partial<ModeConfig>): ModeConfig[] {
  const modes = getModes();
  const idx = modes.findIndex(m => m.id === id);
  if (idx >= 0) {
    modes[idx] = { ...modes[idx], ...data, config: { ...modes[idx].config, ...(data.config || {}) } };
    setModes(modes);
  }
  return modes;
}

// --- Schedules (separate for scheduler mode) ---
export interface Schedule {
  id: string;
  jid: string;
  message: string;
  time: string;
  days: number[];
  enabled: boolean;
}

export function getSchedules(): Schedule[] {
  return readJSON(SCHEDULES_FILE, []);
}
export function setSchedules(schedules: Schedule[]) {
  writeJSON(SCHEDULES_FILE, schedules);
}
export function addSchedule(s: Schedule): Schedule[] {
  const list = getSchedules();
  list.push(s);
  setSchedules(list);
  return list;
}
export function deleteSchedule(id: string): Schedule[] {
  const list = getSchedules().filter(s => s.id !== id);
  setSchedules(list);
  return list;
}

// --- Group Reply Toggle ---
export type GroupReplies = Record<string, boolean>;

export function getGroupReplies(): GroupReplies {
  return readJSON(GROUP_REPLIES_FILE, {});
}

export function setGroupReply(jid: string, enabled: boolean): GroupReplies {
  const config = getGroupReplies();
  config[jid] = enabled;
  writeJSON(GROUP_REPLIES_FILE, config);
  return config;
}

// --- AI Tasks (Scheduled AI Tasks) ---
export interface AITask {
  id: string;
  name: string;
  instruction: string;
  targetJid: string;
  schedule: {
    time: string;
    days: number[];
  };
  contextSources: {
    recentMessages: boolean;
    memoryArchive: boolean;
    webSearch: boolean;
    conversationHistory: boolean;
  };
  recentMessagesCount: number;
  enabled: boolean;
  lastRun?: string;
  lastResult?: string;
  createdAt: string;
}

export function getAITasks(): AITask[] {
  return readJSON(AI_TASKS_FILE, []);
}
export function setAITasks(tasks: AITask[]) {
  writeJSON(AI_TASKS_FILE, tasks);
}
export function addAITask(task: AITask): AITask[] {
  const list = getAITasks();
  list.push(task);
  setAITasks(list);
  return list;
}
export function updateAITask(id: string, data: Partial<AITask>): AITask | null {
  const list = getAITasks();
  const idx = list.findIndex(t => t.id === id);
  if (idx < 0) return null;
  list[idx] = { ...list[idx], ...data, id };
  setAITasks(list);
  return list[idx];
}
export function deleteAITask(id: string): AITask[] {
  const list = getAITasks().filter(t => t.id !== id);
  setAITasks(list);
  return list;
}

// --- AI Task Run History ---
const AI_TASK_HISTORY_FILE = path.join(DATA_DIR, 'ai-task-history.json');

const MAX_HISTORY_PER_TASK = 50;

export interface AITaskRun {
  id: string;
  taskId: string;
  taskName: string;
  success: boolean;
  result: string;
  error?: string;
  durationMs: number;
  executedAt: string;
  manual: boolean;
}

export function getAITaskHistory(taskId?: string): AITaskRun[] {
  const all: AITaskRun[] = readJSON(AI_TASK_HISTORY_FILE, []);
  if (taskId) return all.filter(r => r.taskId === taskId);
  return all;
}
export function addAITaskRun(run: AITaskRun): void {
  const all = getAITaskHistory();
  all.unshift(run);
  // Trim per-task history
  const byTask = all.filter(r => r.taskId === run.taskId);
  if (byTask.length > MAX_HISTORY_PER_TASK) {
    const toRemove = new Set(byTask.slice(MAX_HISTORY_PER_TASK).map(r => r.id));
    const filtered = all.filter(r => !toRemove.has(r.id));
    writeJSON(AI_TASK_HISTORY_FILE, filtered);
  } else {
    writeJSON(AI_TASK_HISTORY_FILE, all);
  }
}
export function clearAITaskHistory(taskId?: string): void {
  if (taskId) {
    const all = getAITaskHistory();
    writeJSON(AI_TASK_HISTORY_FILE, all.filter(r => r.taskId !== taskId));
  } else {
    writeJSON(AI_TASK_HISTORY_FILE, []);
  }
}

// --- Anti-Ban Blacklist & Opt-Out Store ---
export interface BlacklistEntry {
  jid: string;
  reason: string;
  timestamp: number;
}

export function getBlacklist(): BlacklistEntry[] {
  return readJSON(BLACKLIST_FILE, []);
}

export function isBlacklisted(jid: string): boolean {
  if (!jid) return false;
  const clean = jid.trim().toLowerCase();
  const cleanPn = clean.includes('@') ? clean.split('@')[0] : clean;
  const list = getBlacklist();
  return list.some(item => {
    const itemClean = (item.jid || '').trim().toLowerCase();
    const itemPn = itemClean.includes('@') ? itemClean.split('@')[0] : itemClean;
    return itemClean === clean || cleanPn === itemPn;
  });
}

export function addToBlacklist(jid: string, reason = 'opt_out'): void {
  if (!jid) return;
  const list = getBlacklist();
  if (isBlacklisted(jid)) return;
  list.push({ jid: jid.trim(), reason, timestamp: Date.now() });
  writeJSON(BLACKLIST_FILE, list);
}

export function removeFromBlacklist(jid: string): boolean {
  if (!jid) return false;
  const clean = jid.trim().toLowerCase();
  const cleanPn = clean.includes('@') ? clean.split('@')[0] : clean;
  const list = getBlacklist();
  const filtered = list.filter(item => {
    const itemClean = (item.jid || '').trim().toLowerCase();
    const itemPn = itemClean.includes('@') ? itemClean.split('@')[0] : itemClean;
    return itemClean !== clean && cleanPn !== itemPn;
  });
  if (filtered.length !== list.length) {
    writeJSON(BLACKLIST_FILE, filtered);
    return true;
  }
  return false;
}
