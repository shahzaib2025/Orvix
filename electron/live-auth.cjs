const MODELS = Object.freeze({
  Fast: process.env.GEMINI_FAST_MODEL || 'gemini-4-live',
  AgentVoice: process.env.GEMINI_AGENT_VOICE_MODEL || process.env.GEMINI_FAST_MODEL || 'gemini-4-live',
  Thinking: 'gemini-3.8-live-extended-thinking',
});
const { googleGenAI } = require('./google-genai.cjs');
const { createHash } = require('node:crypto');
const keyIdentifier = key => createHash('sha256').update(key).digest('hex').slice(0,16);


function getCandidateApiKeys() {
  const priority = (process.env.GEMINI_API_KEY_PRIORITY || '159,97,jdhru,fbd')
    .split(',')
    .map(p => p.trim().toUpperCase())
    .filter(Boolean);
  const keys = [];
  for (const p of priority) {
    const key = process.env[`GEMINI_API_KEY_${p}`]?.trim();
    if (key && !keys.includes(key)) keys.push(key);
  }
  for (const [name, val] of Object.entries(process.env)) {
    if (name.startsWith('GEMINI_API_KEY_') && name !== 'GEMINI_API_KEY_PRIORITY') {
      const trimmed = val?.trim();
      if (trimmed && !keys.includes(trimmed)) keys.push(trimmed);
    }
  }
  return keys;
}

const pendingTokens = new Map();
const tokenCache = new Map();
const TOKEN_TTL_MS = 4 * 60_000;
const TOKEN_REFRESH_THRESHOLD_MS = 90_000;
function errorDetails(error, keys) {
  const statusValue = error?.status ?? error?.code;
  const status = /^\d{3}$/.test(String(statusValue)) ? Number(statusValue) : undefined;
  const code = error?.cause?.code ?? error?.cause?.cause?.code ?? (status ? undefined : error?.code);
  const redact = value => {
    let text = String(value ?? '');
    for (const key of keys) text = text.split(key).join('[REDACTED]');
    return text.replace(/AIza[\w-]+/g, '[REDACTED]').replace(/auth_tokens\/[^\s"']+/g, 'auth_tokens/[REDACTED]').replace(/([?&]key=)[^&\s"']+/gi, '$1[REDACTED]').slice(0, 1200);
  };
  const message = redact(error?.message);
  const cause = redact(error?.cause?.message);
  // The GenAI SDK reports its request timeout as AbortError/code 20 on some
  // Node/Electron combinations instead of a plain timeout message. Treat that
  // as a retryable timeout rather than an unknown permanent failure.
  const aborted = error?.name === 'AbortError' || String(error?.code) === '20' || /operation was aborted/i.test(`${message} ${cause}`);
  const timeout = aborted || /timeout|timed out|deadline/i.test(`${error?.name} ${code} ${message} ${cause}`);
  const network = /fetch failed|network|ENOTFOUND|EAI_AGAIN|ECONN|EHOST|ENET|UND_ERR_SOCKET/i.test(`${code} ${message} ${cause}`);
  const category = timeout ? 'timeout' : status >= 500 ? 'provider' : network ? 'network' : status === 429 ? 'quota' : [400, 401, 403].includes(status) ? 'credentials' : 'unknown';
  return {category, status, code: redact(code), name: redact(error?.name), message, cause};
}
function tokenFailure(details) {
  const suffix = details.status ? ` (HTTP ${details.status})` : details.code ? ` (${details.code})` : '';
  const messages = {
    timeout: 'Gemini session-token request timed out after a retry. Try again shortly.',
    network: 'Gemini session-token request failed at the network connection. Check DNS, proxy, firewall, and connectivity.',
    provider: 'Gemini returned a temporary server error after a retry. Try again shortly.',
    quota: 'Gemini rate limit reached across all keys. Try again shortly.',
    credentials: 'Gemini rejected all available API keys. Check their validity and API permissions.',
    unknown: 'Gemini session-token request failed. See the [LiveAuth] terminal diagnostic for the original error.',
  };
  return new Error(messages[details.category] + suffix);
}
let serverClockOffsetMs = 0;
async function syncServerClockOffset() {
  if (typeof fetch !== 'function') return false;
  try {
    const response = await fetch('https://generativelanguage.googleapis.com/', {
      method: 'HEAD',
      signal: typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(5_000) : undefined,
    });
    const serverMs = Date.parse(response.headers.get('date') || '');
    if (Number.isFinite(serverMs)) {
      serverClockOffsetMs = serverMs - Date.now();
      return true;
    }
  } catch { /* Keep local clock when server header lookup fails. */ }
  return false;
}
async function issueLiveToken(apiKeys) {
  let lastDetails;
  let clockSynced = false;
  for (let i = 0; i < apiKeys.length; i++) {
    for (let attempt = 1; attempt <= 2; attempt++) {
      const started = Date.now();
      const nowMs = Date.now() + serverClockOffsetMs;
      try {
        const ai = googleGenAI({ apiKey: apiKeys[i], httpOptions: { apiVersion: 'v1beta', timeout: 15_000 } });
        const issued = await ai.authTokens.create({config: {
          uses: 16,
          expireTime: new Date(nowMs + 30 * 60_000).toISOString(),
          newSessionExpireTime: new Date(nowMs + 5 * 60_000).toISOString(),
        }});
        if (typeof issued.name !== 'string' || !issued.name) throw new Error('Gemini returned no session token.');
        console.info('[LiveAuth]', JSON.stringify({event:'token_issued', keyIndex:i, attempt, durationMs:Date.now()-started}));
        return {token:issued.name, keyId:keyIdentifier(apiKeys[i]), remainingKeys:apiKeys.length-i-1};
      } catch (error) {
        lastDetails = errorDetails(error, getCandidateApiKeys());
        const clockError = lastDetails.status === 400 && /(?:expire_time|new_session_expire_time).*future/i.test(lastDetails.message);
        if (clockError && !clockSynced) {
          clockSynced = true;
          if (await syncServerClockOffset()) {
            attempt--;
            continue;
          }
        }
        const retry = ['timeout', 'network', 'provider'].includes(lastDetails.category) && attempt < 2;
        console.warn('[LiveAuth]', JSON.stringify({event:'token_request_failed', keyIndex:i, attempt, durationMs:Date.now()-started, ...lastDetails, retry}));
        if (retry) { await new Promise(resolve => setTimeout(resolve, 500)); continue; }
        if (['quota', 'credentials'].includes(lastDetails.category)) break;
        throw tokenFailure(lastDetails);
      }
    }
  }
  throw tokenFailure(lastDetails || {category:'unknown'});
}

function usableCachedToken(poolId, excluded) {
  const entry = tokenCache.get(poolId);
  if (!entry) return null;
  if (entry.remainingUses <= 0 || entry.expiresAtMs - Date.now() <= 60_000 || excluded.has(entry.keyId)) {
    return null;
  }
  return entry;
}

async function mintPoolToken(poolId, apiKeys) {
  let pending = pendingTokens.get(poolId);
  if (!pending) {
    pending = issueLiveToken(apiKeys)
      .then(issued => {
        tokenCache.set(poolId, { ...issued, expiresAtMs: Date.now() + TOKEN_TTL_MS, remainingUses: 16 });
        return issued;
      })
      .finally(() => { if (pendingTokens.get(poolId) === pending) pendingTokens.delete(poolId); });
    pendingTokens.set(poolId, pending);
  }
  return pending;
}

async function createLiveToken(profile, depth = 'MEDIUM', recovery = {}) {
  const model = MODELS[profile];
  if (!model) throw new Error('Unknown voice profile.');
  if (profile === 'Thinking' && !['LOW', 'MEDIUM', 'HIGH'].includes(depth)) throw new Error('Unknown thinking depth.');

  if(!recovery || typeof recovery!=='object' || recovery.excludedKeyIds!==undefined && (!Array.isArray(recovery.excludedKeyIds) || recovery.excludedKeyIds.length>32 || recovery.excludedKeyIds.some(id=>typeof id!=='string'||!/^[a-f0-9]{16}$/.test(id))))throw new Error('Invalid Live recovery options.');
  const excluded = new Set(recovery.excludedKeyIds || []);
  const apiKeys = getCandidateApiKeys().filter(key=>!excluded.has(keyIdentifier(key)));
  if(!apiKeys.length && excluded.size)throw new Error('Gemini Live quota is unavailable across the configured keys. Retry after the provider limit resets.');
  if (!apiKeys.length) throw new Error('Add GEMINI_API_KEY_159 to the app .env and restart Orvix.');

  const poolId = apiKeys.map(keyIdentifier).join(',');
  if (recovery.forceRefresh) tokenCache.delete(poolId);

  const cached = !recovery.forceRefresh ? usableCachedToken(poolId, excluded) : null;
  if (cached) {
    cached.remainingUses--;
    if (cached.remainingUses <= 0) tokenCache.delete(poolId);
    if ((cached.remainingUses <= 3 || cached.expiresAtMs - Date.now() <= TOKEN_REFRESH_THRESHOLD_MS) && !pendingTokens.has(poolId)) {
      void mintPoolToken(poolId, apiKeys).catch(() => {});
    }
    console.info('[LiveAuth]', JSON.stringify({ event: 'token_cache_hit', profile, remainingUses: cached.remainingUses }));
    return { token: cached.token, keyId: cached.keyId, remainingKeys: cached.remainingKeys, model };
  }

  const alreadyPending = pendingTokens.has(poolId);
  if (alreadyPending) console.info('[LiveAuth]', JSON.stringify({ event: 'token_request_shared', profile }));
  const issued = await mintPoolToken(poolId, apiKeys);
  const entry = tokenCache.get(poolId);
  if (entry && entry.token === issued.token) {
    entry.remainingUses = Math.max(0, entry.remainingUses - 1);
  }
  return { ...issued, model };
}

async function warmLiveToken() {
  try {
    const apiKeys = getCandidateApiKeys();
    if (!apiKeys.length) return null;
    const poolId = apiKeys.map(keyIdentifier).join(',');
    if (usableCachedToken(poolId, new Set())) return tokenCache.get(poolId);
    return await mintPoolToken(poolId, apiKeys);
  } catch {
    return null;
  }
}

module.exports = { createLiveToken, warmLiveToken, getCandidateApiKeys, errorDetails };
