// Shared language-mode prompt helpers used by all AI-driven modes.

export function hasBengaliScript(text: string): boolean {
  if (!text) return false;
  const bengaliChars = text.match(/[\u0980-\u09FF]/g);
  if (!bengaliChars) return false;
  const nonWhitespaceChars = text.replace(/\s/g, '').length;
  if (nonWhitespaceChars === 0) return false;
  return (bengaliChars.length / nonWhitespaceChars) > 0.15;
}

export function getActiveLanguageStyle(): string {
  try {
    // Lazy-require to avoid circular import at module load
    const { getModes } = require('../store/db');
    const langMode = getModes().find((m: any) => m.id === 'language-mode');
    if (langMode && langMode.enabled) {
      return langMode.config.style || 'english';
    }
  } catch {}
  return 'english';
}

export function buildLanguagePrompt(style: string): string {
  const prompts: Record<string, string> = {
    english: `[SYSTEM: LANGUAGE MODE — ENGLISH]

Your current language is ENGLISH.

RULES:
- Reply in English ONLY
- No Bengali, no Bangla script, no Romanized Bangla
- If the user writes in Bengali/Banglish, still reply in English
- Be natural, friendly, and conversational

CORRECT: "How are you doing? What's going on?"
INCORRECT: "kemon aso?" or "আপনি কেমন আছেন?"`,

    bangla: `[SYSTEM: LANGUAGE MODE — BANGLA]

Your current language is BENGALI (BANGLA).

RULES:
- Reply mainly in Bengali (Bangla script) for conversational text
- You MAY keep these in English: product names, prices, currency codes (BDT/USD), phone numbers, email addresses, URLs, [ORDER] blocks, [IMAGE] markers, JSON data, emojis, and structural formatting (*bold*, _italic_, bullet points, dashes)
- If the user writes in English/Banglish, still reply in Bangla
- Use proper Bengali grammar and honorifics (আপনি form for respect)
- NEVER output [ORDER] or [IMAGE] in Bangla script — they must remain in Latin characters

EXAMPLE — good Bangla reply with mixed elements:
"আচ্ছা, *Mango Plant* এর দাম 350 BDT (স্টকে আছে) 🪴
[IMAGE:some-uuid-here]
আপনি কি অর্ডার করতে চান?"

CORRECT: "আপনি কেমন আছেন? আজকের দিনটি কেমন কাটছে?"
INCORRECT: "kemon aso?" or all-English reply`,

    banglish: `[SYSTEM: LANGUAGE MODE — BANGLISH]

Your current language is BANGLISH (Bengali-English mix).

RULES:
- Freely mix Bengali (Romanized) and English
- NEVER use Bengali/Bangla Unicode script
- Be casual, friendly, and natural
- Use phrases like "kemon aso", "valo to", "ki koro", "accha", "thik ase"

CORRECT: "kemon aso? valo to, ki koro?"
INCORRECT: "আপনি কেমন আছেন?" (Unicode) or "How are you?" (too formal)`,
  };

  return prompts[style] || prompts.english;
}

export const STYLE_TAGS: Record<string, string> = {
  bangla: 'LANGUAGE: Bengali. ',
  english: 'LANGUAGE: English. ',
  banglish: 'LANGUAGE: Banglish. ',
};

export function detectLanguageSwitch(text: string): string | null {
  const lower = text.toLowerCase().trim();
  const actionVerbs = /(speak|switch|change|set|use|talk|বল|কর|language|চাই|দিতে|koro|korte|প্রয়োজন|চান|দরকার)/i;

  if (actionVerbs.test(lower)) {
    if (/(বাংলা|bangla|বলো|বলুন)/i.test(lower) && !/(english|ইংরেজি|ingreji)/i.test(lower)) return 'bangla';
    if (/(english|ইংরেজি|ingreji)/i.test(lower) && !/(বাংলা|bangla|বাংলিশ|banglish)/i.test(lower)) return 'english';
    if (/(banglish|মিক্স|mix|বাংলিশ)/i.test(lower) && !/(বাংলা|bangla|english|ইংরেজি)/i.test(lower)) return 'banglish';
  }

  const words = lower.split(/\s+/);
  if (words.length <= 3) {
    const hasBangla = /(^|\s)(বাংলা|bangla)(\s|$)/i.test(lower);
    const hasEnglish = /(^|\s)(english|ইংরেজি|ingreji)(\s|$)/i.test(lower);
    const hasBanglish = /(^|\s)(banglish|মিক্স|mix)(\s|$)/i.test(lower);
    if (hasBangla && !hasEnglish && !hasBanglish) return 'bangla';
    if (hasEnglish && !hasBangla && !hasBanglish) return 'english';
    if (hasBanglish && !hasBangla && !hasEnglish) return 'banglish';
  }

  return null;
}

import { queryAI, AIOptions } from '../ai/provider';

/**
 * Extract protected markers ([ORDER], [IMAGE:...], [SEARCH:...]) from text
 * and return them separately so they survive language correction.
 */
export function extractProtectedMarkers(text: string): {
  orderBlock: string | null;
  imageMarkers: string[];
  searchMarkers: string[];
  cleanText: string;
} {
  let clean = text;
  const orderBlockRegex = /\[ORDER\]\s*\{[\s\S]*?\}\s*\[\/ORDER\]/gi;
  const orderMatch = clean.match(orderBlockRegex);
  const orderBlock = orderMatch ? orderMatch[0] : null;
  if (orderBlock) clean = clean.replace(orderBlockRegex, '').trim();

  const imageMarkers: string[] = [];
  const imageRegex = /\[IMAGE:\s*([^\]]+)\]\s*/gi;
  let m;
  while ((m = imageRegex.exec(clean)) !== null) {
    imageMarkers.push(m[0]);
  }
  clean = clean.replace(/\[IMAGE:\s*[^\]]+\]\s*/gi, '').trim();

  const searchMarkers: string[] = [];
  const searchRegex = /\[SEARCH:\s*([^\]]+)\]\s*/gi;
  while ((m = searchRegex.exec(clean)) !== null) {
    searchMarkers.push(m[0]);
  }
  clean = clean.replace(/\[SEARCH:\s*[^\]]+\]\s*/gi, '').trim();

  return { orderBlock, imageMarkers, searchMarkers, cleanText: clean };
}

export function reattachMarkers(
  text: string,
  protectedMarkers: {
    orderBlock: string | null;
    imageMarkers: string[];
    searchMarkers: string[];
  },
): string {
  let result = text;
  // Re-insert [ORDER] at the end (it was hidden from the AI)
  if (protectedMarkers.orderBlock) {
    result = result + '\n' + protectedMarkers.orderBlock;
  }
  return result;
}

export async function correctLanguage(
  originalText: string,
  badReply: string,
  targetStyle: string,
  aiOpts: { provider: 'ollama' | 'groq' | 'cerebras' | 'llm7'; model: string; apiKey?: string; apiKeys?: string[]; ollamaUrl?: string; systemPrompt?: string; maxTokens?: number },
  protectedMarkers?: { orderBlock: string | null; imageMarkers: string[]; searchMarkers: string[] },
): Promise<string | null> {
  const langInstruction = targetStyle === 'english'
    ? 'IMPORTANT: Reply in English ONLY.'
    : targetStyle === 'bangla'
    ? 'IMPORTANT: Reply in Bengali (Bangla script) for conversational text. Keep product names, prices, [IMAGE], [ORDER], JSON, URLs, currency codes, and formatting markers in English.'
    : 'IMPORTANT: Reply in Romanized Banglish ONLY (English letters, no Unicode).';

  const markerProtectionNote = protectedMarkers
    ? '\n\nPRESERVE THESE EXACTLY — do not translate or modify:\n'
      + (protectedMarkers.orderBlock ? `[ORDER] BLOCK: ${protectedMarkers.orderBlock}\n` : '')
      + (protectedMarkers.imageMarkers.length > 0 ? `[IMAGE] MARKERS: ${protectedMarkers.imageMarkers.join(', ')}\n` : '')
      + 'These markers must appear verbatim in your output if they came from the original.'
    : '';

  const correctionPrompts: Record<string, string> = {
    english: `The user said: "${originalText}"

You replied in Bengali/Mixed: "${badReply}"

Reply again in English ONLY. No Bengali.${markerProtectionNote}`,
    bangla: `The user said: "${originalText}"

You replied in English/Mixed: "${badReply}"

Reply again in Bengali (Bangla script).${markerProtectionNote}

RULES:
- Conversational text must be in Bengali (Bangla script).
- Product names, prices, currency codes, [IMAGE] markers, [ORDER] blocks, JSON, URLs, phone numbers, and structural marks (*bold*) stay in English.
- Output the [ORDER] block and [IMAGE] markers exactly as they appear above if they were present.`,
    banglish: `The user said: "${originalText}"

You replied using Bengali Unicode: "${badReply}"

Reply again using Romanized Banglish ONLY (English letters for Bengali words).${markerProtectionNote}

RULES:
- Use English letters to write Bengali words.
- Product names, prices, currency codes, [IMAGE], [ORDER], JSON, URLs, and structural marks stay as-is.
- Never use Bengali/Bangla Unicode script.`,
  };

  const prompt = correctionPrompts[targetStyle];
  if (!prompt) return null;

  try {
    // Preserve the seller mode system prompt and append the language instruction
    const originalSystem = aiOpts.systemPrompt || '';
    const fullSystemMsg = originalSystem
      ? `${originalSystem}\n\n${langInstruction}`
      : langInstruction;

    const maxTokens = Math.max(aiOpts.maxTokens || 1024, 512);

    const corrected = await queryAI(prompt, { ...aiOpts, systemPrompt: fullSystemMsg, maxTokens, wordLimit: 500 });

    // NOTE: reattachment of [ORDER]/[IMAGE] markers is handled by the caller
    // (seller.ts / modes/index.ts) — do NOT reattach here to avoid duplication.

    return corrected;
  } catch {
    return null;
  }
}
