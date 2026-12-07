/**
 * Parser for WhatsApp draft presentation in Orvix Agent chat.
 * Detects :::whatsapp-draft containers, ```whatsapp-draft blocks,
 * and structured markdown WhatsApp draft blocks.
 */

export type WhatsAppDraftItem = {
  to: string;
  message: string;
  raw: string;
};

export type WhatsAppDraftPresentationResult = {
  drafts: WhatsAppDraftItem[];
  prefaceText?: string;
  afterText?: string;
};

export function whatsappDraftPresentation(text: string): WhatsAppDraftPresentationResult | null {
  if (!text || typeof text !== 'string') return null;

  // 1. Check for :::whatsapp-draft ... ::: or :::whatsapp ... :::
  const containerRegex = /:::[ \t]*(?:whatsapp[-_]?draft|whatsapp)[ \t]*(?:\r?\n)?([\s\S]*?):::/gi;
  // 2. Check for ```whatsapp-draft ... ``` or ```whatsapp ... ```
  const codeBlockRegex = /```[ \t]*(?:whatsapp[-_]?draft|whatsapp)[ \t]*(?:\r?\n)?([\s\S]*?)```/gi;

  const matches = [...text.matchAll(containerRegex), ...text.matchAll(codeBlockRegex)];

  if (matches.length === 0) {
    const headingRegex = /(?:^|\n)(?:#{1,4}[ \t]*)?(?:whatsapp draft|drafted whatsapp message|whatsapp message draft)[^\n]*\n([\s\S]*?)(?=\n#{1,4}\s|\n\n\n|$)/i;
    const headingMatch = headingRegex.exec(text);
    if (headingMatch) {
      const content = headingMatch[1];
      const parsed = parseWhatsAppBlock(content, headingMatch[0]);
      if (parsed) {
        const preface = text.slice(0, headingMatch.index).trim();
        const after = text.slice(headingMatch.index + headingMatch[0].length).trim();
        return { drafts: [parsed], prefaceText: preface || undefined, afterText: after || undefined };
      }
    }
    return null;
  }

  const drafts: WhatsAppDraftItem[] = [];
  let firstIndex = text.length;
  let lastEnd = 0;

  for (const match of matches) {
    if (match.index! < firstIndex) firstIndex = match.index!;
    const end = match.index! + match[0].length;
    if (end > lastEnd) lastEnd = end;

    const parsed = parseWhatsAppBlock(match[1], match[0]);
    if (parsed) drafts.push(parsed);
  }

  if (drafts.length === 0) return null;

  const prefaceText = text.slice(0, firstIndex).trim();
  const afterText = text.slice(lastEnd).trim();

  return {
    drafts,
    prefaceText: prefaceText || undefined,
    afterText: afterText || undefined
  };
}

function parseWhatsAppBlock(rawContent: string, rawFull: string): WhatsAppDraftItem | null {
  if (!rawContent || !rawContent.trim()) return null;
  const lines = rawContent.split(/\r?\n/);
  let to = '';
  let bodyStartIndex = -1;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();

    const toMatch = line.match(/^(?:\*\*)?(?:To|Recipient|Chat|Contact|Phone|Number|Target|For)\s*:\s*(?:\*\*)?\s*`?([^`*]+)`?/i);
    if (toMatch && !to) {
      to = toMatch[1].trim();
      continue;
    }

    if (!line) {
      if (to && bodyStartIndex === -1) {
        bodyStartIndex = i + 1;
        break;
      }
      continue;
    }

    if (line.match(/^---+$/) || line.match(/^\*\*\*+$/)) {
      bodyStartIndex = i + 1;
      break;
    }

    if (to && bodyStartIndex === -1) {
      bodyStartIndex = i;
      break;
    }
  }

  let message = '';
  if (bodyStartIndex >= 0) {
    message = lines.slice(bodyStartIndex).join('\n').replace(/^[\r\n]+|[\r\n]+$/g, '').trim();
  } else if (to) {
    message = lines.filter(l => !l.match(/^(?:\*\*)?(?:To|Recipient|Chat|Contact|Phone|Number|Target|For)\s*:\s*(?:\*\*)?\s*`?([^`*]+)`?/i)).join('\n').trim();
  } else {
    message = rawContent.trim();
  }

  if (!message) return null;

  return {
    to: to || 'WhatsApp Outreach',
    message,
    raw: rawFull
  };
}

const PLACEHOLDER_PATTERN = /(?:\[\s*(?:your\s+(?:name|company|business|phone|email|website|agency|role|title)|insert\s+[^\]]+|(?:sender|recipient|client|customer|restaurant)\s+(?:name|phone|number|email|contact|website|details)|(?:phone|contact)\s+number|demo\s+link|website\s+url|portfolio\s+link|\.\.\.)\s*\]|<(?:your\s+(?:name|company|phone|email)|insert\s+[^>]+)>)/i;
const PLACEHOLDER_EXACT_INNER = /^(?:your\s+(?:name|company|business|phone|email|website|agency|role|title|service|details)|insert\s+[^\]]+|name|company|business|phone|email|website|url|link|demo\s+link|contact(?:\s+info)?|recipient(?:\s+(?:name|phone|email|contact))?|client(?:\s+(?:name|phone|email|contact))?|restaurant(?:\s+(?:name|phone|email|contact))?|todo|tbd|\.\.\.)$/i;
const PLACEHOLDER_KEYWORDS = /\b(?:your\s+(?:name|company|business|phone|email|website|agency|details|role)|(?:company|business|restaurant|client|customer|sender|recipient)\s+(?:name|phone|email|contact)|insert\s+|(?:phone|contact)\s+number|demo\s+link|website\s+link|link\s+here|url\s+here|phone\s+here|name\s+here)/i;

export function hasWhatsAppDraftPlaceholders(draft: WhatsAppDraftItem): boolean {
  if (!draft) return false;
  const combined = `${draft.to}\n${draft.message}`;
  if (PLACEHOLDER_PATTERN.test(combined)) return true;

  const bracketMatches = combined.match(/\[[^\]\r\n]{2,80}\](?!\()/g) || [];
  for (const match of bracketMatches) {
    const inner = match.slice(1, -1).trim();
    if (PLACEHOLDER_EXACT_INNER.test(inner)) return true;
    if (PLACEHOLDER_KEYWORDS.test(inner)) return true;
  }
  return false;
}
