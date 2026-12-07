const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const { chromium } = require('playwright-core');
const { createRemoteAgentBridge } = require('../electron/remote/agent-bridge.cjs');
const { createRemoteServer, COOKIE_NAME } = require('../electron/remote/remote-server.cjs');

const CHROME_PATHS = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
];
const executablePath = CHROME_PATHS.find(candidate => fs.existsSync(candidate));
const STATIC_DIR = path.join(__dirname, '..', 'electron', 'remote', 'mobile');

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

function createBrowserAgentBridge() {
  let tasks = [];
  const store = {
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
  const runAgent = async input => {
    store.updateTask(input.taskId, task => {
      if (!task) {
        return {
          id: input.taskId,
          title: 'Remote test task',
          accessMode: 'Controlled',
          accessModeVersion: 2,
          modelId: input.modelId,
          updatedAt: Date.now(),
          turns: [{ id: input.requestId, prompt: 'Hello Agent', status: 'pending', createdAt: Date.now(), accessMode: 'Controlled' }],
        };
      }
      return {
        ...task,
        updatedAt: Date.now(),
        turns: [...task.turns, { id: input.requestId, prompt: 'Hello Agent', status: 'pending', createdAt: Date.now(), accessMode: 'Controlled' }],
      };
    });
    return { ok: true, result: { text: 'Hello from the Agent.', modelId: input.modelId, changes: [] } };
  };
  return createRemoteAgentBridge({
    getEngine: () => engine,
    getTaskStore: () => store,
    runAgent,
  });
}

test('browser can pair, keep the secure session, and chat with the Agent bridge', { skip: !executablePath }, async t => {
  const server = createRemoteServer({
    secretStore: memorySecretStore(),
    staticDir: STATIC_DIR,
    port: 0,
    logger: { info() {}, warn() {}, error() {}, log() {} },
    agentBridge: createBrowserAgentBridge(),
  });
  await server.start();
  t.after(() => server.shutdownSync());
  const state = server.snapshot();
  const browser = await chromium.launch({ executablePath, headless: true });
  t.after(() => browser.close());
  const context = await browser.newContext();
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));

  await page.goto(`${state.url}/m`, { waitUntil: 'domcontentloaded', timeout: 15000 });
  await page.waitForFunction(() => document.getElementById('status-title')?.textContent?.includes('not paired'), null, { timeout: 10000 });
  assert.equal(await page.locator('#status-title').textContent(), 'This browser is not paired.');

  const pairing = server.createPairing();
  await page.goto(pairing.url, { waitUntil: 'domcontentloaded', timeout: 15000 });
  await page.getByRole('button', { name: 'Pair this browser' }).click();
  await page.waitForURL(/\/(?:m\/?)?$/);
  await page.waitForFunction(() => document.getElementById('status-title')?.textContent?.includes('Agent bridge is ready'), null, { timeout: 10000 });
  assert.equal(await page.locator('#status-mode').textContent(), 'Controlled');
  assert.equal(await page.locator('#send-button').isEnabled(), false);

  await page.locator('#message').fill('Hello Agent');
  assert.equal(await page.locator('#send-button').isEnabled(), true);
  await page.getByRole('button', { name: 'Send' }).click();
  await page.waitForFunction(() => [...document.querySelectorAll('.message.is-assistant')].some(node => node.textContent.includes('Hello from the Agent.')), null, { timeout: 10000 });

  const cookies = await context.cookies();
  const session = cookies.find(cookie => cookie.name === COOKIE_NAME);
  assert.ok(session, 'expected the local session cookie');
  assert.equal(session.httpOnly, true);
  assert.equal(session.secure, true);
  assert.equal(session.sameSite, 'Strict');
  assert.equal(session.path, '/');
  assert.ok(session.expires > Date.now() / 1000 + 29 * 24 * 60 * 60);
  assert.deepEqual(pageErrors, []);
});
