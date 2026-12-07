// Verifies the production bundle keeps heavy, on-demand libraries out of the
// entry chunk. Run after `npm run build` (CI runs it as a post-build step).
//
// The entry script is resolved from dist/index.html rather than globbed, so
// stale artifacts from earlier builds can never mask a regression.
const fs = require('node:fs');
const path = require('node:path');

const dist = path.resolve(__dirname, '../dist');
const htmlPath = path.join(dist, 'index.html');

function fail(message) {
  console.error(`bundle check failed: ${message}`);
  process.exit(1);
}

if (!fs.existsSync(htmlPath)) fail('dist/index.html is missing; run `npm run build` first.');

const html = fs.readFileSync(htmlPath, 'utf8');
const entryRefs = [...html.matchAll(/(?:src|href)="([^"]+\.js)"/g)].map(match => match[1]);
if (!entryRefs.length) fail('dist/index.html references no JavaScript entry.');

const entryFiles = entryRefs.map(ref => path.join(dist, ref.replace(/^\//, '')));
for (const file of entryFiles) if (!fs.existsSync(file)) fail(`referenced entry chunk is missing: ${path.relative(dist, file)}`);

const entryText = entryFiles.map(file => fs.readFileSync(file, 'utf8')).join('\n');
const entryKb = Math.round(entryFiles.reduce((total, file) => total + fs.statSync(file).size, 0) / 1024);

// 1. The GenAI SDK belongs to the lazily imported voice module.
if (entryText.includes('GoogleGenAI')) fail('the entry chunk still bundles the Google GenAI SDK');

// 2. Known lazy-only feature libraries must not be in the entry chunk. Match
//    library internals, not chunk names: dynamic-import specifiers legitimately
//    appear in the entry as chunk references.
const lazyOnly = [
  ['WebGL (three.js)', 'WebGLRenderer'],
  ['mermaid diagram renderer', 'mermaidAPI'],
  ['PDF renderer', 'GlobalWorkerOptions'],
  ['graph renderer (cytoscape)', 'Cytoscape'],
];
for (const [label, marker] of lazyOnly) {
  if (entryText.includes(marker)) fail(`the entry chunk still bundles ${label} ("${marker}")`);
}

// 3. A lazy chunk must actually exist, otherwise the import silently regressed.
const assets = fs.readdirSync(path.join(dist, 'assets')).filter(file => file.endsWith('.js'));
const voiceChunk = assets.find(file => /liveVoice/i.test(file));
if (!voiceChunk) fail('no lazy liveVoice chunk was emitted; the voice stack is no longer code-split');
const voiceText = fs.readFileSync(path.join(dist, 'assets', voiceChunk), 'utf8');
const voiceKb = Math.round(fs.statSync(path.join(dist, 'assets', voiceChunk)).size / 1024);
// Prepared speech audio is streamed from dist/audio/ack. A large voice chunk
// means the clips have been folded back into JavaScript.
const VOICE_BUDGET_KB = 1500;
if (voiceKb > VOICE_BUDGET_KB) fail(`the lazy liveVoice chunk is ${voiceKb} kB, above the ${VOICE_BUDGET_KB} kB budget`);
const ackDirectory = path.join(dist, 'audio', 'ack');
if (!fs.existsSync(ackDirectory) || !fs.readdirSync(ackDirectory).some(file => file.endsWith('.b64'))) {
  fail('prepared acknowledgment audio is missing from dist/audio/ack');
}
// Vite may place the SDK in a shared chunk imported by liveVoice. Follow the
// lazy closure rather than requiring one particular chunk name.
const lazyClosure = [voiceText];
const lazySeen = new Set([voiceChunk]);
const addLazyImports = text => {
  for (const match of text.matchAll(/(?:from|import)\s*["'](\.\/[^"']+\.js)["']/g)) {
    const file = path.basename(match[1]);
    if (lazySeen.has(file)) continue;
    lazySeen.add(file);
    const target = path.join(dist, 'assets', file);
    if (!fs.existsSync(target)) continue;
    const chunk = fs.readFileSync(target, 'utf8');
    lazyClosure.push(chunk);
    addLazyImports(chunk);
  }
};
addLazyImports(voiceText);
if (!lazyClosure.join('\n').includes('GoogleGenAI')) fail('the liveVoice lazy closure does not contain the GenAI SDK; split target moved unexpectedly');

// 4. Entry-size ceiling: the app entry must stay small enough for a fast cold
//    start. Headroom above the current size keeps ordinary feature growth from
//    failing the gate, while catching another multi-megabyte dependency.
const ENTRY_BUDGET_KB = 700;
if (entryKb > ENTRY_BUDGET_KB) fail(`entry chunk is ${entryKb} kB, above the ${ENTRY_BUDGET_KB} kB budget`);

console.log(`bundle split ok: entry ${entryKb} kB (budget ${ENTRY_BUDGET_KB} kB), lazy voice chunk ${voiceChunk}`);
