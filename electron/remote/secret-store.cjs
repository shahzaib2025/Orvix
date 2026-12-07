const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const SECRET_BYTES = 32;
const STORE_VERSION = 1;

function ensureSecureStorage(safeStorage) {
  if (!safeStorage || typeof safeStorage.isEncryptionAvailable !== 'function'
    || typeof safeStorage.encryptString !== 'function'
    || typeof safeStorage.decryptString !== 'function') {
    throw new Error('Windows secure storage is unavailable, so local remote access cannot start.');
  }
  if (safeStorage.isEncryptionAvailable() !== true) {
    throw new Error('Windows secure storage is unavailable, so local remote access cannot start.');
  }
}

function newSecret() {
  return crypto.randomBytes(SECRET_BYTES);
}

function decodeEncryptedSecret(encryptedText) {
  if (typeof encryptedText !== 'string' || !encryptedText) throw new Error('The remote access secret is corrupt.');
  const encrypted = Buffer.from(encryptedText, 'base64');
  if (!encrypted.length) throw new Error('The remote access secret is corrupt.');
  return encrypted;
}

function createFileSecretStore({ file, safeStorage } = {}) {
  if (typeof file !== 'string' || !file) throw new Error('A remote access secret file is required.');

  function readStoredSecret() {
    ensureSecureStorage(safeStorage);
    let parsed;
    try {
      parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (error) {
      throw new Error(`The remote access secret could not be read: ${error.message}`);
    }
    if (!parsed || parsed.version !== STORE_VERSION) throw new Error('The remote access secret has an unsupported format.');
    let decoded;
    try {
      decoded = safeStorage.decryptString(decodeEncryptedSecret(parsed.secret));
    } catch (error) {
      throw new Error(`The remote access secret could not be decrypted: ${error.message}`);
    }
    const secret = Buffer.from(decoded, 'base64');
    if (secret.length !== SECRET_BYTES) throw new Error('The remote access secret has an invalid length.');
    return secret;
  }

  function writeSecret(secret) {
    ensureSecureStorage(safeStorage);
    const encrypted = safeStorage.encryptString(secret.toString('base64'));
    const payload = JSON.stringify({ version: STORE_VERSION, secret: encrypted.toString('base64') });
    const directory = path.dirname(file);
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const temporary = `${file}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
    try {
      fs.writeFileSync(temporary, payload, { encoding: 'utf8', mode: 0o600 });
      fs.copyFileSync(temporary, file);
    } finally {
      try { fs.rmSync(temporary, { force: true }); } catch { /* Best effort. */ }
    }
    try { fs.chmodSync(file, 0o600); } catch { /* Windows uses ACLs and DPAPI here. */ }
  }

  function exists() {
    try {
      return fs.statSync(file).isFile();
    } catch {
      return false;
    }
  }

  function loadOrCreate() {
    if (exists()) return readStoredSecret();
    const secret = newSecret();
    writeSecret(secret);
    return secret;
  }

  function rotate() {
    const secret = newSecret();
    writeSecret(secret);
    return secret;
  }

  return { file, exists, loadOrCreate, rotate };
}

module.exports = {
  SECRET_BYTES,
  STORE_VERSION,
  createFileSecretStore,
};
