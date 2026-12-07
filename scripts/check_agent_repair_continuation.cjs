const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createAgentEngine } = require('../electron/agent/engine.cjs');

function reply(calls, text = '') {
  return {
    text,
    calls,
    route: 'chat',
    raw: { content: text, tool_calls: calls.map(item => ({ id: item.id, type: 'function', function: { name: item.name, arguments: JSON.stringify(item.args) } })) },
  };
}

test('OpenCode loop parity never starts an automatic repair loop', async () => {
  const root = fs.mkdtempSync(path.join(__dirname, 'agent-repair-continuation-'));
  const project = path.join(root, 'project');
  const data = path.join(root, 'data');
  fs.mkdirSync(project);
  fs.writeFileSync(path.join(project, 'package.json'), '{"name":"fixture"}');
  const app = { getPath: () => data };
  const write = (id, file, content) => ({ id, name: 'write', args: { file: path.join(project, file), content, allow_overwrite: true } });
  let step = 0;
  let engine;
  try {
    engine = createAgentEngine(app, { getKey: () => 'fixture' }, () => {}, () => {}, {
      reviewModel: async () => { throw new Error('OpenCode loop parity must not invoke a review model.'); },
      requestModel: async () => {
        if (step === 0) {
          step++;
          return reply([
            { id: 'open', name: 'open_workspace', args: { directory: project } },
            write('a0', 'a.txt', 'bad'),
            write('b0', 'b.txt', 'ok'),
            write('c0', 'c.txt', 'ok'),
          ]);
        }
        step++;
        return reply([], 'Run the initial project check.');
      },
    });
    const result = await engine.run({
      taskId: 'task', requestId: 'turn', modelId: 'opencode/big-pickle',
      accessMode: 'Full access', accessModeVersion: 2,
      messages: [{ role: 'user', content: 'Repair three distinct verification findings in ' + project }],
    });
    assert.equal(step, 2, 'the model stopped the loop after its final text');
    assert.equal(result.text, 'Run the initial project check.');
    assert.equal(fs.readFileSync(path.join(project, 'a.txt'), 'utf8'), 'bad');
    assert.equal(fs.readFileSync(path.join(project, 'b.txt'), 'utf8'), 'ok');
    assert.equal(fs.readFileSync(path.join(project, 'c.txt'), 'utf8'), 'ok');
  } finally {
    engine?.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
