const { app, safeStorage } = require('electron');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const { createRemoteAccess } = require('../electron/remote/remote-access.cjs');

const testData = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-remote-electron-'));
app.setPath('userData', testData);

function request(baseUrl, route, { method = 'GET', headers = {}, body = undefined } = {}) {
  const url = new URL(route, baseUrl);
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method, headers }, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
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

app.whenReady().then(async () => {
  let access;
  try {
    if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows secure storage is not available in this Electron session.');
    const tasks = [];
    const taskStore = {
      getTaskHeaders: () => tasks.map(task => ({ ...task, totalTurns: task.turns.length, turns: task.turns.slice(-1) })),
      getTask: taskId => tasks.find(task => task.id === taskId),
      updateTask: (taskId, updater) => {
        const index = tasks.findIndex(task => task.id === taskId);
        const next = updater(index >= 0 ? tasks[index] : undefined);
        if (!next) return false;
        if (index >= 0) tasks[index] = next;
        else tasks.push(next);
        return next;
      },
    };
    const engine = {
      runState: { list: () => [] },
      pendingApproval: () => null,
      pendingQuestion: () => null,
      steer: async () => ({ ok: true }),
      cancel: () => {},
    };
    access = createRemoteAccess({
      app,
      safeStorage,
      port: 0,
      logger: console,
      agent: {
        getEngine: () => engine,
        getTaskStore: () => taskStore,
        runAgent: async input => ({ ok: true, result: { text: 'Native bridge reply', modelId: input.modelId, changes: [] } }),
      },
    });
    const enabled = await access.enable();
    if (!enabled.enabled || !enabled.url) throw new Error('The native remote core did not start.');
    const pairing = access.createPairing();
    const page = await request(enabled.url, `/connect/${encodeURIComponent(pairing.code)}`);
    if (page.status !== 200) throw new Error(`Pairing page returned ${page.status}.`);
    const redeemed = await request(enabled.url, `/connect/${encodeURIComponent(pairing.code)}`, {
      method: 'POST',
      headers: { Origin: enabled.url },
    });
    if (redeemed.status !== 303) throw new Error(`Pairing redemption returned ${redeemed.status}.`);
    const cookie = firstSetCookie(redeemed).split(';')[0];
    const status = await request(enabled.url, '/api/remote/status', { headers: { Cookie: cookie } });
    if (status.status !== 200) throw new Error(`Paired status returned ${status.status}.`);
    const payload = JSON.parse(status.body);
    if (payload.phase !== 2 || payload.remote.localOnly !== true || payload.remote.tunnel !== false) {
      throw new Error('The native status payload did not report the Phase 2 local-only core.');
    }
    if (payload.agent?.bridge !== true || payload.agent?.control !== true) throw new Error('The native core did not expose the Agent bridge.');
    const chat = await request(enabled.url, '/api/remote/agent/chat', {
      method: 'POST',
      headers: { Cookie: cookie, Origin: enabled.url, 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'Hello from the native check' }),
    });
    if (chat.status !== 202) throw new Error(`Native Agent chat returned ${chat.status}.`);
    const chatPayload = JSON.parse(chat.body);
    if (chatPayload.ok !== true || chatPayload.agent?.bridge !== true) throw new Error('Native Agent chat did not return a safe bridge status.');
    const disabled = await access.disable();
    if (disabled.enabled || disabled.status !== 'off') throw new Error('Disable did not stop the native remote core.');
    const restarted = await access.enable();
    if (!restarted.url) throw new Error('The native remote core did not restart.');
    const revoked = await request(restarted.url, '/api/remote/status', { headers: { Cookie: cookie } });
    if (revoked.status !== 401) throw new Error(`Revoked status returned ${revoked.status}.`);
    try { fs.rmSync(testData, { recursive: true, force: true }); } catch { /* Best effort. */ }
    console.log('Native remote core check passed: Windows safeStorage, loopback server, pairing, cookie, revoke.');
    app.exit(0);
  } catch (error) {
    console.error('Native remote core check failed:', error.message);
    try { await access?.disable(); } catch { /* Best effort. */ }
    try { fs.rmSync(testData, { recursive: true, force: true }); } catch { /* Best effort. */ }
    app.exit(1);
  }
});
