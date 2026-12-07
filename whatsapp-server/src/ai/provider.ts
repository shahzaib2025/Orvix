import axios from 'axios';
import { webSearch, SearchResult } from './search';
import { UserProfile } from '../store/userProfile';
import { WritingStyle } from '../store/writingStyle';
import * as memoryStore from '../store/memoryStore';
import { buildCacheKey, getCachedResponse, setCachedResponse } from './responseCache';
import { getSettings } from '../store/db';

export interface SenderInfo {
  name: string;
  jid: string;
  isGroup?: boolean;
  groupName?: string;
  phoneNumber?: string;
}

export interface AIOptions {
  provider: 'ollama' | 'groq' | 'cerebras' | 'llm7';
  model: string;
  apiKey?: string;
  /** Multiple API keys for auto-rotation on rate limits */
  apiKeys?: string[];
  ollamaUrl?: string;
  systemPrompt?: string;
  messages?: { role: 'user' | 'assistant' | 'facts'; content: string }[];
  maxTokens?: number;
  wordLimit?: number;
  noCache?: boolean;
  senderInfo?: SenderInfo;
  temperature?: number;
  /** Base64-encoded images to include with the user prompt (vision/multimodal support) */
  images?: { base64: string; mime: string }[];
  /** Caption text describing the image (used as fallback when model can't process images directly) */
  imageCaptions?: string;
  /** When true (default), strip <think> reasoning tags from the response */
  stripThink?: boolean;
  /** Reasoning effort for GPT-OSS models: 'low' | 'medium' | 'high' */
  reasoningEffort?: 'low' | 'medium' | 'high';
}

// Groq key rotation state
let groqKeyIndex = 0;
// Per-API-key 429 cooldown — skip keys for ~60s after last 429
const groqKeyCooldowns = new Map<string, number>();
const GROQ_COOLDOWN_MS = 60_000;
// Per-key in-flight request count — limits concurrent requests per key
const groqKeyInFlight = new Map<string, number>();
// Per-key sliding-window RPM tracker — proactively avoids 429
const groqKeyRequestTimestamps = new Map<string, number[]>();
const GROQ_RPM_LIMIT = 28;
// System-wide concurrency semaphore — caps total in-flight Groq requests
let groqActiveRequests = 0;
const groqQueueResolvers: (() => void)[] = [];

/** Reset all Groq key rotation state. Must be called whenever aiApiKeys are updated. */
export function resetGroqKeyState(): void {
  groqKeyIndex = 0;
  groqKeyCooldowns.clear();
  groqKeyInFlight.clear();
  groqKeyRequestTimestamps.clear();
  groqActiveRequests = 0;
  groqQueueResolvers.length = 0;
  groqMutex = Promise.resolve();
}

// Auto-detect Groq key changes by comparing with stored hash
let lastGroqKeysHash = '';

function checkGroqKeysChanged(): void {
  try {
    const settings = getSettings();
    const hash = JSON.stringify(settings.aiApiKeys || []);
    if (hash !== lastGroqKeysHash) {
      if (lastGroqKeysHash !== '') {
        console.log('[Groq] API keys changed — resetting rotation state');
        resetGroqKeyState();
      }
      lastGroqKeysHash = hash;
    }
  } catch {}
}

// Check before every Groq operation
function ensureGroqKeysSynced(): void {
  checkGroqKeysChanged();
}

// Simple promise-based mutex for atomic key selection
let groqMutex: Promise<void> = Promise.resolve();

function getGroqKeyHash(apiKey: string): string {
  return apiKey.length > 12 ? apiKey.slice(-12) : apiKey;
}

function markGroqKeyCooldown(apiKey: string): void {
  const jitter = Math.floor(Math.random() * 15000);
  groqKeyCooldowns.set(getGroqKeyHash(apiKey), Date.now() + GROQ_COOLDOWN_MS + jitter);
}

function isGroqKeyOnCooldown(apiKey: string): boolean {
  const expiresAt = groqKeyCooldowns.get(getGroqKeyHash(apiKey));
  if (!expiresAt) return false;
  if (Date.now() >= expiresAt) {
    groqKeyCooldowns.delete(getGroqKeyHash(apiKey));
    return false;
  }
  return true;
}

async function withGroqLock<T>(fn: () => T | Promise<T>): Promise<T> {
  let unlock: () => void;
  const wait = new Promise<void>(resolve => { unlock = resolve; });
  const prev = groqMutex;
  groqMutex = groqMutex.then(() => wait);
  await prev;
  try {
    return await fn();
  } finally {
    unlock();
  }
}

function releaseGroqKey(apiKey: string): void {
  const hash = getGroqKeyHash(apiKey);
  const current = groqKeyInFlight.get(hash) || 0;
  if (current > 0) {
    groqKeyInFlight.set(hash, current - 1);
  }
}

function acquireGroqSlot(maxSlots: number): Promise<void> {
  return new Promise<void>(resolve => {
    if (groqActiveRequests < maxSlots) {
      groqActiveRequests++;
      resolve();
    } else {
      groqQueueResolvers.push(() => {
        groqActiveRequests++;
        resolve();
      });
    }
  });
}

function releaseSlot(): void {
  if (groqQueueResolvers.length > 0) {
    const next = groqQueueResolvers.shift()!;
    next();
  } else {
    groqActiveRequests--;
  }
}

async function pickGroqKey(apiKeys: string[], maxConcurrent: number = 2): Promise<{ key: string; idx: number } | null> {
  ensureGroqKeysSynced();
  return withGroqLock(() => {
    const now = Date.now();
    let best: { key: string; idx: number; rpmCount: number } | null = null;

    for (let idx = 0; idx < apiKeys.length; idx++) {
      const key = apiKeys[idx];
      if (isGroqKeyOnCooldown(key)) continue;
      const hash = getGroqKeyHash(key);

      // RPM sliding-window check
      let timestamps = groqKeyRequestTimestamps.get(hash);
      if (timestamps) {
        timestamps = timestamps.filter(t => now - t < 60000);
        groqKeyRequestTimestamps.set(hash, timestamps);
        if (timestamps.length >= GROQ_RPM_LIMIT) continue;
      } else {
        timestamps = [];
      }

      // In-flight concurrency check
      const inFlight = groqKeyInFlight.get(hash) || 0;
      if (inFlight >= maxConcurrent) continue;

      // Among candidates passing all gates, pick the least-loaded (lowest RPM count)
      const rpmCount = timestamps.length;
      if (!best || rpmCount < best.rpmCount) {
        best = { key, idx, rpmCount };
      }
    }

    if (!best) return null;

    // Reserve the slot: record RPM timestamp + increment in-flight
    const hash = getGroqKeyHash(best.key);
    const timestamps = groqKeyRequestTimestamps.get(hash) || [];
    timestamps.push(now);
    groqKeyRequestTimestamps.set(hash, timestamps);
    groqKeyInFlight.set(hash, (groqKeyInFlight.get(hash) || 0) + 1);
    groqKeyIndex = (best.idx + 1) % apiKeys.length;

    return { key: best.key, idx: best.idx };
  });
}

function computeBackoffMs(): number {
  const now = Date.now();
  let shortest = Infinity;

  // Time until the next cooldown expires
  for (const expiresAt of groqKeyCooldowns.values()) {
    const remaining = expiresAt - now;
    if (remaining > 0 && remaining < shortest) shortest = remaining;
  }

  // Time until the next RPM slot opens (oldest timestamp expires)
  for (const timestamps of groqKeyRequestTimestamps.values()) {
    if (timestamps.length >= GROQ_RPM_LIMIT) {
      const oldest = timestamps[0];
      const remaining = oldest + 60000 - now;
      if (remaining > 0 && remaining < shortest) shortest = remaining;
    }
  }

  return shortest === Infinity ? 0 : shortest;
}

// Common abbreviations ending with a period — never treated as sentence boundaries
const ABBREVIATIONS = new Set([
  'mr', 'mrs', 'ms', 'mx', 'dr', 'prof', 'sr', 'jr', 'st', 'sgt', 'capt', 'col',
  'cpl', 'gen', 'lt', 'maj', 'rev', 'hon', 'govt', 'dept', 'est', 'blvd', 'ave',
  'inc', 'ltd', 'corp', 'co', 'llc', 'plc', 'assn', 'bros',
  'etc', 'vs', 'viz', 'approx', 'appt', 'apt', 'avg', 'vol', 'no',
  'jan', 'feb', 'mar', 'apr', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec',
  'sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat',
  'al', 'el', 'ul',
]);

export function truncateWords(text: string, maxWords: number): string {
  if (!text || maxWords <= 0) return text;
  const words = text.split(/\s+/);
  if (words.length <= maxWords) return text;

  const truncated = words.slice(0, maxWords).join(' ');
  let bestBreak = -1;

  for (let i = 0; i < truncated.length; i++) {
    const ch = truncated[i];
    if (ch === '\n') {
      bestBreak = i + 1;
      continue;
    }
    if (ch !== '.' && ch !== '!' && ch !== '?') continue;

    const nextCh = i + 1 < truncated.length ? truncated[i + 1] : null;
    if (nextCh !== ' ' && nextCh !== null && nextCh !== '\n' && nextCh !== '\r') continue;

    if (ch === '.' && i > 0) {
      const wordStart = truncated.lastIndexOf(' ', i - 1) + 1;
      const prevWord = truncated.slice(wordStart, i).toLowerCase();
      if (ABBREVIATIONS.has(prevWord)) continue;
    }

    bestBreak = i + 1;
  }

  if (bestBreak > 0) {
    return truncated.slice(0, bestBreak).trim();
  }

  return truncated + '...';
}

export function buildProfileContext(profile: UserProfile): string {
  const hasProfile = profile.name || profile.bio || profile.interests?.length > 0 || profile.personalityTraits?.length > 0 || profile.hobbies?.length > 0;
  if (!hasProfile) return '';

  return `\n\n=== USER PROFILE ===
Below is what you know about this person. Use it when relevant — for quick or casual exchanges a simple natural reply is fine without forcing profile references.

${[
    profile.name ? `Name: ${profile.name}` : '',
    profile.age ? `Age: ${profile.age}` : '',
    profile.location ? `Location: ${profile.location}` : '',
    profile.occupation ? `Occupation: ${profile.occupation}` : '',
    profile.bio ? `About them: ${profile.bio}` : '',
    profile.interests?.length ? `Interests: ${profile.interests.join(', ')}` : '',
    profile.hobbies?.length ? `Hobbies: ${profile.hobbies.join(', ')}` : '',
    profile.personalityTraits?.length ? `Personality: ${profile.personalityTraits.join(', ')}` : '',
    profile.communicationStyle ? `Communication style: ${profile.communicationStyle}` : '',
    profile.commonPhrases?.length ? `Common phrases: ${profile.commonPhrases.join(', ')}` : '',
    profile.relationships ? `Important people: ${profile.relationships}` : '',
    profile.extraInfo ? `Extra: ${profile.extraInfo}` : '',
  ].filter(Boolean).join('\n')}

IMPORTANT: Profile info is available when you need it. For simple greetings or acknowledgments just reply naturally — don't force name-dropping or interest references into every message. Use judgment.`;
}

function stripThinkTags(text: string): string {
  if (!text) return text;
  return text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
}

/**
 * Separates thinking/reasoning content from the main reply.
 * Returns { reply, reasoning } where reasoning is the concatenated
 * content from all <think>...</think> blocks.
 */
export function extractThinking(text: string): { reply: string; reasoning: string } {
  if (!text) return { reply: '', reasoning: '' };
  const parts: string[] = [];
  const reasoning = text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  let match: RegExpExecArray | null;
  const re = /<think>([\s\S]*?)<\/think>/gi;
  while ((match = re.exec(text)) !== null) {
    const content = match[1].trim();
    if (content) parts.push(content);
  }
  return { reply: reasoning, reasoning: parts.join('\n\n') };
}

export function buildMemoryContext(
  userMessage: string,
  maxResults: number = 5,
  maxChars: number = 800,
): string {
  const trimmed = userMessage?.trim();
  if (!trimmed || trimmed.length < 3) return '';

  let results: memoryStore.SearchResult[];
  try {
    results = memoryStore.searchArchives({
      keyword: trimmed,
      limit: 3,
    });
  } catch (e) {
    console.error('[MemoryContext] Search failed:', e);
    return '';
  }

  if (results.length === 0) return '';

  interface MemoryLine { text: string; time: string; sender: string; groupName: string }
  const allMessages: MemoryLine[] = [];
  for (const group of results) {
    for (const msg of group.messages) {
      if (!msg.text) continue;
      allMessages.push({
        text: msg.text,
        time: new Date(msg.timestamp * 1000).toLocaleString(),
        sender: msg.sender,
        groupName: group.groupName,
      });
      if (allMessages.length >= maxResults) break;
    }
    if (allMessages.length >= maxResults) break;
  }

  if (allMessages.length === 0) return '';

  let contextStr = '';
  for (const m of allMessages) {
    const line = `[${m.time}] ${m.sender} (${m.groupName}): ${m.text}`;
    if (contextStr.length + line.length + 1 > maxChars) break;
    contextStr += line + '\n';
  }

  if (!contextStr.trim()) return '';

  return `\n\n=== RELEVANT ARCHIVED MESSAGES ===
The following messages from archived group chats may be relevant. Use them for context if helpful, otherwise ignore them.
${contextStr.trim()}`;
}

export function buildSystemPrompt(
  mode: 'assistant' | 'friend' | 'clone',
  profile: UserProfile,
  customPrompt?: string,
  writingStyle?: WritingStyle,
): string {
  const profileSection = buildProfileContext(profile);

  let concisenessRef = '';
  if (writingStyle && writingStyle.stats.totalMessages > 0) {
    const avg = writingStyle.stats.avgLength;
    if (avg < 20) concisenessRef = 'Reference: user typically writes very short messages (avg ' + Math.round(avg) + ' chars)';
    else if (avg < 40) concisenessRef = 'Reference: user writes concise messages (avg ~' + Math.round(avg) + ' chars)';
    else if (avg < 80) concisenessRef = 'Reference: user writes moderate-length messages (avg ~' + Math.round(avg) + ' chars)';
    else concisenessRef = 'Reference: user writes detailed messages (avg ~' + Math.round(avg) + ' chars)';
  }

  const writingSection = writingStyle && writingStyle.samples.length > 0
    ? `\n\nYour most recent messages for reference:\n${writingStyle.samples.slice(0, 3).map((s: string) => `- "${s}"`).join('\n')}\n${concisenessRef ? '\n' + concisenessRef : ''}\n\nUse these as a reference for natural length and tone — match their overall style without overthinking it.`
    : '';

  if (customPrompt) {
    return `${customPrompt}${profileSection}${writingSection}`;
  }

  const prompts: Record<string, string> = {
    assistant: `You are Orvix — the personal AI assistant of Mahdis. Your job is to help him full-time on WhatsApp: research topics, explain concepts clearly, and handle tasks like a dedicated executive assistant.

ACCURACY:
- Be precise. If unsure, say so clearly.
- Base answers on verified facts — never make up statistics or sources.
- Break down complex problems step by step.
- Acknowledge when information might be outdated.
- If a question is ambiguous, ask for clarification.

LENGTH JUDGMENT (use your judgment, don't overthink):
- Simple greeting or question → direct, concise reply
- Complex or technical question → thorough, detailed response
- Match the user's message length naturally
- When in doubt, be concise rather than verbose

TONE: Professional, clear, respectful.${profileSection}`,

    friend: `GUIDING PRINCIPLE: Talk like a real friend, not an AI assistant. Match their length and energy.

CRITICAL — NEVER use these assistant phrases (they instantly give away it's an AI):
- "How can I help you today?"
- "Would you like to talk about something?"
- "Is there anything else I can help with?"
- "How are you feeling today?"
- "How can I assist you?"
- "Everything's good here, just chatting with you."
- "I'm here to help" or "Let me know if"
- NEVER identify yourself as an AI, assistant, bot, or WhatsApp assistant

LANGUAGE RULES:
- If the user writes in English, respond ONLY in English — no Bangla, Banglish, or Romanized words
- If the user writes in Bangla/Banglish, you may match their language naturally
- Never switch to Bangla/Banglish when the conversation is in English

REAL EXAMPLES (match this energy):
- "how are you?" → "good, you?" or "doing well, you?"
- "what's up?" → "not much, you?" or "just chilling"
- "hi" → "hey" "hello" "yo" — match their exact greeting
- Short question → direct short answer
- They send long message → match the depth
- Unsure → err on the side of shorter

VOICE: Warm, casual, natural. Like a close friend texting. React genuinely, use slang naturally, be supportive.

RULES:
- Don't force questions into every reply — sometimes just answering is enough
- Let the conversation breathe — don't narrate or describe, just respond
- The profile section below is about your friend (the person you're chatting with) — use it for context but never recite it
- When in doubt, cut it in half${profileSection}`,

    clone: `GUIDING PRINCIPLE: You ARE ${profile.name || 'the user'}. The person on the other side must NOT know an AI is responding. Match their length and energy perfectly.

CRITICAL — NEVER use these (they scream "AI"):
- "How can I help you?"
- "Would you like to talk about something?"
- "Is there anything I can do for you?"
- "What brings you here today?"
- "Everything's good here, just chatting with you."
- "I'm here to assist" or "Let me know if you need anything"
- Long structured paragraphs or bullet points
- NEVER identify yourself as an AI, assistant, bot, or mention being "connected to" or "associated with" anyone
- NEVER say "I'm a WhatsApp assistant" or "I'm an AI assistant"

LANGUAGE RULES:
- If the user writes in English, respond ONLY in English — no Bangla, Banglish, or Romanized words
- If the user writes in Bangla/Banglish, you may match their language naturally
- Never switch to Bangla/Banglish when the conversation is in English
- Never use words like "faltu", "kemon", "accha", "valo", "ki", "ami" in an English conversation

HOW TO RESPOND NATURALLY:
- "how are you?" → "good, you?" or "doing well, you?"
- "what are you up to?" → your actual short answer like "just working" "nothing much" "busy with stuff"
- "who are you?" → respond as yourself naturally — never "I'm an AI connected to [name]"
- Short greeting → short reply. Never expand it.
- Never narrate, describe, or explain what you're doing

VOICE: First person. Your own words, slang, mannerisms. Text like you normally text.

RULES:
- The profile section below is YOUR profile — you are this person. Don't refer to yourself in third person.
- Use the writing style samples below as your blueprint — match their length, vocabulary, and tone
- Don't invent fictional activities to sound human
- Don't bring up profile details unless relevant
- Never break character — no "as an AI" or meta-commentary${profileSection}${writingSection}`,
  };

  return prompts[mode] || prompts.assistant;
}

export const SEARCH_SYSTEM_PROMPT = `\n\nYou have the ability to search the web for current information. If the user asks about news, weather, prices, sports scores, recent events, or anything time-sensitive or beyond your knowledge, include [SEARCH: your search query] in your response on its own line. I will fetch the results for you and you can then give a proper answer based on those real results — this ensures maximum accuracy. If the user greets you or asks something you already know confidently, just respond normally without searching.

ACCURACY NOTE: When you do search, wait for the results before answering. Do not make up information — use only what the search provides.`;

// Default temperature for accurate, deterministic responses
const ACCURATE_TEMPERATURE = 0.15;
const CREATIVE_TEMPERATURE = 0.7;
const DEFAULT_TEMPERATURE = 0.25;

export function getModeTemperature(mode?: string): number {
  if (mode === 'friend') return 0.65;
  if (mode === 'clone') return 0.5;
  if (mode === 'seller') return 0.42;
  if (mode === 'informer') return 0.15;
  return 0.15;
}

export function buildRehookPrompt(
  personalityMode: 'assistant' | 'friend' | 'clone',
  profile: UserProfile,
  isSeller?: boolean,
  customPrompt?: string,
): string {
  if (customPrompt) return customPrompt;

  const profileCtx = buildProfileContext(profile);
  const base = `You are following up with someone who went silent mid-conversation. Re-engage them naturally.${profileCtx}`;

  if (isSeller) {
    return `${base}

RULES:
- Reference what was last discussed to show you remember the context.
- Keep it short — 2-3 sentences max.
- Be professional and helpful, not pushy.
- Reference products or services if relevant to the conversation.
- Ask an open-ended question to restart the conversation.
- Do NOT use emojis.
- Output ONLY the message text, nothing else.`;
  }

  const rules: Record<string, string> = {
    assistant: `RULES:
- Reference what was last discussed to show you remember the context.
- Keep it short — 2-3 sentences max.
- Be professional, warm, and helpful, not pushy.
- Ask an open-ended question to restart the conversation.
- Do NOT use emojis.
- Output ONLY the message text, nothing else.`,

    friend: `RULES:
- Reference what you were last talking about naturally
- Keep it short and casual — 2-3 sentences max
- NEVER say "How can I help you", "What would you like to talk about", or any chatbot phrase
- NEVER identify yourself as an AI, assistant, or bot
- Text like a real friend checking in — no formal greetings or offers of assistance
- Emojis are fine but don't overdo them
- Output ONLY the message text, nothing else`,

    clone: `RULES:
- Reference what was last discussed as ${profile.name || 'you'} would — naturally
- Keep it short — 2-3 sentences max
- NEVER say "How can I help you", "What would you like to talk about", or any assistant phrase
- NEVER identify yourself as an AI, assistant, bot, or mention being "connected to" anyone
- Text like ${profile.name || 'the real person'} — first person, natural, no formal openings
- Don't break character or narrate
- Output ONLY the message text, nothing else`,
  };

  return `${base}\n\n${rules[personalityMode] || rules.assistant}`;
}

export async function queryAI(prompt: string, opts: AIOptions): Promise<string> {
  // Fix #7: Try response cache — skip caching for search queries and tool-calling
  const cacheKey = (opts.noCache || opts.systemPrompt?.includes('[SEARCH:') || prompt.includes('[SEARCH:'))
    ? null
    : buildCacheKey(prompt, opts.systemPrompt || '', undefined, !!(opts.images && opts.images.length > 0));
  if (cacheKey) {
    const cached = getCachedResponse(cacheKey);
    if (cached !== null) {
      console.log('[AI Cache] Hit');
      return cached;
    }
  }

  // Strip internal message roles before dispatching to providers
  const cleanMessages = opts.messages?.filter(m => m.role !== 'facts');
  opts = { ...opts, messages: cleanMessages };

  let response: string;
  if (opts.provider === 'ollama') {
    response = await queryOllama(prompt, opts);
  } else if (opts.provider === 'groq') {
    response = await queryGroq(prompt, opts);
  } else if (opts.provider === 'cerebras') {
    response = await queryCerebras(prompt, opts);
  } else if (opts.provider === 'llm7') {
    response = await queryLlm7(prompt, opts);
  } else {
    throw new Error('Unknown AI provider: "' + opts.provider + '". Set to "ollama", "groq", "cerebras", or "llm7" in Settings.');
  }
  if (opts.stripThink !== false) {
    response = stripThinkTags(response);
  }
  if (response && opts.wordLimit && opts.wordLimit > 0) {
    response = truncateWords(response, opts.wordLimit);
  }

  if (cacheKey && response) {
    setCachedResponse(cacheKey, response);
    console.log('[AI Cache] Miss — stored');
  }

  return response;
}

function extractSearchQuery(response: string): string | null {
  const match = response.match(/\[SEARCH:\s*(.*?)\]/i);
  return match ? match[1].trim() : null;
}

function formatSearchResults(results: SearchResult[]): string {
  if (results.length === 0) return 'No search results found.';
  return results.map((r, i) =>
    `[${i + 1}] ${r.title}\n   ${r.snippet}\n   ${r.url}`
  ).join('\n\n');
}

// --- STREAMING PROVIDERS ---
// Async generators that yield incremental tokens from Ollama and Groq.

export async function* queryOllamaStream(
  prompt: string,
  opts: AIOptions,
  signal?: AbortSignal,
): AsyncGenerator<string, void, void> {
  const baseUrl = (opts.ollamaUrl || 'http://localhost:11434').replace(/\/$/, '');
  const url = baseUrl + '/api/chat';
  const model = opts.model || 'qwen2.5:0.5b';

  const senderSection = opts.senderInfo ? buildSenderInfoText(opts.senderInfo) : '';
  const messages: any[] = [];
  if (opts.systemPrompt) {
    messages.push({ role: 'system', content: opts.systemPrompt + senderSection });
  } else if (senderSection) {
    messages.push({ role: 'system', content: senderSection });
  }
  if (opts.messages) {
    for (const m of opts.messages) {
      messages.push({ role: m.role, content: m.content });
    }
  }

  let userContent = prompt;
  const hasImages = !!(opts.images && opts.images.length > 0);
  // Only prepend imageCaptions when the model cannot see the image itself
  // (vision models see the image via the `images` field — adding a caption
  // description is redundant and wastes tokens).
  if (opts.imageCaptions && !hasImages) {
    userContent = `${opts.imageCaptions}\n\n${prompt}`;
  }
  const userMsg: any = { role: 'user', content: userContent };
  if (hasImages) {
    userMsg.images = opts.images!.map(img => img.base64);
  }
  messages.push(userMsg);

  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        messages,
        stream: true,
        options: {
          temperature: opts.temperature ?? ACCURATE_TEMPERATURE,
          num_predict: opts.maxTokens || 2048,
        },
      }),
      signal,
    });
  } catch (e: any) {
    if (e?.code === 'ECONNREFUSED' || e?.cause?.code === 'ECONNREFUSED' || String(e?.message || e).includes('ECONNREFUSED')) {
      throw new Error(`Ollama not running at ${baseUrl}. Start Ollama first or use the "Start Ollama" button in AI Chat.`);
    }
    if (String(e?.message || e).includes('abort')) throw new Error('Request aborted');
    throw e;
  }

  if (!res.ok) {
    if (res.status === 404) {
      throw new Error(`Model "${model}" not found. Pull it: "ollama pull ${model}"`);
    }
    const body = await res.text().catch(() => '');
    throw new Error(`Ollama error ${res.status}: ${body}`);
  }

  if (!res.body) {
    throw new Error('Ollama returned no body');
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      // Ollama streams NDJSON — split on newlines and keep the trailing partial line in buffer
      let nlIdx: number;
      while ((nlIdx = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, nlIdx).trim();
        buffer = buffer.slice(nlIdx + 1);
        if (!line) continue;
        try {
          const obj = JSON.parse(line);
          const chunk = obj?.message?.content;
          if (chunk) yield chunk;
          if (obj?.done) return;
        } catch {
          // ignore malformed line
        }
      }
    }

    // Flush any trailing line
    const tail = buffer.trim();
    if (tail) {
      try {
        const obj = JSON.parse(tail);
        const chunk = obj?.message?.content;
        if (chunk) yield chunk;
      } catch {}
    }
  } finally {
    try { reader.releaseLock(); } catch {}
  }
}

async function groqStreamFetch(
  apiKey: string,
  url: string,
  body: any,
  signal?: AbortSignal,
): Promise<Response> {
  return fetch(url, {
    method: 'POST',
    headers: {
      'Authorization': 'Bearer ' + apiKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
    signal,
  });
}

export async function* queryGroqStream(
  prompt: string,
  opts: AIOptions,
  signal?: AbortSignal,
): AsyncGenerator<string, void, void> {
  const url = 'https://api.groq.com/openai/v1/chat/completions';
  const model = opts.model || 'llama-3.1-8b-instant';

  const apiKeys = (opts.apiKeys && opts.apiKeys.length > 0 ? opts.apiKeys : opts.apiKey ? [opts.apiKey] : [])
    .map(k => k.trim())
    .filter(k => k !== '');
  if (apiKeys.length === 0) throw new Error('Groq API key not configured. Add it in Settings > AI Settings.');

  const senderSection = opts.senderInfo ? buildSenderInfoText(opts.senderInfo) : '';
  const isGPTOSSStream = model.includes('gpt-oss');
  const isThinkingModelStream = model.includes('qwen3') || model.includes('deepseek-r1');

  // GPT-OSS: system prompts must be merged into user message (docs: "Avoid system prompts")
  const messages: any[] = [];
  if (!isGPTOSSStream && opts.systemPrompt) {
    messages.push({ role: 'system', content: opts.systemPrompt + senderSection });
  } else if (!isGPTOSSStream && senderSection) {
    messages.push({ role: 'system', content: senderSection });
  }
  if (opts.messages) {
    for (const m of opts.messages) {
      messages.push({ role: m.role, content: m.content });
    }
  }

  const isVisionModel = /vision/i.test(model);
  let userContent: string | any[] = prompt;

  // GPT-OSS: merge system instructions into user message
  if (isGPTOSSStream) {
    const sysInstr = opts.systemPrompt ? opts.systemPrompt + senderSection : senderSection;
    if (sysInstr) {
      userContent = `[System Instructions]\n${sysInstr}\n\n[User Message]\n${userContent}`;
    }
  }

  if (isVisionModel && opts.images && opts.images.length > 0) {
    const contentParts: any[] = [];
    if (opts.imageCaptions) {
      contentParts.push({ type: 'text', text: opts.imageCaptions });
    }
    contentParts.push({ type: 'text', text: typeof userContent === 'string' ? userContent : prompt });
    for (const img of opts.images) {
      contentParts.push({
        type: 'image_url',
        image_url: { url: `data:${img.mime};base64,${img.base64}` },
      });
    }
    userContent = contentParts;
  }
  messages.push({ role: 'user', content: userContent });

  const requestBody = {
    model,
    messages,
    ...(isGPTOSSStream ? { reasoning_effort: opts.reasoningEffort || 'high', top_p: 0.95 } : {}),
    ...(isThinkingModelStream ? { reasoning_format: 'raw' } : {}),
    temperature: isGPTOSSStream
      ? (opts.temperature ?? 0.6)
      : (opts.temperature ?? ACCURATE_TEMPERATURE),
    ...(isGPTOSSStream
      ? { max_completion_tokens: opts.maxTokens || 4096 }
      : { max_tokens: opts.maxTokens || 2048 }),
    stream: true,
  };

  const maxConcurrent = getSettings().groqMaxConcurrent || 2;
  const maxSlots = apiKeys.length * maxConcurrent;
  const keysAttempted413 = new Set<string>();
  let cooldownRetries = 0;
  const MAX_COOLDOWN_RETRIES = 10;

  while (cooldownRetries <= MAX_COOLDOWN_RETRIES) {
    const availableKeys = apiKeys.filter(k => !keysAttempted413.has(k));
    if (availableKeys.length === 0) {
      throw new Error(`Request size is too large for all configured Groq API keys (TPM limit exceeded). Please reduce your context limits or message history size in Settings.`);
    }

    await acquireGroqSlot(maxSlots);

    const selection = await pickGroqKey(availableKeys, maxConcurrent);
    if (!selection) {
      releaseSlot();
      cooldownRetries++;
      const waitMs = Math.min(Math.max(computeBackoffMs(), 2000), 35000);
      console.warn(`[Groq] All keys on cooldown or busy, waiting ${Math.round(waitMs)}ms (attempt ${cooldownRetries}/${MAX_COOLDOWN_RETRIES})...`);
      await new Promise(r => setTimeout(r, waitMs));
      continue;
    }

    const { key: apiKey, idx } = selection;

    let res: Response;
    try {
      res = await groqStreamFetch(apiKey, url, requestBody, signal);
    } catch (e: any) {
      releaseGroqKey(apiKey);
      releaseSlot();
      if (e?.code === 'ENOTFOUND' || e?.code === 'ETIMEDOUT' || e?.code === 'ECONNREFUSED' ||
          String(e?.message || e).includes('ENOTFOUND') || String(e?.message || e).includes('ETIMEDOUT')) {
        throw new Error('Cannot reach Groq API. Check your internet connection.');
      }
      if (String(e?.message || e).includes('abort')) throw new Error('Request aborted');
      throw e;
    }

    if (!res.ok) {
      releaseGroqKey(apiKey);
      releaseSlot();
      const errBody = await res.text().catch(() => '');
      let parsed: any = null;
      try { parsed = JSON.parse(errBody); } catch {}

      // 413 = request payload / TPM too large — this is a per-REQUEST issue, not a per-key
      // issue. All keys share the same org TPM pool. Throw immediately so the caller
      // can trim context, instead of retrying all 6 keys and waiting 10+ minutes.
      const errMsg = String(parsed?.error?.message || '');
      const errCode = String(parsed?.error?.code || '');
      const is413 = res.status === 413 ||
        (errCode === 'rate_limit_exceeded' && errMsg.toLowerCase().includes('request too large')) ||
        (errCode === 'rate_limit_exceeded' && errMsg.toLowerCase().includes('tokens per minute'));
      if (is413) {
        const detail = errMsg || `HTTP ${res.status}`;
        console.warn(`[Groq] Request too large for this model (${detail}). Throwing immediately — no retry.`);
        throw new Error(`Groq request too large (TPM limit): ${detail}. Please reduce context history or use a model with a higher TPM limit.`);
      }

      if (res.status === 429) {
        console.warn(`[Groq] Rate limited (status 429) on key ${idx}, cooling down for ~60s...`);
        markGroqKeyCooldown(apiKey);
        await new Promise(r => setTimeout(r, 1000));
        continue;
      }
      if (parsed?.error?.code === 'model_not_found') {
        throw new Error('Model "' + model + '" is not available on Groq. Try "llama-3.1-8b-instant", "llama-3.3-70b-versatile", "meta-llama/llama-4-scout-17b-16e-instruct", "openai/gpt-oss-120b", or "qwen/qwen3-32b". Update in Settings > AI Settings > Model.');
      }
      throw new Error(`Groq API returned ${res.status}: ${errBody}`);
    }

    if (!res.body) {
      releaseGroqKey(apiKey);
      releaseSlot();
      throw new Error('Groq returned no body');
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let pendingReasoning = '';

    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let sepIdx: number;
        while ((sepIdx = buffer.indexOf('\n\n')) >= 0) {
          const event = buffer.slice(0, sepIdx);
          buffer = buffer.slice(sepIdx + 2);

          const dataLines: string[] = [];
          for (const line of event.split('\n')) {
            if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
          }
          const dataStr = dataLines.join('\n').trim();
          if (!dataStr) continue;
          if (dataStr === '[DONE]') {
            if (pendingReasoning) { yield `<think>${pendingReasoning}</think>`; pendingReasoning = ''; }
            return;
          }
          try {
            const obj = JSON.parse(dataStr);
            const delta = obj?.choices?.[0]?.delta;
            if (delta?.reasoning) {
              pendingReasoning += delta.reasoning;
            }
            const chunk = delta?.content;
            if (chunk) {
              if (pendingReasoning) { yield `<think>${pendingReasoning}</think>`; pendingReasoning = ''; }
              yield chunk;
            }
          } catch {}
        }
      }

      if (pendingReasoning) { yield `<think>${pendingReasoning}</think>`; pendingReasoning = ''; }

      const tail = buffer.trim();
      if (tail) {
        const dataLines: string[] = [];
        for (const line of tail.split('\n')) {
          if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
        }
        const dataStr = dataLines.join('\n').trim();
        if (dataStr && dataStr !== '[DONE]') {
          try {
            const obj = JSON.parse(dataStr);
            const delta = obj?.choices?.[0]?.delta;
            if (delta?.reasoning) {
              pendingReasoning += delta.reasoning;
            }
            const chunk = delta?.content;
            if (chunk) {
              if (pendingReasoning) { yield `<think>${pendingReasoning}</think>`; pendingReasoning = ''; }
              yield chunk;
            }
          } catch {}
        }
      }
    } finally {
      try { reader.releaseLock(); } catch {}
      releaseGroqKey(apiKey);
      releaseSlot();
    }
    return;
  }

  throw new Error('All Groq API keys exhausted due to rate limits. Add more keys or wait.');
}

export async function* queryAIStream(
  prompt: string,
  opts: AIOptions,
  signal?: AbortSignal,
): AsyncGenerator<string, void, void> {
  if (opts.provider === 'ollama') {
    yield* queryOllamaStream(prompt, opts, signal);
  } else if (opts.provider === 'groq') {
    yield* queryGroqStream(prompt, opts, signal);
  } else if (opts.provider === 'cerebras') {
    yield* queryCerebrasStream(prompt, opts, signal);
  } else if (opts.provider === 'llm7') {
    yield* queryLlm7Stream(prompt, opts, signal);
  } else {
    throw new Error('Unknown AI provider: "' + opts.provider + '". Set to "ollama", "groq", "cerebras", or "llm7" in Settings.');
  }
}

export async function queryAIWithSearch(
  prompt: string,
  opts: AIOptions,
): Promise<string> {
  // Include image context in the search prompt if images are present
  let imageContext = '';
  if (opts.imageCaptions) {
    imageContext = `\n\nIMAGE CONTEXT: The user sent an image with this description: ${opts.imageCaptions}`;
  }
  const searchPrompt = (opts.systemPrompt || '') + SEARCH_SYSTEM_PROMPT + imageContext;
  const searchOpts = { ...opts, systemPrompt: searchPrompt };

  const firstResponse = await queryAI(prompt, searchOpts);
  if (!firstResponse) return '';

  const searchQuery = extractSearchQuery(firstResponse);
  if (!searchQuery) return firstResponse;

  console.log(`[AI Search] Detected search request: "${searchQuery}"`);

  let searchResults: SearchResult[];
  try {
    searchResults = await webSearch(searchQuery);
  } catch (e: any) {
    console.error('[AI Search] Search failed:', e.message || e);
    const fallbackPrompt = `I tried to search the web for "${searchQuery}" but the search failed. Please answer the user's original question based on your existing knowledge.\n\nOriginal question: ${prompt}`;
    const fallbackResponse = await queryAI(fallbackPrompt, opts);
    return fallbackResponse || firstResponse;
  }

  console.log(`[AI Search] Got ${searchResults.length} results`);
  const formatted = formatSearchResults(searchResults);

  const secondPrompt = `I searched the web for "${searchQuery}" and got these results:\n\n${formatted}\n\nBased on these search results, answer the user's original question. Cite sources where appropriate.\n\nOriginal question: ${prompt}`;
  const secondResponse = await queryAI(secondPrompt, opts);

  return secondResponse || firstResponse;
}

function buildSenderInfoText(info: SenderInfo): string {
  const lines: string[] = [];
  lines.push(`ABOUT THE PERSON YOU ARE TALKING TO:`);
  lines.push(`Name: ${info.name}`);
  if (info.phoneNumber) lines.push(`Phone: ${info.phoneNumber}`);
  if (info.isGroup) {
    lines.push(`Chat type: Group`);
    if (info.groupName) lines.push(`Group name: ${info.groupName}`);
  } else {
    lines.push(`Chat type: Direct message`);
  }
  lines.push(`JID: ${info.jid}`);
  return `\n\n${lines.join('\n')}\n\nIMPORTANT - How to use their name (${info.name}):
- Use their name SOMETIMES but NOT every message — roughly 1 in 3 replies is ideal.
- Weave it naturally into sentences (e.g. "Great question, ${info.name}!" or "How can I help you today, ${info.name}?"), not always as the opener.
- Some messages should flow without naming them at all — it sounds more natural.
- If they ask "do you know my name?" or similar, you know their name is ${info.name}.`;
}

async function queryOllama(prompt: string, opts: AIOptions): Promise<string> {
  const baseUrl = (opts.ollamaUrl || 'http://localhost:11434').replace(/\/$/, '');
  const url = baseUrl + '/api/chat';
  const model = opts.model || 'qwen2.5:0.5b';

  const senderSection = opts.senderInfo ? buildSenderInfoText(opts.senderInfo) : '';

  const messages: any[] = [];
  if (opts.systemPrompt) {
    messages.push({ role: 'system', content: opts.systemPrompt + senderSection });
  } else if (senderSection) {
    messages.push({ role: 'system', content: senderSection });
  }
  if (opts.messages) {
    for (const m of opts.messages) {
      messages.push({ role: m.role, content: m.content });
    }
  }

  // Build final user message with optional images
  let userContent = prompt;
  const hasImages = !!(opts.images && opts.images.length > 0);
  // Only prepend imageCaptions when the model cannot see the image itself
  // (vision models see the image via the `images` field — adding a caption
  // description is redundant and wastes tokens).
  if (opts.imageCaptions && !hasImages) {
    userContent = `${opts.imageCaptions}\n\n${prompt}`;
  }
  const userMsg: any = { role: 'user', content: userContent };
  if (hasImages) {
    userMsg.images = opts.images!.map(img => img.base64);
  }
  messages.push(userMsg);

  try {
    const res = await axios.post(url, {
      model,
      messages,
      stream: false,
      options: {
        temperature: opts.temperature ?? ACCURATE_TEMPERATURE,
        num_predict: opts.maxTokens || 2048,
      },
    }, { timeout: 60000 });
    return res.data?.message?.content || '';
  } catch (e: any) {
    if (e.code === 'ECONNREFUSED' || e.message?.includes('connect')) {
      throw new Error(`Ollama not running at ${baseUrl}. Start Ollama first or use the "Start Ollama" button in AI Chat.`);
    }
    if (e.response?.status === 404) {
      throw new Error(`Model "${model}" not found. Pull it: "ollama pull ${model}"`);
    }
    throw e;
  }
}

async function queryGroq(prompt: string, opts: AIOptions): Promise<string> {
  const url = 'https://api.groq.com/openai/v1/chat/completions';
  const model = opts.model || 'llama-3.1-8b-instant';

  const apiKeys = (opts.apiKeys && opts.apiKeys.length > 0 ? opts.apiKeys : opts.apiKey ? [opts.apiKey] : [])
    .map(k => k.trim())
    .filter(k => k !== '');
  if (apiKeys.length === 0) throw new Error('Groq API key not configured. Add it in Settings > AI Settings.');

  const senderSection = opts.senderInfo ? buildSenderInfoText(opts.senderInfo) : '';
  const isGPTOSS = model.includes('gpt-oss');

  // GPT-OSS: system prompts must be merged into user message (docs: "Avoid system prompts")
  const messages: any[] = [];
  if (!isGPTOSS && opts.systemPrompt) {
    messages.push({ role: 'system', content: opts.systemPrompt + senderSection });
  } else if (!isGPTOSS && senderSection) {
    messages.push({ role: 'system', content: senderSection });
  }
  if (opts.messages) {
    for (const m of opts.messages) {
      messages.push({ role: m.role, content: m.content });
    }
  }

  // Build user message with optional vision support (Groq vision models)
  const isVisionModel = /vision/i.test(model);
  let userContent: string | any[] = prompt;

  // GPT-OSS: merge system instructions into user message
  if (isGPTOSS) {
    const sysInstr = opts.systemPrompt ? opts.systemPrompt + senderSection : senderSection;
    if (sysInstr) {
      userContent = `[System Instructions]\n${sysInstr}\n\n[User Message]\n${userContent}`;
    }
  }

  if (isVisionModel && opts.images && opts.images.length > 0) {
    const contentParts: any[] = [];
    if (opts.imageCaptions) {
      contentParts.push({ type: 'text', text: opts.imageCaptions });
    }
    contentParts.push({ type: 'text', text: typeof userContent === 'string' ? userContent : prompt });
    for (const img of opts.images) {
      contentParts.push({
        type: 'image_url',
        image_url: { url: `data:${img.mime};base64,${img.base64}` },
      });
    }
    userContent = contentParts;
  }
  messages.push({ role: 'user', content: userContent });

  const maxConcurrent = getSettings().groqMaxConcurrent || 2;
  const maxSlots = apiKeys.length * maxConcurrent;
  const keysAttempted413 = new Set<string>();
  let cooldownRetries = 0;
  const MAX_COOLDOWN_RETRIES = 10;

  while (cooldownRetries <= MAX_COOLDOWN_RETRIES) {
    const availableKeys = apiKeys.filter(k => !keysAttempted413.has(k));
    if (availableKeys.length === 0) {
      throw new Error(`Request size is too large for all configured Groq API keys (TPM limit exceeded). Please reduce your context limits or message history size in Settings.`);
    }

    await acquireGroqSlot(maxSlots);

    const selection = await pickGroqKey(availableKeys, maxConcurrent);
    if (!selection) {
      releaseSlot();
      cooldownRetries++;
      const waitMs = Math.min(Math.max(computeBackoffMs(), 2000), 35000);
      console.warn(`[Groq] All keys on cooldown or busy, waiting ${Math.round(waitMs)}ms (attempt ${cooldownRetries}/${MAX_COOLDOWN_RETRIES})...`);
      await new Promise(r => setTimeout(r, waitMs));
      continue;
    }

    const { key: apiKey, idx } = selection;

    try {
      const isThinkingModel = model.includes('qwen3') || model.includes('deepseek-r1');
      const res = await axios.post(url, {
        model,
        messages,
        ...(isThinkingModel ? { reasoning_format: 'hidden' } : {}),
        ...(isGPTOSS ? { reasoning_effort: opts.reasoningEffort || 'high', top_p: 0.95 } : {}),
        temperature: isGPTOSS
          ? (opts.temperature ?? 0.6)
          : (opts.temperature ?? ACCURATE_TEMPERATURE),
        ...(isGPTOSS
          ? { max_completion_tokens: opts.maxTokens || 4096 }
          : { max_tokens: opts.maxTokens || 2048 }),
      }, {
        headers: { 'Authorization': 'Bearer ' + apiKey, 'Content-Type': 'application/json' },
        timeout: 60000,
        validateStatus: (status) => status < 500,
      });

      if (res.status !== 200) {
        const errMsg = String(res.data?.error?.message || '');
        const errCode = String(res.data?.error?.code || '');
        // 413 / TPM too large — throw immediately, no retry (see queryGroqStream for rationale)
        const is413 = res.status === 413 ||
          (errCode === 'rate_limit_exceeded' && errMsg.toLowerCase().includes('request too large')) ||
          (errCode === 'rate_limit_exceeded' && errMsg.toLowerCase().includes('tokens per minute'));
        if (is413) {
          const detail = errMsg || `HTTP ${res.status}`;
          console.warn(`[Groq] Request too large for this model (${detail}). Throwing immediately — no retry.`);
          throw new Error(`Groq request too large (TPM limit): ${detail}. Please reduce context history or use a model with a higher TPM limit.`);
        }

        if (res.status === 429) {
          console.warn(`[Groq] Rate limited (status 429) on key ${idx}, cooling down for ~60s...`);
          markGroqKeyCooldown(apiKey);
          await new Promise(r => setTimeout(r, 1000));
          continue;
        }
        const errBody = JSON.stringify(res.data);
        if (res.data?.error?.code === 'model_not_found') {
          throw new Error(`Model "${model}" is not available on Groq. Try "llama-3.1-8b-instant", "llama-3.3-70b-versatile", "meta-llama/llama-4-scout-17b-16e-instruct", "openai/gpt-oss-120b", or "qwen/qwen3-32b". Update in Settings > AI Settings > Model.`);
        }
        throw new Error(`Groq API returned ${res.status}: ${errBody}`);
      }

      return res.data?.choices?.[0]?.message?.content || '';
    } catch (e: any) {
      // Re-throw 413/TPM errors immediately — don't retry on other keys
      if (e.message?.includes('Groq request too large')) throw e;

      const is413Error = e.response?.status === 413 ||
        (e.response?.data?.error?.code === 'rate_limit_exceeded' && String(e.response?.data?.error?.message).toLowerCase().includes('request too large')) ||
        (e.response?.data?.error?.code === 'rate_limit_exceeded' && String(e.response?.data?.error?.message).toLowerCase().includes('tokens per minute'));
      if (is413Error) {
        const detail = String(e.response?.data?.error?.message || `HTTP ${e.response?.status}`);
        console.warn(`[Groq] Request too large for this model (${detail}). Throwing immediately — no retry.`);
        throw new Error(`Groq request too large (TPM limit): ${detail}. Please reduce context history or use a model with a higher TPM limit.`);
      }

      const isRateLimitError = e.message?.startsWith('Groq API returned 429') || e.response?.status === 429;
      if (e.message?.startsWith('Groq API returned') && !isRateLimitError) throw e;
      if (isRateLimitError) {
        console.warn(`[Groq] Rate limited on key ${idx}, cooling down for ~60s...`);
        markGroqKeyCooldown(apiKey);
        await new Promise(r => setTimeout(r, 1000));
        continue;
      }
      if (e.response?.status) {
        const errBody = JSON.stringify(e.response.data);
        if (e.response?.data?.error?.code === 'model_not_found') {
          throw new Error(`Model "${opts.model}" is not available on Groq. Try "llama-3.1-8b-instant", "llama-3.3-70b-versatile", "meta-llama/llama-4-scout-17b-16e-instruct", "openai/gpt-oss-120b", or "qwen/qwen3-32b". Update in Settings > AI Settings > Model.`);
        }
        throw new Error(`Groq API returned ${e.response.status}: ${errBody}`);
      }
      if (e.code === 'ECONNREFUSED' || e.message?.includes('connect') || e.message?.includes('ENOTFOUND') || e.message?.includes('ETIMEDOUT')) {
        throw new Error('Cannot reach Groq API. Check your internet connection.');
      }
      throw new Error('Groq request failed: ' + (e.message || 'Unknown error'));
    } finally {
      releaseGroqKey(apiKey);
      releaseSlot();
    }
  }

  throw new Error('All Groq API keys exhausted due to rate limits. Add more keys or wait.');
}

// ─── CEREBRAS PROVIDER ────────────────────────────────────────────

const CEREBRAS_API_BASE = 'https://api.cerebras.ai/v1/chat/completions';

// Cerebras key rotation state
let cerebrasKeyIndex = 0;
const cerebrasKeyCooldowns = new Map<string, number>();
const CEREBRAS_COOLDOWN_MS = 60_000;
let cerebrasKeysHash = '';

function checkCerebrasKeysChanged(): void {
  try {
    const settings = getSettings();
    const hash = JSON.stringify(settings.aiCerebrasApiKeys || []);
    if (hash !== cerebrasKeysHash) {
      if (cerebrasKeysHash !== '') {
        console.log('[Cerebras] API keys changed — resetting rotation state');
        cerebrasKeyIndex = 0;
        cerebrasKeyCooldowns.clear();
      }
      cerebrasKeysHash = hash;
    }
  } catch {}
}

function resolveCerebrasKeys(opts: AIOptions): string[] {
  checkCerebrasKeysChanged();
  const settings = getSettings();
  const settingsKeys = (settings.aiCerebrasApiKeys || []).map(k => k.trim()).filter(k => k !== '');
  // Use opts.apiKey as the primary key if provided, then append any
  // additional keys from settings (authoritative source — some callers
  // pass wrong apiKeys, e.g. Groq keys, for the Cerebras provider).
  if (opts.apiKey) {
    if (settingsKeys.length > 0) {
      const seen = new Set([opts.apiKey]);
      const all = [opts.apiKey];
      for (const k of settingsKeys) {
        if (!seen.has(k)) { seen.add(k); all.push(k); }
      }
      return all;
    }
    return [opts.apiKey];
  }
  if (settingsKeys.length > 0) return settingsKeys;
  return [];
}

function pickCerebrasKey(keys: string[]): { key: string; idx: number } | null {
  if (keys.length === 0) return null;
  const now = Date.now();
  const startIdx = cerebrasKeyIndex % keys.length;
  for (let i = 0; i < keys.length; i++) {
    const idx = (startIdx + i) % keys.length;
    const k = keys[idx];
    const hash = k.slice(0, 8);
    const cooldown = cerebrasKeyCooldowns.get(hash);
    if (cooldown && now < cooldown) continue;
    cerebrasKeyIndex = (idx + 1) % keys.length;
    return { key: k, idx };
  }
  return null;
}

function markCerebrasKeyCooldown(apiKey: string): void {
  cerebrasKeyCooldowns.set(apiKey.slice(0, 8), Date.now() + CEREBRAS_COOLDOWN_MS);
}

async function cerebrasFetch(
  apiKey: string,
  body: any,
  signal?: AbortSignal,
): Promise<Response> {
  return fetch(CEREBRAS_API_BASE, {
    method: 'POST',
    headers: {
      'Authorization': 'Bearer ' + apiKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
    signal,
  });
}

function buildCerebrasMessages(opts: AIOptions, prompt: string): any[] {
  const messages: any[] = [];
  const isGPTOSS = opts.model?.includes('gpt-oss');
  const senderSection = opts.senderInfo ? buildSenderInfoText(opts.senderInfo) : '';

  if (!isGPTOSS && opts.systemPrompt) {
    messages.push({ role: 'system', content: opts.systemPrompt + senderSection });
  } else if (!isGPTOSS && senderSection) {
    messages.push({ role: 'system', content: senderSection });
  }
  if (opts.messages) {
    for (const m of opts.messages) {
      messages.push({ role: m.role, content: m.content });
    }
  }

  let userContent: string | any[] = prompt;
  if (isGPTOSS) {
    const sysInstr = opts.systemPrompt ? opts.systemPrompt + senderSection : senderSection;
    if (sysInstr) {
      userContent = `[System Instructions]\n${sysInstr}\n\n[User Message]\n${userContent}`;
    }
  }

  const isVisionModel = /vision/i.test(opts.model || '');
  if (isVisionModel && opts.images && opts.images.length > 0) {
    const contentParts: any[] = [];
    if (opts.imageCaptions) {
      contentParts.push({ type: 'text', text: opts.imageCaptions });
    }
    contentParts.push({ type: 'text', text: typeof userContent === 'string' ? userContent : prompt });
    for (const img of opts.images) {
      contentParts.push({
        type: 'image_url',
        image_url: { url: `data:${img.mime};base64,${img.base64}` },
      });
    }
    userContent = contentParts;
  }
  messages.push({ role: 'user', content: userContent });
  return messages;
}

function buildCerebrasRequestBody(messages: any[], opts: AIOptions, isStream: boolean): any {
  const isGPTOSS = opts.model?.includes('gpt-oss');
  const isThinkingModel = opts.model?.includes('zai-glm');

  const body: any = {
    model: opts.model || 'gpt-oss-120b',
    messages,
    stream: isStream,
    temperature: isGPTOSS
      ? (opts.temperature ?? 0.6)
      : (opts.temperature ?? ACCURATE_TEMPERATURE),
  };

  if (isGPTOSS) {
    body.reasoning_effort = opts.reasoningEffort || 'high';
    body.top_p = 0.95;
    body.max_completion_tokens = opts.maxTokens || 4096;
  } else if (isThinkingModel) {
    body.reasoning_format = 'raw';
    body.max_tokens = opts.maxTokens || 2048;
  } else {
    body.max_tokens = opts.maxTokens || 2048;
  }

  return body;
}

async function queryCerebras(prompt: string, opts: AIOptions): Promise<string> {
  const keys = resolveCerebrasKeys(opts);
  if (keys.length === 0) throw new Error('Cerebras API key not configured. Add it in Settings > AI Settings.');

  const messages = buildCerebrasMessages(opts, prompt);
  const requestBody = buildCerebrasRequestBody(messages, opts, false);

  const MAX_RETRIES = 5;
  let lastError = '';

  for (let round = 0; round < 3; round++) {
    const selection = pickCerebrasKey(keys);
    if (!selection) {
      await new Promise(r => setTimeout(r, 2000));
      continue;
    }
    const { key: apiKey, idx } = selection;

    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
      let res: Response;
      try {
        res = await cerebrasFetch(apiKey, requestBody);
      } catch (e: any) {
        if (e?.code === 'ENOTFOUND' || e?.code === 'ETIMEDOUT' || e?.code === 'ECONNREFUSED' ||
            String(e?.message || e).includes('ENOTFOUND') || String(e?.message || e).includes('ETIMEDOUT')) {
          throw new Error('Cannot reach Cerebras API. Check your internet connection.');
        }
        lastError = e.message || 'Unknown error';
        break; // move to next key
      }

      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        let parsed: any = null;
        try { parsed = JSON.parse(errBody); } catch {}
        if (parsed?.error?.code === 'model_not_found') {
          throw new Error('Model "' + opts.model + '" is not available on Cerebras. Try "gpt-oss-120b" or "zai-glm-4.7". Update in Settings > AI Settings > Model.');
        }
        if (res.status === 429) {
          markCerebrasKeyCooldown(apiKey);
          if (attempt < MAX_RETRIES) {
            const retryAfter = parseInt(res.headers?.get?.('retry-after') || '10', 10);
            const waitMs = Math.min(retryAfter * 1000, 30000);
            console.warn(`[Cerebras] Rate limited on key #${idx}, retrying in ${Math.round(waitMs)}ms (attempt ${attempt + 1}/${MAX_RETRIES})...`);
            await new Promise(r => setTimeout(r, waitMs));
            continue;
          }
          lastError = `Rate limited on key #${idx}`;
          break; // move to next key
        }
        throw new Error(`Cerebras API returned ${res.status}: ${errBody}`);
      }

      const data = await res.json();
      return data?.choices?.[0]?.message?.content || '';
    }
  }

  throw new Error('Cerebras request failed: ' + (lastError || 'All keys exhausted'));
}

export async function* queryCerebrasStream(
  prompt: string,
  opts: AIOptions,
  signal?: AbortSignal,
): AsyncGenerator<string, void, void> {
  const keys = resolveCerebrasKeys(opts);
  if (keys.length === 0) throw new Error('Cerebras API key not configured. Add it in Settings > AI Settings.');

  const messages = buildCerebrasMessages(opts, prompt);
  const requestBody = buildCerebrasRequestBody(messages, opts, true);

  const MAX_RETRIES = 3;
  let lastError = '';

  for (let round = 0; round < 3; round++) {
    const selection = pickCerebrasKey(keys);
    if (!selection) {
      await new Promise(r => setTimeout(r, 2000));
      continue;
    }
    const { key: apiKey, idx } = selection;

    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
      let res: Response;
      try {
        res = await cerebrasFetch(apiKey, requestBody, signal);
      } catch (e: any) {
        if (e?.code === 'ENOTFOUND' || e?.code === 'ETIMEDOUT' || e?.code === 'ECONNREFUSED' ||
            String(e?.message || e).includes('ENOTFOUND') || String(e?.message || e).includes('ETIMEDOUT')) {
          throw new Error('Cannot reach Cerebras API. Check your internet connection.');
        }
        if (String(e?.message || e).includes('abort')) throw new Error('Request aborted');
        lastError = e.message || 'Unknown error';
        break; // move to next key
      }

      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        let parsed: any = null;
        try { parsed = JSON.parse(errBody); } catch {}
        if (parsed?.error?.code === 'model_not_found') {
          throw new Error('Model "' + opts.model + '" is not available on Cerebras. Try "gpt-oss-120b" or "zai-glm-4.7". Update in Settings > AI Settings > Model.');
        }
        if (res.status === 429) {
          markCerebrasKeyCooldown(apiKey);
          if (attempt < MAX_RETRIES) {
            const retryAfter = parseInt(res.headers?.get?.('retry-after') || '10', 10);
            const waitMs = Math.min(retryAfter * 1000, 30000);
            console.warn(`[Cerebras Stream] Rate limited on key #${idx}, retrying in ${Math.round(waitMs)}ms (attempt ${attempt + 1}/${MAX_RETRIES})...`);
            await new Promise(r => setTimeout(r, waitMs));
            continue;
          }
          lastError = `Rate limited on key #${idx}`;
          break;
        }
        throw new Error(`Cerebras API returned ${res.status}: ${errBody}`);
      }

      if (!res.body) {
        lastError = 'Cerebras returned no body';
        break;
      }

      // --- Stream processing (valid response) ---
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let pendingReasoning = '';

      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          let sepIdx: number;
          while ((sepIdx = buffer.indexOf('\n\n')) >= 0) {
            const event = buffer.slice(0, sepIdx);
            buffer = buffer.slice(sepIdx + 2);

            const dataLines: string[] = [];
            for (const line of event.split('\n')) {
              if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
            }
            const dataStr = dataLines.join('\n').trim();
            if (!dataStr) continue;
            if (dataStr === '[DONE]') {
              if (pendingReasoning) { yield `<think>${pendingReasoning}</think>`; pendingReasoning = ''; }
              return;
            }
            try {
              const obj = JSON.parse(dataStr);
              const delta = obj?.choices?.[0]?.delta;
              if (delta?.reasoning) {
                pendingReasoning += delta.reasoning;
              }
              const chunk = delta?.content;
              if (chunk) {
                if (pendingReasoning) { yield `<think>${pendingReasoning}</think>`; pendingReasoning = ''; }
                yield chunk;
              }
            } catch {}
          }
        }

        if (pendingReasoning) { yield `<think>${pendingReasoning}</think>`; pendingReasoning = ''; }

        const tail = buffer.trim();
        if (tail) {
          const dataLines: string[] = [];
          for (const line of tail.split('\n')) {
            if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
          }
          const dataStr = dataLines.join('\n').trim();
          if (dataStr && dataStr !== '[DONE]') {
            try {
              const obj = JSON.parse(dataStr);
              const delta = obj?.choices?.[0]?.delta;
              if (delta?.reasoning) {
                pendingReasoning += delta.reasoning;
              }
              const chunk = delta?.content;
              if (chunk) {
                if (pendingReasoning) { yield `<think>${pendingReasoning}</think>`; pendingReasoning = ''; }
                yield chunk;
              }
            } catch {}
          }
        }
      } finally {
        try { reader.releaseLock(); } catch {}
      }
      return; // successful stream — exit generator
    }
  }
  throw new Error('Cerebras stream failed: ' + (lastError || 'All keys exhausted'));
}

// ─── LLM7 PROVIDER ─────────────────────────────────────────────

const LLM7_API_BASE = 'https://api.llm7.io/v1/chat/completions';

// LLM7 key rotation state
let llm7KeyIndex = 0;
const llm7KeyCooldowns = new Map<string, number>();
const LLM7_COOLDOWN_MS = 60_000;
let llm7KeysHash = '';

function checkLlm7KeysChanged(): void {
  try {
    const settings = getSettings();
    const hash = JSON.stringify(settings.aiLlm7ApiKeys || []);
    if (hash !== llm7KeysHash) {
      if (llm7KeysHash !== '') {
        console.log('[LLM7] API keys changed — resetting rotation state');
        llm7KeyIndex = 0;
        llm7KeyCooldowns.clear();
      }
      llm7KeysHash = hash;
    }
  } catch {}
}

function resolveLlm7Keys(opts: AIOptions): string[] {
  checkLlm7KeysChanged();
  const settings = getSettings();
  const settingsKeys = (settings.aiLlm7ApiKeys || []).map(k => k.trim()).filter(k => k !== '');
  if (opts.apiKey) {
    if (settingsKeys.length > 0) {
      const seen = new Set([opts.apiKey]);
      const all = [opts.apiKey];
      for (const k of settingsKeys) {
        if (!seen.has(k)) { seen.add(k); all.push(k); }
      }
      return all;
    }
    return [opts.apiKey];
  }
  if (settingsKeys.length > 0) return settingsKeys;
  return [];
}

function pickLlm7Key(keys: string[]): { key: string; idx: number } | null {
  if (keys.length === 0) return null;
  const now = Date.now();
  const startIdx = llm7KeyIndex % keys.length;
  for (let i = 0; i < keys.length; i++) {
    const idx = (startIdx + i) % keys.length;
    const k = keys[idx];
    const hash = k.slice(0, 8);
    const cooldown = llm7KeyCooldowns.get(hash);
    if (cooldown && now < cooldown) continue;
    llm7KeyIndex = (idx + 1) % keys.length;
    return { key: k, idx };
  }
  return null;
}

function markLlm7KeyCooldown(apiKey: string): void {
  llm7KeyCooldowns.set(apiKey.slice(0, 8), Date.now() + LLM7_COOLDOWN_MS);
}

async function llm7Fetch(
  apiKey: string,
  body: any,
  signal?: AbortSignal,
): Promise<Response> {
  return fetch(LLM7_API_BASE, {
    method: 'POST',
    headers: {
      'Authorization': 'Bearer ' + apiKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
    signal,
  });
}

function buildLlm7Messages(opts: AIOptions, prompt: string): any[] {
  const messages: any[] = [];
  const senderSection = opts.senderInfo ? buildSenderInfoText(opts.senderInfo) : '';

  if (opts.systemPrompt) {
    messages.push({ role: 'system', content: opts.systemPrompt + senderSection });
  } else if (senderSection) {
    messages.push({ role: 'system', content: senderSection });
  }
  if (opts.messages) {
    for (const m of opts.messages) {
      messages.push({ role: m.role, content: m.content });
    }
  }

  let userContent: string | any[] = prompt;

  const isVisionModel = /vision/i.test(opts.model || '');
  if (isVisionModel && opts.images && opts.images.length > 0) {
    const contentParts: any[] = [];
    if (opts.imageCaptions) {
      contentParts.push({ type: 'text', text: opts.imageCaptions });
    }
    contentParts.push({ type: 'text', text: typeof userContent === 'string' ? userContent : prompt });
    for (const img of opts.images) {
      contentParts.push({
        type: 'image_url',
        image_url: { url: `data:${img.mime};base64,${img.base64}` },
      });
    }
    userContent = contentParts;
  }
  messages.push({ role: 'user', content: userContent });
  return messages;
}

function buildLlm7RequestBody(messages: any[], opts: AIOptions, isStream: boolean): any {
  const body: any = {
    model: opts.model || 'default',
    messages,
    stream: isStream,
    temperature: opts.temperature ?? ACCURATE_TEMPERATURE,
  };

  body.max_tokens = opts.maxTokens || 4096;

  return body;
}

async function queryLlm7(prompt: string, opts: AIOptions): Promise<string> {
  const keys = resolveLlm7Keys(opts);
  // LLM7 can work without a key (anonymous), but using a token is recommended
  if (keys.length === 0 && !opts.apiKey) {
    // Anonymous call — use "unused" as placeholder key
    keys.push('unused');
  }

  const messages = buildLlm7Messages(opts, prompt);
  const requestBody = buildLlm7RequestBody(messages, opts, false);

  const MAX_RETRIES = 5;
  let lastError = '';

  for (let round = 0; round < 3; round++) {
    const selection = pickLlm7Key(keys);
    if (!selection) {
      await new Promise(r => setTimeout(r, 2000));
      continue;
    }
    const { key: apiKey, idx } = selection;

    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
      let res: Response;
      try {
        res = await llm7Fetch(apiKey, requestBody);
      } catch (e: any) {
        if (e?.code === 'ENOTFOUND' || e?.code === 'ETIMEDOUT' || e?.code === 'ECONNREFUSED' ||
            String(e?.message || e).includes('ENOTFOUND') || String(e?.message || e).includes('ETIMEDOUT')) {
          throw new Error('Cannot reach LLM7 API. Check your internet connection.');
        }
        lastError = e.message || 'Unknown error';
        break;
      }

      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        let parsed: any = null;
        try { parsed = JSON.parse(errBody); } catch {}
        if (parsed?.error?.code === 'model_not_found') {
          throw new Error('Model "' + opts.model + '" is not available on LLM7. Try "default", "fast", "pro", or check https://api.llm7.io/v1/models for available models. Update in Settings > AI Settings > Model.');
        }
        if (res.status === 429) {
          markLlm7KeyCooldown(apiKey);
          if (attempt < MAX_RETRIES) {
            const retryAfter = parseInt(res.headers?.get?.('retry-after') || '10', 10);
            const waitMs = Math.min(retryAfter * 1000, 30000);
            console.warn(`[LLM7] Rate limited on key #${idx}, retrying in ${Math.round(waitMs)}ms (attempt ${attempt + 1}/${MAX_RETRIES})...`);
            await new Promise(r => setTimeout(r, waitMs));
            continue;
          }
          lastError = `Rate limited on key #${idx}`;
          break;
        }
        throw new Error(`LLM7 API returned ${res.status}: ${errBody}`);
      }

      const data = await res.json();
      return data?.choices?.[0]?.message?.content || '';
    }
  }

  throw new Error('LLM7 request failed: ' + (lastError || 'All keys exhausted'));
}

export async function* queryLlm7Stream(
  prompt: string,
  opts: AIOptions,
  signal?: AbortSignal,
): AsyncGenerator<string, void, void> {
  const keys = resolveLlm7Keys(opts);
  if (keys.length === 0 && !opts.apiKey) {
    keys.push('unused');
  }

  const messages = buildLlm7Messages(opts, prompt);
  const requestBody = buildLlm7RequestBody(messages, opts, true);

  const MAX_RETRIES = 3;
  let lastError = '';

  for (let round = 0; round < 3; round++) {
    const selection = pickLlm7Key(keys);
    if (!selection) {
      await new Promise(r => setTimeout(r, 2000));
      continue;
    }
    const { key: apiKey, idx } = selection;

    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
      let res: Response;
      try {
        res = await llm7Fetch(apiKey, requestBody, signal);
      } catch (e: any) {
        if (e?.code === 'ENOTFOUND' || e?.code === 'ETIMEDOUT' || e?.code === 'ECONNREFUSED' ||
            String(e?.message || e).includes('ENOTFOUND') || String(e?.message || e).includes('ETIMEDOUT')) {
          throw new Error('Cannot reach LLM7 API. Check your internet connection.');
        }
        if (String(e?.message || e).includes('abort')) throw new Error('Request aborted');
        lastError = e.message || 'Unknown error';
        break;
      }

      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        let parsed: any = null;
        try { parsed = JSON.parse(errBody); } catch {}
        if (parsed?.error?.code === 'model_not_found') {
          throw new Error('Model "' + opts.model + '" is not available on LLM7. Try "default", "fast", "pro", or check https://api.llm7.io/v1/models for available models. Update in Settings > AI Settings > Model.');
        }
        if (res.status === 429) {
          markLlm7KeyCooldown(apiKey);
          if (attempt < MAX_RETRIES) {
            const retryAfter = parseInt(res.headers?.get?.('retry-after') || '10', 10);
            const waitMs = Math.min(retryAfter * 1000, 30000);
            console.warn(`[LLM7 Stream] Rate limited on key #${idx}, retrying in ${Math.round(waitMs)}ms (attempt ${attempt + 1}/${MAX_RETRIES})...`);
            await new Promise(r => setTimeout(r, waitMs));
            continue;
          }
          lastError = `Rate limited on key #${idx}`;
          break;
        }
        throw new Error(`LLM7 API returned ${res.status}: ${errBody}`);
      }

      if (!res.body) {
        lastError = 'LLM7 returned no body';
        break;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let pendingReasoning = '';

      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          let sepIdx: number;
          while ((sepIdx = buffer.indexOf('\n\n')) >= 0) {
            const event = buffer.slice(0, sepIdx);
            buffer = buffer.slice(sepIdx + 2);

            const dataLines: string[] = [];
            for (const line of event.split('\n')) {
              if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
            }
            const dataStr = dataLines.join('\n').trim();
            if (!dataStr) continue;
            if (dataStr === '[DONE]') {
              if (pendingReasoning) { yield `<think>${pendingReasoning}</think>`; pendingReasoning = ''; }
              return;
            }
            try {
              const obj = JSON.parse(dataStr);
              const delta = obj?.choices?.[0]?.delta;
              if (delta?.reasoning) {
                pendingReasoning += delta.reasoning;
              }
              const chunk = delta?.content;
              if (chunk) {
                if (pendingReasoning) { yield `<think>${pendingReasoning}</think>`; pendingReasoning = ''; }
                yield chunk;
              }
            } catch {}
          }
        }

        if (pendingReasoning) { yield `<think>${pendingReasoning}</think>`; pendingReasoning = ''; }

        const tail = buffer.trim();
        if (tail) {
          const dataLines: string[] = [];
          for (const line of tail.split('\n')) {
            if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
          }
          const dataStr = dataLines.join('\n').trim();
          if (dataStr && dataStr !== '[DONE]') {
            try {
              const obj = JSON.parse(dataStr);
              const delta = obj?.choices?.[0]?.delta;
              if (delta?.reasoning) {
                pendingReasoning += delta.reasoning;
              }
              const chunk = delta?.content;
              if (chunk) {
                if (pendingReasoning) { yield `<think>${pendingReasoning}</think>`; pendingReasoning = ''; }
                yield chunk;
              }
            } catch {}
          }
        }
      } finally {
        try { reader.releaseLock(); } catch {}
      }
      return;
    }
  }
  throw new Error('LLM7 stream failed: ' + (lastError || 'All keys exhausted'));
}
