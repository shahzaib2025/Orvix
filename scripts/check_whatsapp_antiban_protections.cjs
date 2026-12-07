const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = path.resolve(__dirname, '..');
const SERVER_DIR = path.join(ROOT, 'whatsapp-server');

test('WhatsApp Anti-Ban Protections Suite', async (t) => {
  // -------------------------------------------------------------------------
  // 1. Opt-Out & Stop Intent Pattern Classifier
  // -------------------------------------------------------------------------
  await t.test('isStopRequest detects standard and multilingual opt-out intents', () => {
    const { isStopRequest } = require(path.join(SERVER_DIR, 'dist', 'baileys', 'client.js'));
    assert.equal(typeof isStopRequest, 'function', 'isStopRequest must be exported');

    // Positive Stop patterns (should match)
    assert.equal(isStopRequest('STOP'), true);
    assert.equal(isStopRequest('stop please'), true);
    assert.equal(isStopRequest('unsubscribe'), true);
    assert.equal(isStopRequest('cancel'), true);
    assert.equal(isStopRequest('Please remove my number'), true);
    assert.equal(isStopRequest('leave me alone!'), true);
    assert.equal(isStopRequest('not interested'), true);
    assert.equal(isStopRequest('wrong number, do not message me'), true);
    assert.equal(isStopRequest('who are you?'), true);
    assert.equal(isStopRequest('ar message diben na'), true);
    assert.equal(isStopRequest('থামুন'), true);

    // Negative normal conversations (should NOT match)
    assert.equal(isStopRequest('Hello! How much does the plant cost?'), false);
    assert.equal(isStopRequest('Can I order 2 pieces of this item?'), false);
    assert.equal(isStopRequest('Yes, I would like to proceed with the purchase'), false);
    assert.equal(isStopRequest('Okay, send me the invoice please'), false);
    assert.equal(isStopRequest('Where is your shop located?'), false);
  });

  // -------------------------------------------------------------------------
  // 2. Blacklist / Opt-Out Store in db.ts
  // -------------------------------------------------------------------------
  await t.test('Blacklist store correctly manages and checks opted-out JIDs', () => {
    const db = require(path.join(SERVER_DIR, 'dist', 'store', 'db.js'));
    assert.equal(typeof db.isBlacklisted, 'function');
    assert.equal(typeof db.addToBlacklist, 'function');
    assert.equal(typeof db.removeFromBlacklist, 'function');

    const testJid = '99912345678@s.whatsapp.net';
    
    // Ensure clean initial state
    db.removeFromBlacklist(testJid);
    assert.equal(db.isBlacklisted(testJid), false);

    // Add to blacklist
    db.addToBlacklist(testJid, 'test_opt_out');
    assert.equal(db.isBlacklisted(testJid), true);

    // Verify JID normalization matching (without domain)
    assert.equal(db.isBlacklisted('99912345678'), true);

    // Remove from blacklist
    const removed = db.removeFromBlacklist(testJid);
    assert.equal(removed, true);
    assert.equal(db.isBlacklisted(testJid), false);
  });

  // -------------------------------------------------------------------------
  // 3. Media Hash Micro-Jitter (File Hash Polymorphism)
  // -------------------------------------------------------------------------
  await t.test('jitterMediaBuffer produces unique SHA-256 hashes for identical inputs', () => {
    const { jitterMediaBuffer } = require(path.join(SERVER_DIR, 'dist', 'baileys', 'client.js'));
    assert.equal(typeof jitterMediaBuffer, 'function');

    const originalMedia = Buffer.from('FAKE_IMAGE_DATA_BYTES_FOR_PRODUCT_FLYER_12345');
    const hashOriginal = crypto.createHash('sha256').update(originalMedia).digest('hex');

    const salted1 = jitterMediaBuffer(originalMedia);
    const salted2 = jitterMediaBuffer(originalMedia);

    const hash1 = crypto.createHash('sha256').update(salted1).digest('hex');
    const hash2 = crypto.createHash('sha256').update(salted2).digest('hex');

    // Hashes must be completely distinct to defeat Meta payload clustering
    assert.notEqual(hash1, hashOriginal, 'Salted hash must differ from original');
    assert.notEqual(hash2, hashOriginal, 'Salted hash must differ from original');
    assert.notEqual(hash1, hash2, 'Subsequent salts must generate unique hashes');

    // The original content prefix must remain intact for image/doc rendering
    assert.equal(salted1.slice(0, originalMedia.length).toString(), originalMedia.toString());
  });

  // -------------------------------------------------------------------------
  // 4. Zero-Width Unicode Entropy Injection
  // -------------------------------------------------------------------------
  await t.test('injectTextEntropy salts text payloads with invisible zero-width unicode', () => {
    const { injectTextEntropy } = require(path.join(SERVER_DIR, 'dist', 'baileys', 'client.js'));
    assert.equal(typeof injectTextEntropy, 'function');

    const template = 'Thank you for contacting Orvix! Your order has been confirmed.';
    const salted = injectTextEntropy(template);

    // Visible text without zero-width chars must match original
    const stripped = salted.replace(/[\u200B\u200C\u200D]/g, '');
    assert.equal(stripped, template);

    // SHA-256 hash of salted string must differ
    const h1 = crypto.createHash('sha256').update(template).digest('hex');
    const h2 = crypto.createHash('sha256').update(salted).digest('hex');
    assert.notEqual(h1, h2, 'Zero-width salted string must have distinct hash');
  });

  // -------------------------------------------------------------------------
  // 5. Verification of 0ms Instant Mode Elimination
  // -------------------------------------------------------------------------
  await t.test('client.ts source eliminates raw 0ms socket bypass', () => {
    const clientCode = fs.readFileSync(path.join(SERVER_DIR, 'src', 'baileys', 'client.ts'), 'utf8');

    // Confirm that instantMode now enforces composing presence and Gaussian delay
    assert.match(clientCode, /if \(this\.instantMode\) \{[\s\S]*?gaussianDelay\(/, 'instantMode enforces gaussianDelay');
    assert.match(clientCode, /if \(this\.instantMode\) \{[\s\S]*?composing/, 'instantMode emits composing presence');
    assert.match(clientCode, /if \(this\.instantMode\) \{[\s\S]*?injectTextEntropy/, 'instantMode applies zero-width entropy');

    // Confirm that sendMessageQueued guards against blacklisted recipients
    assert.match(clientCode, /sendMessageQueued\([\s\S]*?db\.isBlacklisted/, 'sendMessageQueued guards against blacklisted recipients');
  });

  // -------------------------------------------------------------------------
  // 6. Verification of Graduated 14-Day Warm-Up Config
  // -------------------------------------------------------------------------
  await t.test('client.ts enables 14-day warm-up when warmup is active', () => {
    const clientCode = fs.readFileSync(path.join(SERVER_DIR, 'src', 'baileys', 'client.ts'), 'utf8');

    // Confirm warm-up configuration has been graduated
    assert.match(clientCode, /warmupDays:\s*settings\.disableAiWarmup\s*\?\s*0\s*:\s*14/, 'Configures 14-day warm-up');
    assert.match(clientCode, /day1Limit:\s*settings\.disableAiWarmup\s*\?\s*999999\s*:\s*25/, 'Restricts Day 1 limit');
  });
});
