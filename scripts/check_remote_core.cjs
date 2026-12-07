const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const { createRemoteAuth, SESSION_TTL_MS, PAIRING_TTL_MS } = require('../electron/remote/remote-auth.cjs');
const { createFileSecretStore } = require('../electron/remote/secret-store.cjs');
const { createRemoteAgentBridge } = require('../electron/remote/agent-bridge.cjs');
const { createRemoteServer, COOKIE_NAME } = require('../electron/remote/remote-server.cjs');

const STATIC_DIR = path.join(__dirname, '..', 'electron', 'remote', 'mobile');
const SILENT_LOGGER = { info() {}, warn() {}, error() {}, log() {} };

function memorySecretStore() {
  let secret = crypto.randomBytes(32);
  return {
    loadOrCreate: () => Buffer.from(secret),
    rotate: () => {
      secret = crypto.randomBytes(32);
      return Buffer.from(secret);
    },
    exists: () => true,
  };
}

function request(baseUrl, route, { method = 'GET', headers = {}, body = undefined } = {}) {
  const url = new URL(route, baseUrl);
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method, headers }, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => resolve({
        status: res.statusCode,
        headers: res.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      }));
    });
    req.on('error', reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

function firstSetCookie(response) {
  const header = response.headers['set-cookie'];
  return Array.isArray(header) ? header[0] : header;
}

function cookieValue(response) {
  const header = firstSetCookie(response);
  assert.ok(header, 'expected a Set-Cookie header');
  return header.split(';')[0];
}

async function waitFor(predicate, timeoutMs = 1200) {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error('Timed out waiting for the expected state.');
    await new Promise(resolve => setTimeout(resolve, 10));
  }
}

async function pairBrowser(server) {
  const state = server.snapshot();
  const pairing = server.createPairing();
  const response = await request(state.url, `/connect/${encodeURIComponent(pairing.code)}`, {
    method: 'POST',
    headers: { Origin: state.url },
  });
  assert.equal(response.status, 303);
  return { state, pairing, cookie: cookieValue(response) };
}

async function startServer(options = {}) {
  const server = createRemoteServer({
    secretStore: memorySecretStore(),
    staticDir: STATIC_DIR,
    port: 0,
    logger: SILENT_LOGGER,
    ...options,
  });
  await server.start();
  return server;
}

function createFakeTaskStore(initialTasks = []) {
  let tasks = initialTasks.map(task => ({ ...task, turns: (task.turns ?? []).map(turn => ({ ...turn })) }));
  return {
    getTaskHeaders: () => tasks.map(task => ({
      ...task,
      totalTurns: task.turns?.length ?? 0,
      turns: task.turns?.slice(-1) ?? [],
    })),
    getTask: taskId => tasks.find(task => task.id === taskId),
    read: () => tasks,
    updateTask: (taskId, updater) => {
      const index = tasks.findIndex(task => task.id === taskId);
      const next = typeof updater === 'function' ? updater(index >= 0 ? tasks[index] : undefined) : updater;
      if (!next) return false;
      if (index >= 0) tasks[index] = next;
      else tasks.push(next);
      return next;
    },
  };
}

function createFakeEngine() {
  const state = { runs: [], approvals: [], questions: [], steers: [], cancels: [] };
  return {
    state,
    runState: { list: () => state.runs },
    hasRunningTasks: () => state.runs.some(run => run.status === 'running'),
    pendingApproval: taskId => state.approvals.find(item => item.taskId === taskId) || null,
    pendingQuestion: (taskId, requestId) => state.questions.find(item => item.taskId === taskId && item.requestId === requestId) || null,
    steer: async (taskId, message) => {
      state.steers.push({ taskId, message });
      return { ok: true, steerId: 'private-steer-id' };
    },
    cancel: taskId => { state.cancels.push(taskId); },
  };
}

function sampleTask(overrides = {}) {
  const now = Date.now();
  return {
    id: 'task-1',
    title: 'Existing controlled task',
    accessMode: 'Controlled',
    accessModeVersion: 2,
    modelId: 'opencode-go/deepseek-v4.1-flash',
    thinkingVariant: null,
    updatedAt: now,
    turns: [{
      id: 'turn-1',
      prompt: 'Earlier question',
      reply: 'Earlier answer',
      status: 'done',
      createdAt: now - 1000,
      completedAt: now - 900,
    }],
    ...overrides,
  };
}

test('remote auth issues and verifies a 30-day HMAC session', () => {
  let clock = 1_800_000_000_000;
  const auth = createRemoteAuth({ secret: crypto.randomBytes(32), now: () => clock });
  const session = auth.issueSession();
  assert.equal(session.expiresAt, clock + SESSION_TTL_MS);
  assert.match(session.token, /^[1-9]\d{10,15}\.[A-Za-z0-9_-]{43}$/);
  assert.deepEqual(auth.verifySession(session.token), { expiresAt: session.expiresAt });

  clock += SESSION_TTL_MS + 1;
  assert.equal(auth.verifySession(session.token), null);
});

test('remote auth rejects tampered sessions and consumes pairing codes once', () => {
  let clock = 1_800_000_000_000;
  const auth = createRemoteAuth({ secret: crypto.randomBytes(32), now: () => clock });
  const session = auth.issueSession();
  const signature = session.token.slice(session.token.indexOf('.') + 1);
  const tampered = `${session.token.slice(0, session.token.indexOf('.'))}.${signature.slice(0, -1)}${signature.endsWith('A') ? 'B' : 'A'}`;
  assert.equal(auth.verifySession(tampered), null);

  const pairing = auth.createPairingCode();
  assert.equal(auth.pairingCodeStatus(pairing.code), 'valid');
  const redeemed = auth.redeemPairingCode(pairing.code);
  assert.ok(redeemed);
  assert.equal(auth.redeemPairingCode(pairing.code), null);
  assert.equal(auth.pairingCodeStatus(pairing.code), 'invalid');

  const expiring = auth.createPairingCode();
  clock += PAIRING_TTL_MS + 1;
  assert.equal(auth.pairingCodeStatus(expiring.code), 'expired');
});

test('secret store encrypts, reuses, and rotates a 32-byte desktop secret', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-remote-'));
  const file = path.join(directory, 'secret.bin');
  const fakeSafeStorage = {
    isEncryptionAvailable: () => true,
    encryptString: value => Buffer.from(value.split('').reverse().join(''), 'utf8'),
    decryptString: value => Buffer.from(value).toString('utf8').split('').reverse().join(''),
  };
  try {
    const store = createFileSecretStore({ file, safeStorage: fakeSafeStorage });
    const first = store.loadOrCreate();
    assert.equal(first.length, 32);
    assert.ok(fs.existsSync(file));
    const stored = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(stored.version, 1);
    assert.notEqual(Buffer.from(stored.secret, 'base64').toString('utf8'), first.toString('base64'));

    const reloaded = createFileSecretStore({ file, safeStorage: fakeSafeStorage }).loadOrCreate();
    assert.deepEqual(reloaded, first);

    const rotated = store.rotate();
    assert.notDeepEqual(rotated, first);
    const afterRotate = createFileSecretStore({ file, safeStorage: fakeSafeStorage }).loadOrCreate();
    assert.deepEqual(afterRotate, rotated);

    const unavailable = createFileSecretStore({
      file: path.join(directory, 'unavailable.bin'),
      safeStorage: { isEncryptionAvailable: () => false },
    });
    assert.throws(() => unavailable.loadOrCreate(), /secure storage/i);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('remote Agent bridge exposes a safe idle conversation and redacts credentials', () => {
  const task = sampleTask({
    turns: [{
      id: 'turn-1',
      prompt: 'Earlier question with rqsty-sk-ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789',
      reply: 'Earlier answer',
      status: 'done',
      createdAt: Date.now() - 1000,
      completedAt: Date.now() - 900,
    }],
  });
  const store = createFakeTaskStore([task]);
  const engine = createFakeEngine();
  const bridge = createRemoteAgentBridge({
    getEngine: () => engine,
    getTaskStore: () => store,
    runAgent: async () => ({ ok: true, result: { text: 'unused' } }),
  });
  const state = bridge.status();
  assert.equal(state.bridge, true);
  assert.equal(state.control, true);
  assert.equal(state.phase, 'idle');
  assert.equal(state.mode, 'Controlled');
  assert.equal(state.canChat, true);
  assert.equal(state.canSteer, false);
  assert.equal(state.messages.length, 2);
  assert.equal(state.messages[0].text.includes('rqsty-sk-'), false);
  assert.equal(state.messages[1].text, 'Earlier answer');
  const serialized = JSON.stringify(state);
  assert.equal(serialized.includes('requestId'), false);
  assert.equal(serialized.includes('approvalId'), false);
  assert.equal(serialized.includes('rqsty-sk-'), false);
  assert.equal(serialized.includes('C:\\'), false);
});

test('remote Agent chat reuses a safe task, runs Controlled, and persists the reply', async () => {
  const store = createFakeTaskStore([sampleTask()]);
  const engine = createFakeEngine();
  const calls = [];
  const runAgent = async input => {
    calls.push(input);
    store.updateTask(input.taskId, task => ({
      ...task,
      updatedAt: Date.now(),
      turns: [
        ...task.turns,
        {
          id: input.requestId,
          prompt: 'New remote question',
          status: 'pending',
          createdAt: Date.now(),
          accessMode: input.accessMode,
        },
      ],
    }));
    return { ok: true, result: { text: 'Remote answer', modelId: input.modelId, changes: [] } };
  };
  const bridge = createRemoteAgentBridge({
    getEngine: () => engine,
    getTaskStore: () => store,
    runAgent,
  });
  const accepted = bridge.chat('New remote question');
  assert.equal(accepted.ok, true);
  assert.equal(accepted.status, 202);
  await waitFor(() => store.getTask('task-1')?.turns?.some(turn => turn.reply === 'Remote answer'));

  assert.equal(calls.length, 1);
  assert.equal(calls[0].taskId, 'task-1');
  assert.equal(calls[0].accessMode, 'Controlled');
  assert.equal(calls[0].accessModeVersion, 2);
  assert.equal(calls[0].messages.at(-1).content, 'New remote question');
  assert.equal(calls[0].messages.some(message => message.content === 'Earlier answer'), true);

  const state = bridge.status();
  assert.equal(state.phase, 'idle');
  assert.equal(state.canChat, true);
  assert.equal(state.messages.some(message => message.text === 'Remote answer'), true);
});

test('remote Agent never reuses a Full access task and respects desktop approvals', async () => {
  const fullAccess = sampleTask({
    id: 'full-task',
    title: 'Full access task',
    accessMode: 'Full access',
    turns: [{ id: 'full-turn', prompt: 'Earlier full access prompt', reply: 'Full access answer', status: 'done', createdAt: Date.now() }],
  });
  const store = createFakeTaskStore([fullAccess]);
  const engine = createFakeEngine();
  const calls = [];
  const bridge = createRemoteAgentBridge({
    getEngine: () => engine,
    getTaskStore: () => store,
    runAgent: async input => {
      calls.push(input);
      return { ok: true, result: { text: 'new answer', modelId: input.modelId } };
    },
  });
  const idle = bridge.status();
  assert.equal(idle.canChat, true);
  assert.equal(idle.mode, 'Controlled');
  assert.deepEqual(idle.messages, []);
  assert.equal(idle.lastTask, null);

  bridge.chat('Start a safe remote task');
  await waitFor(() => calls.length === 1);
  assert.notEqual(calls[0].taskId, 'full-task');
  assert.equal(calls[0].accessMode, 'Controlled');

  const runningTask = sampleTask({
    id: 'running-task',
    accessMode: 'Controlled',
    turns: [{ id: 'running-turn', prompt: 'Running prompt', reply: '', status: 'pending', createdAt: Date.now() }],
  });
  store.updateTask('running-task', () => runningTask);
  engine.state.runs = [{ taskId: 'running-task', requestId: 'running-turn', accessMode: 'Controlled', status: 'running', startedAt: Date.now() }];
  engine.state.approvals = [{ taskId: 'running-task' }];
  const waiting = bridge.status();
  assert.equal(waiting.phase, 'waiting_approval');
  assert.equal(waiting.canSteer, false);
  assert.equal(waiting.canCancel, true);
  const steerRejected = await bridge.steer('Change direction');
  assert.equal(steerRejected.status, 409);
  assert.equal(steerRejected.code, 'waiting_desktop');

  engine.state.approvals = [];
  engine.state.runs[0].accessMode = 'Full access';
  const blocked = bridge.status();
  assert.equal(blocked.fullAccess, true);
  assert.equal(blocked.canSteer, false);
  assert.equal(blocked.canCancel, false);
  assert.deepEqual(blocked.messages, []);
  const blockedSteer = await bridge.steer('Change direction');
  assert.equal(blockedSteer.status, 403);
  const blockedCancel = bridge.cancel();
  assert.equal(blockedCancel.status, 403);
});

test('remote Agent steer and cancel act on exactly one safe running task', async () => {
  const store = createFakeTaskStore([sampleTask()]);
  const engine = createFakeEngine();
  const bridge = createRemoteAgentBridge({
    getEngine: () => engine,
    getTaskStore: () => store,
    runAgent: async () => ({ ok: true, result: { text: 'unused' } }),
  });
  engine.state.runs = [{ taskId: 'task-1', requestId: 'turn-1', accessMode: 'Controlled', status: 'running', startedAt: Date.now() }];
  const working = bridge.status();
  assert.equal(working.phase, 'working');
  assert.equal(working.canChat, false);
  assert.equal(working.canSteer, true);
  assert.equal(working.canCancel, true);

  const steer = await bridge.steer('Focus on the header');
  assert.equal(steer.status, 202);
  assert.deepEqual(engine.state.steers, [{ taskId: 'task-1', message: 'Focus on the header' }]);
  const cancel = bridge.cancel();
  assert.equal(cancel.status, 202);
  assert.deepEqual(engine.state.cancels, ['task-1']);

  engine.state.runs.push({ taskId: 'task-2', requestId: 'turn-2', accessMode: 'Controlled', status: 'running', startedAt: Date.now() + 1 });
  const multiple = bridge.status();
  assert.equal(multiple.multiple, true);
  assert.equal(multiple.canSteer, false);
  assert.equal(multiple.canCancel, false);
  assert.equal((await bridge.steer('No target')).status, 409);
  assert.equal(bridge.cancel().status, 409);
});

test('local remote server starts on loopback and exposes a Phase 2 shell', async t => {
  const server = await startServer();
  t.after(() => server.shutdownSync());
  const state = server.snapshot();
  assert.equal(state.enabled, true);
  assert.equal(state.localOnly, true);
  assert.equal(state.tunnel, false);
  assert.equal(state.host, '127.0.0.1');
  assert.match(state.url, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.equal(server.address().address, '127.0.0.1');

  const shell = await request(state.url, '/m');
  assert.equal(shell.status, 200);
  assert.match(shell.headers['content-type'], /text\/html/);
  assert.match(shell.body, /Phase 2/);
  assert.equal(shell.body.includes('localStorage'), false);
  assert.match(shell.headers['content-security-policy'], /default-src 'none'/);
  assert.equal(shell.headers['x-frame-options'], 'DENY');
  assert.equal(shell.headers['referrer-policy'], 'no-referrer');
  assert.equal(shell.headers['x-content-type-options'], 'nosniff');
  assert.equal(shell.headers['access-control-allow-origin'], undefined);
  assert.equal((await request(state.url, '/api/remote/agent')).status, 404);
  assert.equal((await request(state.url, '/api/remote/pair')).status, 404);
});

test('remote Agent endpoints are authenticated, same-origin, and limited to chat/steer/cancel', async t => {
  const agentStatus = {
    bridge: true,
    control: true,
    phase: 'idle',
    busy: false,
    multiple: false,
    fullAccess: false,
    mode: 'Controlled',
    waitingForApproval: false,
    waitingForDesktop: false,
    canChat: true,
    canSteer: false,
    canCancel: false,
    active: { title: 'Safe title', mode: 'Controlled', phase: 'idle', startedAt: 1, requestId: 'private-request', command: 'private-command' },
    lastTask: { title: 'Safe task', status: 'completed', mode: 'Controlled', updatedAt: 1, directory: 'C:\\private' },
    messages: [{ role: 'assistant', text: 'Safe reply', at: 1, approvalId: 'private-approval' }],
    notice: 'Ready.',
    messageLimit: 8000,
    updatedAt: Date.now(),
    secret: 'private-secret',
  };
  const calls = [];
  const agentBridge = {
    status: () => agentStatus,
    chat: message => { calls.push(['chat', message]); return { ok: true, status: 202, accepted: true, message: 'accepted', agent: agentStatus }; },
    steer: async message => { calls.push(['steer', message]); return { ok: true, status: 202, accepted: true, message: 'steered', agent: agentStatus }; },
    cancel: () => { calls.push(['cancel']); return { ok: true, status: 202, accepted: true, message: 'cancelled', agent: agentStatus }; },
  };
  const server = await startServer({ agentBridge });
  t.after(() => server.shutdownSync());
  const { state, cookie } = await pairBrowser(server);

  const unauthenticated = await request(state.url, '/api/remote/agent/chat', {
    method: 'POST',
    headers: { Origin: state.url, 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: 'hello' }),
  });
  assert.equal(unauthenticated.status, 401);

  const noOrigin = await request(state.url, '/api/remote/agent/chat', {
    method: 'POST',
    headers: { Cookie: cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: 'hello' }),
  });
  assert.equal(noOrigin.status, 403);

  const wrongOrigin = await request(state.url, '/api/remote/agent/chat', {
    method: 'POST',
    headers: { Cookie: cookie, Origin: 'https://evil.example', 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: 'hello' }),
  });
  assert.equal(wrongOrigin.status, 403);

  const chat = await request(state.url, '/api/remote/agent/chat', {
    method: 'POST',
    headers: { Cookie: cookie, Origin: state.url, 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: 'hello Agent' }),
  });
  assert.equal(chat.status, 202);
  assert.equal(JSON.parse(chat.body).ok, true);
  assert.deepEqual(calls[0], ['chat', 'hello Agent']);

  const steer = await request(state.url, '/api/remote/agent/steer', {
    method: 'POST',
    headers: { Cookie: cookie, Origin: state.url, 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: 'focus' }),
  });
  assert.equal(steer.status, 202);
  assert.deepEqual(calls[1], ['steer', 'focus']);

  const cancel = await request(state.url, '/api/remote/agent/cancel', {
    method: 'POST',
    headers: { Cookie: cookie, Origin: state.url },
  });
  assert.equal(cancel.status, 202);
  assert.deepEqual(calls[2], ['cancel']);

  const wrongMethod = await request(state.url, '/api/remote/agent/chat', {
    headers: { Cookie: cookie },
  });
  assert.equal(wrongMethod.status, 405);

  const badJson = await request(state.url, '/api/remote/agent/chat', {
    method: 'POST',
    headers: { Cookie: cookie, Origin: state.url, 'Content-Type': 'application/json' },
    body: '{',
  });
  assert.equal(badJson.status, 400);

  const noJsonType = await request(state.url, '/api/remote/agent/chat', {
    method: 'POST',
    headers: { Cookie: cookie, Origin: state.url, 'Content-Type': 'text/plain' },
    body: 'hello',
  });
  assert.equal(noJsonType.status, 415);

  assert.equal((await request(state.url, '/api/remote/agent/approve', {
    method: 'POST',
    headers: { Cookie: cookie, Origin: state.url, 'Content-Type': 'application/json' },
    body: '{}',
  })).status, 404);
  assert.equal((await request(state.url, '/api/remote/agent/mode', {
    method: 'POST',
    headers: { Cookie: cookie, Origin: state.url, 'Content-Type': 'application/json' },
    body: '{}',
  })).status, 404);
  assert.equal((await request(state.url, '/api/remote/files', { headers: { Cookie: cookie } })).status, 404);
  assert.equal((await request(state.url, '/api/remote/shell', { headers: { Cookie: cookie } })).status, 404);

  const status = await request(state.url, '/api/remote/status', { headers: { Cookie: cookie } });
  assert.equal(status.status, 200);
  const statusPayload = JSON.parse(status.body);
  assert.equal(statusPayload.agent.phase, 'idle');
  assert.equal(statusPayload.agent.messages[0].text, 'Safe reply');
  assert.equal(status.body.includes('private-secret'), false);
  assert.equal(status.body.includes('private-request'), false);
  assert.equal(status.body.includes('private-command'), false);
  assert.equal(status.body.includes('private-approval'), false);
  assert.equal(status.body.includes('C:\\\\private'), false);
});

test('pairing code is not consumed by GET, POST redeems once, and status requires the cookie', async t => {
  const server = await startServer();
  t.after(() => server.shutdownSync());
  const state = server.snapshot();
  const pairing = server.createPairing();

  assert.match(pairing.url, /\/connect\/[A-Za-z0-9_-]+$/);
  assert.equal(pairing.code.length, 22);
  assert.equal(server.snapshot().pairing.active, true);

  const page = await request(state.url, `/connect/${encodeURIComponent(pairing.code)}`);
  assert.equal(page.status, 200);
  assert.match(page.body, /method="post"/i);
  assert.match(page.body, /Pair this browser/i);
  assert.equal(firstSetCookie(page), undefined);
  assert.equal(server.snapshot().pairing.active, true);

  const redeemed = await request(state.url, `/connect/${encodeURIComponent(pairing.code)}`, {
    method: 'POST',
    headers: { Origin: state.url },
  });
  assert.equal(redeemed.status, 303);
  assert.equal(redeemed.headers.location, '/m');
  const setCookie = firstSetCookie(redeemed);
  assert.ok(setCookie);
  assert.match(setCookie, new RegExp(`^${COOKIE_NAME}=`));
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /Secure/);
  assert.match(setCookie, /SameSite=Strict/);
  assert.match(setCookie, /Max-Age=2592000/);
  assert.match(setCookie, /Path=\//);
  assert.doesNotMatch(setCookie, /Domain=/);
  assert.equal(server.snapshot().pairing.active, false);
  assert.ok(server.snapshot().lastPairingAt);

  const cookie = cookieValue(redeemed);
  const rejectedWithoutCookie = await request(state.url, '/api/remote/status');
  assert.equal(rejectedWithoutCookie.status, 401);
  assert.equal(firstSetCookie(rejectedWithoutCookie).includes('Max-Age=0'), true);

  const status = await request(state.url, '/api/remote/status', { headers: { Cookie: cookie } });
  assert.equal(status.status, 200);
  const payload = JSON.parse(status.body);
  assert.equal(payload.ok, true);
  assert.equal(payload.phase, 2);
  assert.equal(payload.remote.localOnly, true);
  assert.equal(payload.remote.tunnel, false);
  assert.equal(payload.agent.bridge, false);
  assert.equal(status.body.includes(pairing.code), false);
  assert.equal(status.body.includes(cookie), false);
  assert.equal(status.headers['access-control-allow-origin'], undefined);

  const reused = await request(state.url, `/connect/${encodeURIComponent(pairing.code)}`, {
    method: 'POST',
    headers: { Origin: state.url },
  });
  assert.equal(reused.status, 410);
  assert.equal(firstSetCookie(reused), undefined);

  const tamperedCookie = `${cookie.slice(0, -1)}${cookie.endsWith('A') ? 'B' : 'A'}`;
  const tampered = await request(state.url, '/api/remote/status', { headers: { Cookie: tamperedCookie } });
  assert.equal(tampered.status, 401);
});

test('pairing links expire, refresh invalidates the old code, and remote code minting is absent', async t => {
  let clock = 1_800_000_000_000;
  const server = await startServer({ now: () => clock });
  t.after(() => server.shutdownSync());
  const state = server.snapshot();

  const first = server.createPairing();
  const second = server.createPairing();
  assert.notEqual(first.code, second.code);
  assert.equal((await request(state.url, `/connect/${encodeURIComponent(first.code)}`)).status, 410);
  assert.equal((await request(state.url, `/connect/${encodeURIComponent(second.code)}`)).status, 200);

  clock += PAIRING_TTL_MS + 1;
  assert.equal((await request(state.url, `/connect/${encodeURIComponent(second.code)}`)).status, 410);

  assert.equal((await request(state.url, '/api/remote/pair', { method: 'POST' })).status, 404);
  assert.equal((await request(state.url, '/api/remote/status', { method: 'POST' })).status, 405);
  assert.equal((await request(state.url, '/api/remote/status', { method: 'OPTIONS' })).status, 405);
  assert.equal((await request(state.url, '/connect/not-a-real-code')).status, 410);
});

test('host validation rejects DNS rebinding and revoke-all invalidates every cookie', async t => {
  const server = await startServer();
  t.after(() => server.shutdownSync());
  const state = server.snapshot();

  const evilHost = await request(state.url, '/m', { headers: { Host: 'evil.example' } });
  assert.equal(evilHost.status, 421);

  const pairing = server.createPairing();
  const redeemed = await request(state.url, `/connect/${encodeURIComponent(pairing.code)}`, {
    method: 'POST',
    headers: { Origin: state.url },
  });
  const cookie = cookieValue(redeemed);
  assert.equal((await request(state.url, '/api/remote/status', { headers: { Cookie: cookie } })).status, 200);

  server.revokeAll();
  const revoked = await request(state.url, '/api/remote/status', { headers: { Cookie: cookie } });
  assert.equal(revoked.status, 401);
  assert.equal(firstSetCookie(revoked).includes('Max-Age=0'), true);
});

test('session expiry is enforced by the server', async t => {
  let clock = 1_800_000_000_000;
  const server = await startServer({ now: () => clock });
  t.after(() => server.shutdownSync());
  const state = server.snapshot();
  const pairing = server.createPairing();
  const redeemed = await request(state.url, `/connect/${encodeURIComponent(pairing.code)}`, {
    method: 'POST',
    headers: { Origin: state.url },
  });
  const cookie = cookieValue(redeemed);
  assert.equal((await request(state.url, '/api/remote/status', { headers: { Cookie: cookie } })).status, 200);

  clock += SESSION_TTL_MS + 1;
  assert.equal((await request(state.url, '/api/remote/status', { headers: { Cookie: cookie } })).status, 401);
});

test('disabling rotates the secret and leaves only the off snapshot', async t => {
  const server = await startServer();
  t.after(() => server.shutdownSync());
  const state = server.snapshot();
  const pairing = server.createPairing();
  const redeemed = await request(state.url, `/connect/${encodeURIComponent(pairing.code)}`, {
    method: 'POST',
    headers: { Origin: state.url },
  });
  const cookie = cookieValue(redeemed);
  assert.equal((await request(state.url, '/api/remote/status', { headers: { Cookie: cookie } })).status, 200);

  const stopped = await server.stop({ revoke: true });
  assert.equal(stopped.enabled, false);
  assert.equal(stopped.status, 'off');
  assert.equal(stopped.url, null);

  await server.start();
  const afterRestart = await request(server.snapshot().url, '/api/remote/status', { headers: { Cookie: cookie } });
  assert.equal(afterRestart.status, 401);
});
