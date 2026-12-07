import * as fs from 'fs';
import * as path from 'path';
import { DATA_DIR, writeJSONAtomic } from './paths';

const MSG_FILE = path.join(DATA_DIR, 'messages.json');
const STYLE_FILE = path.join(DATA_DIR, 'writing-style.json');
const MAX_SAMPLES = 30;
const MAX_MESSAGE_LENGTH = 500;
const MIN_MESSAGE_LENGTH = 1;

let cachedStyle: WritingStyle | null = null;
let cacheTime: number = 0;
const CACHE_TTL = 60000;

const AI_PATTERNS = [
  /^hello!?\s*how\s+(can\s+i|may\s+i)/i,
  /^how\s+(can\s+i|may\s+i)\s+(help|assist)/i,
  /^(that'?s|that is)\s+(a\s+)?(great|good|nice|interesting|fair)/i,
  /^(i'm|i am)\s+(here\s+to\s+(help|assist)|just\s+(a\s+)?(bot|ai|assistant))/i,
  /^(sure|absolutely|certainly|of\s+course)[!.]?\s+(i|here|let|how)/i,
  /^(as\s+(an\s+)?ai|as\s+(a\s+)?language\s+model)/i,
  /^(clever|witty|thoughtful|philosophical)/i,
  /^(breaking|déjà vu|we'?ve\s+(established|broken))/i,
  /^(it'?s\s+(working|nice|great)|now\s+we\s+can)/i,
  /^(nice|interesting|good)\s+(turn|point|way|one|question)/i,
  /^you'?re\s+(enjoying|welcome|absolutely|right)/i,
  /^(that|this)\s+(was|is)\s+(a|an)\s+(good|great|fun)/i,
  /^(i'd|i would|let me|allow me)\s+(be|say|help|assist|ask)/i,
  /^(can\s+i|may\s+i)\s+(ask|help|know|check)/i,
  /^i'?m\s+(just\s+)?(an?\s+)?(ai|bot|assistant|language\s+model)/i,
  /^as\s+(an?\s+)?(ai|artificial\s+intelligence|language\s+model)/i,
  /^a\s+(joke|riddle|story)\s+(to|about)/i,
  /^hello\s+back/i,
  /^(it'?s|th?at'?s)\s+(working|a\s+(good|great|fun)|been\s+(fun|great))/i,
  /^you'?re\s+(in\s+a\s+(friendly|good|great)|welcome)/i,
  /^hi[,!\s]+(again|there|how)/i,
  /^because\s+(it|that|the)\s+(was|is|would|could|had)/i,
  /^(i'm|i\s+am)\s+(doing|feeling)\s+(well|good|great|fine)/i,
  /^because\s+(it|that|i|we|the|why)/i,
];

export interface WritingStyle {
  samples: string[];
  analysis: string;
  stats: {
    totalMessages: number;
    avgLength: number;
    commonPhrases: string[];
    emojiCount: number;
    hasBangla: boolean;
  };
  lastUpdated: string;
}

function isBangla(text: string): boolean {
  return /[\u0980-\u09FF]/.test(text);
}

function countEmojis(text: string): number {
  const emojiRegex = /[\p{Emoji_Presentation}\p{Extended_Pictographic}]/gu;
  const matches = text.match(emojiRegex);
  return matches ? matches.length : 0;
}

function extractText(msg: any): string {
  const m = msg.message;
  if (!m) return '';
  return m.conversation
    || m.extendedTextMessage?.text
    || m.imageMessage?.caption
    || m.videoMessage?.caption
    || m.buttonsResponseMessage?.selectedDisplayText
    || m.listResponseMessage?.singleSelectReply?.selectedRowId
    || m.templateButtonReplyMessage?.selectedDisplayText
    || m.buttonsMessage?.contentText
    || m.documentMessage?.caption
    || '';
}

function computeAnalysis(allTexts: string[], stats: WritingStyle['stats']): string {
  const lines: string[] = [];

  if (stats.totalMessages === 0) {
    return 'No messages available yet. Start chatting on WhatsApp to build a writing profile.';
  }

  const shortPct = allTexts.filter(t => t.length <= 20).length / allTexts.length;
  if (shortPct > 0.5) {
    lines.push('Messages are very short and punchy (most under 20 chars)');
  } else if (stats.avgLength <= 30) {
    lines.push(`Messages are short (avg ${Math.round(stats.avgLength)} chars)`);
  } else {
    lines.push(`Messages vary in length (avg ${Math.round(stats.avgLength)} chars)`);
  }

  const hasSingleWord = allTexts.length > 0 && allTexts.filter(t => t.split(/\s+/).length === 1).length / allTexts.length > 0.2;
  if (hasSingleWord) {
    lines.push('Often sends single-word or very brief replies');
  }

  if (stats.hasBangla) {
    lines.push('Naturally mixes Bangla and English (Banglish)');
  }

  if (stats.emojiCount > 0) {
    const freq = stats.emojiCount / allTexts.length;
    if (freq > 0.4) {
      lines.push('Uses emojis frequently to express emotion');
    } else if (freq > 0.15) {
      lines.push('Uses emojis occasionally');
    } else {
      lines.push('Uses emojis sparingly');
    }
  }

  const endings = allTexts.map(t => t.trim().toLowerCase());
  const tataCount = endings.filter(e => e === 'tata' || e.startsWith('tata')).length;
  const okCount = endings.filter(e => e === 'ok' || e === 'okay' || e === 'oke').length;
  if (tataCount > 2) {
    lines.push(`Common sign-off: "tata" (used ${tataCount} times)`);
  }
  if (okCount > 2) {
    lines.push('Frequently uses "ok" / "okay"');
  }

  const whCount = allTexts.filter(t => /^(ki|kno|keno|why|what)/i.test(t.trim())).length;
  if (whCount > 3) {
    lines.push('Asks questions naturally in conversation');
  }

  if (stats.commonPhrases.length > 0) {
    const filtered = stats.commonPhrases.filter(w => !['the','a','an','i','you','me','to','is','in','it','and','of','for','on','my','your','am','are','be','do','we','he','she','they'].includes(w));
    if (filtered.length > 0) {
      lines.push(`Common words: "${filtered.slice(0, 6).join('", "')}"`);
    }
  }

  return lines.join('\n');
}

export function extractWritingStyle(): WritingStyle {
  try {
    if (!fs.existsSync(MSG_FILE)) {
      const fallback: WritingStyle = {
        samples: [], analysis: 'No messages found. Connect WhatsApp and start chatting.',
        stats: { totalMessages: 0, avgLength: 0, commonPhrases: [], emojiCount: 0, hasBangla: false },
        lastUpdated: new Date().toISOString(),
      };
      saveStyle(fallback);
      return fallback;
    }

    const raw = fs.readFileSync(MSG_FILE, 'utf-8');
    const allMessages = JSON.parse(raw);
    const userMessages = allMessages.filter((m: any) => m.key?.fromMe === true);

    if (userMessages.length === 0) {
      const fallback: WritingStyle = {
        samples: [], analysis: 'No messages from you found yet. Start chatting on WhatsApp!',
        stats: { totalMessages: 0, avgLength: 0, commonPhrases: [], emojiCount: 0, hasBangla: false },
        lastUpdated: new Date().toISOString(),
      };
      saveStyle(fallback);
      return fallback;
    }

    const allTexts: string[] = userMessages
      .map(extractText)
      .filter((t: string) => t.length >= MIN_MESSAGE_LENGTH && t.length <= MAX_MESSAGE_LENGTH)
      .filter((t: string) => !t.startsWith('{') && !t.startsWith('<'))
      .filter((t: string) => !AI_PATTERNS.some(p => p.test(t.trim())))
      .filter((t: string) => {
        const trimmed = t.trim();
        if (trimmed.length < 50) return true;
        if (isBangla(trimmed)) return true;
        const lower = trimmed.toLowerCase();
        if (lower.includes('i am') || lower.includes("i'm") || lower.includes('i can')) {
          const aiKeywords = ['help', 'assist', 'suggest', 'provide', 'here to', 'how can'];
          if (aiKeywords.some(k => lower.includes(k))) return false;
        }
        return true;
      });

    const recent = allTexts.slice(-MAX_SAMPLES).reverse();

    const totalLen = allTexts.reduce((sum: number, t: string) => sum + t.length, 0);
    const avgLength = allTexts.length > 0 ? totalLen / allTexts.length : 0;

    const wordFreq = new Map<string, number>();
    for (const text of allTexts) {
      const words = text.toLowerCase()
        .replace(/[^\w\u0980-\u09FF\s]/g, '')
        .split(/\s+/)
        .filter(w => w.length > 0);
      for (const word of words) {
        wordFreq.set(word, (wordFreq.get(word) || 0) + 1);
      }
    }

    const sortedWords = [...wordFreq.entries()]
      .filter(([, count]) => count >= 2)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([word]) => word);

    let totalEmojis = 0;
    let hasBangla = false;
    for (const text of allTexts) {
      totalEmojis += countEmojis(text);
      if (isBangla(text)) hasBangla = true;
    }

    const stats = {
      totalMessages: allTexts.length,
      avgLength,
      commonPhrases: sortedWords,
      emojiCount: totalEmojis,
      hasBangla,
    };

    const analysis = computeAnalysis(allTexts, stats);

    const style: WritingStyle = {
      samples: recent,
      analysis,
      stats,
      lastUpdated: new Date().toISOString(),
    };

    saveStyle(style);
    cachedStyle = style;
    cacheTime = Date.now();
    return style;
  } catch (e) {
    console.error('[WritingStyle] extraction error:', e);
    return {
      samples: [], analysis: 'Error analyzing writing style.',
      stats: { totalMessages: 0, avgLength: 0, commonPhrases: [], emojiCount: 0, hasBangla: false },
      lastUpdated: new Date().toISOString(),
    };
  }
}

function saveStyle(style: WritingStyle): void {
  try {
    writeJSONAtomic(STYLE_FILE, style);
  } catch (e) {
    console.error('[WritingStyle] save error:', e);
  }
}

export function getWritingStyle(): WritingStyle {
  const now = Date.now();
  if (cachedStyle && (now - cacheTime) < CACHE_TTL) {
    return cachedStyle;
  }
  try {
    if (fs.existsSync(STYLE_FILE)) {
      cachedStyle = JSON.parse(fs.readFileSync(STYLE_FILE, 'utf-8'));
      cacheTime = now;
      return cachedStyle;
    }
  } catch (e) {
    console.error('[WritingStyle] read error:', e);
  }
  cachedStyle = extractWritingStyle();
  cacheTime = now;
  return cachedStyle;
}

export function clearCache(): void {
  cachedStyle = null;
  cacheTime = 0;
}
