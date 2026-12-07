const test = require('node:test');
const assert = require('node:assert/strict');
const { checkWhatsAppHealth, stopWhatsAppService } = require('../electron/whatsapp-service.cjs');

test('WhatsApp Daemon lifecycle - verifies stopped state and cleanup', async () => {
  // Ensure daemon is stopped
  await stopWhatsAppService();
  const health = await checkWhatsAppHealth(800);
  assert.equal(health.ok, false, 'WhatsApp daemon should be offline by default');
});
