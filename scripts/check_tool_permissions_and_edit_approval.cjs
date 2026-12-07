const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');

const accessModeModule = require('../electron/agent/access-mode.cjs');
const toolsModule = require('../electron/agent/tools.cjs');

test('Tool Permissions & Edit Approval Suite', async (t) => {
  await t.test('Grep pattern .call is not extracted as filesystem target', () => {
    const opencodeAgentPath = path.resolve(__dirname, '../electron/agent/opencode-agent.cjs');
    const code = fs.readFileSync(opencodeAgentPath, 'utf8');

    // Verify grep path discrimination exists in code
    assert.match(code, /isGrep = name === 'grep'/, 'opencode-agent has isGrep check');
    assert.match(code, /candidateKeys = isGrep/, 'opencode-agent discriminates candidate keys for grep');
  });

  await t.test('access-mode: file_write is NEVER automatically approved even in full access mode', () => {
    const controlledChoice = accessModeModule.automaticChoice('controlled', {
      kind: 'file_write',
      command: 'edit',
      directory: process.cwd()
    });
    assert.equal(controlledChoice, null, 'Controlled mode must not auto-approve file_write');

    const fullChoice = accessModeModule.automaticChoice('full', {
      kind: 'file_write',
      command: 'edit',
      directory: process.cwd()
    });
    assert.equal(fullChoice, null, 'Full access mode must NOT auto-approve file_write');

    const planChoice = accessModeModule.automaticChoice('plan', {
      kind: 'file_write',
      command: 'edit',
      directory: process.cwd()
    });
    assert.equal(planChoice, null, 'Plan mode must not auto-approve file_write');
  });

  await t.test('tools: plan definitions includes research & read tools and forbids mutating/outbound tools', () => {
    const toolsInstance = toolsModule.createTools({ accessMode: 'Plan' });
    const planDefs = toolsInstance.definitions('Plan');
    assert.ok(Array.isArray(planDefs), 'plan definitions should be an array');
    const toolNames = planDefs.map((tool) => tool.name);

    // Read/Research tools MUST be present
    const expectedReadTools = [
      'read',
      'glob',
      'grep',
      'list_roots',
      'open_workspace',
      'web_search',
      'fetch_webpage',
      'browser'
    ];
    for (const name of expectedReadTools) {
      assert.ok(toolNames.includes(name), `plan tools must include ${name}`);
    }

    // Mutating and outbound message tools MUST NOT be present in Plan mode
    const forbiddenTools = [
      'apply_edit',
      'write_file',
      'apply_patch_batch',
      'send_email',
      'whatsapp_send_message'
    ];
    for (const name of forbiddenTools) {
      assert.ok(!toolNames.includes(name), `plan tools must NOT include ${name}`);
    }
  });

  await t.test('engine: decide accepts file_write kind', () => {
    const engineModule = require('../electron/agent/engine.cjs');
    const fs = require('fs');
    const engineCode = fs.readFileSync(path.resolve(__dirname, '../electron/agent/engine.cjs'), 'utf8');

    assert.match(
      engineCode,
      /pending\.kind === 'file_write'/,
      'engine.decide must support file_write approval kind'
    );
  });

  await t.test('isReadOnlyCommand: correctly recognizes rg, grep, git and complex search flags as read-only', () => {
    const { isReadOnlyCommand } = require('../electron/agent/read-only-command.cjs');

    // The user's exact failing command:
    const userCmd = 'rg -n "email-draft|emailDraft|email_draft" "C:\\Users\\HP\\Desktop\\Orvix-Project-v2\\src" "C:\\Users\\HP\\Desktop\\Orvix-Project-v2\\electron" -g "!node_modules"';
    assert.equal(isReadOnlyCommand(userCmd), true, 'User rg command with regex and -g "!node_modules" must be read-only');

    assert.equal(isReadOnlyCommand('rg -n "commandApproved" "C:\\Users\\HP\\Desktop\\Orvix-Project-v2\\electron"'), true);
    assert.equal(isReadOnlyCommand('grep -rn "TODO" .'), true);
    assert.equal(isReadOnlyCommand('git status'), true);
    assert.equal(isReadOnlyCommand('git diff'), true);
    assert.equal(isReadOnlyCommand('git log -n 5'), true);
    assert.equal(isReadOnlyCommand('ls -la src'), true);
    assert.equal(isReadOnlyCommand('dir'), true);

    // User's multi-part git inspection command with flags:
    const gitUserCmd = 'git -C "C:\\\\Users\\\\HP\\\\Desktop\\\\Orvix-Project-v2" status --short; git -C "C:\\\\Users\\\\HP\\\\Desktop\\\\Orvix-Project-v2" log --oneline -3';
    assert.equal(isReadOnlyCommand(gitUserCmd), true, 'User git -C status & log multi-command must be recognized as read-only');

    // Mutating commands must NOT be recognized as read-only:
    assert.equal(isReadOnlyCommand('rm -rf test'), false);
    assert.equal(isReadOnlyCommand('npm install'), false);
    assert.equal(isReadOnlyCommand('rg foo > out.txt'), false);
    assert.equal(isReadOnlyCommand('node build.js'), false);
    assert.equal(isReadOnlyCommand('rg "`rm -rf /`"'), false);
    assert.equal(isReadOnlyCommand('rg "$(whoami)"'), false);
    assert.equal(isReadOnlyCommand('Get-Content $secret'), false);
    assert.equal(isReadOnlyCommand('type %EVIL%'), false);
  });

  await t.test('change-store: can register workspace root without "cannot be tracked completely" error', async () => {
    const { createChangeStore } = require('../electron/agent/change-store.cjs');
    const os = require('os');
    const mockApp = { getPath: () => path.join(os.tmpdir(), 'orvix-test-app') };
    const store = createChangeStore(mockApp);
    const result = await store.register('test-task', path.resolve(__dirname, '..'));
    assert.ok(result, 'register should return a registration result');
    assert.equal(result.skippedLarge, false);
  });
});
