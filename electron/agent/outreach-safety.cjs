// Outreach and communication safety validator:
// Prevents agents from emitting or sending messages with unresolved template placeholders
// such as [Your Name], [Company Name], [Phone], [Insert Link], etc.

const PLACEHOLDER_PATTERN = /(?:\[\s*(?:your\s+(?:name|company|business|phone|email|website|agency|role|title)|insert\s+[^\]]+|(?:sender|recipient|client|customer|restaurant)\s+(?:name|phone|number|email|contact|website|details)|(?:phone|contact)\s+number|demo\s+link|website\s+url|portfolio\s+link|\.\.\.)\s*\]|<(?:your\s+(?:name|company|phone|email)|insert\s+[^>]+)>)/i;

const PLACEHOLDER_EXACT_INNER = /^(?:your\s+(?:name|company|business|phone|email|website|agency|role|title|service|details)|insert\s+[^\]]+|name|company|business|phone|email|website|url|link|demo\s+link|contact(?:\s+info)?|recipient(?:\s+(?:name|phone|email|contact))?|client(?:\s+(?:name|phone|email|contact))?|restaurant(?:\s+(?:name|phone|email|contact))?|todo|tbd|\.\.\.)$/i;

const PLACEHOLDER_KEYWORDS = /\b(?:your\s+(?:name|company|business|phone|email|website|agency|details|role)|(?:company|business|restaurant|client|customer|sender|recipient)\s+(?:name|phone|email|contact)|insert\s+|(?:phone|contact)\s+number|demo\s+link|website\s+link|link\s+here|url\s+here|phone\s+here|name\s+here)/i;

function hasUnresolvedPlaceholders(text) {
  if (!text || typeof text !== 'string') return false;
  if (PLACEHOLDER_PATTERN.test(text)) return true;

  // Inspect bracket tokens that are NOT markdown links (i.e. not immediately followed by '(')
  const bracketMatches = text.match(/\[[^\]\r\n]{2,80}\](?!\()/g) || [];
  for (const match of bracketMatches) {
    const inner = match.slice(1, -1).trim();
    if (PLACEHOLDER_EXACT_INNER.test(inner)) return true;
    if (PLACEHOLDER_KEYWORDS.test(inner)) return true;
  }
  return false;
}

module.exports = { hasUnresolvedPlaceholders };
