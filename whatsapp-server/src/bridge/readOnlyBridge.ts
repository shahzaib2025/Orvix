import type { Application, Request, Response } from 'express';
import * as db from '../store/db';
import * as userProfile from '../store/userProfile';
import * as writingStyle from '../store/writingStyle';
import * as contactNames from '../store/contactNames';
import { allModes } from '../modes';

const PREFIX = '/api/bridge/v1';

function enabled(): boolean {
  return process.env.ORVIX_WHATSAPP_BRIDGE_ENABLED === 'true';
}

function token(): string {
  return (process.env.ORVIX_WHATSAPP_BRIDGE_TOKEN || '').trim();
}

function isWhatsAppConnected(whatsapp: any): boolean {
  // A Baileys socket object can remain allocated briefly after the session has
  // disconnected. The status field is the authoritative connection state.
  return whatsapp?.status === 'connected' && Boolean(whatsapp?.sock);
}

function authorized(req: Request): boolean {
  const configured = token();
  if (!configured) return false;
  const auth = String(req.headers.authorization || '');
  const supplied = auth.startsWith('Bearer ')
    ? auth.slice('Bearer '.length).trim()
    : String(req.headers['x-orvix-bridge-token'] || '').trim();
  return supplied.length > 0 && supplied === configured;
}

function guard(req: Request, res: Response): boolean {
  if (!enabled()) {
    res.status(503).json({ success: false, error: 'whatsapp_bridge_disabled' });
    return false;
  }
  if (!authorized(req)) {
    res.status(401).json({ success: false, error: 'bridge_unauthorized' });
    return false;
  }
  return true;
}

function textOf(message: any): string {
  const value = message?.message || {};
  return value.conversation
    || value.extendedTextMessage?.text
    || value.imageMessage?.caption
    || value.videoMessage?.caption
    || '';
}

function mediaTypeOf(message: any): string | null {
  const value = message?.message || {};
  if (value.imageMessage) return 'image';
  if (value.videoMessage) return 'video';
  if (value.audioMessage) return 'audio';
  if (value.documentMessage) return 'document';
  if (value.stickerMessage) return 'sticker';
  return null;
}

function phoneNumberFromValue(value: unknown): string {
  const text = String(value || '').trim();
  if (!text || text.includes('@lid')) return '';
  if (text.includes('@')) {
    const [local, host] = text.split('@');
    if (host !== 's.whatsapp.net' && host !== 'c.us') return '';
    return local.replace(/\D/g, '');
  }
  const digits = text.replace(/\D/g, '');
  return digits.length >= 5 ? digits : '';
}

function isDisplayableName(value: unknown): value is string {
  const text = String(value || '').trim();
  return Boolean(text) && !text.includes('@lid') && !/^lid[:\d]/i.test(text);
}

function resolvePublicJid(whatsapp: any, value: unknown, phoneNumber = ''): string | null {
  const phone = phoneNumberFromValue(phoneNumber);
  if (phone) return `${phone}@s.whatsapp.net`;
  const raw = String(value || '').trim();
  if (!raw) return null;
  const resolved = typeof whatsapp?.resolveJid === 'function' ? whatsapp.resolveJid(raw) : raw;
  return resolved && !String(resolved).endsWith('@lid') ? String(resolved) : null;
}

function publicContact(contact: any, whatsapp: any): any {
  const phoneNumber = phoneNumberFromValue(contact?.phoneNumber)
    || phoneNumberFromValue(contact?.jid)
    || phoneNumberFromValue(contact?.id);
  const jid = resolvePublicJid(whatsapp, contact?.jid || contact?.id, phoneNumber);
  const name = [contact?.name, contact?.notify, contact?.verifiedName, contact?.pushName, contact?.displayName]
    .find(isDisplayableName) || phoneNumber || 'Unknown contact';
  return { jid, id: jid, name, displayName: name, phoneNumber };
}

function publicChat(chat: any, whatsapp: any): any {
  const phoneNumber = phoneNumberFromValue(chat?.phoneNumber) || phoneNumberFromValue(chat?.jid) || phoneNumberFromValue(chat?.id);
  const jid = resolvePublicJid(whatsapp, chat?.jid || chat?.id, phoneNumber);
  const name = [chat?.name, chat?.subject, chat?.notify, chat?.displayName]
    .find(isDisplayableName) || phoneNumber || 'Unknown contact';
  const conversationTimestamp = Number(chat?.conversationTimestamp || 0);
  return {
    jid,
    id: jid,
    name,
    displayName: name,
    phoneNumber,
    unreadCount: Number(chat?.unreadCount || 0),
    archived: Boolean(chat?.archived),
    conversationTimestamp,
    lastMessage: String(chat?.lastMessage || ''),
    lastMessageTimestamp: conversationTimestamp,
    isGroup: String(jid || '').endsWith('@g.us'),
  };
}

function publicGroup(group: any): Record<string, unknown> {
  const jid = String(group?.jid || group?.id || '').trim() || null;
  const name = [group?.name, group?.subject, group?.notify].find(isDisplayableName) || jid || 'Unnamed group';
  const participants = Array.isArray(group?.participants) ? group.participants : [];
  return {
    jid,
    id: jid,
    name,
    subject: String(group?.subject || name),
    participantCount: participants.length,
  };
}

function messageChatMetadata(whatsapp: any, jid: string | null): Record<string, unknown> {
  const canonicalJid = String(jid || '');
  const chats = Array.isArray(whatsapp?.chats) ? whatsapp.chats : [];
  const chat = chats.find((entry: any) => {
    const entryJid = String(entry?.jid || entry?.id || '');
    return entryJid === canonicalJid
      || (typeof whatsapp?.resolveJid === 'function' && whatsapp.resolveJid(entryJid) === canonicalJid);
  });
  const name = [chat?.name, chat?.subject, chat?.notify, chat?.displayName].find(isDisplayableName) || null;
  return { chatName: name, isGroup: canonicalJid.endsWith('@g.us') };
}

function sanitizeMessage(message: any, whatsapp?: any): any {
  const phoneNumber = phoneNumberFromValue(message?.key?.remoteJid);
  const jid = resolvePublicJid(whatsapp, message?.key?.remoteJid, phoneNumber);
  const participant = resolvePublicJid(whatsapp, message?.key?.participant);
  return {
    id: message?.key?.id || null,
    jid,
    participant,
    phoneNumber,
    fromMe: message?.key?.fromMe === true,
    pushName: message?.pushName || null,
    text: textOf(message),
    mediaType: mediaTypeOf(message),
    timestamp: Number(message?.messageTimestamp || 0),
  };
}

function safeLimit(value: unknown, fallback: number, max: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(1, Math.min(Math.floor(parsed), max)) : fallback;
}

function safeOffset(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(0, Math.min(Math.floor(parsed), 100000)) : 0;
}

type SettingDefinition = {
  label: string;
  description: string;
  type: string;
  options?: string[];
};

const SETTING_DEFINITIONS: Record<string, SettingDefinition> = {
  theme: { label: 'Theme', description: 'Visual theme used by the WhatsApp desktop interface.', type: 'enum', options: ['system', 'light', 'dark'] },
  desktopNotifications: { label: 'Desktop notifications', description: 'Whether the desktop UI shows notifications for new WhatsApp messages.', type: 'boolean' },
  aiPillEnabled: { label: 'AI status pill', description: 'Whether the desktop UI shows the AI activity indicator.', type: 'boolean' },
  botName: { label: 'Bot name', description: 'Display name used by the WhatsApp helper.', type: 'string' },
  globalMode: { label: 'Global mode', description: 'Master behavior switch for the helper.', type: 'enum', options: ['active', 'silent'] },
  workingHours: { label: 'Working hours', description: 'Time window in which automated behavior is allowed.', type: 'time-range' },
  workingDays: { label: 'Working days', description: 'Days when automated behavior is allowed (0 Sunday through 6 Saturday).', type: 'number[]' },
  defaultReply: { label: 'Default reply', description: 'Fallback text used when a rule needs a default response.', type: 'string' },
  replyDelay: { label: 'Reply delay', description: 'Base delay before an automated reply, in seconds.', type: 'number' },
  filterUnknown: { label: 'Filter unknown contacts', description: 'Whether contacts not known to the account should be filtered.', type: 'boolean' },
  notifyJid: { label: 'Notification chat', description: 'WhatsApp JID used for helper notifications.', type: 'jid' },
  aiProvider: { label: 'AI provider', description: 'AI service used by the WhatsApp helper for generated replies.', type: 'enum', options: ['ollama', 'groq', 'cerebras', 'llm7'] },
  aiModel: { label: 'AI model', description: 'Selected model for the active AI provider.', type: 'string' },
  llm7Model: { label: 'LLM7 model', description: 'Selected LLM7 model when LLM7 is active.', type: 'string' },
  aiOllamaUrl: { label: 'Ollama URL', description: 'Local Ollama server URL used by the helper.', type: 'url' },
  aiSystemPrompt: { label: 'AI system prompt', description: 'Additional instructions applied to generated replies.', type: 'multiline-string' },
  aiPersonalityMode: { label: 'AI personality', description: 'Personality selected for generated replies.', type: 'enum', options: ['assistant', 'friend', 'clone'] },
  contextMode: { label: 'Context mode', description: 'Conversation context size preset.', type: 'enum', options: ['small', 'medium', 'long'] },
  contextMessages: { label: 'Context messages', description: 'Maximum recent messages included in context.', type: 'number' },
  contextWordLimit: { label: 'Context word limit', description: 'Maximum words included in context.', type: 'number' },
  contextTokenLimit: { label: 'Context token limit', description: 'Maximum tokens included in context.', type: 'number' },
  memoryContextLimit: { label: 'Memory context limit', description: 'Maximum archived-memory context included in a reply.', type: 'number' },
  selfChatTest: { label: 'Self-chat test', description: 'Whether self-chat testing is enabled.', type: 'boolean' },
  typingSpeed: { label: 'Typing speed', description: 'Typing simulation speed for automated replies.', type: 'enum', options: ['slow', 'normal', 'fast'] },
  delayMode: { label: 'Delay mode', description: 'Whether reply delay is fixed or randomized.', type: 'enum', options: ['random', 'fixed'] },
  delayMin: { label: 'Minimum delay', description: 'Minimum randomized reply delay, in seconds.', type: 'number' },
  delayMax: { label: 'Maximum delay', description: 'Maximum randomized reply delay, in seconds.', type: 'number' },
  enableTypingEffect: { label: 'Typing effect', description: 'Whether the helper shows a typing indicator before replies.', type: 'boolean' },
  disableAiWarmup: { label: 'Disable AI warmup', description: 'Whether anti-ban warmup and rate-limit delays are bypassed.', type: 'boolean' },
  groqMaxConcurrent: { label: 'Groq concurrency', description: 'Maximum concurrent requests per Groq API key.', type: 'number' },
  sellerContextMessages: { label: 'Seller context messages', description: 'Raw messages retained for seller-mode context.', type: 'number' },
};

const SECRET_SETTING_KEYS = new Set([
  'aiApiKey', 'aiApiKeys', 'aiCerebrasApiKey', 'aiCerebrasApiKeys', 'aiLlm7ApiKey', 'aiLlm7ApiKeys',
]);

const INTERNAL_SETTING_KEYS = new Set(['uiPreferencesMigrated']);

function sanitizedSettings(settings: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(settings).filter(([key]) => !INTERNAL_SETTING_KEYS.has(key)).map(([key, value]) => {
    if (!SECRET_SETTING_KEYS.has(key)) return [key, value];
    const values = Array.isArray(value) ? value : [value];
    const configuredValues = values.filter((entry) => typeof entry === 'string' && entry.trim().length > 0);
    return [key, { configured: configuredValues.length > 0, count: configuredValues.length }];
  }));
}

function settingFields(settings: Record<string, unknown>): Array<Record<string, unknown>> {
  const keys = Array.from(new Set([...Object.keys(SETTING_DEFINITIONS), ...Object.keys(settings)])).filter((key) => !INTERNAL_SETTING_KEYS.has(key));
  return keys.map((key) => {
    const definition = SETTING_DEFINITIONS[key] || {
      label: key.replace(/([A-Z])/g, ' $1').replace(/^./, (value) => value.toUpperCase()),
      description: 'Stored WhatsApp helper setting.',
      type: Array.isArray(settings[key]) ? 'array' : typeof settings[key],
    };
    return { key, ...definition, selected: sanitizedSettings({ [key]: settings[key] })[key] };
  });
}

type SettingsCatalogField = {
  key: string;
  label: string;
  description: string;
  type: string;
  options?: string[];
  optionDetails?: Array<Record<string, unknown>>;
  current: unknown;
  currentAvailable: boolean;
  source: 'helper' | 'client-local' | 'diagnostic' | 'action';
  backingKey?: string;
  visibleWhen?: Record<string, unknown>;
  aiAccess: { canInspect: true; canConfigure: true; canExecute: false };
};

type SettingsCatalogSection = {
  id: string;
  title: string;
  description: string;
  managementPage: string;
  readOnlyForAI: true;
  fields: SettingsCatalogField[];
};

const SETTINGS_CATALOG_VERSION = 1;

const SETTINGS_AI_ACCESS = {
  canInspect: true as const,
  canConfigure: true as const,
  canExecute: false as const,
};

const PROVIDER_MODEL_OPTIONS = [
  { provider: 'ollama', options: ['Any installed Ollama model; current value is reported.'] },
  { provider: 'groq', options: ['llama-3.1-8b-instant', 'llama-3.3-70b-versatile', 'meta-llama/llama-4-scout-17b-16e-instruct', 'openai/gpt-oss-120b', 'qwen/qwen3-32b'] },
  { provider: 'cerebras', options: ['gpt-oss-120b', 'zai-glm-4.7'] },
  { provider: 'llm7', options: ['default', 'fast', 'pro', 'Specific model IDs returned by the LLM7 model endpoint.'] },
];

function catalogField(
  settings: Record<string, unknown>,
  definition: Omit<SettingsCatalogField, 'current' | 'currentAvailable' | 'source' | 'aiAccess'> & { backingKey?: string },
  options: { source?: SettingsCatalogField['source']; current?: unknown; currentAvailable?: boolean } = {},
): SettingsCatalogField {
  const backingKey = definition.backingKey || definition.key;
  const hasCurrent = Object.prototype.hasOwnProperty.call(options, 'current');
  return {
    ...definition,
    current: hasCurrent ? options.current : sanitizedSettings({ [backingKey]: settings[backingKey] })[backingKey],
    currentAvailable: options.currentAvailable ?? !hasCurrent,
    source: options.source || 'helper',
    aiAccess: SETTINGS_AI_ACCESS,
  };
}

function settingsCatalog(settings: Record<string, unknown>): SettingsCatalogSection[] {
  const field = (
    definition: Omit<SettingsCatalogField, 'current' | 'currentAvailable' | 'source' | 'aiAccess'> & { backingKey?: string },
    options?: Parameters<typeof catalogField>[2],
  ) => catalogField(settings, definition, options);

  return [
    {
      id: 'appearance',
      title: 'Appearance',
      description: 'Visual appearance choices for the Orvix WhatsApp desktop interface.',
      managementPage: '/settings',
      readOnlyForAI: true,
      fields: [
        field({ key: 'theme', label: 'Theme', description: 'Interface color theme.', type: 'enum', options: ['system', 'light', 'dark'] }),
      ],
    },
    {
      id: 'notifications-ai-status',
      title: 'Notifications & AI Status',
      description: 'Desktop notification, AI activity indicator, and self-chat verification controls.',
      managementPage: '/settings',
      readOnlyForAI: true,
      fields: [
        field({ key: 'desktopNotifications', label: 'Desktop notifications', description: 'Show an operating-system notification when a new WhatsApp message arrives.', type: 'boolean' }),
        field({ key: 'aiPillEnabled', label: 'AI status pill', description: 'Show when the AI is thinking, typing, or replying.', type: 'boolean' }),
        field({ key: 'selfChatTest', label: 'Self-chat test mode', description: 'Route self-chat messages through the bot for testing.', type: 'boolean' }),
        field({ key: 'sendTestNotification', label: 'Send test notification', description: 'One-time UI action used to verify desktop notifications.', type: 'action', options: ['send'] }, { current: null, currentAvailable: false, source: 'action' }),
      ],
    },
    {
      id: 'general',
      title: 'General',
      description: 'Basic identity and fallback reply behavior for the helper.',
      managementPage: '/settings',
      readOnlyForAI: true,
      fields: [
        field({ key: 'botName', label: 'Bot name', description: 'Display name used by the WhatsApp helper.', type: 'string' }),
        field({ key: 'defaultReply', label: 'Default reply', description: 'Fallback text used when no specific rule matches.', type: 'multiline-string' }),
      ],
    },
    {
      id: 'reply-timing',
      title: 'Reply Timing',
      description: 'Reply delay, typing simulation, and anti-ban timing behavior.',
      managementPage: '/settings',
      readOnlyForAI: true,
      fields: [
        field({ key: 'instantAiReplies', label: 'Instant AI replies', description: 'Bypasses AI warm-up and safety delays when enabled.', type: 'boolean', backingKey: 'disableAiWarmup' }),
        field({ key: 'delayMode', label: 'Delay mode', description: 'Use a fixed delay or a randomized delay before replies.', type: 'enum', options: ['random', 'fixed'] }),
        field({ key: 'delayMin', label: 'Minimum delay', description: 'Minimum randomized reply delay, in seconds.', type: 'number' }),
        field({ key: 'delayMax', label: 'Maximum delay', description: 'Maximum randomized reply delay, in seconds.', type: 'number' }),
        field({ key: 'replyDelay', label: 'Fixed delay', description: 'Fixed reply delay, in seconds, when fixed delay mode is selected.', type: 'number' }),
        field({ key: 'typingSpeed', label: 'Typing speed', description: 'Per-word typing simulation speed.', type: 'enum', options: ['slow', 'normal', 'fast'] }),
        field({ key: 'enableTypingEffect', label: 'Per-word typing delay', description: 'Add a typing delay based on the number of words in the reply.', type: 'boolean' }),
      ],
    },
    {
      id: 'working-hours',
      title: 'Working Hours',
      description: 'The time window and days in which automated behavior is allowed.',
      managementPage: '/settings',
      readOnlyForAI: true,
      fields: [
        field({ key: 'workingHours', label: 'Working hours', description: 'Daily start and end time for automated behavior.', type: 'time-range' }),
        field({ key: 'workingDays', label: 'Working days', description: 'Selected days; 0 is Sunday and 6 is Saturday.', type: 'number[]', optionDetails: [{ value: 0, label: 'Sunday' }, { value: 1, label: 'Monday' }, { value: 2, label: 'Tuesday' }, { value: 3, label: 'Wednesday' }, { value: 4, label: 'Thursday' }, { value: 5, label: 'Friday' }, { value: 6, label: 'Saturday' }] }),
      ],
    },
    {
      id: 'privacy-filtering',
      title: 'Privacy & Filtering',
      description: 'Controls which incoming contacts are eligible for automated replies.',
      managementPage: '/settings',
      readOnlyForAI: true,
      fields: [
        field({ key: 'filterUnknown', label: 'Filter unknown numbers', description: 'Only reply to contacts in the account address book when enabled.', type: 'boolean' }),
        field({ key: 'notifyJid', label: 'Notification chat', description: 'WhatsApp JID used for helper notifications.', type: 'jid' }),
      ],
    },
    {
      id: 'ai-settings',
      title: 'AI Settings',
      description: 'AI provider, model, credentials status, prompts, and provider-specific controls.',
      managementPage: '/settings',
      readOnlyForAI: true,
      fields: [
        field({ key: 'aiProvider', label: 'AI provider', description: 'AI service used for generated replies.', type: 'enum', options: ['ollama', 'groq', 'cerebras', 'llm7'] }),
        field({ key: 'aiOllamaUrl', label: 'Ollama URL', description: 'Local Ollama server URL.', type: 'url', visibleWhen: { aiProvider: 'ollama' } }),
        field({ key: 'aiModel', label: 'Provider model', description: 'Selected model for the active provider.', type: 'provider-model', optionDetails: PROVIDER_MODEL_OPTIONS as Array<Record<string, unknown>> }),
        field({ key: 'aiApiKeys', label: 'Groq API keys', description: 'Configured Groq key count; secret values are never exposed through the bridge.', type: 'secret-list', visibleWhen: { aiProvider: 'groq' } }),
        field({ key: 'groqMaxConcurrent', label: 'Groq concurrency', description: 'Maximum concurrent requests per Groq API key.', type: 'number', options: ['1', '2', '3', '4'], visibleWhen: { aiProvider: 'groq' } }),
        field({ key: 'aiCerebrasApiKeys', label: 'Cerebras API keys', description: 'Configured Cerebras key count; secret values are never exposed through the bridge.', type: 'secret-list', visibleWhen: { aiProvider: 'cerebras' } }),
        field({ key: 'cerebrasReasoningEffort', label: 'Cerebras reasoning effort', description: 'Reasoning depth for supported Cerebras models.', type: 'enum', options: ['low', 'medium', 'high'], visibleWhen: { aiProvider: 'cerebras' } }),
        field({ key: 'aiLlm7ApiKeys', label: 'LLM7 API keys', description: 'Configured LLM7 key count; secret values are never exposed through the bridge.', type: 'secret-list', visibleWhen: { aiProvider: 'llm7' } }),
        field({ key: 'llm7Model', label: 'LLM7 model selector', description: 'Smart selector or specific model used by LLM7.', type: 'enum', options: ['default', 'fast', 'pro', 'specific model ID'], visibleWhen: { aiProvider: 'llm7' } }),
        field({ key: 'aiSystemPrompt', label: 'System prompt', description: 'Additional instructions applied to generated replies.', type: 'multiline-string' }),
        field({ key: 'testApiConnection', label: 'Test API connection', description: 'One-time UI action that tests the selected provider.', type: 'action', options: ['test'] }, { current: null, currentAvailable: false, source: 'action' }),
        field({ key: 'ollamaServerStatus', label: 'Ollama server status', description: 'Live diagnostic shown in the WhatsApp Settings UI.', type: 'status' }, { current: null, currentAvailable: false, source: 'diagnostic' }),
      ],
    },
    {
      id: 'context-limit',
      title: 'Context Limit',
      description: 'How much conversation and memory context is sent to the AI.',
      managementPage: '/settings',
      readOnlyForAI: true,
      fields: [
        field({ key: 'contextMode', label: 'Context preset', description: 'Conversation context size preset.', type: 'enum', options: ['small', 'medium', 'long'], optionDetails: [
          { value: 'small', label: 'Small Text', messages: 5, words: 200, tokens: 512 },
          { value: 'medium', label: 'Medium Text', messages: 15, words: 500, tokens: 1024 },
          { value: 'long', label: 'Long Text', messages: 30, words: 1500, tokens: 2048 },
        ] }),
        field({ key: 'contextMessages', label: 'Messages', description: 'Maximum recent messages included in context.', type: 'number' }),
        field({ key: 'contextWordLimit', label: 'Word limit', description: 'Maximum words included from each context message.', type: 'number' }),
        field({ key: 'contextTokenLimit', label: 'Maximum tokens', description: 'Maximum AI response/context token budget.', type: 'number' }),
        field({ key: 'memoryContextLimit', label: 'Memory context limit', description: 'Maximum archived-memory context included in a reply; zero means the default behavior.', type: 'number' }),
      ],
    },
    {
      id: 'ai-personality-mode',
      title: 'AI Personality Mode',
      description: 'The communication style used by generated replies.',
      managementPage: '/settings',
      readOnlyForAI: true,
      fields: [
        field({ key: 'aiPersonalityMode', label: 'Personality mode', description: 'Selected style for generated replies.', type: 'enum', options: ['assistant', 'friend', 'clone'], optionDetails: [
          { value: 'assistant', label: 'Assistant', description: 'Professional, helpful, and concise.' },
          { value: 'friend', label: 'Friend', description: 'Casual, warm, and playful.' },
          { value: 'clone', label: 'Clone (Being Me)', description: 'Uses the configured profile and writing style to imitate the user.' },
        ] }),
      ],
    },
  ];
}

const MUTABLE_SETTING_KEYS = new Set([
  'theme', 'desktopNotifications', 'aiPillEnabled',
  'botName', 'globalMode', 'workingHours', 'workingDays', 'defaultReply', 'replyDelay',
  'filterUnknown', 'notifyJid', 'aiProvider', 'aiApiKey', 'aiApiKeys',
  'aiCerebrasApiKey', 'aiCerebrasApiKeys', 'cerebrasReasoningEffort',
  'aiLlm7ApiKey', 'aiLlm7ApiKeys', 'llm7Model', 'aiModel', 'aiOllamaUrl', 'aiSystemPrompt',
  'aiPersonalityMode', 'contextMode', 'contextMessages', 'contextWordLimit', 'contextTokenLimit',
  'memoryContextLimit', 'selfChatTest', 'typingSpeed', 'delayMode', 'delayMin', 'delayMax',
  'enableTypingEffect', 'disableAiWarmup', 'groqMaxConcurrent', 'sellerContextMessages',
]);

const SECRET_MUTABLE_SETTING_KEYS = new Set([
  'aiApiKey', 'aiApiKeys', 'aiCerebrasApiKey', 'aiCerebrasApiKeys', 'aiLlm7ApiKey', 'aiLlm7ApiKeys',
]);

const GROQ_MODELS = new Set([
  'llama-3.1-8b-instant',
  'llama-3.3-70b-versatile',
  'meta-llama/llama-4-scout-17b-16e-instruct',
  'openai/gpt-oss-120b',
  'qwen/qwen3-32b',
]);

const CEREBRAS_MODELS = new Set(['gpt-oss-120b', 'zai-glm-4.7']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function validString(value: unknown, maxLength: number, allowEmpty = true): value is string {
  return typeof value === 'string'
    && value.length <= maxLength
    && (allowEmpty || value.trim().length > 0);
}

function validNumber(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

function validBoolean(value: unknown): value is boolean {
  return typeof value === 'boolean';
}

function validTime(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{2}:\d{2}$/.test(value)) return false;
  const [hours, minutes] = value.split(':').map(Number);
  return hours >= 0 && hours <= 23 && minutes >= 0 && minutes <= 59;
}

function validJid(value: unknown): value is string {
  return value === '' || (typeof value === 'string' && /^[^\s@]+@(?:s\.whatsapp\.net|c\.us|g\.us)$/.test(value));
}

function validKeyList(value: unknown): value is string[] {
  return Array.isArray(value)
    && value.length <= 20
    && value.every((entry) => typeof entry === 'string' && entry.trim().length <= 500);
}

type ValidatedSettingsChanges = {
  updates: Record<string, unknown>;
  appliedKeys: string[];
};

function validateSettingsChanges(changes: unknown, confirmSecretChange: unknown, current: Record<string, unknown>):
  | { success: true; result: ValidatedSettingsChanges }
  | { success: false; error: string; field?: string; allowed?: string[] } {
  const entries: Array<[string, unknown]> = Array.isArray(changes)
    ? changes.map((entry: any) => [String(entry?.key || ''), entry?.value] as [string, unknown])
    : isRecord(changes)
      ? Object.entries(changes)
      : [];

  if (entries.length === 0) return { success: false, error: 'changes_required' };
  if (entries.length > 30) return { success: false, error: 'too_many_changes' };

  const seen = new Set<string>();
  const updates: Record<string, unknown> = {};
  const secretKeys: string[] = [];

  for (const [key, value] of entries) {
    if (!key || seen.has(key)) return { success: false, error: 'duplicate_or_empty_setting_key', field: key || undefined };
    seen.add(key);
    if (!MUTABLE_SETTING_KEYS.has(key)) {
      return { success: false, error: 'setting_not_mutable', field: key, allowed: Array.from(MUTABLE_SETTING_KEYS).sort() };
    }
    if (SECRET_MUTABLE_SETTING_KEYS.has(key)) secretKeys.push(key);

    let valid = true;
    switch (key) {
      case 'theme': valid = value === 'system' || value === 'light' || value === 'dark'; break;
      case 'desktopNotifications':
      case 'aiPillEnabled':
      case 'filterUnknown':
      case 'selfChatTest':
      case 'enableTypingEffect':
      case 'disableAiWarmup': valid = validBoolean(value); break;
      case 'botName': valid = validString(value, 100, false); break;
      case 'defaultReply':
      case 'aiSystemPrompt': valid = validString(value, 20000); break;
      case 'globalMode': valid = value === 'active' || value === 'silent'; break;
      case 'workingHours': valid = isRecord(value) && validTime(value.start) && validTime(value.end); break;
      case 'workingDays': valid = Array.isArray(value) && value.length <= 7 && new Set(value).size === value.length && value.every((day) => validNumber(day, 0, 6) && Number.isInteger(day)); break;
      case 'replyDelay': valid = validNumber(value, 1, 3600); break;
      case 'delayMin':
      case 'delayMax': valid = validNumber(value, 1, 3600); break;
      case 'notifyJid': valid = validJid(value); break;
      case 'aiProvider': valid = value === 'ollama' || value === 'groq' || value === 'cerebras' || value === 'llm7'; break;
      case 'aiApiKey':
      case 'aiCerebrasApiKey':
      case 'aiLlm7ApiKey': valid = validString(value, 500); break;
      case 'aiApiKeys':
      case 'aiCerebrasApiKeys':
      case 'aiLlm7ApiKeys': valid = validKeyList(value); break;
      case 'aiModel': valid = validString(value, 200, false); break;
      case 'llm7Model': valid = validString(value, 200, false); break;
      case 'aiOllamaUrl': {
        try {
          const parsed = new URL(String(value));
          valid = validString(value, 500, false) && (parsed.protocol === 'http:' || parsed.protocol === 'https:');
        } catch { valid = false; }
        break;
      }
      case 'aiPersonalityMode': valid = value === 'assistant' || value === 'friend' || value === 'clone'; break;
      case 'contextMode': valid = value === 'small' || value === 'medium' || value === 'long'; break;
      case 'contextMessages': valid = validNumber(value, 1, 200) && Number.isInteger(value); break;
      case 'contextWordLimit': valid = validNumber(value, 1, 10000) && Number.isInteger(value); break;
      case 'contextTokenLimit': valid = validNumber(value, 1, 32768) && Number.isInteger(value); break;
      case 'memoryContextLimit': valid = validNumber(value, 0, 100000) && Number.isInteger(value); break;
      case 'typingSpeed': valid = value === 'slow' || value === 'normal' || value === 'fast'; break;
      case 'delayMode': valid = value === 'random' || value === 'fixed'; break;
      case 'groqMaxConcurrent': valid = validNumber(value, 1, 4) && Number.isInteger(value); break;
      case 'sellerContextMessages': valid = validNumber(value, 1, 100) && Number.isInteger(value); break;
    }
    if (!valid) return { success: false, error: 'invalid_setting_value', field: key };
    updates[key] = value;
  }

  if (secretKeys.length > 0 && confirmSecretChange !== true) {
    return { success: false, error: 'secret_change_confirmation_required', allowed: secretKeys.sort() };
  }

  // Selecting a provider without selecting a model at the same time gets a
  // deterministic provider-safe default instead of carrying an incompatible
  // model from the previous provider.
  if (updates.aiProvider !== undefined && updates.aiModel === undefined) {
    const provider = String(updates.aiProvider);
    if (provider === 'llm7') {
      if (updates.llm7Model === undefined) updates.llm7Model = current.llm7Model || 'default';
    } else {
      updates.aiModel = provider === 'groq'
        ? 'llama-3.1-8b-instant'
        : provider === 'cerebras'
          ? 'gpt-oss-120b'
          : 'qwen2.5:0.5b';
    }
  }

  // The UI treats a context preset as one coordinated setting. Mirror that
  // behavior so an AI request for "long context" updates all three limits
  // together unless the user explicitly supplies an override.
  if (updates.contextMode !== undefined) {
    const preset = updates.contextMode === 'small'
      ? { contextMessages: 5, contextWordLimit: 200, contextTokenLimit: 512 }
      : updates.contextMode === 'long'
        ? { contextMessages: 30, contextWordLimit: 1500, contextTokenLimit: 2048 }
        : { contextMessages: 15, contextWordLimit: 500, contextTokenLimit: 1024 };
    if (updates.contextMessages === undefined) updates.contextMessages = preset.contextMessages;
    if (updates.contextWordLimit === undefined) updates.contextWordLimit = preset.contextWordLimit;
    if (updates.contextTokenLimit === undefined) updates.contextTokenLimit = preset.contextTokenLimit;
  }

  const candidate = { ...current, ...updates } as Record<string, any>;
  if (candidate.delayMin > candidate.delayMax) return { success: false, error: 'delay_min_exceeds_delay_max', field: 'delayMin' };

  if (updates.aiModel !== undefined) {
    if (candidate.aiProvider === 'llm7') {
      return { success: false, error: 'use_llm7_model_for_llm7_provider', field: 'aiModel' };
    }
    if (candidate.aiProvider === 'groq' && !GROQ_MODELS.has(String(updates.aiModel))) {
      return { success: false, error: 'unsupported_model_for_provider', field: 'aiModel' };
    }
    if (candidate.aiProvider === 'cerebras' && !CEREBRAS_MODELS.has(String(updates.aiModel))) {
      return { success: false, error: 'unsupported_model_for_provider', field: 'aiModel' };
    }
  }

  // Keep the legacy single-key and failover-list fields synchronized. An
  // empty list intentionally clears both fields.
  if (updates.aiApiKeys !== undefined) updates.aiApiKey = (updates.aiApiKeys as string[])[0] || '';
  if (updates.aiCerebrasApiKeys !== undefined) updates.aiCerebrasApiKey = (updates.aiCerebrasApiKeys as string[])[0] || '';
  if (updates.aiLlm7ApiKeys !== undefined) updates.aiLlm7ApiKey = (updates.aiLlm7ApiKeys as string[])[0] || '';
  if (updates.aiApiKey !== undefined && updates.aiApiKeys === undefined) updates.aiApiKeys = updates.aiApiKey ? [updates.aiApiKey] : [];
  if (updates.aiCerebrasApiKey !== undefined && updates.aiCerebrasApiKeys === undefined) updates.aiCerebrasApiKeys = updates.aiCerebrasApiKey ? [updates.aiCerebrasApiKey] : [];
  if (updates.aiLlm7ApiKey !== undefined && updates.aiLlm7ApiKeys === undefined) updates.aiLlm7ApiKeys = updates.aiLlm7ApiKey ? [updates.aiLlm7ApiKey] : [];

  return { success: true, result: { updates, appliedKeys: Array.from(seen).sort() } };
}

function stateCapabilities(): Array<Record<string, unknown>> {
  return [
    { id: 'connection', label: 'WhatsApp connection', availableWhenDisconnected: true, readOnly: true },
    { id: 'account', label: 'Linked WhatsApp account', availableWhenDisconnected: true, readOnly: true },
    { id: 'settings', label: 'Helper settings', availableWhenDisconnected: true, readOnly: true },
    { id: 'modes', label: 'Modes and mode configurations', availableWhenDisconnected: true, readOnly: true },
    { id: 'contacts', label: 'Contacts', availableWhenDisconnected: true, readOnly: true },
    { id: 'chats', label: 'Chat list and unread counts', availableWhenDisconnected: true, readOnly: true },
    { id: 'messages', label: 'Bounded conversation history', availableWhenDisconnected: false, readOnly: true },
    { id: 'automation', label: 'Auto-reply rules, schedules, and AI tasks', availableWhenDisconnected: true, readOnly: true },
    { id: 'profile', label: 'User profile and writing style', availableWhenDisconnected: true, readOnly: true },
    { id: 'groups', label: 'Groups and group-reply settings', availableWhenDisconnected: true, readOnly: true },
  ];
}

function modeDisplayName(id: string): string {
  return id.replace(/[-_]/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

type ModeMetadata = {
  category: string;
  purpose: string;
  triggers: string[];
  inputs: string[];
  outputs: string[];
  requirements: string[];
  conflicts: string[];
  scope: string[];
  permissions: Record<string, unknown>;
  managementPage?: string;
};

const MODE_METADATA: Record<string, ModeMetadata> = {
  observer: { category: 'communication', purpose: 'Forward selected incoming messages to a notification destination.', triggers: ['Incoming messages'], inputs: ['Contact and group filters', 'Message text and media'], outputs: ['Notification message'], requirements: ['Notification destination or own account'], conflicts: [], scope: ['All chats', 'Selected contacts'], permissions: { readsMessages: true, sendsNotifications: true, changesSettings: false } },
  block: { category: 'security', purpose: 'Ignore messages from selected contacts.', triggers: ['Incoming messages'], inputs: ['Blocked contact list'], outputs: ['Blocked action'], requirements: [], conflicts: [], scope: ['Selected contacts'], permissions: { readsMessages: true, sendsMessages: false, changesSettings: false } },
  'group-only': { category: 'security', purpose: 'Allow automatic replies only in selected groups.', triggers: ['Incoming messages'], inputs: ['Allowed group list', 'Auto-reply rules'], outputs: ['Reply or block action'], requirements: [], conflicts: [], scope: ['Selected groups'], permissions: { readsMessages: true, sendsMessages: true, changesSettings: false } },
  vip: { category: 'security', purpose: 'Reply only to selected contacts and ignore everyone else.', triggers: ['Incoming messages'], inputs: ['VIP contact list', 'Auto-reply rules'], outputs: ['Reply or block action'], requirements: [], conflicts: [], scope: ['Selected contacts'], permissions: { readsMessages: true, sendsMessages: true, changesSettings: false } },
  greeter: { category: 'communication', purpose: 'Welcome new members when they join selected groups.', triggers: ['Group participant added'], inputs: ['Group list', 'Welcome message'], outputs: ['Welcome message'], requirements: ['Selected groups or all groups'], conflicts: [], scope: ['Selected groups'], permissions: { readsGroupEvents: true, sendsMessages: true, changesSettings: false } },
  alert: { category: 'communication', purpose: 'Notify a destination when selected contacts or keywords appear.', triggers: ['Incoming messages'], inputs: ['Contact list', 'Keyword list', 'Notification destination'], outputs: ['Alert notification'], requirements: ['Notification destination or own account'], conflicts: [], scope: ['Selected contacts', 'Keyword matches'], permissions: { readsMessages: true, sendsNotifications: true, changesSettings: false } },
  scheduler: { category: 'communication', purpose: 'Send scheduled messages to selected contacts or groups.', triggers: ['Scheduled time'], inputs: ['Schedules'], outputs: ['Scheduled message'], requirements: ['At least one enabled schedule'], conflicts: [], scope: ['Selected contacts and groups'], permissions: { readsMessages: false, sendsMessages: true, changesSettings: false } },
  'ai-scheduler': { category: 'ai-automation', purpose: 'Run scheduled AI tasks using WhatsApp context and deliver the result.', triggers: ['Scheduled task time'], inputs: ['AI task definitions', 'Selected context sources'], outputs: ['AI-generated message'], requirements: ['Configured AI provider'], conflicts: [], scope: ['Configured task targets'], permissions: { readsMessages: true, sendsMessages: true, changesSettings: false } },
  'spam-filter': { category: 'security', purpose: 'Detect unwanted messages and delete or block them.', triggers: ['Incoming messages'], inputs: ['Sensitivity and action settings'], outputs: ['Delete or block action'], requirements: [], conflicts: [], scope: ['Incoming chats'], permissions: { readsMessages: true, deletesMessages: true, sendsMessages: false, changesSettings: false } },
  command: { category: 'ai-automation', purpose: 'Respond to messages that use the configured AI command prefix.', triggers: ['Incoming message with command prefix'], inputs: ['Command prefix', 'System prompt'], outputs: ['AI reply'], requirements: ['Configured AI provider'], conflicts: ['Enabling Command may disable other modes'], scope: ['Incoming chats'], permissions: { readsMessages: true, sendsMessages: true, changesSettings: false } },
  autoreply: { category: 'ai-automation', purpose: 'Apply configured keyword auto-reply rules.', triggers: ['Incoming message matching a rule'], inputs: ['Auto-reply rules'], outputs: ['Configured reply'], requirements: ['At least one enabled rule'], conflicts: [], scope: ['Rule-matched chats'], permissions: { readsMessages: true, sendsMessages: true, changesSettings: false } },
  'auto-reply-all': { category: 'ai-automation', purpose: 'Generate a one-shot AI reply to every eligible incoming message.', triggers: ['Every eligible incoming message'], inputs: ['Message text and configured system prompt'], outputs: ['AI reply'], requirements: ['Configured AI provider'], conflicts: [], scope: ['All eligible chats'], permissions: { readsMessages: true, sendsMessages: true, changesSettings: false } },
  game: { category: 'ai-automation', purpose: 'Run interactive games through WhatsApp commands.', triggers: ['Game commands'], inputs: ['Game command configuration'], outputs: ['Game replies and state'], requirements: [], conflicts: ['Game mode limits other mode combinations'], scope: ['Incoming chats'], permissions: { readsMessages: true, sendsMessages: true, changesSettings: false } },
  'ai-chat': { category: 'ai-automation', purpose: 'Provide AI replies in selected WhatsApp chats.', triggers: ['Incoming message in a target chat'], inputs: ['Target chats', 'System prompt', 'Conversation context'], outputs: ['AI reply'], requirements: ['Configured AI provider'], conflicts: [], scope: ['Selected chats'], permissions: { readsMessages: true, sendsMessages: true, changesSettings: false } },
  'hybrid-chat': { category: 'ai-automation', purpose: 'Handle normal conversation and execute PC-agent-style goals when requested.', triggers: ['Incoming message in a target chat'], inputs: ['Target chats', 'Conversation context', 'PC action request'], outputs: ['AI reply or local PC action'], requirements: ['Configured AI provider', 'PC tools available for action requests'], conflicts: [], scope: ['Selected chats'], permissions: { readsMessages: true, sendsMessages: true, controlsComputer: true, changesSettings: false } },
  'ai-sender': { category: 'ai-automation', purpose: 'Interpret a trigger phrase and send an AI-generated message to a target.', triggers: ['Incoming message with sender prefix'], inputs: ['Trigger prefix', 'Target contact or group', 'Message instruction'], outputs: ['AI-generated message'], requirements: ['Configured AI provider'], conflicts: [], scope: ['Configured trigger group or chats'], permissions: { readsMessages: true, sendsMessages: true, changesSettings: false } },
  'language-mode': { category: 'data', purpose: 'Control the language and style used by AI replies.', triggers: ['AI reply generation', 'Language switch request'], inputs: ['Default language and system prompt'], outputs: ['Language-adjusted AI reply'], requirements: [], conflicts: [], scope: ['AI replies'], permissions: { readsMessages: true, sendsMessages: true, changesSettings: false } },
  'silent-historian': { category: 'data', purpose: 'Archive selected group messages for later search and summaries without replying.', triggers: ['Incoming group messages'], inputs: ['Watched groups', 'Retention limit'], outputs: ['Searchable memory archive'], requirements: ['Selected groups'], conflicts: [], scope: ['Selected groups'], permissions: { readsMessages: true, archivesMessages: true, sendsMessages: false, changesSettings: false } },
  informer: { category: 'ai-automation', purpose: 'Send a one-time away message and inform the owner of incoming messages.', triggers: ['First incoming message from a person'], inputs: ['Away template', 'Return time', 'Reason'], outputs: ['Away reply and notification'], requirements: ['Configured message template or default'], conflicts: ['Informer may disable other modes'], scope: ['Incoming contacts'], permissions: { readsMessages: true, sendsMessages: true, changesSettings: false } },
  rehook: { category: 'ai-automation', purpose: 'Follow up with customers who stop replying.', triggers: ['Conversation silence timeout'], inputs: ['Timeout, interval, personality, follow-up limit'], outputs: ['AI re-engagement message'], requirements: ['Configured AI provider'], conflicts: [], scope: ['Tracked one-to-one conversations'], permissions: { readsMessages: true, sendsMessages: true, changesSettings: false } },
  seller: { category: 'ai-automation', purpose: 'Run the seller storefront, product, order, and customer-reply workflow.', triggers: ['Incoming customer messages', 'Seller workflow events'], inputs: ['Products, orders, seller settings'], outputs: ['Seller replies and order actions'], requirements: ['Seller configuration'], conflicts: ['Seller mode limits other mode combinations'], scope: ['Seller chats'], permissions: { readsMessages: true, sendsMessages: true, changesSettings: false } },
  'pc-agent': { category: 'ai-automation', purpose: 'Configure the separate PC Agent that can receive authorized computer-control requests.', triggers: ['Authorized PC Agent request'], inputs: ['Authorized JID', 'Working and notes directories', 'Enabled tools'], outputs: ['PC Agent result'], requirements: ['Authorized WhatsApp JID'], conflicts: [], scope: ['Authorized requester'], permissions: { readsMessages: true, sendsMessages: true, controlsComputer: true, changesSettings: false }, managementPage: '/pc-agent' },
};

const FIELD_METADATA: Record<string, { type?: string; description?: string; options?: string[] }> = {
  sensitivity: { type: 'enum', description: 'How aggressively unwanted messages are detected.', options: ['low', 'medium', 'high'] },
  action: { type: 'enum', description: 'Action taken when a message is classified as spam.', options: ['delete', 'block'] },
  style: { type: 'enum', description: 'Default language style for generated replies.', options: ['english', 'bangla', 'banglish'] },
  prefix: { type: 'string', description: 'Text that triggers this mode.' },
  systemPrompt: { type: 'multiline-string', description: 'Optional instructions applied to this mode.' },
  enabled: { type: 'boolean', description: 'Whether this mode is enabled.' },
};

function fieldDefinition(key: string, value: unknown): Record<string, unknown> {
  const metadata = FIELD_METADATA[key] || {};
  const inferredType = metadata.type || (Array.isArray(value) ? 'array' : value !== null && typeof value === 'object' ? 'object' : typeof value);
  return {
    key,
    label: key.replace(/([A-Z])/g, ' $1').replace(/^./, (value) => value.toUpperCase()),
    type: inferredType,
    description: metadata.description || 'Current configuration value for this mode.',
    ...(metadata.options ? { options: metadata.options } : {}),
    current: value,
  };
}

export function modeCatalog(): Array<Record<string, unknown>> {
  const configuredModes = db.getModes();
  const configuredById = new Map(configuredModes.map((mode: any) => [mode.id, mode]));
  const handlersById = new Map(allModes.map((mode: any) => [mode.id, mode]));
  const ids = Array.from(new Set([
    ...allModes.map((mode: any) => mode.id),
    ...configuredModes.map((mode: any) => mode.id),
  ]));

  return ids.map((id) => {
    const handler: any = handlersById.get(id);
    const configured: any = configuredById.get(id);
    const config = configured?.config && typeof configured.config === 'object' ? configured.config : {};
    const metadata: ModeMetadata = MODE_METADATA[id] || {
      category: 'other',
      purpose: handler?.description || 'Configured WhatsApp helper mode.',
      triggers: [],
      inputs: [],
      outputs: [],
      requirements: [],
      conflicts: [],
      scope: ['Configured scope'],
      permissions: { readsMessages: true, changesSettings: false },
      managementPage: undefined,
    };
    const functionalities = [
      handler?.description || null,
      handler?.onMessage ? 'Processes incoming WhatsApp messages.' : null,
      handler?.onGroupParticipants ? 'Processes group participant changes.' : null,
    ].filter(Boolean);

    return {
      id,
      name: handler?.name || modeDisplayName(id),
      description: handler?.description || 'Configured WhatsApp helper mode.',
      icon: handler?.icon || 'Bot',
      enabled: Boolean(configured?.enabled),
      category: metadata.category,
      purpose: metadata.purpose,
      triggers: metadata.triggers,
      inputs: metadata.inputs,
      outputs: metadata.outputs,
      requirements: metadata.requirements,
      conflicts: metadata.conflicts,
      scope: metadata.scope,
      permissions: metadata.permissions,
      executionOrder: handler ? allModes.indexOf(handler) + 1 : null,
      executionOrderNote: handler ? 'Lower execution order runs first.' : 'This configuration is managed outside the incoming-message mode registry.',
      aiAccess: { canInspect: true, canConfigure: false, canExecute: false, note: 'Orvix AI receives read-only mode details through the bridge.' },
      config,
      configurableFields: Object.keys(config),
      fieldDefinitions: Object.entries(config).map(([key, value]) => fieldDefinition(key, value)),
      functionalities,
      registeredHandlers: {
        incomingMessages: typeof handler?.onMessage === 'function',
        groupParticipants: typeof handler?.onGroupParticipants === 'function',
      },
      uiVisible: id !== 'pc-agent',
      managementPage: metadata.managementPage || '/modes',
    };
  });
}

async function buildStateSnapshot(whatsapp: any): Promise<Record<string, unknown>> {
  const settings = db.getSettings() as unknown as Record<string, unknown>;
  const settingsValues = sanitizedSettings(settings);
  const modes = db.getModes();
  const contacts = Array.isArray(whatsapp.contacts) ? whatsapp.contacts.slice(0, 1000) : [];
  const chats = Array.isArray(whatsapp.chats) ? whatsapp.chats.slice(0, 1000) : [];
  const groupData = typeof whatsapp.getGroups === 'function'
    ? await whatsapp.getGroups()
    : (Array.isArray(whatsapp.groups) ? whatsapp.groups : []);
  const groups = Array.isArray(groupData) ? groupData.slice(0, 1000) : [];
  const recentMessages = Array.isArray(whatsapp.messages) ? whatsapp.messages.slice(0, 50).map((message: any) => sanitizeMessage(message, whatsapp)) : [];
  const modeDefinitions = modeCatalog();

  return {
    success: true,
    bridge: 'orvix-whatsapp-state-v1',
    timestamp: new Date().toISOString(),
    capabilities: stateCapabilities(),
    connection: {
      status: whatsapp.status || 'unknown',
      connected: isWhatsAppConnected(whatsapp),
      helperServerAvailable: true,
    },
    account: { jid: whatsapp.userJid || null, lidJid: whatsapp.lidJid || null },
    settings: {
      values: settingsValues,
      fields: settingFields(settings),
      sections: settingsCatalog(settings),
      catalogVersion: SETTINGS_CATALOG_VERSION,
      aiAccess: { canInspect: true, canConfigure: true, canExecute: false, note: 'Orvix AI can configure Settings only through the validated explicit-change endpoint.' },
    },
    modes: {
      selected: modes,
      definitions: modeDefinitions,
      catalog: modeDefinitions,
      count: modeDefinitions.length,
    },
    contacts: contacts.map((contact: any) => publicContact(contact, whatsapp)),
    chats: chats.map((chat: any) => publicChat(chat, whatsapp)),
    groups: groups.map(publicGroup),
    recentMessages,
    automation: {
      autoReplyRules: db.getAutoReplyRules(),
      schedules: db.getSchedules(),
      aiTasks: db.getAITasks(),
      groupReplies: db.getGroupReplies(),
    },
    profile: {
      user: userProfile.getProfile(),
      writingStyle: writingStyle.getWritingStyle(),
      contactNames: contactNames.getAll(),
    },
    stats: db.getStats(),
    limits: {
      contacts: 1000,
      chats: 1000,
      groups: 1000,
      recentMessages: 50,
      fullMessages: 'Use /api/bridge/v1/messages/:jid for bounded chat history.',
    },
  };
}

export function registerReadOnlyBridge(
  app: Application,
  whatsapp: any,
  onSettingsUpdated?: (settings: Record<string, unknown>) => void,
): void {
  app.get(`${PREFIX}/health`, (req, res) => {
    if (!guard(req, res)) return;
    res.json({
      success: true,
      bridge: 'orvix-whatsapp-read-only-v1',
      whatsappStatus: whatsapp.status || 'unknown',
      connected: isWhatsAppConnected(whatsapp),
      timestamp: new Date().toISOString(),
      capabilities: ['health', 'state', 'settings', 'modes', 'profile', 'automation', 'contacts', 'chats', 'groups', 'messages'],
    });
  });

  // Aggregated read-only state. This intentionally works when the WhatsApp
  // account is disconnected so Orvix can still inspect modes and settings.
  app.get(`${PREFIX}/state`, (req, res) => {
    if (!guard(req, res)) return;
    buildStateSnapshot(whatsapp).then((snapshot) => res.json(snapshot)).catch(() => {
      res.status(500).json({ success: false, error: 'state_unavailable' });
    });
  });

  // Compact mode-only view for Orvix AI. Keeping this separate from the
  // aggregated state prevents the model from losing the mode catalog inside
  // contacts, messages, settings, and automation data.
  app.get(`${PREFIX}/modes`, (req, res) => {
    if (!guard(req, res)) return;
    const modes = modeCatalog();
    res.json({
      success: true,
      modes,
      count: modes.length,
      globalMode: db.getSettings().globalMode,
      note: 'Each mode includes its current enabled state, configuration, configurable fields, handlers, and functionality description.',
    });
  });

  // Sectioned Settings catalog for Orvix AI. This mirrors the Settings UI,
  // including persisted UI controls and one-time diagnostic actions, while
  // masking API-key values. Writes use the validated PATCH endpoint below.
  app.get(`${PREFIX}/settings`, (req, res) => {
    if (!guard(req, res)) return;
    const settings = db.getSettings() as unknown as Record<string, unknown>;
    res.json({
      success: true,
      catalogVersion: SETTINGS_CATALOG_VERSION,
      sections: settingsCatalog(settings),
      values: sanitizedSettings(settings),
      fields: settingFields(settings),
      aiAccess: { canInspect: true, canConfigure: true, canExecute: false, note: 'Use the validated PATCH endpoint only for explicit user-requested Settings changes.' },
      note: 'Appearance and Notifications & AI Status preferences are persisted by the helper so Orvix AI can read and update them safely. API-key values are always masked.',
    });
  });

  // Controlled write endpoint for explicit Orvix AI Settings changes. It
  // requires a live account connection, validates every field, applies the
  // full change set atomically, and returns a sanitized read-back catalog.
  app.patch(`${PREFIX}/settings`, (req, res) => {
    if (!guard(req, res)) return;
    if (!isWhatsAppConnected(whatsapp)) {
      res.status(503).json({ success: false, error: 'whatsapp_not_connected', message: 'Settings can be changed by Orvix AI only while WhatsApp is connected.' });
      return;
    }
    const current = db.getSettings() as unknown as Record<string, unknown>;
    const validation = validateSettingsChanges(req.body?.changes, req.body?.confirmSecretChange, current);
    if (!validation.success) {
      res.status(400).json(validation);
      return;
    }
    try {
      const updated = db.setSettings(validation.result.updates as any) as unknown as Record<string, unknown>;
      onSettingsUpdated?.(updated);
      const sanitized = sanitizedSettings(updated);
      res.json({
        success: true,
        applied: validation.result.appliedKeys,
        verified: true,
        catalogVersion: SETTINGS_CATALOG_VERSION,
        values: sanitized,
        sections: settingsCatalog(updated),
        fields: settingFields(updated),
        aiAccess: { canInspect: true, canConfigure: true, canExecute: false, note: 'This change was explicitly requested through the authenticated Orvix bridge.' },
      });
    } catch {
      res.status(500).json({ success: false, error: 'settings_write_failed' });
    }
  });

  app.get(`${PREFIX}/contacts`, (req, res) => {
    if (!guard(req, res)) return;
    const contacts = Array.isArray(whatsapp.contacts) ? whatsapp.contacts : [];
    res.json({
      success: true,
      contacts: contacts.map((contact: any) => publicContact(contact, whatsapp)),
      count: contacts.length,
    });
  });

  app.get(`${PREFIX}/chats`, (req, res) => {
    if (!guard(req, res)) return;
    const chats = Array.isArray(whatsapp.chats) ? [...whatsapp.chats] : [];
    chats.sort((a: any, b: any) => Number(b?.conversationTimestamp || 0) - Number(a?.conversationTimestamp || 0));
    res.json({
      success: true,
      chats: chats.map((chat: any) => publicChat(chat, whatsapp)),
      count: chats.length,
    });
  });

  app.get(`${PREFIX}/groups`, async (req, res) => {
    if (!guard(req, res)) return;
    try {
      const groupData = typeof whatsapp.getGroups === 'function'
        ? await whatsapp.getGroups()
        : (Array.isArray(whatsapp.groups) ? whatsapp.groups : []);
      const groups = Array.isArray(groupData) ? groupData.map(publicGroup) : [];
      groups.sort((a: any, b: any) => String(a.name || '').localeCompare(String(b.name || '')));
      res.json({ success: true, groups, count: groups.length });
    } catch {
      res.status(500).json({ success: false, error: 'groups_unavailable' });
    }
  });

  app.get(`${PREFIX}/latest-messages`, (req, res) => {
    if (!guard(req, res)) return;
    const limit = safeLimit(req.query.limit, 20, 100);
    const requestedJid = String(req.query.jid || '').trim();
    if (requestedJid && (!/^[^\s]+@[^\s]+$/.test(requestedJid) || requestedJid.length > 160)) {
      res.status(400).json({ success: false, error: 'invalid_jid' });
      return;
    }

    try {
      if (requestedJid) {
        const messages = whatsapp.getMessages(requestedJid, limit, 0);
        res.json({
          success: true,
          jid: requestedJid,
          messages: Array.isArray(messages) ? messages.map((message: any) => {
            const safeMessage = sanitizeMessage(message, whatsapp);
            return { ...safeMessage, ...messageChatMetadata(whatsapp, safeMessage.jid) };
          }) : [],
          newestFirst: true,
          limit,
        });
        return;
      }

      // Without a JID, return the newest message from each chat, ordered by
      // timestamp, so the model does not have to guess a chat first.
      const latestByJid = new Map<string, any>();
      const rawMessages = Array.isArray(whatsapp.messages) ? whatsapp.messages : [];
      for (const raw of rawMessages) {
        const rawJid = String(raw?.key?.remoteJid || '').trim();
        if (!rawJid) continue;
        const canonicalJid = typeof whatsapp.resolveJid === 'function' ? whatsapp.resolveJid(rawJid) : rawJid;
        const existing = latestByJid.get(canonicalJid);
        if (!existing || Number(raw?.messageTimestamp || 0) >= Number(existing?.messageTimestamp || 0)) {
          latestByJid.set(canonicalJid, raw);
        }
      }
      const messages = Array.from(latestByJid.values())
        .map((raw: any) => {
          const safeMessage = sanitizeMessage(raw, whatsapp);
          return { ...safeMessage, ...messageChatMetadata(whatsapp, safeMessage.jid) };
        })
        .sort((a, b) => Number(b.timestamp || 0) - Number(a.timestamp || 0))
        .slice(0, limit);
      res.json({ success: true, messages, count: messages.length, newestFirst: true, limit });
    } catch {
      res.status(500).json({ success: false, error: 'latest_messages_unavailable' });
    }
  });

  app.get(`${PREFIX}/messages/:jid`, async (req, res) => {
    if (!guard(req, res)) return;
    const jid = decodeURIComponent(String(req.params.jid || ''));
    if (!jid || jid.length > 160 || !/^[^\s]+@[^\s]+$/.test(jid)) {
      res.status(400).json({ success: false, error: 'invalid_jid' });
      return;
    }
    const limit = safeLimit(req.query.limit, 50, 100);
    const offset = safeOffset(req.query.offset);
    try {
      const messages = await whatsapp.getMessages(jid, limit, Math.max(0, offset));
      res.json({
        success: true,
        jid,
        messages: Array.isArray(messages) ? messages.map((message: any) => sanitizeMessage(message, whatsapp)) : [],
        limit,
        offset,
      });
    } catch (error: any) {
      res.status(500).json({ success: false, error: 'messages_unavailable' });
    }
  });
}
