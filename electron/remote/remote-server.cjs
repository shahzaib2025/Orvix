const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { WebSocketServer } = require('ws');

const { createRemoteAuth, SESSION_TTL_MS, PAIRING_TTL_MS } = require('./remote-auth.cjs');

const DEFAULT_HOST = '127.0.0.1';
const DEFAULT_PORT = 47821;
const COOKIE_NAME = 'orvix_remote_session';
const MAX_BODY_BYTES = 8 * 1024;
const MAX_JSON_BODY_BYTES = 16 * 1024;
const MAX_FAILED_REDEMPTIONS = 20;
const FAILED_REDEMPTION_WINDOW_MS = 5 * 60 * 1000;

const STATIC_FILES = new Map([
  ['/mobile.css', { file: 'mobile.css', type: 'text/css; charset=utf-8' }],
  ['/mobile.js', { file: 'mobile.js', type: 'text/javascript; charset=utf-8' }],
]);

function normalizeHost(value) {
  return String(value || '').trim().toLowerCase().replace(/\.$/, '');
}

function normalizeBaseUrl(value) {
  if (!value) return null;
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error('The public remote address is not a valid URL.');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('The public remote address must use HTTP or HTTPS.');
  }
  return parsed.origin;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[character]));
}

function cookieHeader(name, value, { maxAge }) {
  const parts = [
    `${name}=${value}`,
    'Path=/',
    'HttpOnly',
    'Secure',
    'SameSite=Strict',
    `Max-Age=${Math.max(0, Math.floor(maxAge))}`,
  ];
  if (maxAge === 0) parts.push('Expires=Thu, 01 Jan 1970 00:00:00 GMT');
  return parts.join('; ');
}

function readCookie(header, name) {
  if (typeof header !== 'string' || !header) return null;
  for (const part of header.split(';')) {
    const separator = part.indexOf('=');
    if (separator <= 0) continue;
    if (part.slice(0, separator).trim() !== name) continue;
    return part.slice(separator + 1).trim();
  }
  return null;
}

function logWith(logger, level, message, details) {
  const method = logger?.[level] || logger?.log;
  if (typeof method !== 'function') return;
  if (details === undefined) method.call(logger, `[Remote] ${message}`);
  else method.call(logger, `[Remote] ${message}`, details);
}

function createRemoteServer({
  secretStore,
  staticDir,
  host = DEFAULT_HOST,
  port = DEFAULT_PORT,
  publicBaseUrl = null,
  allowedHosts = [],
  now = Date.now,
  sessionTtlMs = SESSION_TTL_MS,
  pairingTtlMs = PAIRING_TTL_MS,
  logger = console,
  agentBridge = null,
  serverName = 'Orvix',
} = {}) {
  if (!secretStore || typeof secretStore.loadOrCreate !== 'function' || typeof secretStore.rotate !== 'function') {
    throw new Error('A remote access secret store is required.');
  }
  if (typeof staticDir !== 'string' || !staticDir) throw new Error('A remote mobile directory is required.');

  const normalizedPublicBaseUrl = normalizeBaseUrl(publicBaseUrl);
  let server = null;
  let auth = null;
  let status = 'off';
  let error = '';
  let actualPort = port;
  let baseUrl = null;
  let startedAt = 0;
  let allowedHostSet = new Set();
  let webSocketServer = null;
  const sockets = new Set();
  const webSocketClients = new Set();
  const failedRedemptions = new Map();

  function currentBaseUrl() {
    return normalizedPublicBaseUrl || `http://${host}:${actualPort}`;
  }

  function localBaseUrl() {
    return `http://127.0.0.1:${actualPort}`;
  }

  function serverInfo() {
    return {
      id: 'orvix-desktop',
      name: serverName,
      version: '0.1.0',
      host: currentBaseUrl(),
      online: true,
    };
  }

  function trustedOrigins() {
    const origins = new Set([
      `http://${host}:${actualPort}`,
      `http://localhost:${actualPort}`,
      `http://127.0.0.1:${actualPort}`,
    ]);
    if (normalizedPublicBaseUrl) origins.add(normalizedPublicBaseUrl);
    return origins;
  }

  function allowedOrigin(origin) {
    if (!origin) return true;
    try {
      return trustedOrigins().has(new URL(origin).origin);
    } catch {
      return false;
    }
  }

  function bindAllowedHosts() {
    const next = new Set();
    next.add(`${host}:${actualPort}`);
    next.add(`localhost:${actualPort}`);
    next.add(`127.0.0.1:${actualPort}`);
    if (normalizedPublicBaseUrl) next.add(normalizeHost(new URL(normalizedPublicBaseUrl).host));
    for (const value of Array.isArray(allowedHosts) ? allowedHosts : []) {
      const normalized = normalizeHost(value);
      if (normalized) next.add(normalized);
    }
    allowedHostSet = next;
  }

  function requestHost(req) {
    return normalizeHost(req.headers.host);
  }

  function validHost(req) {
    const header = requestHost(req);
    return Boolean(header && allowedHostSet.has(header));
  }

  function commonHeaders(res) {
    res.setHeader('Cache-Control', 'no-store, max-age=0');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'self'; script-src 'self'; img-src 'self' data:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
  }

  function send(req, res, statusCode, body, contentType, extraHeaders = {}) {
    if (res.writableEnded) return;
    const data = body === undefined || body === null ? Buffer.alloc(0) : Buffer.isBuffer(body) ? body : Buffer.from(String(body), 'utf8');
    res.statusCode = statusCode;
    if (contentType) res.setHeader('Content-Type', contentType);
    for (const [name, value] of Object.entries(extraHeaders)) res.setHeader(name, value);
    res.setHeader('Content-Length', String(data.length));
    if (req.method === 'HEAD') res.end();
    else res.end(data);
  }

  function sendHtml(req, res, statusCode, html, extraHeaders = {}) {
    send(req, res, statusCode, html, 'text/html; charset=utf-8', extraHeaders);
  }

  function sendJson(req, res, statusCode, value, extraHeaders = {}) {
    send(req, res, statusCode, JSON.stringify(value), 'application/json; charset=utf-8', extraHeaders);
  }

  function sendRedirect(req, res, location, extraHeaders = {}) {
    send(req, res, 303, '', null, { Location: location, ...extraHeaders });
  }

  function setSessionCookie(res, token) {
    res.setHeader('Set-Cookie', cookieHeader(COOKIE_NAME, token, { maxAge: sessionTtlMs / 1000 }));
  }

  function clearSessionCookie(res) {
    res.setHeader('Set-Cookie', cookieHeader(COOKIE_NAME, '', { maxAge: 0 }));
  }

  function safeAgentStatus(rawStatus, notice = 'The Agent bridge is not ready.') {
    const source = rawStatus && typeof rawStatus === 'object' ? rawStatus : {};
    const phases = new Set(['idle', 'starting', 'working', 'waiting_approval', 'waiting_desktop', 'unavailable']);
    const modes = new Set(['Plan', 'Controlled', 'Full access']);
    const roles = new Set(['user', 'assistant', 'notice']);
    const phase = phases.has(source.phase) ? source.phase : 'unavailable';
    const mode = modes.has(source.mode) ? source.mode : 'Controlled';
    const safeMessage = item => {
      if (!item || typeof item !== 'object' || !roles.has(item.role) || typeof item.text !== 'string') return null;
      return {
        role: item.role,
        text: item.text.slice(0, 4000),
        at: Number.isFinite(item.at) ? item.at : 0,
      };
    };
    const messages = Array.isArray(source.messages)
      ? source.messages.map(safeMessage).filter(Boolean).slice(-12)
      : [];
    return {
      bridge: source.bridge === true,
      control: source.control === true,
      phase,
      busy: source.busy === true,
      multiple: source.multiple === true,
      fullAccess: source.fullAccess === true,
      mode,
      waitingForApproval: source.waitingForApproval === true,
      waitingForDesktop: source.waitingForDesktop === true,
      canChat: source.canChat === true,
      canSteer: source.canSteer === true,
      canCancel: source.canCancel === true,
      active: source.active && modes.has(source.active.mode) ? {
        title: String(source.active.title || 'Agent task').slice(0, 120),
        mode: source.active.mode,
        phase: phases.has(source.active.phase) ? source.active.phase : phase,
        startedAt: Number.isFinite(source.active.startedAt) ? source.active.startedAt : 0,
      } : null,
      lastTask: source.lastTask ? {
        title: String(source.lastTask.title || 'Agent task').slice(0, 120),
        status: ['idle', 'working', 'completed', 'failed'].includes(source.lastTask.status) ? source.lastTask.status : 'idle',
        mode: modes.has(source.lastTask.mode) ? source.lastTask.mode : mode,
        updatedAt: Number.isFinite(source.lastTask.updatedAt) ? source.lastTask.updatedAt : 0,
      } : null,
      messages,
      notice: typeof source.notice === 'string' ? source.notice.slice(0, 300) : notice,
      messageLimit: 8000,
      updatedAt: Date.now(),
    };
  }

  function currentAgentStatus() {
    try {
      return safeAgentStatus(agentBridge?.status?.(), 'The Agent bridge is not ready.');
    } catch (error) {
      logWith(logger, 'error', 'Agent status failed', { message: error.message });
      return safeAgentStatus(null, 'The Agent bridge is unavailable.');
    }
  }

  function authenticated(req, res) {
    const header = typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
    const bearer = header.match(/^Bearer\s+(.+)$/i)?.[1] || '';
    if (bearer) {
      const session = auth?.verifySession(bearer);
      if (session) return session;
    }
    const token = readCookie(req.headers.cookie, COOKIE_NAME);
    const session = token ? auth?.verifySession(token) : null;
    if (session) return session;
    clearSessionCookie(res);
    sendJson(req, res, 401, { ok: false, error: 'unauthorized' });
    return null;
  }

  function sameOriginMutation(req, res) {
    const site = req.headers['sec-fetch-site'];
    if (site === 'cross-site' || site === 'cross-origin') {
      sendJson(req, res, 403, { ok: false, error: 'cross_site_request' });
      return false;
    }
    const origin = req.headers.origin;
    if (origin && origin !== 'null' && !allowedOrigin(origin)) {
      sendJson(req, res, 403, { ok: false, error: 'origin_not_allowed' });
      return false;
    }
    if (!origin && site !== 'same-origin' && site !== 'none') {
      sendJson(req, res, 403, { ok: false, error: 'origin_required' });
      return false;
    }
    return true;
  }

  function readJsonBody(req) {
    return new Promise((resolve, reject) => {
      const type = String(req.headers['content-type'] || '').toLowerCase();
      if (!type.startsWith('application/json')) {
        reject(Object.assign(new Error('Use application/json.'), { statusCode: 415 }));
        return;
      }
      const declared = Number(req.headers['content-length'] || 0);
      if (Number.isFinite(declared) && declared > MAX_JSON_BODY_BYTES) {
        reject(Object.assign(new Error('Request is too large.'), { statusCode: 413 }));
        req.resume();
        return;
      }
      let size = 0;
      let settled = false;
      const chunks = [];
      req.on('data', chunk => {
        if (settled) return;
        size += chunk.length;
        if (size > MAX_JSON_BODY_BYTES) {
          settled = true;
          reject(Object.assign(new Error('Request is too large.'), { statusCode: 413 }));
          return;
        }
        chunks.push(chunk);
      });
      req.on('error', error => {
        if (settled) return;
        settled = true;
        reject(error);
      });
      req.on('end', () => {
        if (settled) return;
        settled = true;
        try {
          const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Invalid JSON body.');
          resolve(parsed);
        } catch {
          reject(Object.assign(new Error('Invalid JSON body.'), { statusCode: 400 }));
        }
      });
    });
  }

  async function handleAgentAction(req, res, action) {
    if (req.method !== 'POST') {
      send(req, res, 405, '', null, { Allow: 'POST' });
      return;
    }
    if (!authenticated(req, res)) return;
    if (!sameOriginMutation(req, res)) return;
    if (!agentBridge || typeof agentBridge[action] !== 'function') {
      sendJson(req, res, 503, { ok: false, code: 'unavailable', message: 'The Agent bridge is not ready.', agent: currentAgentStatus() });
      return;
    }
    let message = '';
    if (action !== 'cancel') {
      let body;
      try {
        body = await readJsonBody(req);
      } catch (error) {
        sendJson(req, res, error.statusCode || 400, { ok: false, code: 'bad_request', message: error.message, agent: currentAgentStatus() });
        return;
      }
      message = typeof body.message === 'string' ? body.message : '';
    } else {
      req.resume();
    }
    try {
      const result = action === 'cancel'
        ? agentBridge.cancel()
        : await agentBridge[action](message);
      if (!result || typeof result !== 'object') {
        sendJson(req, res, 503, { ok: false, code: 'unavailable', message: 'The Agent bridge did not respond.', agent: currentAgentStatus() });
        return;
      }
      if (result.ok) {
        sendJson(req, res, 202, {
          ok: true,
          accepted: true,
          message: result.message || 'Request accepted.',
          agent: currentAgentStatus(),
        });
        return;
      }
      sendJson(req, res, Number.isFinite(result.status) ? result.status : 409, {
        ok: false,
        code: result.code || 'rejected',
        message: result.message || 'The request was rejected.',
        agent: currentAgentStatus(),
      });
    } catch (error) {
      logWith(logger, 'error', 'Remote Agent action failed', { action, message: error.message });
      sendJson(req, res, 500, { ok: false, code: 'agent_error', message: 'The Agent request failed.', agent: currentAgentStatus() });
    }
  }

  function pairingRateLimited(address) {
    const key = String(address || 'local');
    const current = failedRedemptions.get(key);
    if (!current || current.resetAt <= now()) {
      failedRedemptions.set(key, { count: 0, resetAt: now() + FAILED_REDEMPTION_WINDOW_MS });
      return false;
    }
    return current.count >= MAX_FAILED_REDEMPTIONS;
  }

  function recordPairingFailure(address) {
    const key = String(address || 'local');
    const current = failedRedemptions.get(key);
    if (!current || current.resetAt <= now()) {
      failedRedemptions.set(key, { count: 1, resetAt: now() + FAILED_REDEMPTION_WINDOW_MS });
      return;
    }
    current.count += 1;
  }

  function clearPairingFailures(address) {
    failedRedemptions.delete(String(address || 'local'));
  }

  function pairingPage({ code = '', valid = false, expired = false } = {}) {
    const action = valid ? `/connect/${encodeURIComponent(code)}` : '';
    const title = valid ? 'Pair this browser with Orvix' : 'Pairing link unavailable';
    const body = valid
      ? `<p class="pairing-lead">This one-time link pairs the browser you are using with the local Orvix remote core.</p>
        <div class="pairing-facts" aria-label="Pairing details">
          <span>Single use</span><span>5 minute limit</span><span>Local test only</span>
        </div>
        <form method="post" action="${escapeHtml(action)}" class="pairing-form">
          <button class="primary-action" type="submit">Pair this browser</button>
        </form>
        <p class="pairing-note">This page is reachable only on the Orvix computer in Phase 2. No tunnel is running.</p>`
      : `<p class="pairing-lead">${expired ? 'This pairing link has expired or was already used.' : 'This pairing link is invalid or was already used.'}</p>
        <p class="pairing-note">Ask Orvix on the desktop for a new local pairing link.</p>`;
    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="color-scheme" content="dark">
<title>${escapeHtml(title)} · Orvix</title>
<link rel="stylesheet" href="/mobile.css">
</head>
<body class="remote-body pairing-body">
<main class="remote-shell pairing-shell">
  <div class="remote-mark" aria-hidden="true"><span></span></div>
  <p class="eyebrow">Orvix Remote · Phase 2</p>
  <h1>${escapeHtml(title)}</h1>
  ${body}
</main>
</body>
</html>`;
  }

  async function handlePairing(req, res, code) {
    // The pairing code is the bearer credential here, so there is no cookie to
    // protect with CSRF. Some browsers send an opaque form origin; reject only
    // an actual mismatched origin or a request the browser marks cross-site.
    if (req.method === 'POST' && req.headers.origin && req.headers.origin !== 'null' && !allowedOrigin(req.headers.origin)) {
      logWith(logger, 'warn', 'Pairing origin rejected', {
        origin: req.headers.origin,
        host: req.headers.host || null,
      });
      sendJson(req, res, 403, { ok: false, error: 'origin_not_allowed' });
      return;
    }
    if (req.method === 'POST' && req.headers['sec-fetch-site'] === 'cross-site') {
      sendJson(req, res, 403, { ok: false, error: 'cross_site_request' });
      return;
    }
    const address = req.socket.remoteAddress;
    if (pairingRateLimited(address)) {
      sendJson(req, res, 429, { ok: false, error: 'too_many_attempts' });
      return;
    }
    const codeStatus = auth?.pairingCodeStatus(code);
    if (req.method === 'GET' || req.method === 'HEAD') {
      const valid = codeStatus === 'valid';
      sendHtml(req, res, valid ? 200 : 410, pairingPage({
        code,
        valid,
        expired: codeStatus === 'expired',
      }));
      return;
    }
    if (req.method !== 'POST') {
      send(req, res, 405, '', null, { Allow: 'GET, HEAD, POST' });
      return;
    }
    const contentLength = Number(req.headers['content-length'] || 0);
    if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
      req.resume();
      sendJson(req, res, 413, { ok: false, error: 'request_too_large' });
      return;
    }
    req.resume();
    const session = auth?.redeemPairingCode(code);
    if (!session) {
      recordPairingFailure(address);
      logWith(logger, 'warn', 'Pairing link rejected', { expired: codeStatus === 'expired' });
      sendHtml(req, res, 410, pairingPage({ expired: codeStatus === 'expired' }));
      return;
    }
    clearPairingFailures(address);
    setSessionCookie(res, session.token);
    logWith(logger, 'info', 'Browser paired with the local remote core', { expiresAt: session.expiresAt });
    sendRedirect(req, res, '/m');
  }

  async function handleStatus(req, res) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      send(req, res, 405, '', null, { Allow: 'GET, HEAD' });
      return;
    }
    const session = authenticated(req, res);
    if (!session) return;
    sendJson(req, res, 200, {
      ok: true,
      phase: 2,
      remote: {
        localOnly: !normalizedPublicBaseUrl,
        tunnel: false,
        startedAt,
      },
      session: {
        expiresAt: session.expiresAt,
      },
      agent: currentAgentStatus(),
      message: 'The local Agent bridge is connected.',
    });
  }

  async function handleNativePair(req, res) {
    if (req.method !== 'POST') {
      send(req, res, 405, '', null, { Allow: 'POST' });
      return;
    }
    const address = req.socket.remoteAddress;
    if (pairingRateLimited(address)) {
      sendJson(req, res, 429, { ok: false, error: 'too_many_attempts' });
      return;
    }
    let body;
    try {
      body = await readJsonBody(req);
    } catch (error) {
      sendJson(req, res, error.statusCode || 400, { ok: false, error: error.message });
      return;
    }
    const code = typeof body.code === 'string' ? body.code.trim() : '';
    if (!code || code.length > 128) {
      recordPairingFailure(address);
      sendJson(req, res, 400, { ok: false, error: 'invalid_pairing_code' });
      return;
    }
    const session = auth?.redeemPairingCode(code);
    if (!session) {
      recordPairingFailure(address);
      sendJson(req, res, 401, { ok: false, error: 'invalid_or_expired_pairing_code' });
      return;
    }
    clearPairingFailures(address);
    logWith(logger, 'info', 'Phone paired with Orvix', {
      deviceName: typeof body.deviceName === 'string' ? body.deviceName.slice(0, 60) : '',
    });
    sendJson(req, res, 200, {
      token: session.token,
      expiresAt: session.expiresAt,
      device: {
        id: typeof body.deviceId === 'string' ? body.deviceId.slice(0, 120) : '',
        name: typeof body.deviceName === 'string' ? body.deviceName.slice(0, 60) : 'Orvix Mobile',
      },
      server: serverInfo(),
    });
  }

  function requireAgent(req, res) {
    if (!agentBridge) {
      sendJson(req, res, 503, { ok: false, error: 'agent_unavailable' });
      return false;
    }
    return true;
  }

  function handleSessions(req, res) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      send(req, res, 405, '', null, { Allow: 'GET, HEAD' });
      return;
    }
    if (!authenticated(req, res)) return;
    if (!requireAgent(req, res)) return;
    const sessions = typeof agentBridge.sessions === 'function' ? agentBridge.sessions() : [];
    sendJson(req, res, 200, { sessions });
  }

  function handleCreateSession(req, res) {
    if (req.method !== 'POST') {
      send(req, res, 405, '', null, { Allow: 'POST' });
      return;
    }
    if (!authenticated(req, res)) return;
    if (!requireAgent(req, res)) return;
    try {
      const session = agentBridge.createSession({ title: 'New session' });
      sendJson(req, res, 201, { session });
    } catch (error) {
      sendJson(req, res, 500, { ok: false, error: error.message });
    }
  }

  function handleSessionDetail(req, res, taskId) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      send(req, res, 405, '', null, { Allow: 'GET, HEAD' });
      return;
    }
    if (!authenticated(req, res)) return;
    if (!requireAgent(req, res)) return;
    const session = typeof agentBridge.session === 'function' ? agentBridge.session(taskId) : null;
    if (!session) {
      sendJson(req, res, 404, { ok: false, error: 'session_not_found' });
      return;
    }
    sendJson(req, res, 200, { session, live: null });
  }

  async function handleSessionAction(req, res, taskId, action) {
    if (req.method !== 'POST') {
      send(req, res, 405, '', null, { Allow: 'POST' });
      return;
    }
    if (!authenticated(req, res)) return;
    if (!requireAgent(req, res)) return;
    let body = {};
    if (action !== 'stop') {
      try {
        body = await readJsonBody(req);
      } catch (error) {
        sendJson(req, res, error.statusCode || 400, { ok: false, error: error.message });
        return;
      }
    } else {
      req.resume();
    }
    const message = typeof body.text === 'string' ? body.text : '';
    if (action === 'prompt' && !message.trim()) {
      sendJson(req, res, 400, { ok: false, error: 'Write a message first.' });
      return;
    }
    if (action === 'steer' && !message.trim()) {
      sendJson(req, res, 400, { ok: false, error: 'Write a steer instruction first.' });
      return;
    }
    try {
      const result = action === 'prompt'
        ? await agentBridge.chat(message, taskId)
        : action === 'steer'
          ? await agentBridge.steer(message, taskId)
          : agentBridge.cancel(taskId);
      if (!result?.ok) {
        sendJson(req, res, Number(result?.status) || 409, result || { ok: false, error: 'request_rejected' });
        return;
      }
      sendJson(req, res, 202, result);
    } catch (error) {
      sendJson(req, res, 500, { ok: false, error: error.message });
    }
  }

  function publish(event) {
    if (!event || typeof event !== 'object' || !event.taskId) return;
    const payload = JSON.stringify({
      type: 'task.event',
      sessionId: event.taskId,
      event,
      eventName: event.type,
    });
    for (const client of webSocketClients) {
      try {
        if (client.readyState === 1) client.send(payload);
      } catch {}
    }
    if (event.type === 'run_state' && event.run?.status) {
      const status = JSON.stringify({
        type: 'session.updated',
        sessionId: event.taskId,
        requestId: event.requestId,
        status: event.run.status,
      });
      for (const client of webSocketClients) {
        try {
          if (client.readyState === 1) client.send(status);
        } catch {}
      }
    }
  }

  function serveStatic(req, res, entry) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      send(req, res, 405, '', null, { Allow: 'GET, HEAD' });
      return;
    }
    let body;
    try {
      body = fs.readFileSync(path.join(staticDir, entry.file));
    } catch (error) {
      logWith(logger, 'error', 'Mobile asset could not be read', { file: entry.file, message: error.message });
      send(req, res, 500, 'Mobile asset unavailable.', 'text/plain; charset=utf-8');
      return;
    }
    send(req, res, 200, body, entry.type);
  }

  function serveMobileShell(req, res) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      send(req, res, 405, '', null, { Allow: 'GET, HEAD' });
      return;
    }
    let body;
    try {
      body = fs.readFileSync(path.join(staticDir, 'index.html'));
    } catch (error) {
      logWith(logger, 'error', 'Mobile shell could not be read', { message: error.message });
      send(req, res, 500, 'Mobile shell unavailable.', 'text/plain; charset=utf-8');
      return;
    }
    sendHtml(req, res, 200, body);
  }

  async function handle(req, res) {
    commonHeaders(res);
    if (!validHost(req)) {
      sendJson(req, res, 421, { ok: false, error: 'host_not_allowed' });
      return;
    }
    let url;
    try {
      url = new URL(req.url, `http://${req.headers.host}`);
    } catch {
      sendJson(req, res, 400, { ok: false, error: 'bad_request' });
      return;
    }
    const pathname = url.pathname;
    if (pathname === '/') {
      sendRedirect(req, res, '/m');
      return;
    }
    if (pathname === '/m' || pathname === '/m/') {
      serveMobileShell(req, res);
      return;
    }
    const staticFile = STATIC_FILES.get(pathname);
    if (staticFile) {
      serveStatic(req, res, staticFile);
      return;
    }
    if (pathname === '/favicon.ico') {
      send(req, res, 204, '');
      return;
    }
    if (pathname.startsWith('/connect/')) {
      let code;
      try {
        code = decodeURIComponent(pathname.slice('/connect/'.length));
      } catch {
        sendHtml(req, res, 400, pairingPage({ valid: false }));
        return;
      }
      if (!code || code.length > 128 || code.includes('/')) {
        sendHtml(req, res, 410, pairingPage({ valid: false }));
        return;
      }
      await handlePairing(req, res, code);
      return;
    }
    if (pathname === '/api/pair') {
      await handleNativePair(req, res);
      return;
    }
    if (pathname === '/api/info') {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        send(req, res, 405, '', null, { Allow: 'GET, HEAD' });
        return;
      }
      if (!authenticated(req, res)) return;
      const sessions = typeof agentBridge?.sessions === 'function' ? agentBridge.sessions() : [];
      sendJson(req, res, 200, {
        ...serverInfo(),
        daemon: Boolean(agentBridge),
        sessionCount: sessions.length,
        sessions: sessions.length,
      });
      return;
    }
    if (pathname === '/api/sessions') {
      if (req.method === 'GET' || req.method === 'HEAD') {
        handleSessions(req, res);
        return;
      }
      if (req.method === 'POST') {
        handleCreateSession(req, res);
        return;
      }
      send(req, res, 405, '', null, { Allow: 'GET, HEAD, POST' });
      return;
    }
    const sessionMatch = pathname.match(/^\/api\/sessions\/([^/]+)(?:\/(prompt|stop|steer|approve))?$/);
    if (sessionMatch) {
      let taskId;
      try {
        taskId = decodeURIComponent(sessionMatch[1]);
      } catch {
        sendJson(req, res, 400, { ok: false, error: 'bad_request' });
        return;
      }
      const action = sessionMatch[2];
      if (!action) {
        handleSessionDetail(req, res, taskId);
      } else if (action === 'approve') {
        if (req.method !== 'POST') {
          send(req, res, 405, '', null, { Allow: 'POST' });
          return;
        }
        if (!authenticated(req, res)) return;
        sendJson(req, res, 409, {
          ok: false,
          error: 'desktop_approval_required',
          message: 'Approve this action in Orvix on the desktop.',
        });
      } else {
        await handleSessionAction(req, res, taskId, action);
      }
      return;
    }
    if (pathname === '/api/remote/status') {
      await handleStatus(req, res);
      return;
    }
    if (pathname === '/api/remote/agent/chat' || pathname === '/api/remote/agent/steer' || pathname === '/api/remote/agent/cancel') {
      const action = pathname.endsWith('/chat') ? 'chat' : pathname.endsWith('/steer') ? 'steer' : 'cancel';
      await handleAgentAction(req, res, action);
      return;
    }
    if (pathname.startsWith('/api/')) {
      // There is intentionally no remote pairing-code endpoint. Codes are
      // minted only from the desktop, so a paired browser cannot create more.
      // There are also no file, shell, secret, model, mode, or approval routes.
      sendJson(req, res, 404, { ok: false, error: 'not_found' });
      return;
    }
    sendJson(req, res, 404, { ok: false, error: 'not_found' });
  }

  function startListening() {
    return new Promise((resolve, reject) => {
      const onError = error => {
        server?.off('listening', onListening);
        reject(error);
      };
      const onListening = () => {
        server?.off('error', onError);
        resolve();
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(port, host);
    });
  }

  async function start() {
    if (server) return snapshot();
    status = 'starting';
    error = '';
    try {
      const secret = secretStore.loadOrCreate();
      auth = createRemoteAuth({ secret, now, sessionTtlMs, pairingTtlMs });
      server = http.createServer({ maxHeaderSize: 16 * 1024 }, (req, res) => {
        handle(req, res).catch(requestError => {
          logWith(logger, 'error', 'Remote request failed', { message: requestError.message });
          if (!res.headersSent) sendJson(req, res, 500, { ok: false, error: 'server_error' });
          else res.destroy();
        });
      });
      server.headersTimeout = 10_000;
      server.requestTimeout = 15_000;
      server.keepAliveTimeout = 5_000;
      server.maxHeadersCount = 100;
      webSocketServer = new WebSocketServer({ server, path: '/ws' });
      webSocketServer.on('connection', (socket, request) => {
        let token = '';
        try {
          token = new URL(request.url, `http://${request.headers.host || host}`).searchParams.get('token') || '';
        } catch {}
        if (!auth?.verifySession(token)) {
          try { socket.close(1008, 'Unauthorized'); } catch {}
          return;
        }
        webSocketClients.add(socket);
        socket.on('close', () => webSocketClients.delete(socket));
        socket.on('error', () => webSocketClients.delete(socket));
        try {
          socket.send(JSON.stringify({
            type: 'hello',
            server: serverInfo(),
            sessions: typeof agentBridge?.sessions === 'function' ? agentBridge.sessions() : [],
          }));
        } catch {}
      });
      server.on('connection', socket => {
        sockets.add(socket);
        socket.once('close', () => sockets.delete(socket));
      });
      server.on('clientError', (_clientError, socket) => {
        if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
      });
      await startListening();
      actualPort = server.address().port;
      baseUrl = currentBaseUrl();
      bindAllowedHosts();
      startedAt = now();
      status = 'on';
      logWith(logger, 'info', 'Local pairing server started', { host, port: actualPort, localOnly: !normalizedPublicBaseUrl });
      return snapshot();
    } catch (startError) {
      status = 'error';
      error = startError.message;
      try { server?.close(); } catch { /* Best effort. */ }
      try { server?.closeAllConnections?.(); } catch { /* Best effort. */ }
      server = null;
      auth = null;
      actualPort = port;
      baseUrl = null;
      throw startError;
    }
  }

  async function stop({ revoke = false } = {}) {
    let rotationError = null;
    if (revoke) {
      try {
        const secret = secretStore.rotate();
        if (auth) auth.setSecret(secret);
      } catch (rotateError) {
        rotationError = rotateError;
      }
    }
    auth = null;
    failedRedemptions.clear();
    try { webSocketServer?.close(); } catch {}
    webSocketServer = null;
    for (const client of webSocketClients) {
      try { client.terminate(); } catch {}
    }
    webSocketClients.clear();
    const closing = server;
    server = null;
    if (closing) {
      await new Promise(resolve => {
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          resolve();
        };
        try { closing.close(finish); } catch { finish(); }
        try { closing.closeAllConnections?.(); } catch { /* Best effort. */ }
        const timer = setTimeout(finish, 1000);
        timer.unref?.();
      });
    }
    status = 'off';
    baseUrl = null;
    actualPort = port;
    error = rotationError ? rotationError.message : '';
    if (rotationError) throw rotationError;
    return snapshot();
  }

  function shutdownSync() {
    auth = null;
    failedRedemptions.clear();
    try { webSocketServer?.close(); } catch {}
    webSocketServer = null;
    for (const client of webSocketClients) {
      try { client.terminate(); } catch {}
    }
    webSocketClients.clear();
    const closing = server;
    server = null;
    try { closing?.close(); } catch { /* Best effort. */ }
    try { closing?.closeAllConnections?.(); } catch { /* Best effort. */ }
    for (const socket of sockets) {
      try { socket.destroy(); } catch { /* Best effort. */ }
    }
    sockets.clear();
    status = 'off';
    baseUrl = null;
    error = '';
  }

  function createPairing() {
    if (!server || !auth || status !== 'on') throw new Error('Local remote access is not enabled.');
    const pairing = auth.createPairingCode();
    return {
      code: pairing.code,
      url: `${localBaseUrl()}/connect/${encodeURIComponent(pairing.code)}`,
      phoneUrl: baseUrl ? `${baseUrl}/connect/${encodeURIComponent(pairing.code)}` : null,
      expiresAt: pairing.expiresAt,
    };
  }

  function revokeAll() {
    const secret = secretStore.rotate();
    if (auth) auth.setSecret(secret);
    failedRedemptions.clear();
    logWith(logger, 'info', 'All local remote sessions revoked');
    return snapshot();
  }

  function snapshot() {
    const pairing = auth?.pairingState() || { active: false, expiresAt: null };
    return {
      phase: 2,
      localOnly: !normalizedPublicBaseUrl,
      tunnel: false,
      enabled: status === 'on' && Boolean(server),
      status,
      host,
      port: server ? actualPort : port,
      url: server ? baseUrl : null,
      startedAt: server ? startedAt : 0,
      lastPairingAt: auth?.getLastPairingAt() || null,
      pairing,
      sessionTtlMs,
      error,
    };
  }

  function address() {
    return server?.address() || null;
  }

  return {
    start,
    stop,
    shutdownSync,
    createPairing,
    revokeAll,
    publish,
    snapshot,
    address,
    get enabled() { return Boolean(server); },
  };
}

module.exports = {
  DEFAULT_HOST,
  DEFAULT_PORT,
  COOKIE_NAME,
  MAX_BODY_BYTES,
  createRemoteServer,
  cookieHeader,
};

