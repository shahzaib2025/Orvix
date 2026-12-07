/**
 * Parser for email draft presentation in Orvix Agent chat.
 * Detects :::email-draft containers, ```email-draft blocks,
 * and structured markdown email draft blocks.
 */

export type EmailDraftItem = {
  to: string;
  subject: string;
  from?: string;
  body: string;
  raw: string;
};

export type EmailDraftPresentationResult = {
  drafts: EmailDraftItem[];
  prefaceText?: string;
  afterText?: string;
};

export function emailDraftPresentation(text: string): EmailDraftPresentationResult | null {
  if (!text || typeof text !== 'string') return null;

  // 1. Check for :::email-draft ... ::: or :::email ... :::
  const containerRegex = /:::[ \t]*(?:email[-_]?draft|email)[ \t]*(?:\r?\n)?([\s\S]*?):::/gi;
  // 2. Check for ```email-draft ... ``` or ```email ... ```
  const codeBlockRegex = /```[ \t]*(?:email[-_]?draft|email)[ \t]*(?:\r?\n)?([\s\S]*?)```/gi;

  const matches = [...text.matchAll(containerRegex), ...text.matchAll(codeBlockRegex)];

  if (matches.length === 0) {
    // 3. Fallback: Check for blockquote or section starting with "Email Draft" and containing To: and Subject:
    const blockquoteRegex = /(?:^|\n)(?:>[ \t]*)?(?:#{1,4}[ \t]*)?(?:✉️\s*)?(?:email draft|drafted email|outreach draft)[^\n]*\n([\s\S]*?)(?=\n#{1,4}\s|\n\n\n|$)/i;
    const bqMatch = blockquoteRegex.exec(text);
    if (bqMatch) {
      const content = bqMatch[1].replace(/^[ \t]*>[ \t]?/gm, '');
      if (/(?:^|\n)\s*(?:\*\*)?(?:To|Recipient)\s*:\s*(?:\*\*)?/i.test(content) &&
          /(?:^|\n)\s*(?:\*\*)?Subject\s*:\s*(?:\*\*)?/i.test(content)) {
        const parsed = parseEmailBlock(content, bqMatch[0]);
        if (parsed) {
          const preface = text.slice(0, bqMatch.index).trim();
          const after = text.slice(bqMatch.index + bqMatch[0].length).trim();
          return { drafts: [parsed], prefaceText: preface || undefined, afterText: after || undefined };
        }
      }
    }
    return null;
  }

  const drafts: EmailDraftItem[] = [];
  let firstIndex = text.length;
  let lastEnd = 0;

  for (const match of matches) {
    if (match.index! < firstIndex) firstIndex = match.index!;
    const end = match.index! + match[0].length;
    if (end > lastEnd) lastEnd = end;

    const parsed = parseEmailBlock(match[1], match[0]);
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

function parseEmailBlock(rawContent: string, rawFull: string): EmailDraftItem | null {
  if (!rawContent || !rawContent.trim()) return null;
  const lines = rawContent.split(/\r?\n/);
  let to = '';
  let subject = '';
  let from = 'user@gmail.com';
  let bodyStartIndex = -1;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) {
      if (to && subject && bodyStartIndex === -1) {
        bodyStartIndex = i + 1;
        break;
      }
      continue;
    }

    const toMatch = line.match(/^(?:\*\*)?(?:To|Recipient)\s*:\s*(?:\*\*)?\s*`?([^`*]+)`?/i);
    if (toMatch && !to) {
      to = toMatch[1].trim();
      continue;
    }

    const subjectMatch = line.match(/^(?:\*\*)?Subject\s*:\s*(?:\*\*)?\s*`?([^`*]+)`?/i);
    if (subjectMatch && !subject) {
      subject = subjectMatch[1].trim();
      continue;
    }

    const fromMatch = line.match(/^(?:\*\*)?From\s*:\s*(?:\*\*)?\s*`?([^`*]+)`?/i);
    if (fromMatch) {
      from = fromMatch[1].trim();
      continue;
    }

    if (line.match(/^---+$/) || line.match(/^\*\*\*+$/)) {
      bodyStartIndex = i + 1;
      break;
    }

    if (to && subject && bodyStartIndex === -1) {
      bodyStartIndex = i;
      break;
    }
  }

  let body = '';
  if (bodyStartIndex >= 0) {
    body = lines.slice(bodyStartIndex).join('\n').replace(/^[\r\n]+|[\r\n]+$/g, '').trim();
  } else if (to || subject) {
    const nonHeaderLines = lines.filter(l => !l.match(/^(?:\*\*)?(?:To|Recipient|Subject|From)\s*:\s*/i));
    body = nonHeaderLines.join('\n').trim();
  } else {
    body = rawContent.trim();
  }

  if (!body) return null;

  return {
    to: to || '(Recipient not specified)',
    subject: subject || 'Outreach Email',
    from: from || 'user@gmail.com',
    body,
    raw: rawFull
  };
}

const PLACEHOLDER_PATTERN = /(?:\[\s*(?:your\s+(?:name|company|business|phone|email|website|agency|role|title)|insert\s+[^\]]+|(?:sender|recipient|client|customer|restaurant)\s+(?:name|phone|number|email|contact|website|details)|(?:phone|contact)\s+number|demo\s+link|website\s+url|portfolio\s+link|\.\.\.)\s*\]|<(?:your\s+(?:name|company|phone|email)|insert\s+[^>]+)>)/i;
const PLACEHOLDER_EXACT_INNER = /^(?:your\s+(?:name|company|business|phone|email|website|agency|role|title|service|details)|insert\s+[^\]]+|name|company|business|phone|email|website|url|link|demo\s+link|contact(?:\s+info)?|recipient(?:\s+(?:name|phone|email|contact))?|client(?:\s+(?:name|phone|email|contact))?|restaurant(?:\s+(?:name|phone|email|contact))?|todo|tbd|\.\.\.)$/i;
const PLACEHOLDER_KEYWORDS = /\b(?:your\s+(?:name|company|business|phone|email|website|agency|details|role)|(?:company|business|restaurant|client|customer|sender|recipient)\s+(?:name|phone|email|contact)|insert\s+|(?:phone|contact)\s+number|demo\s+link|website\s+link|link\s+here|url\s+here|phone\s+here|name\s+here)/i;

export function hasDraftPlaceholders(draft: EmailDraftItem): boolean {
  if (!draft) return false;
  const combined = `${draft.to}\n${draft.subject}\n${draft.body}`;
  if (PLACEHOLDER_PATTERN.test(combined)) return true;

  const bracketMatches = combined.match(/\[[^\]\r\n]{2,80}\](?!\()/g) || [];
  for (const match of bracketMatches) {
    const inner = match.slice(1, -1).trim();
    if (PLACEHOLDER_EXACT_INNER.test(inner)) return true;
    if (PLACEHOLDER_KEYWORDS.test(inner)) return true;
  }
  return false;
}
