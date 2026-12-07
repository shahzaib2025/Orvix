const continuationRequest = /^(?:please\s+)?(?:continue(?:\s+(?:the\s+)?task)?|keep\s+going|carry\s+on|resume(?:\s+the\s+task)?|finish(?:\s+(?:it|the\s+task))?|complete\s+(?:it|the\s+task)|go\s+on|go\s+ahead|go\s+for\s+it|proceed|do(?:\s+it)?|yes(?:\s*,?\s*do\s+it)?|yeah|yep|ok(?:ay)?|sure)[.!…\s]*$/i;

function isContinuationRequest(value) {
  return typeof value === 'string' && continuationRequest.test(value.trim());
}

// Assistant prose is context, never a user instruction. Resumed sessions can
// end with an assistant message; use the most recent user-authored request.
function latestUserRequest(messages, fallback = '') {
  if (Array.isArray(messages)) {
    for (let index = messages.length - 1; index >= 0; index--) {
      const message = messages[index];
      if (message?.role === 'user' && String(message.content ?? '').trim()) return String(message.content);
    }
  }
  return String(fallback ?? '');
}

module.exports = { isContinuationRequest, latestUserRequest };
