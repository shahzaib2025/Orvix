const { ipcMain } = require('electron');
const WebSocket = require('ws');

const HOST_HEADER = { 'x-orvix-mobile-preview': 'host' };
const DEFAULT_TIMEOUT_MS = 2 * 60 * 1000;
const LONG_RUNNING_TIMEOUT_MS = 30 * 60 * 1000;
const RESPONSE_CHANNEL = 'orvix:mobile-preview-response';
const READY_CHANNEL = 'orvix:mobile-preview-ready';
const ENABLED_CHANNEL = 'orvix:mobile-preview-enabled';
const REQUEST_CHANNEL = 'orvix:mobile-preview-request';
const EVENT_CHANNEL = 'orvix:mobile-preview-event';

function bridgeUrlFromArgs(argv = process.argv) {
  const raw = Array.isArray(argv)
    ? argv.find(argument => typeof argument === 'string' && argument.startsWith('--mobile-preview-bridge='))
    : null;
  const value = raw ? raw.slice('--mobile-preview-bridge='.length) : process.env.ORVIX_MOBILE_PREVIEW_BRIDGE;
  if (!value) return null;
  try {
    const parsed = new URL(String(value));
    if (parsed.protocol !== 'ws:' && parsed.protocol !== 'wss:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function safeSelection(value) {
  if (!value || typeof value !== 'object') return null;
  const modelId = typeof value.modelId === 'string' ? value.modelId.trim().slice(0, 180) : '';
  if (!modelId) return null;
  return {
    taskId: typeof value.taskId === 'string' ? value.taskId.slice(0, 100) : null,
    modelId,
    thinkingVariant: typeof value.thinkingVariant === 'string' ? value.thinkingVariant.slice(0, 30) : null,
    provider: typeof value.provider === 'string' ? value.provider.slice(0, 60) : '',
    accessMode: ['Plan', 'Controlled', 'Full access'].includes(value.accessMode) ? value.accessMode : undefined,
    designProfile: ['none', 'normal', 'medium', 'max', 'app'].includes(value.designProfile) ? value.designProfile : undefined,
    designReviewMode: ['balanced', 'fast', 'quality', 'off'].includes(value.designReviewMode) ? value.designReviewMode : undefined,
    temperature: Number.isFinite(value.temperature) ? Math.min(1, Math.max(0, Math.round(value.temperature * 100) / 100)) : null,
    at: Number.isFinite(value.at) ? value.at : Date.now(),
  };
}

function redactUrl(value) {
  try {
    const parsed = new URL(value);
    if (parsed.searchParams.has('token')) parsed.searchParams.set('token', '***');
    return parsed.toString();
  } catch {
    return 'invalid URL';
  }
}

function startMobilePreviewBridge({ getWindow, logger = console } = {}) {
  const url = bridgeUrlFromArgs();
  if (!url) return null;

  let socket = null;
  let stopped = false;
  let rendererReady = false;
  let relayEnabled = false;
  let retryTimer = null;
  let retryDelay = 1000;
  let lastError = '';
  const pending = new Map();

  const log = (level, message, details) => {
    const method = logger?.[level] || logger?.log;
    if (typeof method === 'function') {
      if (details === undefined) method.call(logger, `[Mobile preview] ${message}`);
      else method.call(logger, `[Mobile preview] ${message}`, details);
    }
  };

  function activeWindow() {
    const window = typeof getWindow === 'function' ? getWindow() : null;
    return window && !window.isDestroyed() ? window : null;
  }

  function send(message) {
    if (!socket || socket.readyState !== WebSocket.OPEN) return false;
    try {
      socket.send(JSON.stringify(message));
      return true;
    } catch (error) {
      log('warn', 'Could not send a message to the preview server', error.message);
      return false;
    }
  }

  function settlePending(id, outcome) {
    const entry = pending.get(id);
    if (!entry) return false;
    pending.delete(id);
    if (entry.timer) clearTimeout(entry.timer);
    if (outcome.ok) entry.resolve(outcome.value);
    else entry.reject(new Error(outcome.error || 'The desktop bridge request failed.'));
    return true;
  }

  function failAllPending(reason) {
    for (const [id, entry] of pending) {
      pending.delete(id);
      if (entry.timer) clearTimeout(entry.timer);
      send({ type: 'response', id, ok: false, error: reason });
    }
  }

  function connect() {
    if (stopped || socket || !rendererReady) return;
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    let connection;
    try {
      connection = new WebSocket(url, { headers: HOST_HEADER, maxPayload: 64 * 1024 * 1024 });
    } catch (error) {
      lastError = error.message;
      log('warn', `Could not create the host connection: ${error.message}`);
      scheduleReconnect();
      return;
    }
    socket = connection;

    connection.on('open', () => {
      retryDelay = 1000;
      lastError = '';
      log('log', `Host connected to ${redactUrl(url)}`);
      send({ type: 'hello', role: 'host', name: 'Orvix desktop', at: Date.now() });
      const window = activeWindow();
      try { window?.webContents.send('orvix:mobile-preview-selection-request'); } catch {}
    });

    connection.on('message', data => {
      let message;
      try {
        message = JSON.parse(Buffer.isBuffer(data) ? data.toString('utf8') : String(data));
      } catch {
        return;
      }
      if (!message || typeof message !== 'object') return;
      if (message.type === 'ping') {
        send({ type: 'pong', at: Date.now() });
        return;
      }
      if (message.type === 'selection') {
        const selection = safeSelection(message.detail);
        const window = activeWindow();
        if (selection && window && !window.webContents.isDestroyed()) {
          window.webContents.send('orvix:mobile-preview-remote-selection', selection);
        }
        return;
      }
      if (message.type !== 'request' || typeof message.id !== 'string' || typeof message.method !== 'string') return;
      void forwardRequest(message);
    });

    connection.on('close', () => {
      if (socket === connection) socket = null;
      if (!log.__noted) {
        log('log', 'Host connection closed; the preview will reconnect automatically.');
        log.__noted = true;
      }
      failAllPending('The Orvix host disconnected.');
      scheduleReconnect();
    });

    connection.on('error', error => {
      lastError = error?.message || String(error);
      log('warn', `Host connection error: ${lastError}`);
    });
  }

  function scheduleReconnect() {
    if (stopped || retryTimer) return;
    retryTimer = setTimeout(() => {
      retryTimer = null;
      connect();
    }, retryDelay);
    retryTimer.unref?.();
    retryDelay = Math.min(retryDelay * 2, 15000);
  }

  async function forwardRequest(message) {
    const id = message.id;
    const method = message.method;
    const args = Array.isArray(message.args) ? message.args : [];
    const window = activeWindow();
    if (!rendererReady || !window || window.webContents.isDestroyed()) {
      send({ type: 'response', id, ok: false, error: 'The Orvix desktop window is not ready.' });
      return;
    }
    if (!/^[A-Za-z][A-Za-z0-9_]{0,80}$/.test(method)) {
      send({ type: 'response', id, ok: false, error: 'Invalid desktop bridge method.' });
      return;
    }
    if (pending.has(id)) {
      send({ type: 'response', id, ok: false, error: 'Duplicate desktop bridge request.' });
      return;
    }
    const timeoutMs = method === 'runAgent' || method === 'compactAgent' ? LONG_RUNNING_TIMEOUT_MS : DEFAULT_TIMEOUT_MS;
    const timer = setTimeout(() => {
      if (!pending.has(id)) return;
      pending.delete(id);
      send({ type: 'response', id, ok: false, error: `The desktop did not answer ${method} in time.` });
    }, timeoutMs);
    timer.unref?.();
    pending.set(id, {
      resolve(value) {
        send({ type: 'response', id, ok: true, value: value === undefined ? null : value });
      },
      reject(error) {
        send({ type: 'response', id, ok: false, error: error?.message || String(error) });
      },
      timer,
    });
    try {
      window.webContents.send(REQUEST_CHANNEL, { id, method, args });
    } catch (error) {
      pending.delete(id);
      clearTimeout(timer);
      send({ type: 'response', id, ok: false, error: error?.message || 'Could not reach the desktop renderer.' });
    }
  }

  ipcMain.on(RESPONSE_CHANNEL, (_event, message) => {
    if (!message || typeof message.id !== 'string') return;
    settlePending(message.id, {
      ok: message.ok === true,
      value: message.value,
      error: message.error,
    });
  });

  ipcMain.on(EVENT_CHANNEL, (_event, message) => {
    if (!message || typeof message.channel !== 'string') return;
    send({ type: 'event', channel: message.channel, args: Array.isArray(message.args) ? message.args : [] });
  });

  ipcMain.on('orvix:mobile-preview-selection', (_event, detail) => {
    const selection = safeSelection(detail);
    if (selection) send({ type: 'selection', detail: selection });
  });

  ipcMain.on(READY_CHANNEL, event => {
    const window = activeWindow();
    if (!window || event.sender !== window.webContents) return;
    rendererReady = true;
    if (!relayEnabled) {
      relayEnabled = true;
      try {
        window.webContents.send(ENABLED_CHANNEL);
      } catch {}
      // A mobile-preview host is dedicated to the Agent workspace. Open it once
      // so model/thinking selections stay live even while the PC window is hidden.
      const openAgent = `(() => {
        const clickAgent = () => {
          const item = Array.from(document.querySelectorAll('.nav-item'))
            .find(element => element.textContent.trim() === 'Agent');
          if (!item) return false;
          item.click();
          return true;
        };
        if (clickAgent()) return true;
        let attempts = 0;
        const timer = setInterval(() => {
          attempts += 1;
          if (clickAgent() || attempts >= 20) clearInterval(timer);
        }, 250);
        return false;
      })()`;
      try { window.webContents.executeJavaScript(openAgent).catch(() => {}); } catch {}
    }
    if (!socket && !retryTimer) connect();
  });

  connect();

  return {
    stop() {
      stopped = true;
      if (retryTimer) clearTimeout(retryTimer);
      retryTimer = null;
      failAllPending('The preview bridge stopped.');
      try { socket?.close(); } catch {}
      socket = null;
    },
    status() {
      return {
        rendererReady,
        relayEnabled,
        hostConnected: Boolean(socket && socket.readyState === WebSocket.OPEN),
        lastError,
      };
    },
  };
}

module.exports = { startMobilePreviewBridge, bridgeUrlFromArgs };
