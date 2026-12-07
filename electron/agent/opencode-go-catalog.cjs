const fs = require('node:fs');
const path = require('node:path');

// The OpenCode Go catalog is a public JSON list. It is loaded with a plain
// HTTPS request: no OpenCode binary, no headless server, no SDK client and no
// child process is started for a refresh.
const ENDPOINT = 'https://opencode.ai/zen/go/v1/models';
const MAX_AGE_MS = 6 * 60 * 60 * 1000;
const TIMEOUT_MS = 12000;
// v3 dropped bundled models from the served list, so a v2 cache still holding
// them must not be reused.
const SCHEMA_VERSION = 3;
const ROUTES = { 'chat-completions': 'chat', responses: 'responses', messages: 'messages' };

const positive = value => (Number.isFinite(value) && value > 0 ? value : null);

function priceInfo(item) {
  const text = item?.cost?.text;
  const input = positive(text?.input?.price);
  const output = positive(text?.output?.price);
  const cacheRead = positive(text?.input?.cache?.read);
  if (input === null && output === null) return null;
  const rawMultipliers = item?.cost?.multipliers;
  const multiplier = Array.isArray(rawMultipliers)
    ? positive(Math.max(0, ...rawMultipliers.map(entry => Number(entry?.factor ?? 0))))
    : positive(rawMultipliers?.time_of_day);
  return { input, output, cacheRead, multiplier };
}

function supportInfo(item) {
  const capabilities = item?.capabilities ?? {};
  const modalities = Array.isArray(item?.modalities?.input) ? item.modalities.input : [];
  const has = prefix => modalities.some(value => typeof value === 'string' && value.startsWith(prefix));
  const reasoning = capabilities.reasoning ?? {};
  return {
    tools: capabilities.tools?.supported !== false,
    reasoning: Array.isArray(reasoning.effort) ? reasoning.effort.length > 0 : reasoning.toggle === true,
    vision: has('image'),
    audio: has('audio'),
    video: has('video'),
    structuredOutput: capabilities.structured_output?.supported === true,
    temperature: capabilities.temperature?.supported !== false,
    systemUpdates: capabilities.system_updates?.supported === true,
  };
}

// The Go block is a per-plan allowance index published on every model, not a
// price. Go is always 100; Plus and Teams are multiples of it.
function goInfo(item) {
  const block = item?.go;
  if (!block || typeof block !== 'object') return null;
  const usage = block.monthly_usage ?? {};
  return {
    monthlyUsage: {
      go: positive(usage.go),
      goPlus: positive(usage['go-plus']),
      goTeams: positive(usage['go-teams']),
    },
    training: block.training === true,
    zeroDataRetention: block.zdr === true,
    featured: block.featured === true,
    limitedRegions: block.limited_regions === true,
  };
}
const PREFERENCE = ['chat-completions', 'responses', 'messages'];

const bundledModels = require('../opencode-models.json')
  .filter(model => model.id.startsWith('opencode-go/'));
// The shipped entries stay resolvable, so a task saved against a model that the
// vendor has since unlisted still runs instead of failing to resolve.
const known = new Map(bundledModels.map(model => [model.id, model]));

// Served only what the vendor has actually listed. The shipped list is a
// resolution table (`known`), never a display list: it holds models the vendor
// may have removed, and offering one would fail at the provider.
let models = [];
let excluded = [];
let updatedAt = 0;
let error = '';
let directory = null;
let notify = null;
let keyFor = null;
let inFlight = null;

// A model keeps the route that already works for it when the vendor still
// advertises that endpoint. New models follow the most portable endpoint.
function routeFor(item) {
  const advertised = Object.keys(item?.api ?? {}).filter(api => ROUTES[api]);
  if (!advertised.length) return null;
  const existing = known.get(`opencode-go/${item.id}`)?.route;
  if (existing && advertised.some(api => ROUTES[api] === existing)) return existing;
  return ROUTES[PREFERENCE.find(api => advertised.includes(api))];
}

function normalizeGoCatalog(payload) {
  const list = Array.isArray(payload) ? payload : Array.isArray(payload?.data) ? payload.data : null;
  if (!list) throw new Error('The OpenCode Go model list response was not recognized.');
  const next = [], skipped = [], seen = new Set();
  for (const item of list) {
    const slug = typeof item?.id === 'string' ? item.id.trim() : '';
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,98}$/.test(slug)) continue;
    const id = `opencode-go/${slug}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const name = (typeof item?.name === 'string' && item.name.trim() ? item.name.trim() : slug).slice(0, 120);
    const route = routeFor(item);
    if (!route) {
      skipped.push({ id, name, reason: 'Its vendor endpoint offers no chat, responses or messages route.' });
      continue;
    }
    if (item?.capabilities?.tools?.supported === false) {
      skipped.push({ id, name, reason: 'Tool calling is unavailable.' });
      continue;
    }
    // Keep the vendor's own API map so a task can be routed to the exact
    // endpoint variant the model publishes, not just the preferred one.
    const apiMap = {};
    for (const [apiName, apiBlock] of Object.entries(item?.api ?? {})) {
      if (!apiBlock || typeof apiBlock !== 'object') continue;
      apiMap[apiName] = {
        baseUrl: typeof apiBlock.base_url === 'string' ? apiBlock.base_url.slice(0, 300) : null,
        sdk: apiBlock.sdk && typeof apiBlock.sdk === 'object'
          ? Object.fromEntries(Object.entries(apiBlock.sdk).map(([k, v]) => [String(k).slice(0, 60), String(v).slice(0, 200)]))
          : null,
      };
    }
    const raw = Array.isArray(item?.modalities?.input) ? item.modalities.input : [];
    const input = [];
    if (!raw.length || raw.includes('text')) input.push('text');
    if (raw.some(value => typeof value === 'string' && value.startsWith('image'))) input.push('image');
    const variants = [];
    const reasoning = item?.capabilities?.reasoning;
    if (Array.isArray(reasoning?.effort) && reasoning.effort.length > 0) {
      for (const level of reasoning.effort) {
        if (typeof level === 'string' && /^[\w-]{1,30}$/.test(level) && !variants.includes(level)) {
          variants.push(level);
        }
      }
    } else if (reasoning?.toggle === true) {
      variants.push('none', 'thinking');
    } else if (item?.variants && typeof item.variants === 'object') {
      for (const key of Object.keys(item.variants)) {
        if (typeof key === 'string' && /^[\w-]{1,30}$/.test(key) && !variants.includes(key)) {
          variants.push(key);
        }
      }
    }
    next.push({
      name,
      id,
      route,
      input: input.length ? input : ['text'],
      variants,
      contextLength: Number.isFinite(item?.limit?.context) && item.limit.context > 0 ? item.limit.context : null,
      outputLimit: Number.isFinite(item?.limit?.output) && item.limit.output > 0 ? item.limit.output : null,
      supportsTemperature: item?.capabilities?.temperature?.supported !== false,
      apiMap,
      // Spec sheet for the picker's details pane. Prices are USD per 1M tokens
      // exactly as published; nothing here is estimated.
      cost: priceInfo(item),
      supports: supportInfo(item),
      go: goInfo(item),
      description: typeof item?.description === 'string' ? item.description.slice(0, 220) : '',
      family: typeof item?.family === 'string' ? item.family.slice(0, 60) : '',
      openWeights: item?.open_weights === true,
    });
  }
  // The vendor list is the only source of truth for what the plan offers. A
  // bundled model the vendor has unlisted must not appear here: it would claim
  // plan coverage the account does not have. It still resolves by id through
  // `known`, so a task saved against one keeps working.
  return { models: next, excluded: skipped };
}

async function requestModels() {
  const key = typeof keyFor === 'function' ? String(keyFor() ?? '').trim() : '';
  const headers = { accept: 'application/json' };
  let response = await fetch(ENDPOINT, {
    headers: key ? { ...headers, authorization: `Bearer ${key}` } : headers,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  // The list is published without credentials. If a key is stored but the
  // endpoint refuses it, read the public list rather than failing the refresh.
  if (key && (response.status === 401 || response.status === 403)) {
    response = await fetch(ENDPOINT, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
  }
  if (!response.ok) throw new Error(`The OpenCode Go model list is unavailable (HTTP ${response.status}).`);
  return response.json();
}

function snapshot() {
  return { models, excluded, updatedAt, stale: !updatedAt || Date.now() - updatedAt > MAX_AGE_MS, error };
}

function goCatalogFields(catalog = snapshot()) {
  return {
    goModels: catalog.models,
    goExcluded: catalog.excluded,
    goUpdatedAt: catalog.updatedAt,
    goStale: catalog.stale,
    goError: catalog.error,
  };
}

function valid(model) {
  return Boolean(model) && typeof model.id === 'string' && model.id.startsWith('opencode-go/')
    && typeof model.name === 'string' && ['chat', 'responses', 'messages'].includes(model.route)
    && Array.isArray(model.input);
}

function save() {
  if (!directory) return;
  try {
    fs.writeFileSync(path.join(directory, 'opencode-go-catalog.json'), JSON.stringify({ schemaVersion: SCHEMA_VERSION, models, excluded, updatedAt }));
  } catch (failure) {
    console.error('[Orvix] Could not save the OpenCode Go catalog:', failure.message);
  }
}

function load() {
  if (!directory) return;
  try {
    const saved = JSON.parse(fs.readFileSync(path.join(directory, 'opencode-go-catalog.json'), 'utf8'));
    // A cache written by an older schema may list models this build no longer
    // trusts, so it is discarded rather than shown until the next fetch lands.
    if (saved?.schemaVersion !== SCHEMA_VERSION) return;
    const savedModels = Array.isArray(saved?.models) ? saved.models.filter(valid) : [];
    if (!savedModels.length) return;
    models = savedModels;
    excluded = Array.isArray(saved.excluded) ? saved.excluded.filter(item => item && typeof item.id === 'string') : [];
    const hasRichMetadata = saved.schemaVersion === SCHEMA_VERSION && savedModels.every(model => Boolean(model.supports));
    // A timestamp in the future (clock skew, or a file copied between machines)
    // or a pre-v2 cache lacking supports/cost/go metadata must trigger a fresh
    // fetch instead of staying stale for up to 6h.
    updatedAt = hasRichMetadata && Number.isFinite(saved.updatedAt) && saved.updatedAt > 0 && saved.updatedAt <= Date.now() + 60000
      ? saved.updatedAt
      : 0;
  } catch { /* No saved Go catalog yet. */ }
}

function configureOpenCodeGoCatalog(userData, options = {}) {
  if (typeof userData !== 'string' || !userData) throw new Error('A user data directory is required.');
  directory = userData;
  notify = typeof options.notify === 'function' ? options.notify : null;
  keyFor = typeof options.getKey === 'function' ? options.getKey : null;
  load();
  // Converge to the vendor list without waiting for a renderer request, so a
  // saved Go model resolves and the picker counts real models from the start.
  void refreshOpenCodeGoCatalog();
}

function getOpenCodeGoCatalog() {
  return snapshot();
}

function resolveGoModelId(id) {
  if (id === 'opencode-go/deepseek-v4-flash') return 'opencode-go/deepseek-v4.1-flash';
  return id;
}

function openCodeGoModel(modelId) {
  const targetId = resolveGoModelId(modelId);
  const dynamicModel = models.find(model => model.id === targetId);
  if (dynamicModel) {
    const staticModel = known.get(targetId);
    return { ...staticModel, ...dynamicModel, variants: dynamicModel.variants?.length ? dynamicModel.variants : (staticModel?.variants ?? []) };
  }
  return known.get(targetId) ?? null;
}

async function refreshOpenCodeGoCatalog(force = false) {
  if (!force && updatedAt && Date.now() - updatedAt <= MAX_AGE_MS) return snapshot();
  if (inFlight) return inFlight;
  inFlight = (async () => {
    try {
      const next = normalizeGoCatalog(await requestModels());
      // An empty list must never erase a working dropdown.
      if (!next.models.length) throw new Error('The OpenCode Go model list returned no usable models.');
      models = next.models;
      excluded = next.excluded;
      updatedAt = Date.now();
      error = '';
      save();
      if (typeof notify === 'function') notify(snapshot());
    } catch (failure) {
      error = failure instanceof Error ? failure.message : 'Could not refresh the OpenCode Go models.';
    } finally {
      inFlight = null;
    }
    return snapshot();
  })();
  return inFlight;
}

module.exports = {
  configureOpenCodeGoCatalog, getOpenCodeGoCatalog, refreshOpenCodeGoCatalog,
  openCodeGoModel, normalizeGoCatalog, goCatalogFields, GO_CATALOG_ENDPOINT: ENDPOINT,
};
