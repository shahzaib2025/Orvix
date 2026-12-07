const { redactApiKeys } = require('./api-key-check.cjs');
const { providerFor } = require('./provider-registry.cjs');

function requestReasoning(model) {
  // A compatible Responses endpoint does not imply that every model supports summary requests.
  return Boolean(providerFor(model).reasoningSummary?.(model));
}

const HARMONY_TAG_RE = /<\|(?:constrain|start)\|>\s*(?:(?:assistant|user|system|tool)\s+)?to=[a-zA-Z0-9_.:-]+(?:\s*<\|channel\|>[a-zA-Z0-9_-]+)?|<\|(?:constrain|channel|start|end|message|call|return)\|>(?:\s*(?:xml|json|analysis|commentary|final)(?=\s|<\|)|)/gi;

function stripControlTokens(value) {
  return String(value ?? '').replace(HARMONY_TAG_RE, '').replace(/ {2,}/g, ' ').trim();
}

function cleanProgress(value) {
  return stripControlTokens(redactApiKeys(String(value ?? ''))).slice(0, 16000);
}

// Providers stream reasoning word by word, and some send the words without the
// spaces between them ("No" + "reasoning" + "available."). Harmony tags removed
// from between words do the same thing. Matching on letters only catches every
// spacing and punctuation variant, which is what stopped the pill rendering
// "Noreasoningavailable." as if it were real thinking.
const PLACEHOLDER_ABSENCE_RE = /^no(?:reasoning|thinking|thought)(?:process|text)?(?:is|was)?(?:not)?(?:available|provided)$/;
const PLACEHOLDER_RETRACTION_RE = /^reasoning(?:content)?(?:is)?(?:notavailable|unavailable)$/;

function isPlaceholderReasoning(value) {
  const trimmed = String(value ?? '').trim();
  if (!trimmed) return true;
  const letters = trimmed.toLowerCase().replace(/[^a-z]+/g, '');
  if (letters.length > 120) return false;
  return PLACEHOLDER_ABSENCE_RE.test(letters) || PLACEHOLDER_RETRACTION_RE.test(letters);
}

function extractReasoningDetailsText(details) {
  if (!Array.isArray(details) || !details.length) return '';
  const parts = [];
  for (const item of details) {
    if (!item || typeof item !== 'object') continue;
    const text = typeof item.text === 'string' && item.text
      ? item.text
      : typeof item.summary === 'string' && item.summary
        ? item.summary
        : typeof item.thinking === 'string' && item.thinking
          ? item.thinking
          : '';
    if (text) parts.push(text);
  }
  // Joining with nothing glued separate summaries together ("…analysis.The
  // next block…") and, for word-level details, produced run-together words.
  let joined = '';
  for (const part of parts) {
    if (joined && !/\s$/.test(joined) && !/^\s/.test(part) && !/^[,.;:!?)\]}]/.test(part)) joined += ' ';
    joined += part;
  }
  return joined;
}

function extractResponsesReasoningText(item) {
  if (!item || typeof item !== 'object') return [];
  const summaryParts = (item.summary ?? [])
    .filter(part => part && typeof part.text === 'string' && !isPlaceholderReasoning(part.text))
    .map((part, summaryIndex) => ({
      kind: 'reasoning_summary',
      id: `summary-${item.id ?? 'reasoning'}-${summaryIndex}`,
      phase: 'complete',
      text: cleanProgress(part.text),
    }));
  if (summaryParts.length) return summaryParts;
  const contentParts = (item.content ?? [])
    .filter(part => part && typeof part.text === 'string' && !isPlaceholderReasoning(part.text))
    .map((part, contentIndex) => ({
      kind: 'provider_reasoning',
      id: `reasoning-${item.id ?? 'reasoning'}-${contentIndex}`,
      phase: 'complete',
      text: cleanProgress(part.text),
    }));
  return contentParts;
}

function streamProgress(route, event) {
  if (route === 'responses') {
    if (event.type === 'response.reasoning_summary_text.delta' && typeof event.delta === 'string' && event.delta && !isPlaceholderReasoning(event.delta)) {
      return { kind: 'reasoning_summary', id: `summary-${event.item_id ?? event.output_index}-${event.summary_index ?? 0}`, phase: 'delta', text: cleanProgress(event.delta) };
    }
    if (event.type === 'response.reasoning_summary_text.done' && typeof event.text === 'string' && !isPlaceholderReasoning(event.text)) {
      return { kind: 'reasoning_summary', id: `summary-${event.item_id ?? event.output_index}-${event.summary_index ?? 0}`, phase: 'complete', text: cleanProgress(event.text) };
    }
    if (event.type === 'response.reasoning_text.delta' && typeof event.delta === 'string' && event.delta && !isPlaceholderReasoning(event.delta)) {
      return { kind: 'provider_reasoning', id: `reasoning-${event.item_id ?? event.output_index}-${event.content_index ?? 0}`, phase: 'delta', text: cleanProgress(event.delta) };
    }
    if (event.type === 'response.reasoning_text.done' && typeof event.text === 'string' && !isPlaceholderReasoning(event.text)) {
      return { kind: 'provider_reasoning', id: `reasoning-${event.item_id ?? event.output_index}-${event.content_index ?? 0}`, phase: 'complete', text: cleanProgress(event.text) };
    }
  }
  if (route === 'messages' && event.type === 'content_block_delta' && event.delta?.type === 'thinking_delta' && typeof event.delta.thinking === 'string' && event.delta.thinking && !isPlaceholderReasoning(event.delta.thinking)) {
    return { kind: 'provider_reasoning', id: `thinking-${event.index}`, phase: 'delta', text: cleanProgress(event.delta.thinking) };
  }
  if (route === 'chat') {
    const delta = event.choices?.[0]?.delta;
    const value = [delta?.reasoning_content, delta?.reasoning, delta?.thinking, delta?.thought, extractReasoningDetailsText(delta?.reasoning_details)]
      .find(entry => typeof entry === 'string' && entry.length > 0);
    if (typeof value === 'string' && value && !isPlaceholderReasoning(value)) return { kind: 'provider_reasoning', id: 'provider-reasoning', phase: 'delta', text: cleanProgress(value) };
  }
  return null;
}

function completedProgress(route, data) {
  if (route === 'responses') {
    return (data?.output ?? []).flatMap((item, itemIndex) => {
      if (item?.type !== 'reasoning') return [];
      const resolved = extractResponsesReasoningText({ ...item, id: item.id ?? itemIndex });
      return resolved;
    });
  }
  if (route === 'messages') return (data?.content ?? []).flatMap((part, index) => part?.type === 'thinking' && typeof part.thinking === 'string' && !isPlaceholderReasoning(part.thinking)
    ? [{ kind: 'provider_reasoning', id: `thinking-${index}`, phase: 'complete', text: cleanProgress(part.thinking) }] : []);
  const message = data?.choices?.[0]?.message;
  const value = [message?.reasoning_content, message?.reasoning, message?.thinking, message?.thought, extractReasoningDetailsText(message?.reasoning_details)]
    .find(entry => typeof entry === 'string' && !isPlaceholderReasoning(entry));
  return typeof value === 'string' && !isPlaceholderReasoning(value) ? [{ kind: 'provider_reasoning', id: 'provider-reasoning', phase: 'complete', text: cleanProgress(value) }] : [];
}

module.exports = { requestReasoning, streamProgress, completedProgress, cleanProgress, isPlaceholderReasoning, stripControlTokens };
