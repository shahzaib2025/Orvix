const fs = require('node:fs');
const path = require('node:path');

const SECRET_RULES = [
  {
    kind: 'database credential',
    pattern: /\b(?:DB_PASS|DB_PASSWORD|MYSQL_PASSWORD)\b\s*['"]?\s*,\s*['"]([^'"\n]{4,})['"]/i,
  },
  {
    kind: 'API key',
    pattern: /\b(?:sk-[A-Za-z0-9_-]{12,}|oc_sk_[A-Za-z0-9_-]{12,})\b/,
  },
  {
    kind: 'private key',
    pattern: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
  },
];

const ARTIFACT_RULES = [
  { pattern: /^-(?:b|c)$/i, kind: 'cookie jar' },
  { pattern: /\.cookie$/i, kind: 'cookie jar' },
  { pattern: /^nohup\.out$/i, kind: 'command artifact' },
  { pattern: /\.(?:tmp|bak|orig|old)$/i, kind: 'temporary or backup file' },
];

function scanDelivery(files) {
  const findings = [];
  for (const item of Array.isArray(files) ? files : []) {
    const file = typeof item === 'string' ? item : item?.path;
    if (typeof file !== 'string' || !file) continue;
    const name = path.basename(file);
    const artifact = ARTIFACT_RULES.find(rule => rule.pattern.test(name));
    if (artifact) {
      findings.push({ file, kind: artifact.kind, message: `Remove the ${artifact.kind} before delivery.` });
      continue;
    }
    let stat;
    try { stat = fs.statSync(file); } catch { continue; }
    if (!stat.isFile() || stat.size > 1_000_000) continue;
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
    if (text.includes('\0')) continue;
    for (const rule of SECRET_RULES) {
      if (rule.pattern.test(text)) {
        findings.push({ file, kind: rule.kind, message: `Move the ${rule.kind} out of source or replace it with an environment value.` });
        break;
      }
    }
  }
  return findings;
}

function deliveryWarningText(findings) {
  if (!Array.isArray(findings) || !findings.length) return '';
  return 'Delivery warnings:\n' + findings.map(item => `- ${item.file}: ${item.message}`).join('\n');
}

module.exports = { scanDelivery, deliveryWarningText };
