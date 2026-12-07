import * as fs from 'fs';
import * as path from 'path';
import { MEMORY_DIR, writeJSONAtomic } from './paths';
const DEFAULT_MAX_MESSAGES = 50000;

export interface ArchivedMessage {
  id: string;
  sender: string;
  senderJid: string;
  text: string;
  timestamp: number;
  timestampISO: string;
  type: 'text' | 'image' | 'video' | 'document' | 'audio' | 'sticker' | 'unknown';
  caption?: string;
  mediaInfo?: string;
}

export interface GroupArchive {
  groupJid: string;
  groupName: string;
  createdAt: string;
  updatedAt: string;
  messageCount: number;
  messages: ArchivedMessage[];
}

export interface ArchiveInfo {
  groupJid: string;
  groupName: string;
  messageCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface SearchOptions {
  keyword?: string;
  sender?: string;
  senderJid?: string;
  fromDate?: number;
  toDate?: number;
  groupJid?: string;
  limit?: number;
  offset?: number;
}

export interface SearchResult {
  groupJid: string;
  groupName: string;
  messages: (ArchivedMessage & { groupJid: string; groupName: string })[];
  totalMatches: number;
}

if (!fs.existsSync(MEMORY_DIR)) {
  fs.mkdirSync(MEMORY_DIR, { recursive: true });
}

function sanitizeKey(key: string): string {
  return key.replace(/[^a-zA-Z0-9_-]/g, '_');
}

function archivePath(groupJid: string): string {
  return path.join(MEMORY_DIR, sanitizeKey(groupJid) + '.json');
}

function readArchive(groupJid: string): GroupArchive | null {
  const fp = archivePath(groupJid);
  try {
    if (fs.existsSync(fp)) {
      return JSON.parse(fs.readFileSync(fp, 'utf-8'));
    }
  } catch (e) {
    console.error(`[MemoryStore] read error for "${groupJid}":`, e);
  }
  return null;
}

function writeArchive(archive: GroupArchive): void {
  const fp = archivePath(archive.groupJid);
  try {
    writeJSONAtomic(fp, archive);
  } catch (e) {
    console.error(`[MemoryStore] write error for "${archive.groupJid}":`, e);
  }
}

function extractMessageText(msg: any): string {
  if (!msg.message) return '';
  const m = msg.message;
  return (
    m.conversation ||
    m.extendedTextMessage?.text ||
    m.imageMessage?.caption ||
    m.videoMessage?.caption ||
    m.documentMessage?.caption ||
    m.buttonsResponseMessage?.selectedDisplayText ||
    m.listResponseMessage?.title ||
    m.templateButtonReplyMessage?.selectedDisplayText ||
    m.orderMessage?.description ||
    m.productMessage?.product?.description ||
    m.liveLocationMessage?.caption ||
    m.pollCreationMessage?.name ||
    m.protocolMessage?.editedMessage?.conversation ||
    m.protocolMessage?.editedMessage?.extendedTextMessage?.text ||
    m.reactionMessage?.text ||
    ''
  );
}

export function archiveMessage(
  groupJid: string,
  groupName: string,
  msg: any,
  maxMessages: number = DEFAULT_MAX_MESSAGES,
): void {
  if (!groupJid || !msg) return;

  if (!msg.key?.id) return;
  if (msg.key?.fromMe) return;

  let archive = readArchive(groupJid);
  if (!archive) {
    const now = new Date().toISOString();
    archive = {
      groupJid,
      groupName: groupName || groupJid,
      createdAt: now,
      updatedAt: now,
      messageCount: 0,
      messages: [],
    };
  }
  archive.groupName = groupName || archive.groupName;

  if (archive.messages.some(m => m.id === msg.key.id)) return;

  const text = extractMessageText(msg);

  let msgType: ArchivedMessage['type'] = 'text';
  let caption: string | undefined;
  let mediaInfo: string | undefined;

  if (msg.message?.imageMessage) {
    msgType = 'image';
    caption = msg.message.imageMessage.caption || undefined;
  } else if (msg.message?.videoMessage) {
    msgType = 'video';
    caption = msg.message.videoMessage.caption || undefined;
  } else if (msg.message?.documentMessage) {
    msgType = 'document';
    mediaInfo = msg.message.documentMessage.fileName || undefined;
    caption = msg.message.documentMessage.caption || undefined;
  } else if (msg.message?.audioMessage) {
    msgType = 'audio';
  } else if (msg.message?.stickerMessage) {
    msgType = 'sticker';
  }

  const sender = msg.pushName || msg.key?.participant?.split('@')[0] || 'Unknown';
  const senderJid = msg.key?.participant || msg.key?.remoteJid || '';
  const timestamp = msg.messageTimestamp || Math.floor(Date.now() / 1000);

  const archived: ArchivedMessage = {
    id: msg.key.id,
    sender,
    senderJid,
    text: text || '',
    timestamp,
    timestampISO: new Date(timestamp * 1000).toISOString(),
    type: msgType,
    caption,
    mediaInfo,
  };

  archive.messages.push(archived);
  archive.messageCount = archive.messages.length;
  archive.updatedAt = new Date().toISOString();

  if (archive.messages.length > maxMessages) {
    archive.messages = archive.messages.slice(archive.messages.length - maxMessages);
    archive.messageCount = archive.messages.length;
  }

  writeArchive(archive);
}

export function searchArchives(opts: SearchOptions = {}): SearchResult[] {
  const results: SearchResult[] = [];
  const keyword = opts.keyword?.toLowerCase().trim();
  const keywordWords = keyword ? keyword.split(/\s+/).filter(w => w.length > 0) : [];

  let files: string[];
  try {
    files = fs.readdirSync(MEMORY_DIR).filter(f => f.endsWith('.json'));
  } catch {
    return [];
  }

  for (const file of files) {
    try {
      const archive: GroupArchive = JSON.parse(fs.readFileSync(path.join(MEMORY_DIR, file), 'utf-8'));
      if (!archive.messages || !Array.isArray(archive.messages)) continue;

      if (opts.groupJid && sanitizeKey(archive.groupJid) !== sanitizeKey(opts.groupJid)) continue;

      let matches = archive.messages;

      if (keyword) {
        matches = matches.filter(m => {
          const searchText = (m.text + ' ' + (m.caption || '') + ' ' + m.sender).toLowerCase();
          if (keywordWords.length > 1) {
            return keywordWords.some(w => searchText.includes(w));
          }
          return searchText.includes(keyword);
        });
      }

      if (opts.sender) {
        const senderLower = opts.sender.toLowerCase();
        matches = matches.filter(m => m.sender.toLowerCase().includes(senderLower));
      }

      if (opts.senderJid) {
        matches = matches.filter(m => m.senderJid === opts.senderJid);
      }

      if (opts.fromDate !== undefined) {
        matches = matches.filter(m => m.timestamp >= opts.fromDate!);
      }
      if (opts.toDate !== undefined) {
        matches = matches.filter(m => m.timestamp <= opts.toDate!);
      }

      if (matches.length > 0) {
        matches.sort((a, b) => b.timestamp - a.timestamp);

        const offset = opts.offset || 0;
        const limit = opts.limit || matches.length;
        const paginated = matches.slice(offset, offset + limit);

        results.push({
          groupJid: archive.groupJid,
          groupName: archive.groupName,
          messages: paginated.map(m => ({ ...m, groupJid: archive.groupJid, groupName: archive.groupName })),
          totalMatches: matches.length,
        });
      }
    } catch (e) {
      console.error(`[MemoryStore] search error reading "${file}":`, e);
    }
  }

  results.sort((a, b) => b.totalMatches - a.totalMatches);
  return results;
}

export function getArchiveList(filterGroups?: string[]): ArchiveInfo[] {
  let files: string[];
  try {
    files = fs.readdirSync(MEMORY_DIR).filter(f => f.endsWith('.json'));
  } catch {
    return [];
  }

  const list: ArchiveInfo[] = [];
  for (const file of files) {
    try {
      const data = JSON.parse(fs.readFileSync(path.join(MEMORY_DIR, file), 'utf-8'));
      if (filterGroups && filterGroups.length > 0) {
        if (!filterGroups.includes(data.groupJid)) continue;
      }
      list.push({
        groupJid: data.groupJid,
        groupName: data.groupName,
        messageCount: data.messageCount || data.messages?.length || 0,
        createdAt: data.createdAt || '',
        updatedAt: data.updatedAt || '',
      });
    } catch {}
  }
  list.sort((a, b) => {
    const ta = a.updatedAt ? new Date(a.updatedAt).getTime() : 0;
    const tb = b.updatedAt ? new Date(b.updatedAt).getTime() : 0;
    if (isNaN(ta) && isNaN(tb)) return 0;
    if (isNaN(ta)) return 1;
    if (isNaN(tb)) return -1;
    return tb - ta;
  });
  return list;
}

export function getArchive(
  groupJid: string,
  limit: number = 100,
  offset: number = 0,
): { messages: (ArchivedMessage & { groupJid: string; groupName: string })[]; total: number; groupName: string } | null {
  const archive = readArchive(groupJid);
  if (!archive) return null;

  const sorted = [...archive.messages].sort((a, b) => b.timestamp - a.timestamp);
  const paginated = sorted.slice(offset, offset + limit);

  return {
    messages: paginated.map(m => ({ ...m, groupJid: archive.groupJid, groupName: archive.groupName })),
    total: archive.messages.length,
    groupName: archive.groupName,
  };
}

export function clearArchive(groupJid: string): boolean {
  const fp = archivePath(groupJid);
  try {
    if (fs.existsSync(fp)) {
      fs.unlinkSync(fp);
    }
    return true; // success whether file existed or not
  } catch (e) {
    console.error(`[MemoryStore] clear error for "${groupJid}":`, e);
  }
  return false;
}

export function getArchiveStats(filterGroups?: string[]): { totalGroups: number; totalMessages: number } {
  const groups = getArchiveList(filterGroups);
  return {
    totalGroups: groups.length,
    totalMessages: groups.reduce((sum, g) => sum + g.messageCount, 0),
  };
}

export async function queryMemory(
  query: string,
  aiCall: (prompt: string, opts: any) => Promise<string>,
  aiOpts: { provider: string; model: string; apiKey?: string; apiKeys?: string[]; ollamaUrl?: string },
  groupJid?: string,
  maxContextChars: number = 0,
): Promise<{ answer: string; matches: number; groups: string[] }> {
  const extractPrompt = `Given the user's question about their WhatsApp group chat history, extract search keywords and optionally a person's name and time range.

Question: "${query}"

Return a JSON object with these fields (only if relevant):
- "keywords": string[] - important search terms (max 5)
- "person": string | null - specific person mentioned by name, or null
- "timeRange": { "from": "YYYY-MM-DD" | null, "to": "YYYY-MM-DD" | null } | null

Return ONLY valid JSON, no other text. Example:
{"keywords":["deadline","meeting"],"person":"John","timeRange":{"from":"2025-01-01","to":null}}`;

  let keywords: string[] = [];
  let person: string | null = null;
  let fromDate: number | undefined;
  let toDate: number | undefined;

  try {
    const extraction = await aiCall(extractPrompt, {
      ...aiOpts,
      systemPrompt: 'You extract search parameters from user queries about group chat history. Return only JSON.',
      maxTokens: 512,
    });

    if (extraction) {
      const jsonStr = extraction.replace(/```json\s*/gi, '').replace(/```\s*/g, '').trim();
      const parsed = JSON.parse(jsonStr);
      keywords = parsed.keywords || [];
      person = parsed.person || null;
      if (parsed.timeRange) {
        if (parsed.timeRange.from) fromDate = new Date(parsed.timeRange.from).getTime() / 1000;
        if (parsed.timeRange.to) toDate = new Date(parsed.timeRange.to).getTime() / 1000;
      }
    }
  } catch (e) {
    console.warn('[MemoryStore] AI extraction failed, using fallback:', e);
    keywords = query.toLowerCase().split(/\s+/).filter((w: string) => w.length > 3).slice(0, 5);
  }

  const searchOpts: SearchOptions = {
    groupJid,
    keyword: keywords.length > 0 ? keywords.join(' ') : query,
    sender: person || undefined,
    fromDate,
    toDate,
    limit: 50,
  };

  const results = searchArchives(searchOpts);
  const totalMatches = results.reduce((sum, r) => sum + r.totalMatches, 0);
  const matchedGroups = results.map(r => r.groupName).filter((v, i, a) => a.indexOf(v) === i);

  if (totalMatches === 0) {
    return {
      answer: 'I could not find any relevant messages in the archive matching your question.',
      matches: 0,
      groups: [],
    };
  }

  const contextStr = results.map(r => {
    const header = `--- ${r.groupName} ---`;
    const msgs = r.messages.map(m => {
      const time = new Date(m.timestamp * 1000).toLocaleString();
      let line = `[${time}] ${m.sender}: ${m.text}`;
      if (m.type !== 'text') {
        line += ` (${m.type}`;
        if (m.caption) line += `: ${m.caption}`;
        else if (m.mediaInfo) line += `: ${m.mediaInfo}`;
        line += ')';
      }
      return line;
    }).join('\n');
    return `${header}\n${msgs}`;
  }).join('\n\n');

  const effectiveMax = maxContextChars > 0 ? maxContextChars : Infinity;
  const truncated = contextStr.length > effectiveMax
    ? contextStr.slice(0, effectiveMax) + `\n\n...(truncated, ${totalMatches} total matches)`
    : contextStr;

  const answerPrompt = `You are a helpful assistant that answers questions about WhatsApp group chat history. Below are relevant messages from the group archives.

USER'S QUESTION: ${query}

ARCHIVED MESSAGES:
${truncated}

Based ONLY on the archived messages above, provide a clear, concise answer. If the messages do not fully answer the question, state that clearly. Include names, dates, and specific details when relevant. Keep your answer to 3-5 sentences unless more detail is needed.`;

  try {
    const answer = await aiCall(answerPrompt, {
      ...aiOpts,
      systemPrompt: 'You are a WhatsApp group memory assistant. Answer questions based ONLY on the provided archived messages. Be concise and factual.',
      maxTokens: 1024,
    });
    return {
      answer: answer || 'No relevant information found in the archive.',
      matches: totalMatches,
      groups: matchedGroups,
    };
  } catch (e: any) {
    return {
      answer: 'Error querying memory: ' + (e.message || 'Unknown error'),
      matches: totalMatches,
      groups: matchedGroups,
    };
  }
}
