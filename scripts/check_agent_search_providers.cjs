const { test } = require('node:test');
const assert = require('node:assert/strict');

const { configureSearchProviders } = require('../electron/search-providers.cjs');
const { searchWeb, configureSearchKeys } = require('../electron/search.cjs');

const keys = {
  tinyfish: 'tinyfish-test-key-00000001',
  exa: 'exa-test-key-000000000001',
  tavily: 'tavily-test-key-00000001',
  firecrawl: 'firecrawl-test-key-0001',
  parallel: 'parallel-test-key-00001',
};
const response = (status, body) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: { get: () => null },
  json: async () => body,
  text: async () => JSON.stringify(body),
});
const ddg = (query) => `<div class="result results_links results_links_deep web-result"><a class="result__a" href="https://example.com/agent-ddg-result">${query}</a><a class="result__snippet">${query} result from DuckDuckGo</a></div>`;

function reset(t) {
  configureSearchProviders({ keys: {}, fetcher: async () => response(500, { error: 'not configured' }) });
  configureSearchKeys(null);
  const original = global.fetch;
  t.after(() => { global.fetch = original; configureSearchProviders({ keys: {} }); configureSearchKeys(null); });
}

test('Agent web_search tries TinyFish then Exa and never uses Serper', async t => {
  reset(t);
  const calls = [];
  configureSearchProviders({
    keys,
    fetcher: async (url) => {
      const target = String(url);
      calls.push(target);
      if (target.includes('api.search.tinyfish.ai')) return response(500, { error: 'temporary' });
      if (target.includes('api.exa.ai')) return response(200, { results: [{ title: 'Orvix agent fixture models', url: 'https://example.com/exa-model', highlights: ['Orvix agent fixture models official documentation'] }] });
      throw new Error(`Unexpected provider request: ${target}`);
    },
  });

  const result = await searchWeb({ query: 'Orvix agent fixture models' }, { mode: 'agent' });
  assert.equal(result.status, 'ok');
  assert.equal(result.provider, 'Exa');
  assert.equal(result.agentProviders[0].provider, 'tinyfish');
  assert.equal(result.agentProviders[0].status, 'failed');
  assert.equal(result.agentProviders[1].provider, 'exa');
  assert.equal(result.agentProviders[1].status, 'ok');
  assert.ok(calls.some(url => url.includes('api.search.tinyfish.ai')));
  assert.ok(calls.some(url => url.includes('api.exa.ai')));
  assert.ok(calls.every(url => !url.includes('google.serper.dev')));
});

test('Agent web_search continues after empty and rate-limited providers', async t => {
  reset(t);
  const calls = [];
  configureSearchProviders({
    keys,
    fetcher: async (url) => {
      const target = String(url);
      calls.push(target);
      if (target.includes('api.search.tinyfish.ai')) return response(200, { results: [] });
      if (target.includes('api.exa.ai')) return response(429, { error: 'rate limit' });
      if (target.includes('api.tavily.com')) return response(200, { results: [{ title: 'Orvix agent fixture providers', url: 'https://example.com/tavily-model', content: 'Orvix agent fixture providers official' }] });
      throw new Error(`Unexpected provider request: ${target}`);
    },
  });

  const result = await searchWeb({ query: 'Orvix agent fixture providers' }, { mode: 'agent' });
  assert.equal(result.status, 'ok');
  assert.equal(result.provider, 'Tavily');
  assert.deepEqual(result.agentProviders.map(item => [item.provider, item.status]), [
    ['tinyfish', 'empty'],
    ['exa', 'failed'],
    ['tavily', 'ok'],
  ]);
  assert.ok(calls.every(url => !url.includes('google.serper.dev')));
});

test('Agent web_search falls back to DuckDuckGo after every provider fails', async t => {
  reset(t);
  const calls = [];
  configureSearchProviders({
    keys,
    fetcher: async (url) => {
      const target = String(url);
      calls.push(target);
      return response(503, { error: 'provider down' });
    },
  });
  const original = global.fetch;
  t.after(() => { global.fetch = original; });
  global.fetch = async (url) => {
    calls.push(String(url));
    return { status: 200, text: async () => ddg('Orvix agent fallback models') };
  };

  const result = await searchWeb({ query: 'Orvix agent fallback models' }, { mode: 'agent' });
  assert.equal(result.status, 'ok');
  assert.equal(result.provider, 'DuckDuckGo');
  assert.equal(result.agentProviders.length, 5);
  assert.ok(calls.some(url => url.includes('duckduckgo.com')));
  assert.ok(calls.every(url => !url.includes('google.serper.dev')));
});

test('Agent adapters normalize TinyFish, Firecrawl, and Parallel responses', async t => {
  reset(t);
  const scenarios = [
    {
      provider: 'tinyfish',
      label: 'TinyFish',
      body: { results: [{ title: 'TinyFish Orvix fixture', url: 'https://example.com/tinyfish', snippet: 'TinyFish Orvix fixture source' }] },
    },
    {
      provider: 'firecrawl',
      label: 'Firecrawl',
      body: { success: true, data: { web: [{ title: 'Firecrawl Orvix fixture', url: 'https://example.com/firecrawl', description: 'Firecrawl Orvix fixture source' }] } },
    },
    {
      provider: 'parallel',
      label: 'Parallel',
      body: { results: [{ title: 'Parallel Orvix fixture', url: 'https://example.com/parallel', excerpts: ['Parallel Orvix fixture source'] }] },
    },
  ];
  for (const scenario of scenarios) {
    configureSearchProviders({
      keys: { [scenario.provider]: keys[scenario.provider] },
      fetcher: async () => response(200, scenario.body),
    });
    const query = `${scenario.label} Orvix fixture provider`;
    const result = await searchWeb({ query }, { mode: 'agent' });
    assert.equal(result.provider, scenario.label);
    assert.equal(result.results[0].url, `https://example.com/${scenario.provider}`);
    assert.match(result.results[0].snippet, /Orvix fixture source/);
  }
});

test('Fast/Voice search keeps Serper first and does not enter the Agent provider chain', async t => {
  reset(t);
  const providerCalls = [];
  configureSearchProviders({
    keys,
    fetcher: async (url) => {
      providerCalls.push(String(url));
      throw new Error(`Agent provider should not run in Fast mode: ${String(url)}`);
    },
  });
  const store = {
    snapshot: () => ({ keys: [{ id: 'serper-fixture', status: 'ready' }] }),
    revision: () => 1,
    reserve: () => ({ id: 'reservation', keyId: 'serper-fixture', key: 'serper-test-key-00000001' }),
    settle: () => {},
    count: () => {},
    recordProvider: () => {},
  };
  configureSearchKeys(store);
  const original = global.fetch;
  t.after(() => { global.fetch = original; });
  global.fetch = async (url) => {
    assert.ok(String(url).includes('google.serper.dev'));
    return response(200, { credits: 1, organic: [{ title: 'Orvix fast fixture', link: 'https://example.com/fast-serper', snippet: 'Orvix fast fixture result' }] });
  };

  const result = await searchWeb({ query: 'Orvix fast fixture' }, { mode: 'fast' });
  assert.equal(result.provider, 'Serper');
  assert.equal(result.agentProviders, undefined);
  assert.equal(providerCalls.length, 0);
});
