const crypto = require('node:crypto');

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const PAIRING_TTL_MS = 5 * 60 * 1000;
const MIN_SECRET_BYTES = 32;
const MAX_CODE_LENGTH = 128;

function asSecretBuffer(secret) {
  if (Buffer.isBuffer(secret)) return Buffer.from(secret);
  if (secret instanceof Uint8Array) return Buffer.from(secret);
  if (typeof secret === 'string' && secret) return Buffer.from(secret, 'base64');
  throw new Error('A remote access secret is required.');
}

function assertSecret(secret) {
  if (secret.length < MIN_SECRET_BYTES) throw new Error('The remote access secret is too short.');
  return secret;
}

function sha256(value) {
  return crypto.createHash('sha256').update(String(value)).digest();
}

function safeEqual(left, right) {
  if (!Buffer.isBuffer(left) || !Buffer.isBuffer(right) || left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

/**
 * The paired-browser token is a small, stateless HMAC bearer:
 *
 *   <expires-at-ms>.<base64url-hmac-sha256>
 *
 * The desktop secret is the only signing key. Rotating it revokes every
 * browser at once, which is the OpenCode-style global revocation model.
 */
function createRemoteAuth({
  secret,
  now = Date.now,
  sessionTtlMs = SESSION_TTL_MS,
  pairingTtlMs = PAIRING_TTL_MS,
} = {}) {
  let key = assertSecret(asSecretBuffer(secret));
  let pairing = null;
  let lastPairingAt = null;

  if (!Number.isFinite(sessionTtlMs) || sessionTtlMs <= 0) throw new Error('Invalid session lifetime.');
  if (!Number.isFinite(pairingTtlMs) || pairingTtlMs <= 0) throw new Error('Invalid pairing lifetime.');

  function sign(payload) {
    return crypto.createHmac('sha256', key).update(payload).digest('base64url');
  }

  function issueSession(ttlMs = sessionTtlMs) {
    const ttl = Number.isFinite(ttlMs) && ttlMs > 0 ? ttlMs : sessionTtlMs;
    const expiresAt = now() + ttl;
    const payload = String(expiresAt);
    return { token: `${payload}.${sign(payload)}`, expiresAt };
  }

  function verifySession(token) {
    if (typeof token !== 'string' || token.length < 3 || token.length > 512) return null;
    const separator = token.indexOf('.');
    if (separator <= 0 || separator !== token.lastIndexOf('.')) return null;
    const payload = token.slice(0, separator);
    const signature = token.slice(separator + 1);
    if (!/^[1-9]\d{10,15}$/.test(payload) || !/^[A-Za-z0-9_-]{43}$/.test(signature)) return null;
    const expiresAt = Number(payload);
    if (!Number.isSafeInteger(expiresAt) || expiresAt <= now()) return null;
    const expected = Buffer.from(sign(payload));
    const received = Buffer.from(signature);
    if (!safeEqual(expected, received)) return null;
    return { expiresAt };
  }

  function createPairingCode() {
    const code = crypto.randomBytes(16).toString('base64url');
    const expiresAt = now() + pairingTtlMs;
    pairing = { hash: sha256(code), expiresAt };
    return { code, expiresAt };
  }

  function pairingCodeStatus(code) {
    if (typeof code !== 'string' || !code || code.length > MAX_CODE_LENGTH) return 'invalid';
    if (!pairing) return 'invalid';
    if (now() >= pairing.expiresAt) {
      pairing = null;
      return 'expired';
    }
    return safeEqual(pairing.hash, sha256(code)) ? 'valid' : 'invalid';
  }

  function redeemPairingCode(code) {
    if (pairingCodeStatus(code) !== 'valid') return null;
    // Consume before issuing. Node requests are single-threaded, so a code
    // cannot be redeemed twice even if two requests arrive together.
    pairing = null;
    const session = issueSession();
    lastPairingAt = now();
    return session;
  }

  function clearPairingCode() {
    pairing = null;
  }

  function pairingState() {
    if (!pairing || now() >= pairing.expiresAt) {
      if (pairing) pairing = null;
      return { active: false, expiresAt: null };
    }
    return { active: true, expiresAt: pairing.expiresAt };
  }

  function setSecret(nextSecret) {
    key = assertSecret(asSecretBuffer(nextSecret));
    pairing = null;
    lastPairingAt = null;
  }

  return {
    issueSession,
    verifySession,
    createPairingCode,
    pairingCodeStatus,
    redeemPairingCode,
    clearPairingCode,
    pairingState,
    setSecret,
    getLastPairingAt: () => lastPairingAt,
    getSessionTtlMs: () => sessionTtlMs,
    getPairingTtlMs: () => pairingTtlMs,
  };
}

module.exports = {
  SESSION_TTL_MS,
  PAIRING_TTL_MS,
  createRemoteAuth,
};
