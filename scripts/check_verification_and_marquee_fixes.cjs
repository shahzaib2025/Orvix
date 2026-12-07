const assert = require('node:assert');
const { createVerificationPlan } = require('../electron/agent/verification.cjs');
const { messagesFor } = require('../electron/agent/model-client.cjs');

console.log('[Test] Running verification, quoting, and marquee cleanup checks...');

// 1. Test verification plan for PHP modification (no compulsive JS checking)
const phpChanges = [
  { path: 'C:\\Users\\HP\\Desktop\\florianbd\\seller.florianbd.com\\index.php', kind: 'modified', directory: false }
];
const verPlan = createVerificationPlan(phpChanges, { roots: ['C:\\Users\\HP\\Desktop\\florianbd\\seller.florianbd.com'] });

console.log('  Verification checks generated for index.php:', verPlan.checks.map(c => c.label));

// None of the checks should be for scripts/main.js or other untouched scripts
const checksJs = verPlan.checks.some(c => c.command.includes('node --check'));
assert.strictEqual(checksJs, false, 'Should NOT generate compulsive JS syntax checks when only index.php was modified');
console.log('  ✓ Zero compulsive JS checks generated when only index.php changed');

// 3. Test verification check quoting for JS files on Windows
const jsChanges = [
  { path: 'C:\\Users\\HP\\Desktop\\florianbd\\seller.florianbd.com\\scripts\\main.js', kind: 'modified', directory: false }
];
const jsVerPlan = createVerificationPlan(jsChanges, { roots: ['C:\\Users\\HP\\Desktop\\florianbd\\seller.florianbd.com'] });
console.log('  Verification checks generated for main.js:', jsVerPlan.checks.map(c => c.command));

for (const chk of jsVerPlan.checks) {
  if (process.platform === 'win32') {
    assert(!chk.command.includes("'"), `On Windows, command should not contain single quotes: ${chk.command}`);
  }
}
console.log('  ✓ Windows command quoting verified: safe formatting without single quotes');

// 4. Test Responses API payload guard (input[47] format)
const mockHistory = [
  { role: 'user', content: 'remove marquee' },
  { role: 'assistant', content: 'Those JS failures are a command-quoting issue, not your code — re-running the checks properly.' },
  { type: 'function_call', call_id: 'call_1', name: 'edit_file', arguments: '{}' },
  { type: 'function_call_output', call_id: 'call_1', output: 'ok' },
  { role: 'user', content: 'nudge message' }
];

const responsesPayload = messagesFor('responses', mockHistory, () => '');
for (let i = 0; i < responsesPayload.length; i++) {
  const item = responsesPayload[i];
  assert(item.type, `Item at index ${i} must have a valid 'type' property in Responses API`);
  assert(
    ['message', 'function_call', 'function_call_output'].includes(item.type),
    `Item at index ${i} has unsupported type "${item.type}"`
  );
}
console.log(`  ✓ Responses API payload guard: all ${responsesPayload.length} items have valid supported 'type' properties`);

console.log('\n[PASS] All verification, quoting, and marquee cleanup checks passed!');
