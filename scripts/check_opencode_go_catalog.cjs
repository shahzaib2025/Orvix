const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const modulePath = path.join(__dirname, '..', 'electron', 'agent', 'opencode-go-catalog.cjs');
const { configureOpenCodeGoCatalog, getOpenCodeGoCatalog, normalizeGoCatalog, openCodeGoModel, refreshOpenCodeGoCatalog } = require(modulePath);

function model(id, api, options = {}) {
  return {
    id,
    name: options.name ?? id,
    api,
    capabilities: { tools: { supported: options.tools !== false } },
    modalities: { input: options.images ? ['text', 'image/*'] : ['text'] },
    limit: { context: options.context ?? 131072, output: 16384 },
  };
}

function respond(payload, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => payload };
}

function temporaryDirectory() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-go-catalog-'));
}

test('the shipped Go list is available before any network call', () => {
  const catalog = getOpenCodeGoCatalog();
  assert.ok(catalog.models.length >= 1);
  assert.ok(catalog.models.every(item => item.id.startsWith('opencode-go/')));
});

test('the catalog loads without a CLI, SDK or child process', () => {
  const source = fs.readFileSync(modulePath, 'utf8');
  assert.match(source, /https:\/\/opencode\.ai\/zen\/go\/v1\/models/);
  assert.doesNotMatch(source, /require\('(?:node:)?child_process'\)/);
  assert.doesNotMatch(source, /@opencode-ai\/sdk/);
});

test('routes follow the advertised endpoints and unusable models are reported', () => {
  const result = normalizeGoCatalog({ object: 'list', data: [
    model('grok-4.7', { responses: {}, 'chat-completions': {} }, { images: true }),
    model('kimi-k3.1-pro', { 'chat-completions': {} }, { images: true }),
    model('gemini-4-argon', { 'generate-content': {} }, { images: true }),
    model('no-route', {}),
    model('no-tools', { 'chat-completions': {} }, { tools: false }),
  ] });
  const byId = new Map(result.models.map(item => [item.id, item]));
  assert.equal(byId.get('opencode-go/grok-4.7').route, 'responses', 'a known model keeps its working route');
  assert.deepEqual(byId.get('opencode-go/kimi-k3.1-pro').input, ['text', 'image']);
  assert.equal(byId.get('opencode-go/kimi-k3.1-pro').contextLength, 131072);
  assert.ok(!byId.has('opencode-go/gemini-4-argon'));
  assert.ok(result.excluded.some(item => item.id === 'opencode-go/gemini-4-argon'));
  assert.ok(result.excluded.some(item => item.id === 'opencode-go/no-tools'));
  assert.ok(result.excluded.some(item => item.id === 'opencode-go/no-route'));
});

test('a refresh loads, filters and saves the live list', async () => {
  const directory = temporaryDirectory();
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return respond({ object: 'list', data: [
      model('kimi-k3.1-pro', { 'chat-completions': {} }, { images: true }),
      model('gemini-4-argon', { 'generate-content': {} }),
    ] });
  };
  configureOpenCodeGoCatalog(directory, { getKey: () => '' });
  const catalog = await refreshOpenCodeGoCatalog(true);
  assert.equal(calls, 1);
  assert.deepEqual(catalog.models.map(item => item.id), ['opencode-go/kimi-k3.1-pro']);
  assert.equal(catalog.error, '');
  assert.ok(catalog.updatedAt > 0);
  assert.ok(fs.existsSync(path.join(directory, 'opencode-go-catalog.json')));
  assert.equal(openCodeGoModel('opencode-go/kimi-k3.1-pro')?.id, 'opencode-go/kimi-k3.1-pro');
  assert.equal(openCodeGoModel('opencode-go/not-a-model'), null);
  assert.ok(openCodeGoModel('opencode-go/grok-4.7'), 'a shipped model stays resolvable for a saved task');
});

test('an empty response keeps the working list and reports the failure', async () => {
  globalThis.fetch = async () => respond({ object: 'list', data: [] });
  const catalog = await refreshOpenCodeGoCatalog(true);
  assert.deepEqual(catalog.models.map(item => item.id), ['opencode-go/kimi-k3.1-pro']);
  assert.match(catalog.error, /no usable models/i);
});

test('a rejected key falls back to the public list', async () => {
  const seen = [];
  globalThis.fetch = async (url, options) => {
    seen.push(options?.headers?.authorization ?? '');
    if (seen.length === 1) return respond({}, 401);
    return respond({ object: 'list', data: [model('glm-5.3', { 'chat-completions': {} })] });
  };
  configureOpenCodeGoCatalog(temporaryDirectory(), { getKey: () => 'test-key' });
  const catalog = await refreshOpenCodeGoCatalog(true);
  assert.deepEqual(seen, ['Bearer test-key', '']);
  assert.deepEqual(catalog.models.map(item => item.id), ['opencode-go/glm-5.3']);
});

test('priceInfo parses array multipliers and pre-v2 cached files trigger refresh', async () => {
  const item = {
    ...model('deepseek-v4.1-flash', { 'chat-completions': {} }),
    cost: { text: { input: { price: 0.15, cache: { read: 0.003 } }, output: { price: 0.6 } }, multipliers: [{ factor: 2 }] },
  };
  const { models } = normalizeGoCatalog({ object: 'list', data: [item] });
  assert.equal(models[0].cost?.multiplier, 2);

  const directory = temporaryDirectory();
  fs.writeFileSync(path.join(directory, 'opencode-go-catalog.json'), JSON.stringify({
    updatedAt: Date.now(),
    models: [{ id: 'opencode-go/deepseek-v4.1-flash', name: 'DeepSeek', route: 'chat', input: ['text'] }],
  }));
  configureOpenCodeGoCatalog(directory, { getKey: () => '' });
  assert.equal(getOpenCodeGoCatalog().stale, true, 'pre-v2 cache without supports metadata must refresh');
});
