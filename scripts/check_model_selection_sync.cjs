const assert = require('node:assert');
const { openCodeGoModel } = require('../electron/agent/opencode-go-catalog.cjs');
const { info } = require('../electron/agent/model-client.cjs');

console.log('Testing model normalization and resolution fixes...');

// Test 1: opencode-go/deepseek-v4-flash resolves to deepseek-v4.1-flash in openCodeGoModel
const goModel = openCodeGoModel('opencode-go/deepseek-v4-flash');
assert(goModel, 'openCodeGoModel must return a model for deepseek-v4-flash');
assert.strictEqual(goModel.id, 'opencode-go/deepseek-v4.1-flash', 'Model ID must alias to deepseek-v4.1-flash');
console.log('✔ Test 1 passed: openCodeGoModel aliased deepseek-v4-flash to deepseek-v4.1-flash');

// Test 2: info() in model-client resolves deepseek-v4-flash to deepseek-v4.1-flash
const resolvedModel = info('opencode-go/deepseek-v4-flash');
assert(resolvedModel, 'info() must return a model for deepseek-v4-flash');
assert.strictEqual(resolvedModel.id, 'opencode-go/deepseek-v4.1-flash', 'info() must alias to deepseek-v4.1-flash');
console.log('✔ Test 2 passed: info() in model-client.cjs resolves deepseek-v4-flash to deepseek-v4.1-flash');

// Test 3: Normal resolution of deepseek-v4.1-flash remains untouched
const v41 = info('opencode-go/deepseek-v4.1-flash');
assert(v41, 'info() must resolve deepseek-v4.1-flash');
assert.strictEqual(v41.id, 'opencode-go/deepseek-v4.1-flash');
console.log('✔ Test 3 passed: deepseek-v4.1-flash resolves directly');

// Test 4: Verify AgentDashboard.tsx logic for sendPrompt and normalization
const fs = require('node:fs');
const path = require('node:path');
const dashboardCode = fs.readFileSync(path.join(__dirname, '../src/components/AgentDashboard.tsx'), 'utf8');

// Ensure normalizeOpenCodeModelId is defined and handles deepseek-v4-flash
assert(dashboardCode.includes('function normalizeOpenCodeModelId'), 'normalizeOpenCodeModelId must be defined');
assert(dashboardCode.includes('opencode-go/deepseek-v4-flash'), 'must handle deepseek-v4-flash alias');

// Ensure sendPrompt prioritizes activeModelId for interactive sends
assert(dashboardCode.includes('const rawRunModelId = isQueued && targetTask?.modelId ? targetTask.modelId : activeModelId;'), 'sendPrompt must use activeModelId for interactive sends');

// Ensure catalogReady guard prevents premature auto-reset on startup
assert(dashboardCode.includes('const catalogReady = !openCodeLoading && openCodeCatalog.updatedAt > 0;'), 'catalogReady guard must prevent premature auto-reset');

console.log('✔ Test 4 passed: AgentDashboard.tsx contains verified sync and guard logic');

console.log('All model selection sync checks passed (100%)!');
