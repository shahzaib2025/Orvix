const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ts = require('typescript');

const source = path.resolve(__dirname, '../src/components/agentStreamingMarkdown.ts');
const component = path.resolve(__dirname, '../src/components/AgentStreamingText.tsx');
const timeline = path.resolve(__dirname, '../src/components/AgentActivityTimeline.tsx');
const cssFile = path.resolve(__dirname, '../src/components/agent-dashboard.css');
const bundleDir = fs.mkdtempSync(path.join(os.tmpdir(), 'orvix-streaming-text-'));

const output = ts.transpileModule(fs.readFileSync(source, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  fileName: source,
}).outputText;
const compiled = path.join(bundleDir, 'agentStreamingMarkdown.js');
fs.writeFileSync(compiled, output, 'utf8');
const stream = require(compiled);

test.after(() => fs.rmSync(bundleDir, { recursive: true, force: true }));

const textual = blocks => blocks.filter(block => block.kind !== 'rule');

test('styles completed headings only', () => {
  const partial = stream.streamingBlocks('## Work is still arriving');
  assert.equal(partial.length, 1);
  assert.equal(partial[0].kind, 'paragraph', 'a heading without its newline stays plain');

  const complete = stream.streamingBlocks('## Work is ready\n');
  assert.equal(complete[0].kind, 'heading');
  assert.equal(complete[0].level, 2);
  assert.equal(complete[0].text, 'Work is ready');
});

test('styles list items as their marker arrives', () => {
  const partial = stream.streamingBlocks('- first item');
  assert.equal(partial[0].kind, 'list-item');
  assert.equal(partial[0].ordered, false);
  assert.equal(partial[0].text, 'first item');

  const blocks = stream.streamingBlocks('- one\n- two\n1. three\n2. four\n');
  assert.deepEqual(blocks.map(block => [block.kind, block.ordered, block.index]), [
    ['list-item', false, 0],
    ['list-item', false, 0],
    ['list-item', true, 1],
    ['list-item', true, 2],
  ]);
});

test('keeps inline markers for the inline renderer', () => {
  const blocks = stream.streamingBlocks('A **bold** word, `code`, and *emphasis*.\n');
  assert.equal(blocks[0].kind, 'paragraph');
  assert.equal(blocks[0].text, 'A **bold** word, `code`, and *emphasis*.');
});

test('renders quotes and rules without taking over paragraphs', () => {
  const blocks = stream.streamingBlocks('Intro line\n> quoted line\n---\nAfter line\n');
  assert.deepEqual(blocks.map(block => block.kind), ['paragraph', 'quote', 'rule', 'paragraph']);
  assert.equal(blocks[1].text, 'quoted line');
});

test('groups fenced code and drops the fence markers', () => {
  const blocks = stream.streamingBlocks('```ts\nconst value = 1;\nconsole.log(value);\n```\nAfter\n');
  assert.equal(blocks[0].kind, 'code');
  assert.equal(blocks[0].text, 'const value = 1;\nconsole.log(value);');
  assert.equal(blocks[1].kind, 'paragraph');
  assert.equal(blocks[1].text, 'After');
});

test('keeps an unclosed code fence plain inside one code block', () => {
  const blocks = stream.streamingBlocks('```ts\nconst value = 1;');
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].kind, 'code');
  assert.equal(blocks[0].text, 'const value = 1;');
});

test('tail starts on a line boundary and stays bounded', () => {
  const line = 'x'.repeat(79);
  const long = Array.from({ length: 90 }, (_, index) => `line ${index} ${line}`).join('\n');
  const blocks = stream.streamingBlocks(long);
  const keys = blocks.map(block => Number(block.key.split(':')[1]));
  assert.ok(keys.length > 0);
  assert.ok(Math.min(...keys) >= 0);
  const tailLength = long.length - Math.min(...keys);
  assert.ok(tailLength <= stream.STREAM_TAIL_LIMIT + 200, `tail length ${tailLength}`);

  const oneLongLine = 'word '.repeat(4000);
  const single = stream.streamingBlocks(oneLongLine);
  const singleStart = Number(single[0].key.split(':')[1]);
  assert.ok(oneLongLine.length - singleStart <= stream.STREAM_TAIL_LIMIT, 'a single long line is still bounded');
});

test('appending text preserves keys of blocks already on screen', () => {
  const before = stream.streamingBlocks('# Heading\n\nParagraph **bold**\n\n- one\n- two\n', 4000);
  const after = stream.streamingBlocks('# Heading\n\nParagraph **bold**\n\n- one\n- two\n- three\nAdded tail', 4000);
  const beforeKeys = before.map(block => block.key);
  assert.deepEqual(after.slice(0, beforeKeys.length).map(block => block.key), beforeKeys);
  assert.equal(after.at(-1).kind, 'paragraph');
});

test('streaming renderer stays on the cheap path', () => {
  const text = fs.readFileSync(component, 'utf8');
  assert.equal(/AgentReport|getSyntaxTokens|dangerouslySetInnerHTML|mermaid/i.test(text), false, 'no report parser, highlighting or HTML injection');
  const timelineText = fs.readFileSync(timeline, 'utf8');
  assert.match(timelineText, /AgentStreamingText/, 'timeline uses the streaming renderer');
  assert.equal(/streamDisplay/.test(timelineText), false, 'old full-string preview is gone');
});

test('streaming typography has no reveal animation or filter', () => {
  const css = fs.readFileSync(cssFile, 'utf8');
  const start = css.indexOf('.agent-streaming-rich');
  const end = css.indexOf('.agent-reply-text', start);
  assert.ok(start >= 0 && end > start, 'streaming CSS section exists');
  const section = css.slice(start, end);
  assert.match(section, /\.agent-stream-heading/, 'heading styling exists');
  assert.match(section, /\.agent-stream-list-item/, 'list styling exists');
  assert.match(section, /\.agent-stream-inline-code/, 'inline code styling exists');
  assert.equal(/animation:/i.test(section), false, 'no reveal animation while streaming');
  assert.equal(/filter:/i.test(section), false, 'no blur/filter while streaming');
  assert.equal(/will-change/i.test(section), false, 'no forced layers while streaming');
});

test('read-file result calls its scroll hook before every conditional return', () => {
  const timelineText = fs.readFileSync(timeline, 'utf8');
  const start = timelineText.indexOf('function ReadFileResult');
  const end = timelineText.indexOf('\nfunction ', start + 1);
  assert.ok(start >= 0 && end > start, 'ReadFileResult exists');
  const section = timelineText.slice(start, end);
  const hook = section.indexOf('useStickToBottom');
  assert.ok(hook >= 0, 'ReadFileResult uses the scroll hook');
  for (const marker of ['if (isRunning)', 'if (isFailed', 'if (rows.length === 0)']) {
    const index = section.indexOf(marker);
    assert.ok(index > hook, `${marker} must stay after useStickToBottom`);
  }
});
