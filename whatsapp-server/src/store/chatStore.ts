import * as fs from 'fs';
import * as path from 'path';
import { CONVERSATIONS_DIR, writeJSONAtomic } from './paths';
const MAX_STORED = 100;

// Per-key mutexes using promise-chain pattern (atomic)
const keyLocks = new Map<string, Promise<void>>();

async function withKeyLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = keyLocks.get(key) || Promise.resolve();
  let resolveLock: () => void;
  const next = new Promise<void>((resolve) => { resolveLock = resolve; });
  keyLocks.set(key, prev.then(() => next));
  try {
    return await fn();
  } finally {
    resolveLock!();
  }
}

export interface ChatMessage {
  role: 'user' | 'assistant' | 'facts';
  content: string;
  type?: string;
  agentEntries?: { type: string; content: string; filePath?: string }[];
}

if (!fs.existsSync(CONVERSATIONS_DIR)) {
  fs.mkdirSync(CONVERSATIONS_DIR, { recursive: true });
}

function sanitizeKey(key: string): string {
  return key.replace(/[^a-zA-Z0-9_-]/g, '_');
}

function filePath(key: string): string {
  return path.join(CONVERSATIONS_DIR, sanitizeKey(key) + '.json');
}

export function readConversation(key: string): ChatMessage[] {
  const fp = filePath(key);
  try {
    if (fs.existsSync(fp)) {
      return JSON.parse(fs.readFileSync(fp, 'utf-8'));
    }
  } catch (e) {
    console.error(`[ChatStore] read error for "${key}":`, e);
  }
  return [];
}

export function writeConversation(key: string, messages: ChatMessage[]): void {
  const fp = filePath(key);
  if (messages.length > MAX_STORED) {
    messages = messages.slice(messages.length - MAX_STORED);
  }
  try {
    writeJSONAtomic(fp, messages);
  } catch (e) {
    console.error(`[ChatStore] write error for "${key}":`, e);
  }
}

export async function appendToConversation(key: string, ...newMessages: ChatMessage[]): Promise<ChatMessage[]> {
  return withKeyLock(key, async () => {
    const messages = readConversation(key);
    messages.push(...newMessages);
    writeConversation(key, messages);
    return messages;
  });
}

export function clearConversation(key: string): void {
  const fp = filePath(key);
  try {
    if (fs.existsSync(fp)) fs.unlinkSync(fp);
    const sp = summaryPath(key);
    if (fs.existsSync(sp)) fs.unlinkSync(sp);
  } catch (e) {
    console.error(`[ChatStore] delete error for "${key}":`, e);
  }
}

// --- Summary (persists old conversation gist) ---

function summaryPath(key: string): string {
  return path.join(CONVERSATIONS_DIR, sanitizeKey(key) + '.summary');
}

export function readSummary(key: string): string {
  const fp = summaryPath(key);
  try {
    if (fs.existsSync(fp)) return fs.readFileSync(fp, 'utf-8');
  } catch (e) {
    console.error(`[ChatStore] summary read error for "${key}":`, e);
  }
  return '';
}

export function writeSummary(key: string, summary: string): void {
  const fp = summaryPath(key);
  try {
    fs.writeFileSync(fp, summary, 'utf-8');
  } catch (e) {
    console.error(`[ChatStore] summary write error for "${key}":`, e);
  }
}

// --- Summarization (fire-and-forget AI call to compress old messages) ---

const SUMMARIZE_THRESHOLD = 30;

export async function summarizeConversation(
  key: string,
  aiCall: (prompt: string, opts: any) => Promise<string>,
  aiOpts: { provider: string; model: string; apiKey?: string; apiKeys?: string[]; ollamaUrl?: string },
): Promise<void> {
  await withKeyLock(key, async () => {
  const messages = readConversation(key);
  if (messages.length <= SUMMARIZE_THRESHOLD) return;

  const keepCount = 20;
  const toSummarize = messages.slice(0, messages.length - keepCount);
  const keep = messages.slice(messages.length - keepCount);

  const existingSummary = readSummary(key);
  const formatted = toSummarize
    .filter((m: any) => m.role !== 'facts')
    .map((m: any) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content}`)
    .join('\n');

  const prompt = existingSummary
    ? `Previous summary:\n${existingSummary}\n\nNew conversation segment to incorporate:\n${formatted}\n\nCombine and update the summary (2-3 sentences) to include this new segment while keeping older context. Just return the summary.`
    : `Summarize this conversation in 2-3 sentences capturing key topics and context. Just return the summary:\n${formatted}`;

  try {
    const summary = await aiCall(prompt, {
      ...aiOpts,
      systemPrompt: 'You summarize conversations concisely. Return only the summary text.',
    });
    if (summary && summary.trim()) {
      writeSummary(key, summary.trim());
      writeConversation(key, keep);
    }
  } catch (e) {
    console.error(`[Summarize] error for "${key}":`, e);
  }
  });
}
