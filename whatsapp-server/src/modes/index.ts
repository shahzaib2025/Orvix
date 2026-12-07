import { AutoReplyRule, updateMode, getModes } from '../store/db';
import { extractText, buildFullText, getMessageMediaInfo, extractQuotedMessage, downloadMessageImage, isGroup, normalizeJid, senderJid } from './utils';
import { whatsapp } from '../baileys/client';
import { queryAI, queryAIWithSearch, buildSystemPrompt, buildProfileContext, buildMemoryContext, getModeTemperature, truncateWords, AIOptions, extractThinking } from '../ai/provider';
import { webSearch } from '../ai/search';
import * as userProfile from '../store/userProfile';
import * as chatStore from '../store/chatStore';
import { getWritingStyle } from '../store/writingStyle';
import * as fsp from 'fs/promises';
import { createSession, runLoop, cancelSession, queryHybrid } from '../pc/agentLoop';
import * as memoryStore from '../store/memoryStore';

// Active PC Agent sessions by conversation JID (normJid -> sessionId)
const activeAgentSessions = new Map<string, string>();
import * as contactNames from '../store/contactNames';
import * as rehookStore from '../store/rehook';
import * as sellerStore from '../store/seller';
import { isDuplicate, markReplied } from './state';
import {
  getActiveLanguageStyle,
  buildLanguagePrompt,
  hasBengaliScript,
  correctLanguage,
} from './language';
import { seller } from './seller';
import { game } from './game';

export interface ModeHandler {
  id: string;
  name: string;
  description: string;
  icon: string;
  onMessage?: (opts: ModeOpts) => Promise<ModeResult | null>;
  onGroupParticipants?: (opts: GroupOpts) => Promise<ModeResult | null>;
}

export interface ModeOpts {
  msg: any;
  sock: any;
  config: any;
  settings: any;
  autoreplyRules: AutoReplyRule[];
}

export interface GroupOpts {
  update: any;
  sock: any;
  config: any;
  settings: any;
}

export interface ModeResult {
  action: 'reply' | 'notify' | 'block' | 'delete' | 'greet';
  message?: string;
  notifyJid?: string;
  to?: string;
}

function resolveNotifyJid(jid: string): string | null {
  if (!jid) {
    const ownJid = whatsapp.sock?.user?.id;
    if (ownJid) return ownJid;
    return null;
  }
  let cleaned = jid.trim();
  if (cleaned.startsWith('+')) cleaned = cleaned.slice(1);
  if (cleaned.includes('@')) return cleaned;
  const contact = whatsapp.contacts.find((c: any) =>
    normalizeJid(c.jid) === cleaned || (c.phoneNumber && normalizeJid(c.phoneNumber) === cleaned)
  );
  if (contact) {
    const fullJid = contact.jid || contact.phoneNumber;
    if (fullJid?.includes('@')) return fullJid;
  }
  return cleaned + '@s.whatsapp.net';
}

function matchWatchedContact(senderId: string, watchedList: string[]): boolean {
  if (watchedList.length === 0) return true;
  const normalized = normalizeJid(senderId);
  for (const w of watchedList) {
    if (normalizeJid(w) === normalized) return true;
  }
  for (const w of watchedList) {
    const contact = whatsapp.contacts.find((c: any) =>
      normalizeJid(c.jid) === normalizeJid(w) ||
      (c.phoneNumber && normalizeJid(c.phoneNumber) === normalizeJid(w))
    );
    if (!contact) continue;
    if (normalizeJid(contact.jid) === normalized) return true;
    if (contact.phoneNumber && normalizeJid(contact.phoneNumber) === normalized) return true;
  }
  return false;
}

function getSenderInfo(msg: any): { name: string; jid: string; isGroup: boolean; groupName?: string; phoneNumber?: string } {
  const sender = senderJid(msg);
  const jid = msg.key?.remoteJid || '';
  const isGrp = isGroup(jid);

  const resolved = contactNames.resolveName(sender, msg.pushName, whatsapp.contacts);

  let groupName = '';
  if (isGrp) {
    const group = whatsapp.groups.find((g: any) => normalizeJid(g.jid) === normalizeJid(jid));
    groupName = group?.name || group?.subject || '';
  }

  const contact = whatsapp.contacts.find((c: any) => normalizeJid(c.jid) === normalizeJid(sender));
  const phoneNumber = contact?.phoneNumber || sender.split('@')[0];

  return {
    name: resolved.name,
    jid: sender,
    isGroup: isGrp,
    groupName,
    phoneNumber,
  };
}

async function matchAutoReply(text: string, rules: AutoReplyRule[], settings: any) {
  for (const rule of rules) {
    if (!rule.enabled) continue;
    const match = rule.matchType === 'exact'
      ? text.toLowerCase() === rule.keyword.toLowerCase()
      : text.toLowerCase().includes(rule.keyword.toLowerCase());
    if (match) return rule.reply;
  }
  return null;
}

const observer: ModeHandler = {
  id: 'observer', name: 'Observer',
  description: 'Watch specific contacts or all chats and forward messages to a number',
  icon: 'Eye',
  onMessage: async ({ msg, config, settings }) => {
    if (msg.key.fromMe) return null;
    const text = buildFullText(msg) || extractText(msg) || '(media)';
    const notifyJid = resolveNotifyJid(config.notifyJid || settings.notifyJid);
    if (!notifyJid) return null;

    const jid = msg.key.remoteJid || '';
    const isGrp = isGroup(jid);
    let groupName = '';
    if (isGrp) {
      const group = whatsapp.groups.find((g: any) => normalizeJid(g.jid) === normalizeJid(jid));
      groupName = group?.name || group?.subject || '';
    }

    if (config.monitorAll) {
      const prefix = isGrp ? `[${groupName || 'Group'}] ` : '';
      return { action: 'notify', message: `[Observer] ${prefix}${msg.pushName || 'Unknown'}: ${text}`, notifyJid };
    }

    const watched = config.watchedContacts || [];
    if (!matchWatchedContact(senderJid(msg), watched)) return null;
    const prefix = isGrp ? `[${groupName || 'Group'}] ` : '';
    return { action: 'notify', message: `[Observer] ${prefix}${msg.pushName || 'Unknown'}: ${text}`, notifyJid };
  },
};

const block: ModeHandler = {
  id: 'block', name: 'Block',
  description: 'Ignore all messages from specific contacts',
  icon: 'Ban',
  onMessage: async ({ msg, config }) => {
    if (msg.key.fromMe) return null;
    const num = normalizeJid(senderJid(msg));
    const blocked = config.blockedContacts || [];
    if (blocked.some((j: string) => normalizeJid(j) === num)) return { action: 'block' };
    return null;
  },
};

const groupOnly: ModeHandler = {
  id: 'group-only', name: 'Group Only',
  description: 'Only auto-reply in selected groups, ignore DMs',
  icon: 'Users',
  onMessage: async ({ msg, config, settings, autoreplyRules }) => {
    if (msg.key.fromMe) return null;
    const jid = msg.key.remoteJid || '';
    if (!isGroup(jid)) return { action: 'block' };
    const allowed = config.allowedGroups || [];
    if (allowed.length > 0 && !allowed.some((g: string) => normalizeJid(jid) === normalizeJid(g))) return { action: 'block' };
    const text = buildFullText(msg);
    if (!text) return null;
    const reply = await matchAutoReply(text, autoreplyRules, settings);
    if (reply) return { action: 'reply', message: reply };
    if (settings.defaultReply) return { action: 'reply', message: settings.defaultReply };
    return null;
  },
};

const vip: ModeHandler = {
  id: 'vip', name: 'VIP Mode',
  description: 'Only reply to selected contacts, ignore everyone else',
  icon: 'Star',
  onMessage: async ({ msg, config, settings, autoreplyRules }) => {
    if (msg.key.fromMe) return null;
    const num = normalizeJid(senderJid(msg));
    const vips = config.vipContacts || [];
    if (vips.length > 0 && !vips.some((j: string) => normalizeJid(j) === num)) return { action: 'block' };
    const text = buildFullText(msg);
    if (!text) return null;
    const reply = await matchAutoReply(text, autoreplyRules, settings);
    if (reply) return { action: 'reply', message: reply };
    if (settings.defaultReply) return { action: 'reply', message: settings.defaultReply };
    return null;
  },
};

const greeter: ModeHandler = {
  id: 'greeter', name: 'Greeter',
  description: 'Auto-welcome new members when they join a group',
  icon: 'Hand',
  onGroupParticipants: async ({ update, sock, config }) => {
    if (update.action !== 'add') return null;
    const allowed = config.groups || [];
    if (allowed.length > 0 && !allowed.some((g: string) => normalizeJid(update.id) === normalizeJid(g))) return null;
    const welcome = config.welcomeMessage || 'Welcome to the group!';
    const mentions = update.participants.map((p: string) => p);
    return { action: 'greet', message: welcome, to: update.id };
  },
};

const alert: ModeHandler = {
  id: 'alert', name: 'Alert Mode',
  description: 'Forward important messages from specific contacts to you',
  icon: 'Bell',
  onMessage: async ({ msg, config, settings }) => {
    if (msg.key.fromMe) return null;
    const text = buildFullText(msg) || extractText(msg) || '(media)';
    const watched = config.watchedContacts || [];
    if (!matchWatchedContact(senderJid(msg), watched)) return null;
    const keywords = config.keywords || [];
    if (text && keywords.length > 0 && !keywords.some((k: string) => text.toLowerCase().includes(k.toLowerCase()))) return null;
    const displayText = text;
    const notifyJid = resolveNotifyJid(config.notifyJid || settings.notifyJid);
    if (!notifyJid) return null;
    return { action: 'notify', message: '[Alert] ' + (msg.pushName || 'Unknown') + ': ' + displayText, notifyJid };
  },
};

const spamFilter: ModeHandler = {
  id: 'spam-filter', name: 'Spam Filter',
  description: 'Detect and auto-delete spam/scam messages',
  icon: 'Shield',
  onMessage: async ({ msg, config }) => {
    if (msg.key.fromMe) return null;
    const text = extractText(msg);
    if (!text) return null;
    const patterns = [
      /free.*gift|win.*prize|click.*link|claim.*reward|lottery|congratulations.*won/i,
      /account.*suspend|verify.*now|login.*update|bank.*detail|otp.*share/i,
      /earn.*money|work.*home.*income|invest.*crypto.*guaranteed/i,
    ];
    const sensitivity = config.sensitivity || 'medium';
    const min = sensitivity === 'high' ? 1 : sensitivity === 'medium' ? 2 : 3;
    let matches = 0;
    for (const p of patterns) { if (p.test(text)) matches++; }
    if (matches >= min) return { action: config.action === 'delete' ? 'delete' : 'block' };
    return null;
  },
};

const command: ModeHandler = {
  id: 'command', name: 'Command Mode',
  description: 'On-demand AI assistant triggered by prefix (e.g. /jarvis). Supports web search, summaries, reply drafting, and image vision.',
  icon: 'Terminal',
  onMessage: async ({ msg, sock, config, settings }) => {
    if (isDuplicate(msg)) return null;
    const fullText = buildFullText(msg);
    if (!fullText) return null;

    const rawPrefix = (config.prefix || '/jarvis').trim();
    const cleanText = fullText.trim();
    const lowerPrefix = rawPrefix.toLowerCase();
    const lowerText = cleanText.toLowerCase();

    // Check if message starts with prefix (case-insensitive)
    if (!lowerText.startsWith(lowerPrefix)) return null;

    const jid = msg.key.remoteJid || '';
    const query = cleanText.slice(rawPrefix.length).trim();

    // Check Scope & Authorization (who is permitted to trigger /jarvis)
    const myPhoneDigits = (whatsapp.userJid || '').split('@')[0].replace(/\D/g, '');
    const myLidNorm = normalizeJid(whatsapp.lidJid || '');
    const resolvedJid = normalizeJid(whatsapp.resolveJid(jid));
    const jidDigits = resolvedJid.replace(/\D/g, '');
    const isGroup = jid.endsWith('@g.us');
    const isSelfChat = !isGroup && (
      (Boolean(myPhoneDigits) && jidDigits === myPhoneDigits) ||
      (Boolean(myLidNorm) && resolvedJid === myLidNorm) ||
      (Boolean(whatsapp.userJid) && normalizeJid(whatsapp.resolveJid(jid)).replace(/\D/g, '') === myPhoneDigits)
    );

    const fromMe = !!msg.key.fromMe;
    const senderRaw = senderJid(msg) || jid;
    const senderDigits = senderRaw.split('@')[0].replace(/\D/g, '');
    const isSenderMe = fromMe || isSelfChat || (Boolean(myPhoneDigits) && senderDigits === myPhoneDigits);

    const scope = config.scope || 'all'; // 'all' | 'me-only' | 'authorized'
    if (scope === 'me-only' && !isSenderMe) {
      console.log(`[Command Mode] Skipped /jarvis from non-authorized sender (me-only scope): ${senderRaw}`);
      return null;
    }
    if (scope === 'authorized' && !isSenderMe) {
      const whitelist: string[] = Array.isArray(config.authorizedSenders) ? config.authorizedSenders : [];
      const isAllowed = whitelist.some(item => {
        const clean = String(item).trim();
        const cleanDigs = clean.split('@')[0].replace(/\D/g, '');
        return (
          clean === 'me' || clean === 'self' ||
          normalizeJid(clean) === normalizeJid(senderRaw) ||
          (cleanDigs && senderDigits && cleanDigs === senderDigits)
        );
      });
      if (!isAllowed) {
        console.log(`[Command Mode] Skipped /jarvis from sender not in whitelist: ${senderRaw}`);
        return null;
      }
    }

    // 1. HELP COMMAND / NO ARGUMENTS
    if (!query || /^(\/)?(help|commands|\?)\b/i.test(query)) {
      const helpMsg = [
        `🤖 *Orvix Command Assistant*`,
        ``,
        `Trigger Prefix: *${rawPrefix}*`,
        ``,
        `📋 *Available Commands:*`,
        `• *${rawPrefix} <question>* — Ask Jarvis anything with real-time AI`,
        `• *${rawPrefix} search <query>* — Live Google/Web search with citations`,
        `• *${rawPrefix} summarize [N]* — Summarize the last N messages in this chat`,
        `• *${rawPrefix} read [N]* — Read & review recent chat history`,
        `• *${rawPrefix} reply [tone]* — Suggest an AI reply to a quoted message`,
        `• *${rawPrefix} clear* — Reset conversation memory context`,
        `• *${rawPrefix} status* — Check system & AI operational health`,
        `• *${rawPrefix} help* — Show this command reference`,
        ``,
        `💡 _Tip: Attach an image with your question for vision recognition!_`,
      ].join('\n');
      return { action: 'reply', to: jid, message: helpMsg };
    }

    const cmdCtxKey = 'wa-' + normalizeJid(jid);

    // 2. CLEAR CONVERSATION CONTEXT
    if (/^(\/)?(clear|reset|forget)\b/i.test(query)) {
      try {
        chatStore.clearConversation(cmdCtxKey);
      } catch (e) {
        console.warn('[Command Mode] clearConversation error:', e);
      }
      return {
        action: 'reply',
        to: jid,
        message: `🧹 *Jarvis Context Reset*\nConversation memory for this chat has been reset. What can I help you with next?`,
      };
    }

    // Follow Language Mode's language if enabled, otherwise default to English
    let langStyle: string = 'english';
    try {
      const langMode = getModes().find(m => m.id === 'language-mode');
      if (langMode && langMode.enabled) {
        langStyle = langMode.config.style || 'english';
      }
    } catch {}

    // 3. SYSTEM STATUS / PING
    if (/^(\/)?(status|health|ping|info)\b/i.test(query)) {
      const uptimeSec = Math.floor(process.uptime());
      const hours = Math.floor(uptimeSec / 3600);
      const minutes = Math.floor((uptimeSec % 3600) / 60);
      const seconds = uptimeSec % 60;
      const statusMsg = [
        `⚡ *Jarvis System Status*`,
        ``,
        `• *Status:* Online & Operational`,
        `• *Engine:* Orvix Automation Engine`,
        `• *AI Provider:* ${settings.aiProvider || 'ollama'} (${settings.aiModel || 'default'})`,
        `• *Prefix:* ${rawPrefix}`,
        `• *Scope:* ${scope === 'all' ? 'All Chats & Groups' : scope === 'me-only' ? 'Only You' : 'Authorized Senders'}`,
        `• *Language Mode:* ${langStyle.toUpperCase()}`,
        `• *Server Uptime:* ${hours}h ${minutes}m ${seconds}s`,
        `• *Server Time:* ${new Date().toLocaleTimeString()}`,
      ].join('\n');
      return { action: 'reply', to: jid, message: statusMsg };
    }

    // Pre-load conversation history for context
    const cmdHistory = chatStore.readConversation(cmdCtxKey);
    const cmdMaxCtx = settings.contextMessages || 20;
    const cmdCtxMessages = cmdHistory.slice(-cmdMaxCtx).map(m => ({
      ...m,
      content: truncateWords(m.content, settings.contextWordLimit || 500),
    }));

    try {
      const provider: 'ollama' | 'groq' | 'cerebras' | 'llm7' = settings.aiProvider || 'ollama';
      const model = provider === 'ollama'
        ? (settings.aiModel || 'qwen2.5:0.5b')
        : provider === 'cerebras'
          ? (settings.aiModel || 'gpt-oss-120b')
          : provider === 'llm7'
            ? (settings.llm7Model || 'default')
            : (settings.aiModel || 'llama-3.1-8b-instant');

      const basePrompt = config.systemPrompt || settings.aiSystemPrompt || '';
      const profileCtx = buildProfileContext(userProfile.getProfile());
      const memoryCtx = buildMemoryContext(query);
      const systemPrompt = `${buildLanguagePrompt(langStyle)}

${basePrompt || 'You are Jarvis, an intelligent, helpful WhatsApp AI assistant. Keep responses clear, concise, and formatted with clean WhatsApp markdown (*bold*, bullet points, code blocks).'}${profileCtx}${memoryCtx}

[Reply to ...] sections in the user's message show quoted messages they are replying to. Use them as context.`;

      const aiOpts = {
        provider, model,
        apiKey: provider === 'cerebras' ? settings.aiCerebrasApiKey : provider === 'llm7' ? settings.aiLlm7ApiKey : settings.aiApiKey,
        apiKeys: provider === 'llm7' ? settings.aiLlm7ApiKeys : settings.aiApiKeys,
        ollamaUrl: settings.aiOllamaUrl,
        systemPrompt,
        messages: cmdCtxMessages,
        maxTokens: settings.contextTokenLimit || 1024,
        wordLimit: settings.contextWordLimit,
        senderInfo: getSenderInfo(msg),
      };

      // 4. LIVE WEB SEARCH: /jarvis search <query> or /jarvis /search <query>
      const searchMatch = query.match(/^(\/)?(search|web|google)\s+(.+)/i);
      if (searchMatch) {
        const searchQuery = searchMatch[3].trim();
        const results = await webSearch(searchQuery);
        const summaryPrompt = `Web search results for "${searchQuery}":\n${
          results.map((r, i) => `[${i + 1}] ${r.title}\n   ${r.snippet}`).join('\n\n')
        }\n\nSummarize these results for the user. Keep it concise, organized with bullet points, and cite sources.`;
        const summary = await queryAI(summaryPrompt, {
          ...aiOpts,
          systemPrompt: `${buildLanguagePrompt(langStyle)}\n\nYou summarize web search results concisely with bullet points and source links.`,
        });
        await chatStore.appendToConversation(cmdCtxKey, { role: 'user', content: fullText });
        if (summary) {
          await chatStore.appendToConversation(cmdCtxKey, { role: 'assistant', content: summary });
        }
        return { action: 'reply', to: jid, message: summary || 'No results found for "' + searchQuery + '".' };
      }

      // 5. REPLY HELPER: /jarvis reply this or /jarvis reply [tone]
      const replyPattern = /^(\/)?(reply\s+(this|it)|help\s+me\s+reply|suggest\s+(a\s+)?reply|how\s+(should\s+)?(i\s+)?reply|reply\s+to\s+this|reply)\b/i;
      const replyMatch = query.match(replyPattern);
      if (replyMatch) {
        let quoted = extractQuotedMessage(msg);
        let quotedText = quoted?.text;
        let quotedSender = quoted?.sender || 'Sender';

        if (!quotedText) {
          const recentMsgs = whatsapp.getMessages(jid, 2);
          const prev = recentMsgs.find((m: any) => m.key?.id !== msg.key?.id);
          if (prev) {
            quotedText = buildFullText(prev);
            quotedSender = prev.pushName || prev.key?.participant?.split('@')[0] || 'Sender';
          }
        }

        if (!quotedText || !quotedText.trim()) {
          return {
            action: 'reply',
            to: jid,
            message: `💡 *Reply Helper:*\nPlease reply to (quote) the message you want help replying to, then type: *${rawPrefix} reply [tone or instruction]*\n\nExample: *${rawPrefix} reply politely decline the offer*`,
          };
        }

        const recentMsgs = [...whatsapp.getMessages(jid, 25)].reverse();
        const extraInstruction = query.slice(replyMatch[0].length).trim();

        const contextLines = recentMsgs.map((m: any) => {
          const name = m.pushName || m.key?.participant?.split('@')[0] || 'Unknown';
          const t = m.messageTimestamp ? new Date(m.messageTimestamp * 1000).toLocaleString() : '';
          const txt = buildFullText(m);
          return txt ? `[${t}] ${name}: ${txt}` : null;
        }).filter(Boolean).join('\n');

        const replyPrompt = [
          'Reply to this WhatsApp message. Output ONLY my reply — nothing else.',
          '',
          `Message I am replying to: "${quotedText}"`,
          `From: ${quotedSender}`,
          '',
          'Conversation so far (oldest first):',
          contextLines || '(no previous messages)',
          '',
          extraInstruction ? `Style request: ${extraInstruction}` : '',
          '',
          'My reply:',
        ].filter(Boolean).join('\n');

        const aiReply = await queryAI(replyPrompt, {
          ...aiOpts,
          systemPrompt: 'You reply to WhatsApp messages. Given a message and conversation context, output ONLY the raw reply text — no explanations, no quotes, no labels, no introductions. Just the message to send.',
          senderInfo: undefined,
          maxTokens: 512,
          wordLimit: 100,
        });

        if (!aiReply || !aiReply.trim()) {
          return { action: 'reply', to: jid, message: 'Could not generate a reply. Try explaining the tone you want.' };
        }

        await chatStore.appendToConversation(cmdCtxKey, { role: 'user', content: fullText });
        await chatStore.appendToConversation(cmdCtxKey, { role: 'assistant', content: aiReply.trim() });
        return { action: 'reply', to: jid, message: aiReply.trim() };
      }

      // 6. READ / SUMMARIZE CHAT: /jarvis read [N] or /jarvis summarize [N]
      const readPattern = /^(\/)?(read|summarize|catchup)\b/i;
      const readMatch = query.match(readPattern);
      if (readMatch) {
        const rest = query.slice(readMatch[0].length).trim();
        const numMatch = rest.match(/\d+/);
        const N = numMatch ? Math.min(parseInt(numMatch[0]), 100) : 30;

        await whatsapp.sendMessageQueued(jid, { text: `Let me check the last ${N} messages...` });

        const rawMsgs = whatsapp.getMessages(jid, N);
        if (rawMsgs.length === 0) {
          return { action: 'reply', to: jid, message: 'No messages found in this conversation.' };
        }

        const ordered = [...rawMsgs].reverse();
        const formatLine = (m: any): string | null => {
          const name = m.pushName || m.key?.participant?.split('@')[0] || 'Unknown';
          const t = m.messageTimestamp
            ? new Date(m.messageTimestamp * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
            : '';
          const txt = buildFullText(m);
          if (txt) return `${name} (${t}): ${txt}`;
          if (m.message?.imageMessage) return `${name} (${t}): (📷 photo)`;
          if (m.message?.videoMessage) return `${name} (${t}): (🎥 video)`;
          if (m.message?.audioMessage) return `${name} (${t}): (🎵 audio)`;
          if (m.message?.stickerMessage) return `${name} (${t}): (sticker)`;
          return null;
        };

        const lines = ordered.map(formatLine).filter(Boolean) as string[];
        if (lines.length === 0) {
          return { action: 'reply', to: jid, message: 'No text messages found in the last ' + N + ' messages.' };
        }

        if (lines.length <= 15 && readMatch[2].toLowerCase() === 'read') {
          const formatted = lines.map((l, i) => `${i + 1}. ${l}`).join('\n');
          return {
            action: 'reply',
            to: jid,
            message: `Here are the last ${lines.length} messages:\n\n${formatted}`,
          };
        }

        const summaryPrompt = [
          'Summarize the last ' + lines.length + ' messages from this WhatsApp conversation.',
          '',
          'MESSAGES:',
          lines.map((l, i) => `${i + 1}. ${l}`).join('\n'),
          '',
          'Give me:',
          '- Main topics discussed',
          '- Key points or decisions made',
          '- Any action items, questions, or deadlines',
          '',
          'Format with bullet points. No introductions — just the content.',
        ].join('\n');

        const summary = await queryAI(summaryPrompt, {
          ...aiOpts,
          systemPrompt: 'You summarize WhatsApp conversations. Output only the formatted summary, no introductions or meta-commentary.',
          senderInfo: undefined,
          maxTokens: 1024,
          wordLimit: 300,
        });

        await chatStore.appendToConversation(cmdCtxKey, { role: 'user', content: fullText });
        if (summary) {
          await chatStore.appendToConversation(cmdCtxKey, { role: 'assistant', content: summary });
        }
        return { action: 'reply', to: jid, message: summary || 'Could not summarize the conversation.' };
      }

      // 7. DIRECT AI QUERY WITH VISION SUPPORT
      const cmdMediaInfo = getMessageMediaInfo(msg);
      let cmdImageBuffers: { base64: string; mime: string }[] = [];
      let cmdImageCaptions = '';
      if (cmdMediaInfo?.type === 'image') {
        const downloaded = await downloadMessageImage(msg, sock);
        if (downloaded) {
          cmdImageBuffers = [downloaded];
          cmdImageCaptions = cmdMediaInfo.caption
            ? `[The user sent an image with caption: "${cmdMediaInfo.caption}"]`
            : '[The user sent an image]';
        }
      }

      const visionAiOpts = {
        ...aiOpts,
        images: cmdImageBuffers.length > 0 ? cmdImageBuffers : undefined,
        imageCaptions: cmdImageCaptions || undefined,
      };

      let reply = await queryAIWithSearch(query, visionAiOpts);
      if (!reply) return null;

      // Validate language compliance against the active language style
      if (langStyle === 'english' && hasBengaliScript(reply)) {
        const corrected = await correctLanguage(query, reply, 'english', aiOpts);
        if (corrected) reply = corrected;
      } else if (langStyle === 'bangla' && !hasBengaliScript(reply)) {
        const corrected = await correctLanguage(query, reply, 'bangla', aiOpts);
        if (corrected) reply = corrected;
      } else if (langStyle === 'banglish' && hasBengaliScript(reply)) {
        const corrected = await correctLanguage(query, reply, 'banglish', aiOpts);
        if (corrected) reply = corrected;
      }

      await chatStore.appendToConversation(cmdCtxKey, { role: 'user', content: fullText });
      await chatStore.appendToConversation(cmdCtxKey, { role: 'assistant', content: reply });
      return { action: 'reply', to: jid, message: reply };
    } catch (e: any) {
      console.error('[Command Mode] AI error:', e.message || e);
      return null;
    }
  },
};

const autoreply: ModeHandler = {
  id: 'autoreply', name: 'Auto-Reply',
  description: 'Keyword-based auto-reply to all incoming messages',
  icon: 'Bot',
  onMessage: async ({ msg, settings, autoreplyRules }) => {
    if (msg.key.fromMe) return null;
    const text = buildFullText(msg);
    if (!text) return null;
    const reply = await matchAutoReply(text, autoreplyRules, settings);
    if (reply) return { action: 'reply', message: reply };
    return null;
  },
};

const autoReplyAll: ModeHandler = {
  id: 'auto-reply-all', name: 'Auto Reply All',
  description: 'AI replies to every incoming message on your behalf with conversation context.',
  icon: 'ReplyAll',
  onMessage: async ({ msg, sock, config, settings }) => {
    if (msg.key.fromMe) return null;
    const fullText = buildFullText(msg);
    if (!fullText) return null;
    if (isDuplicate(msg)) return null;

    const jid = msg.key.remoteJid || '';
    const ctxKey = 'wa-' + normalizeJid(jid);
    const history = chatStore.readConversation(ctxKey);
    if (history.length > 0) {
      console.log(`[Auto Reply All] Full conversation (${history.length} messages):\n${history.map((m, i) => `  ${m.role === 'user' ? '👤' : '🤖'} ${m.content}`).join('\n')}`);
    }
    const maxCtx = settings.contextMessages || 20;
    const ctx = history.slice(-maxCtx).map(m => ({
      ...m,
      content: truncateWords(m.content, settings.contextWordLimit || 500),
    }));

    // Check if message has images for vision support
    const mediaInfo = getMessageMediaInfo(msg);
    let imageBuffers: { base64: string; mime: string }[] = [];
    let imageCaptions = '';
    if (mediaInfo?.type === 'image') {
      const downloaded = await downloadMessageImage(msg, sock);
      if (downloaded) {
        imageBuffers = [downloaded];
        imageCaptions = mediaInfo.caption
          ? `[The user sent an image with caption: "${mediaInfo.caption}"]`
          : '[The user sent an image]';
      }
    }
    try {
      const provider: 'ollama' | 'groq' | 'cerebras' | 'llm7' = settings.aiProvider || 'ollama';
      const model = provider === 'ollama'
        ? (settings.aiModel || 'qwen2.5:0.5b')
        : provider === 'cerebras'
          ? (settings.aiModel || 'gpt-oss-120b')
          : provider === 'llm7'
            ? (settings.llm7Model || 'default')
            : (settings.aiModel || 'llama-3.1-8b-instant');

      // Follow Language Mode's active language
      const langStyle = getActiveLanguageStyle();
      const langPrompt = buildLanguagePrompt(langStyle);
      const personaMode: 'assistant' | 'friend' | 'clone' = settings.aiPersonalityMode || 'assistant';
      const profileData = userProfile.getProfile();
      const writingStyleData = getWritingStyle();
      const basePrompt = config.systemPrompt
        ? `${config.systemPrompt}${buildProfileContext(profileData)}${writingStyleData && writingStyleData.samples.length > 0 ? `\n\nYour most recent messages for reference:\n${writingStyleData.samples.slice(0, 3).map((s: string) => `- "${s}"`).join('\n')}\n\nUse these as a reference for natural length and tone — match their overall style without overthinking it.` : ''}`
        : buildSystemPrompt(personaMode, profileData, settings.aiSystemPrompt, writingStyleData);
      const memoryCtx = buildMemoryContext(fullText);
      const summary = chatStore.readSummary(ctxKey);
      const systemPrompt = `${langPrompt}\n\n${basePrompt}${memoryCtx}
${summary ? `\n\nPREVIOUS CONVERSATION SUMMARY (for context about earlier topics):\n${summary}` : ''}

[Reply to ...] sections in the user's message show quoted messages they are replying to. Use them as context.`;

      const aiOpts = {
        provider, model,
        apiKey: provider === 'cerebras' ? settings.aiCerebrasApiKey : provider === 'llm7' ? settings.aiLlm7ApiKey : settings.aiApiKey,
        apiKeys: provider === 'llm7' ? settings.aiLlm7ApiKeys : settings.aiApiKeys,
        ollamaUrl: settings.aiOllamaUrl,
        systemPrompt,
        messages: ctx,
        maxTokens: settings.contextTokenLimit || 1024,
        wordLimit: settings.contextWordLimit,
        temperature: getModeTemperature(personaMode),
        senderInfo: getSenderInfo(msg),
        images: imageBuffers.length > 0 ? imageBuffers : undefined,
        imageCaptions: imageCaptions || undefined,
      };

      let aiReply = await queryAI(fullText, aiOpts);
      if (!aiReply) return null;

      // Validate language compliance
      if (langStyle === 'english' && hasBengaliScript(aiReply)) {
        const c = await correctLanguage(fullText, aiReply, 'english', aiOpts);
        if (c) aiReply = c;
      } else if (langStyle === 'bangla' && !hasBengaliScript(aiReply)) {
        const c = await correctLanguage(fullText, aiReply, 'bangla', aiOpts);
        if (c) aiReply = c;
      } else if (langStyle === 'banglish' && hasBengaliScript(aiReply)) {
        const c = await correctLanguage(fullText, aiReply, 'banglish', aiOpts);
        if (c) aiReply = c;
      }

      await chatStore.appendToConversation(ctxKey, { role: 'user', content: fullText });
      await chatStore.appendToConversation(ctxKey, { role: 'assistant', content: aiReply });
      chatStore.summarizeConversation(ctxKey, queryAI, { provider, model, apiKey: provider === 'cerebras' ? settings.aiCerebrasApiKey : provider === 'llm7' ? settings.aiLlm7ApiKey : settings.aiApiKey, apiKeys: provider === 'llm7' ? settings.aiLlm7ApiKeys : settings.aiApiKeys, ollamaUrl: settings.aiOllamaUrl });
      return { action: 'reply', message: aiReply };
    } catch (e: any) {
      console.error('[Auto Reply All] AI error:', e.message || e);
      return null;
    }
  },
};

const schedulerMode: ModeHandler = {
  id: 'scheduler', name: 'Scheduler',
  description: 'Send scheduled messages at set times (configure in Scheduler panel)',
  icon: 'Clock',
};

const aiSchedulerMode: ModeHandler = {
  id: 'ai-scheduler', name: 'AI Scheduler',
  description: 'Run AI-powered tasks on a schedule. The AI gathers context and sends smart results.',
  icon: 'BrainCircuit',
};

// --- Persistent conversation context for AI Chat ---
// isDuplicate / markReplied are imported from ./state
export { isDuplicate, markReplied } from './state';

// --- AI Chat: talk to AI in a group or DM ---
const aiChat: ModeHandler = {
  id: 'ai-chat', name: 'AI Chat',
  description: 'Talk to AI in designated groups and DMs. Your messages get AI replies with web search.',
  icon: 'Brain',
  onMessage: async ({ msg, sock, config, settings }) => {
    const jid = msg.key.remoteJid || '';
    const raw: string[] = (Array.isArray(config.chatGroupJids) && config.chatGroupJids.length > 0)
      ? config.chatGroupJids
      : (config.chatGroupJid ? [config.chatGroupJid] : []);

    const respondToAllDms = config.respondToAllDms === true || raw.includes('*') || raw.includes('all');
    if (raw.length === 0 && !respondToAllDms) return null;

    const fromMe = !!msg.key.fromMe;
    const isGroup = jid.endsWith('@g.us');

    // Self-chat detection (talking to your own number / Me)
    const myPhoneDigits = (whatsapp.userJid || '').split('@')[0].replace(/\D/g, '');
    const myLidNorm = normalizeJid(whatsapp.lidJid || '');
    const resolvedJid = normalizeJid(whatsapp.resolveJid(jid));
    const jidDigits = resolvedJid.replace(/\D/g, '');

    const isSelfChat = !isGroup && (
      (Boolean(myPhoneDigits) && jidDigits === myPhoneDigits) ||
      (Boolean(myLidNorm) && resolvedJid === myLidNorm) ||
      (Boolean(whatsapp.userJid) && normalizeJid(whatsapp.resolveJid(jid)).replace(/\D/g, '') === myPhoneDigits)
    );

    // Matching logic: check if this chat/DM is targeted
    let jidMatch = false;
    if (respondToAllDms && !isGroup) {
      jidMatch = true;
    } else {
      jidMatch = raw.some((aj: string) => {
        if (!aj) return false;
        const ajClean = String(aj).trim();
        if (ajClean === 'me' || ajClean === 'self') return isSelfChat;
        if (resolvedJid === normalizeJid(whatsapp.resolveJid(ajClean))) return true;
        const ajDigits = ajClean.split('@')[0].replace(/\D/g, '');
        if (ajDigits && jidDigits && ajDigits === jidDigits) return true;
        if (isSelfChat && myPhoneDigits && ajDigits === myPhoneDigits) return true;
        return false;
      });
    }

    if (!jidMatch) return null;

    console.log(`[AI Chat] Matched JID ${jid} (resolved=${resolvedJid}, isSelfChat=${isSelfChat}) in allowed list`);

    // In regular DMs (non-self) or groups, do NOT reply to your own messages (sent from phone/desktop)
    if (fromMe && !isSelfChat) {
      console.log(`[AI Chat] Skipped own message in non-self ${isGroup ? 'group' : 'DM'}`);
      return null;
    }

    const text = buildFullText(msg);
    if (!text) return null;
    if (isDuplicate(msg)) {
      console.log(`[AI Chat] Skipped duplicate (own reply echo): "${text}"`);
      return null;
    }

    console.log(`[AI Chat] Processing ${fromMe ? 'OWN' : 'external'} message in ${isGroup ? 'group' : isSelfChat ? 'SELF-CHAT' : 'DM'}: "${text}"`);

    // Check if message has images for vision support
    const mediaInfo = getMessageMediaInfo(msg);
    let imageBuffers: { base64: string; mime: string }[] = [];
    let imageCaptions = '';
    if (mediaInfo?.type === 'image') {
      const downloaded = await downloadMessageImage(msg, sock);
      if (downloaded) {
        imageBuffers = [downloaded];
        imageCaptions = mediaInfo.caption
          ? `[The user sent an image with caption: "${mediaInfo.caption}"]`
          : '[The user sent an image]';
      }
    }

    try {
      const provider: 'ollama' | 'groq' | 'cerebras' | 'llm7' = settings.aiProvider || 'ollama';
      const model = provider === 'ollama'
        ? (settings.aiModel || 'qwen2.5:0.5b')
        : provider === 'cerebras'
          ? (settings.aiModel || 'gpt-oss-120b')
          : provider === 'llm7'
            ? (settings.llm7Model || 'default')
            : (settings.aiModel || 'llama-3.1-8b-instant');

      const ctxKey = 'wa-' + normalizeJid(jid);
      const history = chatStore.readConversation(ctxKey);
      if (history.length > 0) {
        console.log(`[AI Chat] Full conversation (${history.length} messages):\n${history.map((m, i) => `  ${m.role === 'user' ? '👤' : '🤖'} ${m.content}`).join('\n')}`);
      }
      const maxCtx = settings.contextMessages || 20;
      const wordLimit = settings.contextWordLimit || 500;
      const ctx = history.slice(-maxCtx).map(m => ({
        ...m,
        content: truncateWords(m.content, wordLimit),
      }));
      const summary = chatStore.readSummary(ctxKey);

      // Follow Language Mode's active language
      const langStyle = getActiveLanguageStyle();
      const langPrompt = buildLanguagePrompt(langStyle);

      const profileData = userProfile.getProfile();
      const writingStyleData = getWritingStyle();
      const personaMode = settings.aiPersonalityMode || 'assistant';
      let basePrompt = config.systemPrompt
        ? `${config.systemPrompt}${buildProfileContext(profileData)}${writingStyleData && writingStyleData.samples.length > 0 ? `\n\nYour most recent messages for reference:\n${writingStyleData.samples.slice(0, 3).map((s: string) => `- "${s}"`).join('\n')}\n\nUse these as a reference for natural length and tone — match their overall style without overthinking it.` : ''}`
        : buildSystemPrompt(personaMode, profileData, settings.aiSystemPrompt, writingStyleData);
      if (summary) {
        basePrompt += `\n\nPREVIOUS CONVERSATION SUMMARY (use this for context about earlier topics):\n${summary}`;
      }
      const memoryCtx = buildMemoryContext(text);
      basePrompt = `${langPrompt}\n\n${basePrompt}${memoryCtx}

[Reply to ...] sections in the user's message show quoted messages they are replying to. Use them as context.`;

      const aiOpts = {
        provider,
        model: model as string,
        apiKey: provider === 'cerebras' ? settings.aiCerebrasApiKey : provider === 'llm7' ? settings.aiLlm7ApiKey : settings.aiApiKey,
        apiKeys: provider === 'llm7' ? settings.aiLlm7ApiKeys : settings.aiApiKeys,
        ollamaUrl: settings.aiOllamaUrl,
        systemPrompt: basePrompt,
        messages: ctx,
        maxTokens: settings.contextTokenLimit || 1024,
        wordLimit: settings.contextWordLimit,
        temperature: getModeTemperature(personaMode),
        senderInfo: getSenderInfo(msg),
        images: imageBuffers.length > 0 ? imageBuffers : undefined,
        imageCaptions: imageCaptions || undefined,
      };

      let reply = await queryAIWithSearch(text, aiOpts);

      // Validate language compliance
      if (reply) {
        if (langStyle === 'english' && hasBengaliScript(reply)) {
          const c = await correctLanguage(text, reply, 'english', aiOpts);
          if (c) reply = c;
        } else if (langStyle === 'bangla' && !hasBengaliScript(reply)) {
          const c = await correctLanguage(text, reply, 'bangla', aiOpts);
          if (c) reply = c;
        } else if (langStyle === 'banglish' && hasBengaliScript(reply)) {
          const c = await correctLanguage(text, reply, 'banglish', aiOpts);
          if (c) reply = c;
        }
      }

      await chatStore.appendToConversation(ctxKey, { role: 'user', content: text });
      if (reply) {
        await chatStore.appendToConversation(ctxKey, { role: 'assistant', content: reply });
      }
      chatStore.summarizeConversation(ctxKey, queryAI, { provider, model, apiKey: provider === 'cerebras' ? settings.aiCerebrasApiKey : provider === 'llm7' ? settings.aiLlm7ApiKey : settings.aiApiKey, apiKeys: provider === 'llm7' ? settings.aiLlm7ApiKeys : settings.aiApiKeys, ollamaUrl: settings.aiOllamaUrl });
      return { action: 'reply', to: jid, message: reply || '(no response)' };
    } catch (e: any) {
      const provider: 'ollama' | 'groq' | 'cerebras' | 'llm7' = settings.aiProvider || 'ollama';
      const label = provider === 'ollama' ? 'Local (Ollama)' : provider === 'cerebras' ? 'Cerebras' : provider === 'llm7' ? 'LLM7' : 'API (Groq)';
      const errMsg = e?.message || String(e);
      console.error(`[AI Chat] ${label} error:`, errMsg);
      return { action: 'reply', to: jid, message: `🤖 [${label} Error]\n${errMsg}` };
    }
    return null;
  },
};

// --- Hybrid Chat: intelligent chat + agent detection for WhatsApp ---
const hybridChat: ModeHandler = {
  id: 'hybrid-chat',
  name: 'Hybrid Chat',
  description: 'Smart AI chat that detects tasks and executes them automatically. Normal conversation gets replies, goals run PC actions — all in one mode.',
  icon: 'Bot',
  onMessage: async ({ msg, sock, config, settings }) => {
    const jid = msg.key.remoteJid || '';
    if (msg.key.fromMe) return null;
    const raw = (Array.isArray(config.chatGroupJids) && config.chatGroupJids.length > 0)
      ? config.chatGroupJids
      : (config.chatGroupJid ? [config.chatGroupJid] : []);
    if (raw.length === 0) return null;
    const resolvedJid = normalizeJid(whatsapp.resolveJid(jid));
    const jidMatch = raw.some((aj: string) => resolvedJid === normalizeJid(whatsapp.resolveJid(aj)));
    if (!jidMatch) return null;

    const text = buildFullText(msg);
    if (!text) return null;
    if (isDuplicate(msg)) return null;

    const normJid = normalizeJid(jid);

    // Handle image attachments
    const mediaInfo = getMessageMediaInfo(msg);
    let imageBuffers: { base64: string; mime: string }[] = [];
    let imageCaptions = '';
    if (mediaInfo?.type === 'image') {
      const downloaded = await downloadMessageImage(msg, sock);
      if (downloaded) {
        imageBuffers = [downloaded];
        imageCaptions = mediaInfo.caption
          ? `[The user sent an image with caption: "${mediaInfo.caption}"]`
          : '[The user sent an image]';
      }
    }

    try {
      const provider: 'ollama' | 'groq' | 'cerebras' | 'llm7' = settings.aiProvider || 'ollama';
      const model = provider === 'ollama'
        ? (settings.aiModel || 'qwen2.5:0.5b')
        : provider === 'cerebras'
          ? (settings.aiModel || 'gpt-oss-120b')
          : provider === 'llm7'
            ? (settings.llm7Model || 'default')
            : (settings.aiModel || 'llama-3.1-8b-instant');

      const aiSettings = {
        provider,
        model: model as string,
        apiKey: provider === 'cerebras' ? settings.aiCerebrasApiKey : provider === 'llm7' ? settings.aiLlm7ApiKey : settings.aiApiKey,
        apiKeys: provider === 'llm7' ? settings.aiLlm7ApiKeys : settings.aiApiKeys,
        ollamaUrl: settings.aiOllamaUrl,
      };

      // Read conversation history
      const ctxKey = 'wa-' + normJid;
      const history = chatStore.readConversation(ctxKey);
      const maxCtx = settings.contextMessages || 20;
      const wordLimit = settings.contextWordLimit || 500;
      const ctx = history.slice(-maxCtx).map(m => ({
        ...m,
        content: truncateWords(m.content, wordLimit),
      }));

      // Build full message with image context
      const fullText = imageCaptions ? `${imageCaptions}\n\n${text}` : text;

      // Build conversation summary for long-term context
      const summary = chatStore.readSummary(ctxKey);

      // Build language mode context
      const langStyle = getActiveLanguageStyle();
      const langPrompt = buildLanguagePrompt(langStyle);

      // Build user profile context
      const profileData = userProfile.getProfile();
      const profileCtx = buildProfileContext(profileData);

      // Build writing style samples
      const writingStyleData = getWritingStyle();
      const writingCtx = writingStyleData && writingStyleData.samples && writingStyleData.samples.length > 0
        ? `Your writing style samples (match this tone/length):\n${writingStyleData.samples.slice(0, 3).map((s: string) => `- "${s}"`).join('\n')}`
        : '';

      // Build memory context (archived group messages)
      const memoryCtx = buildMemoryContext(text);

      // Build sender info
      const senderInfo = getSenderInfo(msg);

      // Combine all extra context
      const extraParts: string[] = [];
      if (summary) extraParts.push(`Conversation summary (context from earlier chats):\n${summary}`);
      if (langPrompt) extraParts.push(langPrompt);
      if (profileCtx) extraParts.push(profileCtx);
      if (writingCtx) extraParts.push(writingCtx);
      if (memoryCtx) extraParts.push(memoryCtx);
      extraParts.push(`Sender info:\nName: ${senderInfo.name}\nJID: ${senderInfo.jid}`);
      const extraSystemContext = extraParts.join('\n\n');

      // Collect files/screenshots from agent execution
      const pendingFiles: { filePath: string; caption: string }[] = [];

      const result = await queryHybrid(
        fullText,
        ctx as any,
        aiSettings,
        async (type, data) => {
          try {
            if (type === 'agent-loop-think') {
              const thought = data.thought || '';
              if (thought) {
                await whatsapp.sendMessageQueued(jid, { text: `💭 ${thought}` });
              }
            } else if (type === 'agent-loop-action') {
              const tool = data.tool || '';
              const params = data.params || {};
              const paramsStr = Object.keys(params).length > 0
                ? JSON.stringify(params).slice(0, 150)
                : '';
              await whatsapp.sendMessageQueued(jid, { text: `⚡ ${tool}${paramsStr ? ` (${paramsStr})` : ''}` });
            } else if (type === 'agent-loop-result') {
              if (data.filePath && !data.isDirectory) {
                const captionMap: Record<string, string> = {
                  takeScreenshot: '📸 Screenshot',
                  screenshot: '📸 Screenshot',
                  captureWebcam: '📷 Webcam photo',
                  recordAudio: '🎤 Audio recording',
                  sendFileToChat: '📎 File',
                  readFile: '📄 File',
                  openFolder: '📂 Folder',
                  downloadFile: '📥 Download',
                };
                pendingFiles.push({ filePath: data.filePath, caption: captionMap[data.action] || data.action || '📎 Attachment' });
              }
            } else if (type === 'agent-loop-status') {
              if (data.status === 'completed') {
                activeAgentSessions.delete(normJid);
                await chatStore.appendToConversation(ctxKey, { role: 'user', content: text });
                await chatStore.appendToConversation(ctxKey, { role: 'assistant', content: `[Agent] ${data.summary || 'Task completed.'}` });
                chatStore.summarizeConversation(ctxKey, queryAI, aiSettings);
                await whatsapp.sendMessageQueued(jid, { text: `✅ *Done!*\n\n${data.summary || ''}` });
                for (const f of pendingFiles) {
                  await sendFileToWhatsApp(jid, f.filePath, f.caption);
                }
              } else if (data.status === 'failed') {
                activeAgentSessions.delete(normJid);
                for (const f of pendingFiles) {
                  await sendFileToWhatsApp(jid, f.filePath, f.caption);
                }
                await chatStore.appendToConversation(ctxKey, { role: 'user', content: text });
                await chatStore.appendToConversation(ctxKey, { role: 'assistant', content: `[Agent failed] ${data.summary || ''}` });
                chatStore.summarizeConversation(ctxKey, queryAI, aiSettings);
                await whatsapp.sendMessageQueued(jid, { text: `❌ *Failed.*\n\n${data.summary || ''}` });
              } else if (data.status === 'cancelled') {
                activeAgentSessions.delete(normJid);
                for (const f of pendingFiles) {
                  await sendFileToWhatsApp(jid, f.filePath, f.caption);
                }
                await chatStore.appendToConversation(ctxKey, { role: 'assistant', content: `[Agent cancelled] ${data.summary || ''}` });
                chatStore.summarizeConversation(ctxKey, queryAI, aiSettings);
                await whatsapp.sendMessageQueued(jid, { text: `⚠️ *Cancelled.*\n\n${data.summary || ''}` });
              }
            }
          } catch (cbErr: any) {
            console.error('[HybridChat] Event callback error:', cbErr.message || cbErr);
          }
        },
        extraSystemContext
      );

      if (result.type === 'chat') {
        const { reply } = extractThinking(result.content);
        await chatStore.appendToConversation(ctxKey, { role: 'user', content: text });
        if (reply) {
          await chatStore.appendToConversation(ctxKey, { role: 'assistant', content: reply });
        }
        chatStore.summarizeConversation(ctxKey, queryAI, aiSettings);

        // Validate language compliance for chat responses
        let finalReply = reply || '(no response)';
        if (langStyle === 'english' && hasBengaliScript(finalReply)) {
          const c = await correctLanguage(text, finalReply, 'english', { provider, model: model as string, apiKey: provider === 'cerebras' ? settings.aiCerebrasApiKey : provider === 'llm7' ? settings.aiLlm7ApiKey : settings.aiApiKey, apiKeys: provider === 'llm7' ? settings.aiLlm7ApiKeys : settings.aiApiKeys, ollamaUrl: settings.aiOllamaUrl });
          if (c) finalReply = c;
        } else if (langStyle === 'bangla' && !hasBengaliScript(finalReply)) {
          const c = await correctLanguage(text, finalReply, 'bangla', { provider, model: model as string, apiKey: provider === 'cerebras' ? settings.aiCerebrasApiKey : provider === 'llm7' ? settings.aiLlm7ApiKey : settings.aiApiKey, apiKeys: provider === 'llm7' ? settings.aiLlm7ApiKeys : settings.aiApiKeys, ollamaUrl: settings.aiOllamaUrl });
          if (c) finalReply = c;
        } else if (langStyle === 'banglish' && hasBengaliScript(finalReply)) {
          const c = await correctLanguage(text, finalReply, 'banglish', { provider, model: model as string, apiKey: provider === 'cerebras' ? settings.aiCerebrasApiKey : provider === 'llm7' ? settings.aiLlm7ApiKey : settings.aiApiKey, apiKeys: provider === 'llm7' ? settings.aiLlm7ApiKeys : settings.aiApiKeys, ollamaUrl: settings.aiOllamaUrl });
          if (c) finalReply = c;
        }

        return { action: 'reply', message: finalReply };
      } else {
        activeAgentSessions.set(normJid, result.sessionId);
        return { action: 'block' };
      }
    } catch (e: any) {
      const errMsg = e?.message || String(e);
      console.error('[HybridChat] Error:', errMsg);
      return { action: 'reply', message: `🤖 [Hybrid Chat Error]\n${errMsg}` };
    }
  },
};

async function sendFileToWhatsApp(jid: string, filePath: string, caption?: string) {
  try {
    const ext = filePath.split('.').pop()?.toLowerCase() || '';
    const imageExts = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'];
    const stat = await fsp.stat(filePath).catch(() => null);
    if (!stat || !stat.isFile()) return;
    const buffer = await fsp.readFile(filePath);
    if (imageExts.includes(ext)) {
      await whatsapp.sendMessageQueued(jid, { image: buffer, caption: caption || '' });
    } else {
      const fileName = filePath.replace(/\\/g, '/').split('/').pop() || 'file';
      await whatsapp.sendMessageQueued(jid, { document: buffer, mimetype: 'application/octet-stream', fileName });
    }
  } catch (e: any) {
    console.error(`[SendFile] Failed to send file ${filePath}:`, e.message || e);
  }
}

// --- AI Sender: tell the bot to send a message to someone ---
const aiSender: ModeHandler = {
  id: 'ai-sender', name: 'AI Sender',
  description: 'Tell the AI to message someone. Type "tell John I will be late" and it sends that message to John.',
  icon: 'Send',
  onMessage: async ({ msg, config, settings }) => {
    const jid = msg.key.remoteJid || '';
    const triggerGroup = config.triggerGroupJid || '';
    if (triggerGroup && normalizeJid(jid) !== normalizeJid(triggerGroup)) return null;
    const text = buildFullText(msg);
    if (!text) return null;
    if (isDuplicate(msg)) return null;

    const prefix = (config.prefix || 'tell ').toLowerCase();
    if (!text.toLowerCase().startsWith(prefix)) return null;

    const rest = text.slice(prefix.length).trim();
    const firstSpace = rest.indexOf(' ');
    if (firstSpace < 0) return null;
    const targetName = rest.substring(0, firstSpace).trim();
    const message = rest.substring(firstSpace + 1).trim();
    if (!targetName || !message) return null;

    const results = whatsapp.findContact(targetName);
    if (results.length === 0) {
      return { action: 'reply', message: `Could not find contact "${targetName}"` };
    }
    const targetJid = results[0].jid;
    try {
      await whatsapp.sendMessageQueued(targetJid, { text: message });
      return { action: 'reply', message: `✅ Message sent to ${results[0].name || targetName}` };
    } catch (e) {
      console.error('[AI Sender] Send failed:', e);
      return { action: 'reply', message: `Failed to send message to ${targetName}` };
    }
  },
};

// --- Language Mode: Passive language controller for all AI modes ---
// (Language helpers are imported from ./language: getActiveLanguageStyle,
//  buildLanguagePrompt, hasBengaliScript, correctLanguage, detectLanguageSwitch, STYLE_TAGS)
import { detectLanguageSwitch, STYLE_TAGS } from './language';

const languageMode: ModeHandler = {
  id: 'language-mode',
  name: 'Language',
  description: 'Controls language for all AI modes. Default: English. Say "speak Bangla" or "Banglish" to switch.',
  icon: 'Languages',
  onMessage: async ({ msg, config }) => {
    if (msg.key.fromMe) return null;
    const text = extractText(msg);
    if (!text) return null;

    // Detect language switch request and persist it — never replies (passive controller)
    const currentStyle = config.style || 'english';
    const requestedStyle = detectLanguageSwitch(text);
    if (requestedStyle && requestedStyle !== currentStyle) {
      try { updateMode('language-mode', { config: { style: requestedStyle, systemPrompt: '' } }); } catch {}
    }

    return null; // Passive — let other modes handle the reply
  },
};

// --- Silent Historian: silently archive group messages for later query ---
const silentHistorian: ModeHandler = {
  id: 'silent-historian', name: 'Silent Historian',
  description: 'Silently archives all messages in watched groups. Query the archive via the Memory panel or a designated chat.',
  icon: 'BookOpen',
  onMessage: async ({ msg, config, settings }) => {
    const jid = msg.key.remoteJid || '';
    if (!jid.endsWith('@g.us')) return null;
    if (msg.key.fromMe) return null;

    const watchedJids: string[] = (config.watchedGroups || []).map(normalizeJid);
    const normJid = normalizeJid(jid);

    if (watchedJids.length > 0 && !watchedJids.some(w => w === normJid)) return null;

    // Resolve group name from cached groups
    let groupName = jid;
    try {
      const group = whatsapp.groups.find((g: any) => normalizeJid(g.jid) === normJid);
      if (group) groupName = group.name || group.subject || jid;
    } catch {}

    const maxMessages = typeof config.maxMessages === 'number' ? config.maxMessages : 50000;

    // Archive silently — no reply
    try {
      memoryStore.archiveMessage(jid, groupName, msg, maxMessages);
    } catch (e) {
      console.error('[Silent Historian] Archive error:', e);
    }

    // Check if this chat is also the query chat — if so, process as query
    const queryJid = config.queryChatJid || '';
    if (queryJid && normalizeJid(jid) === normalizeJid(queryJid)) {
      const text = buildFullText(msg);
      if (!text) return null;

      try {
        const provider: 'ollama' | 'groq' | 'cerebras' | 'llm7' = settings.aiProvider || 'ollama';
        const model = provider === 'ollama'
          ? (settings.aiModel || 'qwen2.5:0.5b')
          : provider === 'cerebras'
            ? (settings.aiModel || 'gpt-oss-120b')
            : provider === 'llm7'
              ? (settings.llm7Model || 'default')
              : (settings.aiModel || 'llama-3.1-8b-instant');

        const aiOpts = { provider, model, apiKey: provider === 'cerebras' ? settings.aiCerebrasApiKey : provider === 'llm7' ? settings.aiLlm7ApiKey : settings.aiApiKey, apiKeys: provider === 'llm7' ? settings.aiLlm7ApiKeys : settings.aiApiKeys, ollamaUrl: settings.aiOllamaUrl };
        const result = await memoryStore.queryMemory(text, queryAI, aiOpts);

        let reply = result.answer;
        if (result.matches > 0) {
          reply += `\n\n_(Found ${result.matches} relevant message${result.matches !== 1 ? 's' : ''} in ${result.groups.length} group${result.groups.length !== 1 ? 's' : ''})_`;
        }

        return { action: 'reply', message: reply };
      } catch (e: any) {
        console.error('[Silent Historian] Query error:', e);
        return { action: 'reply', message: 'Memory query error: ' + (e.message || 'Unknown error') };
      }
    }

    return null;
  },
};

// --- Informer: one-time AI away message per person per day ---
const informedToday = new Set<string>();

function isInformedToday(jid: string): boolean {
  const now = new Date();
  const dateStr = now.getFullYear() + '-' +
    String(now.getMonth() + 1).padStart(2, '0') + '-' +
    String(now.getDate()).padStart(2, '0');
  return informedToday.has(normalizeJid(jid) + ':' + dateStr);
}

function markInformed(jid: string) {
  const now = new Date();
  const dateStr = now.getFullYear() + '-' +
    String(now.getMonth() + 1).padStart(2, '0') + '-' +
    String(now.getDate()).padStart(2, '0');
  informedToday.add(normalizeJid(jid) + ':' + dateStr);
  if (informedToday.size > 10000) {
    const first = informedToday.values().next().value;
    if (first) informedToday.delete(first);
  }
}

const informer: ModeHandler = {
  id: 'informer', name: 'Informer',
  description: 'Send a one-time AI-generated away message per person per day. Auto-disables all other modes.',
  icon: 'Info',
  onMessage: async ({ msg, config, settings }) => {
    if (msg.key.fromMe) return null;
    const jid = msg.key.remoteJid || '';
    if (jid.endsWith('@g.us')) return null;

    const sender = senderJid(msg);
    if (isInformedToday(sender)) return null;

    const returnTime = config.returnTime || '6:00 PM';
    const offReason = config.offReason || '';
    const template = config.messageTemplate || 'He is currently {reason}. I am his personal AI assistant. I will inform him about your message. He will get back to you by {returnTime}. Current time: {time}.';

    const now = new Date();
    const currentTime = now.toLocaleString('en-US', {
      hour: 'numeric', minute: '2-digit', hour12: true,
    });

    // Load conversation history so the away message can reference recent context
    const ctxKey = 'wa-' + normalizeJid(jid);
    const informerHistory = chatStore.readConversation(ctxKey);
    const informerCtx = informerHistory.slice(-10).map(m => ({
      ...m,
      content: truncateWords(m.content, 200),
    }));
    const recentContextText = informerCtx.length > 0
      ? `\n\nRECENT CONVERSATION (last few messages):\n${informerCtx.map(m => `[${m.role}]: ${m.content}`).join('\n')}`
      : '';

    try {
      const provider: 'ollama' | 'groq' | 'cerebras' | 'llm7' = settings.aiProvider || 'ollama';
      const model = provider === 'ollama'
        ? (settings.aiModel || 'qwen2.5:0.5b')
        : provider === 'cerebras'
          ? (settings.aiModel || 'gpt-oss-120b')
          : provider === 'llm7'
            ? (settings.llm7Model || 'default')
            : (settings.aiModel || 'llama-3.1-8b-instant');

      const profileCtx = buildProfileContext(userProfile.getProfile());
      const systemPrompt = `You are an away message generator. Fill in the current time naturally in the user's message template.

RULES:
- Current time: ${currentTime} (12-hour clock).
- Return time: ${returnTime}.
- Off reason: ${offReason || '(not specified)'}.
- Replace {time} → current time (${currentTime}) in natural 12-hour format like "2:30 PM".
- Replace {returnTime} → ${returnTime}.
- Replace {reason} → ${offReason || 'the reason'} naturally (e.g. "I'm in a meeting", "I'm out for lunch").
- Preserve the template's voice and grammatical person exactly (e.g. if it uses 'he'/'his', keep 3rd person; if 'I'/'my', keep 1st person).
- Output ONLY the final message, nothing else.
- Keep the tone natural and friendly.
- If RECENT CONVERSATION is provided below, briefly reference it so the user knows you've seen it (e.g. "I see you were asking about...").${profileCtx}${recentContextText}`;

      const aiOpts = {
        provider, model,
        apiKey: provider === 'cerebras' ? settings.aiCerebrasApiKey : provider === 'llm7' ? settings.aiLlm7ApiKey : settings.aiApiKey,
        apiKeys: provider === 'llm7' ? settings.aiLlm7ApiKeys : settings.aiApiKeys,
        ollamaUrl: settings.aiOllamaUrl,
        systemPrompt,
        messages: informerCtx,
        maxTokens: 256,
      };

      const aiReply = await queryAI(template, aiOpts);
      if (aiReply && aiReply.trim()) {
        markInformed(sender);
        return { action: 'reply', message: aiReply.trim() };
      }
    } catch (e: any) {
      console.error('[Informer] AI error:', e.message || e);
    }

    const fallback = template
      .replace(/\{time\}/g, currentTime)
      .replace(/\{returnTime\}/g, returnTime)
      .replace(/\{reason\}/g, offReason || 'currently away');
    markInformed(sender);
    return { action: 'reply', message: fallback };
  },
};

// ─── Rehook Mode: auto-follow-up on silent customers ──────────────────
const rehook: ModeHandler = {
  id: 'rehook', name: 'Auto Rehook',
  description: 'Automatically follows up with customers who go silent mid-conversation. Sends AI-generated re-engagement messages.',
  icon: 'RefreshCw',
  onMessage: async ({ msg }) => {
    if (msg.key.fromMe) return null;
    const jid = msg.key.remoteJid || '';
    if (jid.endsWith('@g.us')) return null;
    const sender = senderJid(msg);
    if (!sender) return null;
    rehookStore.trackInbound(sender, msg.pushName || '', jid).catch((e: any) => console.error('[Rehook] trackInbound error:', e));
    return null;
  },
};

export const allModes: ModeHandler[] = [
  silentHistorian, // FIRST — archives before any other mode can break the loop
  informer, // SECOND — one-time away message, auto-disables all other modes
  rehook,
  observer, block, groupOnly, vip, greeter, alert,
  spamFilter, command, autoreply, autoReplyAll, schedulerMode, aiSchedulerMode,
  game, aiChat, hybridChat, aiSender, languageMode, seller,
];

export function getMode(id: string): ModeHandler | undefined {
  return allModes.find(m => m.id === id);
}

export { getActiveLanguageStyle, buildLanguagePrompt, hasBengaliScript, correctLanguage };
