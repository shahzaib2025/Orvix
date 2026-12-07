const os = require('node:os');
const path = require('node:path');

const { createFileSecretStore } = require('./secret-store.cjs');
const { createRemoteAgentBridge } = require('./agent-bridge.cjs');
const { createRemoteServer, DEFAULT_PORT } = require('./remote-server.cjs');
const { SESSION_TTL_MS } = require('./remote-auth.cjs');

function lanAddress() {
  const interfaces = os.networkInterfaces();
  const values = [];
  for (const entries of Object.values(interfaces)) {
    for (const entry of entries || []) {
      if (entry.family !== 'IPv4' || entry.internal) continue;
      values.push(entry.address);
    }
  }
  return values.find(value => /^192\.168\./.test(value))
    || values.find(value => /^10\./.test(value))
    || values.find(value => /^172\.(1[6-9]|2\d|3[01])\./.test(value))
    || values[0]
    || null;
}

function offSnapshot({ supported = true, error = '' } = {}) {
  return {
    phase: 2,
    localOnly: true,
    tunnel: false,
    supported,
    enabled: false,
    status: supported ? 'off' : 'error',
    host: '127.0.0.1',
    port: DEFAULT_PORT,
    url: null,
    startedAt: 0,
    lastPairingAt: null,
    pairing: { active: false, expiresAt: null },
    sessionTtlMs: SESSION_TTL_MS,
    error,
  };
}

function createRemoteAccess({
  app,
  safeStorage,
  logger = console,
  port = DEFAULT_PORT,
  agent = null,
  allowLan = false,
} = {}) {
  if (!app || typeof app.getPath !== 'function') throw new Error('The desktop app is required for local remote access.');
  let server = null;
  let agentBridge = null;

  function canUseSecureStorage() {
    try {
      return Boolean(safeStorage && typeof safeStorage.isEncryptionAvailable === 'function'
        && safeStorage.isEncryptionAvailable() === true);
    } catch {
      return false;
    }
  }

  function ensureServer() {
    if (server) return server;
    if (!canUseSecureStorage()) {
      const error = new Error('Windows secure storage is unavailable, so remote access cannot start.');
      error.code = 'secure_storage_unavailable';
      throw error;
    }
    const secretFile = path.join(app.getPath('userData'), 'remote-access', 'secret.bin');
    const secretStore = createFileSecretStore({ file: secretFile, safeStorage });
    agentBridge = createRemoteAgentBridge({
      getEngine: agent?.getEngine,
      getTaskStore: agent?.getTaskStore,
      runAgent: agent?.runAgent,
    });
    const lan = allowLan ? lanAddress() : null;
    const useLan = Boolean(allowLan && lan && port > 0);
    const baseUrl = useLan ? `http://${lan}:${port}` : null;
    server = createRemoteServer({
      secretStore,
      staticDir: path.join(__dirname, 'mobile'),
      port,
      host: useLan ? '0.0.0.0' : '127.0.0.1',
      publicBaseUrl: baseUrl,
      allowedHosts: useLan ? [`${lan}:${port}`] : [],
      logger,
      agentBridge,
      serverName: 'Orvix',
    });
    return server;
  }

  function status() {
    if (!server) {
      const supported = canUseSecureStorage();
      return offSnapshot({
        supported,
        error: supported ? '' : 'Windows secure storage is unavailable, so remote access cannot start.',
      });
    }
    return { ...server.snapshot(), supported: true };
  }

  async function enable() {
    const active = ensureServer();
    await active.start();
    return status();
  }

  async function disable() {
    if (!server) return status();
    await server.stop({ revoke: true });
    return status();
  }

  function createPairing() {
    if (!server) throw new Error('Remote access is not enabled.');
    return server.createPairing();
  }

  function revokeAll() {
    if (!server) return status();
    server.revokeAll();
    return status();
  }

  function publish(event) {
    server?.publish?.(event);
  }

  function shutdown() {
    server?.shutdownSync();
    server = null;
    agentBridge = null;
  }

  return { status, enable, disable, createPairing, revokeAll, publish, shutdown };
}

module.exports = { createRemoteAccess, lanAddress };
