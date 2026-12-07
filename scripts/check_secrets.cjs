#!/usr/bin/env node
// ============================================================================
// Orvix secret guard.
// Scans tracked (or staged) text files for high-signal credential patterns and
// fails if anything that looks like a live key is about to be committed.
//
//   node scripts/check_secrets.cjs            # scan tracked files
//   node scripts/check_secrets.cjs --staged   # scan staged files (pre-commit)
//
// Output never prints the full secret; only a redacted sample.
// ============================================================================

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const staged = process.argv.includes('--staged');
const root = process.cwd();

// Test fixtures that intentionally contain fake, documented key shapes.
const ALLOWLIST = new Set([
  'package-lock.json',
  'scripts/check_agent_voice_ui.cjs',
  'scripts/check_remote_core.cjs',
  'scripts/check_kilo_provider.cjs',
]);

const PATTERNS = [
  { name: 'Google API key', re: /AIza[0-9A-Za-z_-]{35}/g },
  { name: 'Groq API key', re: /(?<![A-Za-z0-9])gsk_[0-9A-Za-z]{20,}/g },
  { name: 'OpenAI-style key', re: /(?<![A-Za-z0-9])sk-[0-9A-Za-z_-]{24,}/g },
  { name: 'GitHub token', re: /(?:ghp_[0-9A-Za-z]{30,}|github_pat_[0-9A-Za-z_]{30,})/g },
  { name: 'AWS access key', re: /AKIA[0-9A-Z]{16}/g },
  { name: 'Slack token', re: /xox[baprs]-[0-9A-Za-z-]{10,}/g },
  { name: 'Private key block', re: /-----BEGIN (?:RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----/g },
  { name: 'JWT', re: /eyJ[0-9A-Za-z_-]{10,}\.[0-9A-Za-z_-]{10,}\.[0-9A-Za-z_-]{10,}/g },
];

function gitFiles() {
  const args = staged
    ? ['diff', '--cached', '--name-only', '--diff-filter=ACM']
    : ['ls-files'];
  return execFileSync('git', args, { cwd: root, encoding: 'utf8' })
    .split(/\r?\n/)
    .filter(Boolean);
}

// Local .env values are the strongest test: if a real key appears in a tracked
// file, it is a leak even when its shape is not one we recognise.
function envValues() {
  const envPath = path.join(root, '.env');
  if (!fs.existsSync(envPath)) return [];
  const skip = /(_PRIORITY|_USER|_MODEL|_MODE|_URL|_HOST|_PATH|_PORT)$/i;
  const out = [];
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([^#=\s][^=]*)=(.*)$/);
    if (!match) continue;
    const name = match[1].trim();
    const value = match[2].trim().replace(/^["']|["']$/g, '');
    if (value.length < 12) continue;
    if (/^(true|false|null|undefined)$/i.test(value)) continue;
    if (skip.test(name)) continue;
    out.push({ name, value });
  }
  return out;
}

function redact(value) {
  if (value.length <= 10) return '***';
  return `${value.slice(0, 4)}…${value.slice(-3)}`;
}

const files = gitFiles();
const secrets = envValues();
const findings = [];

for (const rel of files) {
  if (ALLOWLIST.has(rel) || rel.endsWith('.lock')) continue;
  // Base64 audio/image assets can contain key-shaped substrings by chance.
  if (/\.(b64|base64|png|jpe?g|gif|webp|ico|bmp|mp3|wav|ogg|pdf)$/i.test(rel)) continue;

  // A real .env must never be tracked. .env.example is fine.
  if (/(^|\/)\.env($|\.)/.test(rel) && !rel.endsWith('.example')) {
    findings.push({ rel, line: 0, name: 'Committed env file' });
    continue;
  }

  let buffer;
  try {
    buffer = fs.readFileSync(path.join(root, rel));
  } catch {
    continue;
  }
  if (buffer.includes(0)) continue; // binary

  const text = buffer.toString('utf8');
  for (const { name, re } of PATTERNS) {
    re.lastIndex = 0;
    let match;
    while ((match = re.exec(text)) !== null) {
      const line = text.slice(0, match.index).split('\n').length;
      findings.push({ rel, line, name, sample: redact(match[0]) });
      if (match.index === re.lastIndex) re.lastIndex += 1;
    }
  }

  for (const secret of secrets) {
    const at = text.indexOf(secret.value);
    if (at === -1) continue;
    const line = text.slice(0, at).split('\n').length;
    findings.push({ rel, line, name: `Value of ${secret.name}` });
  }
}

if (findings.length === 0) {
  console.log(`Secret guard: clean (${files.length} files scanned).`);
  process.exit(0);
}

console.error(`Secret guard: ${findings.length} potential secret(s) found.`);
for (const item of findings) {
  const where = item.line ? `${item.rel}:${item.line}` : item.rel;
  console.error(`  ${where}  ${item.name}${item.sample ? `  (${item.sample})` : ''}`);
}
console.error('\nRemove the value, move it to .env, and rotate the key if it was ever pushed.');
process.exit(1);
