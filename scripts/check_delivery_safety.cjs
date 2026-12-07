const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { scanDelivery, deliveryWarningText } = require('./legacy/delivery-safety.cjs');

test('delivery scanning flags hardcoded credentials and artifacts without printing secrets', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-delivery-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const config = path.join(root, 'config.php');
  fs.writeFileSync(config, "define('DB_PASS', 'correct-horse-battery');");
  const artifact = path.join(root, '-b');
  fs.writeFileSync(artifact, 'cookie');
  const clean = path.join(root, 'app.php');
  fs.writeFileSync(clean, '<?php echo "ok";');

  const findings = scanDelivery([config, artifact, clean]);
  assert.equal(findings.length, 2);
  assert.equal(findings.some(item => item.kind === 'database credential'), true);
  assert.equal(findings.some(item => item.kind === 'cookie jar'), true);
  const text = deliveryWarningText(findings);
  assert.match(text, /Delivery warnings/);
  assert.doesNotMatch(text, /correct-horse-battery/);
});
