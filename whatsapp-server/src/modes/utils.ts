import { downloadMediaMessage } from '@whiskeysockets/baileys';
import { whatsapp } from '../baileys/client';

/**
 * Extract the raw text content of a message — just the direct text from
 * conversation, extendedTextMessage, or media caption. Does NOT include
 * quoted message context.
 *
 * Use this for control-flow decisions (command matching, yes/no detection,
 * task extraction) where quoted context would interfere with the check.
 *
 * For AI prompts, prefer {@link buildFullText} which includes quoted context.
 */
export function extractText(msg: any): string {
  return msg?.message?.conversation ||
    msg?.message?.extendedTextMessage?.text ||
    msg?.message?.extendedTextMessageV2?.text ||
    msg?.message?.imageMessage?.caption ||
    '';
}

export function isGroup(jid: string): boolean {
  return jid?.endsWith('@g.us') || false;
}

export function normalizeJid(jid: string): string {
  return jid?.split('@')[0] || '';
}

export function senderJid(msg: any): string {
  return msg.key?.participant || msg.key?.remoteJid || '';
}

export interface QuotedMessage {
  text: string;
  sender: string;
  senderJid: string;
  mediaType?: 'image' | 'video' | 'document' | 'audio' | 'sticker' | 'text' | 'unknown';
  /** Chain of quoted messages this message is replying to (ancestors) */
  quotedMessage?: QuotedMessage | null;
}

/**
 * Resolve a LID JID to a canonical phone-number JID using the LidResolver.
 * Falls back to the original JID if no resolver is available.
 */
function resolveLid(jid: string): string {
  if (!jid) return jid;
  try {
    return whatsapp?.lidResolver?.resolveCanonical?.(jid) || jid;
  } catch {
    return jid;
  }
}

/**
 * Look up a contact's display name from the WhatsApp contacts list by JID.
 */
function lookupContactName(jid: string): string | null {
  if (!jid || !whatsapp?.contacts) return null;
  const jidNorm = jid.split('@')[0];
  for (const c of whatsapp.contacts) {
    const cJid = (c.jid || c.id || '').split('@')[0];
    if (cJid === jidNorm) {
      return c.name || c.notify || c.verifiedName || null;
    }
  }
  return null;
}

/**
 * Recursively extract the quoted message chain up to `maxDepth` levels.
 * Resolves LIDs to canonical JIDs via `whatsapp.lidResolver` (Fix #2)
 * and looks up contact names for sender attribution (Fix #3).
 */
function extractQuotedMessageRecursive(
  msgOrContextInfo: any,
  depth: number = 0,
  maxDepth: number = 4,
): QuotedMessage | null {
  const contextInfo = msgOrContextInfo?.message?.extendedTextMessage?.contextInfo
    || msgOrContextInfo?.message?.extendedTextMessageV2?.contextInfo
    || msgOrContextInfo?.message?.buttonsResponseMessage?.contextInfo
    || msgOrContextInfo?.message?.listResponseMessage?.contextInfo
    || msgOrContextInfo?.message?.templateButtonReplyMessage?.contextInfo
    || msgOrContextInfo;
  if (!contextInfo?.quotedMessage || depth >= maxDepth) return null;

  const qm = contextInfo.quotedMessage;
  const text = qm.conversation
    || qm.extendedTextMessage?.text
    || qm.extendedTextMessageV2?.text
    || qm.imageMessage?.caption
    || qm.videoMessage?.caption
    || qm.documentMessage?.caption
    || '';

  let mediaType: QuotedMessage['mediaType'] = 'text';
  if (qm.imageMessage) mediaType = 'image';
  else if (qm.videoMessage) mediaType = 'video';
  else if (qm.documentMessage) mediaType = 'document';
  else if (qm.audioMessage) mediaType = 'audio';
  else if (qm.stickerMessage) mediaType = 'sticker';

  // Fix #2: Resolve LID to canonical JID
  const rawJid = contextInfo.participant || '';
  const canonicalJid = resolveLid(rawJid);
  // Fix #3: Look up contact name, fall back to JID prefix
  const contactName = lookupContactName(canonicalJid);
  const sender = contactName || canonicalJid.split('@')[0] || 'Unknown';

  const result: QuotedMessage = {
    text,
    sender,
    senderJid: canonicalJid,
    mediaType,
  };

  // Fix #1: Recursively resolve grandparent chain
  const grandparent = qm.extendedTextMessage?.contextInfo
    || qm.extendedTextMessageV2?.contextInfo;
  if (grandparent?.quotedMessage) {
    result.quotedMessage = extractQuotedMessageRecursive(grandparent, depth + 1, maxDepth);
  }

  return result;
}

export function extractQuotedMessage(msg: any): QuotedMessage | null {
  return extractQuotedMessageRecursive(msg, 0, 4);
}

/**
 * Truncate a string to at most `maxWords` words, breaking on sentence boundaries
 * when possible to keep the result readable. Re-exported here from provider to
 * avoid a circular import (provider imports from chat store etc.).
 */
function truncateWordsLocal(text: string, maxWords: number): string {
  if (!text || maxWords <= 0) return text;
  const words = text.split(/\s+/);
  if (words.length <= maxWords) return text;
  return words.slice(0, maxWords).join(' ') + '…';
}

/**
 * Format a quoted message chain recursively for AI prompt context.
 * Uses explicit bracket notation so the AI clearly understands that
 * these are quoted/replied-to messages, not part of the user's own text.
 *
 * Produces output like:
 *   [Reply to Alice: "yes" → Reply to Bob: "is it available?"]
 */
function formatQuotedChain(quoted: QuotedMessage, maxWords: number): string {
  const parts: string[] = [];
  let current: QuotedMessage | null | undefined = quoted;
  while (current) {
    if (current.text) {
      const truncated = truncateWordsLocal(current.text, maxWords);
      parts.push(`Reply to ${current.sender}: "${truncated}"`);
    } else if (current.mediaType && current.mediaType !== 'text') {
      parts.push(`Reply to ${current.sender}: [${current.mediaType}]`);
    } else {
      parts.push(`Reply to ${current.sender}`);
    }
    current = current.quotedMessage;
  }
  return `[${parts.join(' → ')}]`;
}

/**
 * Build a context-rich text representation of a message, including:
 * - Direct text content (caption for media)
 * - Quoted/replied-to message text chain with sender names
 *   (appended as `"\n[Reply to Alice: \"yes\" → Reply to Bob: \"is it available?\"]"`)
 * - Media type indicators (e.g. `[📷 Image]`, `[🎵 Audio message]`) for media-only messages
 * - ButtonsResponse / ListResponse / TemplateButtonReply message unwrapping
 * - View-once message unwrapping
 * - Truncation of very long quoted messages to prevent token overflow
 *
 * Use this when passing text to an AI so the model has full context about
 * what the user is referring to (especially when they reply to a quoted message).
 */
export function buildFullText(msg: any, maxQuotedWords: number = 200): string {
  if (!msg?.message) return '';

  const m = msg.message;

  if (m.viewOnceMessage?.message) {
    return buildFullText({ message: m.viewOnceMessage.message }, maxQuotedWords);
  }
  if (m.viewOnceMessageV2?.message) {
    return buildFullText({ message: m.viewOnceMessageV2.message }, maxQuotedWords);
  }

  const directText = m.conversation
    || m.extendedTextMessage?.text
    || m.extendedTextMessageV2?.text
    || m.buttonsResponseMessage?.selectedDisplayText
    || m.listResponseMessage?.title
    || m.templateButtonReplyMessage?.selectedDisplayText
    || m.imageMessage?.caption
    || m.videoMessage?.caption
    || m.documentMessage?.caption
    || '';

  let mediaTag = '';
  if (m.imageMessage && !m.conversation && !m.extendedTextMessage?.text) {
    mediaTag = m.imageMessage.caption ? '' : '[📷 Image]';
  } else if (m.videoMessage) {
    mediaTag = m.videoMessage.caption ? '' : '[🎥 Video]';
  } else if (m.audioMessage) {
    mediaTag = '[🎵 Audio message]';
  } else if (m.stickerMessage) {
    mediaTag = '[Sticker]';
  } else if (m.documentMessage) {
    mediaTag = `[📎 Document: ${m.documentMessage.fileName || 'file'}]`;
  }

  let base = directText || mediaTag || '';
  if (!base && (m.imageMessage || m.videoMessage)) {
    base = mediaTag;
  }
  if (!base) return '';

  const quoted = extractQuotedMessage(msg);
  if (quoted) {
    base = `${base}\n${formatQuotedChain(quoted, maxQuotedWords)}`;
  }

  return base;
}

export function getMessageMediaInfo(msg: any): { type: string; caption: string; hasMedia: boolean } | null {
  if (!msg?.message) return null;
  const m = msg.message;

  if (m.imageMessage) {
    return { type: 'image', caption: m.imageMessage.caption || '', hasMedia: true };
  }
  if (m.videoMessage) {
    return { type: 'video', caption: m.videoMessage.caption || '', hasMedia: true };
  }
  if (m.documentMessage) {
    return { type: 'document', caption: m.documentMessage.caption || '', hasMedia: true };
  }
  if (m.audioMessage) {
    return { type: 'audio', caption: '', hasMedia: true };
  }
  if (m.stickerMessage) {
    return { type: 'sticker', caption: '', hasMedia: true };
  }

  const quoted = extractQuotedMessage(msg);
  if (quoted && quoted.mediaType && quoted.mediaType !== 'text') {
    return { type: quoted.mediaType, caption: quoted.text, hasMedia: true };
  }

  return null;
}

/**
 * Download an image attached to a message and return it as a base64 buffer
 * with its MIME type, ready to be sent to a vision-capable AI model.
 *
 * Uses the raw (unwrapped) Baileys socket so it works regardless of any
 * anti-ban wrappers — falls back to the wrapped socket if raw is unavailable.
 *
 * Returns `null` if:
 * - the message contains no image
 * - the download fails (network, message too old, etc.)
 */
export async function downloadMessageImage(
  msg: any,
  fallbackSock?: any,
): Promise<{ base64: string; mime: string } | null> {
  if (!msg?.message?.imageMessage) return null;

  // Prefer the raw socket (Baileys-native) over the wrapped one because some
  // anti-ban wrappers don't expose the internal upload/download methods that
  // downloadMediaMessage relies on.
  const sock = whatsapp?.rawSock || whatsapp?.sock || fallbackSock;
  if (!sock) return null;

  try {
    const buffer: any = await downloadMediaMessage(msg, 'buffer', {}, sock);
    if (!buffer) return null;
    const mime = msg.message?.imageMessage?.mimetype || 'image/jpeg';
    const base64 = Buffer.isBuffer(buffer)
      ? buffer.toString('base64')
      : Buffer.from(buffer).toString('base64');
    return { base64, mime };
  } catch (e: any) {
    console.error('[downloadMessageImage] Failed:', e?.message || e);
    return null;
  }
}

/**
 * Detect whether the configured AI model supports vision (image inputs).
 * Used to decide whether to pass image bytes to the model or fall back to
 * a text-only description. Exported for use by other modules.
 */
export function modelSupportsVision(provider: 'ollama' | 'groq' | 'cerebras' | 'llm7', model: string): boolean {
  const m = (model || '').toLowerCase();
  if (provider === 'groq') {
    return /vision|llama-3\.2-11b|llama-3\.2-90b/i.test(m);
  }
  if (provider === 'cerebras') {
    return /vision|llama-3\.2-11b|llama-3\.2-90b/i.test(m);
  }
  if (provider === 'llm7') {
    return /vision|llama-3\.2-11b|llama-3\.2-90b|pixtral|qwen2.*vl|gemini.*vision/i.test(m);
  }
  return /llava|bakllava|moondream|minicpm[- ]?v|vision|gemma3|llama3\.2.*vision/i.test(m);
}
