const test = require('node:test');
const assert = require('node:assert/strict');
const {
  getContextBudget,
  foldObservationText,
  pruneOlderObservations,
  createContextManager,
  openCodeInputTokens,
} = require('../electron/agent/context-manager.cjs');

test('OpenCode token events ignore missing or zero-filled counts instead of reporting false zero usage', () => {
  assert.equal(openCodeInputTokens(undefined), null);
  assert.equal(openCodeInputTokens({}), null);
  assert.equal(openCodeInputTokens({ input: 0, cache: { read: 0, write: 0 } }), null);
  assert.equal(openCodeInputTokens({ input: 0.5 }), null);
  assert.equal(openCodeInputTokens({ input: 120, cache: { read: 30, write: 2 } }), 152);
  assert.equal(openCodeInputTokens({ cache: { read: 40 } }), 40);
});

test('model metadata sets context budget and unconfigured models are clearly marked as fallback', () => {
  const known = getContextBudget('opencode/model-with-metadata', 131072);
  assert.equal(known.contextLimitTokens, 131072);
  assert.equal(known.budgetSource, 'model');
  assert.equal(known.triggerInputTokens, 117964);
  assert.equal(known.limitBytes, 117964 * 4);
  assert.equal(known.keepRecentSteps, 4);

  const fallback = getContextBudget('nara/model-without-metadata');
  assert.equal(fallback.contextLimitTokens, 200000);
  assert.equal(fallback.budgetSource, 'fallback');
  assert.equal(fallback.triggerInputTokens, 180000);
  assert.equal(fallback.limitBytes, 180000 * 4);
  assert.equal(fallback.keepRecentSteps, 4);
});

test('foldObservationText leaves short text intact and safely condenses large multi-line outputs', () => {
  const shortText = 'Small output 42 lines';
  assert.equal(foldObservationText(shortText), shortText);

  const longText = Array.from({ length: 50 }, (_, i) => `Line ${i + 1}: export const item${i} = true;`).join('\n');
  assert.ok(longText.length > 1200);

  const folded = foldObservationText(longText);
  assert.ok(folded.length < longText.length);
  assert.ok(folded.includes('Line 1:'));
  assert.ok(folded.includes('Line 50:'));
  assert.ok(folded.includes('[... Output folded for context efficiency'));

  // Folding must be idempotent
  assert.equal(foldObservationText(folded), folded);
});

test('pruneOlderObservations protects recent steps and folds older steps for chat and responses routes', () => {
  // Simulate 5 steps in OpenAI chat tool call format
  const history = [
    { role: 'user', content: 'Do task' },
    // Step 1 (older)
    { role: 'assistant', content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'read_file', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: 'c1', content: 'x'.repeat(4000) },
    // Step 2 (older)
    { role: 'assistant', content: '', tool_calls: [{ id: 'c2', type: 'function', function: { name: 'read_file', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: 'c2', content: 'y'.repeat(4000) },
    // Step 3 (recent step 3)
    { role: 'assistant', content: '', tool_calls: [{ id: 'c3', type: 'function', function: { name: 'read_file', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: 'c3', content: 'z'.repeat(4000) },
    // Step 4 (recent step 2)
    { role: 'assistant', content: '', tool_calls: [{ id: 'c4', type: 'function', function: { name: 'read_file', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: 'c4', content: 'w'.repeat(4000) },
    // Step 5 (recent step 1)
    { role: 'assistant', content: '', tool_calls: [{ id: 'c5', type: 'function', function: { name: 'read_file', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: 'c5', content: 'v'.repeat(4000) },
  ];

  // Keep 3 recent steps
  const foldedCount = pruneOlderObservations(history, 3);
  assert.equal(foldedCount, 2);

  // Step 1 and 2 tool results are folded
  assert.ok(history[2].content.includes('[... Output folded for context efficiency'));
  assert.ok(history[4].content.includes('[... Output folded for context efficiency'));

  // Step 3, 4, 5 tool results remain 100% full fidelity
  assert.equal(history[6].content.length, 4000);
  assert.equal(history[8].content.length, 4000);
  assert.equal(history[10].content.length, 4000);
});

test('createContextManager inherits model budget and extracts rich declarations into memory', () => {
  const history = [{ role: 'user', content: 'Inspect code' }];
  const messages = [{ role: 'user', content: 'Inspect code' }];
  const context = createContextManager(history, messages, null, null, { modelId: 'opencode-go/deepseek-v4-pro' });

  const metrics = context.metrics();
  assert.equal(metrics.limitBytes, 900000 * 4);
  assert.equal(metrics.targetBytes, Math.floor(900000 * 3));
  assert.equal(metrics.budgetTokens, 1000000);
  assert.equal(metrics.budgetSource, 'catalog');
  assert.equal(metrics.contextSource, 'estimate');

  // Record a read_file tool observation
  const mockCode = `
export class AgentService {
  constructor() {}
  run() {}
}
export function initializeEngine() {}
const helperUtil = 42;
`;
  context.recordTool('read_file', { file: 'src/agent.ts' }, mockCode);

  const snapshot = context.snapshot();
  assert.equal(snapshot.modelId, 'opencode-go/deepseek-v4-pro');
  assert.ok(snapshot.notes.some(n => n.includes('AgentService') && n.includes('initializeEngine')));

  // Verify restore retains modelId
  const restoredContext = createContextManager(history, messages, snapshot, null);
  assert.equal(restoredContext.metrics().limitBytes, 900000 * 4);
  assert.equal(restoredContext.metrics().budgetSource, 'catalog', 'restoring a catalog-backed limit keeps its source label');
});

test('provider usage ignores zero and compacts at 90% of the model limit', () => {
  const history = [{ role: 'user', content: 'Keep working on this request.' }];
  const messages = [{ role: 'user', content: 'Keep working on this request.' }];
  const context = createContextManager(history, messages, null, null, { modelId: 'opencode-go/kimi-k3', contextLimitTokens: 200000 });
  history.push({ role: 'assistant', content: 'Reading project context.' }, { role: 'tool', content: 'x'.repeat(50000) });
  context.recordSegment(1);
  assert.equal(context.observeUsage({ input_tokens: 0 }), false);
  assert.equal(context.observeUsage({ input_tokens: 0.5 }), false);
  assert.equal(context.metrics().lastInputTokens, null);
  assert.equal(context.observeUsage({ input_tokens: 0, prompt_tokens: 80 }), true, 'use another positive provider field when an empty alias is present');
  assert.equal(context.metrics().lastInputTokens, 80);

  context.observeUsage({ input_tokens: 179999 });
  assert.equal(context.compactIfNeeded([], [], null), null);

  context.observeUsage({ input_tokens: 180000 });
  const compacted = context.compactIfNeeded([], [], null);
  assert.ok(compacted, 'provider-reported usage should compact even while history bytes remain below the hard ceiling');
  assert.ok(compacted.afterBytes < compacted.beforeBytes);
  assert.equal(context.metrics().compactions, 1);
  assert.equal(context.metrics().budgetTokens, 200000);
  assert.equal(context.metrics().lastInputTokens, null, 'pre-compaction provider usage must not be displayed as current usage');
  assert.equal(context.metrics().contextSource, 'estimate');
});

test('serialized history compacts at its model-adjusted estimate ceiling', () => {
  const history = [{ role: 'user', content: 'Inspect the project.' }];
  const messages = [{ role: 'user', content: 'Inspect the project.' }];
  const context = createContextManager(history, messages, null, null, { modelId: 'opencode/big-pickle' });
  const emptyMessageBytes = Buffer.byteLength(JSON.stringify([...history, { role: 'assistant', content: '' }]));
  const contentLength = context.getBudget().limitBytes - emptyMessageBytes;
  history.push({ role: 'assistant', content: 'x'.repeat(contentLength) });
  context.recordSegment(1);
  assert.equal(Buffer.byteLength(JSON.stringify(history)), context.getBudget().limitBytes);

  const compacted = context.compactIfNeeded([], [], null);
  assert.ok(compacted, 'history at the 200K estimate should compact');
  assert.equal(context.metrics().compactions, 1);
});

test('pruneOlderObservations eliminates stale-code hallucinations and condenses medium-sized older tool outputs', () => {
  const history = [
    { role: 'user', content: 'Improve the application' },
    // Step 1 (older): read src/App.tsx (old code)
    {
      role: 'assistant',
      content: '',
      tool_calls: [{
        id: 'c1',
        type: 'function',
        function: { name: 'read_file', arguments: JSON.stringify({ path: 'src/App.tsx' }) }
      }]
    },
    { role: 'tool', tool_call_id: 'c1', content: 'export function OldApp() { return <div>Old Code</div>; }\n'.repeat(7) },
    // Step 2 (older): medium output of ~945 chars (e.g. directory listing or command)
    {
      role: 'assistant',
      content: '',
      tool_calls: [{
        id: 'c2',
        type: 'function',
        function: { name: 'run_command', arguments: JSON.stringify({ command: 'ls -la' }) }
      }]
    },
    { role: 'tool', tool_call_id: 'c2', content: 'file_entry_row_output_text\n'.repeat(35) },
    // Step 3 (older): write_file updating src/App.tsx
    {
      role: 'assistant',
      content: '',
      tool_calls: [{
        id: 'c3',
        type: 'function',
        function: { name: 'write_file', arguments: JSON.stringify({ path: 'src/App.tsx', content: 'export function NewApp() {}' }) }
      }]
    },
    { role: 'tool', tool_call_id: 'c3', content: 'File written successfully: src/App.tsx' },
    // Step 4 (recent 3): run_command
    {
      role: 'assistant',
      content: '',
      tool_calls: [{
        id: 'c4',
        type: 'function',
        function: { name: 'run_command', arguments: JSON.stringify({ command: 'npm test' }) }
      }]
    },
    { role: 'tool', tool_call_id: 'c4', content: 'Tests passed' },
    // Step 5 (recent 2): read_file of src/App.tsx (fresh read)
    {
      role: 'assistant',
      content: '',
      tool_calls: [{
        id: 'c5',
        type: 'function',
        function: { name: 'read_file', arguments: JSON.stringify({ path: 'src/App.tsx' }) }
      }]
    },
    { role: 'tool', tool_call_id: 'c5', content: 'export function NewApp() { return <div>New Code</div>; }\n'.repeat(7) },
    // Step 6 (recent 1): final verification
    {
      role: 'assistant',
      content: '',
      tool_calls: [{
        id: 'c6',
        type: 'function',
        function: { name: 'run_command', arguments: JSON.stringify({ command: 'git status' }) }
      }]
    },
    { role: 'tool', tool_call_id: 'c6', content: 'working tree clean' },
  ];

  const foldedCount = pruneOlderObservations(history, 3);
  assert.equal(foldedCount, 2);

  // Step 1: Stale read was superseded by Step 3 write, so it must be marked superseded and folded
  assert.ok(history[2].content.includes('superseded by subsequent edits'));
  assert.ok(history[2].content.includes('src/App.tsx'));
  assert.ok(!history[2].content.includes('OldApp'), 'stale code was completely eliminated from older read observation');

  // Step 2: Medium output (> 800 chars) was folded
  assert.ok(history[4].content.includes('[... Output folded for context efficiency'));

  // Step 3 tool output (short status: "File written successfully...") was kept intact
  assert.equal(history[6].content, 'File written successfully: src/App.tsx');

  // Step 5: Recent read of src/App.tsx must remain full fidelity (not superseded, not folded)
  assert.ok(history[10].content.includes('NewApp'));
  assert.ok(!history[10].content.includes('[... Output folded'));

  // Also verify Anthropic messages route (item.role === 'user' with content array of tool_results)
  const anthropicHistory = [
    { role: 'user', content: 'Do work' },
    // Step 1: read file in Anthropic format
    {
      role: 'assistant',
      content: [{ type: 'tool_use', id: 'tu1', name: 'read_file', input: { path: 'src/Header.tsx' } }]
    },
    {
      role: 'user',
      content: [{ type: 'tool_result', tool_use_id: 'tu1', content: 'export function OldHeader() {}\n'.repeat(12) }]
    },
    // Step 2: write file modifying src/Header.tsx
    {
      role: 'assistant',
      content: [{ type: 'tool_use', id: 'tu2', name: 'write_file', input: { path: 'src/Header.tsx', content: 'export function NewHeader() {}' } }]
    },
    {
      role: 'user',
      content: [{ type: 'tool_result', tool_use_id: 'tu2', content: 'Saved src/Header.tsx' }]
    },
    // Step 3 (recent 2): run tests
    {
      role: 'assistant',
      content: [{ type: 'tool_use', id: 'tu3', name: 'run_command', input: { command: 'npm test' } }]
    },
    {
      role: 'user',
      content: [{ type: 'tool_result', tool_use_id: 'tu3', content: 'ok' }]
    },
    // Step 4 (recent 1): check status
    {
      role: 'assistant',
      content: [{ type: 'tool_use', id: 'tu4', name: 'run_command', input: { command: 'git status' } }]
    },
    {
      role: 'user',
      content: [{ type: 'tool_result', tool_use_id: 'tu4', content: 'clean' }]
    },
  ];

  const anthropicFolded = pruneOlderObservations(anthropicHistory, 2);
  assert.equal(anthropicFolded, 1);
  assert.ok(anthropicHistory[2].content[0].content.includes('superseded by subsequent edits'));
  assert.ok(anthropicHistory[2].content[0].content.includes('src/Header.tsx'));
  assert.ok(!anthropicHistory[2].content[0].content.includes('OldHeader'));
});

test('pruneOlderObservations folds older image inspection references while preserving recent screenshots', () => {
  const historyWithImages = [
    { role: 'user', content: 'Design website' },
    // Step 1 (older): visual preview inspection with 2 images
    { role: 'assistant', content: '', tool_calls: [{ id: 'tc1', type: 'function', function: { name: 'preview_website', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: 'tc1', content: '{"status":"ok"}' },
    { role: 'user', content: [
      { type: 'text', text: 'Inspect these captured images' },
      { type: 'orvix_image_ref', file: 'preview-old-1.jpg', mime: 'image/jpeg', name: 'desktop preview' },
      { type: 'orvix_image_ref', file: 'preview-old-2.jpg', mime: 'image/jpeg', name: 'mobile preview' },
    ] },
    // Step 2 (recent 2): run edit
    { role: 'assistant', content: '', tool_calls: [{ id: 'tc2', type: 'function', function: { name: 'edit_file', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: 'tc2', content: 'Applied edit' },
    // Step 3 (recent 1): latest visual preview inspection
    { role: 'assistant', content: '', tool_calls: [{ id: 'tc3', type: 'function', function: { name: 'preview_website', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: 'tc3', content: '{"status":"ok"}' },
    { role: 'user', content: [
      { type: 'text', text: 'Inspect these captured images' },
      { type: 'orvix_image_ref', file: 'preview-latest.jpg', mime: 'image/jpeg', name: 'latest preview' },
    ] },
  ];

  const folded = pruneOlderObservations(historyWithImages, 2);
  assert.ok(folded >= 1, 'Older image references must be counted as folded');

  // Step 1 user inspection images should now be folded text
  const olderUserMsg = historyWithImages[3];
  assert.ok(!olderUserMsg.content.some(c => c.type === 'orvix_image_ref'), 'Older turn must have 0 raw orvix_image_ref parts');
  assert.ok(olderUserMsg.content.some(c => c.type === 'text' && c.text.includes('folded for context efficiency')));

  // Step 3 (latest/recent) user inspection images must remain untouched
  const latestUserMsg = historyWithImages[8];
  assert.ok(latestUserMsg.content.some(c => c.type === 'orvix_image_ref'), 'Latest turn must keep its orvix_image_ref');
  assert.equal(latestUserMsg.content.find(c => c.type === 'orvix_image_ref').file, 'preview-latest.jpg');

  // User-uploaded reference images (userReference: true) must never be folded across steps
  const historyWithUserRef = [
    { role: 'user', content: [
      { type: 'text', text: 'Fix the UI shown in this screenshot' },
      { type: 'orvix_image_ref', file: 'user-shot.png', mime: 'image/png', name: 'user-shot.png', userReference: true },
    ] },
    { role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'read_file', arguments: '{"file":"a.ts"}' } }] },
    { role: 'tool', tool_call_id: 'c1', content: 'A'.repeat(2000) },
    { role: 'assistant', content: null, tool_calls: [{ id: 'c2', type: 'function', function: { name: 'read_file', arguments: '{"file":"b.ts"}' } }] },
    { role: 'tool', tool_call_id: 'c2', content: 'B'.repeat(2000) },
    { role: 'assistant', content: null, tool_calls: [{ id: 'c3', type: 'function', function: { name: 'read_file', arguments: '{"file":"c.ts"}' } }] },
    { role: 'tool', tool_call_id: 'c3', content: 'C'.repeat(2000) },
  ];
  pruneOlderObservations(historyWithUserRef, 1);
  assert.ok(historyWithUserRef[0].content.some(c => c.type === 'orvix_image_ref' && c.userReference === true), 'User reference screenshot must stay pinned across tool steps');

  // On timeout retries (foldOlderUserImages), older user turns' screenshots fold with read_image guidance
  const multiTurnImages = [
    { role: 'user', content: [{ type: 'text', text: 'Turn 1' }, { type: 'orvix_image_ref', file: 'old.png', mime: 'image/png', name: 'old.png', userReference: true }] },
    { role: 'assistant', content: 'Turn 1 reply' },
    { role: 'user', content: [{ type: 'text', text: 'Turn 2' }, { type: 'orvix_image_ref', file: 'new.png', mime: 'image/png', name: 'new.png', userReference: true }] },
    { role: 'assistant', content: 'Turn 2 reply' },
  ];
  pruneOlderObservations(multiTurnImages, 1, 400, { foldOlderUserImages: true, keepLatestUserImageMessages: 1 });
  assert.ok(!multiTurnImages[0].content.some(c => c.type === 'orvix_image_ref'), 'Older turn screenshot folds on retry');
  assert.ok(multiTurnImages[0].content.some(c => c.type === 'text' && c.text.includes('read_image')), 'Folded retry screenshot retains read_image pointer');
  assert.ok(multiTurnImages[2].content.some(c => c.type === 'orvix_image_ref' && c.file === 'new.png'), 'Latest turn screenshot remains intact on attempt 1 retry');
});
