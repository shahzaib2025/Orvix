// ============================================================================
// Automated Test Suite for /create-new Website Prompt Command & Gap Validation
// ============================================================================

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const vm = require('node:vm');

const bundled = require('esbuild').buildSync({
  entryPoints: [path.join(__dirname, '../src/components/agentPromptTemplates.ts')],
  bundle: true,
  write: false,
  platform: 'node',
  format: 'cjs',
});

const moduleFixture = { exports: {} };
vm.runInNewContext(bundled.outputFiles[0].text, {
  module: moduleFixture,
  exports: moduleFixture.exports,
  require,
  console,
});

const {
  WEBSITE_PROMPT_TEMPLATE,
  SLASH_COMMANDS,
  findTemplateGaps,
  matchSlashCommands,
} = moduleFixture.exports;

test('Slash Commands catalog contains the expected agent commands', () => {
  assert.ok(Array.isArray(SLASH_COMMANDS));
  for (const command of ['/cleanup', '/compact', '/create-new', '/3d-website', '/promptalize']) {
    assert.ok(SLASH_COMMANDS.some(item => item.command === command), `Must include ${command}`);
  }

  const createCmd = SLASH_COMMANDS.find(c => c.command === '/create-new');
  assert.equal(createCmd.label, '/create-new');

  const compactCmd = SLASH_COMMANDS.find(c => c.command === '/compact');
  assert.equal(compactCmd.label, '/compact');
  assert.match(compactCmd.description, /summar/i);
});

test('matchSlashCommands filters commands accurately based on user query', () => {
  // Query starting with "/" returns all matching commands
  const allCmds = matchSlashCommands('/');
  for (const command of ['/cleanup', '/compact', '/create-new', '/3d-website', '/promptalize']) {
    assert.ok(allCmds.some(c => c.command === command), command);
  }

  // Prefix matching includes cleanup, compact and create-new.
  const createMatch = matchSlashCommands('/c');
  assert.equal(createMatch.map(c => c.command).join(','), '/compact,/cleanup,/create-new');

  const exactCreate = matchSlashCommands('/create-new');
  assert.equal(exactCreate.length, 1);
  assert.equal(exactCreate[0].command, '/create-new');

  const exactCompact = matchSlashCommands('/compact');
  assert.equal(exactCompact.length, 1);
  assert.equal(exactCompact[0].command, '/compact');

  const threeDMatch = matchSlashCommands('/3d');
  assert.equal(threeDMatch.length, 1);
  assert.equal(threeDMatch[0].command, '/3d-website');

  // Query with space should dismiss slash menu
  const spacedQuery = matchSlashCommands('/create-new for nike');
  assert.equal(spacedQuery.length, 0);

  // When dismissed flag is true, returns empty
  const dismissed = matchSlashCommands('/create', true);
  assert.equal(dismissed.length, 0);

  // Plain non-slash query returns empty
  const normalText = matchSlashCommands('hello world');
  assert.equal(normalText.length, 0);
});

test('findTemplateGaps detects all placeholders in WEBSITE_PROMPT_TEMPLATE', () => {
  const gaps = findTemplateGaps(WEBSITE_PROMPT_TEMPLATE);
  assert.ok(gaps.length >= 5, `Expected at least 5 gaps, found ${gaps.length}`);

  const gapNames = gaps.map(g => g.gap);
  assert.ok(gapNames.includes('[Brand Name]'));
  assert.ok(gapNames.includes('[Industry / Niche]'));

  // Ensure start and end indices accurately point to the gap strings
  for (const item of gaps) {
    const extracted = WEBSITE_PROMPT_TEMPLATE.slice(item.start, item.end);
    assert.equal(extracted, item.gap);
  }
});

test('findTemplateGaps ignores session mentions and markdown links', () => {
  const textWithOtherBrackets = 'Look at session @["My Project Notes"] and visit [Docs](https://docs.orvix.com) for [Brand Name]';
  const gaps = findTemplateGaps(textWithOtherBrackets);
  assert.equal(gaps.length, 1);
  assert.equal(gaps[0].gap, '[Brand Name]');
});

test('Gap resolution validation: allows sending only when all gaps are replaced', () => {
  // Unfilled template
  const initialGaps = findTemplateGaps(WEBSITE_PROMPT_TEMPLATE);
  assert.ok(initialGaps.length > 0, 'Initial template must have unfilled gaps');

  // Partially filled template
  let partiallyFilled = WEBSITE_PROMPT_TEMPLATE.replace('[Brand Name]', 'Orvix Cloud');
  const remainingPartiallyFilled = findTemplateGaps(partiallyFilled);
  assert.equal(remainingPartiallyFilled.length, initialGaps.length - 1);
  assert.ok(!remainingPartiallyFilled.some(g => g.gap === '[Brand Name]'));

  // Fully filled template
  let fullyFilled = WEBSITE_PROMPT_TEMPLATE;
  for (const gap of initialGaps) {
    fullyFilled = fullyFilled.replace(gap.gap, 'Custom Value');
  }
  const remainingFullyFilled = findTemplateGaps(fullyFilled);
  assert.equal(remainingFullyFilled.length, 0, 'Fully customized template must have 0 remaining gaps');
});

test('findTemplateGaps ignores bracketed code arrays and HTML snippets', () => {
  const codePrompt = 'make it "<section>}, [changesWidth, nativeBrowserOpen]); border-white/[0.08] items[0]</section>"';
  const gaps = findTemplateGaps(codePrompt);
  assert.equal(gaps.length, 0);
});
