const { isIP } = require('node:net');

const PROVIDER_ENV = Object.freeze({
  tinyfish: 'TINYFISH_API_KEY',
  exa: 'EXA_API_KEY',
  tavily: 'TAVILY_API_KEY',
  firecrawl: 'FIRECRAWL_API_KEY',
  parallel: 'PARALLEL_API_KEY',
});
const DEFAULT_ORDER = Object.freeze(['tinyfish', 'exa', 'tavily', 'firecrawl', 'parallel']);
const PROVIDER_LABELS = Object.freeze({ tinyfish: 'TinyFish', exa: 'Exa', tavily: 'Tavily', firecrawl: 'Firecrawl', parallel: 'Parallel' });
const cooldowns = new Map();
const timeout = (signal, milliseconds) => signal
  ? AbortSignal.any([signal, AbortSignal.timeout(milliseconds)])
  : AbortSignal.timeout(milliseconds);

let settings = {
  getKey: provider => String(process.env[PROVIDER_ENV[provider]] ?? '').trim(),
  order: [...DEFAULT_ORDER],
  fetcher: (...args) => fetch(...args),
};

function configureSearchProviders(options = {}) {
  const order = Array.isArray(options.order) ? options.order : DEFAULT_ORDER;
  const seen = new Set();
  settings = {
    getKey: typeof options.getKey === 'function'
      ? options.getKey
      : provider => String(options.keys?.[provider] ?? process.env[PROVIDER_ENV[provider]] ?? '').trim(),
    order: order.filter(name => {
      if (!DEFAULT_ORDER.includes(name) || seen.has(name)) return false;
      seen.add(name);
      return true;
    }),
    fetcher: typeof options.fetcher === 'function' ? options.fetcher : (...args) => fetch(...args),
  };
  cooldowns.clear();
}

function keyFor(provider) {
  try { return String(settings.getKey(provider) ?? '').trim(); }
  catch { return ''; }
}

function coolingDown(provider, now = Date.now()) {
  const until = cooldowns.get(provider) || 0;
  if (until <= now && cooldowns.has(provider)) cooldowns.delete(provider);
  return until > now;
}

function getAgentProviderOrder() {
  return settings.order.filter(provider => Boolean(keyFor(provider)) && !coolingDown(provider));
}

function setCooldown(provider, milliseconds) {
  const until = Date.now() + Math.max(1000, Number(milliseconds) || 0);
  cooldowns.set(provider, Math.max(cooldowns.get(provider) || 0, until));
}

function retryAfter(error) {
  const value = Number(error?.retryAfterMs);
  if (Number.isFinite(value) && value > 0) return Math.min(value, 60 * 60 * 1000);
  return 60000;
}

function providerError(provider, status, message, headers) {
  const error = new Error(`${provider} search failed${status ? ` (HTTP ${status})` : ''}: ${message}`);
  error.provider = provider;
  error.status = Number(status) || 0;
  const header = headers?.get?.('retry-after');
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds > 0) error.retryAfterMs = seconds * 1000;
  else if (header) {
    const date = Date.parse(header);
    if (Number.isFinite(date)) error.retryAfterMs = Math.max(0, date - Date.now());
  }
  return error;
}

async function responseJson(provider, response) {
  if (!response?.ok) {
    let message = '';
    try {
      const body = await response?.text?.();
      if (body) {
        try {
          const parsed = JSON.parse(body);
          message = String(parsed?.error ?? parsed?.message ?? parsed?.detail?.error ?? body).slice(0, 500);
        } catch { message = String(body).slice(0, 500); }
      }
    } catch { /* Keep the status as the useful error. */ }
    throw providerError(provider, response?.status, message || 'provider rejected the request', response?.headers);
  }
  try { return await response.json(); }
  catch { throw providerError(provider, response?.status, 'provider returned an unreadable response', response?.headers); }
}

function publicResultUrl(value) {
  try {
    const url = new URL(String(value || ''));
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return '';
    const host = url.hostname.toLowerCase();
    if (isIP(host) || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return '';
    url.hash = '';
    for (const key of [...url.searchParams.keys()]) {
      if (/^(?:utm_|gclid$|fbclid$|ref$|source$)/i.test(key)) url.searchParams.delete(key);
    }
    return url.href;
  } catch { return ''; }
}

function cleanText(value, limit) {
  return String(value ?? '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, limit);
}

function normalizeResults(items, limit, mapper) {
  const seen = new Set();
  const results = [];
  for (const item of Array.isArray(items) ? items : []) {
    const mapped = mapper(item);
    const url = publicResultUrl(mapped?.url);
    if (!url || seen.has(url)) continue;
    let title = cleanText(mapped.title, 200);
    if (!title) { try { title = new URL(url).hostname; } catch { title = ''; } }
    const snippet = cleanText(mapped.snippet, 1500);
    if (!title && !snippet) continue;
    seen.add(url);
    results.push({ title, snippet, url, ...(mapped.date ? { date: String(mapped.date).slice(0, 80) } : {}) });
    if (results.length >= limit) break;
  }
  return results;
}

async function requestText(provider, url, init) {
  return settings.fetcher(url, init).catch(error => {
    if (error?.name === 'AbortError') throw error;
    throw providerError(provider, 0, error?.message || 'network request failed');
  });
}

async function tinyfish({ query, key, limit, signal, purpose }) {
  const url = new URL('https://api.search.tinyfish.ai');
  url.searchParams.set('query', query);
  url.searchParams.set('language', 'en');
  if (purpose) url.searchParams.set('purpose', String(purpose).slice(0, 2000));
  const response = await requestText('tinyfish', url, {
    method: 'GET',
    headers: { 'X-API-Key': key, accept: 'application/json' },
    signal: timeout(signal, 6500),
  });
  const body = await responseJson('tinyfish', response);
  return normalizeResults(body?.results, limit, item => ({
    title: item?.title, snippet: item?.snippet, url: item?.url, date: item?.date,
  }));
}

async function exa({ query, key, limit, signal }) {
  const response = await requestText('exa', 'https://api.exa.ai/search', {
    method: 'POST',
    headers: { 'x-api-key': key, 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({
      query,
      type: 'auto',
      numResults: limit,
      contents: { highlights: true },
    }),
    signal: timeout(signal, 6500),
  });
  const body = await responseJson('exa', response);
  return normalizeResults(body?.results, limit, item => ({
    title: item?.title,
    snippet: Array.isArray(item?.highlights) ? item.highlights.join(' ') : (item?.text || item?.summary),
    url: item?.url,
    date: item?.publishedDate || item?.published_date,
  }));
}

async function tavily({ query, key, limit, signal }) {
  const response = await requestText('tavily', 'https://api.tavily.com/search', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${key}`,
      'content-type': 'application/json',
      accept: 'application/json',
    },
    body: JSON.stringify({
      query,
      search_depth: 'basic',
      max_results: limit,
      include_answer: false,
      include_raw_content: false,
    }),
    signal: timeout(signal, 6500),
  });
  const body = await responseJson('tavily', response);
  return normalizeResults(body?.results, limit, item => ({
    title: item?.title, snippet: item?.content, url: item?.url, date: item?.published_date,
  }));
}

async function firecrawl({ query, key, limit, signal }) {
  const response = await requestText('firecrawl', 'https://api.firecrawl.dev/v2/search', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${key}`,
      'content-type': 'application/json',
      accept: 'application/json',
    },
    body: JSON.stringify({ query, limit, sources: ['web'] }),
    signal: timeout(signal, 7000),
  });
  const body = await responseJson('firecrawl', response);
  const items = body?.data?.web || body?.data || body?.web || [];
  return normalizeResults(items, limit, item => ({
    title: item?.title, snippet: item?.description || item?.markdown, url: item?.url,
  }));
}

async function parallel({ query, key, limit, signal }) {
  const response = await requestText('parallel', 'https://api.parallel.ai/v1/search', {
    method: 'POST',
    headers: { 'x-api-key': key, 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({
      objective: `Find current, reliable web sources for: ${query}`,
      search_queries: [query],
      mode: 'fast',
      advanced_settings: { max_results: limit },
    }),
    signal: timeout(signal, 7000),
  });
  const body = await responseJson('parallel', response);
  return normalizeResults(body?.results, limit, item => ({
    title: item?.title,
    snippet: Array.isArray(item?.excerpts) ? item.excerpts.join(' ') : item?.excerpts,
    url: item?.url,
    date: item?.publish_date || item?.published_date,
  }));
}

const adapters = { tinyfish, exa, tavily, firecrawl, parallel };

async function searchProvider(provider, query, options = {}) {
  if (!DEFAULT_ORDER.includes(provider)) throw new Error(`Unknown agent search provider: ${provider}.`);
  if (coolingDown(provider)) throw new Error(`${provider} search is cooling down after a provider failure.`);
  const key = keyFor(provider);
  if (!key) throw new Error(`${provider} search is not configured.`);
  const limit = Math.min(15, Math.max(1, Number(options.limit) || 8));
  try {
    return await adapters[provider]({
      query,
      key,
      limit,
      signal: options.signal,
      purpose: options.purpose,
    });
  } catch (error) {
    if (options.signal?.aborted) throw error;
    const status = Number(error?.status) || 0;
    if (status === 429) setCooldown(provider, retryAfter(error));
    else if ([401, 402, 403].includes(status)) setCooldown(provider, 10 * 60 * 1000);
    else if (status >= 500 || !status) setCooldown(provider, 30 * 1000);
    throw error;
  }
}

module.exports = {
  PROVIDER_ENV,
  DEFAULT_ORDER,
  PROVIDER_LABELS,
  configureSearchProviders,
  getAgentProviderOrder,
  searchProvider,
};
