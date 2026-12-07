const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ts = require('typescript');

const source = path.resolve(__dirname, '../src/dateFormat.ts');
const bundleDir = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-date-format-'));

// Count real formatter constructions before loading the module. The module must
// build its four formatters once at import time and never again, no matter how
// many rows, tool calls or messages are rendered.
const RealDateTimeFormat = Intl.DateTimeFormat;
let constructions = 0;
const CountingDateTimeFormat = new Proxy(RealDateTimeFormat, {
  construct(target, args) {
    constructions += 1;
    return Reflect.construct(target, args, target);
  },
});
Object.defineProperty(Intl, 'DateTimeFormat', {
  value: CountingDateTimeFormat,
  configurable: true,
  writable: true,
});

const output = ts.transpileModule(fs.readFileSync(source, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  fileName: source,
}).outputText;
const compiled = path.join(bundleDir, 'dateFormat.js');
fs.writeFileSync(compiled, output, 'utf8');
const format = require(compiled);

test.after(() => {
  Object.defineProperty(Intl, 'DateTimeFormat', {
    value: RealDateTimeFormat,
    configurable: true,
    writable: true,
  });
  fs.rmSync(bundleDir, { recursive: true, force: true });
});

test('builds each shared formatter once at module load', () => {
  assert.equal(constructions, 4, `expected 4 module-level formatters, saw ${constructions}`);
  const base = 1_760_000_000_000;
  for (let index = 0; index < 500; index++) {
    const timestamp = base + index * 60_000;
    format.formatDateTime(timestamp);
    format.formatShortDate(timestamp);
    format.formatClockTime(timestamp);
    format.formatClockTimeWithSeconds(timestamp);
  }
  assert.equal(constructions, 4, 'formatting rows must not construct new formatters');
});

test('formatted output is identical to native Intl formatting', () => {
  const timestamp = new Date(2026, 10, 13, 16, 2, 7).getTime();
  const native = (options) => new RealDateTimeFormat(undefined, options).format(timestamp);
  assert.equal(format.formatDateTime(timestamp), native({ dateStyle: 'medium', timeStyle: 'short' }));
  assert.equal(format.formatShortDate(timestamp), native({ month: 'short', day: 'numeric' }));
  assert.equal(format.formatClockTime(timestamp), native({ hour: 'numeric', minute: '2-digit' }));
  assert.equal(
    format.formatClockTimeWithSeconds(timestamp),
    native({ hour: 'numeric', minute: '2-digit', second: '2-digit' }),
  );
});

test('timestamp memo stays bounded while streaming timestamps keep changing', () => {
  const base = 1_700_000_000_000;
  for (let index = 0; index < 2_000; index++) {
    format.formatDateTime(base + index * 1_000);
  }
  assert.equal(constructions, 4, 'cache eviction must not rebuild formatters');
  const oldest = new RealDateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(base);
  assert.equal(format.formatDateTime(base), oldest, 'evicted timestamps still format correctly');
});

test('hot render paths reuse the shared formatters', () => {
  const files = [
    '../src/App.tsx',
    '../src/components/AgentDashboard.tsx',
    '../src/components/AgentActivityTimeline.tsx',
    '../src/components/AgentMessageCopy.tsx',
    '../src/components/InsightsPage.tsx',
  ];
  for (const relative of files) {
    const text = fs.readFileSync(path.resolve(__dirname, relative), 'utf8');
    assert.equal(
      /new\s+Intl\.DateTimeFormat/.test(text),
      false,
      `${relative} must use the cached formatters in src/dateFormat.ts`,
    );
  }
});
