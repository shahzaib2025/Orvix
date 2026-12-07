const { info } = require('./model-client.cjs');
const { providerFor } = require('./provider-registry.cjs');
const { requestWithKeyPool } = require('./api-key-store.cjs');
const { requestWithRetry } = require('./model-retry.cjs');

/**
 * Ephemeral prompt optimizer (Promptalizer).
 * Transforms raw thoughts into a structured, high-signal prompt using the selected model.
 * 
 * Strict isolation guarantees:
 * - Never touches taskStore, runJournal, or turnReportStore.
 * - Leaves conversation history and future tasks 100% clean.
 * - Zero disk persistence.
 */
async function promptalize({ prompt, modelId, variant, credentials, timeoutMs = 60000, signal, onDelta }) {
  const rawText = String(prompt || '').trim();
  if (!rawText) {
    throw new Error('Please type your raw ideas or prompt before running promptalize.');
  }

  // Strip leading /promptalize command prefix if user typed it into the input
  const cleanInput = rawText.replace(/^\/promptalize(?:\s+|$)/i, '').trim();
  if (!cleanInput) {
    throw new Error('Please type your raw ideas or prompt after /promptalize.');
  }

  const effectiveModelId = modelId || 'opencode/big-pickle';
  let model;
  try {
    model = info(effectiveModelId);
  } catch (err) {
    // Fallback if modelId is unknown or stale
    try {
      model = info('opencode/big-pickle');
    } catch {
      throw err;
    }
  }

  const provider = providerFor(model, credentials?.getBaseUrl?.(model.credentialTier));
  const key = credentials?.getKey ? credentials.getKey(provider.credentialTier) : '';

  const controller = new AbortController();
  const effectiveTimeout = Math.max(5000, Math.min(timeoutMs, 60000));
  const timeoutId = setTimeout(() => {
    try { controller.abort(new Error('Promptalize request timed out.')); } catch {}
  }, effectiveTimeout);

  const effectiveSignal = (signal && typeof signal.addEventListener === 'function')
    ? AbortSignal.any([signal, controller.signal])
    : controller.signal;

  const options = {
    modelId: model.id,
    variant: variant ?? null,
    purpose: 'promptalize',
    sessionId: `promptalize-${Date.now()}`,
    history: [{ role: 'user', content: cleanInput }],
    tools: [],
    key,
    providerBaseUrl: provider?.baseUrl,
    timeoutMs: effectiveTimeout,
    signal: effectiveSignal,
    onDelta: typeof onDelta === 'function' ? onDelta : undefined,
  };

  const execute = opts => requestWithRetry(opts);

  let response;
  try {
    if (credentials?.apiKeys && ['google', 'groq', 'cerebras', 'nara', 'routeway', 'requesty', 'inception'].includes(provider.credentialTier)) {
      response = await requestWithKeyPool(options, provider.credentialTier, credentials.apiKeys, execute);
    } else {
      response = await execute(options);
    }
  } catch (err) {
    if (/401|unauthorized|invalid credential/i.test(err?.message ?? '') && model.id !== 'opencode/big-pickle') {
      console.warn(`[Orvix Promptalize] ${model.name} returned 401. Falling back to Big Pickle.`);
      try {
        const fallbackModel = info('opencode/big-pickle');
        const fallbackProvider = providerFor(fallbackModel, credentials?.getBaseUrl?.(fallbackModel.credentialTier));
        const fallbackOptions = {
          ...options,
          modelId: fallbackModel.id,
          providerBaseUrl: fallbackProvider?.baseUrl,
          key: '',
          onDelta: typeof onDelta === 'function' ? onDelta : undefined,
        };
        response = await execute(fallbackOptions);
      } catch {
        throw err;
      }
    } else {
      throw err;
    }
  } finally {
    clearTimeout(timeoutId);
  }

  let text = String(response?.text ?? '').trim();

  // Strip markdown code fences if the model wrapped the entire output in ``` or ```markdown
  if (text.startsWith('```') && text.endsWith('```')) {
    const lines = text.split('\n');
    if (lines.length >= 3) {
      text = lines.slice(1, -1).join('\n').trim();
    }
  }

  // Strip common conversational intros
  const introRegex = /^(?:here(?:\s+is|\s+'s)?\s+(?:an?|the)?\s*(?:optimized|engineered|refined|structured|improved|rewritten)?\s*prompt(?:\s*for\s*(?:you|this))?[:\s\-*]*\n+)/i;
  const match = introRegex.exec(text);
  if (match) {
    text = text.slice(match[0].length).trim();
  }

  if (!text) {
    throw new Error('Model returned an empty response. Please try again.');
  }

  return { ok: true, prompt: text };
}

module.exports = { promptalize };
